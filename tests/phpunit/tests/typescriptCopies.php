<?php
/**
 * Values that PHP and TypeScript each keep a copy of.
 *
 * Neither copy is generated from the other, and a difference makes no
 * noise: the server drops a choice the browser offers, or an event never
 * finds its listener. Change one side and this fails until the other
 * follows.
 *
 * TypeScript's copy is read from its source, which works because these
 * constants are plain data. `tests/vitest/mio-defaults-parity.test.ts`
 * compares Mio's defaults the other way round. A few lists that two other
 * files share are here too, such as the plugin's version.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 */
class Tests_OpenStation_TypescriptCopies extends WP_UnitTestCase {

	const SETTINGS = 'src/settings/constants.ts';

	/**
	 * The array, object, text or number that follows `$name` in a TypeScript file.
	 *
	 * @param string $file Path from the plugin's root.
	 * @param string $name What comes before the value, such as `const DOCK_SIZES`.
	 * @return mixed
	 */
	private static function read( $file, $name ) {
		$source = preg_replace( '#/\*.*?\*/|^\s*//[^\n]*#ms', '', file_get_contents( OPENSTATION_DIR . $file ) );
		$value  = "(\[(?:[^][]|(?1))*\]|\{(?:[^{}]|(?1))*\}|'[^'\n]*'|\d+)";
		self::assertSame( 1, preg_match( "/\b$name\b[^=\n]*?[=:] (?:Object\.freeze\( )?$value/", $source, $found ), "$file has no `$name`." );

		$json  = preg_replace(
			array( '/: ([A-Z][A-Z_]+[^,\n]*),/', "/'([^'\n]*)'/", '/\b(\w+): /', '/,(\s*[}\]])/' ),
			array( ": '$1',", '"$1"', '"$1": ', '$1' ),
			$found[1]
		);
		$value = json_decode( $json, true );
		self::assertNotNull( $value, "`$name` in $file is no longer plain data." );

		return $value;
	}

	/**
	 * The names of an interface's fields in a TypeScript file.
	 *
	 * @param string $file Path from the plugin's root.
	 * @param string $name Interface.
	 * @return string[]
	 */
	private static function fields( $file, $name ) {
		$source = file_get_contents( OPENSTATION_DIR . $file );
		self::assertSame( 1, preg_match( "/^export interface $name \{\n(.*?)^\}/ms", $source, $body ), "$file has no `$name`." );
		preg_match_all( '/^\t(\w+)\??:/m', $body[1], $fields );

		return $fields[1];
	}

	/**
	 * What PHP says, and where TypeScript says it.
	 *
	 * @return array<string,array{0:mixed,1:string,2:string}>
	 */
	public function data_copies() {
		return array(
			'dock sizes'              => array( OPENSTATION_OS_SETTINGS_DOCK_SIZES, self::SETTINGS, 'const DOCK_SIZES' ),
			'window radii'            => array( OPENSTATION_OS_SETTINGS_WINDOW_RADII, self::SETTINGS, 'const WINDOW_RADII' ),
			'how windows open'        => array( OPENSTATION_OS_SETTINGS_OPEN_WINDOWS_AS, self::SETTINGS, 'const OPEN_WINDOWS_AS' ),
			'admin bar modes'         => array( OPENSTATION_OS_SETTINGS_ADMIN_BAR_MODES, self::SETTINGS, 'const ADMIN_BAR_MODES' ),
			'desktop layouts'         => array( OPENSTATION_OS_SETTINGS_DESKTOP_LAYOUTS, self::SETTINGS, 'const DESKTOP_LAYOUTS' ),
			'dock placements'         => array( OPENSTATION_OS_SETTINGS_DOCK_PLACEMENTS, self::SETTINGS, 'const DOCK_PLACEMENTS' ),
			'dock behaviors'          => array( OPENSTATION_OS_SETTINGS_DOCK_BEHAVIORS, self::SETTINGS, 'const DOCK_BEHAVIORS' ),
			'list window views'       => array( OPENSTATION_OS_SETTINGS_LIST_VIEWS, 'src/settings/list-window-views.ts', 'const LIST_WINDOW_VIEWS' ),
			'default wallpaper'       => array( openstation_default_os_settings()['wallpaper'], self::SETTINGS, 'const DEFAULT_WALLPAPER_ID' ),
			'a workspace\'s look'     => array( OPENSTATION_WORKSPACE_APPEARANCE_KEYS, 'src/workspaces/types.ts', 'const WORKSPACE_APPEARANCE_KEYS' ),
			'workspace layouts'       => array( OPENSTATION_WORKSPACE_LAYOUTS, 'src/workspaces/types.ts', 'const WORKSPACE_LAYOUTS' ),
			'note colors'             => array( openstation_notes_colors(), 'src/notes/colors.ts', 'const NOTE_COLORS' ),
			'the person view in URLs' => array( OPENSTATION_PERSON_VIEW_PARAM, 'src/native-url-remap.ts', 'const OS_PERSON_VIEW_PARAM' ),
			'fresh nonces'            => array( OPENSTATION_NONCE_REFRESH_FIELD, 'src/nonce-refresh.ts', 'const HEARTBEAT_FIELD' ),
			'fresh nonces, as a sign' => array( OPENSTATION_NONCE_REFRESH_FIELD, 'src/plugin-presence.ts', 'const NONCE_FIELD' ),
			'who is signed in'        => array( OPENSTATION_AUTH_FIELD, 'src/auth-recovery/index.ts', 'const AUTH_FIELD' ),
			'Pulse\'s backdrop'       => array( openstation_desktop_wallpaper_registry( 'wp-pulse' )['preview'], 'src/plugins/pulse-monitor/settings.ts', 'background' ),
		);
	}

	/**
	 * @dataProvider data_copies
	 *
	 * @param mixed  $php  PHP's copy.
	 * @param string $file TypeScript file.
	 * @param string $name What comes before the value there.
	 */
	public function test_both_copies_are_the_same( $php, $file, $name ) {
		$ts = self::read( $file, $name );
		if ( isset( $ts[0]['id'] ) ) {
			$ts = array_column( $ts, 'id' );
		}
		if ( isset( $php[0] ) && is_array( $php ) ) {
			// The order of a plain list only says how a picker shows it.
			sort( $php );
			sort( $ts );
		}

		$this->assertSame( $php, $ts );
	}

	/**
	 * @covers ::openstation_default_os_settings
	 */
	public function test_a_fresh_user_starts_with_the_same_settings_on_both_sides() {
		$php = openstation_default_os_settings();
		$ts  = self::read( self::SETTINGS, 'const DEFAULTS' );
		foreach ( array( 'wallpaper', 'nativePostsView', 'nativePagesView', 'nativeUsersView' ) as $key ) {
			// TypeScript names a constant here, which has its own row above.
			$this->assertMatchesRegularExpression( '/^[A-Z_]{3,}/', $ts[ $key ], $key );
			unset( $php[ $key ], $ts[ $key ] );
		}
		ksort( $php );
		ksort( $ts );

		$this->assertSame( $php, $ts );
	}

	/**
	 * The filter gets every shipped template. The function itself leaves out
	 * the ones whose plugin is not active.
	 *
	 * @covers ::openstation_workspace_presets
	 */
	public function test_both_sides_ship_the_same_workspace_templates() {
		$php = array();
		add_filter(
			'openstation_workspace_presets',
			static function ( $presets ) use ( &$php ) {
				$php = $presets;
				return $presets;
			}
		);
		openstation_workspace_presets();

		$file = 'src/workspaces/presets.ts';
		$this->assertSame( 1, preg_match( '/^function builtInPresets\(.*?^\}/ms', file_get_contents( OPENSTATION_DIR . $file ), $ts ), "$file has no `builtInPresets`." );
		foreach ( array( 'id', 'label', 'icon', 'color', 'layout' ) as $field ) {
			preg_match_all( "/^\t{3}$field: (?:__\( )?'([^'\n]*)'/m", $ts[0], $values );
			$this->assertSame( array_column( $php, $field ), $values[1], $field );
		}
	}

	/**
	 * @covers ::openstation_sanitize_session
	 */
	public function test_the_server_keeps_every_field_of_a_saved_window() {
		$session = openstation_sanitize_session(
			array(
				'windows' => array(
					array(
						'id'           => 'my-app',
						'native'       => true,
						'params'       => array( 'tab' => 'all' ),
						'gridSpan'     => array( 'anchor' => array( 'col' => 1, 'row' => 1 ), 'cursor' => array( 'col' => 2, 'row' => 2 ), 'cols' => 4, 'rows' => 4 ),
						'unplaced'     => true,
						'externalTabs' => array( array( 'url' => 'https://example.org/', 'label' => 'Example' ) ),
					),
				),
			)
		);

		$this->assertEqualsCanonicalizing( self::fields( 'src/types.ts', 'SessionWindow' ), array_keys( $session['windows'][0] ) );
	}

	/**
	 * @covers \OpenStation\App::title_bar_button
	 */
	public function test_a_title_bar_button_has_the_fields_the_browser_expects() {
		$manifest = \OpenStation\App::define( 'copies' )
			->title_bar_button( 'reload', array( 'label' => 'Reload', 'action' => 'reload' ) )
			->manifest();

		$this->assertEqualsCanonicalizing( self::fields( 'src/app-runtime/types.ts', 'ControlDef' ), array_keys( $manifest['title_bar_buttons'][0] ) );
	}

	/**
	 * @covers ::openstation_pulse_kinds
	 */
	public function test_pulse_draws_every_kind_of_event_the_server_records() {
		$this->assertSame( array(), array_diff( openstation_pulse_kinds(), self::read( 'src/plugins/pulse-monitor/sources.ts', 'const SOURCE_IDS' ) ) );
	}

	/**
	 * @covers ::openstation_mio_valid_turn
	 */
	public function test_mio_accepts_as_much_text_as_the_browser_sends() {
		$limits = self::read( 'src/mio/assistant/budget.ts', 'const MIO_REQUEST_LIMITS' );
		foreach ( array( 'prompt', 'transcript' ) as $part ) {
			$turn = array_merge(
				array( 'prompt' => 'Hi', 'transcript' => 'Hi', 'tools' => array() ),
				array( $part => str_repeat( 'a', $limits[ $part ] ) )
			);
			$this->assertTrue( openstation_mio_valid_turn( $turn ), $part );

			$turn[ $part ] .= 'a';
			$this->assertFalse( openstation_mio_valid_turn( $turn ), $part );
		}
	}

	/**
	 * The server's copy sizes a game's first window, before its script loads.
	 */
	public function test_a_game_opens_at_the_same_size_before_and_after_its_script_loads() {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		openstation_alphabet_soup_register();
		openstation_inkfall_register();
		foreach ( array( 'alphabet-soup', 'inkfall' ) as $game ) {
			$this->assertSame( openstation_games_registry( $game )['window'], self::read( "src/games/$game/index.ts", 'window' ), $game );
		}
	}

	/**
	 * @covers ::openstation_notes_colors
	 */
	public function test_every_note_color_has_its_paper() {
		preg_match_all( '/\[data-note-color="([a-z]+)"\]/', file_get_contents( OPENSTATION_DIR . 'assets/css/notes.css' ), $papers );

		$this->assertEqualsCanonicalizing( openstation_notes_colors(), array_unique( $papers[1] ) );
	}

	/**
	 * PHPCS reads the list in `phpcs.xml.dist` instead of the one Composer writes.
	 */
	public function test_phpcs_looks_in_every_standard_composer_installs() {
		$installed = array( 'tools/phpcs' );
		foreach ( json_decode( file_get_contents( OPENSTATION_DIR . 'composer.lock' ), true )['packages-dev'] as $package ) {
			if ( 'phpcodesniffer-standard' === $package['type'] ) {
				$installed[] = 'vendor/' . $package['name'];
			}
		}
		preg_match( '/name="installed_paths" value="([^"]*)"/', file_get_contents( OPENSTATION_DIR . 'phpcs.xml.dist' ), $paths );

		$this->assertEqualsCanonicalizing( $installed, explode( ',', $paths[1] ) );
	}

	/**
	 * `bin/bump-version.sh` writes them all.
	 */
	public function test_every_file_carries_the_same_version() {
		$this->assertSame( OPENSTATION_VERSION, get_file_data( OPENSTATION_DIR . 'desktop-mode.php', array( 'Version' ) )[0] );
		foreach ( array( 'package.json', 'packages/openstation-types/package.json' ) as $file ) {
			$this->assertSame( OPENSTATION_VERSION, json_decode( file_get_contents( OPENSTATION_DIR . $file ), true )['version'], $file );
		}
	}
}
