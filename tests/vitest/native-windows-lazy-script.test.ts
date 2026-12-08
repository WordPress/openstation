/**
 * A native window's bundle loads when the window opens, not when the
 * shell boots.
 *
 * The registry sync used to `await ensureScript( entry )` for every
 * entry it registered a tile for, which meant every window bundle in
 * the install — WP Explorer at 333 KB, Posts at 329 KB, Plugins at
 * 205 KB — downloaded and parsed on every admin page, whether or not
 * the user ever opened any of them. The shell reads a window's render
 * callback off `window.openStationNativeWindows[ id ]` at open time,
 * so none of that had to happen at boot.
 *
 * What these tests pin:
 *
 *   - Sync registers the tile without fetching the bundle.
 *   - The first open fetches it, and reads the render callback
 *     AFTERWARDS (a bundle that publishes its callback on load is
 *     the normal case, and reading before the load would find
 *     nothing).
 *   - Companion bundles land first, in declaration order.
 *   - `preloadScript` is the escape hatch for a bundle with a
 *     boot-time job.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Dock } from '../../src/dock';
import {
	createNativeWindowSync,
	hydrateServerEntries,
} from '../../src/native-windows';
import * as vendorLoader from '../../src/wallpapers/vendor-loader';
import { clearHooksStub, installHooksStub } from './helpers/hooks-stub';
import { __resetNativeWindowGeometryForTests } from '../../src/window-manager/native-window-geometry';
import type { WindowManager } from '../../src/window-manager';
import type { NativeWindowServerEntry } from '../../src/types';

interface Harness {
	dockEl: HTMLElement;
	desktopArea: HTMLElement;
	dock: Dock;
	manager: WindowManager;
	managerOpen: ReturnType< typeof vi.fn >;
}

function setupHarness(): Harness {
	document.body.innerHTML = '';
	const desktopArea = document.createElement( 'div' );
	desktopArea.id = 'os-area';
	const dockEl = document.createElement( 'div' );
	dockEl.id = 'os-dock';
	document.body.append( desktopArea, dockEl );

	const managerOpen = vi.fn();
	const manager = {
		open: managerOpen,
		openNew: managerOpen,
		getById: () => null,
		getByBaseIdOnActiveDesktop: () => undefined,
		getFocused: () => null,
		getAll: () => [],
		getCount: () => 0,
		getActiveDesktopId: () => 'desktop-1',
	} as unknown as WindowManager;

	const dock = new Dock( dockEl, manager, [], '/wp-admin/', 'bottom' );

	return { dockEl, desktopArea, dock, manager, managerOpen };
}

function depsFromHarness( h: Harness ) {
	return {
		manager: h.manager,
		appendSystemTile: ( item: Parameters< Dock[ 'appendSystemItem' ] >[ 0 ] ) =>
			h.dock.appendSystemItem( item ),
		removeSystemTile: ( id: string ) => h.dock.removeSystemItem( id ),
		desktopArea: h.desktopArea,
	};
}

function entry(
	id: string,
	overrides: Partial< NativeWindowServerEntry > = {},
): NativeWindowServerEntry {
	return {
		id,
		title: id,
		icon: 'dashicons-admin-generic',
		placement: 'dock',
		width: 520,
		height: 400,
		minWidth: 280,
		minHeight: 220,
		autofocus: false,
		templateId: `os-native-window-${ id }`,
		templateHtml: `<div data-id="${ id }">${ id }</div>`,
		scriptUrl: `https://example.test/${ id }.js`,
		scriptHandle: id,
		ownerHandle: id,
		tabs: [],
		...overrides,
	};
}

/** Put the `<template>` the render path clones into the document. */
function installTemplate( e: NativeWindowServerEntry ): void {
	const tpl = document.createElement( 'template' );
	tpl.id = e.templateId;
	tpl.innerHTML = e.templateHtml;
	document.body.appendChild( tpl );
}

/** Run the render callback `manager.open` was handed. */
async function runRender(
	managerOpen: ReturnType< typeof vi.fn >,
	call = 0,
): Promise< void > {
	const config = managerOpen.mock.calls[ call ][ 0 ];
	const body = document.createElement( 'div' );
	document.body.appendChild( body );
	await config.render( body );
}

describe( 'native-windows — deferred bundle loading', () => {
	let loaded: string[];

	beforeEach( () => {
		installHooksStub();
		__resetNativeWindowGeometryForTests();
		loaded = [];
		vi.spyOn( vendorLoader, 'loadVendorScript' ).mockImplementation(
			async ( url: string ) => {
				loaded.push( url );
			},
		);
		(
			window as unknown as { openStationNativeWindows?: unknown }
		).openStationNativeWindows = {};
	} );

	afterEach( () => {
		clearHooksStub();
		__resetNativeWindowGeometryForTests();
		vi.restoreAllMocks();
		document.body.innerHTML = '';
		delete ( window as unknown as { openStationNativeWindows?: unknown } )
			.openStationNativeWindows;
	} );

	test( 'sync registers the tile without fetching the bundle', async () => {
		const h = setupHarness();
		const { sync } = createNativeWindowSync( depsFromHarness( h ) );

		await sync( [ entry( 'calculator' ) ] );

		expect( h.dock.hasItems() ).toBe( true );
		expect( loaded ).toEqual( [] );
	} );

	test( 'placement:none entries stay unloaded too', async () => {
		const h = setupHarness();
		const { sync } = createNativeWindowSync( depsFromHarness( h ) );

		await sync( [ entry( 'headless', { placement: 'none' } ) ] );

		expect( loaded ).toEqual( [] );
	} );

	test( 'preloadScript opts a bundle back into the boot load', async () => {
		const h = setupHarness();
		const { sync } = createNativeWindowSync( depsFromHarness( h ) );

		await sync( [ entry( 'badge-poller', { preloadScript: true } ) ] );

		expect( loaded ).toEqual( [ 'https://example.test/badge-poller.js' ] );
	} );

	test( 'the first open fetches the bundle and reads the callback after it lands', async () => {
		const h = setupHarness();
		const e = entry( 'calculator' );
		installTemplate( e );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ e ] );

		const render = vi.fn();
		// The bundle publishes its render callback as a load side
		// effect — mirror that, so a shell that read the registry
		// before loading would see `undefined` and never call it.
		vi.mocked( vendorLoader.loadVendorScript ).mockImplementation(
			async ( url: string ) => {
				loaded.push( url );
				(
					window as unknown as {
						openStationNativeWindows: Record< string, unknown >;
					}
				).openStationNativeWindows.calculator = render;
			},
		);

		expect( openById( 'calculator' ) ).toBe( true );
		await runRender( h.managerOpen );

		expect( loaded ).toEqual( [ 'https://example.test/calculator.js' ] );
		expect( render ).toHaveBeenCalledTimes( 1 );
	} );

	test( 'a restored instance keeps its saved id while its bundle loads lazily', async () => {
		const h = setupHarness();
		const e = entry( 'fleet-site' );
		installTemplate( e );
		const { sync, restoreById } = createNativeWindowSync(
			depsFromHarness( h ),
		);
		await sync( [ e ] );

		const render = vi.fn();
		vi.mocked( vendorLoader.loadVendorScript ).mockImplementation(
			async ( url: string ) => {
				loaded.push( url );
				(
					window as unknown as {
						openStationNativeWindows: Record< string, unknown >;
					}
				).openStationNativeWindows[ 'fleet-site' ] = render;
			},
		);

		expect(
			restoreById( 'fleet-site-3', 'fleet-site', {
				params: { site: 'charlie' },
			} ),
		).toBe( true );
		await runRender( h.managerOpen );

		expect( h.managerOpen.mock.calls[ 0 ][ 0 ] ).toEqual(
			expect.objectContaining( {
				id: 'fleet-site-3',
				baseId: 'fleet-site',
				params: { site: 'charlie' },
			} ),
		);
		expect( loaded ).toEqual( [ 'https://example.test/fleet-site.js' ] );
		expect( render ).toHaveBeenCalledTimes( 1 );
	} );

	test( 'a restored multi-tab window loads the tags its tab wrap is made of', async () => {
		// PHP wraps a multi-tab window's panes in `<os-stack>` and
		// `<os-tabpanel>`, two tags only the component kit registers.
		// On a reload nothing has loaded the kit yet, so the shell's
		// own markup must ask for it.
		expect( customElements.get( 'os-stack' ) ).toBeUndefined();
		expect( customElements.get( 'os-tabpanel' ) ).toBeUndefined();
		( window as unknown as { openStationConfig?: unknown } ).openStationConfig = {
			componentsBundleUrl: 'https://example.test/os-components.js',
		};
		const h = setupHarness();
		const e = entry( 'tabbed', {
			templateHtml:
				'<os-stack gap="12" padding="16">' +
				'<os-tabpanel for="main"><p>main</p></os-tabpanel>' +
				'<os-tabpanel for="extra" hidden><p>extra</p></os-tabpanel>' +
				'</os-stack>',
			tabs: [
				{ value: 'main', label: 'Main', isMain: true },
				{ value: 'extra', label: 'Extra', isMain: false },
			] as NativeWindowServerEntry[ 'tabs' ],
		} );
		installTemplate( e );
		const { sync, restoreById } = createNativeWindowSync(
			depsFromHarness( h ),
		);
		await sync( [ e ] );

		restoreById( 'tabbed', 'tabbed', {} );
		await runRender( h.managerOpen );

		const kit = document.head.querySelector< HTMLScriptElement >(
			'script[data-os-components="1"]',
		);
		const src = kit?.src;
		kit?.remove();
		delete ( window as unknown as { openStationConfig?: unknown } ).openStationConfig;
		expect( src ).toBe( 'https://example.test/os-components.js' );
	} );

	test( 'the second open reuses the loaded bundle', async () => {
		const h = setupHarness();
		const e = entry( 'calculator' );
		installTemplate( e );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ e ] );

		openById( 'calculator' );
		await runRender( h.managerOpen, 0 );
		openById( 'calculator' );
		await runRender( h.managerOpen, 1 );

		expect( loaded ).toEqual( [ 'https://example.test/calculator.js' ] );
	} );

	test( 'two opens in the same tick share one load', async () => {
		const h = setupHarness();
		const e = entry( 'calculator' );
		installTemplate( e );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ e ] );

		openById( 'calculator' );
		openById( 'calculator' );
		await Promise.all( [
			runRender( h.managerOpen, 0 ),
			runRender( h.managerOpen, 1 ),
		] );

		expect( loaded ).toEqual( [ 'https://example.test/calculator.js' ] );
	} );

	test( 'companions load first, in declaration order', async () => {
		const h = setupHarness();
		const e = entry( 'explorer', {
			companionScripts: [
				{
					scriptUrl: 'https://example.test/woo.js',
					scriptHandle: 'woo',
				},
				{
					scriptUrl: 'https://example.test/extra.js',
					scriptHandle: 'extra',
				},
			],
		} );
		installTemplate( e );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ e ] );

		expect( loaded ).toEqual( [] );

		openById( 'explorer' );
		await runRender( h.managerOpen );

		expect( loaded ).toEqual( [
			'https://example.test/woo.js',
			'https://example.test/extra.js',
			'https://example.test/explorer.js',
		] );
	} );

	test( 'loadScriptById brings a bundle in without opening its window', async () => {
		const h = setupHarness();
		const e = entry( 'explorer' );
		const { sync, loadScriptById } = createNativeWindowSync(
			depsFromHarness( h ),
		);
		await sync( [ e ] );

		await expect( loadScriptById( 'explorer' ) ).resolves.toBe( true );

		expect( loaded ).toEqual( [ 'https://example.test/explorer.js' ] );
		expect( h.managerOpen ).not.toHaveBeenCalled();
	} );

	test( 'loadScriptById on an unregistered id resolves false', async () => {
		const h = setupHarness();
		const { sync, loadScriptById } = createNativeWindowSync(
			depsFromHarness( h ),
		);
		await sync( [] );

		await expect( loadScriptById( 'nope' ) ).resolves.toBe( false );
		expect( loaded ).toEqual( [] );
	} );

	test( 'a window with no bundle still renders its template', async () => {
		const h = setupHarness();
		const e = entry( 'declarative', { scriptUrl: '', scriptHandle: '' } );
		installTemplate( e );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ e ] );

		openById( 'declarative' );
		const config = h.managerOpen.mock.calls[ 0 ][ 0 ];
		const body = document.createElement( 'div' );
		await config.render( body );

		expect( loaded ).toEqual( [] );
		expect( body.querySelector( '[data-id="declarative"]' ) ).not.toBeNull();
	} );

	// ----------------------------------------------------------
	// Wire-format hydration — entries reference handles, the
	// script data lives once per handle in a sibling map
	// ----------------------------------------------------------

	test( 'hydration joins entry, companions and tabs with the handle map', async () => {
		const wire = {
			...entry( 'explorer' ),
			scriptUrl: undefined,
			scriptHandle: 'os-explorer',
			companionScripts: [ 'os-woo', 'never-resolved' ],
			tabs: [
				{
					value: 'scoreboard',
					label: 'Scores',
					isMain: false,
					scriptHandle: 'os-scores',
				},
			],
		} as unknown as Parameters< typeof hydrateServerEntries >[ 0 ][ 0 ];

		const [ hydrated ] = hydrateServerEntries( [ wire ], {
			'os-explorer': {
				url: 'https://example.test/explorer.js',
				l10n: [ 'window.openStationWindowConfig={};' ],
			},
			'os-woo': {
				url: 'https://example.test/woo.js',
				before: [ 'window.openStationWooConfig={};' ],
			},
			'os-scores': { url: 'https://example.test/scores.js' },
		} );

		expect( hydrated.scriptUrl ).toBe( 'https://example.test/explorer.js' );
		expect( hydrated.scriptL10n ).toEqual( [
			'window.openStationWindowConfig={};',
		] );
		expect( hydrated.companionScripts ).toEqual( [
			{
				scriptUrl: 'https://example.test/woo.js',
				scriptHandle: 'os-woo',
				scriptBefore: [ 'window.openStationWooConfig={};' ],
				scriptAfter: undefined,
				scriptL10n: undefined,
				scriptTranslations: undefined,
			},
		] );
		expect( hydrated.tabs?.[ 0 ].scriptUrl ).toBe(
			'https://example.test/scores.js',
		);
	} );

	test( 'hydration resolves a handle\'s dependency closure out of the same map', async () => {
		const wire = {
			...entry( 'forms' ),
			scriptUrl: undefined,
			scriptHandle: 'forms-builder',
			companionScripts: [ 'forms-extra' ],
			tabs: [
				{ value: 'entries', label: 'Entries', isMain: false, scriptHandle: 'forms-entries' },
			],
		} as unknown as Parameters< typeof hydrateServerEntries >[ 0 ][ 0 ];

		const [ hydrated ] = hydrateServerEntries( [ wire ], {
			'forms-builder': {
				url: 'https://example.test/builder.js',
				deps: [ 'wp-hooks', 'forms-config', 'never-in-map' ],
			},
			'forms-extra': {
				url: 'https://example.test/extra.js',
				deps: [ 'forms-config' ],
			},
			'forms-entries': {
				url: 'https://example.test/entries.js',
				deps: [ 'forms-config' ],
			},
			'wp-hooks': { url: 'https://example.test/hooks.js' },
			// The alias: nothing to fetch, its config to replay.
			'forms-config': { url: '', before: [ 'window.allTerrainForms={};' ] },
		} );

		expect( hydrated.scriptDeps ).toEqual( [
			{
				handle: 'wp-hooks',
				url: 'https://example.test/hooks.js',
				before: undefined,
				after: undefined,
				l10n: undefined,
				translations: undefined,
			},
			{
				handle: 'forms-config',
				url: '',
				before: [ 'window.allTerrainForms={};' ],
				after: undefined,
				l10n: undefined,
				translations: undefined,
			},
		] );
		expect( hydrated.companionScripts?.[ 0 ].scriptDeps?.map( ( d ) => d.handle ) ).toEqual( [
			'forms-config',
		] );
		expect( hydrated.tabs?.[ 0 ].scriptDeps?.map( ( d ) => d.handle ) ).toEqual( [
			'forms-config',
		] );
	} );

	test( 'a handle without a closure hydrates with no deps at all', async () => {
		const wire = {
			...entry( 'plain' ),
			scriptUrl: undefined,
			scriptHandle: 'plain-bundle',
		} as unknown as Parameters< typeof hydrateServerEntries >[ 0 ][ 0 ];

		const [ hydrated ] = hydrateServerEntries( [ wire ], {
			'plain-bundle': { url: 'https://example.test/plain.js', deps: [] },
		} );

		expect( hydrated.scriptDeps ).toBeUndefined();
	} );

	test( 'the loader is handed the closure with the bundle', async () => {
		const h = setupHarness();
		const deps = [
			{ handle: 'forms-config', url: '', before: [ 'window.allTerrainForms={};' ] },
		];
		const e = entry( 'deps-window', { scriptDeps: deps } );
		installTemplate( e );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ e ] );

		let extras: unknown;
		vi.mocked( vendorLoader.loadVendorScript ).mockImplementation(
			async ( url: string, x?: unknown ) => {
				loaded.push( url );
				extras = x;
			},
		);
		openById( 'deps-window' );
		await runRender( h.managerOpen );

		expect( loaded ).toEqual( [ 'https://example.test/deps-window.js' ] );
		expect( ( extras as { deps?: unknown } ).deps ).toEqual( deps );
	} );

	test( 'hydration passes old-format inline entries through untouched', async () => {
		const inline = entry( 'legacy', {
			scriptL10n: [ 'window.legacy=1;' ],
			companionScripts: [
				{ scriptUrl: 'https://example.test/companion.js', scriptHandle: 'c' },
			],
		} );

		const [ hydrated ] = hydrateServerEntries( [ inline ], undefined );

		expect( hydrated.scriptUrl ).toBe( 'https://example.test/legacy.js' );
		expect( hydrated.scriptL10n ).toEqual( [ 'window.legacy=1;' ] );
		expect( hydrated.companionScripts ).toEqual(
			inline.companionScripts,
		);
	} );

	test( 'a hydrated shared handle delivers every sibling config on one load', async () => {
		const h = setupHarness();
		const shared = {
			url: 'https://example.test/shared.js',
			l10n: [
				'window.openStationWindowConfig={posts:1};',
				'window.openStationWindowConfig={pages:1};',
			],
		};
		const [ posts, pages ] = hydrateServerEntries(
			[
				{ ...entry( 'posts' ), scriptUrl: undefined, scriptHandle: 'demo-shared' },
				{ ...entry( 'pages' ), scriptUrl: undefined, scriptHandle: 'demo-shared' },
			] as unknown as Parameters< typeof hydrateServerEntries >[ 0 ],
			{ 'demo-shared': shared },
		);
		installTemplate( posts );
		installTemplate( pages );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ posts, pages ] );

		let extras: unknown;
		vi.mocked( vendorLoader.loadVendorScript ).mockImplementation(
			async ( url: string, e?: unknown ) => {
				loaded.push( url );
				extras = e;
			},
		);

		openById( 'pages' );
		await runRender( h.managerOpen );

		expect( loaded ).toEqual( [ 'https://example.test/shared.js' ] );
		// Whichever window loads the bundle carries the whole
		// handle's config set — the sibling never needs a second copy.
		expect(
			( extras as { l10n?: string[] } ).l10n,
		).toEqual( shared.l10n );
	} );

	// ----------------------------------------------------------
	// Shared bundles — per-entry data must survive the URL dedupe
	// ----------------------------------------------------------

	test( 'a window sharing an already-loaded bundle still gets its own inline data', async () => {
		const inject = vi
			.spyOn( vendorLoader, 'injectInlineScript' )
			.mockImplementation( () => {} );

		const h = setupHarness();
		const posts = entry( 'posts', {
			scriptUrl: 'https://example.test/shared.js',
			scriptL10n: [ 'window.openStationWindowConfig={posts:1};' ],
		} );
		const pages = entry( 'pages', {
			scriptUrl: 'https://example.test/shared.js',
			scriptL10n: [ 'window.openStationWindowConfig={pages:1};' ],
		} );
		installTemplate( posts );
		installTemplate( pages );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ posts, pages ] );

		openById( 'posts' );
		await runRender( h.managerOpen, 0 );
		// The first open carried its own extras through the (mocked)
		// loadVendorScript — the late injector stays untouched.
		expect( loaded ).toEqual( [ 'https://example.test/shared.js' ] );
		expect( inject ).not.toHaveBeenCalled();

		openById( 'pages' );
		await runRender( h.managerOpen, 1 );
		// No second fetch — but the sibling's config assignment lands.
		expect( loaded ).toEqual( [ 'https://example.test/shared.js' ] );
		expect( inject ).toHaveBeenCalledWith(
			'window.openStationWindowConfig={pages:1};',
		);

		// A repeat open must not double-inject.
		const calls = inject.mock.calls.length;
		openById( 'pages' );
		await runRender( h.managerOpen, 2 );
		expect( inject.mock.calls.length ).toBe( calls );
	} );

	test( 'a replay adds missing configs but keeps the objects already in the tab', async () => {
		vi.spyOn( vendorLoader, 'injectInlineScript' ).mockImplementation(
			// eslint-disable-next-line no-new-func -- runs the test's own blob.
			( code: string ) => new Function( code )(),
		);
		const blob =
			'window.openStationWindowConfig=window.openStationWindowConfig||{};' +
			'window.openStationWindowConfig.posts={restNonce:"page-load"};' +
			'window.openStationWindowConfig.pages={restNonce:"page-load"};';
		const h = setupHarness();
		const posts = entry( 'posts', {
			scriptUrl: 'https://example.test/shared.js',
			scriptAfter: [ blob ],
		} );
		const pages = entry( 'pages', {
			scriptUrl: 'https://example.test/shared.js',
			scriptAfter: [ blob ],
		} );
		installTemplate( posts );
		installTemplate( pages );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ posts, pages ] );

		openById( 'posts' );
		await runRender( h.managerOpen, 0 );
		// The open session holds this object, and Heartbeat has since
		// refreshed its nonce in place.
		const held = { restNonce: 'refreshed' };
		const globals = window as unknown as {
			openStationWindowConfig?: Record< string, unknown >;
		};
		globals.openStationWindowConfig = { posts: held };

		openById( 'pages' );
		await runRender( h.managerOpen, 1 );

		expect( globals.openStationWindowConfig?.posts ).toBe( held );
		expect( held.restNonce ).toBe( 'refreshed' );
		expect( globals.openStationWindowConfig?.pages ).toEqual( {
			restNonce: 'page-load',
		} );
		delete globals.openStationWindowConfig;
	} );

	test( 'a late App Framework window refreshes its registry before first render', async () => {
		const h = setupHarness();
		const first = entry( 'first-app', {
			scriptUrl: 'https://example.test/app-runtime.js',
		} );
		const late = entry( 'late-app', {
			scriptUrl: 'https://example.test/app-runtime.js',
			scriptL10n: [ 'window.openStationWindowConfig["late-app"]={osApp:true};' ],
		} );
		installTemplate( first );
		installTemplate( late );

		const globals = window as unknown as {
			openStationNativeWindows: Record< string, ReturnType< typeof vi.fn > >;
			openStationWindowConfig: Record< string, { osApp?: boolean } >;
		};
		globals.openStationWindowConfig = {};
		const inject = vi
			.spyOn( vendorLoader, 'injectInlineScript' )
			.mockImplementation( ( code: string ) => {
				expect( code ).toContain( 'late-app' );
				globals.openStationWindowConfig[ 'late-app' ] = { osApp: true };
			} );
		const registry = globals.openStationNativeWindows;
		registry[ 'first-app' ] = vi.fn();
		const lateRender = vi.fn();
		const refresh = vi.fn( () => {
			if ( globals.openStationWindowConfig[ 'late-app' ]?.osApp === true ) {
				registry[ 'late-app' ] = lateRender;
			}
		} );
		( window.wp as unknown as { os: { apps: { refresh: () => void } } } ).os = {
			apps: { refresh },
		};

		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ first ] );
		openById( 'first-app' );
		await runRender( h.managerOpen, 0 );

		await sync( [ first, late ] );
		openById( 'late-app' );
		await runRender( h.managerOpen, 1 );

		expect( loaded ).toEqual( [ 'https://example.test/app-runtime.js' ] );
		expect( inject ).toHaveBeenCalledTimes( 1 );
		expect( refresh ).toHaveBeenCalled();
		expect( lateRender ).toHaveBeenCalledTimes( 1 );
	} );

	test( 'concurrent opens of two windows sharing a bundle both get their data', async () => {
		const inject = vi
			.spyOn( vendorLoader, 'injectInlineScript' )
			.mockImplementation( () => {} );

		const h = setupHarness();
		const posts = entry( 'posts', {
			scriptUrl: 'https://example.test/shared.js',
			scriptL10n: [ 'window.openStationWindowConfig={posts:1};' ],
		} );
		const pages = entry( 'pages', {
			scriptUrl: 'https://example.test/shared.js',
			scriptL10n: [ 'window.openStationWindowConfig={pages:1};' ],
		} );
		installTemplate( posts );
		installTemplate( pages );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ posts, pages ] );

		openById( 'posts' );
		openById( 'pages' );
		await Promise.all( [
			runRender( h.managerOpen, 0 ),
			runRender( h.managerOpen, 1 ),
		] );

		expect( loaded ).toEqual( [ 'https://example.test/shared.js' ] );
		expect( inject ).toHaveBeenCalledWith(
			'window.openStationWindowConfig={pages:1};',
		);
	} );

	// ----------------------------------------------------------
	// Companion styles (`styles` arg → payload `companionStyles`)
	// ----------------------------------------------------------

	// `document.head` survives the afterEach body reset, so every
	// test uses its own stylesheet URL — a link left by one test must
	// not satisfy (or break) the next test's assertions.
	const cssLinks = ( url: string ) =>
		document.head.querySelectorAll( `link[rel="stylesheet"][href="${ url }"]` );

	test( 'sync does NOT inject a companion stylesheet', async () => {
		const url = 'https://example.test/companion-lazy.css';
		const h = setupHarness();
		const e = entry( 'explorer', {
			companionStyles: [ { styleUrl: url, styleHandle: 'woo-css' } ],
		} );
		const { sync } = createNativeWindowSync( depsFromHarness( h ) );

		await sync( [ e ] );

		expect( cssLinks( url ) ).toHaveLength( 0 );
	} );

	test( 'the first open injects companion styles, after the window\'s own', async () => {
		const url = 'https://example.test/companion-order.css';
		const h = setupHarness();
		const e = entry( 'explorer', {
			styleUrl: 'https://example.test/explorer-own.css',
			styleHandle: 'explorer-css',
			companionStyles: [
				{
					styleUrl: url,
					styleHandle: 'woo-css',
					styleInline: [ '.os-woo{color:red}' ],
				},
			],
		} );
		installTemplate( e );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ e ] );

		openById( 'explorer' );
		await runRender( h.managerOpen );

		const links = Array.from(
			document.head.querySelectorAll< HTMLLinkElement >(
				'link[rel="stylesheet"]',
			),
		).map( ( l ) => l.href );
		// The window's own style landed at sync, the companion at
		// open — appended later, so its equal-specificity overrides
		// win by source order.
		expect(
			links.indexOf( 'https://example.test/explorer-own.css' ),
		).toBeGreaterThanOrEqual( 0 );
		expect(
			links.indexOf( 'https://example.test/explorer-own.css' ),
		).toBeLessThan( links.indexOf( url ) );
		// Inline blobs replay as a <style> carrying the handle.
		const inline = document.head.querySelector< HTMLStyleElement >(
			'style[data-os-style-handle="woo-css"]',
		);
		expect( inline?.textContent ).toBe( '.os-woo{color:red}' );
	} );

	test( 'two windows sharing a companion stylesheet inject it once', async () => {
		const url = 'https://example.test/companion-shared.css';
		const h = setupHarness();
		const explorer = entry( 'explorer', {
			companionStyles: [ { styleUrl: url, styleHandle: 'woo-css' } ],
		} );
		const customer = entry( 'customer', {
			companionStyles: [ { styleUrl: url, styleHandle: 'woo-css' } ],
		} );
		installTemplate( explorer );
		installTemplate( customer );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ explorer, customer ] );

		openById( 'explorer' );
		await runRender( h.managerOpen, 0 );
		openById( 'customer' );
		await runRender( h.managerOpen, 1 );

		expect( cssLinks( url ) ).toHaveLength( 1 );
	} );

	test( 'preloadScript brings companion styles in at sync too', async () => {
		const url = 'https://example.test/companion-preload.css';
		const h = setupHarness();
		const e = entry( 'badge-poller', {
			preloadScript: true,
			companionStyles: [ { styleUrl: url, styleHandle: 'woo-css' } ],
		} );
		const { sync } = createNativeWindowSync( depsFromHarness( h ) );

		await sync( [ e ] );

		expect( cssLinks( url ) ).toHaveLength( 1 );
	} );

	test( 'a server-printed companion link is detected, not duplicated', async () => {
		const url = 'https://example.test/companion-printed.css';
		const h = setupHarness();
		const printed = document.createElement( 'link' );
		printed.rel = 'stylesheet';
		printed.href = url;
		document.head.appendChild( printed );

		const e = entry( 'explorer', {
			companionStyles: [ { styleUrl: url, styleHandle: 'woo-css' } ],
		} );
		installTemplate( e );
		const { sync, openById } = createNativeWindowSync( depsFromHarness( h ) );
		await sync( [ e ] );

		openById( 'explorer' );
		await runRender( h.managerOpen );

		expect( cssLinks( url ) ).toHaveLength( 1 );
	} );
} );
