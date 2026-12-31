/**
 * Server-driven window-link renderer sync.
 *
 * `openstation_register_window_link_renderer_script()` names a script
 * that registers renderers; `src/script-registry-sync.ts` loads it, and
 * takes its renderers out and back in with the plugin.
 */

import { createScriptRegistrySync } from '../script-registry-sync';
import {
	registerWindowLinkRenderer,
	registeredWindowLinkRenderers,
	unregisterWindowLinkRenderer,
} from './renderer-registry';
import type { DesktopWindowLinkRendererScriptServerEntry } from '../types';

export function createWindowLinkRendererRegistrySync(): (
	scripts: DesktopWindowLinkRendererScriptServerEntry[],
) => Promise< void > {
	return createScriptRegistrySync( {
		surface: 'window-link-renderer',
		list: registeredWindowLinkRenderers,
		register: registerWindowLinkRenderer,
		unregister: unregisterWindowLinkRenderer,
	} );
}
