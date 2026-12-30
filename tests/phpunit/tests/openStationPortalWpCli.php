<?php
/**
 * Test for the plain-admin redirect under WP-CLI.
 *
 * On its own, outside the portal test class: it runs in a separate
 * process because `WP_CLI` can't be undefined again, and that process
 * deletes every user when it ends, the ones a shared class made included.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group os-portal
 */
class Tests_OpenStation_PortalWpCli extends WP_UnitTestCase {

	/**
	 * WP-CLI fires `admin_init` for its plugin and theme commands, and a
	 * redirect there ends the command before it does anything, with a
	 * success code.
	 *
	 * @covers ::openstation_redirect_plain_admin_to_portal
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_admin_redirect_noop_under_wp_cli() {
		$user_id = self::factory()->user->create( array( 'role' => 'administrator' ) );
		wp_set_current_user( $user_id );
		update_user_meta( $user_id, 'desktop_mode_mode', '1' );
		define( 'WP_CLI', true );

		// Throwing keeps the handler's `exit` from ending the test process.
		$redirect = null;
		add_filter(
			'wp_redirect',
			static function ( $location ) use ( &$redirect ) {
				$redirect = $location;
				throw new RuntimeException( 'redirected' );
			}
		);
		try {
			openstation_redirect_plain_admin_to_portal();
		} catch ( RuntimeException $e ) {
			$this->assertSame( 'redirected', $e->getMessage() );
		}

		$this->assertNull( $redirect );
	}
}
