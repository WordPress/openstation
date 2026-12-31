/**
 * Server-driven Preferences tab sync.
 *
 * `openstation_register_settings_tab_script()` names a script that
 * registers tabs; `src/script-registry-sync.ts` loads it, and takes its
 * tabs out and back in with the plugin. The metadata of
 * `openstation_register_settings_tab()` says which script a tab belongs
 * to when the script does not say it with `owner`.
 */

import { createScriptRegistrySync } from '../script-registry-sync';
import {
	listSettingsTabs,
	registerSettingsTab,
	unregisterSettingsTab,
} from './registry';
import type {
	DesktopSettingsTabScriptServerEntry,
	DesktopSettingsTabServerEntry,
} from '../types';

export function createSettingsTabRegistrySync(): (
	scripts: DesktopSettingsTabScriptServerEntry[],
	tabs?: DesktopSettingsTabServerEntry[],
) => Promise< void > {
	return createScriptRegistrySync( {
		surface: 'settings-tab',
		list: listSettingsTabs,
		register: registerSettingsTab,
		unregister: unregisterSettingsTab,
	} );
}
