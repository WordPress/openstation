/**
 * How the registries that a plugin fills from a script follow the
 * plugins that are active on the server: `src/script-registry-sync.ts`
 * and the modules built on it.
 *
 * Each call of a sync function stands for one payload, from the boot
 * config or from a live refresh.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { clearHooksStub, installHooksStub } from './helpers/hooks-stub';
import * as loader from '../../src/wallpapers/vendor-loader';
import { createWindowThemeRegistrySync } from '../../src/window-chrome/themes/server-sync';
import { createWindowControlRegistrySync } from '../../src/window-chrome/controls/server-sync';
import { createWindowSlotRegistrySync } from '../../src/window-chrome/slots/server-sync';
import { createWindowChromeRegistrySync } from '../../src/window-chrome/chrome/server-sync';
import { createCommandRegistrySync } from '../../src/commands/server-sync';
import { createSettingsTabRegistrySync } from '../../src/settings/server-sync';
import { createTitleBarButtonRegistrySync } from '../../src/title-bar-buttons/server-sync';
import { createWindowActionRegistrySync } from '../../src/window-actions/server-sync';
import { createUnfocusEffectRegistrySync } from '../../src/effects/server-sync';
import { createWindowLinkRendererRegistrySync } from '../../src/window-links/server-sync';
import { createDockRailRendererSync } from '../../src/dock-rail/server-sync';
import { listCommands, registerCommand } from '../../src/commands';
import { listSettingsTabs, registerSettingsTab } from '../../src/settings/registry';
import { listTitleBarButtons, registerTitleBarButton } from '../../src/title-bar-buttons/registry';
import { listWindowActions, registerWindowAction } from '../../src/window-actions/registry';
import { listUnfocusEffects, registerUnfocusEffect } from '../../src/effects/registry';
import {
	listWindowLinkRenderers,
	registerWindowLinkRenderer,
} from '../../src/window-links/renderer-registry';
import { listDockRailRenderers, registerDockRailRenderer } from '../../src/dock-rail';
import { addAction, addFilter, HOOKS, removeFilter } from '../../src/hooks';
import {
	listWindowThemes,
	registerWindowTheme,
	subscribeWindowThemes,
	unregisterWindowTheme,
	_resetWindowThemeRegistryForTests,
} from '../../src/window-chrome/themes/registry';
import {
	listWindowControls,
	registerWindowControl,
	subscribeWindowControls,
	_resetWindowControlRegistryForTests,
} from '../../src/window-chrome/controls/registry';
import { registerBuiltInControls } from '../../src/window-chrome/controls/built-ins';
import {
	listWindowSlots,
	registerWindowSlot,
	subscribeWindowSlots,
	_resetWindowSlotRegistryForTests,
} from '../../src/window-chrome/slots/registry';
import {
	listWindowChromes,
	registerWindowChrome,
	subscribeWindowChromes,
	_resetWindowChromeRegistryForTests,
} from '../../src/window-chrome/chrome/registry';
import type {
	DesktopWindowControlServerEntry,
	DesktopWindowThemeServerEntry,
} from '../../src/types';

const HANDLE = 'acme-script';
const SCRIPT = { handle: HANDLE, scriptUrl: 'https://example.test/acme.js?ver=1' };
const everyWindow = (): boolean => true;

/** Stand in for the loader: a document runs a file once. */
function onScriptRun( run: () => void ): void {
	let ran = false;
	vi.spyOn( loader, 'loadVendorScript' ).mockImplementation( async () => {
		if ( ! ran ) {
			ran = true;
			run();
		}
	} );
}

const ids = ( list: Array< { id: string } > ): string[] => list.map( ( def ) => def.id ).sort();

beforeEach( () => {
	installHooksStub();
	_resetWindowThemeRegistryForTests();
	_resetWindowControlRegistryForTests();
	_resetWindowSlotRegistryForTests();
	_resetWindowChromeRegistryForTests();
} );
afterEach( () => {
	clearHooksStub();
	vi.restoreAllMocks();
} );

describe.each( [
	{
		surface: 'themes',
		sync: () => createWindowThemeRegistrySync(),
		list: listWindowThemes,
		subscribe: subscribeWindowThemes,
		add: ( id: string, owner?: string ) =>
			registerWindowTheme( { id, owner, tokens: { '--x': id }, match: everyWindow } ),
		declared: { label: '', tokens: { '--x': 'php' }, priority: 100 },
	},
	{
		surface: 'controls',
		sync: () => createWindowControlRegistrySync(),
		list: listWindowControls,
		subscribe: subscribeWindowControls,
		add: ( id: string, owner?: string ) =>
			registerWindowControl( {
				id, owner, label: id, icon: 'close', match: everyWindow, onClick: () => {},
			} ),
		declared: { label: 'Pin', icon: 'close', placement: 'left', order: 100 },
	},
	{
		surface: 'slots',
		sync: () => createWindowSlotRegistrySync(),
		list: listWindowSlots,
		subscribe: subscribeWindowSlots,
		add: ( id: string, owner?: string ) =>
			registerWindowSlot( { id, owner, slot: 'title', match: everyWindow, render: () => {} } ),
		declared: { slot: 'title', order: 100 },
	},
	{
		surface: 'chromes',
		sync: () => createWindowChromeRegistrySync(),
		list: listWindowChromes,
		subscribe: subscribeWindowChromes,
		add: ( id: string, owner?: string ) =>
			registerWindowChrome( {
				id, owner, match: everyWindow, render: () => ( { destroy: () => {} } ),
			} ),
		declared: { label: 'Mac' },
	},
] )( 'window $surface from a plugin', ( { sync: create, list, subscribe, add, declared } ) => {
	// The four functions differ only in what a PHP entry carries.
	const sync = () => create() as ( scripts: unknown[], entries?: unknown[] ) => Promise< void >;
	const entry = { ...declared, ...SCRIPT, scriptHandle: HANDLE, id: 'Acme/Declared' };

	test( 'go when it is deactivated, and come back when it is activated again', async () => {
		onScriptRun( () => {
			add( 'acme/owned', HANDLE );
			add( 'acme/declared' );
			add( 'acme/neither' );
		} );
		add( 'shell/own' );
		add( 'other/owned', 'other-script' );
		const run = sync();

		await run( [ SCRIPT ], [ entry ] );
		const all = [ 'acme/declared', 'acme/neither', 'acme/owned', 'other/owned', 'shell/own' ];
		expect( ids( list() ) ).toEqual( all );
		const theScripts = list().find( ( def ) => def.id === 'acme/declared' );

		await run( [], [] );
		expect( ids( list() ) ).toEqual( [ 'acme/neither', 'other/owned', 'shell/own' ] );

		await run( [ SCRIPT ], [ entry ] );
		expect( ids( list() ) ).toEqual( all );
		expect( list().find( ( def ) => def.id === 'acme/declared' ) ).toEqual( theScripts );
	} );

	// `acme-script` comes first in the payload and is the last one in,
	// because it waits for `acme-first`.
	test.each( [
		[ 'one refresh', [ 'script first' ] ],
		[ 'two refreshes', [ 'script first', 'dependency first' ] ],
	] )( 'do not appear when it is deactivated while its scripts load, after %s', async ( _, orders ) => {
		const first = { handle: 'acme-first', scriptUrl: 'https://example.test/first.js' };
		const arrivals = [
			{ url: first.scriptUrl, run: () => add( 'acme/first', first.handle ) },
			{
				url: SCRIPT.scriptUrl,
				run: () => {
					add( 'acme/owned', HANDLE );
					add( 'acme/declared' );
				},
			},
		].map( ( { url, run: runScript } ) => {
			let finish = (): void => {};
			const loaded = new Promise< void >( ( resolve ) => {
				finish = () => {
					runScript();
					resolve();
				};
			} );
			return { url, loaded, finish };
		} );
		vi.spyOn( loader, 'loadVendorScript' ).mockImplementation(
			( url ) => arrivals.find( ( script ) => script.url === url )!.loaded,
		);
		const run = sync();
		const payloads = orders.map( ( order ) =>
			run( order === 'script first' ? [ SCRIPT, first ] : [ first, SCRIPT ], [ entry ] ),
		);
		payloads.push( run( [], [] ) );
		for ( const { finish } of arrivals ) {
			finish();
			await new Promise( ( resolve ) => setTimeout( resolve ) );
		}
		await Promise.all( payloads );
		expect( list() ).toEqual( [] );

		await run( [ SCRIPT, first ], [ entry ] );
		expect( ids( list() ) ).toEqual( [ 'acme/declared', 'acme/first', 'acme/owned' ] );
	} );

	test.each( [ 'after its script is in', 'while its script still loads' ] )(
		'all come back %s, also those that were there before the script',
		async ( when ) => {
			let finish = (): void => {};
			vi.spyOn( loader, 'loadVendorScript' ).mockReturnValue(
				new Promise( ( resolve ) => {
					finish = () => {
						add( 'acme/owned', HANDLE );
						resolve();
					};
				} ),
			);
			const run = sync();
			const payloads = [ run( [ SCRIPT ], [ entry ] ) ];
			// What the inline code before a script registers, for one.
			add( 'acme/declared' );
			const early = list().find( ( def ) => def.id === 'acme/declared' );
			payloads.push( run( [], [] ) );
			if ( when === 'after its script is in' ) {
				finish();
				await Promise.all( payloads );
				expect( list() ).toEqual( [] );
			}
			payloads.push( run( [ SCRIPT ], [ entry ] ) );
			if ( when === 'while its script still loads' ) {
				finish();
			}
			await Promise.all( payloads );
			expect( ids( list() ) ).toEqual( [ 'acme/declared', 'acme/owned' ] );
			expect( list() ).toContainEqual( early );
		},
	);

	describe( 'when a script ran as a dependency of another', () => {
		const other = { handle: 'other-script', scriptUrl: 'https://example.test/other.js' };
		const slow = { handle: 'slow-script', scriptUrl: 'https://example.test/slow.js' };
		let finish = (): void => {};

		// `other-script` ran before `acme-script`, and registered the id
		// that PHP declares with `acme-script`.
		beforeEach( () => {
			const slowLoaded = new Promise< void >( ( resolve ) => {
				finish = resolve;
			} );
			vi.spyOn( loader, 'loadVendorScript' ).mockImplementation( ( url ) =>
				url === slow.scriptUrl ? slowLoaded : Promise.resolve(),
			);
			add( 'acme/declared', other.handle );
		} );

		test( 'stay with their owner, also before the sync got to it', async () => {
			const run = sync();
			const arriving = run( [ SCRIPT, slow, other ], [ entry ] );
			await new Promise( ( resolve ) => setTimeout( resolve ) );
			const leaving = run( [ slow, other ], [] );
			finish();
			await Promise.all( [ arriving, leaving ] );
			expect( ids( list() ) ).toEqual( [ 'acme/declared' ] );
		} );

		test( 'leave at once, not when the last script is in', async () => {
			const run = sync();
			const arriving = run( [ SCRIPT, slow, other ], [ entry ] );
			await new Promise( ( resolve ) => setTimeout( resolve ) );
			const leaving = run( [], [] );
			expect( list() ).toEqual( [] );
			finish();
			await Promise.all( [ arriving, leaving ] );
		} );

		test( 'stay when their id passes to the next plugin in the meantime', async () => {
			const run = sync();
			const leaving = run( [ slow, SCRIPT ], [ entry ] );
			await run( [ other ], [ { ...entry, ...other, scriptHandle: other.handle } ] );
			add( 'acme/declared' );
			const theirs = list();
			finish();
			await leaving;
			expect( list() ).toEqual( theirs );
		} );

		test( 'come back with their owner alone after both left at once', async () => {
			// Two handles can name one file.
			const sameFile = { ...other, scriptUrl: SCRIPT.scriptUrl };
			add( 'acme/owned', HANDLE );
			const run = sync();
			await run( [ SCRIPT, sameFile ], [ entry ] );
			await run( [], [] );
			expect( list() ).toEqual( [] );
			await run( [ sameFile ], [] );
			expect( ids( list() ) ).toEqual( [ 'acme/declared' ] );
		} );
	} );

	test.each( [ 'on', 'off' ] )(
		'leave with their script when an update, while it is %s, no longer declares them',
		async ( state ) => {
			onScriptRun( () => add( 'acme/declared' ) );
			const run = sync();
			await run( [ SCRIPT ], [ entry ] );
			if ( state === 'off' ) {
				await run( [], [] );
			}
			await run( [ SCRIPT ], [] );
			expect( ids( list() ) ).toEqual( [ 'acme/declared' ] );
			await run( [], [] );
			expect( list() ).toEqual( [] );

			// Whoever takes the id after that is not the plugin.
			add( 'acme/declared' );
			await run( [], [] );
			expect( ids( list() ) ).toEqual( [ 'acme/declared' ] );
		},
	);

	test( 'stay when the plugin that had their id before comes and goes', async () => {
		onScriptRun( () => add( 'acme/declared' ) );
		const run = sync();
		await run( [ SCRIPT ], [ entry ] );
		await run( [], [] );

		const next = { handle: 'next-script', scriptUrl: 'https://example.test/next.js' };
		const theirs = [ { ...entry, scriptHandle: next.handle } ];
		vi.spyOn( loader, 'loadVendorScript' ).mockImplementation( async ( url ) => {
			if ( url === next.scriptUrl ) {
				add( 'acme/declared' );
			}
		} );
		await run( [ SCRIPT, next ], theirs );
		const before = list();
		await run( [ next ], theirs );
		expect( list() ).toEqual( before );
	} );

	test( 'come with the next refresh when their script could not load', async () => {
		vi.spyOn( loader, 'loadVendorScript' )
			.mockRejectedValueOnce( new Error( 'offline' ) )
			.mockImplementation( async () => add( 'acme/owned', HANDLE ) );
		const run = sync();
		await run( [ SCRIPT ], [] );
		expect( list() ).toEqual( [] );
		await run( [ SCRIPT ], [] );
		expect( ids( list() ) ).toEqual( [ 'acme/owned' ] );
	} );

	test( 'stay as they are when a refresh brings nothing new', async () => {
		onScriptRun( () => add( 'acme/declared' ) );
		const run = sync();
		await run( [ SCRIPT ], [ entry ] );
		const before = list();
		const repaint = vi.fn();
		subscribe( repaint );

		await run( [ { ...SCRIPT } ], [ { ...entry } ] );
		expect( repaint ).not.toHaveBeenCalled();
		expect( list() ).toEqual( before );
	} );
} );

describe( 'a window theme declared in PHP alone', () => {
	const red = {
		id: 'acme/red',
		label: 'Red',
		tokens: { '--os-titlebar-bg': 'red' },
		priority: 100,
		scriptUrl: '',
		scriptHandle: '',
	} satisfies DesktopWindowThemeServerEntry;

	test( 'comes with the payload, repaints once per change, and goes with it', async () => {
		const repaint = vi.fn();
		subscribeWindowThemes( repaint );
		const run = createWindowThemeRegistrySync();

		await run( [], [ red ] );
		await run( [], [ { ...red } ] );
		expect( listWindowThemes() ).toEqual( [ expect.objectContaining( { id: 'acme/red', tokens: red.tokens } ) ] );
		expect( repaint ).toHaveBeenCalledTimes( 1 );

		await run( [], [ { ...red, tokens: { '--os-titlebar-bg': 'darkred' } } ] );
		expect( listWindowThemes()[ 0 ].tokens ).toEqual( { '--os-titlebar-bg': 'darkred' } );

		await run( [], [] );
		expect( listWindowThemes() ).toEqual( [] );
		expect( repaint ).toHaveBeenCalledTimes( 3 );
	} );

	test( 'comes back when only the script that had refined it leaves', async () => {
		onScriptRun( () =>
			registerWindowTheme( { id: 'acme/red', tokens: { '--x': 'script' }, match: () => false } ),
		);
		const run = createWindowThemeRegistrySync();
		const declared = { ...red, scriptHandle: HANDLE };
		await run( [ SCRIPT ], [ declared ] );
		expect( listWindowThemes()[ 0 ].tokens ).toEqual( { '--x': 'script' } );

		await run( [], [ declared ] );
		expect( listWindowThemes()[ 0 ].tokens ).toEqual( red.tokens );
	} );

	test( 'stays when a script that replaces it arrives after its own plugin left', async () => {
		vi.spyOn( loader, 'loadVendorScript' ).mockImplementation( async () => {
			await Promise.resolve();
			registerWindowTheme( {
				id: 'acme/red',
				owner: HANDLE,
				tokens: { '--x': 'script' },
				match: everyWindow,
			} );
		} );
		const run = createWindowThemeRegistrySync();
		await Promise.all( [ run( [ SCRIPT ], [ red ] ), run( [], [ red ] ) ] );
		expect( listWindowThemes().map( ( def ) => def.tokens ) ).toEqual( [ red.tokens ] );
	} );
} );

describe( 'a plugin that is updated in the same session', () => {
	const themes = () => listWindowThemes().map( ( { id, tokens } ) => [ id, tokens[ '--x' ] ] );
	const file = ( scriptUrl: string ) => [ { handle: HANDLE, scriptUrl } ];
	const theme = ( id: string, from: string ) =>
		registerWindowTheme( { id, owner: HANDLE, tokens: { '--x': from }, match: everyWindow } );

	beforeEach( () => {
		const ran = new Set< string >();
		vi.spyOn( loader, 'loadVendorScript' ).mockImplementation( async ( url ) => {
			const [ name ] = url.split( '?' );
			if ( ! ran.has( name ) ) {
				ran.add( name );
				theme( 'acme/look', name );
				theme( `acme/only-in-${ name }`, name );
			}
		} );
	} );

	test.each( [
		[ 'off', [] ],
		[ 'on', file( 'two' ) ],
	] )( 'while it is %s: only the entries of the file it comes back with', async ( _state, payload ) => {
		const run = createWindowThemeRegistrySync();
		await run( file( 'one' ) );
		const before = themes();
		await run( payload );
		await run( [] );
		await run( file( 'two' ) );
		expect( themes() ).toEqual( [ [ 'acme/look', 'two' ], [ 'acme/only-in-two', 'two' ] ] );

		// The old version again. The document ran its file long ago.
		await run( [] );
		await run( file( 'one' ) );
		expect( themes() ).toEqual( before );
	} );

	test( 'gets its entries back when only the version of its file is new', async () => {
		const run = createWindowThemeRegistrySync();
		await run( file( 'one?ver=1' ) );
		const before = themes();
		await run( [] );
		await run( file( 'one?ver=2' ) );
		expect( themes() ).toEqual( before );

		// What it gave up itself does not return with it.
		unregisterWindowTheme( 'acme/look' );
		await run( [] );
		await run( file( 'one?ver=2' ) );
		expect( themes() ).toEqual( [ [ 'acme/only-in-one', 'one' ] ] );
	} );

	test( 'keeps what is registered again before its script is in', async () => {
		const run = createWindowThemeRegistrySync();
		await run( file( 'one' ) );
		await run( [] );
		const loading = run( file( 'one' ) );
		theme( 'acme/look', 'anew' );
		await loading;
		expect( themes() ).toContainEqual( [ 'acme/look', 'anew' ] );
	} );
} );

test( 'a plugin that replaced the close button gives the built-in back', async () => {
	registerBuiltInControls();
	const close = () => listWindowControls().find( ( def ) => def.id === 'core/close' );
	onScriptRun( () =>
		registerWindowControl( {
			id: 'core/close',
			label: 'Bye',
			icon: 'close',
			match: everyWindow,
			onClick: () => {},
		} ),
	);
	const run = createWindowControlRegistrySync();
	const declared = [
		{ id: 'core/close', label: 'Bye', icon: 'close', placement: 'controls', order: 50, ...SCRIPT, scriptHandle: HANDLE },
	] as DesktopWindowControlServerEntry[];
	// Two refreshes bring the plugin, and a third takes it away before
	// they are done: its button must not be mistaken for the built-in.
	await Promise.all( [
		run( [ SCRIPT ], declared ),
		run( [ SCRIPT ], declared ),
		run( [], [] ),
	] );
	expect( close() ).toMatchObject( { label: 'Close', core: true } );

	await run( [ SCRIPT ], declared );
	expect( close()?.label ).toBe( 'Bye' );
	await run( [], [] );
	expect( close() ).toMatchObject( { label: 'Close', core: true } );
} );

/** The registries that only a script can fill. PHP may say whose an entry is. */
const scriptOnly = [
	{
		surface: 'command',
		sync: createCommandRegistrySync,
		list: () => listCommands().map( ( { slug, label } ) => ( { id: slug, label } ) ),
		add: ( id: string, owner?: string ) =>
			registerCommand( { slug: id, owner, label: id, run: () => {} } ),
		declared: { slug: 'Acme-declared', scriptHandle: HANDLE },
	},
	{
		surface: 'settings-tab',
		sync: createSettingsTabRegistrySync,
		list: listSettingsTabs,
		add: ( id: string, owner?: string ) =>
			registerSettingsTab( { id, owner, label: id, render: () => {} } ),
		declared: { id: 'Acme-declared', scriptHandle: HANDLE },
	},
	{
		surface: 'titlebar-button',
		sync: createTitleBarButtonRegistrySync,
		list: listTitleBarButtons,
		add: ( id: string, owner?: string ) =>
			registerTitleBarButton( {
				id, owner, label: id, icon: 'close', match: everyWindow, onClick: () => {},
			} ),
	},
	{
		surface: 'window-action',
		sync: createWindowActionRegistrySync,
		list: listWindowActions,
		add: ( id: string, owner?: string ) =>
			registerWindowAction( { id, owner, label: id, onSelect: () => {} } ),
	},
	{
		surface: 'unfocus-effect',
		sync: createUnfocusEffectRegistrySync,
		list: listUnfocusEffects,
		add: ( id: string, owner?: string ) =>
			registerUnfocusEffect( { id, owner, label: id, className: id } ),
		filter: HOOKS.UNFOCUS_EFFECTS,
	},
	{
		surface: 'window-link-renderer',
		sync: createWindowLinkRendererRegistrySync,
		list: listWindowLinkRenderers,
		add: ( id: string, owner?: string ) =>
			registerWindowLinkRenderer( { id, owner, label: id, mount: () => {} } ),
		filter: HOOKS.WINDOW_LINK_RENDERERS,
	},
	{
		surface: 'dock-rail-renderer',
		sync: createDockRailRendererSync,
		list: listDockRailRenderers,
		add: ( id: string, owner?: string ) =>
			registerDockRailRenderer( { id, owner, label: id, mount: () => ( {} as never ) } ),
	},
];

describe.each( scriptOnly )( 'what a script adds as $surface', ( { surface, sync, list, add, declared } ) => {
	const create = () => sync() as ( scripts: unknown[], entries?: unknown[] ) => Promise< void >;
	const acme = () => ids( list() ).filter( ( id ) => id.startsWith( 'acme-' ) );

	test( 'goes and comes back with its plugin, every time', async () => {
		onScriptRun( () => {
			add( 'acme-owned', HANDLE );
			add( 'acme-neither' );
			if ( declared ) {
				add( 'acme-declared' );
			}
		} );
		const run = create();
		const entries = declared ? [ declared ] : undefined;

		await run( [ SCRIPT ], entries );
		const all = acme();
		expect( all ).toHaveLength( declared ? 3 : 2 );
		for ( let i = 0; i < 2; i++ ) {
			await run( [], declared && [] );
			expect( acme() ).toEqual( [ 'acme-neither' ] );
			await run( [ SCRIPT ], entries );
			expect( acme() ).toEqual( all );
		}
	} );

	test( 'does not take away what somebody else put in its place', async () => {
		onScriptRun( () => add( 'acme-owned', HANDLE ) );
		const run = create();
		await run( [ SCRIPT ] );
		await run( [] );
		await run( [ SCRIPT ] );
		add( 'acme-owned' );
		await run( [] );
		expect( acme() ).toContain( 'acme-owned' );
	} );

	test( 'reports a script that could not load', async () => {
		vi.spyOn( loader, 'loadVendorScript' ).mockRejectedValue( new Error( 'offline' ) );
		const errors: unknown[] = [];
		addAction( HOOKS.SHELL_ERROR, 'test', ( error ) => errors.push( error ) );
		await create()( [ SCRIPT ] );
		expect( errors ).toEqual( [
			expect.objectContaining( { scope: `${ surface }-script-load`, handle: HANDLE } ),
		] );
	} );
} );

test.each( scriptOnly.filter( ( { filter } ) => filter ) )(
	'a filter on the list does not reach what is kept of a $surface',
	async ( { sync, list, add, filter } ) => {
		const own = [ 'acme-hidden', 'acme-renamed', 'acme-shown' ];
		addFilter( filter!, 'test', ( entries ) =>
			( entries as Array< { id: string; label: string } > ).flatMap( ( entry ) => {
				if ( entry.id === 'acme-renamed' ) {
					entry.id = 'acme-other';
				}
				return entry.id === 'acme-hidden' ? [] : { ...entry, label: `${ entry.label }!` };
			} ),
		);
		onScriptRun( () => own.forEach( ( id ) => add( id, HANDLE ) ) );
		const run = sync();
		await run( [ SCRIPT ] );
		expect( ids( list() ) ).toContain( 'acme-other' );
		await run( [] );
		await run( [ SCRIPT ] );
		expect( list().find( ( { id } ) => id === 'acme-shown' )?.label ).toBe( 'acme-shown!' );

		// Gone from the registry too, not only from the filtered list.
		await run( [] );
		removeFilter( filter!, 'test' );
		expect( ids( list() ).filter( ( id ) => [ ...own, 'acme-other' ].includes( id ) ) ).toEqual( [] );
	},
);
