/**
 * Server-driven dock rail renderer sync.
 *
 * `openstation_register_dock_rail_renderer_script()` names a script that
 * registers renderers; `src/script-registry-sync.ts` loads it, and takes
 * its renderers out and back in with the plugin.
 *
 * The user's pick stays in the settings meanwhile. The layout dispatcher
 * paints the `'default'` renderer while the picked one is out.
 */

import { createScriptRegistrySync } from '../script-registry-sync';
import { list, register, unregister } from './registry';
import type { DesktopDockRailRendererScriptServerEntry } from '../types';

export function createDockRailRendererSync(): (
	scripts: DesktopDockRailRendererScriptServerEntry[],
) => Promise< void > {
	return createScriptRegistrySync( {
		surface: 'dock-rail-renderer',
		list,
		register,
		unregister,
	} );
}
