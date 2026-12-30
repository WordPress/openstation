/**
 * Server-driven custom-chrome sync. The lifecycle is in
 * `src/window-chrome/server-sync.ts`.
 *
 * Marked Experimental: the chrome render contract may change.
 *
 * A chrome always comes from a script. What
 * `openstation_register_window_chrome()` declares only says which
 * script an id belongs to.
 */

import { createWindowRegistrySync } from '../server-sync';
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
	return createWindowRegistrySync( {
		surface: 'window-chrome',
		list: listWindowChromes,
		register: registerWindowChrome,
		unregister: unregisterWindowChrome,
	} );
}
