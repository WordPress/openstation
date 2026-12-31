/**
 * Server-driven window-slot sync. The lifecycle is in
 * `src/script-registry-sync.ts`.
 *
 * A slot renderer always comes from a script. What
 * `openstation_register_window_slot()` declares only says which script
 * an id belongs to.
 */

import { createScriptRegistrySync } from '../../script-registry-sync';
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
	return createScriptRegistrySync( {
		surface: 'window-slot',
		list: listWindowSlots,
		register: registerWindowSlot,
		unregister: unregisterWindowSlot,
	} );
}
