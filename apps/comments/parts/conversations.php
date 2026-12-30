<?php
/**
 * Comments app: from the comments a tab asks for to the conversations
 * that hold them.
 *
 * The rail lists conversations, and a held, spam or trashed comment is
 * often a reply inside one. Every read here is the comments collection's
 * (`wp/v2/comments`), so Core's gate decides on every row, the matches
 * and the comments above them alike: a comment the viewer may not read
 * puts nothing on the rail, not even the conversation around it. To go
 * from a comment to its neighbours, {@see can_read_discussion()} asks for
 * the post as well.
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
 * Comments by id, whatever their status, in the order given. The ones
 * the viewer may not read are left out.
 *
 * @param int[]               $ids  Comment ids.
 * @param array<string,mixed> $args Query args to use over the filtered defaults.
 * @return array<int,mixed>
 */
function comments_by_id( array $ids, array $args = array() ) {
	if ( array() === $ids ) {
		// An empty `include` is no filter at all.
		return array();
	}
	$query             = array_merge( \openstation_comments_window_default_query_args(), $args );
	$query['include']  = $ids;
	$query['orderby']  = 'include';
	$query['status']   = 'any';
	$query['per_page'] = count( $ids );
	unset( $query['parent'], $query['page'] );
	return \openstation_app_rest_page( 'wp/v2/comments', $query )['items'];
}

/**
 * Whether the viewer may follow the discussion of a post. The collection
 * lists people their own comments wherever they are, which says nothing
 * about the comments around them.
 *
 * @param int $post_id Post id, 0 for a comment on no post.
 * @return bool
 */
function can_read_discussion( $post_id ) {
	return \openstation_my_wordpress_can_read_comment_post( $post_id > 0 ? get_post( $post_id ) : null );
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
	while ( array() !== $level ) {
		$above = array();
		foreach ( $level as $row ) {
			$known[ (int) $row['id'] ]     = $row;
			$above[ (int) $row['parent'] ] = null;
		}
		unset( $above[0] );
		// Null stays for the ones that do not come back.
		$above  = array_diff_key( $above, $known );
		$known += $above;
		$level  = comments_by_id( array_keys( $above ), array( '_fields' => LINK_FIELDS ) );
	}

	$ids = array();
	foreach ( $rows as $row ) {
		$passed = array();
		$parent = can_read_discussion( (int) $row['post'] ) ? $known[ $row['parent'] ] ?? null : null;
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
	$batch = 1;
	$last  = 1;
	$error = array(
		'error' => '',
		'code'  => '',
	);

	$query['_fields']  = LINK_FIELDS;
	$query['per_page'] = 100;
	while ( $batch <= $last && ! isset( $ids[ $page * $size ] ) ) {
		$query['page'] = $batch++;
		$matches       = \openstation_app_rest_page( 'wp/v2/comments', $query );
		$last          = min( $matches['pages'], RAIL_MAX_BATCHES );
		$error         = array(
			'error' => $matches['error'],
			'code'  => $matches['code'],
		);
		$ids           = array_values( array_unique( array_merge( $ids, conversation_ids( $matches['items'], $known ) ) ) );
	}

	$items = comments_by_id( array_slice( $ids, ( $page - 1 ) * $size, $size ) );
	return Os::page( $items, count( $ids ), $page, $size ) + $error;
}
