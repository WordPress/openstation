/**
 * How the registries that a plugin fills from a script follow the
 * plugins that are active on the server: commands, Preferences tabs,
 * title-bar buttons, window actions, unfocus effects, window links,
 * dock rails, and window themes, controls, slots and chromes.
 *
 * A plugin names a script in PHP and the script registers its entries
 * in JavaScript. The payload lists the scripts of every active plugin,
 * at boot and again on each live refresh, and each call here compares
 * that list with the previous one:
 *
 *   - A new script is loaded. The registry's subscribers repaint when
 *     it registers something.
 *   - A script that left takes its entries with it: those that carry
 *     its handle as `owner`, and those whose id the plugin declared in
 *     PHP together with that script, also if an update has dropped the
 *     declaration since. An entry that another script owns follows its
 *     owner alone. Every other entry stays, so what a script registered
 *     without either lasts until the next reload.
 *   - A script that comes back gets its entries back. The document
 *     never runs a file twice, so they are set aside when they go. A
 *     new file, after an update of the plugin, registers its own.
 *
 * Payloads overlap: one can arrive while the scripts of another are
 * still loading. So a script is settled by the newest payload each time
 * something about it happens, not by the one that asked for it.
 *
 * A list that did not change touches no registry, so nothing repaints.
 */

import { doAction, HOOKS } from './hooks';
import { scriptIdentity } from './script-presence';
import { loadVendorScript } from './wallpapers/vendor-loader';
import type { DesktopWindowThemeScriptServerEntry } from './types';

/** The script entries of every surface share one shape. */
type ScriptEntry = DesktopWindowThemeScriptServerEntry;

/** What an entry declared in PHP says about the script behind it. */
interface DeclaredEntry {
	id: string;
	scriptHandle: string;
}

/** The registry one surface syncs, and what is special about it. */
interface SyncedRegistry<
	Def extends { id: string; owner?: string },
	Declared extends DeclaredEntry,
> {
	/** First part of the `SHELL_ERROR` scope, e.g. `window-theme`. */
	surface: string;
	/** The entries that scripts registered, before any public filter. */
	list: () => Def[];
	register: ( def: Def ) => void;
	unregister: ( id: string ) => void;
	/**
	 * Registers what the PHP entries say without any script. Runs each
	 * time after departed scripts are out, so it has to put back what
	 * one of them had replaced, and to leave alone what did not change.
	 */
	applyDeclared?: ( entries: Declared[] ) => void;
}

/** The id as the registries store it. */
export function registryId( id: string ): string {
	return id.trim().toLowerCase();
}

/**
 * Create the sync function of one surface. The boot path and the
 * live-refresh applier have to share the one it returns, because it
 * remembers which scripts it has seen.
 */
export function createScriptRegistrySync<
	Def extends { id: string; owner?: string },
	Declared extends DeclaredEntry,
>(
	registry: SyncedRegistry< Def, Declared >,
): ( scripts: ScriptEntry[], declared?: Declared[] ) => Promise< void > {
	/** Every script that a payload has named => the script and its file. */
	const known = new Map< string, string >();
	/** The scripts of the newest payload. */
	let wanted = new Set< string >();
	const active = new Set< string >();
	/** Script and file => the entries they lost, by id, until they are back. */
	const setAside = new Map< string, Map< string, Def > >();
	/** The PHP entries of the newest payload. */
	let phpEntries: Declared[] = [];
	/** Entry id => the last script it was declared with, until that leaves. */
	const declaredWith = new Map< string, string >();

	/**
	 * Take out what belongs to a script. `declared` is what was known when
	 * the payload that named the script came; a newer one may have given
	 * an id to another script.
	 */
	const leave = ( handle: string, declared: Map< string, string > ): void => {
		const file = known.get( handle )!;
		const saved = setAside.get( file ) ?? new Map< string, Def >();
		for ( const def of registry.list() ) {
			const { id, owner } = def;
			const script =
				owner && known.has( owner )
					? owner
					: declaredWith.get( id ) ?? declared.get( id );
			if ( script === handle ) {
				registry.unregister( id );
				saved.set( id, def );
			}
		}
		setAside.set( file, saved );
		active.delete( handle );
		// From here on, somebody else may use an id that it had.
		declaredWith.forEach( ( script, id ) => {
			if ( script === handle ) {
				declaredWith.delete( id );
			}
		} );
	};

	/** Put back what a script lost, except what it has registered anew. */
	const comeBack = ( handle: string ): void => {
		const file = known.get( handle )!;
		const present = new Set( registry.list().map( ( def ) => def.id ) );
		setAside.get( file )?.forEach( ( def, id ) => {
			if ( ! present.has( id ) ) {
				registry.register( def );
				// An `owner` says it already. The rest was known by its id.
				if ( def.owner !== handle && ! declaredWith.has( id ) ) {
					declaredWith.set( id, handle );
				}
			}
		} );
		setAside.delete( file );
		active.add( handle );
	};

	/** Run a script, unless the document already did. False if it can't. */
	const load = async ( entry: ScriptEntry ): Promise< boolean > => {
		if ( ! entry.scriptUrl ) {
			return true;
		}
		try {
			await loadVendorScript( entry.scriptUrl, {
				translations: entry.scriptTranslations,
				// The packages the bundle declares, brought in first; the
				// document skips what it already ran.
				deps: entry.scriptDeps,
				l10n: entry.scriptL10n,
				before: entry.scriptBefore,
				after: entry.scriptAfter,
			} );
			return true;
		} catch ( err ) {
			doAction( HOOKS.SHELL_ERROR, {
				scope: `${ registry.surface }-script-load`,
				handle: entry.handle,
				url: entry.scriptUrl,
				error: err,
			} );
			return false;
		}
	};

	return async ( scripts, declared ) => {
		wanted = new Set( scripts.map( ( entry ) => entry.handle ) );
		for ( const { handle, scriptUrl } of scripts ) {
			// An active script keeps the file it ran, whatever the payload says.
			if ( ! active.has( handle ) ) {
				known.set( handle, `${ handle } ${ scriptIdentity( scriptUrl ) }` );
			}
		}
		for ( const handle of known.keys() ) {
			if ( ! wanted.has( handle ) ) {
				leave( handle, declaredWith );
			}
		}

		if ( declared ) {
			phpEntries = declared;
			for ( const { id, scriptHandle } of declared ) {
				if ( id && scriptHandle ) {
					declaredWith.set( registryId( id ), scriptHandle );
				}
			}
			registry.applyDeclared?.( declared );
		}

		const declaredHere = new Map( declaredWith );
		for ( const entry of scripts ) {
			const { handle } = entry;
			if ( ! handle || active.has( handle ) ) {
				continue;
			}
			const loaded = wanted.has( handle ) && ( await load( entry ) );
			if ( ! wanted.has( handle ) ) {
				// The plugin was deactivated during this loop. Its script may
				// have run even so, on its own or as a dependency of another.
				leave( handle, declaredHere );
				registry.applyDeclared?.( phpEntries );
			} else if ( loaded ) {
				comeBack( handle );
			}
		}
	};
}
