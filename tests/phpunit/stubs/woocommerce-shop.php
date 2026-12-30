<?php
/**
 * A small shop for the tests: the part of WooCommerce that its
 * integration with WP Explorer reads.
 *
 * Products and coupons are posts with the meta WooCommerce writes, so
 * WordPress itself filters and sorts them. Orders are kept in memory,
 * because the integration must never look for them among the posts.
 *
 * Require it from a test, behind `function_exists( 'wc_get_orders' )`.
 * It does not define the class `WooCommerce`: that class is how the
 * plugin knows that a site has a shop, and the tests of a site without
 * one run in the same process. `openstation_test_open_shop()` defines
 * it, for a test with a process of its own.
 *
 * @package OpenStation
 */

/** A date, as WooCommerce hands it out. */
class WC_DateTime extends DateTime {
	public function date( $format ) {
		return gmdate( $format, $this->getTimestamp() + $this->getOffset() );
	}

	public function date_i18n( $format ) {
		return date_i18n( $format, $this->getTimestamp() + $this->getOffset() );
	}
}

/** Where the shop keeps its orders: as posts, or in tables of their own. */
class OpenStation_Test_Order_Storage {
	public static $own_tables = false;

	public static function custom_orders_table_usage_is_enabled() {
		return self::$own_tables;
	}

	public static function matches( $order, $term ) {
		$names = $order instanceof WC_Order ? $order->get_formatted_billing_full_name() : '';
		foreach ( $order->get_items() as $item ) {
			$names .= "\n" . $item->get_name();
		}
		return false !== stripos( $names, $term );
	}
}
class_alias( 'OpenStation_Test_Order_Storage', 'Automattic\WooCommerce\Utilities\OrderUtil' );

/**
 * An id and a getter for each thing the object knows. A getter for
 * anything else is a fatal error, as it is in WooCommerce.
 */
abstract class WC_Data {
	protected $data = array( 'id' => 0 );

	public function __construct( $data = array() ) {
		$this->data = array_merge( $this->data, $data );
	}

	public function __call( $method, $arguments ) {
		$name = preg_replace( '/^get_/', '', $method );
		if ( $name === $method || ! array_key_exists( $name, $this->data ) ) {
			throw new Error( 'Call to undefined method ' . static::class . "::$method()" );
		}
		return $this->data[ $name ];
	}
}

/** What an order and a refund have in common. */
abstract class WC_Abstract_Order extends WC_Data {
	/** @var WC_Abstract_Order[] The orders of the shop, by id. */
	public static $all = array();

	protected $data = array(
		'id'             => 0,
		'status'         => 'pending',
		'currency'       => 'EUR',
		'total'          => 0,
		'subtotal'       => 0,
		'shipping_total' => 0,
		'discount_total' => 0,
		'date_created'   => null,
		'date_modified'  => null,
		'date_paid'      => null,
		'items'          => array(),
	);

	/** @return int The id the shop gives it, far from those of the posts. */
	public function save() {
		$this->data['id']               = 900001 + count( self::$all );
		self::$all[ $this->data['id'] ] = $this;
		return $this->data['id'];
	}

	public function get_type() {
		return 'shop_order';
	}

	public function get_items( $type = 'line_item' ) {
		$class = 'coupon' === $type ? 'WC_Order_Item_Coupon' : 'WC_Order_Item_Product';
		return array_filter(
			$this->data['items'],
			static function ( $item ) use ( $class ) {
				return $item instanceof $class;
			}
		);
	}

	public function get_item_count() {
		$count = 0;
		foreach ( $this->get_items() as $item ) {
			$count += $item->get_quantity();
		}
		return $count;
	}
}

/** Real methods, where the integration asks whether an order has them. */
class WC_Order extends WC_Abstract_Order {
	public function __construct( $data = array() ) {
		$this->data += array(
			'customer_id'          => 0,
			'billing_first_name'   => '',
			'billing_last_name'    => '',
			'billing_email'        => '',
			'payment_method_title' => '',
		);
		parent::__construct( $data );
	}

	public function get_order_number() {
		return (string) apply_filters( 'woocommerce_order_number', $this->get_id(), $this );
	}

	public function get_customer_id() {
		return $this->data['customer_id'];
	}

	public function get_formatted_billing_full_name() {
		return $this->data['billing_first_name'] . ' ' . $this->data['billing_last_name'];
	}

	public function get_edit_order_url() {
		return admin_url( 'admin.php?page=wc-orders&action=edit&id=' . $this->get_id() );
	}
}

/** Has no number, no customer, no payment method and no screen. */
class WC_Order_Refund extends WC_Abstract_Order {
	public function get_type() {
		return 'shop_order_refund';
	}
}

class WC_Order_Item_Product extends WC_Data {
	protected $data = array(
		'id'         => 0,
		'product_id' => 0,
		'name'       => '',
		'quantity'   => 1,
		'total'      => 0,
	);

	/** @return int 0 once the product is gone. */
	public function get_product_id() {
		$id = $this->data['product_id'];
		return $id && 'product' === get_post_type( $id ) ? $id : 0;
	}
}

class WC_Order_Item_Coupon extends WC_Data {
	protected $data = array(
		'id'       => 0,
		'code'     => '',
		'discount' => 0,
	);
}

class WC_Product extends WC_Data {
	public function __construct( $id ) {
		$type = wp_get_object_terms( $id, 'product_type', array( 'fields' => 'slugs' ) );
		parent::__construct(
			array(
				'id'             => $id,
				'name'           => get_post( $id )->post_title,
				'type'           => $type[0] ?? 'simple',
				'sku'            => get_post_meta( $id, '_sku', true ),
				'price'          => get_post_meta( $id, '_price', true ),
				'regular_price'  => get_post_meta( $id, '_regular_price', true ),
				'sale_price'     => get_post_meta( $id, '_sale_price', true ),
				'stock_status'   => get_post_meta( $id, '_stock_status', true ),
				'stock_quantity' => get_post_meta( $id, '_stock', true ),
				'total_sales'    => get_post_meta( $id, 'total_sales', true ),
				'average_rating' => get_post_meta( $id, '_wc_average_rating', true ),
				'review_count'   => get_post_meta( $id, '_wc_review_count', true ),
				'permalink'      => get_permalink( $id ),
				'children'       => get_posts(
					array(
						'post_type'   => 'product_variation',
						'post_parent' => $id,
						'fields'      => 'ids',
					)
				),
			)
		);
	}

	public function is_type( $type ) {
		return $type === $this->get_type();
	}

	public function is_on_sale() {
		return '' !== $this->get_sale_price() && $this->get_regular_price() > $this->get_sale_price();
	}

	public function managing_stock() {
		return 'yes' === get_post_meta( $this->get_id(), '_manage_stock', true );
	}
}

/** An id that is no coupon gives one without an id. */
class WC_Coupon extends WC_Data {
	public function __construct( $id ) {
		$post = get_post( $id );
		if ( ! $post || 'shop_coupon' !== $post->post_type ) {
			return;
		}
		$ids     = static function ( $key ) use ( $id ) {
			return array_filter( explode( ',', get_post_meta( $id, $key, true ) ) );
		};
		$expires = get_post_meta( $id, 'date_expires', true );
		parent::__construct(
			array(
				'id'                     => $id,
				'code'                   => strtolower( $post->post_title ),
				'description'            => $post->post_excerpt,
				'date_created'           => new WC_DateTime( $post->post_date_gmt ),
				'date_expires'           => $expires ? new WC_DateTime( '@' . $expires ) : null,
				'discount_type'          => get_post_meta( $id, 'discount_type', true ),
				'amount'                 => get_post_meta( $id, 'coupon_amount', true ),
				'usage_count'            => get_post_meta( $id, 'usage_count', true ),
				'usage_limit'            => get_post_meta( $id, 'usage_limit', true ),
				'usage_limit_per_user'   => get_post_meta( $id, 'usage_limit_per_user', true ),
				'limit_usage_to_x_items' => get_post_meta( $id, 'limit_usage_to_x_items', true ),
				'minimum_amount'         => get_post_meta( $id, 'minimum_amount', true ),
				'maximum_amount'         => get_post_meta( $id, 'maximum_amount', true ),
				'free_shipping'          => 'yes' === get_post_meta( $id, 'free_shipping', true ),
				'individual_use'         => 'yes' === get_post_meta( $id, 'individual_use', true ),
				'exclude_sale_items'     => 'yes' === get_post_meta( $id, 'exclude_sale_items', true ),
				'product_ids'            => $ids( 'product_ids' ),
				'excluded_product_ids'   => $ids( 'exclude_product_ids' ),
				'product_categories'     => array_filter( (array) get_post_meta( $id, 'product_categories', true ) ),
				'email_restrictions'     => array_filter( (array) get_post_meta( $id, 'customer_email', true ) ),
			)
		);
	}
}

function wc_get_order_statuses() {
	return apply_filters(
		'wc_order_statuses',
		array(
			'wc-pending'    => 'Pending payment',
			'wc-processing' => 'Processing',
			'wc-on-hold'    => 'On hold',
			'wc-completed'  => 'Completed',
			'wc-cancelled'  => 'Cancelled',
			'wc-refunded'   => 'Refunded',
			'wc-failed'     => 'Failed',
		)
	);
}

/** The types to view, refunds among them. */
function wc_get_order_types( $purpose ) {
	return 'view-orders' === $purpose ? array( 'shop_order', 'shop_order_refund' ) : array();
}

/** The orders and refunds with a customer or an item of this name. In tables of their own, only the first ten. */
function wc_order_search( $term ) {
	if ( OpenStation_Test_Order_Storage::$own_tables ) {
		return wc_get_orders(
			array(
				's'      => $term,
				'return' => 'ids',
			)
		);
	}
	$found = array_filter(
		WC_Abstract_Order::$all,
		static function ( $order ) use ( $term ) {
			return OpenStation_Test_Order_Storage::matches( $order, $term );
		}
	);
	return array_keys( $found );
}

/**
 * Orders, the newest first. Among orders kept as posts, `s` finds nothing
 * and `exclude` does not count next to a `post__in`.
 */
function wc_get_orders( $args ) {
	$args  += array(
		'type'         => wc_get_order_types( 'view-orders' ),
		'post__in'     => array(),
		'status'       => array_keys( wc_get_order_statuses() ),
		'limit'        => 10,
		'offset'       => 0,
		'return'       => 'objects',
		'paginate'     => false,
		'date_created' => '>=1970-01-01',
		's'            => '',
	);
	$found = array_filter(
		WC_Abstract_Order::$all,
		static function ( $order ) use ( $args ) {
			return in_array( 'wc-' . $order->get_status(), $args['status'], true )
				&& ( ! $args['type'] || in_array( $order->get_type(), $args['type'], true ) )
				&& ( ! $args['post__in'] || in_array( $order->get_id(), $args['post__in'], true ) )
				&& $order->get_date_created()->getTimestamp() >= strtotime( substr( $args['date_created'], 2 ) )
				&& ( '' === $args['s'] || ( OpenStation_Test_Order_Storage::$own_tables && OpenStation_Test_Order_Storage::matches( $order, $args['s'] ) ) );
		}
	);
	usort(
		$found,
		static function ( $a, $b ) {
			return $b->get_date_created()->getTimestamp() - $a->get_date_created()->getTimestamp();
		}
	);
	$page = array_slice( $found, $args['offset'], -1 === $args['limit'] ? null : $args['limit'] );
	if ( 'ids' === $args['return'] ) {
		$page = array_map(
			static function ( $order ) {
				return $order->get_id();
			},
			$page
		);
	}
	return $args['paginate'] ? (object) array(
		'orders' => $page,
		'total'  => count( $found ),
	) : $page;
}

function wc_get_order( $id ) {
	return WC_Abstract_Order::$all[ $id ] ?? false;
}

/** The ids of products. */
function wc_get_products( $args ) {
	$query = array(
		'post_type'      => 'product',
		'post_status'    => $args['status'] ?? array( 'draft', 'pending', 'private', 'publish' ),
		'posts_per_page' => $args['limit'],
		'orderby'        => $args['orderby'] ?? 'date',
		'order'          => $args['order'] ?? 'DESC',
		'fields'         => 'ids',
	);
	if ( isset( $args['stock_status'] ) ) {
		$query['meta_key']   = '_stock_status';
		$query['meta_value'] = $args['stock_status'];
	}
	if ( isset( $args['category'] ) ) {
		$query['tax_query'] = array(
			array(
				'taxonomy' => 'product_cat',
				'field'    => 'slug',
				'terms'    => $args['category'],
			),
		);
	}
	$found = new WP_Query( $query );
	return empty( $args['paginate'] ) ? $found->posts : (object) array(
		'products' => $found->posts,
		'total'    => $found->found_posts,
	);
}

function wc_get_product( $id ) {
	return 'product' === get_post_type( $id ) ? new WC_Product( $id ) : false;
}

function wc_get_product_types() {
	return array(
		'simple'   => 'Simple product',
		'variable' => 'Variable product',
	);
}

/** A shop in euros, with the comma for the cents and the symbol at the end. */
function wc_price( $price, $args = array() ) {
	$symbols = array(
		'EUR' => '&euro;',
		'USD' => '&#36;',
	);
	return '<span class="woocommerce-Price-amount amount"><bdi>' . number_format( (float) $price, 2, ',', '.' )
		. '&nbsp;<span class="woocommerce-Price-currencySymbol">' . $symbols[ $args['currency'] ?? 'EUR' ] . '</span></bdi></span>';
}

/** The date as the shop writes it, for who reads it. */
function wc_format_datetime( $date ) {
	return $date ? $date->date_i18n( get_option( 'date_format' ) ) : '';
}

function wc_format_localized_decimal( $value ) {
	return str_replace( '.', ',', (string) $value );
}

/** The post types and taxonomies of a shop, and what an administrator may do with them. */
function openstation_test_shop_types() {
	$caps = array( 'manage_woocommerce' );
	foreach ( array( 'product', 'shop_coupon', 'shop_order' ) as $type ) {
		register_post_type(
			$type,
			array(
				'public'          => 'product' === $type,
				'show_in_rest'    => 'product' === $type,
				'show_ui'         => true,
				'capability_type' => $type,
				'map_meta_cap'    => true,
			)
		);
		$caps = array_merge( $caps, array_values( (array) get_post_type_object( $type )->cap ) );
	}
	register_post_type( 'product_variation' );
	register_taxonomy( 'product_type', 'product' );
	register_taxonomy(
		'product_cat',
		'product',
		array(
			'hierarchical' => true,
			'show_in_rest' => true,
		)
	);
	add_filter(
		'user_has_cap',
		static function ( $has ) use ( $caps ) {
			return empty( $has['manage_options'] ) ? $has : $has + array_fill_keys( $caps, true );
		}
	);
}

/** Makes this a site with WooCommerce, for as long as the process lives. */
function openstation_test_open_shop() {
	class WooCommerce {}
}
