/**
 * The Living Tree: the Pixi types this bundle uses.
 *
 * PixiJS is loaded as a vendor script (`window.PIXI`) via the wallpaper
 * def's `needs: ['pixijs']`, NOT imported. Only its types come from the
 * `pixi.js` package, so nothing of it lands in the bundle.
 *
 * Destroy contract: pass `app.destroy()` an options object (e.g.
 * `{ removeView: true }`), never a literal `true`: `true` triggers
 * `releaseGlobalResources()`, which wipes Pixi's page-global
 * texture/object pools out from under every OTHER live Application
 * (active wallpaper vs. OS Settings preview).
 */

export type {
	Container as PixiContainer,
	Graphics as PixiGraphics,
	Sprite as PixiSprite,
	Texture as PixiTexture,
} from 'pixi.js';
import type { PixiApp, PixiNamespace } from '../../page-globals';

export type { PixiApp, PixiNamespace };

/**
 * Read the vendor-loaded Pixi namespace off `window`. Returns `null` if
 * the module hasn't loaded — callers throw a descriptive error rather
 * than dereferencing null.
 */
export function getPixi(): PixiNamespace | null {
	const pixi = window.PIXI;
	return pixi ?? null;
}
