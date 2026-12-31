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
 * The most batches of matches (100 comments each) that a page of the rail
 * adds to the ones before it, and that all of them read together. A page
 * that stops there has fewer rows, or none, and Load more goes on. It
 * bounds what one request costs on a site with a huge spam queue.
 */
const RAIL_PAGE_BATCHES = 50;
const RAIL_MAX_BATCHES  = 200;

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
 * Comments in any status, by `include` or by `parent`. Of the filtered
 * default args, the ones for what a row looks like: which comments these
 * are is up to the ids.
 *
 * @param array<string,mixed> $args Query args.
 * @return array{items:array<int,mixed>,total:int,pages:int,page:int,perPage:int,error:string,code:string}
 */
function read_comments( array $args ) {
	$query           = array_intersect_key(
		\openstation_comments_window_default_query_args(),
		array_flip( array( '_fields', '_embed', 'context', 'type' ) )
	);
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
	for ( $depth = 0; array() !== $level; $depth++ ) {
		$above = array();
		foreach ( $level as $row ) {
			$known[ (int) $row['id'] ]     = $row;
			$above[ (int) $row['parent'] ] = null;
		}
		if ( MAX_DEPTH === $depth ) {
			break;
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
 * Read the comments a query matches, newest first, and yield after each
 * batch the conversations found so far, each where its newest match falls.
 *
 * @param array<string,mixed> $query The comments to look for ({@see rail_query()}).
 * @return \Generator<int,array{found:array<int,array<int,int>>,more:bool,error:string,code:string}> `found` as {@see conversations()} gives them.
 */
function walk( array $query ) {
	$query['_fields']  = LINK_FIELDS;
	$query['per_page'] = 100;
	unset( $query['offset'] ); // It would beat `page`.
	$known = array();
	$found = array();
	$more  = true;
	for ( $batch = 1; $more; $batch++ ) {
		$query['page'] = $batch;
		$matches       = \openstation_app_rest_page( 'wp/v2/comments', $query );
		$more          = $batch < min( $matches['pages'], RAIL_MAX_BATCHES );
		foreach ( conversations( readable_rows( $matches['items'] ), $known ) as $top => $ids ) {
			$found[ $top ] = ( $found[ $top ] ?? array() ) + $ids;
		}
		yield $batch => array(
			'found' => $found,
			'more'  => $more,
			'error' => $matches['error'],
			'code'  => $matches['code'],
		);
	}
}

/**
 * One rail page of the conversations that hold a comment the query
 * matches, each once.
 *
 * Where a page starts depends on how many matches shared a conversation up
 * to there, so every page is found from the first one on. `pages` says
 * whether one more follows, and `total` how many were found to know it.
 *
 * @param array<string,mixed> $query The comments to look for ({@see rail_query()}).
 * @return array{items:array<int,mixed>,total:int,pages:int,page:int,perPage:int,error:string,code:string}
 */
function conversations_page( array $query ) {
	$page  = (int) $query['page'];
	$size  = min( 100, max( 1, (int) ( $query['per_page'] ?? 20 ) ) );
	$walk  = walk( $query );
	$step  = $walk->current();
	$shown = array();
	$next  = 0;
	do {
		$rest = array_slice( array_keys( $step['found'] ), count( $shown ) );
		$stop = $walk->key() + RAIL_PAGE_BATCHES - 1;
		++$next;
		while ( ! isset( $rest[ $size ] ) && $step['more'] && $walk->key() < $stop ) {
			$walk->next();
			$step = $walk->current();
			$rest = array_slice( array_keys( $step['found'] ), count( $shown ) );
		}
		$ids     = array_slice( $rest, 0, $size );
		$shown   = array_merge( $shown, $ids );
		$follows = $step['more'] || isset( $rest[ $size ] );
	} while ( $next < $page && $follows );

	$rail = comments_by_id( $next === $page ? $ids : array() );
	$last = '' === $step['error'] ? $rail : $step;
	return array(
		'pages' => $next + (int) $follows,
		'error' => $last['error'],
		'code'  => $last['code'],
	) + Os::page( $rail['items'], count( $step['found'] ), $page, $size );
}

/**
 * The comments the rail lists a conversation for, its newest match among
 * them, with the ones between them and its top.
 *
 * @param array<string,mixed> $query    The comments to look for ({@see rail_query()}).
 * @param int                 $selected The comment at the top of the conversation.
 * @return int[]
 */
function listed_for( array $query, $selected ) {
	foreach ( walk( $query ) as $step ) {
		if ( isset( $step['found'][ $selected ] ) ) {
			return $step['found'][ $selected ];
		}
	}
	return array();
}
