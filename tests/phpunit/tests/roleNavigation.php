<?php
/**
 * Tests for the navigation items hidden by role
 * (`includes/role-navigation.php`): what is stored, who loses what from
 * the dock items, and what the shell is told.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 */

class Tests_OpenStation_RoleNavigation extends WP_UnitTestCase {

	private $menu_backup;
	private $submenu_backup;

	public function set_up() {
		parent::set_up();
		global $menu, $submenu;
		$this->menu_backup    = $menu;
		$this->submenu_backup = $submenu;

		$menu    = array(
			array( 'Posts', 'read', 'edit.php', '', '', 'menu-posts', 'dashicons-admin-post' ),
			array( 'Tools', 'read', 'tools.php', '', '', 'menu-tools', 'dashicons-admin-tools' ),
		);
		$submenu = array();
	}

	public function tear_down() {
		global $menu, $submenu;
		$menu    = $this->menu_backup;
		$submenu = $this->submenu_backup;
		parent::tear_down();
	}

	/** The dock item ids a fresh user with these roles gets. */
	private function dock_ids_for( ...$roles ) {
		$user = self::factory()->user->create_and_get( array( 'role' => array_shift( $roles ) ) );
		foreach ( $roles as $role ) {
			$user->add_role( $role );
		}
		wp_set_current_user( $user->ID );
		return wp_list_pluck( openstation_build_dock_items(), 'id' );
	}

	/**
	 * @covers ::openstation_filter_role_dock_items
	 */
	public function test_a_hidden_menu_leaves_the_role_and_nobody_else() {
		$this->assertTrue( openstation_save_role_menu( 'author', 'menu-posts', false ) );

		$this->assertSame( array( 'menu-tools' ), $this->dock_ids_for( 'author' ) );
		$this->assertSame( array( 'menu-posts', 'menu-tools' ), $this->dock_ids_for( 'editor' ) );
		$this->assertSame( array( 'menu-posts', 'menu-tools' ), $this->dock_ids_for( 'administrator' ) );
		// `manage_options` outranks the other role's list.
		$this->assertSame( array( 'menu-posts', 'menu-tools' ), $this->dock_ids_for( 'author', 'administrator' ) );
	}

	/**
	 * @covers ::openstation_role_hidden_menu_ids
	 */
	public function test_several_roles_lose_only_what_every_one_of_them_hides() {
		openstation_save_role_menu( 'author', 'menu-posts', false );
		openstation_save_role_menu( 'author', 'menu-tools', false );
		openstation_save_role_menu( 'editor', 'menu-tools', false );

		$this->assertSame( array( 'menu-posts' ), $this->dock_ids_for( 'author', 'editor' ) );
		// No role at all is not "every role hides it".
		$this->assertSame( array(), openstation_role_hidden_menu_ids( self::factory()->user->create( array( 'role' => '' ) ) ) );
	}

	/**
	 * @covers ::openstation_role_navigation_inject_shell_config
	 */
	public function test_the_shell_is_told_the_hidden_apps_and_never_a_hidden_menu() {
		openstation_save_role_menu( 'author', 'desktop-mode-content-graph', false, true );
		// A menu the role never had: its id names a plugin.
		openstation_save_role_menu( 'author', 'toplevel_page_secret', false );

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'author' ) ) );
		$this->assertSame( array( 'desktop-mode-content-graph' ), apply_filters( 'openstation_shell_config', array() )['roleHiddenNav'] );

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		$this->assertSame( array(), apply_filters( 'openstation_shell_config', array() )['roleHiddenNav'] );
	}

	/**
	 * @covers ::openstation_save_role_menu
	 */
	public function test_a_save_keeps_everything_it_does_not_name() {
		update_option(
			'openstation_role_navigation',
			array(
				'author'       => array( 'toplevel_page_gone' ),
				'editor'       => array( 'menu-posts' ),
				'shop_manager' => array( 'menu-tools' ),
			)
		);

		openstation_save_role_menu( 'author', 'menu-tools', false );
		openstation_save_role_menu( 'editor', 'menu-posts', true );

		$this->assertSame(
			array(
				'author'       => array( 'toplevel_page_gone', 'menu-tools' ),
				'shop_manager' => array( 'menu-tools' ),
			),
			get_option( 'openstation_role_navigation' )
		);
	}

	/**
	 * @covers ::openstation_save_role_menu
	 */
	public function test_a_save_is_refused_for_a_missing_or_administrator_role() {
		$this->assertFalse( openstation_save_role_menu( 'nobody', 'menu-tools', false ) );
		$this->assertFalse( openstation_save_role_menu( 'administrator', 'menu-tools', false ) );
		$this->assertFalse( get_option( 'openstation_role_navigation' ) );
	}

	/**
	 * @covers ::openstation_get_role_navigation
	 */
	public function test_a_malformed_option_reads_clean() {
		update_option( 'openstation_role_navigation', 'nonsense' );
		$this->assertSame( array(), openstation_get_role_navigation() );

		update_option(
			'openstation_role_navigation',
			array(
				'author' => array( 'Menu-Tools', 'menu-tools', '', 7, array( 'x' ) ),
				'editor' => 'menu-tools',
				0        => array( 'menu-tools' ),
				'empty'  => array(),
			)
		);
		$this->assertSame( array( 'author' => array( 'menu-tools' ) ), openstation_get_role_navigation() );
	}
}
