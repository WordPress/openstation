<?php
/**
 * My WordPress — the data payload.
 *
 * Part of the `my-wordpress` app: required by `my-wordpress.os.php`,
 * same namespace, plain `.php` on purpose — only `*.os.php` files are
 * app entries to the framework loader. One function: everything the
 * client view is a function of, recomputed on every dispatch.
 *
 * @package OpenStation
 */

namespace OpenStation\Apps\MyWordPress;

use OpenStation\App\Os;
use OpenStation\App\State;

// Direct access, unless a standalone host is booting on bare PHP.
if ( ! defined( 'ABSPATH' ) ) {
	defined( 'OPENSTATION_STANDALONE' ) || exit;
}

/**
 * The whole data payload for one render, and the state repairs that
 * go with it (a vanished section falls back to the root rather than a
 * dead end).
 *
 * @param State $state State.
 * @param Os    $os    Host handle.
 * @return array<string,mixed>
 */
function payload( State $state, Os $os ) {
	$sections = sections( $os );
	$section  = section_of( $os, (string) $state->get( 'section' ) );
	if ( ! $section && '' !== (string) $state->get( 'section' ) ) {
		// A section that vanished (deactivated plugin, lost cap):
		// fall back to the root rather than a dead end.
		$state->set( 'section', '' )->set( 'item', 0 );
	}
	$group_list = groups( $sections );
	$group_ids  = array_column( $group_list, 'id' );
	if ( '' !== (string) $state->get( 'group' ) && ! in_array( (string) $state->get( 'group' ), $group_ids, true ) ) {
		$state->set( 'group', '' );
	}

	$with_counts = array();
	foreach ( $sections as $entry ) {
		$entry['count'] = count_of( $entry );
		unset( $entry['capability'] );
		$with_counts[] = $entry;
	}

	$item = (int) $state->get( 'item' );
	$into = (int) $state->get( 'into' );
	// A `flat` section (Woo's Orders) has no detail folder behind its
	// tiles — its rows are not posts, so the relation queries have
	// nothing to stand on.
	if ( $into > 0 && ( ! $section || 'post' !== $section['kind'] || ! empty( $section['flat'] ) ) ) {
		$state->set( 'into', 0 )->set( 'relation', '' );
		$into = 0;
	}
	$relation = (string) $state->get( 'relation' );
	$fp       = (int) $state->get( 'footprint' );
	if ( $fp > 0 && is_wp_error( openstation_get_readable_user( $fp ) ) ) {
		// Gone, or not one this caller may read: back to the list, not a dead end.
		$state->set( 'footprint', 0 )->set( 'fpName', '' );
		$fp = 0;
	}
	// Another folder, search or order is another list, and a list starts at
	// its first page. The page number may still be the last list's: the
	// window sends its whole state with every request, so any of them can
	// be the first to carry the new search.
	$list_key = implode( '|', array( $state->get( 'section' ), $state->get( 'query' ), $state->get( 'sort' ) ) );
	if ( '' !== $state->get( 'listKey' ) && $state->get( 'listKey' ) !== $list_key ) {
		$state->set( 'page', 1 )->set( 'reload', 0 );
	}
	$state->set( 'listKey', $list_key );
	$listed = clone $state;
	if ( (int) $state->get( 'reload' ) > 0 ) {
		$listed->set( 'page', (int) $state->get( 'reload' ) );
		$state->set( 'reload', 0 );
	}
	$is_post   = $section && 'post' === $section['kind'] && empty( $section['flat'] );
	$is_agents = $section && 'agent' === $section['kind'];
	$list      = null;
	if ( $section && ! $is_agents && 0 === $into && 0 === $fp ) {
		$list = fetch( $os, $section, $listed );
		// The page the window was scrolled to may be gone with its items.
		$state->set( 'page', min( (int) $state->get( 'page' ), $list['pages'] ) );
	}
	$choices   = $is_post ? edit_choices() : array(
		'authors'    => array(),
		'categories' => array(),
		'tags'       => array(),
	);
	return array(
		'siteName'       => (string) get_bloginfo( 'name' ),
		// Whether the agents REST routes exist — gates the "Send to"
		// menu intake's cache warm-up client-side.
		'agentsEnabled'  => function_exists( 'openstation_agents_enabled' ) && openstation_agents_enabled(),
		'sections'       => $with_counts,
		'groups'         => $group_list,
		'sortOptions'    => $section
			? array_map(
				static function ( $row ) {
					return $row[0];
				},
				sort_options( $section )
			)
			: (object) array(),
		'list'           => $list,
		'detail'         => $section && ! $is_agents && 0 === $into && 0 === $fp && $item > 0 ? detail( $os, $section, $item ) : null,
		'agents'         => $is_agents ? agents_payload( $os, $state ) : null,
		'folder'         => $section && $into > 0 ? folder( $os, $section, $into ) : null,
		'sub'            => $section && $into > 0 && '' !== $relation ? sub( $os, $section, $into, $relation ) : null,
		'subDetail'      => $section && $into > 0 && '' !== $relation && $item > 0
			? sub_detail( $os, $section, $into, $relation, $item )
			: null,
		'authors'        => $choices['authors'],
		'categories'     => $choices['categories'],
		'tags'           => $choices['tags'],
		'previewActions' => preview_actions( $os ),
		// The list view's remembered column choices, per section.
		// An object even when empty — the client indexes it by id.
		'hiddenColumns'  => (object) hidden_columns( $os ),
	);
}
