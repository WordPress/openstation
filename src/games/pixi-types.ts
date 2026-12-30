/**
 * Games framework: the Pixi types the game bundles use.
 *
 * PixiJS is loaded as a vendor script (`window.PIXI`) via
 * `wp.os.loadModules(['pixijs'])`, NOT imported. Only its types come
 * from the `pixi.js` package, so nothing of it lands in a bundle.
 *
 * Destroy contract (repo-wide footgun): always
 * `app.destroy( { removeView: true }, { children: true, texture: true } )`
 * — never `destroy( true )`, which runs `releaseGlobalResources()`
 * and corrupts every other live Pixi Application on the page (the
 * active wallpaper, content graph, OS Settings previews).
 */

export type {
	Container as PixiContainer,
	Graphics as PixiGraphics,
	Text as PixiText,
} from 'pixi.js';
import type { PixiApp, PixiNamespace } from '../page-globals';

export type { PixiApp, PixiNamespace };

export function getPixi(): PixiNamespace | null {
	const pixi = window.PIXI;
	return pixi ?? null;
}
