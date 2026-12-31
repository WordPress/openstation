/**
 * Server-driven window-theme sync.
 *
 * `openstation_register_window_theme_script()` names a script that
 * registers themes; `src/script-registry-sync.ts` loads it and
 * takes its themes out again when the plugin is deactivated.
 *
 * `openstation_register_window_theme()` declares a theme in PHP alone,
 * so the shell registers that one itself, on every window. A script may
 * register the same id with a `match` of its own, and its version wins.
 */

import { doAction, HOOKS } from '../../hooks';
import { createScriptRegistrySync, registryId } from '../../script-registry-sync';
import {
	registerWindowTheme,
	unregisterWindowTheme,
	listWindowThemes,
	type WindowThemeDef,
} from './registry';
import type {
	DesktopWindowThemeScriptServerEntry,
	DesktopWindowThemeServerEntry,
} from '../../types';

/** The `match` of a theme declared in PHP, and how the sync knows one. */
const everyWindow = (): boolean => true;

const isDeclared = ( def: WindowThemeDef ): boolean => def.match === everyWindow;

export function createWindowThemeRegistrySync(): (
	scripts: DesktopWindowThemeScriptServerEntry[],
	themes?: DesktopWindowThemeServerEntry[],
) => Promise< void > {
	/** Theme id => the PHP entry the shell last read, to notice a change. */
	let seen = new Map< string, string >();

	const applyDeclared = ( themes: DesktopWindowThemeServerEntry[] ): void => {
		const previous = seen;
		seen = new Map();
		for ( const { id, label, tokens, priority, scriptHandle } of themes ) {
			if ( ! id || ! tokens ) {
				continue;
			}
			const key = registryId( id );
			const fields = JSON.stringify( [ label, tokens, priority, scriptHandle ] );
			seen.set( key, fields );
			if (
				previous.get( key ) === fields ||
				listWindowThemes().some( ( def ) => def.id === key && ! isDeclared( def ) )
			) {
				continue;
			}
			try {
				registerWindowTheme( {
					id,
					label,
					tokens,
					priority,
					match: everyWindow,
					owner: scriptHandle || undefined,
				} );
			} catch ( err ) {
				doAction( HOOKS.SHELL_ERROR, {
					scope: 'window-theme-shell-register',
					id,
					error: err,
				} );
			}
		}
		for ( const def of listWindowThemes() ) {
			if ( isDeclared( def ) && ! seen.has( def.id ) ) {
				unregisterWindowTheme( def.id );
			}
		}
	};

	return createScriptRegistrySync( {
		surface: 'window-theme',
		list: () => listWindowThemes().filter( ( def ) => ! isDeclared( def ) ),
		register: registerWindowTheme,
		unregister: ( id ) => {
			unregisterWindowTheme( id );
			// The script's version is out. If PHP still declares the
			// theme, `applyDeclared()` has to register it again.
			seen.delete( id );
		},
		applyDeclared,
	} );
}
