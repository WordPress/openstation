/**
 * Painting plugin-registered rows into a window's ⋯ menu.
 *
 * The registry decides *what* exists; this is the pass that turns that
 * into DOM. Two things matter here that the registry tests cannot see:
 * the rows are direct children of the `role="menu"` panel (an
 * intermediate element would break the ARIA relationship), and the pass
 * is a full rebuild — which is what lets a row's label change with the
 * state it describes.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	closeActionsMenu,
	openActionsMenu,
	paintWindowActions,
} from '../../src/window/menus';
import { HOOKS, addAction } from '../../src/hooks';
import { installHooksStub, clearHooksStub } from './helpers/hooks-stub';
import {
	listWindowActions,
	registerWindowAction,
	unregisterWindowAction,
} from '../../src/window-actions/registry';
import { Window as DesktopWindowClass } from '../../src/window';
import type { Window as DesktopWindow } from '../../src/window';
import type { WindowConfig } from '../../src/types';

/**
 * Build the minimum DOM the paint pass and its click handler touch: a
 * window element holding the ⋯ button and its panel.
 */
function harness() {
	const element = document.createElement( 'div' );
	const btn = document.createElement( 'button' );
	btn.className = 'os-window__menu-btn';
	const panel = document.createElement( 'div' );
	panel.className = 'os-window__menu-panel';
	panel.setAttribute( 'role', 'menu' );

	// A built-in row, so the test can prove plugin rows land after it
	// and that a repaint does not disturb it.
	const builtIn = document.createElement( 'os-menu-item' );
	builtIn.className = 'os-window__menu-item os-window__menu-item--reload';
	builtIn.textContent = 'Reload';
	panel.appendChild( builtIn );

	element.append( btn, panel );
	document.body.appendChild( element );

	const win = {
		id: 'edit-php',
		config: { native: false },
		element,
	} as unknown as DesktopWindow;

	return { win, panel, builtIn };
}

/** @return The plugin-registered rows currently in the panel. */
function rows( panel: HTMLElement ): HTMLElement[] {
	return Array.from(
		panel.querySelectorAll< HTMLElement >( '.os-window__menu-item--action' ),
	);
}

afterEach( () => {
	for ( const entry of listWindowActions() ) {
		unregisterWindowAction( entry.id );
	}
	document.body.innerHTML = '';
} );

describe( 'paintWindowActions', () => {
	test( 'paints nothing when no plugin registered anything', () => {
		const { win, panel } = harness();
		paintWindowActions( win, panel );
		expect( rows( panel ) ).toHaveLength( 0 );
	} );

	test( 'appends a row after the built-in items', () => {
		const { win, panel, builtIn } = harness();
		registerWindowAction( {
			id: 'my/act',
			label: 'Do it',
			icon: 'dashicons-desktop',
			onSelect: () => {},
		} );

		paintWindowActions( win, panel );

		const painted = rows( panel );
		expect( painted ).toHaveLength( 1 );
		expect( painted[ 0 ].textContent ).toBe( 'Do it' );
		expect( painted[ 0 ].getAttribute( 'icon' ) ).toBe( 'dashicons-desktop' );
		expect( painted[ 0 ].getAttribute( 'value' ) ).toBe( 'my/act' );
		expect( painted[ 0 ].getAttribute( 'data-action-id' ) ).toBe( 'my/act' );
		// Built-ins keep their place.
		expect( panel.firstElementChild ).toBe( builtIn );
	} );

	test( 'rows are direct children of the role="menu" panel', () => {
		// An intermediate element between role="menu" and role="menuitem"
		// breaks the relationship for assistive technology.
		const { win, panel } = harness();
		registerWindowAction( { id: 'my/act', label: 'Do it', onSelect: () => {} } );

		paintWindowActions( win, panel );

		expect( rows( panel )[ 0 ].parentElement ).toBe( panel );
		expect( rows( panel )[ 0 ].getAttribute( 'role' ) ).toBe( 'menuitem' );
	} );

	test( 'skips a row whose predicate says no', () => {
		const { win, panel } = harness();
		registerWindowAction( {
			id: 'my/native-only',
			label: 'Native only',
			isVisible: ( w ) => !! w.config.native,
			onSelect: () => {},
		} );

		paintWindowActions( win, panel );

		expect( rows( panel ) ).toHaveLength( 0 );
	} );

	test( 'skips a row that resolves to an empty label', () => {
		const { win, panel } = harness();
		registerWindowAction( {
			id: 'my/silent',
			label: () => '',
			onSelect: () => {},
		} );

		paintWindowActions( win, panel );

		expect( rows( panel ) ).toHaveLength( 0 );
	} );

	test( 'repaints from scratch so a label can follow its state', () => {
		// This is why the pass is a rebuild rather than a sync: one row
		// expressing a toggle has to re-read its label every open.
		const { win, panel } = harness();
		let freed = false;
		registerWindowAction( {
			id: 'my/toggle',
			label: () => ( freed ? 'Bring it back' : 'Send it away' ),
			onSelect: () => {},
		} );

		paintWindowActions( win, panel );
		expect( rows( panel )[ 0 ].textContent ).toBe( 'Send it away' );

		freed = true;
		paintWindowActions( win, panel );

		expect( rows( panel ) ).toHaveLength( 1 );
		expect( rows( panel )[ 0 ].textContent ).toBe( 'Bring it back' );
	} );

	test( 'a second paint does not duplicate rows', () => {
		const { win, panel } = harness();
		registerWindowAction( { id: 'my/act', label: 'Do it', onSelect: () => {} } );

		paintWindowActions( win, panel );
		paintWindowActions( win, panel );

		expect( rows( panel ) ).toHaveLength( 1 );
	} );

	test( 'orders rows by `order`', () => {
		const { win, panel } = harness();
		registerWindowAction( { id: 'my/late', label: 'Late', order: 200, onSelect: () => {} } );
		registerWindowAction( { id: 'my/early', label: 'Early', order: 10, onSelect: () => {} } );

		paintWindowActions( win, panel );

		expect( rows( panel ).map( ( r ) => r.textContent ) ).toEqual( [
			'Early',
			'Late',
		] );
	} );

	test( 'clicking a row calls its handler with the window', () => {
		const { win, panel } = harness();
		const onSelect = vi.fn();
		registerWindowAction( { id: 'my/act', label: 'Do it', onSelect } );

		paintWindowActions( win, panel );
		rows( panel )[ 0 ].dispatchEvent(
			new CustomEvent( 'os-menu-item-click', { bubbles: true } ),
		);

		expect( onSelect ).toHaveBeenCalledWith( win );
	} );

	test( 'a throwing handler does not escape into the menu', () => {
		// The ⋯ menu is shared surface — one plugin's bug must not cost
		// the user their "Reload".
		const { win, panel } = harness();
		registerWindowAction( {
			id: 'my/bad',
			label: 'Boom',
			onSelect: () => {
				throw new Error( 'boom' );
			},
		} );
		const spy = vi.spyOn( console, 'error' ).mockImplementation( () => {} );

		paintWindowActions( win, panel );
		expect( () =>
			rows( panel )[ 0 ].dispatchEvent(
				new CustomEvent( 'os-menu-item-click', { bubbles: true } ),
			),
		).not.toThrow();

		expect( spy ).toHaveBeenCalled();
		spy.mockRestore();
	} );

	test( 'a checkable row paints as a checkbox, glyphless, from its reader', () => {
		const { win, panel } = harness();
		registerWindowAction( {
			id: 'my/pins',
			label: 'Show pins',
			icon: 'dashicons-sticky',
			checkable: true,
			checked: () => true,
			onSelect: () => {},
		} );

		paintWindowActions( win, panel );

		const row = rows( panel )[ 0 ];
		expect( row.getAttribute( 'role' ) ).toBe( 'menuitemcheckbox' );
		expect( row.hasAttribute( 'checked' ) ).toBe( true );
		// The tick owns the leading edge of the row; a glyph there
		// would compete with it.
		expect( row.hasAttribute( 'icon' ) ).toBe( false );
	} );

	test( 'a repaint follows a preference the plugin changed elsewhere', () => {
		// The whole point of `checked` being a reader: the plugin
		// persists and repaints nothing.
		const { win, panel } = harness();
		let on = false;
		registerWindowAction( {
			id: 'my/pins',
			label: 'Show pins',
			checkable: true,
			checked: () => on,
			onSelect: () => {},
		} );

		paintWindowActions( win, panel );
		expect( rows( panel )[ 0 ].hasAttribute( 'checked' ) ).toBe( false );

		on = true;
		paintWindowActions( win, panel );

		expect( rows( panel )[ 0 ].hasAttribute( 'checked' ) ).toBe( true );
	} );

	test( 'clicking a checkbox flips it optimistically and keeps the menu open', () => {
		const { win, panel } = harness();
		let on = false;
		registerWindowAction( {
			id: 'my/pins',
			label: 'Show pins',
			checkable: true,
			checked: () => on,
			onSelect: () => {
				on = ! on;
			},
		} );

		panel.hidden = false;
		paintWindowActions( win, panel );
		rows( panel )[ 0 ].dispatchEvent(
			new CustomEvent( 'os-menu-item-click', { bubbles: true } ),
		);

		expect( rows( panel )[ 0 ].hasAttribute( 'checked' ) ).toBe( true );
		expect( on ).toBe( true );
		// Staying open is what lets the user watch the tick land — and
		// flip it back without reopening.
		expect( panel.hidden ).toBe( false );
	} );

	test( 'a verb closes the menu, and `closeOnSelect` overrides either default', () => {
		const { win, panel } = harness();
		registerWindowAction( {
			id: 'my/verb',
			label: 'Do it',
			onSelect: () => {},
		} );
		registerWindowAction( {
			id: 'my/sticky-verb',
			label: 'Stay',
			order: 200,
			closeOnSelect: false,
			onSelect: () => {},
		} );

		panel.hidden = false;
		paintWindowActions( win, panel );
		rows( panel )[ 0 ].dispatchEvent(
			new CustomEvent( 'os-menu-item-click', { bubbles: true } ),
		);
		expect( panel.hidden ).toBe( true );

		panel.hidden = false;
		paintWindowActions( win, panel );
		rows( panel )[ 1 ].dispatchEvent(
			new CustomEvent( 'os-menu-item-click', { bubbles: true } ),
		);
		expect( panel.hidden ).toBe( false );
	} );

	test( 'a checkbox whose handler throws keeps the optimistic flip', () => {
		// Same bargain "Open on startup" makes against a failed REST
		// call: the tick stays where the user put it until the next
		// open re-reads `checked()`.
		const { win, panel } = harness();
		registerWindowAction( {
			id: 'my/bad-check',
			label: 'Show pins',
			checkable: true,
			checked: () => false,
			onSelect: () => {
				throw new Error( 'boom' );
			},
		} );
		const spy = vi.spyOn( console, 'error' ).mockImplementation( () => {} );

		paintWindowActions( win, panel );
		rows( panel )[ 0 ].dispatchEvent(
			new CustomEvent( 'os-menu-item-click', { bubbles: true } ),
		);

		expect( rows( panel )[ 0 ].hasAttribute( 'checked' ) ).toBe( true );
		expect( spy ).toHaveBeenCalled();
		spy.mockRestore();
	} );

	test( 'a row unregistered between opens disappears', () => {
		const { win, panel } = harness();
		registerWindowAction( { id: 'my/act', label: 'Do it', onSelect: () => {} } );
		paintWindowActions( win, panel );
		expect( rows( panel ) ).toHaveLength( 1 );

		unregisterWindowAction( 'my/act' );
		paintWindowActions( win, panel );

		expect( rows( panel ) ).toHaveLength( 0 );
	} );
} );

describe( 'an open menu', () => {
	beforeEach( () => installHooksStub() );
	afterEach( () => clearHooksStub() );

	test( 'announces itself so a plugin can look something up', () => {
		const { win, panel } = harness();
		const seen: Array< { windowId?: string } > = [];
		addAction( HOOKS.WINDOW_MENU_OPENED, 'test/probe', ( p: { windowId?: string } ) => seen.push( p ) );

		openActionsMenu( win );

		expect( seen ).toHaveLength( 1 );
		expect( seen[ 0 ].windowId ).toBe( 'edit-php' );
		closeActionsMenu( win );
		void panel;
	} );

	test( 'picks up a row registered while it is open', () => {
		// This is what lets an async probe — "has the desktop app
		// started since this page loaded?" — put its row under the
		// user's pointer instead of on the next open.
		const { win, panel } = harness();

		openActionsMenu( win );
		expect( rows( panel ) ).toHaveLength( 0 );

		registerWindowAction( {
			id: 'my/late',
			label: 'Arrived late',
			onSelect: () => {},
		} );

		expect( rows( panel ).map( ( r ) => r.textContent ) ).toEqual( [
			'Arrived late',
		] );
		closeActionsMenu( win );
	} );

	test( 'a row registered from the open hook lands immediately', () => {
		const { win, panel } = harness();
		addAction( HOOKS.WINDOW_MENU_OPENED, 'test/register', () => {
			registerWindowAction( {
				id: 'my/on-open',
				label: 'Send to your Mac',
				onSelect: () => {},
			} );
		} );

		openActionsMenu( win );

		expect( rows( panel ).map( ( r ) => r.textContent ) ).toEqual( [
			'Send to your Mac',
		] );
		closeActionsMenu( win );
	} );

	test( 'stops repainting once closed', () => {
		// A menu nobody is looking at must not keep doing work on every
		// registry change for the rest of the session.
		const { win, panel } = harness();
		openActionsMenu( win );
		closeActionsMenu( win );

		registerWindowAction( {
			id: 'my/after-close',
			label: 'Too late',
			onSelect: () => {},
		} );

		expect( rows( panel ) ).toHaveLength( 0 );
	} );

	test( 'a window destroyed with its menu open drops the subscription', () => {
		// A real Window, because the thing under test is `destroy()`.
		//
		// `closeActionsMenu()` is the normal exit, and a click-driven
		// close always reaches it because the document pointerdown
		// handler closes the menu first. A programmatic `close()` does
		// not — which left a live registry listener holding the window
		// and a detached panel it would go on repainting forever.
		const parent = document.createElement( 'div' );
		document.body.appendChild( parent );
		const win = new DesktopWindowClass( {
			id: 'w-destroy',
			url: 'http://example.test/wp-admin/edit.php',
			title: 'Editor',
			icon: 'dashicons-admin-post',
			x: 40,
			y: 40,
			width: 800,
			height: 600,
			minWidth: 320,
			minHeight: 200,
		} );
		parent.appendChild( win.element );

		openActionsMenu( win );
		expect( win._unsubscribeWindowActions ).toBeTypeOf( 'function' );

		win.destroy();

		expect( win._unsubscribeWindowActions ).toBeNull();

		const panel = win.element.querySelector< HTMLElement >(
			'.os-window__menu-panel',
		);
		registerWindowAction( {
			id: 'my/after-destroy',
			label: 'Too late',
			onSelect: () => {},
		} );

		expect( panel && rows( panel ) ).toHaveLength( 0 );
		parent.remove();
	} );
} );

describe( 'the built-in rows', () => {
	const PAGE = window.location.origin + '/wp-admin/edit.php';

	beforeEach( () => {
		installHooksStub();
	} );
	afterEach( () => {
		vi.restoreAllMocks();
		clearHooksStub();
	} );

	function realWindow( overrides: Partial< WindowConfig > = {} ): DesktopWindow {
		const win = new DesktopWindowClass( {
			id: 'edit-php',
			url: PAGE,
			title: 'Posts',
			icon: 'dashicons-admin-post',
			x: 0,
			y: 0,
			width: 800,
			height: 600,
			minWidth: 320,
			minHeight: 200,
			multi: true,
			...overrides,
		} );
		document.body.append( win.element );
		return win;
	}
	const panelOf = ( win: DesktopWindow ) =>
		win.element.querySelector< HTMLElement >( '.os-window__menu-panel' )!;
	const row = ( win: DesktopWindow, name: string ) =>
		panelOf( win ).querySelector< HTMLElement >( `.os-window__menu-item--${ name }` )!;
	const pick = ( win: DesktopWindow, name: string ) =>
		row( win, name ).dispatchEvent(
			new CustomEvent( 'os-menu-item-click', { bubbles: true } ),
		);

	test( 'the ⋯ button opens and closes the menu, and Escape goes back to it', () => {
		const win = realWindow();
		const button = win.element.querySelector< HTMLElement >( '.os-window__menu-btn' )!;
		const focus = vi.spyOn( button, 'focus' );

		button.click();
		expect( panelOf( win ).hidden ).toBe( false );
		button.click();
		expect( panelOf( win ).hidden ).toBe( true );

		button.click();
		row( win, 'reload' ).dispatchEvent(
			new KeyboardEvent( 'keydown', { key: 'Escape', bubbles: true } ),
		);
		expect( panelOf( win ).hidden ).toBe( true );
		expect( focus ).toHaveBeenCalledTimes( 1 );
	} );

	test( 'each verb does its job and closes the menu', () => {
		const win = realWindow();
		const open = vi.spyOn( window, 'open' ).mockReturnValue( null );
		const reload = vi.spyOn( win, 'reload' ).mockImplementation( () => {} );
		win.onOpenAnother = vi.fn();
		win.onOpenInNewWindow = vi.fn();
		const select = ( name: string ) => {
			openActionsMenu( win );
			pick( win, name );
			expect( panelOf( win ).hidden ).toBe( true );
		};

		select( 'open-another' );
		expect( win.onOpenAnother ).toHaveBeenCalledWith( win );
		select( 'open-in-new-window' );
		expect( win.onOpenInNewWindow ).toHaveBeenCalledWith( win );
		select( 'reload' );
		expect( reload ).toHaveBeenCalledTimes( 1 );
		select( 'open-external' );
		expect( open ).toHaveBeenCalledWith(
			PAGE + '?desktop_mode_classic=1',
			'_blank',
			'noopener',
		);
	} );

	test( '"Copy link" copies the page and says so in the row', async () => {
		vi.useFakeTimers();
		const writeText = vi.fn( () => Promise.resolve() );
		Object.defineProperty( navigator, 'clipboard', {
			value: { writeText },
			configurable: true,
		} );
		const win = realWindow();
		openActionsMenu( win );

		pick( win, 'copy-link' );
		await vi.advanceTimersByTimeAsync( 0 );
		expect( writeText ).toHaveBeenCalledWith( PAGE );
		expect( row( win, 'copy-link' ).textContent ).toBe( 'Link copied' );
		expect( panelOf( win ).hidden ).toBe( false );

		vi.advanceTimersByTime( 1000 );
		expect( row( win, 'copy-link' ).textContent ).toBe( 'Copy link' );
		expect( panelOf( win ).hidden ).toBe( true );
		Reflect.deleteProperty( navigator, 'clipboard' );
		vi.useRealTimers();
	} );

	test( '"Open on startup" flips at once, then follows what was saved', () => {
		const config: { defaultWindow?: { enabled: boolean; url: string } } = {};
		Object.assign( window.wp!, { os: { config } } );
		const win = realWindow();
		win.onToggleStartup = vi.fn();
		const saved = ( url: string ) => {
			config.defaultWindow = { enabled: true, url };
			document.dispatchEvent( new CustomEvent( 'os-default-window-changed' ) );
			return row( win, 'startup' ).hasAttribute( 'checked' );
		};
		openActionsMenu( win );

		pick( win, 'startup' );
		expect( win.onToggleStartup ).toHaveBeenCalledWith( win );
		expect( row( win, 'startup' ).hasAttribute( 'checked' ) ).toBe( true );
		// The tick is what the user came to see, so the menu stays.
		expect( panelOf( win ).hidden ).toBe( false );

		expect( saved( window.location.origin + '/wp-admin/upload.php' ) ).toBe( false );
		expect( saved( PAGE ) ).toBe( true );
	} );
} );
