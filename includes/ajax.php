<?php
/**
 * OpenStation AJAX endpoints.
 *
 * @package OpenStation
 */

defined( 'ABSPATH' ) || exit;

/**
 * Handles saving the user's OpenStation preference via AJAX.
 *
 * @return void
 */
function openstation_ajax_save() {
	check_ajax_referer( 'save-openstation', 'nonce' );

	// A valid nonce proves *this* request was authored by the current
	// user, but WP's cap system is the authoritative gate for "is this
	// account allowed to touch admin state at all". `read` is the
	// minimum cap every admin-visible role carries; subscribers on sites
	// that revoke it have no business flipping an admin-UI preference.
	if ( ! current_user_can( 'read' ) ) {
		wp_send_json_error( 'openstation_forbidden', 403 );
	}

	/**
	 * Filters whether OpenStation is available for this user.
	 *
	 * Plugins can disable OpenStation for certain roles, capabilities, or conditions.
	 *
	 * @param bool $enabled Whether OpenStation is enabled. Default true.
	 * @param int  $user_id The current user ID.
	 */
	$allowed = apply_filters( 'openstation_mode_enabled', true, get_current_user_id() );
	if ( ! $allowed ) {
		wp_send_json_error( 'openstation_disabled' );
	}

	$enabled = ! empty( $_POST['enabled'] ) && '1' === $_POST['enabled'] ? '1' : '';

	update_user_meta( get_current_user_id(), 'desktop_mode_mode', $enabled );

	/*
	 * "Switch to OpenStation" pressed on a phone that keeps classic
	 * wp-admin: the meta is already on, and the setting is what kept
	 * the user out. Pressing the button on this device says they want
	 * the shell here, so the Mobile layout goes back to Automatic —
	 * otherwise the redirect below would land on a shell screen that
	 * sends them straight back to classic.
	 */
	if ( '1' === $enabled && openstation_mode_keeps_classic() ) {
		$settings                 = openstation_get_os_settings( get_current_user_id() );
		$settings['mobileLayout'] = 'auto';
		openstation_save_os_settings( get_current_user_id(), $settings );
	}

	// The first-run stamps and the enable / disable actions. One helper
	// shared with the portal's auto-enable so the two writers cannot
	// drift — see `includes/first-run/stamps.php`.
	if ( '1' === $enabled ) {
		openstation_record_user_enabled( get_current_user_id() );
	} else {
		openstation_record_user_disabled( get_current_user_id() );
	}

	// Tell the client where to land.
	//
	// Enabling from classic admin: land on the shell screen with the
	// Dashboard as the page it opens first. The explicit "Switch to
	// Desktop Mode" button is a deliberate user action that
	// consistently lands on the Dashboard, so users get a predictable
	// starting point regardless of what they did last session; the
	// shell still honours session restore and the user's default-window
	// pref via its own boot-time logic. Going to the screen directly
	// rather than through `/openstation/` skips a hop the portal would
	// spend re-deciding what this URL already says.
	//
	// Disabling from the shell jumps to a plain admin URL — NOT the
	// portal, which would auto-re-enable the mode via the
	// `openstation_portal_auto_enable` filter and trap the user in a
	// loop.
	// Which admin to land in. The toggle reports its own context, since
	// `is_network_admin()` is false on every `admin-ajax.php` request,
	// and we confirm the capability before honouring it — a client
	// cannot talk us into a screen the user can't open.
	$in_network = ! empty( $_POST['network'] ) && current_user_can( 'manage_network' );
	$admin      = $in_network ? network_admin_url() : admin_url();
	$redirect   = '1' === $enabled
		? openstation_shell_url( $admin . 'index.php', false, $in_network )
		: $admin;

	wp_send_json_success(
		array(
			'enabled'  => $enabled,
			'redirect' => esc_url_raw( $redirect ),
		)
	);
}
add_action( 'wp_ajax_save-openstation', 'openstation_ajax_save' );
