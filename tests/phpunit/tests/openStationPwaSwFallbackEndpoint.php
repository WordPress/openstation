<?php
/**
 * Tests for what the installed app asks the site for: the service
 * worker, the manifest, and the user's answers to its two prompts.
 *
 * The worker has a second, extensionless address. Some hosts' web
 * servers (WordPress.com) 404 virtual `.js` paths
 * before WordPress runs, so `/openstation/sw.js` is unservable there
 * while the extensionless manifest route works. The fallback serves the
 * same bytes at `/?openstation_sw=1`; `src/pwa/sw-register.ts` retries
 * registration with it when the pretty URL fails.
 *
 * @package OpenStation
 *
 * @group openstation
 */
class Tests_OpenStation_PwaSwFallbackEndpoint extends WP_UnitTestCase {

	/**
	 * @var array Saved superglobal slices restored in tear_down.
	 */
	private $saved_server;
	private $saved_get;

	/**
	 * @var string|null The worker this test wrote, for a checkout without a build.
	 */
	private $written_worker;

	public function set_up() {
		parent::set_up();
		$this->saved_server = $_SERVER;
		$this->saved_get    = $_GET;
	}

	public function tear_down() {
		$_SERVER = $this->saved_server;
		$_GET    = $this->saved_get;
		if ( $this->written_worker ) {
			unlink( $this->written_worker );
			$this->written_worker = null;
		}
		parent::tear_down();
	}

	/**
	 * What an endpoint prints.
	 *
	 * PHPUnit has printed something by now, so PHP refuses the headers.
	 * That one warning is no failure here.
	 *
	 * @param callable $endpoint The function that answers.
	 * @return string
	 */
	private static function printed_by( $endpoint ) {
		// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_set_error_handler -- Only for the call below.
		set_error_handler(
			static function ( $code, $message ) {
				return false !== strpos( $message, 'headers already sent' );
			},
			E_WARNING
		);
		ob_start();
		$endpoint();
		restore_error_handler();
		return ob_get_clean();
	}

	/**
	 * @covers ::openstation_pwa_sw_fallback_url
	 */
	public function test_fallback_url_is_extensionless_and_root_pathed() {
		$url  = openstation_pwa_sw_fallback_url();
		$path = wp_parse_url( $url, PHP_URL_PATH );

		$this->assertStringContainsString( 'openstation_sw=1', $url );
		// The script URL's path decides the SW's default max scope —
		// it must be the site root, with no file extension in sight.
		$this->assertSame( '/', $path );
	}

	/**
	 * @covers ::openstation_pwa_endpoint_kind
	 */
	public function test_query_var_resolves_to_sw_endpoint() {
		$_SERVER['REQUEST_URI'] = '/?openstation_sw=1';
		$_GET['openstation_sw'] = '1';

		$this->assertSame( 'sw', openstation_pwa_endpoint_kind() );
	}

	/**
	 * The fallback is the site root and nothing else. Matching the
	 * query on any path would make every URL a service-worker
	 * endpoint — harmless in effect, but wider than the contract, and
	 * a worker's scope comes from the path it is served from.
	 *
	 * @covers ::openstation_pwa_endpoint_kind
	 */
	public function test_query_var_off_the_root_does_not_match() {
		$_SERVER['REQUEST_URI'] = '/some/other/page/?openstation_sw=1';
		$_GET['openstation_sw'] = '1';

		$this->assertSame( '', openstation_pwa_endpoint_kind() );
	}

	/**
	 * @covers ::openstation_pwa_endpoint_kind
	 */
	public function test_other_query_values_do_not_match() {
		$_SERVER['REQUEST_URI'] = '/?openstation_sw=0';
		$_GET['openstation_sw'] = '0';

		$this->assertSame( '', openstation_pwa_endpoint_kind() );
	}

	/**
	 * The pretty path keeps working — the fallback is additive.
	 *
	 * @covers ::openstation_pwa_endpoint_kind
	 */
	public function test_pretty_sw_path_still_resolves() {
		$_SERVER['REQUEST_URI'] = '/openstation/sw.js';
		$_GET                   = array();

		$this->assertSame( 'sw', openstation_pwa_endpoint_kind() );
	}

	/**
	 * On a network of folders every site has its own app: its own
	 * addresses, its own worker for its own pages, its own wp-admin.
	 *
	 * @covers ::openstation_pwa_endpoint_kind
	 * @covers ::openstation_pwa_sw_scope
	 * @covers ::openstation_pwa_build_manifest
	 */
	public function test_a_site_in_a_folder_has_its_own_app() {
		foreach ( array( 'home', 'siteurl' ) as $option ) {
			add_filter(
				"pre_option_$option",
				static function () {
					return 'http://example.org/blog';
				}
			);
		}
		$kind_of = static function ( $uri ) {
			$_SERVER['REQUEST_URI'] = $uri;
			wp_parse_str( (string) wp_parse_url( $uri, PHP_URL_QUERY ), $_GET );
			return openstation_pwa_endpoint_kind();
		};

		$this->assertSame( 'manifest', $kind_of( '/blog/openstation/manifest.webmanifest' ) );
		$this->assertSame( 'sw', $kind_of( '/blog/openstation/sw.js' ) );
		$this->assertSame( 'sw', $kind_of( '/blog/?openstation_sw=1' ) );
		$this->assertSame( '', $kind_of( '/openstation/manifest.webmanifest' ), 'The app of the site at the root.' );
		$this->assertSame( '', $kind_of( '/?openstation_sw=1' ), 'The app of the site at the root.' );

		$this->assertSame( '/blog/', openstation_pwa_sw_scope() );
		$this->assertSame( '/blog/wp-admin/', openstation_pwa_build_manifest()['scope'] );
	}

	/**
	 * With the front end in its scope, Chrome opens every link to a post
	 * in the app. `id` is how a browser knows the app a user already has:
	 * another one there, and it is a second app.
	 *
	 * @covers ::openstation_pwa_build_manifest
	 */
	public function test_the_app_starts_in_the_shell_and_leaves_the_front_end_to_the_browser() {
		$manifest = openstation_pwa_build_manifest();
		$scope    = home_url( $manifest['scope'] );

		$this->assertSame( openstation_shell_url(), $manifest['start_url'] );
		$this->assertStringStartsWith( $scope, $manifest['start_url'] );
		$this->assertStringStartsNotWith( $scope, get_permalink( self::factory()->post->create() ) );
		$this->assertSame( openstation_portal_url(), $manifest['id'] );
		$this->assertSame(
			array(
				'platform' => 'webapp',
				'url'      => openstation_pwa_manifest_url(),
				'id'       => $manifest['id'],
			),
			$manifest['related_applications'][0],
			'What tells a browser tab that the app is already installed.'
		);
	}

	/**
	 * @covers ::openstation_pwa_build_manifest
	 */
	public function test_the_app_has_the_name_of_the_site() {
		update_option( 'blogname', 'The Gazette of the Harbour' );
		$manifest = openstation_pwa_build_manifest();
		$this->assertSame( 'The Gazette of the Harbour', $manifest['name'] );
		$this->assertSame( 'The Gazette', trim( $manifest['short_name'] ), 'A phone has room for twelve characters under the icon.' );

		update_option( 'blogname', '' );
		$manifest = openstation_pwa_build_manifest();
		$this->assertSame( 'WordPress', $manifest['name'], 'A browser does not install an app without a name.' );
		$this->assertSame( 'WordPress', $manifest['short_name'] );
	}

	/**
	 * @covers ::openstation_pwa_serve_manifest
	 */
	public function test_a_plugin_can_add_to_the_manifest_or_turn_it_off() {
		$shortcuts = array(
			array(
				'name' => 'Año nuevo',
				'url'  => '/wp-admin/post-new.php',
			),
		);
		add_filter(
			'openstation_pwa_manifest',
			static function ( $manifest ) use ( $shortcuts ) {
				return array( 'shortcuts' => $shortcuts ) + $manifest;
			}
		);
		$served = json_decode( self::printed_by( 'openstation_pwa_serve_manifest' ), true );
		$this->assertSame( $shortcuts, $served['shortcuts'] );
		$this->assertSame( openstation_shell_url(), $served['start_url'] );

		add_filter( 'openstation_pwa_manifest', '__return_false' );
		$this->assertSame( '', self::printed_by( 'openstation_pwa_serve_manifest' ) );
	}

	/**
	 * Every build writes the file of the worker again. A browser installs
	 * a worker whose bytes changed, so the time of the file must not be
	 * in them.
	 *
	 * @covers ::openstation_pwa_serve_service_worker
	 */
	public function test_a_build_that_changes_nothing_is_no_new_worker() {
		$file = OPENSTATION_DIR . 'assets/js/sw' . openstation_asset_suffix() . '.js';
		if ( ! file_exists( $file ) ) {
			$this->written_worker = $file;
			file_put_contents( $file, 'self.skipWaiting();' );
		}
		$built  = filemtime( $file );
		$served = self::printed_by( 'openstation_pwa_serve_service_worker' );

		touch( $file, $built + HOUR_IN_SECONDS );
		clearstatcache();
		$again = self::printed_by( 'openstation_pwa_serve_service_worker' );
		touch( $file, $built );

		$this->assertSame( $served, $again );
		$this->assertStringEndsWith( file_get_contents( $file ), $served );
		$this->assertStringContainsString(
			openstation_pwa_sw_config_preamble(),
			strstr( $served, file_get_contents( $file ), true ),
			'The worker reads its configuration as it starts, so that comes first.'
		);
	}

	/**
	 * The app offers to install itself and to send notifications, each
	 * at its own moment. An answer to one that loses the other brings a
	 * prompt back that the user has closed.
	 *
	 * @covers ::openstation_pwa_get_user_state
	 * @covers ::openstation_pwa_update_user_state
	 * @covers ::openstation_pwa_rest_get_state
	 * @covers ::openstation_pwa_rest_post_state
	 */
	public function test_an_answer_to_one_prompt_keeps_the_answer_to_the_other() {
		$user_id = self::factory()->user->create();
		update_user_meta( $user_id, 'desktop_mode_mode', '1' );
		wp_set_current_user( $user_id );
		$state_after = static function ( $answers ) {
			$request = new WP_REST_Request( 'POST', '/desktop-mode/v1/pwa-state' );
			array_map( array( $request, 'set_param' ), array_keys( $answers ), $answers );
			rest_do_request( $request );
			return rest_do_request( new WP_REST_Request( 'GET', '/desktop-mode/v1/pwa-state' ) )->get_data();
		};
		$state = array(
			'installHintDismissed' => false,
			'notificationsEnabled' => false,
		);

		$this->assertSame( $state, $state_after( array() ) );
		$this->assertSame( array( 'installHintDismissed' => true ) + $state, $state_after( array( 'installHintDismissed' => true ) ) );
		$this->assertSame( array_fill_keys( array_keys( $state ), true ), $state_after( array( 'notificationsEnabled' => true ) ) );
		$this->assertSame( array( 'installHintDismissed' => true ) + $state, $state_after( array( 'notificationsEnabled' => false ) ) );
	}
}
