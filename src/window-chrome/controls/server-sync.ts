/**
 * Server-driven window-control sync. The lifecycle is in
 * `src/window-chrome/server-sync.ts`.
 *
 * A control always comes from a script. What
 * `openstation_register_window_control()` declares only says which
 * script an id belongs to.
 */

import { createWindowRegistrySync } from '../server-sync';
import { restoreBuiltInControl } from './built-ins';
import {
	listWindowControls,
	registerWindowControl,
	unregisterWindowControl,
} from './registry';
import type {
	DesktopWindowControlScriptServerEntry,
	DesktopWindowControlServerEntry,
} from '../../types';

export function createWindowControlRegistrySync(): (
	scripts: DesktopWindowControlScriptServerEntry[],
	controls?: DesktopWindowControlServerEntry[],
) => Promise< void > {
	return createWindowRegistrySync( {
		surface: 'window-control',
		// A built-in belongs to no script, even one that names its id.
		list: () => listWindowControls().filter( ( def ) => ! def.core ),
		register: registerWindowControl,
		unregister: ( id ) => {
			unregisterWindowControl( id );
			// A script may have replaced a built-in under its own id, and
			// a window must not be left without its close button.
			restoreBuiltInControl( id );
		},
	} );
}
