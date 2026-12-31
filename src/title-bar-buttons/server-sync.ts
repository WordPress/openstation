/**
 * Server-driven title-bar button sync.
 *
 * `openstation_register_titlebar_button_script()` names a script that
 * registers buttons; `src/script-registry-sync.ts` loads it, and takes
 * its buttons out and back in with the plugin.
 */

import { createScriptRegistrySync } from '../script-registry-sync';
import {
	listTitleBarButtons,
	registerTitleBarButton,
	unregisterTitleBarButton,
} from './registry';
import type { DesktopTitleBarButtonScriptServerEntry } from '../types';

export function createTitleBarButtonRegistrySync(): (
	scripts: DesktopTitleBarButtonScriptServerEntry[],
) => Promise< void > {
	return createScriptRegistrySync( {
		surface: 'titlebar-button',
		list: listTitleBarButtons,
		register: registerTitleBarButton,
		unregister: unregisterTitleBarButton,
	} );
}
