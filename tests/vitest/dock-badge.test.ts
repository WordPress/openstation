/**
 * Tests for `Dock.setBadge` — the rail discriminator on the
 * `os/badge-changed` activity channel and the
 * client-override map that lets `replaceItems()` (live menu
 * refresh) preserve a badge a plugin had already set. And for the
 * rail's other way to call the user, `setAttention`.
 *
 * Together with `desktop-icons-badge.test.ts` and the dock
 * resolver suite, this round-trips the "one shape across every
 * rail" contract.
 *
 * @group dock
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Dock, type DockItem } from '../../src/dock';
import { activity } from '../../src/activity';
import { HOOKS } from '../../src/hooks';
import { installHooksStub, clearHooksStub } from './helpers/hooks-stub';

function makeManagerStub() {
	return {
		getFocused: () => null,
		getAllByBaseId: () => [],
		getAllByBaseIdOnActiveDesktop: () => [],
		getAll: () => [],
		getById: () => undefined,
		getActiveDesktopId: () => 'default-1',
	} as unknown as ConstructorParameters< typeof Dock >[ 1 ];
}

function makeItem( overrides: Partial< DockItem > = {} ): DockItem {
	return {
		id: 'plugin-x',
		title: 'Plugin X',
		icon: 'dashicons-admin-plugins',
		url: 'http://localhost/wp-admin/admin.php?page=plugin-x',
		badge: 0,
		submenu: [],
		multi: false,
		...overrides,
	};
}

function mount( items: DockItem[], orientation: 'left' | 'bottom' = 'left' ) {
	const container = document.createElement( 'nav' );
	document.body.appendChild( container );
	const dock = new Dock( container, makeManagerStub(), items, 'http://localhost/wp-admin/', orientation );
	return { container, dock };
}

function badgeText( container: HTMLElement, slug: string ): string | null {
	return container
		.querySelector( `[data-menu-slug="${ slug }"] .os-dock__badge` )
		?.textContent ?? null;
}

describe( 'Dock.setBadge — rail discriminator', () => {
	beforeEach( () => installHooksStub() );
	afterEach( () => {
		clearHooksStub();
		document.body.innerHTML = '';
	} );

	test( 'left orientation publishes rail: "dock"', () => {
		const { dock } = mount( [ makeItem() ], 'left' );
		const cb = vi.fn();
		const off = activity.subscribe( 'os/badge-changed', cb );
		dock.setBadge( 'plugin-x', 4 );
		expect( cb ).toHaveBeenCalledWith( {
			itemId: 'plugin-x',
			count: 4,
			rail: 'dock',
		} );
		off();
	} );

	test( 'bottom orientation publishes rail: "taskbar"', () => {
		const { dock } = mount( [ makeItem() ], 'bottom' );
		const cb = vi.fn();
		const off = activity.subscribe( 'os/badge-changed', cb );
		dock.setBadge( 'plugin-x', 2 );
		expect( cb ).toHaveBeenCalledWith( {
			itemId: 'plugin-x',
			count: 2,
			rail: 'taskbar',
		} );
		off();
	} );

	test( 'silently no-ops for an id not on this rail', () => {
		const { dock } = mount( [ makeItem() ], 'left' );
		const cb = vi.fn();
		const off = activity.subscribe( 'os/badge-changed', cb );
		dock.setBadge( 'never-on-this-rail', 5 );
		expect( cb ).not.toHaveBeenCalled();
		off();
	} );

	test( 'a new count changes the pill in place, and what a screen reader says', () => {
		const { container, dock } = mount( [ makeItem() ], 'left' );
		const pills = () =>
			Array.from( container.querySelectorAll( '.os-dock__badge' ), ( el ) => [
				el.textContent,
				el.getAttribute( 'aria-label' ),
			] );
		dock.setBadge( 'plugin-x', 1 );
		expect( pills() ).toEqual( [ [ '1', '1 notification' ] ] );
		dock.setBadge( 'plugin-x', 120 );
		expect( pills() ).toEqual( [ [ '99+', '120 notifications' ] ] );
		dock.clearBadge( 'plugin-x' );
		expect( pills() ).toEqual( [] );
	} );

	test( 'replaceItems re-applies a client-set badge', () => {
		const { container, dock } = mount( [ makeItem() ], 'left' );
		dock.setBadge( 'plugin-x', 6 );
		expect( badgeText( container, 'plugin-x' ) ).toBe( '6' );

		// Live menu refresh wipes the items + rebuilds. Without
		// the override map the plugin's badge would silently
		// vanish on the next plugin activation; with it, the
		// renderer re-applies the value as part of the build.
		dock.replaceItems( [ makeItem() ] );
		expect( badgeText( container, 'plugin-x' ) ).toBe( '6' );
	} );

	test( 'setBadge(0) drops the override so server-declared badge wins on refresh', () => {
		const { container, dock } = mount( [ makeItem() ], 'left' );
		dock.setBadge( 'plugin-x', 6 );
		dock.setBadge( 'plugin-x', 0 );
		dock.replaceItems( [ makeItem( { badge: 3 } ) ] );
		// Server-declared badge of 3 paints; the cleared override
		// did not stick around to suppress it.
		expect( badgeText( container, 'plugin-x' ) ).toBe( '3' );
	} );
} );

describe( 'Dock.setAttention', () => {
	let dock: Dock;
	let mood: () => string[];

	beforeEach( () => {
		installHooksStub();
		vi.useFakeTimers();
		const mounted = mount( [ makeItem() ] );
		dock = mounted.dock;
		mood = () =>
			Array.from( mounted.container.querySelector( '.os-dock__item' )!.classList )
				.filter( ( name ) => /--(attention|intensity)-/.test( name ) )
				.map( ( name ) => name.replace( 'os-dock__item--', '' ) );
	} );
	afterEach( () => {
		dock.destroy();
		vi.useRealTimers();
		clearHooksStub();
		document.body.innerHTML = '';
	} );

	test( 'lasts four seconds, and a new request takes over the clock of the old one', () => {
		dock.setAttention( 'plugin-x', 'pulse' );
		expect( mood() ).toEqual( [ 'attention-pulse', 'intensity-normal' ] );

		vi.advanceTimersByTime( 3000 );
		dock.setAttention( 'plugin-x', 'shake', { intensity: 'strong', durationMs: 2000 } );
		expect( mood() ).toEqual( [ 'attention-shake', 'intensity-strong' ] );
		vi.advanceTimersByTime( 1900 );
		expect( mood() ).toEqual( [ 'attention-shake', 'intensity-strong' ] );
		vi.advanceTimersByTime( 100 );
		expect( mood() ).toEqual( [] );

		dock.setAttention( 'plugin-x', 'pulse' );
		vi.advanceTimersByTime( 4000 );
		expect( mood() ).toEqual( [] );
	} );

	test( 'a duration of 0 lasts until the next call, and a tile that is not here is no error', () => {
		dock.setAttention( 'plugin-x', 'bounce', { durationMs: 0, intensity: 'subtle' } );
		vi.advanceTimersByTime( 60_000 );
		expect( mood() ).toEqual( [ 'attention-bounce', 'intensity-subtle' ] );
		dock.setAttention( 'not-on-this-rail', null );
		expect( mood() ).toHaveLength( 2 );
		dock.setAttention( 'plugin-x', null );
		expect( mood() ).toEqual( [] );
	} );
} );

describe( 'Dock.replaceItems tears down peek attachments', () => {
	beforeEach( () => {
		installHooksStub();
		vi.useFakeTimers();
	} );
	afterEach( () => {
		vi.useRealTimers();
		clearHooksStub();
		document.body.innerHTML = '';
	} );

	function pointerEnter( el: HTMLElement ): void {
		const evt = new Event( 'pointerenter' );
		Object.defineProperty( evt, 'pointerType', { value: 'mouse' } );
		el.dispatchEvent( evt );
	}

	/**
	 * Regression: a peek panel (popover attached to `document.body`)
	 * shown when `replaceItems` runs used to leak — its tile was
	 * removed but the popover lived on, and a fresh popover for the
	 * rebuilt tile collided with it on `view-transition-name`. Chrome
	 * surfaced this as "Unexpected duplicate view-transition-name:
	 * os-peek-card-<id>". `replaceItems` now drains
	 * `peekTeardowns` for the items being replaced; system tile
	 * peeks (keyed `system:*`) stay untouched.
	 */
	test( 'visible peek popover is removed when replaceItems fires', () => {
		const win = {
			id: 'themes-php',
			config: {
				title: 'Appearance',
				icon: 'dashicons-admin-appearance',
				baseId: 'themes-php',
			},
		};
		const manager = {
			getFocused: () => null,
			getAllByBaseId: ( baseId: string ) =>
				baseId === 'themes-php' ? [ win ] : [],
			getAllByBaseIdOnActiveDesktop: ( baseId: string ) =>
				baseId === 'themes-php' ? [ win ] : [],
			getAll: () => [ win ],
			getById: ( id: string ) => ( id === 'themes-php' ? win : undefined ),
			getActiveDesktopId: () => 'default-1',
		} as unknown as ConstructorParameters< typeof Dock >[ 1 ];

		const container = document.createElement( 'nav' );
		document.body.appendChild( container );
		const item: DockItem = {
			id: 'menu-appearance',
			title: 'Appearance',
			icon: 'dashicons-admin-appearance',
			url: 'http://localhost/wp-admin/themes.php',
			badge: 0,
			submenu: [],
			multi: false,
		};
		const dock = new Dock(
			container,
			manager,
			[ item ],
			'http://localhost/wp-admin/',
			'left',
		);

		const tile = container.querySelector< HTMLElement >(
			'[data-menu-slug="menu-appearance"]',
		);
		expect( tile ).not.toBeNull();

		pointerEnter( tile! );
		vi.advanceTimersByTime( 500 );
		expect( document.querySelectorAll( '.os-dock-peek' ).length ).toBe( 1 );

		// Live menu refresh — would happen on plugin install/activate
		// or any chromeless `os-plugins-changed` postMessage.
		dock.replaceItems( [ item ] );

		// The orphaned popover must be gone before the rebuilt tile
		// is allowed to spawn a fresh one. Without the teardown drain
		// in `replaceItems`, the old popover lingers and a second
		// peek collides on `view-transition-name`.
		expect( document.querySelectorAll( '.os-dock-peek' ).length ).toBe( 0 );
	} );

	test( 'after replaceItems, the rebuilt tile shows a fresh peek', () => {
		const win = {
			id: 'themes-php',
			config: {
				title: 'Appearance',
				icon: 'dashicons-admin-appearance',
				baseId: 'themes-php',
			},
		};
		const manager = {
			getFocused: () => null,
			getAllByBaseId: ( baseId: string ) =>
				baseId === 'themes-php' ? [ win ] : [],
			getAllByBaseIdOnActiveDesktop: ( baseId: string ) =>
				baseId === 'themes-php' ? [ win ] : [],
			getAll: () => [ win ],
			getById: ( id: string ) => ( id === 'themes-php' ? win : undefined ),
			getActiveDesktopId: () => 'default-1',
		} as unknown as ConstructorParameters< typeof Dock >[ 1 ];

		const container = document.createElement( 'nav' );
		document.body.appendChild( container );
		const item: DockItem = {
			id: 'menu-appearance',
			title: 'Appearance',
			icon: 'dashicons-admin-appearance',
			url: 'http://localhost/wp-admin/themes.php',
			badge: 0,
			submenu: [],
			multi: false,
		};
		const dock = new Dock(
			container,
			manager,
			[ item ],
			'http://localhost/wp-admin/',
			'left',
		);

		dock.replaceItems( [ item ] );

		const tile = container.querySelector< HTMLElement >(
			'[data-menu-slug="menu-appearance"]',
		);
		pointerEnter( tile! );
		vi.advanceTimersByTime( 500 );
		// Exactly one peek — not zero (teardown over-drained), not
		// two (leaked old listener also fired).
		expect( document.querySelectorAll( '.os-dock-peek' ).length ).toBe( 1 );
	} );
} );

describe( 'Dock.removeSystemItem fires HOOKS.DOCK_ITEM_REMOVED', () => {
	beforeEach( () => installHooksStub() );
	afterEach( () => {
		clearHooksStub();
		document.body.innerHTML = '';
	} );

	test( 'removeSystemItem publishes the symmetric remove hook', () => {
		const { dock } = mount( [], 'bottom' );
		dock.appendSystemItem( {
			id: 'jorvy',
			title: 'Jorvy',
			icon: 'dashicons-star-filled',
			onOpen: () => {},
		} );

		const cb = vi.fn();
		const ns = 'os-tests/remove-system-item';
		window.wp?.hooks?.addAction?.( HOOKS.DOCK_ITEM_REMOVED, ns, cb );
		dock.removeSystemItem( 'jorvy' );
		expect( cb ).toHaveBeenCalledWith( { id: 'jorvy', placement: 'taskbar' } );
		window.wp?.hooks?.removeAction?.( HOOKS.DOCK_ITEM_REMOVED, ns );
	} );

	test( 'removeSystemItem on an unknown id is a silent no-op', () => {
		const { dock } = mount( [], 'left' );
		const cb = vi.fn();
		const ns = 'os-tests/remove-noop';
		window.wp?.hooks?.addAction?.( HOOKS.DOCK_ITEM_REMOVED, ns, cb );
		dock.removeSystemItem( 'never-registered' );
		expect( cb ).not.toHaveBeenCalled();
		window.wp?.hooks?.removeAction?.( HOOKS.DOCK_ITEM_REMOVED, ns );
	} );
} );
