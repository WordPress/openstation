/**
 * Content Graph: the Pixi types this bundle uses.
 *
 * PixiJS is loaded as a vendor script (`window.PIXI`) via
 * `wp.os.loadModules(['pixijs'])`, NOT imported. Only its types come
 * from the `pixi.js` package, so nothing of it lands in the bundle.
 *
 * Destroy contract: pass `app.destroy()` an options object, never a
 * literal `true`: `true` triggers `releaseGlobalResources()` and
 * corrupts every other live Application on the page.
 *
 * @public
 */

export type {
	Circle as PixiCircle,
	Container as PixiContainer,
	Graphics as PixiGraphics,
	Text as PixiText,
} from 'pixi.js';
import type { PixiApp, PixiNamespace } from '../page-globals';
import type { OpenStationPublicApi } from '../desktop';

export type { PixiApp, PixiNamespace };

export type DesktopApiLike = Partial< Pick< OpenStationPublicApi, 'loadModules' > >;

export function getPixi(): PixiNamespace | null {
	const pixi = window.PIXI;
	return pixi ?? null;
}
