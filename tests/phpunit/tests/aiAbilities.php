<?php
/**
 * Tests for the AI Copilot's WordPress Abilities.
 *
 * Covers registration (category + abilities with populated schemas), the
 * permission gates that replaced the old capability checks, execute()
 * round-trips (including output-schema validation), and the tool-name mapping
 * the agent loop relies on.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group os-ai
 */
class Tests_OpenStation_AiAbilities extends WP_UnitTestCase {

	public function set_up() {
		parent::set_up();
		if ( ! function_exists( 'wp_get_ability' ) ) {
			$this->markTestSkipped( 'Abilities API not available (requires WordPress 7.0+).' );
		}
	}

	/**
	 * The Copilot offers every registered read-only ability (its own plus any
	 * Core/third-party read-only ability) but the comment analysis, and
	 * nothing that isn't read-only.
	 *
	 * @covers ::openstation_ai_search_ability_names
	 */
	public function test_only_readonly_abilities_are_offered() {
		$names = openstation_ai_search_ability_names();

		$this->assertContains( 'desktop-mode/search-posts', $names );
		// Read-only, but it spends provider tokens on whatever comment
		// injected text points it at.
		$this->assertNotContains( 'desktop-mode/analyze-comment', $names );

		foreach ( $names as $name ) {
			$meta = (array) wp_get_ability( $name )->get_meta();
			$this->assertTrue(
				! empty( $meta['annotations']['readonly'] ),
				"Only read-only abilities should be offered; {$name} is not." )
			;
		}
	}

	/**
	 * @covers ::openstation_ai_register_ability_category
	 */
	public function test_category_is_registered() {
		$this->assertInstanceOf( 'WP_Ability_Category', wp_get_ability_category( 'openstation' ) );
	}

	/**
	 * Every Copilot ability is registered under the openstation category
	 * with a non-empty description and input + output schemas.
	 *
	 * @covers ::openstation_ai_register_abilities
	 */
	public function test_all_abilities_registered_with_schemas() {
		$names = array_merge(
			openstation_ai_search_ability_names(),
			array( 'desktop-mode/analyze-comment' )
		);

		foreach ( $names as $name ) {
			$ability = wp_get_ability( $name );
			$this->assertInstanceOf( 'WP_Ability', $ability, "Ability {$name} should be registered." );
			$this->assertSame( 'openstation', $ability->get_category(), "Ability {$name} in openstation category." );
			$this->assertNotEmpty( $ability->get_description(), "Ability {$name} has a description." );
			$this->assertNotEmpty( $ability->get_input_schema(), "Ability {$name} has an input schema." );
			$this->assertNotEmpty( $ability->get_output_schema(), "Ability {$name} has an output schema." );
		}
	}

	/**
	 * Tool names are the ability slug with the namespace stripped and dashes
	 * turned into underscores — reproducing the historical tool names.
	 *
	 * @covers ::openstation_ai_ability_tool_name
	 */
	public function test_tool_name_derivation() {
		$this->assertSame( 'search_posts', openstation_ai_ability_tool_name( 'desktop-mode/search-posts' ) );
		$this->assertSame( 'search_comments_by_post', openstation_ai_ability_tool_name( 'desktop-mode/search-comments-by-post' ) );
		$this->assertSame( 'get_php_error_log', openstation_ai_ability_tool_name( 'desktop-mode/get-php-error-log' ) );

		// Third-party names are normalized to a provider-safe [a-z0-9_] shape.
		$this->assertSame( 'sub_do_thing', openstation_ai_ability_tool_name( 'My-Plugin/sub/Do.Thing' ) );
		$this->assertMatchesRegularExpression( '/^[a-z0-9_]+$/', openstation_ai_ability_tool_name( 'x/A B!C' ) );
	}

	/**
	 * Two namespaces that strip to the same tool name must not both reach the
	 * provider as that name — it rejects the whole request ("Tool names must
	 * be unique"). OpenStation keeps the bare name even when the third-party
	 * ability registered first; the other keeps its namespace.
	 *
	 * @covers ::openstation_ai_unique_ability_tool_names
	 */
	public function test_colliding_tool_names_are_made_unique() {
		$map = openstation_ai_unique_ability_tool_names(
			array(
				'acme/get-site-context',
				'desktop-mode/get-site-context',
				'desktop-mode/search-posts',
				'other/get-site-context',
			)
		);

		$this->assertSame(
			array(
				'get_site_context'       => 'desktop-mode/get-site-context',
				'search_posts'           => 'desktop-mode/search-posts',
				'acme_get_site_context'  => 'acme/get-site-context',
				'other_get_site_context' => 'other/get-site-context',
			),
			$map
		);
	}

	/**
	 * A name that still collides once namespaced is dropped, never repeated.
	 *
	 * @covers ::openstation_ai_unique_ability_tool_names
	 */
	public function test_unresolvable_tool_name_collision_is_dropped() {
		$map = openstation_ai_unique_ability_tool_names(
			array( 'acme/do-thing', 'acme/do_thing', 'acme/Do.Thing' )
		);

		$this->assertSame(
			array(
				'do_thing'      => 'acme/do-thing',
				'acme_do_thing' => 'acme/do_thing',
			),
			$map
		);
	}

	/**
	 * A reader can execute the read-only search abilities; execute() passes
	 * output validation and returns the handler payload. "Our About page
	 * mentions…" looks in the pages, and not in the posts.
	 *
	 * @covers ::openstation_ai_register_abilities
	 * @covers ::openstation_ai_search_dispatch_tool
	 */
	public function test_search_posts_executes_for_reader() {
		$found = array(
			'desktop-mode/search-posts' => self::factory()->post->create( array( 'post_content' => 'hello' ) ),
			'desktop-mode/search-pages' => self::factory()->post->create(
				array(
					'post_content' => 'hello',
					'post_type'    => 'page',
				)
			),
		);
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );

		foreach ( $found as $ability => $id ) {
			$result = wp_get_ability( $ability )->execute( array( 'query' => 'hello', 'offset' => 0 ) );

			$this->assertNotWPError( $result );
			$this->assertSame( array( $id ), wp_list_pluck( $result['items'], 'id' ), $ability );
			$this->assertFalse( $result['has_more'], $ability );
		}
	}

	/**
	 * @covers ::openstation_ai_ability_can_read
	 */
	public function test_every_ability_refuses_a_user_without_a_role_on_the_site() {
		wp_set_current_user( self::factory()->user->create( array( 'role' => '' ) ) );
		foreach ( wp_get_abilities() as $ability ) {
			if ( 0 === strpos( $ability->get_name(), 'desktop-mode/' ) ) {
				$this->assertNotTrue( $ability->check_permissions(), $ability->get_name() );
			}
		}
	}

	/**
	 * @covers ::openstation_ai_register_media_abilities
	 */
	public function test_searching_the_media_library_needs_the_upload_capability() {
		$input = array( 'query' => '', 'offset' => 0 );
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'contributor' ) ) );
		$this->assertWPError( wp_get_ability( 'desktop-mode/search-media' )->execute( $input ) );

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'author' ) ) );
		$this->assertNotWPError( wp_get_ability( 'desktop-mode/search-media' )->execute( $input ) );
	}

	/**
	 * @covers ::openstation_rest_ai_search_permission
	 */
	public function test_ai_search_waits_until_the_user_turns_the_assistant_on() {
		$user_id = self::factory()->user->create( array( 'role' => 'subscriber' ) );
		wp_set_current_user( $user_id );
		$request = new WP_REST_Request( 'POST', '/desktop-mode/v1/ai/search' );
		$request->set_param( 'query', 'Which posts are drafts?' );
		$refusal = rest_do_request( $request )->get_data();
		$this->assertSame( 'openstation_ai_disabled', $refusal['code'] );
		$this->assertSame( 'features', $refusal['data']['settings_tab'], 'The overlay links to it.' );

		openstation_save_os_settings( $user_id, array( 'ai' => array( 'enabled' => true ) ) );
		$this->assertTrue( openstation_rest_ai_search_permission() );

		// A host can turn AI off for everybody: no preference helps then.
		add_filter( 'wp_supports_ai', '__return_false' );
		$refusal = rest_do_request( $request );
		$this->assertSame( 'openstation_ai_unavailable', $refusal->get_data()['code'] );
		$this->assertSame( 503, $refusal->get_status() );
	}

	/**
	 * "Where are the categories?" is answered with a link from this list.
	 * Nobody looks at it, so a page that WordPress does not have would only
	 * be found by the user who follows the link.
	 *
	 * @covers ::openstation_ai_get_admin_page_catalog
	 */
	public function test_every_admin_page_the_assistant_knows_is_there() {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );
		$stock = array(
			'title' => 'Stock',
			'url'   => admin_url( 'admin.php?page=acme-stock' ),
			'icon'  => 'dashicons-products',
		);
		add_filter(
			'openstation_ai_admin_page_catalog',
			static function ( $pages ) use ( $stock ) {
				return array_merge( $pages, array( $stock ) );
			}
		);

		$pages = wp_get_ability( 'desktop-mode/list-admin-pages' )->execute( array() )['pages'];

		preg_match_all( '/\.(dashicons-[a-z0-9-]+):/', file_get_contents( ABSPATH . WPINC . '/css/dashicons.css' ), $icons );
		foreach ( $pages as $page ) {
			$this->assertFileExists( ABSPATH . 'wp-admin/' . strtok( wp_basename( $page['url'] ), '?' ), $page['title'] );
			$this->assertContains( $page['icon'], $icons[1], $page['title'] );
		}
		$this->assertSame( $stock, end( $pages ), 'A plugin adds its own.' );
	}

	/**
	 * The assistant shows a plugin the way wordpress.org does, with stars
	 * out of five, and links to its details in this wp-admin.
	 *
	 * @covers ::openstation_ai_fetch_wporg_plugins
	 */
	public function test_a_plugin_search_gives_what_the_assistant_shows() {
		$answers = array(
			new WP_Error( 'plugins_api_failed', 'No answer from WordPress.org.' ),
			(object) array(
				'plugins' => array(
					array( 'name' => 'One without a page' ),
					(object) array(
						'name'            => 'Acme <b>SEO</b>',
						'slug'            => 'acme-seo',
						'rating'          => 92,
						'active_installs' => 5000000,
						'icons'           => array( 'default' => 'https://ps.w.org/acme-seo/icon.png' ),
					),
				),
			),
		);
		add_filter(
			'plugins_api',
			static function () use ( &$answers ) {
				return array_shift( $answers );
			}
		);
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );
		$search = static function ( $words ) {
			return wp_get_ability( 'desktop-mode/search-wporg-plugins' )->execute( array( 'query' => $words ) );
		};

		$this->assertSame( 'No answer from WordPress.org.', $search( 'SEO' )['error'] );

		$found = $search( 'SEO' );
		$this->assertSame( 1, $found['count'], 'A failed search is not remembered.' );
		$plugin = $found['results'][0];
		$this->assertSame( 'Acme SEO', $plugin['name'] );
		$this->assertSame( 4.6, $plugin['stars'] );
		$this->assertSame( 5000000, $plugin['active_installs'] );
		$this->assertSame( 'https://ps.w.org/acme-seo/icon.png', $plugin['icon'] );
		$this->assertStringStartsWith( admin_url( 'plugin-install.php?tab=plugin-information&plugin=acme-seo&' ), $plugin['install_admin_url'] );

		$this->assertSame( $found, $search( 'seo' ), 'The directory is asked once.' );
	}

	/**
	 * The error-log ability is gated on manage_options, and on
	 * manage_network_options on a network, where the log is one file
	 * for every site: a subscriber is cleanly refused (WP_Error, no
	 * fatal), and so is a subsite administrator on a network; a site
	 * (network) administrator is allowed.
	 *
	 * @covers ::openstation_ai_register_abilities
	 * @covers ::openstation_ai_user_can_read_error_log
	 */
	public function test_error_log_ability_permission_gate() {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );
		$denied = wp_get_ability( 'desktop-mode/get-php-error-log' )->execute( array( 'lines' => 10 ) );
		$this->assertWPError( $denied );

		$admin = self::factory()->user->create( array( 'role' => 'administrator' ) );
		wp_set_current_user( $admin );
		if ( is_multisite() ) {
			$this->assertWPError( wp_get_ability( 'desktop-mode/get-php-error-log' )->execute( array( 'lines' => 10 ) ) );
			// The dispatcher refuses too, whether or not a log exists.
			$this->assertArrayHasKey( 'error', openstation_ai_search_dispatch_tool( 'get_php_error_log', array( 'lines' => 10 ) ) );
			grant_super_admin( $admin );
		}
		$allowed = wp_get_ability( 'desktop-mode/get-php-error-log' )->execute( array( 'lines' => 10 ) );
		$this->assertNotWPError( $allowed );
		$this->assertArrayHasKey( 'log_available', $allowed );
	}

	/**
	 * The model gets the last lines of the log in parts, and no more than
	 * it can read. Without a log it gets what to tell the user.
	 *
	 * @covers ::openstation_ai_fetch_error_log
	 * @covers ::openstation_ai_parse_log_line
	 * @covers ::openstation_ai_tail_file
	 */
	public function test_error_log_ability_reads_the_end_of_the_log() {
		$admin = self::factory()->user->create( array( 'role' => 'administrator' ) );
		if ( is_multisite() ) {
			grant_super_admin( $admin );
		}
		wp_set_current_user( $admin );
		$log = wp_tempnam();
		add_filter(
			'openstation_ai_error_log_candidates',
			static function () use ( $log ) {
				return array( '/not/there.log', $log );
			}
		);
		$read = static function ( $lines ) {
			return wp_get_ability( 'desktop-mode/get-php-error-log' )->execute( array( 'lines' => $lines ) );
		};

		file_put_contents(
			$log,
			str_repeat( "[30-Dec-2026 09:00:00 UTC] PHP Notice:  Old news in /acme.php on line 1\n", 600 )
				. "[30-Dec-2026 10:00:00 UTC] PHP Fatal error:  Uncaught Error: No such function in /acme.php:2\n"
				. str_repeat( 'x', 5000 ) . "\n"
		);
		$last = $read( 2 );
		$many = $read( 100000 );
		unlink( $log );
		$none = $read( 2 );

		$this->assertSame(
			array(
				array(
					'timestamp' => '30-Dec-2026 10:00:00 UTC',
					'level'     => 'PHP Fatal error',
					'message'   => 'Uncaught Error: No such function in /acme.php:2',
				),
				array(
					'timestamp' => '',
					'level'     => 'Log',
					'message'   => str_repeat( 'x', 600 ),
				),
			),
			$last['entries']
		);
		$this->assertSame( 500, $many['count'] );
		$this->assertFalse( $none['log_available'] );
		$this->assertStringContainsString( 'WP_DEBUG_LOG', $none['message'] );
	}

	/**
	 * The comment-analysis ability requires moderate_comments.
	 *
	 * @covers ::openstation_ai_register_comment_analysis_ability
	 */
	public function test_analyze_comment_ability_requires_moderation_cap() {
		$comment_id = self::factory()->comment->create();

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );
		$denied = wp_get_ability( 'desktop-mode/analyze-comment' )->execute( array( 'comment_id' => $comment_id ) );
		$this->assertWPError( $denied );
		$this->assertSame( 'ability_invalid_permissions', $denied->get_error_code() );
	}

	/**
	 * Only safe read-only abilities are exposed to external agents over MCP;
	 * the error log and comment analysis are not.
	 *
	 * @covers ::openstation_ai_register_abilities
	 */
	public function test_mcp_exposure_is_limited_to_safe_abilities() {
		$public = wp_get_ability( 'desktop-mode/search-posts' )->get_meta();
		$this->assertArrayHasKey( 'mcp', $public );
		$this->assertTrue( $public['mcp']['public'] );

		$private = wp_get_ability( 'desktop-mode/get-php-error-log' )->get_meta();
		$this->assertArrayNotHasKey( 'mcp', $private );
	}

	/**
	 * An image counts as used wherever the site points at it, in any status
	 * and through any copy WordPress makes of it.
	 *
	 * @covers ::openstation_ai_find_unused_media
	 */
	public function test_find_unused_media_skips_every_kind_of_reference() {
		$featured = $this->make_image( 'featured.jpg' );
		$in_post  = $this->make_image( 'in-post.jpg' );
		$sized    = $this->make_image( 'sized-scaled.jpg' );
		$logo     = $this->make_image( 'logo.jpg' );
		$unused   = $this->make_image( 'unused.jpg' );
		update_post_meta( self::factory()->post->create(), '_thumbnail_id', $featured );
		self::factory()->post->create( array( 'post_content' => '<img class="wp-image-' . $in_post . '"/>' ) );
		self::factory()->post->create( array( 'post_type' => 'wp_template_part', 'post_status' => 'draft', 'post_content' => '<img src="/wp-content/uploads/sized-1024x768.jpg"/>' ) );
		update_option( 'site_logo', $logo );

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'author' ) ) );
		$this->assertWPError( wp_get_ability( 'desktop-mode/find-unused-media' )->execute( array( 'offset' => 0 ) ) );

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'editor' ) ) );
		$result = wp_get_ability( 'desktop-mode/find-unused-media' )->execute( array( 'offset' => 0 ) );
		$this->assertSame( array( $unused ), wp_list_pluck( $result['items'], 'id' ) );
	}

	/**
	 * An Author never gets an item attached to a post they cannot read, and an
	 * item's places leave out the posts they cannot read.
	 *
	 * @covers ::openstation_ai_search_media
	 */
	public function test_search_media_leaves_out_what_the_caller_cannot_read() {
		$editor = self::factory()->user->create( array( 'role' => 'editor' ) );
		$image  = $this->make_image( 'paella.jpg' );
		$hidden = $this->make_image( 'paella-secret.jpg', self::factory()->post->create( array( 'post_author' => $editor, 'post_status' => 'private' ) ) );
		update_post_meta( self::factory()->post->create(), '_thumbnail_id', $image );
		update_post_meta( self::factory()->post->create( array( 'post_author' => $editor, 'post_status' => 'draft' ) ), '_thumbnail_id', $image );

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'author' ) ) );
		$result = wp_get_ability( 'desktop-mode/search-media' )->execute( array( 'query' => 'paella', 'offset' => 0 ) );
		$items  = array_column( $result['items'], null, 'id' );
		$this->assertArrayNotHasKey( $hidden, $items );
		$this->assertSame( 1, $items[ $image ]['used_in_count'] );
	}

	private function make_image( $file, $parent = 0 ) {
		return self::factory()->attachment->create_object( $file, $parent, array( 'post_mime_type' => 'image/jpeg', 'post_title' => $file ) );
	}
}
