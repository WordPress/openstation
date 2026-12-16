<?php
/**
 * OpenStation — navigation items hidden by role.
 *
 * An administrator picks the admin menus, apps and OpenStation controls
 * a role should not see (Preferences → Navigation → Navigation by
 * role). A hidden menu leaves the dock items and the command palette's
 * menu map here. Apps and controls are registered in the browser, so
 * their ids travel in the shell config and `src/nav/` drops them.
 *
 * This hides launchers and nothing else: no capability changes and no
 * request is blocked, so the page or app still opens from a link, a
 * command or code. Keeping people out is a capability's job.
 *
 * @package OpenStation
 */

defined( 'ABSPATH' ) || exit;

/** The `wp_options` key: role slug => list of hidden navigation item ids. */
const OPENSTATION_ROLE_NAVIGATION_KEY = 'openstation_role_navigation';

/** The `wp_options` key: which of those ids are apps and controls. */
const OPENSTATION_ROLE_NAVIGATION_SHELL_IDS_KEY = 'openstation_role_navigation_shell_ids';

/** How many roles, and how many ids per role, the option holds. */
const OPENSTATION_ROLE_NAVIGATION_MAX_ROLES = 64;
const OPENSTATION_ROLE_NAVIGATION_MAX_IDS   = 256;

/**
 * The stored map, sanitized. Ids and roles nothing registers right now
 * are kept: a deactivated plugin's item is still hidden when the plugin
 * comes back.
 *
 * @return array<string,string[]> Role slug => hidden navigation item ids.
 */
function openstation_get_role_navigation() {
	$raw = get_option( OPENSTATION_ROLE_NAVIGATION_KEY, array() );
	if ( ! is_array( $raw ) ) {
		return array();
	}

	$map = array();
	foreach ( $raw as $role => $ids ) {
		if ( ! is_string( $role ) || ! is_array( $ids ) ) {
			continue;
		}
		$role = sanitize_key( $role );
		$ids  = array_map( 'sanitize_key', array_filter( $ids, 'is_string' ) );
		$ids  = array_values( array_unique( array_diff( $ids, array( '' ) ) ) );
		if ( '' === $role || ! $ids ) {
			continue;
		}
		$map[ $role ] = array_slice( $ids, 0, OPENSTATION_ROLE_NAVIGATION_MAX_IDS );
	}
	return array_slice( $map, 0, OPENSTATION_ROLE_NAVIGATION_MAX_ROLES, true );
}

/**
 * The roles an item can be hidden for: every registered role that does
 * not hold `manage_options`, in WordPress's own order.
 *
 * @return array<string,string> Role slug => translated name.
 */
function openstation_role_navigation_roles() {
	$roles = array();
	foreach ( wp_roles()->get_names() as $slug => $name ) {
		if ( ! get_role( $slug )->has_cap( 'manage_options' ) ) {
			$roles[ sanitize_key( $slug ) ] = translate_user_role( $name );
		}
	}
	return $roles;
}

/**
 * The stored ids that name an app or a control. Only these are sent to
 * the browser: the server cannot tell them from admin menus by itself,
 * because tiles are registered in JavaScript, so the administrator's
 * shell says which is which when it saves.
 *
 * @return string[] Navigation item ids.
 */
function openstation_role_navigation_shell_ids() {
	$ids = get_option( OPENSTATION_ROLE_NAVIGATION_SHELL_IDS_KEY, array() );
	return is_array( $ids ) ? array_map( 'sanitize_key', array_filter( $ids, 'is_string' ) ) : array();
}

/**
 * Remember that an id names an app or a control. Ids no role hides any
 * more are dropped on the way.
 *
 * @param string $id Sanitized navigation item id.
 * @return bool Whether the id is stored.
 */
function openstation_add_role_navigation_shell_id( $id ) {
	$ids = openstation_role_navigation_shell_ids();
	if ( in_array( $id, $ids, true ) ) {
		return true;
	}
	$hidden = array_merge( array(), ...array_values( openstation_get_role_navigation() ) );
	$ids    = array_values( array_intersect( $ids, $hidden ) );
	$ids[]  = $id;
	return update_option( OPENSTATION_ROLE_NAVIGATION_SHELL_IDS_KEY, $ids, false );
}

/**
 * Show or hide one navigation item for one role. Everything else in the
 * stored map stays as it is.
 *
 * @param string $role     Role slug.
 * @param string $menu_id  Navigation item id.
 * @param bool   $visible  Whether the role sees the item.
 * @param bool   $in_shell Whether the item is an app or a control, which
 *                         the shell has to hide. Default false: an admin
 *                         menu, which the server hides.
 * @return bool Whether the stored map now says so. False when the role
 *              cannot be configured, the id is empty or a cap is reached.
 */
function openstation_save_role_menu( $role, $menu_id, $visible, $in_shell = false ) {
	$role    = sanitize_key( $role );
	$menu_id = sanitize_key( $menu_id );
	if ( '' === $menu_id || ! isset( openstation_role_navigation_roles()[ $role ] ) ) {
		return false;
	}
	// Before the map: an app stored as hidden without this would still show.
	if ( $in_shell && ! $visible && ! openstation_add_role_navigation_shell_id( $menu_id ) ) {
		return false;
	}

	$map = openstation_get_role_navigation();
	$ids = $map[ $role ] ?? array();
	if ( in_array( $menu_id, $ids, true ) !== (bool) $visible ) {
		return true;
	}

	if ( $visible ) {
		$ids = array_values( array_diff( $ids, array( $menu_id ) ) );
	} else {
		$ids[] = $menu_id;
	}
	$map[ $role ] = $ids;
	if ( ! $ids ) {
		unset( $map[ $role ] );
	}
	if ( count( $map ) > OPENSTATION_ROLE_NAVIGATION_MAX_ROLES || count( $ids ) > OPENSTATION_ROLE_NAVIGATION_MAX_IDS ) {
		return false;
	}
	return update_option( OPENSTATION_ROLE_NAVIGATION_KEY, $map, false );
}

/**
 * The navigation items hidden for a user.
 *
 * Someone who holds `manage_options` is never filtered, so an
 * administrator always configures from the full list. Someone with
 * several roles loses an item only when every one of them hides it.
 *
 * @param int $user_id User id.
 * @return string[] Navigation item ids.
 */
function openstation_role_hidden_menu_ids( $user_id ) {
	$user = get_userdata( $user_id );
	if ( ! $user || ! $user->roles || user_can( $user, 'manage_options' ) ) {
		return array();
	}

	$map    = openstation_get_role_navigation();
	$hidden = null;
	foreach ( $user->roles as $role ) {
		$ids    = $map[ sanitize_key( $role ) ] ?? array();
		$hidden = null === $hidden ? $ids : array_intersect( $hidden, $ids );
	}
	return array_values( $hidden );
}

/**
 * Drops the current user's hidden menus from the dock items.
 *
 * @param array[] $items Dock items.
 * @return array[]
 */
function openstation_filter_role_dock_items( $items ) {
	$hidden = openstation_role_hidden_menu_ids( get_current_user_id() );
	return array_values(
		array_filter(
			$items,
			static function ( $item ) use ( $hidden ) {
				return ! in_array( sanitize_key( $item['id'] ?? '' ), $hidden, true );
			}
		)
	);
}
// Late, so it also covers items plugins add at the default priority, with
// room after it for a site that wants the last word.
add_filter( 'openstation_dock_items', 'openstation_filter_role_dock_items', 100 );

/**
 * The dock items the role setting took away from the current user.
 *
 * A hidden menu's page still opens, as the first window among others,
 * and the dock list is where that window gets its title and icon.
 *
 * @return array[] Dock items.
 */
function openstation_role_hidden_dock_items() {
	$hidden = openstation_role_hidden_menu_ids( get_current_user_id() );
	if ( ! $hidden || ! remove_filter( 'openstation_dock_items', 'openstation_filter_role_dock_items', 100 ) ) {
		return array();
	}
	$items = openstation_build_dock_items();
	add_filter( 'openstation_dock_items', 'openstation_filter_role_dock_items', 100 );

	return array_values(
		array_filter(
			$items,
			static function ( $item ) use ( $hidden ) {
				return in_array( sanitize_key( $item['id'] ?? '' ), $hidden, true );
			}
		)
	);
}

/**
 * Tells the shell which apps and controls the current user's role does not
 * get. Hidden admin menus are left out: the shell has no use for them, and
 * an id can name a plugin or post type the user has no access to.
 *
 * @param array $config Shell config blob.
 * @return array
 */
function openstation_role_navigation_inject_shell_config( $config ) {
	if ( ! is_array( $config ) ) {
		return $config;
	}
	$config['roleHiddenNav'] = array_values(
		array_intersect(
			openstation_role_hidden_menu_ids( get_current_user_id() ),
			openstation_role_navigation_shell_ids()
		)
	);
	return $config;
}
add_filter( 'openstation_shell_config', 'openstation_role_navigation_inject_shell_config', 20 );
