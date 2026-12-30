/**
 * Snow wallpaper: the Pixi types this bundle uses.
 *
 * PixiJS is loaded as a vendor script (`window.PIXI`) via the
 * wallpaper def's `needs: ['pixijs']`, NOT imported. Only its types
 * come from the `pixi.js` package, so nothing of it lands in the
 * bundle.
 *
 * Snow uses the particle fast path (`ParticleContainer` + `Particle`)
 * rather than the display-list `Sprite` tree the other canvas
 * wallpapers use. A `Particle` has no `.position` / `.scale` object:
 * `x`, `y`, `scaleX`, `scaleY`, `alpha`, `rotation` are plain fields
 * the render pipeline reads per frame. The container's
 * `dynamicProperties` say which of them it uploads each frame, and
 * there is no `scale` key: `scaleX`/`scaleY` live in the *vertex*
 * buffer, so `vertex: true` is what makes per-frame scale writes
 * upload. PixiJS's own type accepts any name there, so `scene.ts`
 * checks the names with `satisfies`.
 *
 * Destroy contract: pass `app.destroy()` an options object (e.g.
 * `{ removeView: true }`), never a literal `true`: `true` triggers
 * `releaseGlobalResources()`, which wipes Pixi's page-global
 * texture/object pools out from under every OTHER live Application
 * (active wallpaper vs. OS Settings preview).
 */

export type {
	Particle as PixiParticle,
	ParticleProperties as PixiParticleProperties,
	Ticker as PixiTicker,
} from 'pixi.js';
import type { PixiApp, PixiNamespace } from '../../page-globals';

export type { PixiApp, PixiNamespace };

/**
 * Read the vendor-loaded Pixi namespace off `window`. Returns `null`
 * if the module hasn't loaded — callers bail out gracefully rather
 * than dereferencing null.
 */
export function getPixi(): PixiNamespace | null {
	const pixi = window.PIXI;
	return pixi ?? null;
}
