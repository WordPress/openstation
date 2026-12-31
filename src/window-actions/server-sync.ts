/**
 * Server-driven window-action sync.
 *
 * `openstation_register_window_action_script()` names a script that
 * registers rows of the ⋯ menu; `src/script-registry-sync.ts` loads it,
 * and takes its rows out and back in with the plugin.
 */

import { createScriptRegistrySync } from '../script-registry-sync';
import {
	listWindowActions,
	registerWindowAction,
	unregisterWindowAction,
} from './registry';
import type { DesktopWindowActionScriptServerEntry } from '../types';

export function createWindowActionRegistrySync(): (
	scripts: DesktopWindowActionScriptServerEntry[],
) => Promise< void > {
	return createScriptRegistrySync( {
		surface: 'window-action',
		list: listWindowActions,
		register: registerWindowAction,
		unregister: unregisterWindowAction,
	} );
}
