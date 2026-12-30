<?php
/**
 * Comments app: from the comments a tab asks for to the conversations
 * that hold them.
 *
 * The rail lists conversations, and a held, spam or trashed comment is
 * often a reply inside one. Every read here is the comments collection's
 * (`wp/v2/comments`), so Core's gate decides on every row, the matches
 * and the comments above them alike: a comment the viewer may not read
 * puts nothing on the rail, not even the conversation around it.
 *
 * @package OpenStation
 */

namespace OpenStation\Apps\Comments;

use OpenStation\App\Os;

defined( 'ABSPATH' ) || exit;

/** What it takes to find a comment's conversation. */
const LINK_FIELDS = 'id,post,parent';

/**
 * The most matches read to fill one rail page (100 each), so that a
 * viewer who may read few of them, or a conversation with thousands,
 * can't make one page walk the whole table. Load more goes on from there.
 */
const RAIL_MAX_BATCHES = 50;

/**
 * Comments by id, whatever their status, in the order given. The ones
 * the viewer may not read are left out.
 *
 * @param int[]  $ids    Comment ids.
 * @param string $fields `_fields` projection.
 * @return array{items:array<int,mixed>,total:int,pages:int,page:int,perPage:int,error:string,code:string}
 */
function comments_by_id( array $ids, $fields ) {
	if ( array() === $ids ) {
		// An empty `include` is no filter at all.
		return Os::page( array(), 0, 1, 1 ) + array(
			'error' => '',
			'code'  => '',
		);
	}
	$query             = \openstation_comments_window_default_query_args();
	$query['include']  = $ids;
	$query['orderby']  = 'include';
	$query['status']   = 'any';
	$query['per_page'] = count( $ids );
	$query['_fields']  = $fields;
	unset( $query['parent'], $query['page'] );
	return \openstation_app_rest_page( 'wp/v2/comments', $query );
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
		$level  = comments_by_id( array_keys( $above ), LINK_FIELDS )['items'];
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
 * The pages before are walked again, because where a page starts depends
 * on how many matches shared a conversation up to there.
 *
 * @param array<string,mixed> $query The comments to look for ({@see rail_query()}).
 * @return array{items:array<int,mixed>,total:int,pages:int,page:int,perPage:int,error:string,code:string}
 */
function conversations_page( array $query ) {
	$wanted  = (int) $query['page'];
	$size    = max( 1, (int) ( $query['per_page'] ?? 20 ) );
	$matches = array_merge(
		$query,
		array(
			'_fields'  => LINK_FIELDS,
			'per_page' => 100,
		)
	);
	$known   = array();
	$listed  = array();
	$waiting = array();
	$ids     = array();
	$batch   = 1;
	$batches = 1;
	$more    = true;
	for ( $page = 1; $page <= $wanted && $more; $page++ ) {
		$stop = $batch + RAIL_MAX_BATCHES;
		// One more than the page holds tells whether another follows.
		while ( ! isset( $waiting[ $size ] ) && $batch <= $batches && $batch < $stop ) {
			$matches['page'] = $batch++;
			$found           = \openstation_app_rest_page( 'wp/v2/comments', $matches );
			if ( '' !== $found['error'] ) {
				return array_merge(
					$found,
					array(
						'page'    => $wanted,
						'perPage' => $size,
					)
				);
			}
			$batches = $found['pages'];
			$new     = array_diff( array_unique( conversation_ids( $found['items'], $known ) ), $listed );
			$listed  = array_merge( $listed, $new );
			$waiting = array_merge( $waiting, $new );
		}
		$ids  = array_splice( $waiting, 0, $size );
		$more = array() !== $waiting || $batch <= $batches;
	}

	// The matches can run out before the page asked for.
	$rail            = comments_by_id( $page > $wanted ? $ids : array(), (string) $query['_fields'] );
	$rail['total']   = count( $listed );
	$rail['page']    = $wanted;
	$rail['perPage'] = $size;
	$rail['pages']   = $wanted + ( $more ? 1 : 0 );
	return $rail;
}
