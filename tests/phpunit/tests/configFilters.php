<?php
/**
 * Tests for the accent-color, toast-type, and default-wallpaper
 * filters that let plugins and themes extend the shell config
 * without touching the TypeScript bundle.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group os-config-filters
 */
class Tests_OpenStation_ConfigFilters extends WP_UnitTestCase {

	public function tear_down() {
		remove_all_filters( 'openstation_accent_colors' );
		remove_all_filters( 'openstation_toast_types' );
		remove_all_filters( 'openstation_default_wallpaper' );
		parent::tear_down();
	}

	// --------------------------------------------------------------
	// Accent colors
	// --------------------------------------------------------------

	/**
	 * @covers ::openstation_get_accent_colors
	 */
	public function test_accent_colors_default_shape() {
		$colors = openstation_get_accent_colors();

		$this->assertIsArray( $colors );
		$this->assertNotEmpty( $colors );
		foreach ( $colors as $entry ) {
			$this->assertArrayHasKey( 'id', $entry );
			$this->assertArrayHasKey( 'label', $entry );
			$this->assertArrayHasKey( 'value', $entry );
			$this->assertMatchesRegularExpression( '/^#[0-9a-fA-F]{3,8}$/', $entry['value'] );
		}
	}

	/**
	 * @covers ::openstation_get_accent_colors
	 */
	public function test_accent_colors_filter_can_add_entry() {
		add_filter( 'openstation_accent_colors', static function ( $colors ) {
			$colors[] = array(
				'id'    => 'brand',
				'label' => 'Brand',
				'value' => '#ff00ff',
			);
			return $colors;
		} );

		$colors = openstation_get_accent_colors();
		$ids    = wp_list_pluck( $colors, 'id' );

		$this->assertContains( 'brand', $ids );
	}

	/**
	 * @covers ::openstation_get_accent_colors
	 */
	public function test_accent_colors_filter_rejects_invalid_hex() {
		add_filter( 'openstation_accent_colors', static function () {
			return array(
				array( 'id' => 'bad', 'label' => 'Bad', 'value' => 'javascript:alert(1)' ),
				array( 'id' => 'ok',  'label' => 'OK',  'value' => '#abcdef' ),
			);
		} );

		$colors = openstation_get_accent_colors();
		$ids    = wp_list_pluck( $colors, 'id' );

		$this->assertNotContains( 'bad', $ids );
		$this->assertContains( 'ok', $ids );
	}

	/**
	 * @covers ::openstation_get_accent_colors
	 */
	public function test_accent_colors_non_array_filter_return_falls_back() {
		add_filter( 'openstation_accent_colors', static function () {
			return 'broken';
		} );

		$colors = openstation_get_accent_colors();

		$this->assertIsArray( $colors );
		$this->assertNotEmpty( $colors );
	}

	/**
	 * Duplicate ids coming back from the filter are deduplicated —
	 * first write wins. Prevents a plugin from shadowing the built-in
	 * `wp-blue` entry by accident.
	 *
	 * @covers ::openstation_get_accent_colors
	 */
	public function test_accent_colors_filter_deduplicates_ids() {
		add_filter( 'openstation_accent_colors', static function () {
			return array(
				array( 'id' => 'x', 'label' => 'First',  'value' => '#111111' ),
				array( 'id' => 'x', 'label' => 'Second', 'value' => '#222222' ),
			);
		} );

		$colors = openstation_get_accent_colors();
		$labels = wp_list_pluck( $colors, 'label' );

		$this->assertContains( 'First',  $labels );
		$this->assertNotContains( 'Second', $labels );
	}

	/**
	 * A filter that drops every entry must not leave the shell with
	 * an empty picker — we fall back to the built-in defaults.
	 *
	 * @covers ::openstation_get_accent_colors
	 */
	public function test_accent_colors_empty_after_filter_falls_back() {
		add_filter( 'openstation_accent_colors', static function () {
			return array();
		} );

		$colors = openstation_get_accent_colors();
		$this->assertNotEmpty( $colors );
	}

	// --------------------------------------------------------------
	// Toast types
	// --------------------------------------------------------------

	/**
	 * @covers ::openstation_get_toast_types
	 */
	public function test_toast_types_defaults_include_core_set() {
		$types = openstation_get_toast_types();
		$ids   = wp_list_pluck( $types, 'id' );

		$this->assertContains( 'success', $ids );
		$this->assertContains( 'warning', $ids );
		$this->assertContains( 'error', $ids );
		$this->assertContains( 'shell-error', $ids );
	}

	/**
	 * @covers ::openstation_get_toast_types
	 */
	public function test_toast_types_filter_can_add_custom_type() {
		add_filter( 'openstation_toast_types', static function ( $types ) {
			$types[] = array(
				'id'    => 'update-available',
				'label' => 'Update available',
				'icon'  => 'dashicons-update',
				'tone'  => 'neutral',
			);
			return $types;
		} );

		$ids = wp_list_pluck( openstation_get_toast_types(), 'id' );

		$this->assertContains( 'update-available', $ids );
	}

	/**
	 * Only `positive|warning|critical|neutral` tones are accepted —
	 * anything else is dropped to prevent a plugin shipping an
	 * unmappable color to the shell.
	 *
	 * @covers ::openstation_get_toast_types
	 */
	public function test_toast_types_filter_rejects_invalid_tone() {
		add_filter( 'openstation_toast_types', static function () {
			return array(
				array( 'id' => 'rainbow', 'label' => 'Rainbow', 'icon' => 'dashicons-art', 'tone' => 'magic' ),
			);
		} );

		$types = openstation_get_toast_types();
		$ids   = wp_list_pluck( $types, 'id' );

		// Fallback to defaults because every filtered entry was rejected.
		$this->assertNotContains( 'rainbow', $ids );
		$this->assertContains( 'success', $ids );
	}

	/**
	 * @covers ::openstation_get_toast_types
	 */
	public function test_toast_types_non_array_falls_back() {
		add_filter( 'openstation_toast_types', static function () {
			return null;
		} );

		$types = openstation_get_toast_types();
		$this->assertNotEmpty( $types );
	}

	// --------------------------------------------------------------
	// Default wallpaper
	// --------------------------------------------------------------

	/**
	 * @covers ::openstation_get_default_wallpaper
	 */
	public function test_default_wallpaper_builtin_value() {
		// Galaxy, the brand's hero surface: a Void sky with Nebula
		// glows and a Starlight starfield. Registered in
		// `openstation_register_builtin_wallpapers()`.
		$this->assertSame( 'galaxy', openstation_get_default_wallpaper() );
	}

	/**
	 * @covers ::openstation_get_default_wallpaper
	 */
	public function test_default_wallpaper_filter_override() {
		add_filter( 'openstation_default_wallpaper', static function () {
			return 'aurora';
		} );

		$this->assertSame( 'aurora', openstation_get_default_wallpaper() );
	}

	/**
	 * @covers ::openstation_get_default_wallpaper
	 */
	public function test_default_wallpaper_non_string_returns_empty() {
		add_filter( 'openstation_default_wallpaper', static function () {
			return array( 'not', 'a', 'string' );
		} );

		$this->assertSame( '', openstation_get_default_wallpaper() );
	}

	/**
	 * Invalid-slug returns are normalised via `sanitize_key()` — the
	 * shell treats the returned value as a registry key, so anything
	 * that survives sanitize_key is acceptable for downstream lookup.
	 *
	 * @covers ::openstation_get_default_wallpaper
	 */
	public function test_default_wallpaper_normalises_uppercase_slug() {
		add_filter( 'openstation_default_wallpaper', static function () {
			return 'My-Plugin/Brand';
		} );

		$this->assertSame( 'my-pluginbrand', openstation_get_default_wallpaper() );
	}

	/**
	 * The shell reads `osSettings.wallpaper` as the user's own choice,
	 * so the filter only reaches a user with nothing saved if the
	 * settings default is the filtered value. A saved choice still wins.
	 *
	 * @covers ::openstation_default_os_settings
	 * @covers ::openstation_get_os_settings
	 */
	public function test_default_wallpaper_filter_reaches_user_with_nothing_saved() {
		add_filter( 'openstation_default_wallpaper', static function () {
			return 'aurora';
		} );

		$new_user = self::factory()->user->create();
		$this->assertSame( 'aurora', openstation_get_os_settings( $new_user )['wallpaper'] );

		$saved_user = self::factory()->user->create();
		openstation_save_os_settings( $saved_user, array( 'wallpaper' => 'space' ) );
		$this->assertSame( 'space', openstation_get_os_settings( $saved_user )['wallpaper'] );
	}

	/**
	 * A filter that returns nothing usable leaves Galaxy in the
	 * settings, never an empty wallpaper that would be stored on save.
	 *
	 * @covers ::openstation_default_os_settings
	 */
	public function test_default_wallpaper_filter_invalid_keeps_galaxy_in_settings() {
		add_filter( 'openstation_default_wallpaper', '__return_empty_string' );

		$this->assertSame( 'galaxy', openstation_default_os_settings()['wallpaper'] );
	}
}
