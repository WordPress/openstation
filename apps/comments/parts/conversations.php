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
 * defaults apply, except for the ones that the window sets itself: the
 * ids say which comments these are.
 *
 * @param array<string,mixed> $args Query args.
 * @return array{items:array<int,mixed>,total:int,pages:int,page:int,perPage:int,error:string,code:string}
 */
function read_comments( array $args ) {
	$query = \openstation_comments_window_default_query_args();
	unset( $query['post'], $query['parent'], $query['page'], $query['search'], $query['author'] );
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
 * The conversations that comments belong to, named by the comment at the
 * top of each. The way up stops where the thread does: at a parent that is
 * gone, that is on another post, or that the viewer may not read.
 *
 * @param array<int,mixed> $rows  Comments, with `LINK_FIELDS`.
 * @param array<int,mixed> $known The comments read so far by id, null for one that can't be read. Kept between calls.
 * @return array<int,array<int,int>> `top => ids`, with the ids of the comments and of the ones between them and the top.
 */
function conversations( array $rows, array &$known ) {
	$level = $rows;
	for ( $depth = 0; array() !== $level && $depth < MAX_DEPTH; $depth++ ) {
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

	$found = array();
	foreach ( $rows as $row ) {
		$path = array();
		// Parents that go round in a circle have no top to show.
		while ( ! isset( $path[ $row['id'] ] ) ) {
			$path[ $row['id'] ] = (int) $row['id'];
			$parent             = $known[ $row['parent'] ] ?? null;
			if ( ! $parent || $parent['post'] !== $row['post'] || count( $path ) > MAX_DEPTH ) {
				$found[ $row['id'] ] = ( $found[ $row['id'] ] ?? array() ) + $path;
				break;
			}
			$row = $parent;
		}
	}
	return $found;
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
	$found = array();
	$whole = true;
	$batch = 0;

	$query['_fields']  = LINK_FIELDS;
	$query['per_page'] = 100;
	$query['page']     = 1;
	do {
		$matches = \openstation_app_rest_page( 'wp/v2/comments', $query );
		$rows    = readable_rows( $matches['items'] );
		$seen    = array();
		foreach ( conversations( $rows, $known ) as $top => $ids ) {
			$found[ $top ] = $top;
			$seen         += $ids;
		}
		$more = $query['page'] < $matches['pages'] && ++$batch < RAIL_MAX_BATCHES && count( $found ) <= $page * $size;

		// Leave out the rest of the conversations found, so that a flood of
		// replies in a few of them does not use up the batches. That moves
		// the next matches up to page 1, unless this page holds rows that
		// the viewer may not read: from there on, go page by page.
		$whole = $whole && count( $rows ) === count( $matches['items'] ) && count( $rows ) === $query['per_page'];
		if ( $whole ) {
			$query['exclude']        = array_merge( wp_parse_id_list( $query['exclude'] ?? array() ), array_column( $rows, 'id' ), $seen );
			$query['parent_exclude'] = array_merge( wp_parse_id_list( $query['parent_exclude'] ?? array() ), $seen );
		} else {
			++$query['page'];
		}
	} while ( $more );

	$rail = comments_by_id( array_slice( $found, ( $page - 1 ) * $size, $size ) );
	$last = '' === $matches['error'] ? $rail : $matches;
	return Os::page( $rail['items'], count( $found ), $page, $size ) + array(
		'error' => $last['error'],
		'code'  => $last['code'],
	);
}

/**
 * The newest comments that the query matches in one conversation, with the
 * ones between them and its top: what a cut thread still has to show.
 *
 * @param array<string,mixed> $query    The comments to look for ({@see rail_query()}).
 * @param int                 $selected The comment at the top of the conversation.
 * @param int                 $post     Its post.
 * @return int[]
 */
function matches_in_conversation( array $query, $selected, $post ) {
	$query['post']     = array( $post );
	$query['page']     = 1;
	$query['per_page'] = 100;
	$query['_fields']  = LINK_FIELDS;
	$known             = array();
	$matches           = \openstation_app_rest_page( 'wp/v2/comments', $query )['items'];
	return conversations( readable_rows( $matches ), $known )[ $selected ] ?? array();
}
