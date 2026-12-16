/**
 * The site wallpaper — the one an administrator set for everybody, and
 * the lock that can come with it.
 *
 * The server lays it over the user's settings before they are sent
 * (`includes/site-wallpaper.php`), so the store already holds it where
 * it applies. This module answers what the client still has to know:
 * whether the wallpaper is locked for this user, which wallpaper a reset
 * goes back to, and how to paint one that is not in the user's settings.
 *
 * Stateless on purpose: the shell, the Preferences app and the workspace
 * wizard each compile their own copy and all read the same page config.
 */

import { __ } from '../i18n';
import type { DesktopConfig } from '../types';
import * as registry from '../wallpapers/registry';
import type { WallpaperDef } from '../wallpapers/types';
import {
	CUSTOM_GRADIENT_ID,
	CUSTOM_IMAGE_ID,
	DEFAULT_WALLPAPER_ID,
	getDefaultWallpaperId,
} from './constants';
import type { OsSettingsState } from './types';
import { customGradientCss, customImageCss } from './wallpaper-defs';

/**
 * The settings that together decide a user's wallpaper. Mirrors the PHP
 * `OPENSTATION_WALLPAPER_SETTING_KEYS`.
 */
export const WALLPAPER_KEYS = [
	'wallpaper',
	'customImage',
	'customGradient',
	'wallpaperSettings',
] as const;

/** One wallpaper, with only the values its id needs to look the same. */
export type WallpaperChoice = Pick< OsSettingsState, 'wallpaper' > &
	Partial< Pick< OsSettingsState, 'customGradient' | 'wallpaperSettings' > > & {
		/** The site's has an empty `url` when the image is gone. */
		customImage?: NonNullable< OsSettingsState[ 'customImage' ] >;
	};

/** The site wallpaper as the server sends it. */
export interface SiteWallpaper extends WallpaperChoice {
	/** In the page config, whether it is locked for the current user. */
	locked: boolean;
}

/** The site wallpaper, or `null` when none is set. */
export function siteWallpaper(): SiteWallpaper | null {
	const config = ( window as unknown as { openStationConfig?: DesktopConfig } )
		.openStationConfig;
	return config?.siteWallpaper ?? null;
}

/**
 * Keep the page config in step with what the server says now.
 * Never locked: they hold `manage_options`.
 *
 * @param site The stored value, its `wallpaper` empty when none is set.
 */
export function adoptSiteWallpaper( site: WallpaperChoice | null ): void {
	const config = ( window as unknown as { openStationConfig?: DesktopConfig } )
		.openStationConfig;
	if ( config ) {
		config.siteWallpaper = site?.wallpaper ? { ...site, locked: false } : null;
	}
}

/** Whether the site wallpaper is an image that was deleted. */
export function isSiteImageGone( site: WallpaperChoice ): boolean {
	return site.customImage?.url === '';
}

/** What an administrator reads in place of a site wallpaper that cannot be shown. */
export function missingSiteWallpaperText( site: WallpaperChoice & { locked?: boolean } ): string {
	if ( ! isSiteImageGone( site ) ) {
		return __( 'This wallpaper is not available right now. People see the default one.' );
	}
	return site.locked
		? __( 'The image for the site wallpaper was deleted. The lock is still on, so people see the default wallpaper. Pick another wallpaper above and use it for the site, or clear the site wallpaper.' )
		: __( 'The image for the site wallpaper was deleted. People with no wallpaper saved see the default one. Pick another wallpaper above and use it for the site, or clear the site wallpaper.' );
}

/** Whether this user has to keep the site wallpaper. */
export function isWallpaperLocked(): boolean {
	return siteWallpaper()?.locked === true;
}

/** A copy of a settings patch, without the wallpaper keys while it is locked. */
export function withoutLockedWallpaper< T extends object >( patch: T ): T {
	const out = { ...patch };
	if ( isWallpaperLocked() ) {
		for ( const key of WALLPAPER_KEYS ) {
			delete ( out as Record< string, unknown > )[ key ];
		}
	}
	return out;
}

/**
 * The default wallpaper: the server's, or the built-in one when the
 * plugin that registers the server's is gone.
 */
function defaultWallpaper(): WallpaperChoice {
	const id = getDefaultWallpaperId();
	return { wallpaper: registry.get( id ) ? id : DEFAULT_WALLPAPER_ID };
}

/**
 * The wallpaper to go back to, as a settings patch: the site wallpaper
 * with the values it needs, or the default one when none is set, its
 * image is gone or nothing registers it. `OsSettings.apply()` paints this
 * same answer, so what a control writes is what is on screen.
 *
 * @param bags The per-wallpaper settings the patch is added to.
 */
export function fallbackWallpaper(
	bags: OsSettingsState[ 'wallpaperSettings' ],
): WallpaperChoice {
	const site = siteWallpaper();
	if ( ! site || ! wallpaperChoiceDef( site ) ) {
		return defaultWallpaper();
	}
	const { locked: _locked, wallpaperSettings, ...patch } = site;
	return wallpaperSettings
		? { ...patch, wallpaperSettings: { ...bags, ...wallpaperSettings } }
		: patch;
}

/**
 * The patch that removes the user's own image. When it is the active
 * wallpaper they go back to the site's, unless that is the very image
 * they are removing: then to the default one.
 */
export function withoutCustomImage( state: OsSettingsState ): Partial< OsSettingsState > {
	if ( state.wallpaper !== CUSTOM_IMAGE_ID ) {
		return { customImage: null };
	}
	const next = fallbackWallpaper( state.wallpaperSettings );
	const isSame = next.customImage && next.customImage.id === state.customImage?.id;
	return { customImage: null, ...( isSame ? defaultWallpaper() : next ) };
}

/**
 * The wallpaper on screen for these settings, with only what its id
 * needs. A saved wallpaper nothing registers shows the fallback, so that
 * is the answer for it.
 */
export function wallpaperOnScreen( state: OsSettingsState ): WallpaperChoice {
	const seen = registry.get( state.wallpaper )
		? state
		: { ...state, ...fallbackWallpaper( state.wallpaperSettings ) };
	const id = seen.wallpaper;
	return {
		wallpaper: id,
		...( id === CUSTOM_IMAGE_ID && seen.customImage ? { customImage: seen.customImage } : {} ),
		...( id === CUSTOM_GRADIENT_ID ? { customGradient: seen.customGradient } : {} ),
		...( seen.wallpaperSettings[ id ]
			? { wallpaperSettings: { [ id ]: seen.wallpaperSettings[ id ] } }
			: {} ),
	};
}

/**
 * The def that paints a wallpaper from its OWN image or gradient. The
 * registered `custom-image` and `custom-gradient` read the user's.
 *
 * @return `undefined` when its image is gone or nothing registers it.
 */
export function wallpaperChoiceDef( choice: WallpaperChoice ): WallpaperDef | undefined {
	if ( isSiteImageGone( choice ) ) {
		return undefined;
	}
	if ( choice.customImage ) {
		const value = customImageCss( choice.customImage.url );
		return { id: CUSTOM_IMAGE_ID, label: __( 'Custom image' ), type: 'css', value, preview: value };
	}
	const def = registry.get( choice.wallpaper );
	if ( def && choice.customGradient ) {
		const value = customGradientCss( { customGradient: choice.customGradient } );
		return { id: def.id, label: def.label, type: 'css', value, preview: value };
	}
	return def;
}
