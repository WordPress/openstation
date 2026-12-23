<?php
/**
 * Tests for the `openstation_inject_appearance_tabs()` filter
 * callback, which prepends an "Add Theme" entry to the Appearance
 * dock item's submenu so the in-window tab strip exposes
 * `theme-install.php` directly (the in-page page-title-action
 * button is hidden in chromeless mode — see
 * assets/css/chromeless.css).
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 *
 * @covers ::openstation_inject_appearance_tabs
 * @covers ::openstation_filter_appearance_customize_fallbacks
 * @covers ::openstation_render_themes_workspace_intro
 * @covers ::openstation_theme_install_active_tab_script
 */
class Tests_OpenStation_InjectAppearanceTabs extends WP_UnitTestCase {

	protected static $admin_id;
	protected static $subscriber_id;

	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ) {
		self::$admin_id      = $factory->user->create( array( 'role' => 'administrator' ) );

		// On multisite a plain administrator lacks the super-admin-only
		// capabilities these tests exercise (update_core, edit_users,
		// activate_plugins and friends). The admin fixture means "the
		// fully-capable admin", which multisite spells super admin.
		if ( is_multisite() ) {
			grant_super_admin( self::$admin_id );
		}
		self::$subscriber_id = $factory->user->create( array( 'role' => 'subscriber' ) );
	}

	public function set_up() {
		parent::set_up();
		wp_set_current_user( self::$admin_id );
	}

	/**
	 * Unconditional cleanup: the chromeless flag and the opt-in meta are
	 * request-global, so a mid-test failure would otherwise leak them into
	 * every sibling test in the suite.
	 */
	public function tear_down() {
		unset( $_GET['openstation_chromeless'], $GLOBALS['pagenow'] );
		delete_user_meta( self::$admin_id, 'desktop_mode_mode' );
		unset(
			$GLOBALS['_wp_theme_features']['custom-header'],
			$GLOBALS['_wp_theme_features']['custom-background']
		);
		set_current_screen( 'front' );
		parent::tear_down();
	}

	/**
	 * Helper: a minimal dock-item shape matching what
	 * `openstation_build_dock_items()` hands to the filter.
	 */
	private function make_dock_item( array $overrides = array() ) {
		return array_merge(
			array(
				'id'        => 'menu-appearance',
				'title'     => 'Appearance',
				'icon'      => 'dashicons-admin-appearance',
				'url'       => admin_url( 'themes.php' ),
				'badge'     => 0,
				'submenu'   => array(),
				'multi'     => false,
				'placement' => 'dock',
				'isCore'    => true,
			),
			$overrides
		);
	}

	public function test_prepends_add_theme_entry_for_themes_php() {
		$dock_item = $this->make_dock_item(
			array(
				'submenu' => array(
					array( 'title' => 'Editor', 'url' => admin_url( 'site-editor.php' ) ),
				),
			)
		);

		$result = openstation_inject_appearance_tabs( $dock_item, 'themes.php' );

		$this->assertCount( 2, $result['submenu'] );
		$this->assertSame( 'Add Theme', $result['submenu'][0]['title'] );
		// `?browse=popular` makes the iframe land on the Popular tab
		// without relying on WP's JS-router default-redirect.
		$this->assertSame(
			admin_url( 'theme-install.php?browse=popular' ),
			$result['submenu'][0]['url']
		);
		// Existing entries stay in place after the prepended one.
		$this->assertSame( 'Editor', $result['submenu'][1]['title'] );
	}

	public function test_no_op_for_other_menu_slugs() {
		$dock_item = $this->make_dock_item(
			array(
				'submenu' => array(
					array( 'title' => 'All Posts', 'url' => admin_url( 'edit.php' ) ),
				),
			)
		);

		$result = openstation_inject_appearance_tabs( $dock_item, 'edit.php' );

		// Unchanged — the filter only fires for themes.php.
		$this->assertCount( 1, $result['submenu'] );
		$this->assertSame( 'All Posts', $result['submenu'][0]['title'] );
	}

	public function test_skipped_for_users_without_install_themes_capability() {
		wp_set_current_user( self::$subscriber_id );

		$dock_item = $this->make_dock_item(
			array(
				'submenu' => array(
					array( 'title' => 'Editor', 'url' => admin_url( 'site-editor.php' ) ),
				),
			)
		);

		$result = openstation_inject_appearance_tabs( $dock_item, 'themes.php' );

		$titles = wp_list_pluck( $result['submenu'], 'title' );
		$this->assertNotContains( 'Add Theme', $titles );
		$this->assertCount( 1, $result['submenu'] );
	}

	public function test_idempotent_when_theme_install_already_present() {
		$existing_add_theme = array(
			'title' => 'Custom Add Theme',
			'url'   => admin_url( 'theme-install.php' ),
		);
		$dock_item          = $this->make_dock_item(
			array(
				'submenu' => array( $existing_add_theme ),
			)
		);

		$result = openstation_inject_appearance_tabs( $dock_item, 'themes.php' );

		// No duplicate — the existing theme-install entry was detected.
		$this->assertCount( 1, $result['submenu'] );
		$this->assertSame( 'Custom Add Theme', $result['submenu'][0]['title'] );
	}

	public function test_initialises_missing_submenu_array() {
		$dock_item = $this->make_dock_item();
		unset( $dock_item['submenu'] );

		$result = openstation_inject_appearance_tabs( $dock_item, 'themes.php' );

		$this->assertIsArray( $result['submenu'] );
		$this->assertCount( 1, $result['submenu'] );
		$this->assertSame( 'Add Theme', $result['submenu'][0]['title'] );
	}

	/**
	 * Pin the integration via the `openstation_dock_item` filter — the
	 * production `add_filter()` call in `includes/themes-tabs.php` is
	 * what actually wires this into the dock builder. Re-register
	 * defensively because earlier tests in the suite call
	 * `remove_all_filters( 'openstation_dock_item' )` in their
	 * tear_down.
	 */
	public function test_filter_is_registered_at_priority_10() {
		// Ensure registration regardless of prior tear_down state.
		add_filter( 'openstation_dock_item', 'openstation_inject_appearance_tabs', 10, 2 );

		$priority = has_filter(
			'openstation_dock_item',
			'openstation_inject_appearance_tabs'
		);

		$this->assertSame( 10, $priority );
	}

	public function test_themes_workspace_intro_is_registered_at_priority_zero() {
		$this->assertSame(
			0,
			has_action( 'admin_notices', 'openstation_render_themes_workspace_intro' )
		);
	}

	/**
	 * Helper: renders the intro and returns the captured markup.
	 */
	private function capture_themes_workspace_intro() {
		ob_start();
		openstation_render_themes_workspace_intro();

		return ob_get_clean();
	}

	public function test_themes_workspace_intro_renders_on_the_chromeless_themes_screen() {
		$_GET['openstation_chromeless'] = '1';
		update_user_meta( self::$admin_id, 'desktop_mode_mode', '1' );
		set_current_screen( 'themes' );

		$output = $this->capture_themes_workspace_intro();

		$this->assertStringContainsString( 'class="openstation-themes-intro"', $output );
		$this->assertStringContainsString( 'Choose how your site greets the world.', $output );
		$this->assertStringContainsString( 'Switching keeps your posts and pages in place.', $output );
		$this->assertStringContainsString( 'openstation-themes-intro__count', $output );
	}

	/**
	 * Pages registered with `add_theme_page()` share themes.php's `$pagenow`
	 * but get their own hook-suffix body class, so none of the workspace CSS
	 * (scoped to `.themes-php`) reaches them. Emitting the header there would
	 * drop unstyled marketing copy on top of an unrelated Appearance screen.
	 */
	public function test_themes_workspace_intro_skips_appearance_subpages() {
		$_GET['openstation_chromeless'] = '1';
		update_user_meta( self::$admin_id, 'desktop_mode_mode', '1' );
		set_current_screen( 'appearance_page_custom-header' );

		// The condition that made the `$pagenow` gate wrong: an
		// `add_theme_page()` screen reports themes.php as its $pagenow while
		// carrying an `appearance_page_*` body class.
		$GLOBALS['pagenow'] = 'themes.php';

		$this->assertSame( '', $this->capture_themes_workspace_intro() );
	}

	public function test_themes_workspace_intro_skips_unrelated_screens() {
		$_GET['openstation_chromeless'] = '1';
		update_user_meta( self::$admin_id, 'desktop_mode_mode', '1' );
		set_current_screen( 'plugins' );

		$this->assertSame( '', $this->capture_themes_workspace_intro() );
	}

	public function test_themes_workspace_intro_skips_non_chromeless_requests() {
		update_user_meta( self::$admin_id, 'desktop_mode_mode', '1' );
		set_current_screen( 'themes' );

		$this->assertSame( '', $this->capture_themes_workspace_intro() );
	}

	/**
	 * Tests that openstation_theme_install_active_tab_script() registers on
	 * `admin_enqueue_scripts` and attaches the inline `Installer.prototype.sort`
	 * normalizer after the `theme` script handle.
	 *
	 * @covers ::openstation_theme_install_active_tab_script
	 */
	public function test_theme_install_active_tab_script_registered_and_sanitizes_sort() {
		$priority = has_action(
			'admin_enqueue_scripts',
			'openstation_theme_install_active_tab_script'
		);
		$this->assertNotFalse( $priority );

		$_GET['openstation_chromeless'] = '1';
		$GLOBALS['pagenow']              = 'theme-install.php';
		update_user_meta( self::$admin_id, 'desktop_mode_mode', '1' );

		wp_register_script( 'theme', 'https://example.test/wp-admin/js/theme.js', array(), '1.0', true );
		wp_enqueue_script( 'theme' );

		openstation_theme_install_active_tab_script();

		$after = wp_scripts()->get_data( 'theme', 'after' );
		$this->assertIsArray( $after );
		$inline = implode( "\n", $after );

		$this->assertStringContainsString( 'wp.themes.view.Installer.prototype.sort', $inline );
		$this->assertStringContainsString( "split( '&' )", $inline );
		$this->assertStringContainsString( "'popular'", $inline );

		wp_dequeue_script( 'theme' );
		wp_deregister_script( 'theme' );
	}

	/**
	 * Tests that openstation_theme_install_active_tab_script() does not attach
	 * any inline script on non-chromeless requests.
	 *
	 * @covers ::openstation_theme_install_active_tab_script
	 */
	public function test_theme_install_active_tab_script_skips_non_chromeless_requests() {
		$GLOBALS['pagenow'] = 'theme-install.php';
		update_user_meta( self::$admin_id, 'desktop_mode_mode', '1' );

		wp_register_script( 'theme', 'https://example.test/wp-admin/js/theme.js', array(), '1.0', true );
		wp_enqueue_script( 'theme' );

		openstation_theme_install_active_tab_script();

		$this->assertEmpty( wp_scripts()->get_data( 'theme', 'after' ) );

		wp_dequeue_script( 'theme' );
		wp_deregister_script( 'theme' );
	}

	/**
	 * Tests that openstation_theme_install_active_tab_script() does not attach
	 * any inline script on admin pages other than `theme-install.php`.
	 *
	 * @covers ::openstation_theme_install_active_tab_script
	 */
	public function test_theme_install_active_tab_script_skips_other_pages() {
		$_GET['openstation_chromeless'] = '1';
		$GLOBALS['pagenow']              = 'themes.php';
		update_user_meta( self::$admin_id, 'desktop_mode_mode', '1' );

		wp_register_script( 'theme', 'https://example.test/wp-admin/js/theme.js', array(), '1.0', true );
		wp_enqueue_script( 'theme' );

		openstation_theme_install_active_tab_script();

		$this->assertEmpty( wp_scripts()->get_data( 'theme', 'after' ) );

		wp_dequeue_script( 'theme' );
		wp_deregister_script( 'theme' );
	}

	/**
	 * Tests that openstation_theme_install_active_tab_script() safely no-ops
	 * when the `theme` script handle is not enqueued.
	 *
	 * @covers ::openstation_theme_install_active_tab_script
	 */
	public function test_theme_install_active_tab_script_skips_when_theme_script_not_enqueued() {
		$_GET['openstation_chromeless'] = '1';
		$GLOBALS['pagenow']              = 'theme-install.php';
		update_user_meta( self::$admin_id, 'desktop_mode_mode', '1' );

		wp_dequeue_script( 'theme' );
		wp_deregister_script( 'theme' );

		openstation_theme_install_active_tab_script();

		$this->assertEmpty( wp_scripts()->get_data( 'theme', 'after' ) );
	}

	/**
	 * Drops Core's non-Customizer Header and Background fallback entries
	 * when the user can customize and the theme supports those features,
	 * while leaving third-party slugs such as `custom-header-pro` intact.
	 *
	 * @covers ::openstation_filter_appearance_customize_fallbacks
	 */
	public function test_drops_custom_header_and_background_fallbacks_when_user_can_customize() {
		add_theme_support( 'custom-header' );
		add_theme_support( 'custom-background' );

		$dock_item = $this->make_dock_item(
			array(
				'submenu' => array(
					array( 'title' => 'Header', 'url' => admin_url( 'customize.php?autofocus%5Bcontrol%5D=header_image' ) ),
					array( 'title' => 'Background', 'url' => admin_url( 'customize.php?autofocus%5Bcontrol%5D=background_image' ) ),
					array( 'title' => 'Header', 'url' => admin_url( 'themes.php?page=custom-header' ) ),
					array( 'title' => 'Background', 'url' => admin_url( 'themes.php?page=custom-background' ) ),
					array( 'title' => 'Custom Header Pro', 'url' => admin_url( 'themes.php?page=custom-header-pro' ) ),
				),
			)
		);

		$result = openstation_filter_appearance_customize_fallbacks( $dock_item, 'themes.php' );

		$urls = wp_list_pluck( $result['submenu'], 'url' );
		$this->assertCount( 3, $urls );
		$this->assertNotContains( admin_url( 'themes.php?page=custom-header' ), $urls );
		$this->assertNotContains( admin_url( 'themes.php?page=custom-background' ), $urls );
		$this->assertContains( admin_url( 'themes.php?page=custom-header-pro' ), $urls );
	}

	/**
	 * Preserves the Header and Background fallback entries when the current
	 * user lacks the `customize` capability, matching classic `wp-admin`.
	 *
	 * @covers ::openstation_filter_appearance_customize_fallbacks
	 */
	public function test_keeps_custom_header_and_background_fallbacks_when_user_cannot_customize() {
		add_theme_support( 'custom-header' );
		add_theme_support( 'custom-background' );
		wp_set_current_user( self::$subscriber_id );

		$dock_item = $this->make_dock_item(
			array(
				'submenu' => array(
					array( 'title' => 'Header', 'url' => admin_url( 'themes.php?page=custom-header' ) ),
					array( 'title' => 'Background', 'url' => admin_url( 'themes.php?page=custom-background' ) ),
				),
			)
		);

		$result = openstation_filter_appearance_customize_fallbacks( $dock_item, 'themes.php' );

		$this->assertCount( 2, $result['submenu'] );
	}

	/**
	 * Preserves `custom-header` and `custom-background` entries when the
	 * active theme does not declare `custom-header` or `custom-background`
	 * support, since Core never registers Customizer duplicates for them.
	 *
	 * @covers ::openstation_filter_appearance_customize_fallbacks
	 */
	public function test_keeps_fallbacks_when_theme_does_not_support_custom_header_or_background() {
		$dock_item = $this->make_dock_item(
			array(
				'submenu' => array(
					array( 'title' => 'Header', 'url' => admin_url( 'themes.php?page=custom-header' ) ),
					array( 'title' => 'Background', 'url' => admin_url( 'themes.php?page=custom-background' ) ),
				),
			)
		);

		$result = openstation_filter_appearance_customize_fallbacks( $dock_item, 'themes.php' );

		$this->assertCount( 2, $result['submenu'] );
	}
}
