/**
 * Server-driven window-slot sync. The lifecycle is in
 * `src/window-chrome/server-sync.ts`.
 *
 * A slot renderer always comes from a script. What
 * `openstation_register_window_slot()` declares only says which script
 * an id belongs to.
 */

import { createWindowRegistrySync } from '../server-sync';
import {
	listWindowSlots,
	registerWindowSlot,
	unregisterWindowSlot,
} from './registry';
import type {
	DesktopWindowSlotScriptServerEntry,
	DesktopWindowSlotServerEntry,
} from '../../types';

export function createWindowSlotRegistrySync(): (
	scripts: DesktopWindowSlotScriptServerEntry[],
	slots?: DesktopWindowSlotServerEntry[],
) => Promise< void > {
	return createWindowRegistrySync( {
		surface: 'window-slot',
		list: listWindowSlots,
		register: registerWindowSlot,
		unregister: unregisterWindowSlot,
	} );
}
