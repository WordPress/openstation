/**
 * The Preferences app's frame: the sidebar, its bands, the search, the
 * deep link, the reset, and the registry tabs.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { clearHooksStub, installHooksStub } from '../../tests/vitest/helpers/hooks-stub';
import { installOsSettingsStub, type OsSettingsStub } from '../../tests/vitest/helpers/os-settings-stub';
import { appData, appExtra } from '../../tests/vitest/helpers/os-settings-app';
import { mockViewContext } from '../../src/app-runtime/testing';
import {
	registerSettingsTab,
	unregisterSettingsTab,
	type SettingsTabRenderCtx,
} from '../../src/settings/registry';
import { clientAppFor } from '../../src/app-runtime/client';
import app from './os-settings.os';
import { mountRegistryTabs, pageRows } from './parts/pages';
import { searchSettings } from './parts/search';
import type { Ctx } from './parts/types';

let stub: OsSettingsStub;
let root: HTMLElement;
let ctx: Ctx;

const tabIds = (): string[] =>
	Array.from( root.querySelectorAll( '#os-settings-nav > os-tab' ) ).map( ( tab ) => tab.getAttribute( 'value' ) ?? '' );

const visibleTabIds = (): string[] =>
	Array.from( root.querySelectorAll( '#os-settings-nav > os-tab:not([data-search-hidden])' ) ).map(
		( tab ) => tab.getAttribute( 'value' ) ?? '',
	);

function paint( isAdmin = true ): void {
	root = document.createElement( 'div' );
	document.body.appendChild( root );
	ctx = mockViewContext( {
		state: { tab: 'appearance' },
		data: appData( { isAdmin } ),
		root,
		extra: appExtra(),
	} );
	ctx.repaint = () => app.render( ctx as never );
	ctx.local = ( action, args = {} ) => {
		Object.assign( ctx.state, app.runLocal( action, ctx.state, args, ctx.data ) );
		ctx.repaint();
	};
	app.render( ctx as never );
}

beforeEach( () => {
	installHooksStub();
	stub = installOsSettingsStub();
} );

afterEach( () => {
	vi.restoreAllMocks();
	unregisterSettingsTab( 'acme' );
	document.body.innerHTML = '';
	clearHooksStub();
} );

describe( 'OpenStation Preferences — the frame', () => {
	test( 'publishes itself under the frozen window id', () => {
		expect( app.id ).toBe( 'desktop-mode-os-settings' );
		expect( clientAppFor( 'desktop-mode-os-settings' ) ).toBe( app );
	} );

	test( 'wears the class the stylesheet is written for, as the mount root\'s first child', () => {
		paint();
		expect( root.firstElementChild?.classList.contains( 'os-settings' ) ).toBe( true );
	} );

	test( 'lists the built-in pages in order, Components for admins only, About last', () => {
		paint();
		expect( tabIds() ).toEqual( [ 'appearance', 'themes', 'windows', 'navigation', 'mobile', 'features', 'help', 'about' ] );
		paint( false );
		expect( tabIds() ).toEqual( [ 'appearance', 'themes', 'windows', 'navigation', 'mobile', 'features', 'about' ] );
	} );

	test( 'the strip and the panes are siblings, one pane per page', () => {
		paint();
		const strip = root.querySelector( '#os-settings-nav' )!;
		for ( const id of tabIds() ) {
			const pane = root.querySelector( `os-tabpanel[for="${ id }"]` );
			expect( pane?.parentElement ).toBe( strip.parentElement );
		}
	} );

	test( 'the pages are also a picker, bound to the same state as the strip', () => {
		paint();
		const select = root.querySelector( '.os-settings__page-select' )!;
		expect( select.localName ).toBe( 'os-select' );
		expect( select.getAttribute( 'os-bind' ) ).toBe( 'tab' );
		expect( select.getAttribute( 'value' ) ).toBe( 'appearance' );
		expect( Array.from( select.querySelectorAll( 'os-option' ) ).map( ( o ) => o.getAttribute( 'value' ) ) ).toEqual( tabIds() );
		// A sibling of the strip and the panes: the stylesheet lays the
		// column out from siblings, and swaps strip for picker by width.
		expect( select.parentElement ).toBe( root.querySelector( '#os-settings-nav' )!.parentElement );
		( ctx.state as { tab: string } ).tab = 'features';
		ctx.repaint();
		expect( root.querySelector( '.os-settings__page-select' )?.getAttribute( 'value' ) ).toBe( 'features' );
		expect( root.querySelector( '#os-settings-nav' )?.getAttribute( 'value' ) ).toBe( 'features' );
	} );

	test( 'offers the MIO API checkbox without requiring AI or administrator access', () => {
		paint( false );
		const checkbox = root.querySelector<HTMLElement>( 'os-checkbox-label[label="MIO API"]' )!;
		expect( checkbox ).not.toBeNull();
		expect( checkbox.hasAttribute( 'checked' ) ).toBe( false );
		expect( checkbox.hasAttribute( 'disabled' ) ).toBe( false );
		checkbox.dispatchEvent( new CustomEvent( 'os-checkbox-change', { detail: { checked: true } } ) );
		expect( stub.updateOsSettings.mock.calls[ 0 ][ 0 ] ).toEqual( { mioApiEnabled: true } );
		const wallpaper = root.querySelector<HTMLElement>( 'os-checkbox-label[label="Show MIO on wallpaper"]' )!;
		expect( wallpaper.hasAttribute( 'checked' ) ).toBe( true );
		wallpaper.dispatchEvent( new CustomEvent( 'os-checkbox-change', { detail: { checked: false } } ) );
		expect( stub.updateOsSettings ).toHaveBeenLastCalledWith( { mioShowOnWallpaper: false }, { windowId: 'desktop-mode-os-settings' } );
	} );

	test( 'Windows offers opening modes and persists only a valid pick', () => {
		paint();
		const picker = root.querySelector< HTMLElement >( 'os-segmented[label="Open windows as"]' )!;
		expect( picker.getAttribute( 'value' ) ).toBe( 'default' );
		expect( Array.from( picker.querySelectorAll( 'os-segment' ) ).map( ( item ) => item.getAttribute( 'value' ) ) )
			.toEqual( [ 'default', 'maximized', 'focused' ] );
		picker.dispatchEvent( new CustomEvent( 'os-pick', { detail: { value: 'focused' } } ) );
		expect( stub.updateOsSettings ).toHaveBeenLastCalledWith( { openWindowsAs: 'focused' }, { windowId: 'desktop-mode-os-settings' } );
		stub.updateOsSettings.mockClear();
		picker.dispatchEvent( new CustomEvent( 'os-pick', { detail: { value: 'fullscreen' } } ) );
		expect( stub.updateOsSettings ).not.toHaveBeenCalled();
	} );

	test( 'the first row of each band opens a group', () => {
		paint();
		const starts = Array.from( root.querySelectorAll( '#os-settings-nav > os-tab[data-group-start="true"]' ) ).map(
			( tab ) => tab.getAttribute( 'value' ),
		);
		// Desktop (appearance, themes, windows) · running on it
		// (navigation, features) · the system (help, about).
		expect( starts ).toEqual( [ 'navigation', 'help' ] );
	} );

	test( 'a registry tab slots in by order and paints into its host once', () => {
		const render = vi.fn( ( host: HTMLElement, _tabCtx: SettingsTabRenderCtx ) => {
			host.textContent = 'acme body';
		} );
		registerSettingsTab( { id: 'acme', label: 'Acme', order: 15, render } );
		paint();
		expect( tabIds() ).toEqual( [ 'appearance', 'themes', 'ext-acme', 'windows', 'navigation', 'mobile', 'features', 'help', 'about' ] );
		mountRegistryTabs( ctx, pageRows( ctx ) );
		mountRegistryTabs( ctx, pageRows( ctx ) );
		expect( render ).toHaveBeenCalledTimes( 1 );
		expect( root.querySelector( 'os-tabpanel[for="ext-acme"]' )?.textContent ).toContain( 'acme body' );
		const tabCtx = render.mock.calls[ 0 ][ 1 ];
		expect( tabCtx.isAdmin ).toBe( true );
		expect( tabCtx.getOsSettings() ).toMatchObject( { accent: 'pulse' } );
	} );

	test( 'a registry tab draws the icon-set glyph it names, and a spacer otherwise', () => {
		registerSettingsTab( { id: 'acme', label: 'Acme', icon: 'bell', render: () => undefined } );
		paint();
		const named = root.querySelector( '#os-settings-nav > os-tab[value="ext-acme"]' );
		expect( named?.querySelector( 'svg' ) ).not.toBeNull();
		expect( named?.querySelector( '.os-settings__nav-glyph-blank' ) ).toBeNull();

		registerSettingsTab( { id: 'acme', label: 'Acme', icon: 'not-an-icon', render: () => undefined } );
		paint();
		const unknown = root.querySelector( '#os-settings-nav > os-tab[value="ext-acme"]' );
		expect( unknown?.querySelector( 'svg' ) ).toBeNull();
		expect( unknown?.querySelector( '.os-settings__nav-glyph-blank' ) ).not.toBeNull();
	} );

	test( 'an admin-only registry tab is hidden from an editor', () => {
		registerSettingsTab( { id: 'acme', label: 'Acme', capability: 'manage_options', render: () => undefined } );
		paint( false );
		expect( tabIds() ).not.toContain( 'ext-acme' );
	} );

	test( 'the deep link is a local action, and an unknown page falls back', () => {
		paint();
		expect( app.hasLocal( 'tab' ) ).toBe( true );
		const next = app.runLocal( 'tab', { tab: 'appearance' }, { value: 'features' }, ctx.data );
		expect( next.tab ).toBe( 'features' );
		const same = app.runLocal( 'tab', { tab: 'themes' }, { value: '' }, ctx.data );
		expect( same.tab ).toBe( 'themes' );
		// A page that no longer exists selects the default rather than
		// deselecting every row.
		( ctx.state as { tab: string } ).tab = 'gone';
		ctx.repaint();
		expect( root.querySelector( '#os-settings-nav' )?.getAttribute( 'value' ) ).toBe( 'appearance' );
	} );

	test( 'search hides the pages that do not match, by their rendered text', () => {
		paint();
		const input = root.querySelector< HTMLInputElement >( '.os-settings__search-input' )!;
		input.value = 'corners';
		input.dispatchEvent( new Event( 'input' ) );
		expect( visibleTabIds() ).toEqual( [ 'windows' ] );
		expect( root.querySelector< HTMLElement >( '.os-settings__search-empty' )?.hidden ).toBe( true );
		input.value = 'zzzz-nothing';
		input.dispatchEvent( new Event( 'input' ) );
		expect( visibleTabIds() ).toEqual( [] );
		expect( root.querySelector< HTMLElement >( '.os-settings__search-empty' )?.hidden ).toBe( false );
		input.value = '';
		input.dispatchEvent( new Event( 'input' ) );
		expect( visibleTabIds() ).toHaveLength( 8 );
	} );

	test( 'a unique setting opens its page and highlights exactly one control and its section', () => {
		paint();
		const input = root.querySelector< HTMLInputElement >( '.os-settings__search-input' )!;
		input.focus();
		input.value = '  CoRnErS  ';
		input.dispatchEvent( new Event( 'input' ) );
		expect( ctx.state.tab ).toBe( 'windows' );
		expect( root.querySelectorAll( '[data-settings-search-control]' ) ).toHaveLength( 1 );
		expect( root.querySelector( '[data-settings-search-control]' )?.getAttribute( 'label' ) ).toBe( 'Window corners' );
		expect( root.querySelectorAll( '[data-settings-search-section]' ) ).toHaveLength( 1 );
		expect( root.querySelector( '[data-settings-search-section]' )?.getAttribute( 'heading' ) ).toBe( 'Window corners' );
		expect( root.querySelectorAll( '[data-settings-search-page]' ) ).toHaveLength( 1 );
		expect( input.ownerDocument.activeElement ).toBe( input );
		ctx.repaint();
		expect( root.querySelectorAll( '[data-settings-search-control]' ) ).toHaveLength( 1 );
	} );

	test( 'empty and missing queries remove a previous highlight', () => {
		paint();
		const input = root.querySelector< HTMLInputElement >( '.os-settings__search-input' )!;
		for ( const query of [ 'zzzz-nothing', '' ] ) {
			input.value = 'corners';
			input.dispatchEvent( new Event( 'input' ) );
			expect( root.querySelectorAll( '[data-settings-search-control]' ) ).toHaveLength( 1 );
			input.value = query;
			input.dispatchEvent( new Event( 'input' ) );
			expect( root.querySelectorAll( '[data-settings-search-control], [data-settings-search-section], [data-settings-search-page]' ) ).toHaveLength( 0 );
		}
	} );

	test( 'programmatic searches update the field, page and highlight together', () => {
		paint();
		searchSettings( ctx, 'Reveal speed' );
		expect( root.querySelector< HTMLInputElement >( '.os-settings__search-input' )?.value ).toBe( 'Reveal speed' );
		expect( ctx.state.tab ).toBe( 'windows' );
		expect( root.querySelector( '[data-settings-search-control]' )?.getAttribute( 'label' ) ).toBe( 'Reveal speed' );
		searchSettings( ctx, '' );
		expect( root.querySelector< HTMLInputElement >( '.os-settings__search-input' )?.value ).toBe( '' );
		expect( root.querySelector( '[data-settings-search-control]' ) ).toBeNull();
	} );

	test( 'scrolls after the page opens, skips repeat paints and abandons cleared results', async () => {
		paint();
		const frames: FrameRequestCallback[] = [];
		vi.spyOn( window, 'requestAnimationFrame' ).mockImplementation( ( callback ) => frames.push( callback ) );
		const control = root.querySelector< HTMLElement >( 'os-select[label="Reveal speed"]' )!;
		control.scrollIntoView = vi.fn();
		searchSettings( ctx, 'reveal speed' );
		expect( control.scrollIntoView ).not.toHaveBeenCalled();
		await vi.waitFor( () => expect( control.closest( '[hidden]' ) === null ).toBe( true ) );
		for ( const callback of frames.splice( 0 ) ) {
			callback( 0 );
		}
		expect( control.scrollIntoView ).toHaveBeenCalledTimes( 1 );
		ctx.repaint();
		expect( frames ).toHaveLength( 0 );
		searchSettings( ctx, '' );
		searchSettings( ctx, 'reveal speed' );
		searchSettings( ctx, '' );
		for ( const callback of frames.splice( 0 ) ) {
			callback( 0 );
		}
		expect( control.scrollIntoView ).toHaveBeenCalledTimes( 1 );
	} );

	test( 'a broad query highlights only the first best control, and refinement moves it', () => {
		paint();
		const input = root.querySelector< HTMLInputElement >( '.os-settings__search-input' )!;
		input.value = 'reveal';
		input.dispatchEvent( new Event( 'input' ) );
		expect( root.querySelectorAll( '[data-settings-search-control]' ) ).toHaveLength( 1 );
		expect( root.querySelector( '[data-settings-search-control]' )?.getAttribute( 'label' ) ).toBe( 'Reveal style' );
		input.value = 'reveal speed';
		input.dispatchEvent( new Event( 'input' ) );
		expect( root.querySelectorAll( '[data-settings-search-control]' ) ).toHaveLength( 1 );
		expect( root.querySelector( '[data-settings-search-control]' )?.getAttribute( 'label' ) ).toBe( 'Reveal speed' );
		expect( root.querySelectorAll( '[data-settings-search-section]' ) ).toHaveLength( 1 );
		expect( root.querySelectorAll( '[data-settings-search-page]' ) ).toHaveLength( 1 );
	} );

	test( 'a precise label distinguishes controls sharing the same section', () => {
		paint();
		const input = root.querySelector< HTMLInputElement >( '.os-settings__search-input' )!;
		input.value = 'reveal speed';
		input.dispatchEvent( new Event( 'input' ) );
		expect( root.querySelectorAll( '[data-settings-search-control]' ) ).toHaveLength( 1 );
		expect( root.querySelector( '[data-settings-search-control]' )?.getAttribute( 'label' ) ).toBe( 'Reveal speed' );
		expect( root.querySelector( '[data-settings-search-section]' )?.getAttribute( 'heading' ) ).toBe( 'Window reveal' );
	} );

	test( 'Reset to defaults is the public reset', () => {
		paint();
		const button = root.querySelector< HTMLElement >( '.os-settings__footer os-button' )!;
		button.click();
		expect( stub.resetOsSettings ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( 'OpenStation Preferences — Navigation › Navigation by role', () => {
	const flush = (): Promise< void > => new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
	const toggle = ( menu: string ): HTMLElement =>
		root.querySelector< HTMLElement >( `[data-menu-id="${ menu }"] os-switch` )!;
	// What the component does on a click: move its own attribute, then say so.
	const flip = ( menu: string, checked: boolean ): void => {
		toggle( menu ).toggleAttribute( 'checked', checked );
		toggle( menu ).dispatchEvent( new CustomEvent( 'os-switch-change', { detail: { checked } } ) );
	};

	test( 'flips survive the answers to earlier ones, and a failed one goes back', async () => {
		const menuItem = ( id: string, title: string ) => ( { id, title, icon: '', kind: 'core', menu: { id } } );
		( window as unknown as { wp: { os: Record< string, unknown > } } ).wp.os.getNavItems = () => [
			menuItem( 'menu-media', 'Media' ),
			menuItem( 'menu-tools', 'Tools' ),
			{ id: 'os-exit', title: 'Exit', icon: '', kind: 'control', locked: true, tile: { placeable: true } },
			{ id: 'os-overview', title: 'Workspaces', icon: '', kind: 'control', tile: { placeable: true } },
			{ id: 'My.App', title: 'An app', icon: '', kind: 'app', entry: {} },
		];
		paint();
		ctx.data.roleNavigation = { roles: [ { slug: 'author', name: 'Author' } ], hidden: {} };
		const answers: Array< ( ok: boolean ) => void > = [];
		ctx.dispatch = vi.fn( () => new Promise< boolean >( ( resolve ) => answers.push( resolve ) ) );
		ctx.repaint();
		// The page's own groups, in their order; never a locked item.
		expect( Array.from( root.querySelectorAll< HTMLElement >( '[data-menu-id]' ), ( el ) => el.dataset.menuId ) )
			.toEqual( [ 'menu-media', 'menu-tools', 'myapp', 'os-overview' ] );

		flip( 'menu-media', false );
		flip( 'menu-tools', false );
		expect( ctx.dispatch ).toHaveBeenLastCalledWith( 'role-menu', { role: 'author', menu: 'menu-tools', visible: false, shell: false } );

		// The first answer knows nothing about the second flip.
		ctx.data.roleNavigation.hidden = { author: [ 'menu-media' ] };
		answers[ 0 ]( true );
		await flush();
		expect( toggle( 'menu-media' ).hasAttribute( 'checked' ) ).toBe( false );
		expect( toggle( 'menu-tools' ).hasAttribute( 'checked' ) ).toBe( false );

		answers[ 1 ]( false );
		await flush();
		expect( toggle( 'menu-media' ).hasAttribute( 'checked' ) ).toBe( false );
		expect( toggle( 'menu-tools' ).hasAttribute( 'checked' ) ).toBe( true );
		expect( root.querySelector( '[data-menu-id="menu-tools"] + .os-ext__error' ) ).not.toBeNull();

		// Off and straight back on: the first save fails after the second
		// flip started, and the second one settles it.
		flip( 'menu-tools', false );
		flip( 'menu-tools', true );
		answers[ 2 ]( false );
		await flush();
		answers[ 3 ]( true );
		await flush();
		expect( root.querySelector( '.os-ext__error' ) ).toBeNull();

		flip( 'myapp', false );
		expect( ctx.dispatch ).toHaveBeenLastCalledWith( 'role-menu', { role: 'author', menu: 'myapp', visible: false, shell: true } );
	} );
} );

describe( 'OpenStation Preferences — Appearance › Desktop layout', () => {
	const cards = (): HTMLElement[] => Array.from( root.querySelectorAll< HTMLElement >( '.os-settings__layout-card' ) );

	test( 'the whole card picks the layout, its control does not, and the radio does not pick twice', () => {
		paint();
		const split = cards()[ 1 ];
		// The band of card between the description and the control,
		// where a click used to land on nothing.
		split.dispatchEvent( new MouseEvent( 'click', { bubbles: true } ) );
		expect( stub.updateOsSettings ).toHaveBeenCalledTimes( 1 );
		expect( stub.updateOsSettings ).toHaveBeenLastCalledWith( { desktopLayout: 'classic' }, expect.anything() );
		// The padded row around the control is as blank as that band.
		split.querySelector< HTMLElement >( '.os-settings__dock-options' )!.dispatchEvent( new MouseEvent( 'click', { bubbles: true } ) );
		expect( stub.updateOsSettings ).toHaveBeenCalledTimes( 2 );

		// The control is the one part of the card that is not the
		// layout: picking Sidebar behavior must not also pick Split.
		for ( const sel of [ '.os-settings__dock-option', '.os-settings__dock-option-label', '.os-settings__dock-option os-segmented' ] ) {
			split.querySelector< HTMLElement >( sel )!.dispatchEvent( new MouseEvent( 'click', { bubbles: true } ) );
		}
		expect( stub.updateOsSettings ).toHaveBeenCalledTimes( 2 );

		// The radio itself — pointer, or Enter and Space — is one
		// pick, through the card, not one of its own on top.
		const radio = cards()[ 0 ].querySelector< HTMLElement >( '.os-settings__layout-choice' )!;
		radio.click();
		expect( stub.updateOsSettings ).toHaveBeenCalledTimes( 3 );
		expect( stub.updateOsSettings ).toHaveBeenLastCalledWith( { desktopLayout: 'unified' }, expect.anything() );
	} );
} );
