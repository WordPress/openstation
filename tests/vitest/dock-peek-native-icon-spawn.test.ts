/**
 * Regression: clicking the dock-peek "+" (Ghost Card) on a synthesized
 * dock tile for a wallpaper-icon-promoted-to-dock that targets a
 * native window (e.g. My WordPress when the user moves its icon to
 * the dock via OS Settings) used to call `manager.openNew()` with an
 * empty `url` and no `native`/`render` config — opening a chrome-
 * only iframe whose `src=''` never loaded. The fix routes that case
 * through the native opener so the duplicate spawns as a real
 * native instance.
 *
 * Then where the "+" of every other kind of tile leads.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Dock, type DockItem } from '../../src/dock';
import {
	bindNativeUrlRemap,
	registerNativeUrlRemap,
	_resetNativeUrlRemap,
} from '../../src/native-url-remap';
import type { WindowManager } from '../../src/window-manager';
import { installHooksStub, clearHooksStub } from './helpers/hooks-stub';

function makeManagerStub() {
	return {
		getFocused: () => null,
		getAllByBaseId: () => [],
		// The card only shows for a tile with a window open.
		getAllByBaseIdOnActiveDesktop: () => [
			{ id: 'open-one', config: { title: 'Open one', icon: 'dashicons-wordpress' } },
		],
		getAll: () => [],
		getById: () => undefined,
		getActiveDesktopId: () => 'default-1',
		openNew: vi.fn(),
	} as unknown as WindowManager & { openNew: ReturnType< typeof vi.fn > };
}

function synthIconDockItem( overrides: Partial< DockItem > = {} ): DockItem {
	// Same shape `applyDockPlacement` produces for a wallpaper icon
	// promoted to the dock that targets a native window (My WordPress,
	// Jorvy, plugin-registered launchers).
	return {
		id: 'desktop:desktop-mode-my-wordpress',
		title: 'My WordPress',
		icon: 'dashicons-wordpress',
		url: '',
		windowId: 'desktop-mode-my-wordpress',
		badge: 0,
		submenu: [],
		multi: false,
		isCore: false,
		...overrides,
	};
}

describe( 'Dock — dock-peek "+" on native-window-targeted icon', () => {
	const openNewWindow = vi.fn( () => true );
	let manager: ReturnType< typeof makeManagerStub >;
	let container: HTMLElement;
	let dock: Dock;

	/** Rest on the tile until the card shows, then press its "+". */
	function pressPlus(): void {
		const over = new Event( 'pointerenter' );
		Object.defineProperty( over, 'pointerType', { value: 'mouse' } );
		container.querySelector( '.os-dock__item' )!.dispatchEvent( over );
		vi.advanceTimersByTime( 500 );
		document.querySelector< HTMLElement >( '.os-dock-peek__card--ghost' )!.click();
	}

	function mount( items: DockItem[] ): void {
		dock = new Dock( container, manager, items, '/wp-admin/', 'left' );
	}

	beforeEach( () => {
		vi.useFakeTimers();
		installHooksStub();
		// Beside the hooks stub, never in its place.
		Object.assign( window.wp!, { os: { openNewWindow } } );
		openNewWindow.mockClear();
		manager = makeManagerStub();
		container = document.createElement( 'nav' );
		document.body.appendChild( container );
	} );
	afterEach( () => {
		dock.destroy();
		_resetNativeUrlRemap();
		clearHooksStub();
		vi.useRealTimers();
		document.body.innerHTML = '';
	} );

	test( '"+" routes through wp.os.openNewWindow when item has windowId + empty url', () => {
		mount( [ synthIconDockItem() ] );
		pressPlus();

		expect( openNewWindow ).toHaveBeenCalledWith(
			'desktop-mode-my-wordpress',
			{ source: 'dock-peek' },
		);
		// And — critically — `manager.openNew` MUST NOT have been
		// called. Pre-fix it WAS called with `url: ''` / no render
		// callback, which is what produced the chrome-only second
		// window the user reported.
		expect( manager.openNew ).not.toHaveBeenCalled();
	} );

	test( '"+" still falls through to iframe openNew for regular menu items', () => {
		// Same-origin URL so the off-site short-circuit doesn't try to
		// `window.open()` (not implemented in jsdom).
		mount( [ synthIconDockItem( {
			id: 'plugin-x',
			title: 'Plugin X',
			url: '/wp-admin/admin.php?page=plugin-x',
			windowId: undefined,
		} ) ] );
		pressPlus();

		expect( manager.openNew ).toHaveBeenCalledTimes( 1 );
		expect( manager.openNew ).toHaveBeenCalledWith(
			expect.objectContaining( {
				url: '/wp-admin/admin.php?page=plugin-x',
				multi: true,
			} ),
		);
	} );

	test( '"+" on a menu a native window replaces opens another of that window', () => {
		bindNativeUrlRemap( {
			getSnapshot: () => ( {} ) as never,
			openById: () => true,
			adminUrl: `${ window.location.origin }/wp-admin/`,
		} );
		registerNativeUrlRemap( {
			id: 'desktop-mode-posts',
			nativeWindowId: 'desktop-mode-posts',
			matches: ( _url, parsed ) => parsed.pathname.endsWith( '/edit.php' ),
		} );
		mount( [ synthIconDockItem( {
			id: 'edit.php',
			title: 'Posts',
			url: '/wp-admin/edit.php',
			windowId: undefined,
		} ) ] );
		pressPlus();

		expect( openNewWindow ).toHaveBeenCalledWith( 'desktop-mode-posts', { source: 'dock-peek' } );
		expect( manager.openNew ).not.toHaveBeenCalled();
	} );

	test( '"+" on a system tile asks the tile, and takes its ordinary click when it has no answer', () => {
		mount( [] );
		const onOpen = vi.fn();
		const onOpenNew = vi.fn();
		const item = { id: 'notes', title: 'Notes', icon: 'dashicons-edit', multi: true, onOpen };
		dock.appendSystemItem( { ...item, onOpenNew } );
		pressPlus();
		expect( onOpenNew ).toHaveBeenCalledTimes( 1 );
		expect( onOpen ).not.toHaveBeenCalled();

		dock.removeSystemItem( 'notes' );
		dock.appendSystemItem( item );
		pressPlus();
		expect( onOpen ).toHaveBeenCalledTimes( 1 );
	} );
} );
