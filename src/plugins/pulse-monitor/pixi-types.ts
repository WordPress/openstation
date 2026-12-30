/**
 * Pulse Monitor: the Pixi types this bundle uses.
 *
 * PixiJS is loaded as a vendor script (`window.PIXI`) via the
 * wallpaper def's `needs: ['pixijs']`, NOT imported. Only its types
 * come from the `pixi.js` package, so nothing of it lands in the
 * bundle.
 *
 * Destroy contract: pass `app.destroy()` an options object, never a
 * literal `true`: `true` releases Pixi's page-global pools out from
 * under every other live Application (the active wallpaper vs. an OS
 * Settings preview).
 */

export type {
	Graphics as PixiGraphics,
	StrokeStyle as PixiStrokeStyle,
} from 'pixi.js';
import type { PixiApp, PixiNamespace } from '../../page-globals';

export type { PixiApp, PixiNamespace };

/** Read the vendor-loaded Pixi namespace off `window`, or null. */
export function getPixi(): PixiNamespace | null {
	const pixi = window.PIXI;
	return pixi ?? null;
}
