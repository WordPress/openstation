<?php
/**
 * Tests for the WooCommerce integration of WP Explorer: what a site
 * without WooCommerce gets, which is nothing, and what a merchant sees.
 *
 * WooCommerce is not installed here. `stubs/woocommerce-shop.php`
 * stands in for the part of it that the integration reads. Most tests
 * give its objects to the integration's functions. The ones that need
 * a site with a shop, with its routes and sections, run in a process
 * of their own, because PHP cannot forget the class `WooCommerce`.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group desktop-mode-my-wordpress
 */
class Tests_OpenStation_MyWordpressWoocommerce extends WP_UnitTestCase {

	protected static $admin_id;

	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ) {
		self::$admin_id = $factory->user->create( array( 'role' => 'administrator' ) );
	}

	public function set_up() {
		parent::set_up();
		wp_set_current_user( self::$admin_id );
	}

	public function tear_down() {
		remove_all_filters( 'openstation_my_wordpress_post_type_group' );
		remove_all_filters( 'openstation_my_wordpress_entities' );
		remove_all_filters( 'openstation_my_wordpress_woo_order_bands' );
		remove_all_filters( 'openstation_my_wordpress_woo_section_icons' );
		foreach ( array( 'product', 'product_variation', 'shop_coupon', 'shop_order' ) as $type ) {
			unregister_post_type( $type );
		}
		unregister_taxonomy( 'product_cat' );
		unregister_taxonomy( 'product_type' );
		parent::tear_down();
	}

	/** An empty shop, run by the administrator. */
	private function shop() {
		if ( ! function_exists( 'wc_get_orders' ) ) {
			require_once dirname( __DIR__ ) . '/stubs/woocommerce-shop.php';
		}
		openstation_test_shop_types();
		WC_Abstract_Order::$all                     = array();
		OpenStation_Test_Order_Storage::$own_tables = false;
	}

	/**
	 * A product in the shop. Each is a minute older than the one before,
	 * so their dates say in which order they were made.
	 *
	 * @param string   $name       Name.
	 * @param array    $meta       Meta, besides being in stock.
	 * @param string[] $categories Names of its categories.
	 * @return int Id.
	 */
	private function product( $name, array $meta = array(), array $categories = array() ) {
		static $age = 0;
		$id = self::factory()->post->create(
			array(
				'post_type'  => 'product',
				'post_title' => $name,
				'post_date'  => gmdate( 'Y-m-d H:i:s', time() - ( ++$age * MINUTE_IN_SECONDS ) ),
				'meta_input' => $meta + array( '_stock_status' => 'instock' ),
			)
		);
		foreach ( $categories as $category ) {
			$term = term_exists( $category, 'product_cat' );
			$term = $term ? $term : wp_insert_term( $category, 'product_cat' );
			wp_set_object_terms( $id, (int) $term['term_id'], 'product_cat', true );
		}
		wp_set_object_terms( $id, 'simple', 'product_type' );
		return $id;
	}

	/**
	 * A coupon in the shop.
	 *
	 * @param string $code Code.
	 * @param array  $meta Meta.
	 * @return int Id.
	 */
	private function coupon( $code, array $meta = array() ) {
		return self::factory()->post->create(
			array(
				'post_type'    => 'shop_coupon',
				'post_title'   => $code,
				'post_excerpt' => '',
				'meta_input'   => $meta,
			)
		);
	}

	/**
	 * An order in the shop.
	 *
	 * @param array  $props What it knows.
	 * @param string $placed When.
	 * @return int Id.
	 */
	private function order( array $props = array(), $placed = 'now' ) {
		$order = new WC_Order( $props + array( 'date_created' => new WC_DateTime( $placed ) ) );
		return $order->save();
	}

	/**
	 * A refund in the shop. It is completed, as WooCommerce makes them.
	 *
	 * @param array $props What it knows.
	 * @return int Id.
	 */
	private function refund( array $props = array() ) {
		$refund = new WC_Order_Refund(
			$props + array(
				'status'       => 'completed',
				'date_created' => new WC_DateTime(),
			)
		);
		return $refund->save();
	}

	/**
	 * One page of the Orders route: how many orders it says there are, and
	 * the ids of those it lists.
	 *
	 * @param array $params Parameters.
	 * @return array{0:string,1:int[]}
	 */
	private function orders( array $params = array() ) {
		$response = openstation_my_wordpress_woo_orders( $this->request( $params ) );
		return array( $response->get_headers()['X-WP-Total'], wp_list_pluck( $response->get_data(), 'id' ) );
	}

	/**
	 * What one of the integration's REST callbacks gets.
	 *
	 * @param array $params Parameters.
	 * @return WP_REST_Request
	 */
	private function request( array $params ) {
		$request = new WP_REST_Request( 'GET' );
		$request->set_query_params( $params );
		return $request;
	}

	/**
	 * A pin icon on a coupon reads as a mistake — these types are
	 * WooCommerce submenu entries, so they carry no `menu_icon` and
	 * fall back to the generic post icon.
	 *
	 * @covers ::openstation_my_wordpress_woo_entity_icon
	 */
	public function test_woo_post_types_get_meaningful_icons() {
		register_post_type( 'shop_coupon', array( 'public' => false, 'show_ui' => true ) );

		$entity = openstation_my_wordpress_woo_entity_icon(
			array( 'icon' => 'dashicons-admin-post' ),
			get_post_type_object( 'shop_coupon' )
		);

		$this->assertSame( 'dashicons-tickets-alt', $entity['icon'] );
		// Coupons have no featured image — a thumbnail column would be
		// a grid of identical fallbacks.
		$this->assertFalse( $entity['thumbnails'] );

		unregister_post_type( 'shop_coupon' );
	}

	/**
	 * Products band by stock and category, both of which ride a custom
	 * REST field that `_fields` would otherwise strip.
	 *
	 * @covers ::openstation_my_wordpress_woo_entity_icon
	 */
	public function test_products_declare_their_extra_list_field() {
		register_post_type( 'product', array( 'public' => true, 'show_ui' => true ) );

		$entity = openstation_my_wordpress_woo_entity_icon(
			array( 'icon' => 'dashicons-admin-post' ),
			get_post_type_object( 'product' )
		);

		$this->assertSame( array( 'openstation_woo' ), $entity['listFields'] );
		$this->assertSame( 'dashicons-products', $entity['icon'] );

		unregister_post_type( 'product' );
	}

	/**
	 * Other post types pass through untouched.
	 *
	 * @covers ::openstation_my_wordpress_woo_entity_icon
	 */
	public function test_non_woo_types_keep_their_icon() {
		register_post_type( 'dm_book', array( 'public' => true, 'show_ui' => true ) );

		$entity = openstation_my_wordpress_woo_entity_icon(
			array( 'icon' => 'dashicons-book' ),
			get_post_type_object( 'dm_book' )
		);

		$this->assertSame( 'dashicons-book', $entity['icon'] );
		$this->assertArrayNotHasKey( 'listFields', $entity );

		unregister_post_type( 'dm_book' );
	}

	/**
	 * @covers ::openstation_my_wordpress_woo_active
	 */
	public function test_inert_without_woocommerce() {
		$this->assertFalse( openstation_my_wordpress_woo_active() );
	}

	/**
	 * No WooCommerce means no Orders section — and, critically, no
	 * fatal from calling `wc_get_orders()` on a site without it.
	 *
	 * @covers ::openstation_my_wordpress_woo_entities
	 */
	public function test_no_orders_section_without_woocommerce() {
		$ids = wp_list_pluck( openstation_my_wordpress_entities(), 'id' );

		$this->assertNotContains( 'wc-orders', $ids );
	}

	/**
	 * @covers ::openstation_my_wordpress_woo_register_routes
	 */
	public function test_no_routes_without_woocommerce() {
		do_action( 'rest_api_init' );
		$routes = rest_get_server()->get_routes();

		$this->assertArrayNotHasKey( '/desktop-mode/v1/woocommerce/orders', $routes );
		$this->assertArrayNotHasKey( '/desktop-mode/v1/woocommerce/store', $routes );
	}

	/**
	 * @covers ::openstation_my_wordpress_woo_enqueue
	 */
	public function test_no_assets_enqueued_without_woocommerce() {
		openstation_my_wordpress_woo_register_assets();
		openstation_my_wordpress_woo_enqueue();

		$this->assertFalse( wp_script_is( 'os-my-wordpress-woocommerce', 'enqueued' ) );
		$this->assertFalse( wp_style_is( 'os-my-wordpress-woocommerce', 'enqueued' ) );
	}

	/**
	 * The integration bundle rides the WP Explorer window, not the
	 * page load. It subscribes to that window's own actions, so it
	 * has to be in the tab before the window paints — and not one
	 * moment sooner, which is what `scripts` (companion handles)
	 * buys. Enqueueing it here instead would put 47 KB on every
	 * admin page a merchant never opens WP Explorer from.
	 *
	 * @covers ::openstation_my_wordpress_woo_app_window_args
	 */
	public function test_bundle_is_attached_to_the_explorer_window_not_enqueued() {
		$args = openstation_my_wordpress_woo_app_window_args(
			array( 'title' => 'WP Explorer' ),
			'my-wordpress'
		);

		// No WooCommerce in this test process, so the filter passes
		// the args through untouched — nothing to attach.
		$this->assertArrayNotHasKey( 'scripts', $args );
	}

	/**
	 * The config blob still has to reach the bundle. It's attached to
	 * the registered handle (not an enqueued one) so the payload
	 * builder harvests it for the lazy loader to replay — which only
	 * works if the attach happens before `openstation_enqueue_assets`
	 * builds that payload at priority 10.
	 *
	 * @covers ::openstation_my_wordpress_woo_enqueue
	 */
	public function test_config_attach_runs_before_the_payload_is_built() {
		$this->assertSame(
			5,
			has_action( 'admin_enqueue_scripts', 'openstation_my_wordpress_woo_enqueue' )
		);
	}

	/**
	 * "WooCommerce" wraps onto two lines in an 88px tile, so the
	 * folder is relabelled — and gets WooCommerce's own mark instead
	 * of the generic plugin dashicon.
	 *
	 * @covers ::openstation_my_wordpress_woo_group
	 */
	public function test_group_is_relabelled_and_reiconed() {
		$group = openstation_my_wordpress_woo_group(
			array(
				'id'    => 'plugin:woocommerce',
				'label' => 'WooCommerce',
				'icon'  => 'dashicons-admin-plugins',
				'order' => 20,
			),
			'product'
		);

		$this->assertSame( 'Woo', $group['label'] );
		$this->assertStringStartsWith( 'data:image/svg+xml;base64,', $group['icon'] );
		$this->assertSame( 15, $group['order'] );
	}

	/**
	 * Other plugins' folders are left completely alone.
	 *
	 * @covers ::openstation_my_wordpress_woo_group
	 */
	public function test_group_ignores_other_plugins() {
		$original = array(
			'id'    => 'plugin:acme',
			'label' => 'Acme',
			'icon'  => 'dashicons-admin-plugins',
			'order' => 20,
		);

		$this->assertSame(
			$original,
			openstation_my_wordpress_woo_group( $original, 'acme_thing' )
		);
		$this->assertNull( openstation_my_wordpress_woo_group( null, 'acme_thing' ) );
	}

	/**
	 * `rest_product_query` fires for every caller of that collection —
	 * WooCommerce Blocks' Product Collection renders through it. The
	 * band ordering must only apply to the site window's own requests,
	 * or a storefront's chosen sort is silently replaced by ours.
	 *
	 * @covers ::openstation_my_wordpress_woo_is_banded_request
	 */
	public function test_band_ordering_only_claims_marked_requests() {
		$marked = new WP_REST_Request( 'GET', '/wp/v2/product' );
		$marked->set_param( OPENSTATION_WOO_BANDED_PARAM, '1' );
		$this->assertTrue(
			openstation_my_wordpress_woo_is_banded_request( $marked )
		);

		$plain = new WP_REST_Request( 'GET', '/wp/v2/product' );
		$this->assertFalse(
			openstation_my_wordpress_woo_is_banded_request( $plain ),
			'an unmarked request must keep its own ordering'
		);

		$this->assertFalse(
			openstation_my_wordpress_woo_is_banded_request( null )
		);
	}

	/**
	 * An unmarked query is returned untouched — no `post__in`, no
	 * `orderby` rewrite.
	 *
	 * @covers ::openstation_my_wordpress_woo_order_products
	 */
	public function test_unmarked_product_queries_are_untouched() {
		$args    = array( 'orderby' => 'price', 'order' => 'ASC' );
		$request = new WP_REST_Request( 'GET', '/wp/v2/product' );

		$this->assertSame(
			$args,
			openstation_my_wordpress_woo_order_products( $args, $request )
		);
	}

	/**
	 * The mark ships as a `currentColor` SVG so `renderIcon()` masks
	 * it and the folder icon follows the desktop theme, rather than
	 * being stuck on WooCommerce's hard-coded grey.
	 *
	 * @covers ::openstation_my_wordpress_woo_icon
	 */
	public function test_icon_is_tintable() {
		$uri = openstation_my_wordpress_woo_icon();
		$svg = base64_decode( substr( $uri, strlen( 'data:image/svg+xml;base64,' ) ) );

		$this->assertStringContainsString( 'currentColor', $svg );
		$this->assertStringNotContainsString( '#a2aab2', $svg );
		$this->assertStringContainsString( '<svg', $svg );
	}

	/**
	 * A refund is not a purchase, and asking it for an order number is
	 * fatal.
	 *
	 * The "who bought it" / "used on" lists read their ids out of
	 * `woocommerce_order_items`, where a refund keeps its own line
	 * items under its own id — so a refunded product's id list names
	 * refunds. `WC_Order_Refund` extends `WC_Abstract_Order` and sails
	 * through the usual guard; the `get_order_number()` call two lines
	 * later then takes down the whole Product edit screen, because that
	 * method belongs to `WC_Order`.
	 *
	 * @covers ::openstation_my_wordpress_woo_is_purchase
	 */
	public function test_refunds_are_not_purchases() {
		$this->shop();

		$this->assertTrue( openstation_my_wordpress_woo_is_purchase( new WC_Order() ) );

		$this->assertFalse(
			openstation_my_wordpress_woo_is_purchase( new WC_Order_Refund() ),
			'a refund must never reach get_order_number()'
		);

		// An order type that extends the abstract base without the
		// accessors these lists call would fatal the same way.
		$bare = new class() extends WC_Abstract_Order {};
		$this->assertFalse( openstation_my_wordpress_woo_is_purchase( $bare ) );

		$this->assertFalse( openstation_my_wordpress_woo_is_purchase( null ) );
		$this->assertFalse( openstation_my_wordpress_woo_is_purchase( new stdClass() ) );
	}

	/**
	 * The Orders section is cut into pages out of its bands, one after
	 * the other: no order appears above what the merchant has already
	 * scrolled past, and none is lost or repeated between two pages.
	 *
	 * @covers ::openstation_my_wordpress_woo_orders
	 * @covers ::openstation_my_wordpress_woo_order_band_slices
	 * @covers ::openstation_my_wordpress_woo_order_bands
	 */
	public function test_orders_come_band_by_band() {
		$this->shop();
		add_filter(
			'wc_order_statuses',
			static function ( $statuses ) {
				return $statuses + array( 'wc-packed' => 'Packed' );
			}
		);
		// The newest are at the end of the list, so a page in the order of
		// the dates would start with them.
		$packed     = $this->order( array( 'status' => 'packed' ) );
		$refunded   = $this->order( array( 'status' => 'refunded' ), '-1 hour' );
		$cancelled  = $this->order( array( 'status' => 'cancelled' ), '-2 hours' );
		$completed  = $this->order( array( 'status' => 'completed' ), '-3 hours' );
		$failed     = $this->order( array( 'status' => 'failed' ), '-4 hours' );
		$pending    = $this->order( array( 'status' => 'pending' ), '-5 hours' );
		$on_hold    = $this->order( array( 'status' => 'on-hold' ), '-6 hours' );
		$processing = $this->order(
			array(
				'status'             => 'processing',
				'billing_first_name' => 'Ana',
			),
			'-7 hours'
		);

		$seen = array();
		foreach ( array( 1, 2, 3, 4 ) as $page ) {
			$response = openstation_my_wordpress_woo_orders(
				$this->request(
					array(
						'page'     => $page,
						'per_page' => 3,
					)
				)
			);
			$this->assertSame( '8', $response->get_headers()['X-WP-Total'] );
			$this->assertSame( '3', $response->get_headers()['X-WP-TotalPages'] );
			$seen[] = wp_list_pluck( $response->get_data(), 'id' );
		}
		$this->assertSame(
			array(
				array( $pending, $on_hold, $processing ),
				array( $failed, $completed, $refunded ),
				array( $cancelled, $packed ),
				array(),
			),
			$seen
		);
	}

	/**
	 * A refund has the name of what was given back and is completed, but
	 * it is not an order: the number over the list has to be the number of
	 * orders in it.
	 *
	 * @covers ::openstation_my_wordpress_woo_order_query_args
	 */
	public function test_a_refund_is_not_an_order_of_the_shop() {
		$this->shop();
		$mug   = array( 'items' => array( new WC_Order_Item_Product( array( 'name' => 'Mug' ) ) ) );
		$order = $this->order( $mug + array( 'status' => 'completed' ), '-1 hour' );
		$id    = $this->refund( $mug );

		$this->assertSame( array( '1', array( $order ) ), $this->orders() );
		$this->assertSame( array( '1', array( $order ) ), $this->orders( array( 'search' => 'mug' ) ) );

		$all_types = static function ( $args ) {
			return array( 'type' => wc_get_order_types( 'view-orders' ) ) + $args;
		};
		add_filter( 'openstation_my_wordpress_woo_order_args', $all_types );
		$this->assertSame( array( '1', array( $order ) ), $this->orders() );
		$only_refunds = static function ( $args ) {
			return array( 'type' => 'shop_order_refund' ) + $args;
		};
		add_filter( 'openstation_my_wordpress_woo_order_args', $only_refunds, 11 );
		$this->assertSame( array( '0', array() ), $this->orders() );

		$this->assertSame( 404, openstation_my_wordpress_woo_order( $this->request( array( 'id' => $id ) ) )->get_error_data()['status'] );
		$this->assertSame( 404, openstation_my_wordpress_woo_order_summary( $id )->get_error_data()['status'] );
	}

	/**
	 * The search finds the same orders wherever the shop keeps them, and
	 * goes through the bands and the pages as the whole list does.
	 *
	 * @covers ::openstation_my_wordpress_woo_order_query_args
	 */
	public function test_the_search_finds_customers_in_both_storages() {
		$this->shop();
		$ana       = array(
			'billing_first_name' => 'Ana',
			'billing_last_name'  => 'García',
		);
		$other     = $this->order( array( 'status' => 'pending' ) );
		$completed = $this->order( $ana + array( 'status' => 'completed' ) );
		// With the other one, more than WooCommerce answers when nobody
		// asks for a number.
		$pending = array();
		for ( $i = 1; $i <= 10; $i++ ) {
			$pending[] = $this->order( $ana + array( 'status' => 'pending' ), "-$i hours" );
		}
		$find = function ( $page ) {
			return $this->orders(
				array(
					'search'   => 'garc',
					'page'     => $page,
					'per_page' => 5,
				)
			);
		};

		foreach ( array( false, true ) as $own_tables ) {
			OpenStation_Test_Order_Storage::$own_tables = $own_tables;
			$this->assertSame( array( '11', array_slice( $pending, 0, 5 ) ), $find( 1 ) );
			$this->assertSame( array( '11', array( $completed ) ), $find( 3 ) );
			$this->assertSame( array( '0', array() ), $this->orders( array( 'search' => 'Nobody' ) ) );
		}

		// Who narrows the section down narrows the search with it.
		OpenStation_Test_Order_Storage::$own_tables = false;
		$narrow = array( 'post__in' => array( $completed, $other, $pending[0] ) );
		$only   = static function ( $args ) use ( &$narrow ) {
			return $narrow + $args;
		};
		add_filter( 'openstation_my_wordpress_woo_order_args', $only );
		$narrow['exclude'] = array( $pending[0] );
		$this->assertSame( array( '1', array( $completed ) ), $this->orders( array( 'search' => 'garc' ) ) );
		$narrow['exclude']      = array( $completed );
		$narrow['post__not_in'] = array( $pending[0] );
		$this->assertSame( array( '1', array( $completed ) ), $this->orders( array( 'search' => 'garc' ) ) );
	}

	/**
	 * A band whose statuses the shop took away is empty. It is not the band
	 * for everything else, which would count the orders of the others again.
	 * A status that two bands declare belongs to the first one.
	 *
	 * @covers ::openstation_my_wordpress_woo_order_band_slices
	 */
	public function test_whatever_the_bands_each_order_counts_once() {
		$this->shop();
		add_filter(
			'wc_order_statuses',
			static function ( $statuses ) {
				unset( $statuses['wc-failed'] );
				return $statuses + array( 'wc-packed' => 'Packed' );
			}
		);
		$packed    = $this->order( array( 'status' => 'packed' ) );
		$completed = $this->order( array( 'status' => 'completed' ) );
		$pending   = $this->order( array( 'status' => 'pending' ), '-1 hour' );

		$this->assertSame( array( '3', array( $pending, $completed, $packed ) ), $this->orders() );

		add_filter(
			'openstation_my_wordpress_woo_order_bands',
			static function ( $bands ) {
				$bands[0]['statuses'][] = 'completed';
				return $bands;
			}
		);
		$this->assertSame( array( '3', array( $completed, $pending, $packed ) ), $this->orders() );
	}

	/**
	 * Late in the evening in New York it is the next day in UTC. The dates
	 * say the time of the shop and how far from UTC that is, whether the
	 * shop has a city for a timezone or only an offset.
	 *
	 * @covers ::openstation_my_wordpress_woo_iso_date
	 * @covers ::openstation_my_wordpress_woo_customer_recent_orders
	 */
	public function test_dates_are_in_the_time_of_the_shop() {
		$this->shop();
		$id     = $this->order(
			array(
				'date_paid'     => new WC_DateTime( '2026-12-19 03:35:00' ),
				'date_modified' => new WC_DateTime( '2026-12-19 03:40:00' ),
			),
			'2026-12-19 03:30:00'
		);
		$coupon = $this->coupon( 'xmas', array( 'date_expires' => (string) strtotime( '2027-01-06 05:00:00' ) ) );

		foreach ( array( array( 'America/New_York', '' ), array( '', '-5' ) ) as list( $city, $offset ) ) {
			update_option( 'timezone_string', $city );
			update_option( 'gmt_offset', $offset );

			$row  = openstation_my_wordpress_woo_order( $this->request( array( 'id' => $id ) ) )->get_data();
			$pane = openstation_my_wordpress_woo_order_summary( $id );
			$this->assertSame( '2026-12-18T22:30:00-05:00', $row['date'] );
			$this->assertSame( '2026-12-18T22:40:00-05:00', $row['modified'] );
			$this->assertSame( '2026-12-18T22:30:00-05:00', $pane['placed'] );
			$this->assertSame( '2026-12-18T22:35:00-05:00', $pane['datePaid'] );
			$this->assertSame( '2026-12-18T22:30:00-05:00', openstation_my_wordpress_woo_customer_recent_orders( 1 )[0]['date'] );
			$this->assertSame( '2027-01-06T00:00:00-05:00', openstation_my_wordpress_woo_coupon_summary( $coupon )['expires'] );
		}
	}

	/**
	 * A tile has one line, and a merchant looks for the number and the
	 * total on it. The status goes apart from `status`, which would put
	 * a ribbon for drafts on every order.
	 *
	 * @covers ::openstation_my_wordpress_woo_order
	 * @covers ::openstation_my_wordpress_woo_order_row
	 */
	public function test_an_order_is_its_number_and_its_total() {
		$this->shop();
		add_filter(
			'woocommerce_order_number',
			static function () {
				return 'A-17';
			}
		);
		$id = $this->order(
			array(
				'status'        => 'on-hold',
				'total'         => 1234.5,
				'date_modified' => new WC_DateTime( '2026-12-30 11:00:00' ),
			),
			'2026-12-29 10:00:00'
		);

		$row = openstation_my_wordpress_woo_order( $this->request( array( 'id' => $id ) ) )->get_data();

		$this->assertSame( "#A-17 · 1.234,50\u{a0}€", $row['title']['rendered'] );
		$this->assertSame( 'on-hold', $row['wcStatus'] );
		$this->assertSame( 'publish', $row['status'] );
		$this->assertSame( '2026-12-29T10:00:00+00:00', $row['date'] );
		$this->assertSame( '2026-12-30T11:00:00+00:00', $row['modified'] );
		$this->assertSame( admin_url( 'admin.php?page=wc-orders&action=edit&id=' . $id ), $row['link'] );

		$missing = openstation_my_wordpress_woo_order( $this->request( array( 'id' => $id + 1 ) ) );
		$this->assertSame( 404, $missing->get_error_data()['status'] );
	}

	/**
	 * One order that breaks, on a plugin or on its own data, takes neither
	 * the section down nor the other orders with it. The log says which
	 * one it was.
	 *
	 * @covers ::openstation_my_wordpress_woo_orders
	 */
	public function test_an_order_that_breaks_does_not_hide_the_others() {
		$this->shop();
		$first  = $this->order( array( 'status' => 'completed' ) );
		$broken = $this->order( array( 'status' => 'completed' ), '-1 hour' );
		$last   = $this->order( array( 'status' => 'completed' ), '-2 hours' );
		add_filter(
			'woocommerce_order_number',
			static function ( $number, $order ) use ( $broken ) {
				if ( $broken === $order->get_id() ) {
					throw new Error( 'Acme is broken.' );
				}
				return $number;
			},
			10,
			2
		);

		$log    = wp_tempnam();
		$before = ini_set( 'error_log', $log );
		try {
			$response = openstation_my_wordpress_woo_orders( $this->request( array() ) );
		} finally {
			ini_set( 'error_log', $before );
			$logged = file_get_contents( $log );
			unlink( $log );
		}

		$this->assertSame( array( $first, $last ), wp_list_pluck( $response->get_data(), 'id' ) );
		$this->assertSame( '2', $response->get_headers()['X-Desktop-Mode-Woo-Rows'] );
		$this->assertSame( '1', $response->get_headers()['X-Desktop-Mode-Woo-Skipped'] );
		$this->assertStringContainsString( "Skipped order $broken in the site window: Acme is broken.", $logged );
	}

	/**
	 * What the pane beside a product says. Its names and prices are shown
	 * as text, so an entity in them would be read as it is written.
	 *
	 * @covers ::openstation_my_wordpress_woo_product_summary
	 * @covers ::openstation_my_wordpress_woo_price
	 */
	public function test_the_pane_of_a_product() {
		$this->shop();
		$mug = $this->product(
			'Mug',
			array(
				'_sku'               => 'MUG-1',
				'_price'             => '8.5',
				'_regular_price'     => '12',
				'_sale_price'        => '8.5',
				'_manage_stock'      => 'yes',
				'_stock'             => '3',
				'_stock_status'      => 'onbackorder',
				'total_sales'        => '41',
				'_wc_average_rating' => '4.5',
				'_wc_review_count'   => '6',
			),
			array( 'Tea & coffee' )
		);
		$about = static function ( $id ) {
			return openstation_my_wordpress_woo_product_summary( $id );
		};

		$this->assertSame(
			array(
				'type'        => 'product',
				'sku'         => 'MUG-1',
				'price'       => "8,50\u{a0}€",
				'regular'     => "12,00\u{a0}€",
				'onSale'      => true,
				'stockStatus' => 'onbackorder',
				'stockLabel'  => 'On backorder',
				'stockLevel'  => 3,
				'sold'        => 41,
				'rating'      => 4.5,
				'reviews'     => 6,
				'productType' => 'Simple product',
				'variations'  => 0,
				'categories'  => array( 'Tea & coffee' ),
				'permalink'   => get_permalink( $mug ),
				'editUrl'     => admin_url( 'post.php?post=' . $mug . '&action=edit' ),
			),
			$about( $mug )
		);

		// A shop that does not count its stock has no number to show, and
		// zero would read as an empty shelf. Without an offer there is no
		// price to cross out.
		$shirt = $this->product(
			'Shirt',
			array(
				'_price'         => '20',
				'_regular_price' => '20',
			)
		);
		wp_set_object_terms( $shirt, 'variable', 'product_type' );
		self::factory()->post->create_many(
			2,
			array(
				'post_type'   => 'product_variation',
				'post_parent' => $shirt,
			)
		);
		$this->assertNull( $about( $shirt )['stockLevel'] );
		$this->assertSame( '', $about( $shirt )['regular'] );
		$this->assertSame( 2, $about( $shirt )['variations'] );

		$this->assertSame( 404, $about( self::factory()->post->create() )->get_error_data()['status'] );
	}

	/**
	 * What the pane beside an order says.
	 *
	 * @covers ::openstation_my_wordpress_woo_order_summary
	 */
	public function test_the_pane_of_an_order() {
		$this->shop();
		if ( is_multisite() ) {
			grant_super_admin( self::$admin_id );
		}
		$customer = self::factory()->user->create();
		$mug      = $this->product( 'Mug' );
		$id       = $this->order(
			array(
				'status'               => 'processing',
				'currency'             => 'USD',
				'total'                => 31,
				'subtotal'             => 30,
				'shipping_total'       => 4.5,
				'discount_total'       => 3.5,
				'date_paid'            => new WC_DateTime( '2026-12-29 10:05:00' ),
				'customer_id'          => $customer,
				'billing_first_name'   => 'Ana',
				'billing_last_name'    => 'García',
				'billing_email'        => 'ana@example.org',
				'payment_method_title' => 'Cash',
				'items'                => array(
					new WC_Order_Item_Product(
						array(
							'product_id' => $mug,
							'name'       => 'Mug &#8211; blue',
							'quantity'   => 2,
							'total'      => 20,
						)
					),
					new WC_Order_Item_Product(
						array(
							'product_id' => $mug + 1000,
							'name'       => 'No longer sold',
							'total'      => 10,
						)
					),
					new WC_Order_Item_Coupon( array( 'code' => 'summer' ) ),
				),
			),
			'2026-12-29 10:00:00'
		);
		// WordPress answers with this post when it is asked for the post 0.
		$GLOBALS['post'] = get_post( $mug );

		$this->assertSame(
			array(
				'type'        => 'order',
				'number'      => (string) $id,
				'status'      => 'processing',
				'statusLabel' => 'Processing',
				'total'       => "31,00\u{a0}$",
				'subtotal'    => "30,00\u{a0}$",
				'shipping'    => "4,50\u{a0}$",
				'discount'    => "3,50\u{a0}$",
				'coupons'     => array( 'summer' ),
				'paymentVia'  => 'Cash',
				'datePaid'    => '2026-12-29T10:05:00+00:00',
				'placed'      => '2026-12-29T10:00:00+00:00',
				'customer'    => 'Ana García',
				'customerUrl' => get_edit_user_link( $customer ),
				'email'       => 'ana@example.org',
				'itemCount'   => 3,
				'items'       => array(
					array(
						'name'     => 'Mug – blue',
						'quantity' => 2,
						'total'    => "20,00\u{a0}$",
						'id'       => $mug,
						'editUrl'  => admin_url( 'post.php?post=' . $mug . '&action=edit' ),
					),
					// The product is gone, so there is nothing to open.
					array(
						'name'     => 'No longer sold',
						'quantity' => 1,
						'total'    => "10,00\u{a0}$",
						'id'       => 0,
						'editUrl'  => '',
					),
				),
				'editUrl'     => admin_url( 'admin.php?page=wc-orders&action=edit&id=' . $id ),
			),
			openstation_my_wordpress_woo_order_summary( $id )
		);

		// Somebody without an account, who has not paid yet.
		$guest = openstation_my_wordpress_woo_order_summary( $this->order() );
		$this->assertSame( 'Guest', $guest['customer'] );
		$this->assertSame( array( '', '', '', '' ), array( $guest['customerUrl'], $guest['datePaid'], $guest['shipping'], $guest['discount'] ) );

		$this->assertSame( 404, openstation_my_wordpress_woo_order_summary( 1 )->get_error_data()['status'] );
	}

	/**
	 * What the pane beside a coupon says, with the one number that
	 * WooCommerce does not show: how much it has given away.
	 *
	 * @covers ::openstation_my_wordpress_woo_coupon_summary
	 * @covers ::openstation_my_wordpress_woo_coupon_discount_given
	 */
	public function test_the_pane_of_a_coupon() {
		$this->shop();
		$mug     = $this->product( 'Mug &#8211; blue', array(), array( 'Tea & coffee' ) );
		$shirt   = $this->product( 'Shirt' );
		$tea     = get_the_terms( $mug, 'product_cat' )[0]->term_id;
		$expires = time() + ( 90 * DAY_IN_SECONDS );
		$id      = $this->coupon(
			'summer',
			array(
				'discount_type'          => 'percent',
				'coupon_amount'          => '12.5',
				'usage_count'            => '2',
				'usage_limit'            => '10',
				'usage_limit_per_user'   => '1',
				'limit_usage_to_x_items' => '4',
				'date_expires'           => (string) $expires,
				'minimum_amount'         => '20',
				'maximum_amount'         => '200',
				'free_shipping'          => 'yes',
				'individual_use'         => 'yes',
				'exclude_sale_items'     => 'no',
				'product_ids'            => "$mug,999999",
				'exclude_product_ids'    => (string) $shirt,
				'product_categories'     => array( $tea, 999999 ),
				'customer_email'         => array( 'ana@example.org' ),
			)
		);

		$used = static function ( $code, $discount ) {
			return array(
				new WC_Order_Item_Coupon(
					array(
						'code'     => $code,
						'discount' => $discount,
					)
				),
			);
		};
		$this->order(
			array(
				'status' => 'completed',
				'items'  => $used( 'Summer', 2.5 ),
			)
		);
		$this->order(
			array(
				'status' => 'processing',
				'items'  => array_merge( $used( 'summer', 5 ), $used( 'winter', 40 ) ),
			)
		);
		$this->order(
			array(
				'status' => 'cancelled',
				'items'  => $used( 'summer', 100 ),
			)
		);

		$this->assertSame(
			array(
				'type'          => 'coupon',
				'code'          => 'summer',
				'active'        => true,
				'inactiveWhy'   => '',
				'discount'      => '12,5% off',
				'description'   => '',
				'used'          => 2,
				'usageLimit'    => 10,
				'perUserLimit'  => 1,
				'limitToItems'  => 4,
				'granted'       => "7,50\u{a0}€",
				'created'       => get_post_time( 'c', true, $id ),
				'expires'       => gmdate( 'c', $expires ),
				'minSpend'      => "20,00\u{a0}€",
				'maxSpend'      => "200,00\u{a0}€",
				'freeShipping'  => true,
				'individualUse' => true,
				'excludeSale'   => false,
				// What is no longer in the shop is left out.
				'products'      => array(
					array(
						'label'   => 'Mug – blue',
						'editUrl' => admin_url( 'post.php?post=' . $mug . '&action=edit' ),
					),
				),
				'excluded'      => array(
					array(
						'label'   => 'Shirt',
						'editUrl' => admin_url( 'post.php?post=' . $shirt . '&action=edit' ),
					),
				),
				'categories'    => array(
					array(
						'label'   => 'Tea & coffee',
						'editUrl' => get_edit_term_link( $tea, 'product_cat' ),
					),
				),
				'emails'        => array( 'ana@example.org' ),
				'editUrl'       => admin_url( 'post.php?post=' . $id . '&action=edit' ),
			),
			openstation_my_wordpress_woo_coupon_summary( $id )
		);

		$fixed = openstation_my_wordpress_woo_coupon_summary( $this->coupon( 'five', array( 'coupon_amount' => '5' ) ) );
		$this->assertSame( "5,00\u{a0}€ off", $fixed['discount'] );
		$this->assertSame( array( '', '', '', '' ), array( $fixed['granted'], $fixed['expires'], $fixed['minSpend'], $fixed['maxSpend'] ) );

		$this->assertSame( 404, openstation_my_wordpress_woo_coupon_summary( $mug )->get_error_data()['status'] );
	}

	/**
	 * The band of a coupon and its pane agree on whether it still works.
	 *
	 * @covers ::openstation_my_wordpress_woo_coupon_band_id
	 * @covers ::openstation_my_wordpress_woo_coupon_summary
	 */
	public function test_a_coupon_that_no_longer_works_says_why() {
		$this->shop();
		$coupons = array(
			// No end and no limit, or far from both.
			array( 'coupon:active', '', array() ),
			array(
				'coupon:active',
				'',
				array(
					'date_expires' => time() + ( 31 * DAY_IN_SECONDS ),
					'usage_limit'  => 3,
					'usage_count'  => 2,
				),
			),
			array( 'coupon:expiring', '', array( 'date_expires' => time() + ( 29 * DAY_IN_SECONDS ) ) ),
			array(
				'coupon:used-up',
				'Usage limit reached',
				array(
					'usage_limit' => 3,
					'usage_count' => 3,
				),
			),
			array(
				'coupon:expired',
				'Expired',
				array(
					'date_expires' => time() - MINUTE_IN_SECONDS,
					'usage_limit'  => 3,
					'usage_count'  => 3,
				),
			),
		);

		foreach ( $coupons as list( $band, $why, $meta ) ) {
			$id    = $this->coupon( 'code', $meta );
			$about = openstation_my_wordpress_woo_coupon_summary( $id );
			$this->assertSame( $band, openstation_my_wordpress_woo_coupon_band_id( new WC_Coupon( $id ) ) );
			$this->assertSame( $why, $about['inactiveWhy'], $band );
			$this->assertSame( '' === $why, $about['active'], $band );
		}
	}

	/**
	 * The numbers of the Woo folder: what was sold this month, and what
	 * waits for the merchant. The second one follows the band of the
	 * Orders section with the same name, or the two would disagree.
	 *
	 * @covers ::openstation_my_wordpress_woo_store
	 */
	public function test_the_numbers_of_the_store() {
		$this->shop();
		$this->order(
			array(
				'status' => 'processing',
				'total'  => 100,
			)
		);
		$this->order(
			array(
				'status' => 'completed',
				'total'  => 1000.25,
			),
			'first day of this month midnight'
		);
		$this->order(
			array(
				'status' => 'completed',
				'total'  => 5000,
			),
			'first day of this month midnight -1 second'
		);
		foreach ( array( 'pending', 'on-hold', 'failed' ) as $status ) {
			$this->order(
				array(
					'status' => $status,
					'total'  => 5000,
				)
			);
		}
		$this->product( 'Mug' );
		$this->product( 'Shirt', array( '_stock_status' => 'outofstock' ) );

		$numbers = openstation_my_wordpress_woo_store()->get_data();
		$this->assertSame( "1.100,25\u{a0}€", $numbers['revenue'] );
		$this->assertSame( 3, $numbers['processing'] );
		$this->assertSame( 1, $numbers['outOfStock'] );

		add_filter(
			'openstation_my_wordpress_woo_order_bands',
			static function ( $bands ) {
				$bands[0]['statuses'] = array( 'on-hold' );
				return $bands;
			}
		);
		$this->assertSame( 1, openstation_my_wordpress_woo_store()->get_data()['processing'] );
	}

	/**
	 * Each kind of pane asks for the right to what it shows. An order is
	 * not a post, so its id says nothing about who may read it.
	 *
	 * @covers ::openstation_my_wordpress_woo_summary_permission
	 * @covers ::openstation_my_wordpress_woo_orders_permission
	 */
	public function test_a_pane_is_for_who_may_edit_what_it_shows() {
		$this->shop();
		$contributor = self::factory()->user->create( array( 'role' => 'contributor' ) );
		$own_draft   = self::factory()->post->create(
			array(
				'post_author' => $contributor,
				'post_status' => 'draft',
			)
		);
		$mug         = $this->product( 'Mug' );
		$answer      = function ( $user, $type, $id ) {
			wp_set_current_user( $user );
			$allowed = openstation_my_wordpress_woo_summary_permission(
				$this->request(
					array(
						'type' => $type,
						'id'   => $id,
					)
				)
			);
			return is_wp_error( $allowed ) ? $allowed->get_error_data()['status'] : $allowed;
		};

		$this->assertTrue( $answer( self::$admin_id, 'order', 1 ) );
		$this->assertTrue( $answer( self::$admin_id, 'product', $mug ) );
		$this->assertSame( 403, $answer( $contributor, 'order', $own_draft ) );
		$this->assertSame( 403, $answer( $contributor, 'product', $mug ) );
		$this->assertSame( 401, $answer( 0, 'order', $own_draft ) );
		$this->assertSame( 401, $answer( 0, 'product', $mug ) );

		// A plugin decides about its own kind, whatever the id would allow.
		add_filter(
			'openstation_my_wordpress_woo_summary_capability',
			static function ( $allowed, $type ) {
				$refusal = new WP_Error( 'acme_closed', 'Closed.', array( 'status' => 403 ) );
				return array(
					'booking' => true,
					'invoice' => $refusal,
				)[ $type ] ?? $allowed;
			},
			10,
			2
		);
		$this->assertTrue( $answer( $contributor, 'booking', $mug ) );
		$this->assertSame( 403, $answer( self::$admin_id, 'invoice', $mug ) );
	}

	/**
	 * One route tells about everything in the shop. A plugin adds a kind
	 * of its own, and a line to those that are there.
	 *
	 * @covers ::openstation_my_wordpress_woo_summary
	 */
	public function test_a_plugin_adds_to_the_panes() {
		$this->shop();
		add_filter(
			'openstation_my_wordpress_woo_summary_type',
			static function ( $data, $type, $id ) {
				if ( 'booking' !== $type ) {
					return $data;
				}
				return 7 === $id ? array( 'type' => 'booking' ) : new WP_Error( 'acme_no_booking', 'No such booking.' );
			},
			10,
			3
		);
		add_filter(
			'openstation_my_wordpress_woo_summary',
			static function ( $data, $type, $id ) {
				return $data + array( 'note' => "$type $id" );
			},
			10,
			3
		);
		$about = function ( $type, $id ) {
			$answer = openstation_my_wordpress_woo_summary(
				$this->request(
					array(
						'type' => $type,
						'id'   => $id,
					)
				)
			);
			return is_wp_error( $answer ) ? $answer->get_error_code() : $answer->get_data();
		};

		$shop = array(
			'product' => $this->product( 'Mug' ),
			'order'   => $this->order(),
			'coupon'  => $this->coupon( 'summer' ),
			'booking' => 7,
		);
		foreach ( $shop as $type => $id ) {
			$data = $about( $type, $id );
			$this->assertSame( $type, $data['type'] );
			$this->assertSame( "$type $id", $data['note'] );
		}
		$this->assertSame( 'acme_no_booking', $about( 'booking', 8 ) );
		$this->assertSame( 'openstation_woo_bad_type', $about( 'invoice', 7 ) );
	}

	/**
	 * The order of the shelves is kept for five minutes. A shelf that is
	 * emptied or filled in the meantime must not wait for that.
	 *
	 * @covers ::openstation_my_wordpress_woo_flush_band_counts
	 * @covers ::openstation_my_wordpress_woo_flush_restored
	 */
	public function test_a_change_in_the_shop_is_seen_at_once() {
		$kept    = array( 'desktop_mode_woo_product_plan', 'desktop_mode_woo_product_total', 'desktop_mode_woo_coupon_plan' );
		$changes = array(
			'woocommerce_new_product',
			'woocommerce_update_product',
			'woocommerce_product_set_stock_status',
			'woocommerce_new_coupon',
			'woocommerce_update_coupon',
			'created_product_cat',
			'edited_product_cat',
			'delete_product_cat',
		);
		foreach ( $changes as $change ) {
			foreach ( $kept as $name ) {
				set_transient( $name, 1 );
			}
			do_action( $change, 1, 1, 1 );
			$this->assertSame( array( false, false, false ), array_map( 'get_transient', $kept ), $change );
		}

		$restored = array(
			'product'     => false,
			'shop_coupon' => false,
			'post'        => 1,
		);
		foreach ( $restored as $post_type => $left ) {
			set_transient( 'desktop_mode_woo_product_plan', 1 );
			do_action( 'untrashed_post', self::factory()->post->create( array( 'post_type' => $post_type ) ), 'publish' );
			$this->assertEquals( $left, get_transient( 'desktop_mode_woo_product_plan' ), $post_type );
		}
	}

	/**
	 * A site with WooCommerce, seen by its administrator. Only for a test
	 * with a process of its own, which starts without the fixture of the
	 * class.
	 */
	private function site_with_a_shop() {
		// PHPUnit serialises a failure to bring it out of the process. The
		// arguments in its trace hold closures, which cannot be.
		ini_set( 'zend.exception_ignore_args', '1' );
		$this->shop();
		openstation_test_open_shop();
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
	}

	/**
	 * Every row of a section, page after page, as the window asks for
	 * them: its id and its band.
	 *
	 * @param string $post_type Post type of the section.
	 * @param array  $params    More parameters. Null takes one away.
	 * @return array<int,string>
	 */
	private function rows( $post_type, array $params = array() ) {
		$section = array_column( openstation_my_wordpress_entities(), null, 'post_type' )[ $post_type ];
		$params += $section['listQuery'] + array(
			'_fields'  => implode( ',', array_merge( array( 'id' ), $section['listFields'] ) ),
			'per_page' => 2,
		);
		$rows    = array();
		$page    = 0;
		do {
			$request = new WP_REST_Request( 'GET', '/' . $section['restPath'] );
			$request->set_query_params( array( 'page' => ++$page ) + array_filter( $params ) );
			$response = rest_do_request( $request );
			$this->assertSame( 200, $response->get_status() );
			foreach ( $response->get_data() as $row ) {
				$this->assertArrayNotHasKey( $row['id'], $rows, 'A row comes once.' );
				$rows[ $row['id'] ] = $row['openstation_woo']['band'];
			}
		} while ( $page < $response->get_headers()['X-WP-TotalPages'] );
		return $rows;
	}

	/**
	 * Products arrive shelf by shelf: what is sold out, whatever its
	 * category, then each category, then the rest. A band whose rows came
	 * late would open above what the merchant is reading.
	 *
	 * @covers ::openstation_my_wordpress_woo_product_bands
	 * @covers ::openstation_my_wordpress_woo_order_products
	 * @covers ::openstation_my_wordpress_woo_register_rest_field
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_products_arrive_shelf_by_shelf() {
		$this->site_with_a_shop();
		$card  = $this->product( 'Gift card' );
		$shirt = $this->product( 'Shirt', array(), array( 'Shirts' ) );
		$both  = $this->product( 'Mug with a shirt', array(), array( 'Shirts', 'Mugs & cups' ) );
		$mug   = $this->product( 'Mug', array(), array( 'Mugs & cups' ) );
		$late  = $this->product( 'Late shirt', array( '_stock_status' => 'onbackorder' ), array( 'Shirts' ) );
		$sold  = $this->product( 'Sold out mug', array( '_stock_status' => 'outofstock' ), array( 'Mugs & cups' ) );

		$rows = $this->rows( 'product' );
		$this->assertSame(
			array(
				$sold  => 'stock:outofstock',
				$late  => 'stock:onbackorder',
				$both  => 'cat:mugs-cups',
				$mug   => 'cat:mugs-cups',
				$shirt => 'cat:shirts',
				$card  => 'cat:__none',
			),
			$rows
		);
		// The window makes room for the bands before the rows are there.
		$bands = openstation_my_wordpress_woo_product_bands();
		$this->assertSame( array_count_values( $rows ), array_column( $bands, 'count', 'id' ) );
		$this->assertSame( 'Mugs & cups', array_column( $bands, 'label', 'id' )['cat:mugs-cups'] );

		// A search is in the order of the search, and the shop's own pages
		// and blocks, which ask the same route, are in theirs.
		$by_name = array(
			'orderby' => 'title',
			'order'   => 'desc',
		);
		$this->assertSame( array( $shirt, $both, $late ), array_keys( $this->rows( 'product', array( 'search' => 'shirt' ) + $by_name ) ) );
		$this->assertSame(
			array( $sold, $shirt, $both, $mug, $late, $card ),
			array_keys( $this->rows( 'product', array( OPENSTATION_WOO_BANDED_PARAM => null ) + $by_name ) )
		);
	}

	/**
	 * Coupons arrive with the ones to hand out first and the dead ones
	 * last.
	 *
	 * @covers ::openstation_my_wordpress_woo_coupon_bands_with_counts
	 * @covers ::openstation_my_wordpress_woo_order_coupons
	 * @covers ::openstation_my_wordpress_woo_register_coupon_field
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_coupons_arrive_in_the_order_of_their_bands() {
		$this->site_with_a_shop();
		$expired    = $this->coupon( 'easter', array( 'date_expires' => time() - MINUTE_IN_SECONDS ) );
		$friends    = $this->coupon( 'friends' );
		$newsletter = $this->coupon( 'newsletter' );
		$used_up    = $this->coupon(
			'opening',
			array(
				'usage_limit' => 1,
				'usage_count' => 1,
			)
		);
		$soon       = $this->coupon( 'summer', array( 'date_expires' => time() + DAY_IN_SECONDS ) );

		$rows = $this->rows( 'shop_coupon' );
		$this->assertSame(
			array(
				$friends    => 'coupon:active',
				$newsletter => 'coupon:active',
				$soon       => 'coupon:expiring',
				$used_up    => 'coupon:used-up',
				$expired    => 'coupon:expired',
			),
			$rows
		);
		$this->assertSame(
			array_count_values( $rows ),
			array_column( openstation_my_wordpress_woo_coupon_bands_with_counts(), 'count', 'id' )
		);

		// A search, and whoever else asks the route, choose their own order.
		$by_name = array(
			'orderby' => 'title',
			'order'   => 'asc',
		);
		$this->assertSame( array( $expired, $newsletter, $soon ), array_keys( $this->rows( 'shop_coupon', array( 'search' => 'er' ) + $by_name ) ) );
		$this->assertSame(
			array( $expired, $friends, $newsletter, $used_up, $soon ),
			array_keys( $this->rows( 'shop_coupon', array( OPENSTATION_WOO_BANDED_PARAM => null ) + $by_name ) )
		);
	}

	/**
	 * A catalogue that is too large to sort by shelf still starts with
	 * the empty ones, and promises no shelves that it cannot fill in
	 * order.
	 *
	 * @covers ::openstation_my_wordpress_woo_order_products
	 * @covers ::openstation_my_wordpress_woo_product_band_defs
	 * @covers ::openstation_my_wordpress_woo_product_plan
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_a_large_catalogue_starts_with_the_empty_shelves() {
		$this->site_with_a_shop();
		$mug  = $this->product( 'Mug', array(), array( 'Mugs' ) );
		$late = $this->product( 'Late shirt', array( '_stock_status' => 'onbackorder' ), array( 'Shirts' ) );
		$sold = $this->product( 'Sold out mug', array( '_stock_status' => 'outofstock' ), array( 'Mugs' ) );
		set_transient( 'desktop_mode_woo_product_total', OPENSTATION_WOO_MAX_ORDERED_PRODUCTS + 1 );

		$this->assertSame(
			array(
				$sold => 'stock:outofstock',
				$late => 'stock:onbackorder',
				$mug  => 'cat:__none',
			),
			$this->rows( 'product' )
		);
		$this->assertSame(
			array(
				'stock:outofstock'  => 'Out of stock',
				'stock:onbackorder' => 'On backorder',
				'cat:__none'        => 'In stock',
			),
			array_column( openstation_my_wordpress_woo_product_bands(), 'label', 'id' )
		);
	}

	/**
	 * The Orders section, the routes of the shop and the number of items
	 * in stock are for who runs the shop, not for everybody who writes on
	 * the site.
	 *
	 * @covers ::openstation_my_wordpress_woo_entities
	 * @covers ::openstation_my_wordpress_woo_register_routes
	 * @covers ::openstation_my_wordpress_woo_register_rest_field
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_the_shop_is_for_who_runs_it() {
		$this->site_with_a_shop();
		$mug    = $this->product(
			'Mug',
			array(
				'_manage_stock' => 'yes',
				'_stock'        => '3',
			),
			array( 'Mugs' )
		);
		$order  = $this->order();
		$users  = array(
			200 => get_current_user_id(),
			403 => self::factory()->user->create( array( 'role' => 'contributor' ) ),
			401 => 0,
		);
		$routes = array( 'orders', "orders/$order", "summary/order/$order", "summary/product/$mug", 'store' );
		$get    = static function ( $path ) {
			return rest_do_request( new WP_REST_Request( 'GET', $path ) );
		};

		foreach ( $users as $status => $user ) {
			wp_set_current_user( $user );
			foreach ( $routes as $route ) {
				$this->assertSame( $status, $get( '/desktop-mode/v1/woocommerce/' . $route )->get_status(), "$route for user $user" );
			}
			// One folder: orders are not among the posts, so the one that
			// every post type gets would be empty.
			$this->assertSame(
				200 === $status ? array( 'desktop-mode/v1/woocommerce/orders' ) : array(),
				array_values( wp_list_pluck( wp_list_filter( openstation_my_wordpress_entities(), array( 'post_type' => 'shop_order' ) ), 'restPath' ) )
			);
			$this->assertSame(
				200 === $status ? array(
					'band'        => 'cat:mugs',
					'stockStatus' => 'instock',
					'stockLevel'  => 3,
					'onSale'      => false,
					'categories'  => array( 'mugs' ),
				) : null,
				$get( '/wp/v2/product/' . $mug )->get_data()['openstation_woo']
			);
		}
	}

	/**
	 * The folder of the window: its number is that of the orders inside,
	 * it can be searched, and what it says of an order has the day that
	 * WooCommerce shows. A refund is not in it, not even for who asks.
	 *
	 * @covers \OpenStation\Apps\MyWordPress\woo_count
	 * @covers \OpenStation\Apps\MyWordPress\woo_orders_page
	 * @covers \OpenStation\Apps\MyWordPress\woo_order_item
	 * @covers \OpenStation\Apps\MyWordPress\woo_detail
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_the_folder_shows_the_orders_it_counts() {
		$this->site_with_a_shop();
		update_option( 'timezone_string', 'America/New_York' );
		update_option( 'date_format', 'Y-m-d' );
		$placed = new WC_DateTime( '2026-12-18 22:30:00', new DateTimeZone( 'America/New_York' ) );
		$jane   = $this->order(
			array(
				'status'             => 'completed',
				'billing_first_name' => 'Jane',
				'billing_last_name'  => 'Doe',
				'date_created'       => $placed,
			)
		);
		$john   = $this->order();
		$refund = $this->refund();

		$window  = static function ( array $state ) {
			$answer = openstation_apps_runtime()->dispatch(
				'my-wordpress',
				array(
					'action' => 'refresh',
					'state'  => $state,
					'args'   => array(),
				),
				openstation_apps_os()
			);
			return $answer['data'];
		};
		$section = \OpenStation\Apps\MyWordPress\woo_sections( openstation_apps_os() )[0];

		$this->assertSame( 2, \OpenStation\Apps\MyWordPress\woo_count( $section ) );

		$list = $window( array( 'section' => 'wc-orders' ) )['list'];
		$this->assertSame( 2, $list['total'] );
		$this->assertSame( array( $john, $jane ), wp_list_pluck( $list['items'], 'id' ) );

		$list = $window(
			array(
				'section' => 'wc-orders',
				'query'   => 'jane',
			)
		)['list'];
		$this->assertSame( 1, $list['total'] );
		$this->assertSame( 'Jane Doe — 2026-12-18', $list['items'][0]['subtitle'] );

		$this->assertSame( array( array( 'Placed', '2026-12-18' ) ), \OpenStation\Apps\MyWordPress\woo_detail( $section, $jane )['facts'] );
		$this->assertNull( \OpenStation\Apps\MyWordPress\woo_detail( $section, $refund ) );
	}

	/**
	 * What the browser needs for a shop travels with WP Explorer, for who
	 * has the shell on and can open that window. The bands of the
	 * customers say what people spend, so they are for fewer.
	 *
	 * @covers ::openstation_my_wordpress_woo_enqueue
	 * @covers ::openstation_my_wordpress_woo_app_window_args
	 * @covers ::openstation_my_wordpress_woo_ordering_state
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_the_explorer_brings_the_shop() {
		$this->site_with_a_shop();
		$this->product( 'Mug', array(), array( 'Mugs' ) );
		$this->coupon( 'summer' );
		$window = array(
			'scripts' => array( 'acme' ),
			'styles'  => array( 'acme' ),
		);
		// The sheet of the shop overrides the explorer's by coming after it.
		$this->assertSame(
			array(
				'scripts' => array( 'acme', 'os-my-wordpress-woocommerce' ),
				'styles'  => array( 'acme', 'desktop-mode-my-wordpress', 'os-my-wordpress-woocommerce' ),
			),
			apply_filters( 'openstation_app_window_args', $window, 'my-wordpress' )
		);
		$this->assertSame( $window, apply_filters( 'openstation_app_window_args', $window, 'comments' ) );

		$config = static function ( $user, $shell = '1' ) {
			wp_set_current_user( $user );
			update_user_meta( $user, 'desktop_mode_mode', $shell );
			wp_scripts()->add_data( 'os-my-wordpress-woocommerce', 'before', array() );
			openstation_my_wordpress_woo_enqueue();
			$script = implode( '', wp_scripts()->get_data( 'os-my-wordpress-woocommerce', 'before' ) );
			return json_decode( substr( $script, strlen( 'window.openStationWooConfig=' ), -1 ), true );
		};

		$shop = $config( get_current_user_id() );
		$this->assertTrue( $shop['canOrders'] );
		$this->assertTrue( $shop['canCustomers'] );
		$this->assertSame( wc_get_order_statuses(), $shop['orderStatuses'] );
		$this->assertSame( 'needs-action', $shop['orderBands'][0]['id'] );
		$this->assertSame( array( 'cat:mugs' => 1 ), array_filter( array_column( $shop['productBands'], 'count', 'id' ) ) );
		$this->assertSame( array( 'coupon:active' => 1 ), array_filter( array_column( $shop['couponBands'], 'count', 'id' ) ) );
		$this->assertNotEmpty( $shop['customerBands'] );
		$this->assertSame( 'ordered', $shop['ordering']['mode'] );
		$this->assertNull( $config( get_current_user_id(), '0' ), 'The shell is off.' );

		$shop = $config( self::factory()->user->create( array( 'role' => 'contributor' ) ) );
		$this->assertFalse( $shop['canOrders'] );
		$this->assertFalse( $shop['canCustomers'] );
		$this->assertSame( array(), $shop['customerBands'] );

		$this->assertNull( $config( self::factory()->user->create( array( 'role' => 'subscriber' ) ) ) );
	}
}
