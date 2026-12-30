<?php
/**
 * Comments app: from the comments a tab asks for to the conversations
 * that hold them.
 *
 * The rail lists conversations, and a held, spam or trashed comment is
 * often a reply inside one. Every read here is the comments collection's
 * (`wp/v2/comments`), so Core's gate decides on every row, and then
 * {@see readable_rows()} asks for the post: the matches, the comments
 * above them and the thread under them alike. A comment the viewer may
 * not read puts nothing on the rail, not even the conversation around it.
 *
 * @package OpenStation
 */

namespace OpenStation\Apps\Comments;

use OpenStation\App\Os;

defined( 'ABSPATH' ) || exit;

/** What it takes to find a comment's conversation. */
const LINK_FIELDS = 'id,post,parent';

/**
 * The most batches of matches read for a tab (100 comments each), newest
 * first. It bounds what one request costs on a site with a huge spam
 * queue; older conversations move up as the newer ones are handled.
 */
const RAIL_MAX_BATCHES = 50;

/**
 * The most levels of replies followed, up from a match or down from the
 * top of a conversation: each one is a request. The discussion settings
 * nest 10 at most, but Core takes a deeper reply when it is sent one.
 */
const MAX_DEPTH = 50;

/**
 * Whether the viewer may read the comments around this one, that is, the
 * discussion of its post.
 *
 * @param int $comment_id Comment id.
 * @return bool
 */
function can_read_discussion( $comment_id ) {
	$comment = $comment_id > 0 ? get_comment( $comment_id ) : null;
	if ( ! $comment instanceof \WP_Comment ) {
		return false;
	}
	$post_id = (int) $comment->comment_post_ID;
	return \openstation_my_wordpress_can_read_comment_post( $post_id > 0 ? get_post( $post_id ) : null );
}

/**
 * The rows whose post the viewer may read, and the viewer's own: the
 * collection lists people their comments wherever they are.
 *
 * @param array<int,mixed> $rows Rows of the collection.
 * @return array<int,mixed>
 */
function readable_rows( array $rows ) {
	return array_values(
		array_filter(
			$rows,
			static function ( $row ) {
				$comment = get_comment( (int) $row['id'] );
				return $comment instanceof \WP_Comment
					&& ( get_current_user_id() === (int) $comment->user_id || can_read_discussion( (int) $row['id'] ) );
			}
		)
	);
}

/**
 * Comments in any status, by `include` or by `parent`. The filtered
 * defaults apply, except for a scope: the ids are the scope.
 *
 * @param array<string,mixed> $args Query args.
 * @return array{items:array<int,mixed>,total:int,pages:int,page:int,perPage:int,error:string,code:string}
 */
function read_comments( array $args ) {
	$query = \openstation_comments_window_default_query_args();
	unset( $query['post'], $query['parent'], $query['page'] );
	$query['status'] = 'any';

	$read          = \openstation_app_rest_page( 'wp/v2/comments', array_merge( $query, $args ) );
	$read['items'] = readable_rows( $read['items'] );
	return $read;
}

/**
 * Comments by id, in the order given. The ones the viewer may not read
 * are left out.
 *
 * @param int[]               $ids  Comment ids, 100 at most.
 * @param array<string,mixed> $args More query args.
 * @return array{items:array<int,mixed>,total:int,pages:int,page:int,perPage:int,error:string,code:string}
 */
function comments_by_id( array $ids, array $args = array() ) {
	if ( array() === $ids ) {
		// An empty `include` is no filter at all.
		return Os::page( array(), 0, 1, 1 ) + array(
			'error' => '',
			'code'  => '',
		);
	}
	$args['include']  = $ids;
	$args['orderby']  = 'include';
	$args['per_page'] = count( $ids );
	return read_comments( $args );
}

/**
 * The conversation each comment belongs to, named by the comment at its
 * top. The way up stops where the thread does: at a parent that is gone,
 * that is on another post, or that the viewer may not read.
 *
 * @param array<int,mixed> $rows  Comments, with `LINK_FIELDS`.
 * @param array<int,mixed> $known The comments read so far by id, null for one that can't be read. Kept between calls.
 * @return int[]
 */
function conversation_ids( array $rows, array &$known ) {
	$level = $rows;
	for ( $depth = 0; array() !== $level && $depth <= MAX_DEPTH; $depth++ ) {
		$above = array();
		foreach ( $level as $row ) {
			$known[ (int) $row['id'] ]     = $row;
			$above[ (int) $row['parent'] ] = null;
		}
		unset( $above[0] );
		// Null stays for the ones that do not come back.
		$above  = array_diff_key( $above, $known );
		$known += $above;
		$level  = comments_by_id( array_keys( $above ), array( '_fields' => LINK_FIELDS ) )['items'];
	}

	$ids = array();
	foreach ( $rows as $row ) {
		$passed = array();
		$parent = $known[ $row['parent'] ] ?? null;
		while ( $parent && $parent['post'] === $row['post'] && ! isset( $passed[ $row['id'] ] ) ) {
			$passed[ $row['id'] ] = true;
			$row                  = $parent;
			$parent               = $known[ $row['parent'] ] ?? null;
		}
		// Parents that go round in a circle have no top to show.
		if ( ! isset( $passed[ $row['id'] ] ) ) {
			$ids[] = (int) $row['id'];
		}
	}
	return $ids;
}

/**
 * One rail page of the conversations that hold a comment the query
 * matches: each once, where the first of its matches falls.
 *
 * Every page is found from the first match on, because where it starts
 * depends on how many matches shared a conversation up to there. The walk
 * stops one conversation past the page, so `total` and `pages` say that
 * more follow, not how many.
 *
 * @param array<string,mixed> $query The comments to look for ({@see rail_query()}).
 * @return array{items:array<int,mixed>,total:int,pages:int,page:int,perPage:int,error:string,code:string}
 */
function conversations_page( array $query ) {
	$page  = (int) $query['page'];
	$size  = min( 100, max( 1, (int) ( $query['per_page'] ?? 20 ) ) );
	$known = array();
	$ids   = array();
	$batch = 0;

	$query['_fields']  = LINK_FIELDS;
	$query['per_page'] = 100;
	do {
		$query['page'] = ++$batch;
		$matches       = \openstation_app_rest_page( 'wp/v2/comments', $query );
		$found         = conversation_ids( readable_rows( $matches['items'] ), $known );
		$ids           = array_values( array_unique( array_merge( $ids, $found ) ) );
		$unread        = $batch < min( $matches['pages'], RAIL_MAX_BATCHES );
	} while ( $unread && ! isset( $ids[ $page * $size ] ) );

	$rail = comments_by_id( array_slice( $ids, ( $page - 1 ) * $size, $size ) );
	$last = '' === $matches['error'] ? $rail : $matches;
	return Os::page( $rail['items'], count( $ids ), $page, $size ) + array(
		'error' => $last['error'],
		'code'  => $last['code'],
	);
}
