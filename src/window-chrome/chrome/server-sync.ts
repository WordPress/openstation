/**
 * Server-driven custom-chrome sync. The lifecycle is in
 * `src/script-registry-sync.ts`.
 *
 * Marked Experimental: the chrome render contract may change.
 *
 * A chrome always comes from a script. What
 * `openstation_register_window_chrome()` declares only says which
 * script an id belongs to.
 */

import { createScriptRegistrySync } from '../../script-registry-sync';
import {
	listWindowChromes,
	registerWindowChrome,
	unregisterWindowChrome,
} from './registry';
import type {
	DesktopWindowChromeScriptServerEntry,
	DesktopWindowChromeServerEntry,
} from '../../types';

export function createWindowChromeRegistrySync(): (
	scripts: DesktopWindowChromeScriptServerEntry[],
	chromes?: DesktopWindowChromeServerEntry[],
) => Promise< void > {
	return createScriptRegistrySync( {
		surface: 'window-chrome',
		list: listWindowChromes,
		register: registerWindowChrome,
		unregister: unregisterWindowChrome,
	} );
}
