<?php
/**
 * Tests for the admin-menu signature the chromeless bridge ships on
 * every page so the shell can live-refresh the dock when the menu
 * changes off the plugins/themes/update allowlist (GH#325) — e.g. a
 * custom post type registered through a settings tool.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 *
 * @covers ::openstation_menu_signature
 * @covers ::openstation_resync_shell_dock_after_admin_head
 * @covers ::openstation_menu_refresh_probe_payload
 */
class Tests_OpenStation_MenuSignature extends WP_UnitTestCase {

	protected static $admin_id;

	protected $original_menu;
	protected $original_submenu;
	protected $original_pagenow;

	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ) {
		self::$admin_id = $factory->user->create( array( 'role' => 'administrator' ) );
	}

	public function set_up() {
		parent::set_up();
		global $menu, $submenu;
		$this->original_menu    = $menu;
		$this->original_submenu = $submenu;
		$this->original_pagenow = $GLOBALS['pagenow'] ?? null;
		$menu                   = array();
		$submenu                = array();
		wp_set_current_user( self::$admin_id );
	}

	public function tear_down() {
		global $menu, $submenu;
		$menu               = $this->original_menu;
		$submenu            = $this->original_submenu;
		$GLOBALS['pagenow'] = $this->original_pagenow;
		$boot_menu_sig      = &openstation_shell_boot_menu_sig();
		$boot_menu_sig      = null;
		unset( $_GET['openstation_chromeless'], $_GET['openstation_menu_refresh'] );
		wp_scripts()->add_data( 'openstation', 'before', array() );
		wp_scripts()->add_data( 'openstation', 'data', '' );
		parent::tear_down();
	}

	/**
	 * Helper: build a $menu row in the canonical 7-element layout used
	 * throughout wp-admin/menu.php.
	 */
	private function make_menu_row( $title, $cap, $slug, $icon = 'dashicons-admin-post' ) {
		return array(
			$title,
			$cap,
			$slug,
			'',
			'',
			'menu-' . sanitize_key( str_replace( array( '.', '?', '=' ), '-', $slug ) ),
			$icon,
		);
	}

	public function test_returns_empty_string_when_menu_is_empty() {
		global $menu;
		$menu = array();
		$this->assertSame( '', openstation_menu_signature() );
	}

	public function test_is_a_stable_md5_for_a_given_menu() {
		global $menu;
		$menu = array(
			$this->make_menu_row( 'Dashboard', 'read', 'index.php' ),
			$this->make_menu_row( 'Posts', 'edit_posts', 'edit.php' ),
		);

		$first  = openstation_menu_signature();
		$second = openstation_menu_signature();

		$this->assertMatchesRegularExpression( '/^[0-9a-f]{32}$/', $first );
		$this->assertSame( $first, $second, 'Signature must be deterministic for an unchanged menu.' );
	}

	/**
	 * The core GH#325 scenario: a new top-level menu (e.g. a custom post
	 * type registered by a settings tool) must move the signature so the
	 * shell knows to refresh.
	 */
	public function test_changes_when_a_top_level_menu_is_added() {
		global $menu;
		$menu = array(
			$this->make_menu_row( 'Dashboard', 'read', 'index.php' ),
		);
		$before = openstation_menu_signature();

		$menu[] = $this->make_menu_row( 'Books', 'edit_posts', 'edit.php?post_type=book', 'dashicons-book-alt' );
		$after  = openstation_menu_signature();

		$this->assertNotSame( $before, $after );
	}

	public function test_changes_when_a_menu_is_removed() {
		global $menu;
		$menu = array(
			$this->make_menu_row( 'Dashboard', 'read', 'index.php' ),
			$this->make_menu_row( 'Books', 'edit_posts', 'edit.php?post_type=book' ),
		);
		$before = openstation_menu_signature();

		array_pop( $menu );
		$after = openstation_menu_signature();

		$this->assertNotSame( $before, $after );
	}

	public function test_changes_when_a_title_is_renamed() {
		global $menu;
		$menu   = array( $this->make_menu_row( 'Books', 'edit_posts', 'edit.php?post_type=book' ) );
		$before = openstation_menu_signature();

		$menu[0][0] = 'Publications';
		$after      = openstation_menu_signature();

		$this->assertNotSame( $before, $after );
	}

	/**
	 * Transient update badges (`<span class="update-plugins count-N">`)
	 * ride inside the menu title HTML and fluctuate constantly. They
	 * must NOT move the signature — otherwise the dock would refresh on
	 * every moderation/update-count tick. Mirrors the badge-strip in
	 * openstation_build_dock_items().
	 */
	public function test_ignores_update_badge_count_changes() {
		global $menu;
		$menu = array(
			array(
				'Plugins <span class="update-plugins count-2"><span class="plugin-count">2</span></span>',
				'activate_plugins',
				'plugins.php',
				'',
				'',
				'menu-plugins',
				'dashicons-admin-plugins',
			),
		);
		$two = openstation_menu_signature();

		// Same menu, only the badge count moved 2 -> 5.
		$menu[0][0] = 'Plugins <span class="update-plugins count-5"><span class="plugin-count">5</span></span>';
		$five       = openstation_menu_signature();

		$this->assertSame( $two, $five, 'A changing update badge count must not churn the signature.' );
	}

	public function test_reflects_submenu_additions() {
		global $menu, $submenu;
		$menu                = array( $this->make_menu_row( 'Posts', 'edit_posts', 'edit.php' ) );
		$submenu['edit.php'] = array(
			array( 'All Posts', 'edit_posts', 'edit.php' ),
		);
		$before = openstation_menu_signature();

		$submenu['edit.php'][] = array( 'Add New', 'edit_posts', 'post-new.php' );
		$after                 = openstation_menu_signature();

		$this->assertNotSame( $before, $after, 'A new submenu entry must move the signature.' );
	}

	/**
	 * Core's Customize links carry the page being viewed as `return=`, so
	 * two pages of the same menu must still report the same signature, or
	 * every window load spends a refresh probe.
	 */
	public function test_ignores_the_customize_return_url() {
		global $menu, $submenu;
		$menu    = array( $this->make_menu_row( 'Appearance', 'edit_theme_options', 'themes.php' ) );
		$on_page = static function ( $request_uri ) {
			$customize = add_query_arg( 'return', urlencode( $request_uri ), 'customize.php' );
			$header    = add_query_arg( array( 'autofocus' => array( 'control' => 'header_image' ) ), $customize );
			return array(
				array( 'Customize', 'edit_theme_options', esc_url( $customize ) ),
				array( 'Header', 'edit_theme_options', esc_url( $header ) ),
			);
		};

		$submenu['themes.php'] = $on_page( '/wp-admin/index.php?openstation_chromeless=1' );
		$dashboard             = openstation_menu_signature();
		$submenu['themes.php'] = $on_page( '/wp-admin/users.php?openstation_chromeless=1' );
		$users                 = openstation_menu_signature();

		$this->assertSame( $dashboard, $users );
	}

	/**
	 * The signature is computed against the *current user's*
	 * capability-passing view — the same gate the dock uses. A menu the
	 * viewer can't see must neither appear in nor churn the signature,
	 * so activation of an admin-only tool never triggers a wasted
	 * refresh for a lower-privileged user.
	 */
	public function test_respects_capability_gating() {
		global $menu;
		$subscriber_id = self::factory()->user->create( array( 'role' => 'subscriber' ) );
		wp_set_current_user( $subscriber_id );

		$menu   = array( $this->make_menu_row( 'Dashboard', 'read', 'index.php' ) );
		$before = openstation_menu_signature();

		// Add a menu the subscriber cannot access.
		$menu[] = $this->make_menu_row( 'Settings', 'manage_options', 'options-general.php' );
		$after  = openstation_menu_signature();

		$this->assertSame( $before, $after, 'An item the viewer lacks the cap for must not move their signature.' );
	}

	/**
	 * Separator rows carry no slug/title the dock renders; they must be
	 * skipped so a Core reshuffle of separators doesn't churn the hash.
	 */
	public function test_ignores_separators() {
		global $menu;
		$menu = array(
			$this->make_menu_row( 'Dashboard', 'read', 'index.php' ),
			array( '', 'read', 'separator1', '', 'wp-menu-separator' ),
			$this->make_menu_row( 'Posts', 'edit_posts', 'edit.php' ),
		);
		$with_separator = openstation_menu_signature();

		unset( $menu[1] );
		$menu           = array_values( $menu );
		$without        = openstation_menu_signature();

		$this->assertSame( $with_separator, $without );
	}

	/**
	 * Settings with a page registered on `admin_menu`, the shape a
	 * plugin hiding that page on `admin_head` leaves before the hook.
	 */
	private function seed_settings_with_hidden_page() {
		global $menu, $submenu;
		$menu    = array( $this->make_menu_row( 'Settings', 'manage_options', 'options-general.php' ) );
		$submenu = array(
			'options-general.php' => array(
				array( 'General', 'manage_options', 'options-general.php' ),
				array( 'Reading', 'manage_options', 'options-reading.php' ),
				array( 'Hidden Plugin Page', 'manage_options', 'hidden-plugin-page' ),
			),
		);
	}

	/**
	 * The shell config is built on `admin_enqueue_scripts`, before a
	 * plugin hides its page on `admin_head`; classic wp-admin prints
	 * the menu after that hook and never shows the row. The boot page
	 * must re-send the dock the menu ends up with.
	 */
	public function test_boot_dock_follows_a_menu_edited_on_admin_head() {
		openstation_register_assets();
		$this->seed_settings_with_hidden_page();
		$boot_menu_sig = &openstation_shell_boot_menu_sig();
		$boot_menu_sig = openstation_menu_signature();

		// Unchanged menu: nothing to re-send.
		openstation_resync_shell_dock_after_admin_head();
		$this->assertEmpty( wp_scripts()->get_data( 'openstation', 'before' ) );

		remove_submenu_page( 'options-general.php', 'hidden-plugin-page' );
		openstation_resync_shell_dock_after_admin_head();

		$before = implode( "\n", (array) wp_scripts()->get_data( 'openstation', 'before' ) );
		$this->assertStringContainsString( wp_json_encode( openstation_menu_signature() ), $before );
		$this->assertStringContainsString( 'Reading', $before );
		$this->assertStringNotContainsString( 'Hidden Plugin Page', $before );

		// The mechanism: the handle still prints in the footer, after
		// `admin_head`, and the patch lands between the localized
		// config and the bundle.
		$this->assertSame( 1, wp_scripts()->get_data( 'openstation', 'group' ) );
		wp_localize_script( 'openstation', 'openStationConfig', array( 'dockItems' => array() ) );
		ob_start();
		wp_scripts()->do_item( 'openstation', 1 );
		$printed = (string) ob_get_clean();
		$config  = strpos( $printed, 'var openStationConfig' );
		$patch   = strpos( $printed, 'openStationConfig.dockItems=' );
		$bundle  = strpos( $printed, 'id="openstation-js"' );
		$this->assertIsInt( $config );
		$this->assertIsInt( $patch );
		$this->assertIsInt( $bundle );
		$this->assertLessThan( $patch, $config );
		$this->assertLessThan( $bundle, $patch );
	}

	/**
	 * The refresh probe exits on `admin_init`, so without a replay of
	 * `admin_head` it hands the shell the row every real page drops.
	 */
	public function test_probe_payload_drops_entries_removed_on_admin_head() {
		$this->seed_settings_with_hidden_page();
		$hide = static function () {
			remove_submenu_page( 'options-general.php', 'hidden-plugin-page' );
		};
		add_action( 'admin_head', $hide );

		// Core's own `admin_head` callbacks read the request URI, which
		// a real probe request always carries and the CLI does not.
		$request_uri            = $_SERVER['REQUEST_URI'] ?? null;
		$_SERVER['REQUEST_URI'] = '/wp-admin/admin.php?openstation_menu_refresh=1';

		$this->assertSame( 0, did_action( 'admin_head' ) );
		$payload = openstation_menu_refresh_probe_payload();
		remove_action( 'admin_head', $hide );

		if ( null === $request_uri ) {
			unset( $_SERVER['REQUEST_URI'] );
		} else {
			$_SERVER['REQUEST_URI'] = $request_uri;
		}

		$dock = wp_json_encode( $payload['dockItems'] );
		$this->assertStringContainsString( 'Reading', $dock );
		$this->assertStringNotContainsString( 'Hidden Plugin Page', $dock );
	}

	/**
	 * What the bridge puts in a page for its script.
	 *
	 * @param string $pagenow The page.
	 * @return array
	 */
	private function bridge_data( $pagenow ) {
		$GLOBALS['pagenow'] = $pagenow;
		openstation_chromeless_bridge_script();
		$lines = wp_scripts()->get_data( 'os-chromeless-bridge', 'before' );
		$data  = substr( end( $lines ), strlen( 'window.__osChromelessData = ' ), -1 );
		return json_decode( preg_replace( '/([{,] )(_\w+):/', '$1"$2":', $data ), true );
	}

	/**
	 * The menu a new plugin adds is in the dock without a reload, because
	 * the pages that install, turn on or switch something send the whole
	 * menu, as a probe does. Another page sends the signature, and the
	 * shell asks for the menu when that is new.
	 *
	 * @covers ::openstation_chromeless_bridge_script
	 */
	public function test_a_page_that_changes_the_menu_sends_all_of_it() {
		global $menu;
		$menu = array( $this->make_menu_row( 'Books', 'read', 'acme-books' ) );
		update_user_meta( self::$admin_id, 'desktop_mode_mode', '1' );
		$_GET['openstation_chromeless'] = '1';

		foreach ( array( 'plugins.php', 'plugin-install.php', 'update.php', 'themes.php' ) as $pagenow ) {
			$data = $this->bridge_data( $pagenow );
			$this->assertSame( array( 'Books' ), wp_list_pluck( $data['_menuPayload']['dockItems'], 'title' ), $pagenow );
			$this->assertNull( $data['_menuSig'], $pagenow );
		}

		$data = $this->bridge_data( 'edit.php' );
		$this->assertNull( $data['_menuPayload'], 'The menu takes long to build.' );
		$this->assertSame( openstation_menu_signature(), $data['_menuSig'] );

		$_GET['openstation_menu_refresh'] = '1';
		$this->assertSame( array( 'Books' ), wp_list_pluck( $this->bridge_data( 'edit.php' )['_menuPayload']['dockItems'], 'title' ) );
	}
}
