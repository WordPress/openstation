/**
 * Games framework — the narrow `wp.os` surface game bundles read.
 *
 * Games run inside a native window and only need a handful of the
 * full `wp.os` API. Declared once here so every game's
 * `desktopGlobal()` stays in sync instead of drifting per game.
 */

import type { OpenStationPublicApi } from '../desktop';

export type DesktopLike = Partial<
	Pick< OpenStationPublicApi, 'loadModules' | 'onWindow' | 'confirm' >
>;

/** The live `window.wp.os`, or `{}` before the shell has booted. */
export function desktopGlobal(): DesktopLike {
	return (
		window.wp?.os ?? {}
	);
}
