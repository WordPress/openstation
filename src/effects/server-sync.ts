/**
 * Server-driven unfocus-effect sync.
 *
 * `openstation_register_unfocus_effect_script()` names a script that
 * registers effects; `src/script-registry-sync.ts` loads it, and takes
 * its effects out and back in with the plugin.
 */

import { createScriptRegistrySync } from '../script-registry-sync';
import {
	registerUnfocusEffect,
	registeredUnfocusEffects,
	unregisterUnfocusEffect,
} from './registry';
import type { DesktopUnfocusEffectScriptServerEntry } from '../types';

export function createUnfocusEffectRegistrySync(): (
	scripts: DesktopUnfocusEffectScriptServerEntry[],
) => Promise< void > {
	return createScriptRegistrySync( {
		surface: 'unfocus-effect',
		list: registeredUnfocusEffects,
		register: registerUnfocusEffect,
		unregister: unregisterUnfocusEffect,
	} );
}
