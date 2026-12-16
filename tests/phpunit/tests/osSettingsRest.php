<?php
/**
 * Tests for the OS settings REST write path — specifically its merge
 * semantics.
 *
 * The route accepts a PARTIAL payload: a key the request omits keeps
 * whatever is stored for the user. That is what keeps two open
 * sessions of the same account from overwriting each other. Before it,
 * every save carried the client's complete snapshot, so a session that
 * booted an hour ago could undo another session's wallpaper change
 * just by toggling its own accent.
 *
 * The client half of the deal — send only the fields that changed —
 * lives in `tests/vitest/os-settings-partial-save.test.ts`.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group os-settings
 */
class Tests_OpenStation_OsSettingsRest extends WP_UnitTestCase {

	protected static $user_id;

	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ) {
		self::$user_id = $factory->user->create( array( 'role' => 'administrator' ) );
	}

	public function set_up() {
		parent::set_up();
		update_user_meta( self::$user_id, 'desktop_mode_mode', '1' );
		wp_set_current_user( self::$user_id );
	}

	/** POST the given settings array through the REST handler. */
	private function post( array $settings ) {
		$req = new WP_REST_Request( 'POST', '/desktop-mode/v1/os-settings' );
		$req->set_param( 'settings', $settings );
		return openstation_rest_save_os_settings( $req );
	}

	/**
	 * The reported scenario, end to end: session A changes the
	 * wallpaper, session B — which never saw that change — saves only
	 * its accent. B's save must not carry an opinion about the
	 * wallpaper, so A's change survives.
	 *
	 * @covers ::openstation_rest_save_os_settings
	 */
	public function test_partial_payload_keeps_fields_it_omits() {
		$this->post(
			array(
				'wallpaper' => 'dark',
				'accent'    => 'pulse',
			)
		);

		// Session B, stale, changing one unrelated field.
		$this->post( array( 'accent' => 'nebula' ) );

		$loaded = openstation_get_os_settings( self::$user_id );
		$this->assertSame( 'nebula', $loaded['accent'], 'The field the request sent must win.' );
		$this->assertSame( 'dark', $loaded['wallpaper'], 'A field the request omitted must survive.' );
	}

	/**
	 * An omitted key must resolve to the STORED value, not to the
	 * shipped default — the distinction the bug turned on, since
	 * every non-default setting the user had reverted to default.
	 *
	 * @covers ::openstation_rest_save_os_settings
	 */
	public function test_omitted_key_does_not_fall_back_to_the_default() {
		$defaults = openstation_default_os_settings();
		$this->assertNotSame( 'compact', $defaults['dockSize'], 'Fixture assumes a non-default value.' );

		$this->post( array( 'dockSize' => 'compact' ) );
		$this->post( array( 'accent' => 'nebula' ) );

		$loaded = openstation_get_os_settings( self::$user_id );
		$this->assertSame( 'compact', $loaded['dockSize'] );
	}

	/**
	 * Booleans are the trap case: `false` and "absent" look alike to a
	 * naive merge, so an explicit `false` must still turn the setting
	 * off rather than being treated as "no opinion".
	 *
	 * @covers ::openstation_rest_save_os_settings
	 */
	public function test_explicit_false_still_turns_a_setting_off() {
		$this->post( array( 'nativePostsEnabled' => true ) );
		$this->assertTrue( openstation_get_os_settings( self::$user_id )['nativePostsEnabled'] );

		$this->post( array( 'nativePostsEnabled' => false ) );
		$this->assertFalse( openstation_get_os_settings( self::$user_id )['nativePostsEnabled'] );
	}

	/**
	 * Backwards compatibility: a client that still posts the complete
	 * snapshot behaves exactly as it always did, because every key is
	 * present and every key therefore wins.
	 *
	 * @covers ::openstation_rest_save_os_settings
	 */
	public function test_full_payload_replaces_every_field() {
		$this->post( array( 'wallpaper' => 'dark' ) );

		$full              = openstation_default_os_settings();
		$full['accent']    = 'nebula';
		$this->post( $full );

		$loaded = openstation_get_os_settings( self::$user_id );
		$this->assertSame( 'nebula', $loaded['accent'] );
		$this->assertSame(
			$full['wallpaper'],
			$loaded['wallpaper'],
			'A full payload still overrides a previously stored value.'
		);
	}

	/**
	 * The response is the merged truth, not the echo of the request —
	 * it is what a client would use to reconcile.
	 *
	 * @covers ::openstation_rest_save_os_settings
	 */
	public function test_response_returns_the_merged_settings() {
		$this->post( array( 'wallpaper' => 'dark' ) );
		$res = $this->post( array( 'accent' => 'nebula' ) );

		$data = $res->get_data();
		$this->assertSame( 'nebula', $data['accent'] );
		$this->assertSame( 'dark', $data['wallpaper'] );
	}

	/**
	 * Saving `classic` from a phone tells the client to leave: every
	 * later shell request is refused, the save that would undo it
	 * included. The same save from a desktop says nothing.
	 *
	 * @covers ::openstation_rest_save_os_settings
	 */
	public function test_saving_classic_from_a_phone_tells_the_shell_to_leave() {
		$res = $this->post( array( 'mobileLayout' => 'classic' ) );
		$this->assertArrayNotHasKey( 'X-OpenStation-Keeps-Classic', $res->get_headers(), 'a desktop keeps the shell' );

		add_filter( 'openstation_mode_is_phone_request', '__return_true' );
		$res = $this->post( array( 'mobileLayout' => 'classic' ) );
		remove_all_filters( 'openstation_mode_is_phone_request' );

		$this->assertSame( '1', $res->get_headers()['X-OpenStation-Keeps-Classic'] ?? null );
		$this->assertSame( 'classic', $res->get_data()['mobileLayout'] );
	}

	/**
	 * The merge belongs to the REST route, NOT to the saver.
	 * `openstation_save_os_settings()` is contractually a REPLACE, and
	 * `includes/migrations.php` depends on it: migration 1 `unset()`s
	 * keys and re-saves precisely so the sanitizer backfills the new
	 * defaults. Give the saver merge semantics and that migration
	 * silently becomes a no-op — invisible to a test suite that builds
	 * fresh meta every run, and visible on real installs as a
	 * migration that did nothing.
	 *
	 * @covers ::openstation_save_os_settings
	 */
	public function test_the_saver_itself_still_replaces() {
		openstation_save_os_settings( self::$user_id, array( 'dockSize' => 'compact' ) );
		openstation_save_os_settings( self::$user_id, array( 'accent' => 'nebula' ) );

		$loaded   = openstation_get_os_settings( self::$user_id );
		$defaults = openstation_default_os_settings();
		$this->assertSame( 'nebula', $loaded['accent'] );
		$this->assertSame(
			$defaults['dockSize'],
			$loaded['dockSize'],
			'Direct saves must keep resetting omitted keys to the default.'
		);
	}

	/**
	 * A payload that isn't an object says nothing about any field, so
	 * it must change nothing.
	 *
	 * The route declares `'settings' => object`, so schema validation
	 * rejects a scalar before the callback runs and this is
	 * unreachable over real REST traffic. It is pinned anyway because
	 * the sanitizer resolves a non-array to the full defaults: the
	 * one way to reach this handler with a bad payload was the one
	 * way to wipe a user's settings, and a future direct PHP caller
	 * bypassing REST validation would have found it.
	 *
	 * @covers ::openstation_rest_save_os_settings
	 */
	public function test_non_array_payload_changes_nothing() {
		$this->post( array( 'wallpaper' => 'dark' ) );

		$req = new WP_REST_Request( 'POST', '/desktop-mode/v1/os-settings' );
		$req->set_param( 'settings', 'not-an-array' );
		$res = openstation_rest_save_os_settings( $req );

		$this->assertSame( 'dark', $res->get_data()['wallpaper'] );
		$this->assertSame(
			'dark',
			openstation_get_os_settings( self::$user_id )['wallpaper'],
			'A junk payload must not reset stored settings to the defaults.'
		);
	}

	/** An Author, signed in, with nothing saved. */
	private function author() {
		$id = self::factory()->user->create( array( 'role' => 'author' ) );
		wp_set_current_user( $id );
		return $id;
	}

	/**
	 * Under the lock a save keeps what is not the wallpaper, and the
	 * user's own wallpaper waits for the lock to come off.
	 *
	 * @covers ::openstation_rest_save_os_settings
	 * @covers ::openstation_get_os_settings
	 */
	public function test_a_locked_site_wallpaper_ignores_a_wallpaper_and_saves_the_rest() {
		$author = $this->author();
		$this->post( array( 'wallpaper' => 'sunset' ) );
		openstation_save_site_wallpaper( array( 'wallpaper' => 'space' ) );
		openstation_lock_site_wallpaper( true );

		$res = $this->post(
			array(
				'wallpaper' => 'aurora',
				'accent'    => 'rose',
			)
		);

		$this->assertSame( 200, $res->get_status() );
		$this->assertSame( 'space', $res->get_data()['wallpaper'] );
		$this->assertSame( 'rose', $res->get_data()['accent'] );
		$this->assertSame( 'sunset', get_user_meta( $author, OPENSTATION_OS_SETTINGS_META_KEY, true )['wallpaper'] );

		openstation_lock_site_wallpaper( false );
		$this->assertSame( 'sunset', openstation_get_os_settings( $author )['wallpaper'] );
	}

	/**
	 * Saving another setting is not choosing a wallpaper: the row does
	 * not get one, so later site wallpapers still reach the user.
	 *
	 * @covers ::openstation_rest_save_os_settings
	 * @covers ::openstation_save_os_settings
	 */
	public function test_saving_another_setting_keeps_following_the_site_wallpaper() {
		$author = $this->author();
		openstation_save_site_wallpaper( array( 'wallpaper' => 'space' ) );
		$this->assertSame( 'space', openstation_get_os_settings( $author )['wallpaper'] );

		$this->assertSame( 'space', $this->post( array( 'accent' => 'teal' ) )->get_data()['wallpaper'] );
		$this->assertArrayNotHasKey( 'wallpaper', get_user_meta( $author, OPENSTATION_OS_SETTINGS_META_KEY, true ) );

		openstation_save_site_wallpaper( array( 'wallpaper' => 'holomesh' ) );
		$this->assertSame( 'holomesh', openstation_get_os_settings( $author )['wallpaper'] );

		openstation_save_site_wallpaper( null );
		$this->assertSame( 'galaxy', openstation_get_os_settings( $author )['wallpaper'] );
		$this->assertSame( 'teal', openstation_get_os_settings( $author )['accent'] );
	}

	/**
	 * The client sends only `customGradient` when someone edits the
	 * gradient they follow, so the server has to make it their wallpaper.
	 *
	 * @covers ::openstation_rest_save_os_settings
	 */
	public function test_editing_the_sites_gradient_makes_it_the_users_own() {
		$author = $this->author();
		openstation_save_site_wallpaper(
			array(
				'wallpaper'      => 'custom-gradient',
				'customGradient' => array(
					'from'  => '#111111',
					'to'    => '#222222',
					'angle' => 90,
				),
			)
		);
		$own = array(
			'from'  => '#111111',
			'to'    => '#00cc44',
			'angle' => 90,
		);
		$this->post( array( 'customGradient' => $own ) );
		openstation_save_site_wallpaper( array( 'wallpaper' => 'space' ) );

		$loaded = openstation_get_os_settings( $author );
		$this->assertSame( 'custom-gradient', $loaded['wallpaper'] );
		$this->assertEquals( $own, $loaded['customGradient'] );
	}

	/**
	 * @covers ::openstation_get_os_settings
	 */
	public function test_an_administrator_keeps_their_wallpaper_under_the_lock() {
		$this->post( array( 'wallpaper' => 'aurora' ) );
		openstation_save_site_wallpaper( array( 'wallpaper' => 'space' ) );
		openstation_lock_site_wallpaper( true );

		$this->assertSame( 'aurora', openstation_get_os_settings( self::$user_id )['wallpaper'] );
		$this->assertSame( 'sunset', $this->post( array( 'wallpaper' => 'sunset' ) )->get_data()['wallpaper'] );
	}

	/**
	 * Anyone allowed to delete the image could end the lock otherwise.
	 *
	 * @covers ::openstation_get_site_wallpaper
	 * @covers ::openstation_save_site_wallpaper
	 * @covers ::openstation_lock_site_wallpaper
	 */
	public function test_a_site_image_must_be_an_image_and_deleting_it_keeps_the_lock() {
		$file  = self::factory()->attachment->create_object( 'notes.pdf', 0, array( 'post_mime_type' => 'application/pdf' ) );
		$image = self::factory()->attachment->create_object( 'desk.png', 0, array( 'post_mime_type' => 'image/png' ) );
		$site  = static function ( $id ) {
			return array(
				'wallpaper'   => 'custom-image',
				'customImage' => array(
					'id'  => $id,
					'url' => 'https://elsewhere.test/desk.png',
				),
			);
		};
		$this->assertFalse( openstation_save_site_wallpaper( $site( $file ) ) );
		$this->assertFalse( openstation_save_site_wallpaper( $site( 0 ) ) );
		$this->assertTrue( openstation_save_site_wallpaper( $site( $image ) ) );
		openstation_lock_site_wallpaper( true );
		$this->assertSame( array( 'id' => $image ), get_option( 'openstation_site_wallpaper' )['customImage'] );

		$author = $this->author();
		$this->assertSame( wp_get_attachment_url( $image ), openstation_get_os_settings( $author )['customImage']['url'] );

		wp_delete_attachment( $image, true );
		$gone = array(
			'wallpaper'   => 'custom-image',
			'customImage' => array(
				'id'  => $image,
				'url' => '',
			),
			'locked'      => true,
		);
		$this->assertSame( $gone, openstation_get_site_wallpaper() );
		$this->assertSame( 'galaxy', $this->post( array( 'wallpaper' => 'aurora' ) )->get_data()['wallpaper'] );

		// It can still be unlocked and locked, and the next one is locked too.
		$this->assertTrue( openstation_lock_site_wallpaper( false ) );
		$this->assertSame( 'aurora', $this->post( array( 'wallpaper' => 'aurora' ) )->get_data()['wallpaper'] );
		$this->assertTrue( openstation_lock_site_wallpaper( true ) );
		$this->assertTrue( openstation_save_site_wallpaper( array( 'wallpaper' => 'space' ) ) );
		$this->assertSame( 'space', openstation_get_os_settings( $author )['wallpaper'] );

		openstation_save_site_wallpaper( null );
		$this->assertSame( 'aurora', openstation_get_os_settings( $author )['wallpaper'] );
	}
}
