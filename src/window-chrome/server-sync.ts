/**
 * How the four window-chrome registries (themes, controls, slots,
 * chromes) follow the plugins that are active on the server.
 *
 * A plugin names a script in PHP and the script registers its entries
 * in JavaScript. The payload lists the scripts of every active plugin,
 * at boot and again on each live refresh, and each call here compares
 * that list with the previous one:
 *
 *   - A new script is loaded. The registry's subscribers repaint the
 *     open windows when it registers something.
 *   - A script that left takes its entries with it: those that carry
 *     its handle as `owner`, and those whose id the plugin declared in
 *     PHP together with that script. An entry that another script owns
 *     follows its owner alone. Every other entry stays, so what a script
 *     registered without either lasts until the next reload.
 *   - A script that comes back gets its entries back. The document
 *     never runs a file twice, so they are set aside when it leaves.
 *
 * A list that did not change touches no registry, so nothing repaints.
 */

import { doAction, HOOKS } from '../hooks';
import { isScriptInDocument } from '../script-presence';
import { loadVendorScript } from '../wallpapers/vendor-loader';
import type { DesktopWindowThemeScriptServerEntry } from '../types';

/** The script entries of the four surfaces share one shape. */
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
	/** The entries that scripts registered. */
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
export function createWindowRegistrySync<
	Def extends { id: string; owner?: string },
	Declared extends DeclaredEntry,
>(
	registry: SyncedRegistry< Def, Declared >,
): ( scripts: ScriptEntry[], declared?: Declared[] ) => Promise< void > {
	/** Every script that a payload has named. */
	const known = new Set< string >();
	/** The scripts of the newest payload. */
	let wanted = new Set< string >();
	const active = new Set< string >();
	/** Script handle => what it had registered when it last left. */
	const setAside = new Map< string, Def[] >();
	/** The PHP entries of the newest payload. */
	let phpEntries: Declared[] = [];
	/** Entry id => the script handle it was declared with. */
	let declaredWith = new Map< string, string >();

	/**
	 * Take out what belongs to a script. `declared` is what the payload
	 * that named the script says; a newer one may have given an id to
	 * another script.
	 */
	const leave = ( handle: string, declared: Map< string, string > ): void => {
		const entries = registry.list().filter( ( { id, owner } ) =>
			owner && known.has( owner )
				? owner === handle
				: ( declaredWith.get( id ) ?? declared.get( id ) ) === handle,
		);
		for ( const def of entries ) {
			registry.unregister( def.id );
		}
		// Nothing left to take out is no reason to forget what was.
		if ( entries.length > 0 ) {
			setAside.set( handle, entries );
		}
		active.delete( handle );
	};

	const arrive = async ( entry: ScriptEntry ): Promise< void > => {
		if ( entry.scriptUrl ) {
			const ranBefore = isScriptInDocument( {
				url: entry.scriptUrl,
				handle: entry.handle,
			} );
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
			} catch ( err ) {
				doAction( HOOKS.SHELL_ERROR, {
					scope: `${ registry.surface }-script-load`,
					handle: entry.handle,
					url: entry.scriptUrl,
					error: err,
				} );
				return;
			}
			if ( ranBefore ) {
				setAside.get( entry.handle )?.forEach( registry.register );
			}
		}
		active.add( entry.handle );
	};

	return async ( scripts, declared ) => {
		const previous = wanted;
		wanted = new Set( scripts.map( ( entry ) => entry.handle ) );
		wanted.forEach( ( handle ) => known.add( handle ) );
		for ( const handle of previous ) {
			if ( ! wanted.has( handle ) ) {
				leave( handle, declaredWith );
			}
		}

		if ( declared ) {
			phpEntries = declared;
			declaredWith = new Map(
				declared
					.filter( ( entry ) => entry.id && entry.scriptHandle )
					.map( ( entry ) => [ registryId( entry.id ), entry.scriptHandle ] ),
			);
			registry.applyDeclared?.( declared );
		}

		const declaredHere = declaredWith;
		for ( const entry of scripts ) {
			const { handle } = entry;
			if ( ! handle || active.has( handle ) ) {
				continue;
			}
			if ( wanted.has( handle ) ) {
				await arrive( entry );
			}
			if ( ! wanted.has( handle ) ) {
				// The plugin was deactivated during this loop. Its script may
				// have run even so, on its own or as a dependency of another.
				leave( handle, declaredHere );
				registry.applyDeclared?.( phpEntries );
			}
		}
	};
}
