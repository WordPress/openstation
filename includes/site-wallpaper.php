<?php
/**
 * OpenStation — the site wallpaper, and its lock.
 *
 * An administrator picks the wallpaper people start with, and can lock
 * it for everyone who does not hold `manage_options` (Preferences →
 * Appearance → Site wallpaper).
 *
 * It is laid over a user's settings when they are read and never
 * written into them, so clearing or unlocking it gives everyone back
 * the wallpaper they had.
 *
 * @package OpenStation
 */

defined( 'ABSPATH' ) || exit;

/**
 * The `wp_options` key: the wallpaper's id, the values that id needs to
 * look the same for someone else, and `locked`.
 */
const OPENSTATION_SITE_WALLPAPER_KEY = 'openstation_site_wallpaper';

/**
 * The settings that together decide a user's wallpaper. Mirrors the TS
 * `WALLPAPER_KEYS` in `src/settings/site-wallpaper.ts`.
 */
const OPENSTATION_WALLPAPER_SETTING_KEYS = array( 'wallpaper', 'customImage', 'customGradient', 'wallpaperSettings' );

/**
 * One wallpaper out of a settings-shaped array: its id and only the
 * values that id needs, cleaned by the rules user settings follow.
 *
 * @param mixed $settings `wallpaper`, plus `customImage`, `customGradient`
 *                        and `wallpaperSettings` when that wallpaper has them.
 * @return array|null Null when there is no usable id, or its image is
 *                    gone or is not an image.
 */
function openstation_resolve_site_wallpaper( $settings ) {
	$id = is_array( $settings ) ? ( $settings['wallpaper'] ?? null ) : null;
	if ( ! is_string( $id ) ) {
		return null;
	}

	if ( 'custom-image' === $id ) {
		$image_id = $settings['customImage']['id'] ?? 0;
		$image_id = is_numeric( $image_id ) ? (int) $image_id : 0;
		// The URL is always the attachment's own, never the caller's.
		$settings['customImage'] = $image_id > 0 && wp_attachment_is_image( $image_id )
			? array(
				'id'  => $image_id,
				'url' => wp_get_attachment_url( $image_id ),
			)
			: null;
	}

	$clean = openstation_sanitize_os_settings( $settings );
	// The sanitizer turns an empty or invalid id into the default one.
	if ( $id !== $clean['wallpaper'] || ( 'custom-image' === $id && ! $clean['customImage'] ) ) {
		return null;
	}

	$site = array( 'wallpaper' => $id );
	if ( 'custom-image' === $id ) {
		$site['customImage'] = $clean['customImage'];
	}
	if ( 'custom-gradient' === $id ) {
		$site['customGradient'] = $clean['customGradient'];
	}
	if ( isset( $clean['wallpaperSettings'][ $id ] ) ) {
		$site['wallpaperSettings'] = array( $id => $clean['wallpaperSettings'][ $id ] );
	}
	return $site;
}

/**
 * The site wallpaper, with its image URL resolved and whether it is
 * locked.
 *
 * One whose image is gone is still set, with an empty URL, and keeps its
 * lock: anyone allowed to delete the image could end the lock otherwise.
 *
 * @return array|null Null when none is set, or the option is malformed.
 */
function openstation_get_site_wallpaper() {
	$raw  = get_option( OPENSTATION_SITE_WALLPAPER_KEY );
	$site = openstation_resolve_site_wallpaper( $raw );
	if ( null === $site ) {
		$image_id = is_array( $raw ) && 'custom-image' === ( $raw['wallpaper'] ?? null ) ? ( $raw['customImage']['id'] ?? 0 ) : 0;
		if ( ! is_int( $image_id ) || $image_id <= 0 ) {
			return null;
		}
		$site = array(
			'wallpaper'   => 'custom-image',
			'customImage' => array(
				'id'  => $image_id,
				'url' => '',
			),
		);
	}
	$site['locked'] = true === ( $raw['locked'] ?? false );
	return $site;
}

/**
 * The site wallpaper as one user gets it: `locked` says whether it is
 * locked for them. Someone who holds `manage_options` never is.
 *
 * @param int $user_id User id.
 * @return array|null
 */
function openstation_get_site_wallpaper_for_user( $user_id ) {
	$site = openstation_get_site_wallpaper();
	if ( null !== $site ) {
		$site['locked'] = $site['locked'] && ! user_can( $user_id, 'manage_options' );
	}
	return $site;
}

/**
 * Store the site wallpaper. A save that changes nothing is a success.
 *
 * @param array $site   A resolved site wallpaper.
 * @param bool  $locked Whether it is locked.
 * @return bool Whether the option now says so.
 */
function openstation_store_site_wallpaper( array $site, $locked ) {
	unset( $site['customImage']['url'] );
	$site['locked'] = (bool) $locked;
	return update_option( OPENSTATION_SITE_WALLPAPER_KEY, $site ) || get_option( OPENSTATION_SITE_WALLPAPER_KEY ) === $site;
}

/**
 * Set the site wallpaper, keeping the lock as it is, or clear it and
 * its lock together.
 *
 * @param mixed $settings The wallpaper, see
 *                        {@see openstation_resolve_site_wallpaper()}, or
 *                        null to clear it.
 * @return bool False when it is not a wallpaper that can be used, or it
 *              was not stored.
 */
function openstation_save_site_wallpaper( $settings ) {
	if ( null === $settings ) {
		return delete_option( OPENSTATION_SITE_WALLPAPER_KEY ) || false === get_option( OPENSTATION_SITE_WALLPAPER_KEY );
	}
	$site = openstation_resolve_site_wallpaper( $settings );
	if ( null === $site ) {
		return false;
	}
	$current = openstation_get_site_wallpaper();
	return openstation_store_site_wallpaper( $site, null !== $current && $current['locked'] );
}

/**
 * Lock the site wallpaper for everyone without `manage_options`, or
 * unlock it.
 *
 * @param bool $locked Whether it is locked.
 * @return bool False when there is no site wallpaper, or it was not stored.
 */
function openstation_lock_site_wallpaper( $locked ) {
	$site = openstation_get_site_wallpaper();
	return null !== $site && openstation_store_site_wallpaper( $site, $locked );
}

/**
 * Lay the site wallpaper over a user's own settings, when it is locked
 * for them or they have not chosen one.
 *
 * The user's own settings for that wallpaper are left out, so it looks
 * the same for everyone. When its image is gone they get the default one.
 *
 * @param int   $user_id User id.
 * @param array $own     Their stored settings, without `wallpaper` when
 *                       they have not chosen one.
 * @return array
 */
function openstation_overlay_site_wallpaper( $user_id, array $own ) {
	$site = openstation_get_site_wallpaper_for_user( $user_id );
	if ( null === $site || ( ! $site['locked'] && isset( $own['wallpaper'] ) ) ) {
		return $own;
	}
	if ( '' === ( $site['customImage']['url'] ?? null ) ) {
		return array_merge( $own, array( 'wallpaper' => openstation_get_default_wallpaper() ) );
	}
	unset( $site['locked'], $own['wallpaperSettings'][ $site['wallpaper'] ] );
	$site['wallpaperSettings'] = ( $site['wallpaperSettings'] ?? array() ) + $own['wallpaperSettings'];
	return array_merge( $own, $site );
}

/**
 * What a settings save may say about the wallpaper, for one user.
 *
 * Locked, nothing: the wallpaper keys are dropped and the rest is saved.
 * For someone with no wallpaper of their own, changing any of the keys
 * is choosing one, so the payload gets all of them: what they were
 * seeing, with their change on top.
 *
 * @param int   $user_id User id.
 * @param array $own     Their stored settings, as above.
 * @param array $payload Partial settings payload.
 * @return array The payload to merge over `$own`.
 */
function openstation_apply_site_wallpaper_to_payload( $user_id, array $own, array $payload ) {
	$keys = array_flip( OPENSTATION_WALLPAPER_SETTING_KEYS );
	$site = openstation_get_site_wallpaper_for_user( $user_id );
	if ( null !== $site && $site['locked'] ) {
		return array_diff_key( $payload, $keys );
	}
	if ( ! isset( $own['wallpaper'] ) && array_intersect_key( $payload, $keys ) ) {
		return $payload + array_intersect_key( openstation_get_os_settings( $user_id ), $keys );
	}
	return $payload;
}
