<?php
/**
 * OpenStation Preferences — the settings window, as an OpenStation app.
 *
 * THE Preferences window: the App Framework rebuild replaced the
 * legacy JS-registered native window and its lazy panel bundle, and
 * claims its id — `desktop-mode-os-settings` is a frozen identifier
 * (see AGENTS.md), so saved sessions, the System tile's flyout row,
 * `wp.os.openOsSettings()` and the default-window marker keep working
 * unchanged. The window is this file; the body is `os-settings.os.ts`,
 * a client view painting every page from the shell's settings store
 * through the public `wp.os` API.
 *
 * The settings are NOT this app's state — they are per-user meta the
 * shell applies before its first paint (`includes/os-settings.php`,
 * `src/settings/`). This app's state is the page; its server surface
 * is the handful of writes that are site truth rather than a
 * preference, plus `data()` for the facts that can change mid-session.
 *
 * (Header kept short on purpose: Plugin Check's direct-access scan
 * reads only the first 50 raw lines, and the guard below must land
 * inside that window.)
 *
 * @package OpenStation
 */

namespace OpenStation\Apps\OsSettings;

use OpenStation\App;
use OpenStation\App\Os;
use OpenStation\App\State;

// Direct access, unless a standalone host is booting on bare PHP.
if ( ! defined( 'ABSPATH' ) ) {
	defined( 'OPENSTATION_STANDALONE' ) || exit;
}

/** The window id — a frozen identifier, see the file header. */
const ID = 'desktop-mode-os-settings';

/**
 * The gear the Preferences window wears — the same eight-toothed
 * annulus the System tile's flyout draws (`src/ui/gear-icon.ts`).
 * Hand-drawn rather than `dashicons-admin-generic`, which is also the
 * fallback every registry hands a plugin that registered without art:
 * the one window that should be findable at a glance would have
 * looked exactly like the tiles nobody bothered to draw. Drawn in
 * `currentColor`, like every other piece of shell art.
 *
 * @return string SVG markup.
 */
function gear_svg() {
	$teeth = '';
	for ( $i = 0; $i < 8; $i++ ) {
		$teeth .= sprintf(
			'<rect x="28" y="5" width="8" height="12" rx="2" fill="currentColor" transform="rotate(%d 32 32)"/>',
			45 * $i
		);
	}
	return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' . $teeth
		. '<circle cx="32" cy="32" r="15.5" fill="none" stroke="currentColor" stroke-width="9"/></svg>';
}

/**
 * Refuse an action that changes SITE truth to anyone who may not.
 * The app itself is open to every shell user; these actions are not.
 *
 * @param Os $os Host handle.
 * @return void
 * @throws \RuntimeException When the acting user lacks `manage_options`.
 */
function require_admin( Os $os ) {
	if ( ! $os->can( 'manage_options' ) ) {
		throw new \RuntimeException( esc_html__( 'You are not allowed to change site-wide options.', 'desktop-mode' ) );
	}
}

/**
 * "Navigation by role": the roles an administrator can hide items for, and
 * what each one hides.
 *
 * @return array{roles: array<int,array{slug: string, name: string}>, hidden: array<string,string[]>}
 */
function role_navigation() {
	$roles = array();
	foreach ( openstation_role_navigation_roles() as $slug => $name ) {
		$roles[] = array(
			'slug' => $slug,
			'name' => $name,
		);
	}
	return array(
		'roles'  => $roles,
		'hidden' => openstation_get_role_navigation(),
	);
}

/**
 * The server facts the client view paints from — the ones that can
 * change while the window is open. The `focus` lifecycle action
 * recomputes them whenever the window regains focus, which is how the
 * AI toggle un-gates after the user connects a provider elsewhere.
 *
 * @param State $state Unused — nothing here depends on the page.
 * @param Os    $os    Host handle.
 * @return array<string,mixed>
 */
function data( State $state, Os $os ) {
	$admin = $os->can( 'manage_options' );
	return array(
		'isAdmin'                => $admin,
		'canUpload'              => $os->can( 'upload_files' ),
		'canManageDesktopThemes' => function_exists( 'openstation_desktop_theme_upload_capability' )
			&& $os->can( openstation_desktop_theme_upload_capability() ),
		'extendedOptions'        => $admin && function_exists( 'openstation_get_extended_options' )
			? openstation_get_extended_options()
			: null,
		'roleNavigation'         => $admin && function_exists( 'openstation_get_role_navigation' )
			? role_navigation()
			: null,
		'siteWallpaper'          => $admin && function_exists( 'openstation_get_site_wallpaper' )
			? openstation_get_site_wallpaper() ?? array( 'wallpaper' => '' )
			: null,
		'aiAssistant'            => function_exists( 'openstation_ai_assistant_config' )
			? openstation_ai_assistant_config( $os->auth->user_id() )
			: null,
	);
}

/**
 * Extended Options: merged over the stored set, then a menu refresh —
 * every option gates a server-side registration (`games` decides
 * whether the games module loads at all), and the shell only learns
 * what the server registers from a fresh payload.
 *
 * @param State               $state Unused.
 * @param Os                  $os    Host handle.
 * @param array<string,mixed> $args  `options` (array of bools).
 * @return void
 */
function extended_action( State $state, Os $os, array $args ) {
	require_admin( $os );
	if ( function_exists( 'openstation_save_extended_options' ) ) {
		openstation_save_extended_options( isset( $args['options'] ) && is_array( $args['options'] ) ? $args['options'] : array() );
	}
	$os->refresh_menu();
}

/**
 * Show or hide one navigation item for one role. No menu refresh: it
 * never changes the acting administrator's own navigation.
 *
 * @param State               $state Unused.
 * @param Os                  $os    Host handle.
 * @param array<string,mixed> $args  `role`, `menu` (navigation item id), `visible` (bool), `shell` (bool: an app or a control, not only an admin menu).
 * @return void
 * @throws \RuntimeException When the change is refused or not stored.
 */
function role_menu_action( State $state, Os $os, array $args ) {
	require_admin( $os );
	$role = isset( $args['role'] ) && is_string( $args['role'] ) ? $args['role'] : '';
	$menu = isset( $args['menu'] ) && is_string( $args['menu'] ) ? $args['menu'] : '';
	// A request that does not say which way, or what it names, must not pick one.
	$says = is_bool( $args['visible'] ?? null ) && is_bool( $args['shell'] ?? null );
	if ( ! $says || ! openstation_save_role_menu( $role, $menu, $args['visible'], $args['shell'] ) ) {
		throw new \RuntimeException( esc_html__( 'That item could not be changed for that role.', 'desktop-mode' ) );
	}
}

/**
 * Set the site wallpaper, or clear it and its lock with an explicit null.
 *
 * @param State               $state Unused.
 * @param Os                  $os    Host handle.
 * @param array<string,mixed> $args  `wallpaper` (settings-shaped array, or null).
 * @return void
 * @throws \RuntimeException When the change is refused or not stored.
 */
function site_wallpaper_action( State $state, Os $os, array $args ) {
	require_admin( $os );
	if ( ! array_key_exists( 'wallpaper', $args ) || ! openstation_save_site_wallpaper( $args['wallpaper'] ) ) {
		throw new \RuntimeException( esc_html__( 'The site wallpaper could not be changed.', 'desktop-mode' ) );
	}
}

/**
 * Lock the site wallpaper for everyone else, or unlock it.
 *
 * @param State               $state Unused.
 * @param Os                  $os    Host handle.
 * @param array<string,mixed> $args  `locked` (bool).
 * @return void
 * @throws \RuntimeException When the change is refused or not stored.
 */
function site_wallpaper_lock_action( State $state, Os $os, array $args ) {
	require_admin( $os );
	if ( ! is_bool( $args['locked'] ?? null ) || ! openstation_lock_site_wallpaper( $args['locked'] ) ) {
		throw new \RuntimeException( esc_html__( 'The site wallpaper could not be locked or unlocked.', 'desktop-mode' ) );
	}
}

/**
 * "Delete folder sharing data" — drops every shares table, the same
 * destructive cleanup the files REST route performs.
 *
 * @param State $state Unused.
 * @param Os    $os    Host handle.
 * @return void
 */
function purge_shares_action( State $state, Os $os ) {
	require_admin( $os );
	if ( ! function_exists( 'openstation_files_rest_purge_sharing_tables' ) ) {
		$os->toast( __( 'Files REST endpoint is not available.', 'desktop-mode' ) );
		return;
	}
	$response = openstation_files_rest_purge_sharing_tables();
	$dropped  = $response instanceof \WP_REST_Response ? (array) $response->get_data()['dropped'] : array();
	$os->toast(
		sprintf(
			/* translators: %d: number of tables dropped. */
			__( 'Folder sharing data deleted. (%d tables)', 'desktop-mode' ),
			count( $dropped )
		)
	);
}

return App::define( ID )
	// Not translated: the product's own name, as the legacy window had it.
	->title( 'OpenStation Preferences' )
	->icon( gear_svg() )
	->size( 820, 720 )
	->min_size( 560, 480 )
	// No launcher of its own: the System tile's flyout row opens it
	// and answers for it on the rail (`NavItem.answersFor`), exactly
	// as before. `wp.os.openOsSettings()` is the portable opener.
	->placement( 'none' )
	// The settings are the user's own, so the network admin's shell
	// offers the window too; its site options there are the main site's.
	->admin( 'any' )
	->capabilities( 'read' )
	// `data()` is a handful of capability checks and options, so it
	// ships with the window and the pages paint the moment the window
	// opens — as the legacy panel did — instead of behind a spinner for
	// the length of the `mount` round trip.
	->prefetch()
	// The page is the whole declared state; the settings live in the
	// shell's store and reach the view through `wp.os.getOsSettings()`.
	->state( array( 'tab' => 'appearance' ) )
	// `wp.os.openOsSettings( { tabId } )` lands on the page it named.
	->mount(
		static function ( State $state, Os $os ) {
			$tab = sanitize_key( (string) $os->param( 'tab', '' ) );
			if ( '' !== $tab ) {
				$state->set( 'tab', $tab );
			}
		}
	)
	->action( 'extended', __NAMESPACE__ . '\extended_action' )
	->action( 'role-menu', __NAMESPACE__ . '\role_menu_action' )
	->action( 'site-wallpaper', __NAMESPACE__ . '\site_wallpaper_action' )
	->action( 'site-wallpaper-lock', __NAMESPACE__ . '\site_wallpaper_lock_action' )
	->action(
		'reset-intros',
		static function ( State $state, Os $os ) {
			if ( function_exists( 'openstation_clear_seen_intros' ) ) {
				openstation_clear_seen_intros( $os->auth->user_id() );
			}
		}
	)
	->action( 'purge-shares', __NAMESPACE__ . '\purge_shares_action' )
	// Regaining focus re-probes the server facts: nothing to run, the
	// recomputed `data()` is the point.
	->action( 'focus', static function () {} )
	->data( __NAMESPACE__ . '\data' )
	// The static facts, shipped once with the window config.
	->config(
		array(
			'mediaUrl'         => esc_url_raw( rest_url( 'wp/v2/media' ) ),
			'desktopThemesUrl' => esc_url_raw( rest_url( 'desktop-mode/v1/desktop-themes' ) ),
			'aboutFeedUrl'     => esc_url_raw(
				add_query_arg(
					array(
						'action' => 'openstation_about_feed',
						'nonce'  => wp_create_nonce( 'openstation_about_feed' ),
					),
					admin_url( 'admin-ajax.php' )
				)
			),
			'pluginUrl'        => esc_url_raw( untrailingslashit( OPENSTATION_URL ) ),
			'pluginVersion'    => OPENSTATION_VERSION,
		)
	);
