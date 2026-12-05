<?php
/**
 * Tests for the `/desktop-mode/v1/media-usage/<id>` REST endpoint's
 * permission model.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group desktop-mode-my-wordpress
 */
class Tests_OpenStation_MyWordpressMediaUsage extends WP_UnitTestCase {

	protected static $admin_id;
	protected static $author_id;
	protected static $subscriber_id;

	private $attachment_id;
	private $public_post_id;
	private $protected_post_id;

	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ) {
		self::$admin_id      = $factory->user->create( array( 'role' => 'administrator' ) );
		self::$author_id     = $factory->user->create( array( 'role' => 'author' ) );
		self::$subscriber_id = $factory->user->create( array( 'role' => 'subscriber' ) );
	}

	public function set_up() {
		parent::set_up();

		wp_set_current_user( self::$admin_id );
		do_action( 'rest_api_init' );

		$this->attachment_id = self::factory()->attachment->create_object(
			array(
				'file'           => 'test-image.png',
				'post_mime_type' => 'image/png',
				'post_title'     => 'Test Image',
				'post_status'    => 'inherit',
			)
		);

		$this->public_post_id = self::factory()->post->create(
			array(
				'post_status' => 'publish',
				'post_title'  => 'Public Post',
				'post_author' => self::$admin_id,
			)
		);
		set_post_thumbnail( $this->public_post_id, $this->attachment_id );

		$this->protected_post_id = self::factory()->post->create(
			array(
				'post_status'   => 'publish',
				'post_title'    => 'Secret Password Post',
				'post_password' => 'secret123',
				'post_author'   => self::$admin_id,
			)
		);
		set_post_thumbnail( $this->protected_post_id, $this->attachment_id );
	}

	public function test_subscriber_is_denied() {
		wp_set_current_user( self::$subscriber_id );

		$request  = new WP_REST_Request( 'GET', '/desktop-mode/v1/media-usage/' . $this->attachment_id );
		$response = rest_do_request( $request );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_module_gate_filter_denies_access() {
		wp_set_current_user( self::$admin_id );
		add_filter( 'openstation_my_wordpress_user_can_use', '__return_false' );

		$request  = new WP_REST_Request( 'GET', '/desktop-mode/v1/media-usage/' . $this->attachment_id );
		$response = rest_do_request( $request );

		remove_filter( 'openstation_my_wordpress_user_can_use', '__return_false' );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_password_protected_post_is_hidden_from_non_privileged_viewer() {
		wp_set_current_user( self::$author_id );

		$request  = new WP_REST_Request( 'GET', '/desktop-mode/v1/media-usage/' . $this->attachment_id );
		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );

		$data     = $response->get_data();
		$post_ids = wp_list_pluck( $data['usedIn'], 'postId' );

		$this->assertContains( $this->public_post_id, $post_ids );
		$this->assertNotContains( $this->protected_post_id, $post_ids );
	}
}
