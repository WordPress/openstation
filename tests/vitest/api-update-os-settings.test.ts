/**
 * The members of `wp.os` that `src/api/facade.ts` implements itself,
 * against what `docs/javascript-reference.md` says about them.
 *
 * Most of the file is `wp.os.updateOsSettings()` / `resetOsSettings()`,
 * the public write path, which is the Preferences app's own write path.
 * Every `OsSettingsState` key is accepted and coerced by the same
 * sanitizer that reads user meta, with the CURRENT value as the
 * fallback: an invalid field is ignored, an unknown key never lands,
 * the seeded-theme ledger stays shell-owned. Presentation keys apply
 * as well as save; activating a theme seeds its recommendations once.
 */
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from 'vitest';
import { installHooksStub, type FakeWpHooks } from './helpers/hooks-stub';
import { OsSettings } from '../../src/settings';
import {
	listSettingsTabs,
	subscribeSettingsTabs,
} from '../../src/settings/registry';
import { createSettingsTabRegistrySync } from '../../src/settings/server-sync';
import { get as getWallpaper } from '../../src/wallpapers/registry';
import { registerBuiltInControls } from '../../src/window-chrome/controls/built-ins';
import { WindowManager } from '../../src/window-manager';
import type { Window as DesktopWindow } from '../../src/window';
import type { WallpaperLayer } from '../../src/wallpapers/layer';
import type { BuildPublicApiDeps } from '../../src/api/facade';

type BuildPublicApi = typeof import( '../../src/api/facade' )[ 'buildPublicApi' ];
type InstallPublicApi = typeof import( '../../src/api/facade' )[ 'installPublicApi' ];

// The facade's import graph registers hooks at module-evaluation
// time, so the hooks stub has to exist BEFORE the module is pulled
// in — hence the dynamic import.
let buildPublicApi: BuildPublicApi;
let installPublicApi: InstallPublicApi;

interface Harness {
	api: ReturnType< BuildPublicApi >;
	store: OsSettings;
	save: ReturnType< typeof vi.fn >;
	apply: ReturnType< typeof vi.fn >;
}

function harness( deps: Record< string, unknown > = {} ): Harness {
	const store = new OsSettings( { apply: vi.fn() } as unknown as WallpaperLayer );
	const save = vi.spyOn( store, 'save' ).mockImplementation( () => undefined );
	const apply = vi.spyOn( store, 'apply' ).mockImplementation( () => undefined );
	// The settings members only reach `osSettings`; a test about another
	// member passes the part of the dependency bag that member reads.
	const api = buildPublicApi( {
		osSettings: store,
		manager: {},
		dock: null,
		layoutDispatcher: null,
		config: {},
		...deps,
	} as unknown as BuildPublicApiDeps );
	return { api, store, save, apply };
}

let h: Harness;
let hooks: FakeWpHooks;

beforeAll( async () => {
	installHooksStub();
	( { buildPublicApi, installPublicApi } = await import( '../../src/api/facade' ) );
} );

beforeEach( () => {
	hooks = installHooksStub();
	window.localStorage.clear();
	h = harness();
} );

describe( 'updateOsSettings — writers', () => {
	test( 'site-wide performance defaults are on', () => {
		expect( h.store.state.windowPrewarmEnabled ).toBe( true );
		expect( h.store.state.adminAssetCacheEnabled ).toBe( true );
	} );

	test( 'per-user writes and reset preserve site-wide performance opt-outs', () => {
		h.store.state.windowPrewarmEnabled = false;
		h.store.state.adminAssetCacheEnabled = false;
		h.api.updateOsSettings( { windowPrewarmEnabled: true, adminAssetCacheEnabled: true } );
		expect( h.store.state.windowPrewarmEnabled ).toBe( false );
		expect( h.store.state.adminAssetCacheEnabled ).toBe( false );
		h.api.resetOsSettings();
		expect( h.store.state.windowPrewarmEnabled ).toBe( false );
		expect( h.store.state.adminAssetCacheEnabled ).toBe( false );
	} );

	test( 'writes desktopTheme, and treats "" as a real value', () => {
		h.api.updateOsSettings( { desktopTheme: 'acme-neon' } );
		expect( h.store.state.desktopTheme ).toBe( 'acme-neon' );
		h.api.updateOsSettings( { desktopTheme: '' } );
		expect( h.store.state.desktopTheme ).toBe( '' );
	} );

	test( 'writes unfocusEffect', () => {
		h.api.updateOsSettings( { unfocusEffect: 'none' } );
		expect( h.store.state.unfocusEffect ).toBe( 'none' );
	} );

	test( 'writes windowRadius', () => {
		h.api.updateOsSettings( { windowRadius: 'round' } );
		expect( h.store.state.windowRadius ).toBe( 'round' );
	} );

	test( 'writes the keys only the Preferences window used to reach', () => {
		h.api.updateOsSettings( {
			customAccent: '#123456',
			customGradient: { from: '#000000', to: '#ffffff', angle: 90 },
			customImage: { id: 7, url: 'https://example.test/wall.jpg' },
			wallpaperSettings: { snow: { wind: 3 } },
			libraryHdOnly: false,
			heartbeatRate: 30,
			confirmCloseAllWindows: false,
			mioEnabled: true,
			mioApiEnabled: false,
		} );
		expect( h.store.state.customAccent ).toBe( '#123456' );
		expect( h.store.state.customGradient ).toEqual( { from: '#000000', to: '#ffffff', angle: 90 } );
		expect( h.store.state.customImage ).toEqual( { id: 7, url: 'https://example.test/wall.jpg' } );
		expect( h.store.state.wallpaperSettings ).toEqual( { snow: { wind: 3 } } );
		expect( h.store.state.libraryHdOnly ).toBe( false );
		expect( h.store.state.heartbeatRate ).toBe( 30 );
		expect( h.store.state.confirmCloseAllWindows ).toBe( false );
		expect( h.store.state.mioEnabled ).toBe( true );
		expect( h.store.state.mioApiEnabled ).toBe( true );
		// `null` is a real value for the image: "no image".
		h.api.updateOsSettings( { customImage: null } );
		expect( h.store.state.customImage ).toBeNull();
	} );

	test( 'MIO aliases synchronize in both directions and wallpaper visibility stays independent', () => {
		for ( const patch of [ { mioApiEnabled: true }, { mioEnabled: false }, { mioEnabled: true }, { mioApiEnabled: false } ] ) {
			h.api.updateOsSettings( patch );
			expect( h.store.state.mioEnabled ).toBe( Object.values( patch )[ 0 ] );
			expect( h.store.state.mioApiEnabled ).toBe( h.store.state.mioEnabled );
		}
		h.api.updateOsSettings( { mioEnabled: true, mioShowOnWallpaper: false } );
		expect( h.store.state.mioEnabled ).toBe( true );
		expect( h.store.state.mioApiEnabled ).toBe( true );
		expect( h.store.state.mioShowOnWallpaper ).toBe( false );
	} );

	test( 'ignores invalid values, keeping the current one', () => {
		h.api.updateOsSettings( { desktopTheme: 'acme-neon', heartbeatRate: 30 } );
		h.api.updateOsSettings( {
			desktopTheme: 42,
			unfocusEffect: null,
			windowRadius: [ 'round' ],
			heartbeatRate: 17,
			customAccent: 'red',
		} as never );
		expect( h.store.state.desktopTheme ).toBe( 'acme-neon' );
		expect( h.store.state.unfocusEffect ).toBe( 'darken' );
		expect( h.store.state.windowRadius ).toBe( 'round' );
		expect( h.store.state.heartbeatRate ).toBe( 30 );
		expect( h.store.state.customAccent ).toBe( '#f252fc' );
	} );

	test( 'ignores unknown keys and the shell-owned ledger', () => {
		h.api.updateOsSettings( {
			madeUpKey: 'value',
			appliedThemeRecommendations: [ 'tampered' ],
		} as never );
		expect( ( h.store.state as unknown as Record< string, unknown > ).madeUpKey ).toBeUndefined();
		// The seeded-theme ledger is shell-owned: writing it from the
		// public API would let a caller re-arm a theme's one-time seed.
		expect( h.store.state.appliedThemeRecommendations ).toEqual( [] );
	} );
} );

describe( 'updateOsSettings — persist and apply', () => {
	test( 'saves on every patch', () => {
		h.api.updateOsSettings( { desktopTheme: 'acme-neon' } );
		expect( h.save ).toHaveBeenCalledTimes( 1 );
	} );

	test.each( [
		[ 'wallpaper', { wallpaper: 'dark' } ],
		[ 'accent', { accent: 'indigo' } ],
		[ 'dockSize', { dockSize: 'large' } ],
		[ 'windowRadius', { windowRadius: 'round' } ],
		[ 'desktopLayout', { desktopLayout: 'unified' } ],
		[ 'dockRailRenderer', { dockRailRenderer: 'default' } ],
		[ 'desktopTheme', { desktopTheme: 'acme-neon' } ],
		[ 'customGradient', { customGradient: { from: '#000000', to: '#ffffff', angle: 1 } } ],
	] )( 'applies a %s change, not just saves it', ( _label, patch ) => {
		h.api.updateOsSettings( patch as never );
		expect( h.apply ).toHaveBeenCalledTimes( 1 );
	} );

	test( 'skips apply for a patch that touches no presentation key', () => {
		// `unfocusEffect` rides `subscribeOsSettings` (fired by save),
		// and `apply()` knows nothing about it.
		h.api.updateOsSettings( { unfocusEffect: 'none' } );
		expect( h.save ).toHaveBeenCalledTimes( 1 );
		expect( h.apply ).not.toHaveBeenCalled();
	} );

	test( 'forwards the windowId option to save for activity attribution', () => {
		h.api.updateOsSettings( { desktopTheme: 'acme-neon' }, { windowId: 'my-window' } );
		expect( h.save ).toHaveBeenCalledWith( { windowId: 'my-window' } );
	} );

	test( 'notifies subscribers with a defensive copy', () => {
		h.save.mockRestore();
		const heard: unknown[] = [];
		h.api.subscribeOsSettings( ( snapshot ) => heard.push( snapshot ) );
		h.api.updateOsSettings( { unfocusEffect: 'none' } );
		expect( heard ).toHaveLength( 1 );
		expect( ( heard[ 0 ] as { unfocusEffect: string } ).unfocusEffect ).toBe( 'none' );
		expect( heard[ 0 ] ).not.toBe( h.store.state );
	} );
} );

describe( 'updateOsSettings — theme activation', () => {
	test( 'activating a theme preserves user preferences and does not silently overwrite accent or layout', () => {
		h.api.updateOsSettings( { accent: 'teal', desktopTheme: 'acme-neon' } );
		expect( h.store.state.accent ).toBe( 'teal' );
		expect( h.store.state.desktopTheme ).toBe( 'acme-neon' );
		// Switching to another theme preserves the custom accent.
		h.api.updateOsSettings( { desktopTheme: '' } );
		expect( h.store.state.desktopTheme ).toBe( '' );
		expect( h.store.state.accent ).toBe( 'teal' );
	} );

	test( 'the deliberate re-apply goes through desktopThemes.applyRecommendedOsSettings', () => {
		h.api.updateOsSettings( { desktopTheme: '' } );
		h.api.updateOsSettings( { accent: 'teal', desktopLayout: 'classic', dockPlacement: 'left' } );
		const applied = h.api.desktopThemes.applyRecommendedOsSettings( '' );
		expect( applied ).toEqual( {
			accent: 'pulse',
			desktopLayout: 'unified',
			dockPlacement: 'bottom',
		} );
		expect( h.store.state.accent ).toBe( 'pulse' );
		expect( h.store.state.desktopLayout ).toBe( 'unified' );
		expect( h.store.state.dockPlacement ).toBe( 'bottom' );
	} );
} );

describe( 'resetOsSettings', () => {
	test( 'puts every preference back, keeps the uploaded image, and applies', () => {
		h.api.updateOsSettings( {
			accent: 'teal',
			customImage: { id: 3, url: 'https://example.test/wall.jpg' },
			wallpaper: 'custom-image',
		} );
		h.save.mockClear();
		h.apply.mockClear();
		h.api.resetOsSettings();
		expect( h.store.state.accent ).toBe( 'pulse' );
		expect( h.store.state.wallpaper ).toBe( 'galaxy' );
		expect( h.store.state.customImage ).toEqual( { id: 3, url: 'https://example.test/wall.jpg' } );
		expect( h.save ).toHaveBeenCalledTimes( 1 );
		expect( h.apply ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( 'updateOsSettings: navigation', () => {
	test( 'the rails repaint with the placement that was just written', () => {
		const painted: unknown[] = [];
		const layoutDispatcher = {
			getSide: () => null,
			getDockPlacement: () => 'bottom',
			refresh: () => painted.push( { ...h.store.state.navPlacement } ),
		};
		h = harness( { layoutDispatcher } );

		h.api.updateOsSettings( { accent: 'teal' } );
		expect( painted ).toEqual( [] );

		h.api.updateOsSettings( { navPlacement: { 'menu-posts': 'hidden' } } );
		h.api.resetOsSettings();
		expect( painted ).toEqual( [ { 'menu-posts': 'hidden' }, {} ] );
	} );
} );

describe( 'settings tabs', () => {
	const render = (): void => undefined;

	afterEach( () => {
		for ( const { id } of listSettingsTabs() ) {
			h.api.unregisterSettingsTab( id );
		}
	} );

	test( 'come back by `order`, and in registration order on a tie', () => {
		h.api.registerSettingsTab( { id: 'late', label: 'Late', order: 120, render } );
		h.api.registerSettingsTab( { id: 'first-default', label: 'A', render } );
		h.api.registerSettingsTab( { id: 'second-default', label: 'B', render } );
		h.api.registerSettingsTab( { id: 'early', label: 'Early', order: 5, render } );

		expect( h.api.listSettingsTabs().map( ( tab ) => tab.id ) ).toEqual( [
			'early',
			'first-default',
			'second-default',
			'late',
		] );
	} );

	test( 'registering the id again replaces the tab, whatever its case', () => {
		h.api.registerSettingsTab( { id: 'acme', label: 'Old', render } );
		h.api.registerSettingsTab( { id: ' ACME ', label: 'New', render } );

		expect( h.api.listSettingsTabs() ).toMatchObject( [ { id: 'acme', label: 'New' } ] );
	} );

	test( 'a tab missing its id, label or render adds nothing', () => {
		h.api.registerSettingsTab( { id: ' ', label: 'No id', render } );
		h.api.registerSettingsTab( { id: 'no-label', label: ' ', render } );
		h.api.registerSettingsTab( { id: 'no-render', label: 'No render' } as never );

		expect( h.api.listSettingsTabs() ).toEqual( [] );
	} );

	test( 'an id with a slash is refused out loud', () => {
		// The slash is legal in a window id, so this is the likely slip.
		// It would break the selectors the Preferences window builds.
		const warn = vi.spyOn( console, 'warn' ).mockImplementation( () => undefined );

		h.api.registerSettingsTab( { id: 'acme/tab', label: 'Acme', render } );

		expect( h.api.listSettingsTabs() ).toEqual( [] );
		expect( warn ).toHaveBeenCalledWith( expect.any( String ), 'acme/tab' );
		warn.mockRestore();
	} );

	test( 'a listener that throws does not keep the others from repainting', () => {
		const error = vi.spyOn( console, 'error' ).mockImplementation( () => undefined );
		const repaint = vi.fn();
		const offBroken = subscribeSettingsTabs( () => {
			throw new Error( 'broken listener' );
		} );
		const off = subscribeSettingsTabs( repaint );

		h.api.registerSettingsTab( { id: 'acme', label: 'Acme', render } );
		h.api.unregisterSettingsTab( 'ACME' );
		// Not there any more: nothing to repaint.
		h.api.unregisterSettingsTab( 'acme' );
		expect( repaint ).toHaveBeenCalledTimes( 2 );

		offBroken();
		off();
		h.api.registerSettingsTab( { id: 'acme', label: 'Acme', render } );
		expect( repaint ).toHaveBeenCalledTimes( 2 );
		error.mockRestore();
	} );

	test( 'a deactivated plugin takes its own tabs with it, and only those', async () => {
		const sync = createSettingsTabRegistrySync();
		const acme = { handle: 'acme-settings', scriptUrl: '' };
		const other = { handle: 'other-settings', scriptUrl: '' };
		await sync(
			[ acme, other ],
			[
				{
					id: 'declared-in-php',
					label: 'Declared',
					capability: '',
					order: 100,
					scriptUrl: '',
					scriptHandle: 'acme-settings',
				},
			],
		);
		h.api.registerSettingsTab( { id: 'tagged', label: 'Tagged', owner: 'acme-settings', render } );
		h.api.registerSettingsTab( { id: 'declared-in-php', label: 'Declared', render } );
		h.api.registerSettingsTab( { id: 'other', label: 'Other', owner: 'other-settings', render } );
		h.api.registerSettingsTab( { id: 'untagged', label: 'Untagged', render } );

		await sync( [ other ], [] );

		expect( h.api.listSettingsTabs().map( ( tab ) => tab.id ) ).toEqual( [
			'other',
			'untagged',
		] );
	} );
} );

describe( 'an open window, addressed by id', () => {
	let desktopArea: HTMLElement;
	let win: DesktopWindow;

	beforeEach( async () => {
		desktopArea = document.createElement( 'div' );
		document.body.appendChild( desktopArea );
		const manager = new WindowManager( desktopArea );
		h = harness( { manager } );
		win = await manager.open( {
			id: 'acme-entries',
			url: '#acme-entries',
			native: true,
			title: 'Entries',
			icon: 'dashicons-feedback',
			render: () => undefined,
			params: { formId: 7 },
		} );
	} );

	afterEach( () => {
		win.destroy();
		desktopArea.remove();
		vi.unstubAllGlobals();
	} );

	test( 'getWindowParams hands out a copy of what the window shows', () => {
		const params = h.api.getWindowParams( 'acme-entries' )!;
		expect( params ).toEqual( { formId: 7 } );

		params.formId = 8;
		expect( h.api.getWindowParams( 'acme-entries' ) ).toEqual( { formId: 7 } );
	} );

	test( 'getWindowParams tells a window without params from no window', () => {
		win.config.params = undefined;
		expect( h.api.getWindowParams( 'acme-entries' ) ).toEqual( {} );
		expect( h.api.getWindowParams( 'acme-closed' ) ).toBeUndefined();
	} );

	test( 'applyWindowTheme sets its colours, and null takes them off', () => {
		h.api.applyWindowTheme( win.id, { '--os-titlebar-bg': '#101820' } );
		expect( win.element.style.getPropertyValue( '--os-titlebar-bg' ) ).toBe( '#101820' );

		h.api.applyWindowTheme( win.id, null );
		expect( win.element.style.getPropertyValue( '--os-titlebar-bg' ) ).toBe( '' );
	} );

	test( 'applyWindowControls hides a title-bar button, and null brings it back', () => {
		registerBuiltInControls();
		const close = (): Element | null =>
			win.element.querySelector( '.os-window__btn--close' );
		expect( close() ).not.toBeNull();

		h.api.applyWindowControls( win.id, { hide: [ 'core/close' ] } );
		expect( close() ).toBeNull();

		h.api.applyWindowControls( win.id, null );
		expect( close() ).not.toBeNull();
	} );

	test( 'applyWindowSlot fills a title-bar slot, and undefined empties it', () => {
		const slot = win.element.querySelector( '[data-slot="after-title"]' )!;

		h.api.applyWindowSlot( win.id, 'after-title', { html: 'BETA' } );
		expect( slot.textContent ).toBe( 'BETA' );

		h.api.applyWindowSlot( win.id, 'after-title', undefined );
		expect( slot.textContent ).toBe( '' );
	} );

	test( 'applyWindowChrome swaps the title bar, and null puts the shell’s back', () => {
		h.api.registerWindowChrome( {
			id: 'acme/bar',
			match: () => true,
			render: ( host ) => {
				const bar = document.createElement( 'div' );
				bar.className = 'acme-bar';
				host.prepend( bar );
				return { destroy: () => bar.remove() };
			},
		} );

		h.api.applyWindowChrome( win.id, 'acme/bar' );
		expect( win.element.querySelector( '.acme-bar' ) ).not.toBeNull();
		expect( win.element.classList.contains( 'os-window--custom-chrome' ) ).toBe( true );

		h.api.applyWindowChrome( win.id, null );
		expect( win.element.querySelector( '.acme-bar' ) ).toBeNull();
		expect( win.element.classList.contains( 'os-window--custom-chrome' ) ).toBe( false );
		h.api.unregisterWindowChrome( 'acme/bar' );
	} );

	test( 'the applyWindow* calls do nothing for a window that is not open', () => {
		const before = win.element.outerHTML;

		h.api.applyWindowTheme( 'acme-closed', { '--os-titlebar-bg': '#101820' } );
		h.api.applyWindowControls( 'acme-closed', { hide: [ 'core/close' ] } );
		h.api.applyWindowSlot( 'acme-closed', 'after-title', { html: 'BETA' } );
		h.api.applyWindowChrome( 'acme-closed', 'acme/bar' );

		expect( win.element.outerHTML ).toBe( before );
	} );

	test( 'fetch lights the status ring of the window it names', () => {
		vi.stubGlobal( 'fetch', () => new Promise( () => undefined ) );

		void h.api.fetch( '/wp-json/acme/v1/entries', {}, { windowId: 'acme-entries' } );

		expect(
			win.element.querySelector( '.os-window__titlebar' )?.getAttribute( 'data-os-activity' ),
		).toBe( 'saving' );
	} );
} );

describe( 'registering from a plugin', () => {
	test( 'a wallpaper is in the registry by the time the desktop repaints', () => {
		// A plugin that registers a wallpaper the user already picked
		// has to show up now, not at the next Preferences open.
		let atRepaint: string | undefined;
		h.apply.mockImplementation( () => {
			atRepaint = getWallpaper( 'acme/dunes' )?.label;
		} );

		h.api.registerWallpaper( {
			id: 'acme/dunes',
			label: 'Dunes',
			type: 'css',
			value: '#c2a878',
			preview: '#c2a878',
		} );

		expect( atRepaint ).toBe( 'Dunes' );
	} );

	test( 'a system tile is on the dock when os.dock.item-appended fires', () => {
		const order: unknown[] = [];
		h = harness( { placeSystemTile: ( item: { id: string } ) => order.push( `placed ${ item.id }` ) } );
		hooks.addAction( 'os.dock.item-appended', 'test', ( payload ) => order.push( payload ) );

		h.api.registerSystemTile( {
			id: 'acme-launcher',
			title: 'Acme',
			icon: 'dashicons-star-filled',
			onOpen: () => undefined,
		} );

		expect( order ).toEqual( [ 'placed acme-launcher', { id: 'acme-launcher' } ] );
	} );
} );

describe( 'registerNamespace', () => {
	/** What a plugin reads: the object other plugins hold as `wp.os`. */
	const live = (): Record< string, unknown > =>
		window.wp!.os as unknown as Record< string, unknown >;

	beforeEach( () => {
		// The boot shim that `installPublicApi()` fills in.
		window.wp!.os = { bootShim: true } as never;
		installPublicApi( h.api );
	} );

	test( 'publishes on the wp.os other plugins already hold', () => {
		const held = live();
		expect( held.bootShim ).toBe( true );
		expect( held.registerNamespace ).toBe( h.api.registerNamespace );

		h.api.registerNamespace( 'acme', { version: 1 } );
		expect( held.acme ).toEqual( { version: 1 } );

		// A plugin that reloads takes its own name back.
		h.api.registerNamespace( 'acme', { version: 2 } );
		expect( held.acme ).toEqual( { version: 2 } );
	} );

	test( 'a built-in name, a missing name and a non-object api are refused with a warning', () => {
		const warn = vi.spyOn( console, 'warn' ).mockImplementation( () => undefined );
		const names = Object.keys( live() );

		h.api.registerNamespace( 'windowManager', { mine: true } );
		// No member of `wp.os`, but the shell looks for a rail there.
		h.api.registerNamespace( 'taskbar', { mine: true } );
		h.api.registerNamespace( '', { mine: true } );
		h.api.registerNamespace( 'acme-fn', 'not an object' as never );

		expect( warn ).toHaveBeenCalledTimes( 4 );
		expect( live().windowManager ).toBe( h.api.windowManager );
		expect( Object.keys( live() ) ).toEqual( names );
		warn.mockRestore();
	} );
} );

describe( 'reading the shell', () => {
	afterEach( () => {
		delete window.openStationWindowConfig;
		document.head.querySelectorAll( 'script[data-test]' ).forEach( ( el ) => el.remove() );
	} );

	test( 'isActive follows the shell element', () => {
		expect( h.api.isActive() ).toBe( false );
		const shell = document.createElement( 'div' );
		shell.id = 'os-shell';
		document.body.appendChild( shell );
		expect( h.api.isActive() ).toBe( true );
		shell.remove();
	} );

	test( 'deriveWindowId reads the admin URL off the config unless told otherwise', () => {
		h = harness( { config: { adminUrl: 'https://example.test/wp-admin/' } } );
		expect( h.api.deriveWindowId( '/wp-admin/edit.php' ) ).toBe( 'edit-php' );
		expect(
			h.api.deriveWindowId( '/blog/wp-admin/edit.php', 'https://example.test/blog/wp-admin/' ),
		).toBe( 'edit-php' );
	} );

	test( 'the dock readers answer empty before the layout is up', () => {
		expect( h.api.listSystemTiles() ).toEqual( [] );
		expect( h.api.getSystemTile( 'os-settings' ) ).toBeNull();
		expect( h.api.getMenuItems() ).toEqual( [] );
		expect( h.api.getNavItems() ).toEqual( [] );
		expect( h.api.getNav() ).toBeNull();
	} );

	test( 'getWindowConfig returns the blob PHP shipped for that window only', () => {
		expect( h.api.getWindowConfig( 'acme-cron' ) ).toBeUndefined();
		window.openStationWindowConfig = { 'acme-cron': { restNonce: 'abc' } };
		expect( h.api.getWindowConfig( 'acme-cron' ) ).toEqual( { restNonce: 'abc' } );
		expect( h.api.getWindowConfig( 'acme-other' ) ).toBeUndefined();
	} );

	test( 'debug.window says how a window got its script', () => {
		const url = 'https://example.test/cron.min.js?ver=2';
		h = harness( {
			config: {
				nativeWindows: [
					{ id: 'acme-cron', scriptHandle: 'acme-cron', scriptL10n: [ 'var a;' ] },
				],
				// The payload carries each handle's URL once, here.
				scriptDepPayloads: { 'acme-cron': { url } },
			},
		} );
		const addScript = ( attribute: string ): void => {
			const script = document.createElement( 'script' );
			script.setAttribute( 'data-test', '' );
			script.setAttribute( attribute, url );
			document.head.appendChild( script );
		};

		expect( h.api.debug.window( 'acme-typo' ) ).toBeNull();
		expect( h.api.debug.window( 'acme-cron' ) ).toEqual( {
			id: 'acme-cron',
			scriptHandle: 'acme-cron',
			scriptUrl: url,
			loadPath: 'unknown',
			tagInDom: false,
			configPresent: false,
			extras: { hasTranslations: false, l10nCount: 1, beforeCount: 0, afterCount: 0 },
		} );

		addScript( 'src' );
		window.openStationWindowConfig = { 'acme-cron': {} };
		expect( h.api.debug.window( 'acme-cron' ) ).toMatchObject( {
			loadPath: 'eager',
			tagInDom: true,
			configPresent: true,
		} );

		addScript( 'data-os-vendor' );
		expect( h.api.debug.window( 'acme-cron' ) ).toMatchObject( { loadPath: 'lazy' } );
	} );
} );
