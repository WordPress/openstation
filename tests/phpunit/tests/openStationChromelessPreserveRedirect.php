<?php
/**
 * Tests for openstation_chromeless_preserve_redirect() — the wp_redirect
 * filter that re-appends `openstation_chromeless=1` to same-site admin redirects so
 * chromeless iframes don't "break out" of chromeless mode after a
 * POST-then-redirect flow (e.g., saving a classic-editor post).
 *
 * @package OpenStation
 *
 * @group openstation
 */
class Tests_OpenStationChromelessPreserveRedirect extends WP_UnitTestCase {

	protected static $admin_id;

	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ) {
		self::$admin_id = $factory->user->create( array( 'role' => 'administrator' ) );
	}

	/**
	 * `$pagenow` as the test bootstrap left it.
	 *
	 * @var string|null
	 */
	protected $pagenow;

	public function set_up() {
		parent::set_up();
		set_current_screen( 'dashboard' );
		wp_set_current_user( self::$admin_id );
		$this->pagenow = $GLOBALS['pagenow'] ?? null;
	}

	public function tear_down() {
		delete_user_meta( self::$admin_id, 'desktop_mode_mode' );
		delete_transient( openstation_plugins_handoff_key( self::$admin_id ) );
		unset( $_GET['openstation_chromeless'], $_SERVER['REQUEST_URI'], $_SERVER['HTTP_SEC_FETCH_MODE'] );
		$GLOBALS['pagenow'] = $this->pagenow;
		parent::tear_down();
	}

	private function enter_chromeless() {
		update_user_meta( self::$admin_id, 'desktop_mode_mode', '1' );
		$_GET['openstation_chromeless'] = '1';
	}

	/**
	 * @covers ::openstation_chromeless_preserve_redirect
	 */
	public function test_appends_flag_to_admin_redirect_in_chromeless() {
		$this->enter_chromeless();

		$filtered = openstation_chromeless_preserve_redirect( admin_url( 'edit.php' ) );

		$this->assertStringContainsString( 'openstation_chromeless=1', $filtered );
	}

	/**
	 * @covers ::openstation_chromeless_preserve_redirect
	 */
	public function test_leaves_admin_redirect_alone_when_not_chromeless() {
		$location = admin_url( 'edit.php' );

		$this->assertSame( $location, openstation_chromeless_preserve_redirect( $location ) );
	}

	/**
	 * @covers ::openstation_chromeless_preserve_redirect
	 */
	public function test_leaves_non_admin_redirect_alone() {
		$this->enter_chromeless();

		$location = home_url( '/hello-world/' );

		$this->assertSame( $location, openstation_chromeless_preserve_redirect( $location ) );
	}

	/**
	 * @covers ::openstation_chromeless_preserve_redirect
	 */
	public function test_does_not_double_append_when_flag_already_present() {
		$this->enter_chromeless();

		$location = admin_url( 'edit.php?openstation_chromeless=1' );
		$filtered = openstation_chromeless_preserve_redirect( $location );

		$this->assertSame( $location, $filtered );
		$this->assertSame( 1, substr_count( $filtered, 'openstation_chromeless=' ) );
	}

	/**
	 * @covers ::openstation_chromeless_preserve_redirect
	 */
	public function test_leaves_empty_location_alone() {
		$this->enter_chromeless();

		$this->assertSame( '', openstation_chromeless_preserve_redirect( '' ) );
	}

	/**
	 * @covers ::openstation_chromeless_preserve_redirect
	 */
	public function test_preserves_existing_query_args() {
		$this->enter_chromeless();

		$filtered = openstation_chromeless_preserve_redirect(
			admin_url( 'post.php?post=7&action=edit&message=1' )
		);

		$this->assertStringContainsString( 'post=7', $filtered );
		$this->assertStringContainsString( 'action=edit', $filtered );
		$this->assertStringContainsString( 'message=1', $filtered );
		$this->assertStringContainsString( 'openstation_chromeless=1', $filtered );
	}

	/**
	 * The filter must be wired on `wp_redirect` so Core's redirect path
	 * actually runs through it.
	 *
	 * @covers ::openstation_chromeless_preserve_redirect
	 */
	public function test_filter_is_registered_on_wp_redirect() {
		$this->assertSame(
			999,
			has_filter( 'wp_redirect', 'openstation_chromeless_preserve_redirect' )
		);
	}

	/**
	 * Regression: `user-new.php` redirects with `wp_redirect( 'users.php?...' )`
	 * — a relative URL. The earlier `strpos( $location, '/wp-admin/' )`
	 * check skipped these and the iframe ended up loading the next page
	 * without `openstation_chromeless=1`, which painted the full desktop
	 * shell inside the window. The relative-target branch in
	 * `openstation_is_admin_redirect_target()` must catch it whenever
	 * `is_admin()` is true.
	 *
	 * @covers ::openstation_chromeless_preserve_redirect
	 * @covers ::openstation_is_admin_redirect_target
	 */
	public function test_appends_flag_to_relative_admin_redirect_in_chromeless() {
		set_current_screen( 'user-new' );
		$this->enter_chromeless();

		$filtered = openstation_chromeless_preserve_redirect( 'users.php?update=add&id=42' );

		$this->assertStringContainsString( 'openstation_chromeless=1', $filtered );
		$this->assertStringContainsString( 'update=add', $filtered );
		$this->assertStringContainsString( 'id=42', $filtered );
	}

	/**
	 * Absolute-path admin URLs (without scheme/host) get the flag too —
	 * `wp_redirect( '/wp-admin/users.php' )` is rare but legal.
	 *
	 * @covers ::openstation_chromeless_preserve_redirect
	 * @covers ::openstation_is_admin_redirect_target
	 */
	public function test_appends_flag_to_absolute_path_admin_redirect() {
		$this->enter_chromeless();

		$filtered = openstation_chromeless_preserve_redirect( '/wp-admin/users.php?update=add' );

		$this->assertStringContainsString( 'openstation_chromeless=1', $filtered );
	}

	/**
	 * An external host is left alone — login → SSO providers, OAuth
	 * callbacks etc. shouldn't get our query flag tattooed on them.
	 *
	 * @covers ::openstation_chromeless_preserve_redirect
	 * @covers ::openstation_is_admin_redirect_target
	 */
	public function test_leaves_external_redirect_alone() {
		$this->enter_chromeless();

		$location = 'https://accounts.example.com/oauth/authorize?client_id=foo';
		$this->assertSame( $location, openstation_chromeless_preserve_redirect( $location ) );
	}

	/**
	 * A plugin redirecting its activation landing to its own screen
	 * (Elementor's onboarding) sends the window back to the plugins
	 * screen, which opens that screen once, as a new-context admin link.
	 * Core's own landing on the plugins screen passes through.
	 *
	 * @covers ::openstation_chromeless_hand_off_plugins_redirect
	 * @covers ::openstation_chromeless_open_handed_off_redirect
	 */
	public function test_a_plugin_redirect_off_the_plugins_screen_opens_in_its_own_window() {
		$this->enter_chromeless();
		$GLOBALS['pagenow']     = 'plugins.php';
		$_SERVER['REQUEST_URI'] = '/wp-admin/plugins.php?activate=true';
		$core                   = self_admin_url( 'plugins.php?activate=true' );
		$destination            = admin_url( 'admin.php?page=elementor-app#onboarding' );

		$this->assertSame( $core, openstation_chromeless_hand_off_plugins_redirect( $core ) );
		$this->assertSame( '/wp-admin/plugins.php?activate=true', openstation_chromeless_hand_off_plugins_redirect( $destination ) );

		ob_start();
		openstation_chromeless_open_handed_off_redirect();
		openstation_chromeless_open_handed_off_redirect();
		$markup = (string) ob_get_clean();
		$this->assertSame( 1, substr_count( $markup, '"type":"os-iframe-admin-link"' ) );
		$this->assertStringContainsString( '"url":' . wp_json_encode( $destination ), $markup );
		$this->assertStringContainsString( '"newContext":true', $markup );
	}

	/**
	 * One hop only: a plugin that redirects on every load gets through
	 * the second time instead of looping the window.
	 *
	 * @covers ::openstation_chromeless_hand_off_plugins_redirect
	 */
	public function test_a_plugin_that_redirects_again_is_let_through() {
		$this->enter_chromeless();
		$GLOBALS['pagenow']     = 'plugins.php';
		$_SERVER['REQUEST_URI'] = '/wp-admin/plugins.php?activate=true';
		$destination            = admin_url( 'admin.php?page=welcome' );

		openstation_chromeless_hand_off_plugins_redirect( $destination );

		$this->assertSame( $destination, openstation_chromeless_hand_off_plugins_redirect( $destination ) );
	}

	/**
	 * Only a redirect that leaves the site is handed to the shell; every
	 * redirect a window follows today (a save landing back on its list,
	 * the front end, a relative admin URL) still is.
	 *
	 * @covers ::openstation_is_offsite_redirect_target
	 */
	public function test_only_a_redirect_to_another_host_is_offsite() {
		$this->assertTrue( openstation_is_offsite_redirect_target( 'https://woocommerce.com/oauth/authorize?secret=x' ) );
		$this->assertTrue( openstation_is_offsite_redirect_target( '//accounts.example.org/signin' ) );

		$this->assertFalse( openstation_is_offsite_redirect_target( admin_url( 'edit.php' ) ) );
		$this->assertFalse( openstation_is_offsite_redirect_target( home_url( '/hello-world/' ) ) );
		$this->assertFalse( openstation_is_offsite_redirect_target( 'edit.php?updated=1' ) );
		$this->assertFalse( openstation_is_offsite_redirect_target( 'javascript://example.org/%0Aalert(1)' ) );
	}

	/**
	 * Outside a window, and for a script's request inside one, an
	 * off-site redirect stays a plain redirect.
	 *
	 * @covers ::openstation_chromeless_hand_off_offsite_redirect
	 */
	public function test_an_offsite_redirect_outside_a_window_navigation_is_left_alone() {
		$location = 'https://woocommerce.com/oauth/authorize?secret=x';

		$this->assertSame( $location, openstation_chromeless_hand_off_offsite_redirect( $location ) );

		$this->enter_chromeless();
		$_SERVER['HTTP_SEC_FETCH_MODE'] = 'cors';
		$this->assertSame( $location, openstation_chromeless_hand_off_offsite_redirect( $location ) );
	}

	/**
	 * The hand-off page names the destination to the shell, and the URL
	 * cannot close the script it rides in.
	 *
	 * @covers ::openstation_offsite_redirect_document
	 */
	public function test_the_hand_off_page_posts_the_destination_to_the_shell() {
		$markup = openstation_offsite_redirect_document( 'https://woocommerce.com/oauth/authorize?a=</script><b>&c=d' );

		$this->assertStringContainsString( '"type":"os-iframe-offsite-redirect"', $markup );
		$this->assertStringContainsString( 'target="_top"', $markup );
		$this->assertStringNotContainsString( '</script><b>', $markup );
	}

	/**
	 * The window goes back to the address it came from, unless that is
	 * the address that activates the plugin.
	 *
	 * @covers ::openstation_chromeless_hand_off_plugins_redirect
	 */
	public function test_a_redirect_from_an_activation_does_not_activate_again() {
		$this->enter_chromeless();
		$GLOBALS['pagenow']     = 'plugins.php';
		$_SERVER['REQUEST_URI'] = '/wp-admin/plugins.php?action=activate&plugin=acme.php&_wpnonce=1234';
		$_REQUEST['action']     = 'activate';

		$location = openstation_chromeless_hand_off_plugins_redirect( admin_url( 'admin.php?page=acme-welcome' ) );
		unset( $_REQUEST['action'] );

		$this->assertSame( self_admin_url( 'plugins.php' ), $location );
	}

	/**
	 * In a browser tab, on another screen, or to another site, a plugin's
	 * redirect goes where the plugin says.
	 *
	 * @covers ::openstation_chromeless_hand_off_plugins_redirect
	 * @covers ::openstation_chromeless_open_handed_off_redirect
	 */
	public function test_only_a_plugins_window_holds_a_redirect_back() {
		$welcome = admin_url( 'admin.php?page=acme-welcome' );

		$GLOBALS['pagenow'] = 'plugins.php';
		$this->assertSame( $welcome, openstation_chromeless_hand_off_plugins_redirect( $welcome ), 'A browser tab.' );

		$this->enter_chromeless();
		$offsite = 'https://acme.example.com/connect';
		$this->assertSame( $offsite, openstation_chromeless_hand_off_plugins_redirect( $offsite ) );

		$GLOBALS['pagenow'] = 'edit.php';
		$this->assertSame( $welcome, openstation_chromeless_hand_off_plugins_redirect( $welcome ), 'Another screen.' );

		set_transient( openstation_plugins_handoff_key( self::$admin_id ), $welcome );
		ob_start();
		openstation_chromeless_open_handed_off_redirect();
		$this->assertSame( '', ob_get_clean(), 'The plugins screen is the one to open it.' );
	}
}
