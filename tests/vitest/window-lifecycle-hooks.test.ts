/**
 * Hook-firing tests for the per-window lifecycle actions on
 * {@link Window}. Each state transition (minimize, maximize,
 * fullscreen, detach, title change) should fan the right action out
 * through the hook bus with a `{ windowId }` payload. The last block
 * covers the calls that point at a window: attention, highlight and
 * shake, and the filters a plugin mutes them with.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { HOOKS } from '../../src/hooks';
import { Window } from '../../src/window';
import type { WindowConfig } from '../../src/types';
import {
	clearHooksStub,
	installHooksStub,
	recordActions,
	type FakeWpHooks,
} from './helpers/hooks-stub';

const LIFECYCLE_HOOKS = [
	'os.window.minimized',
	'os.window.restored',
	'os.window.maximized',
	'os.window.unmaximized',
	'os.window.fullscreen-entered',
	'os.window.fullscreen-exited',
	'os.window.title-changed',
	'os.window.detached',
] as const;

function baseConfig( overrides: Partial<WindowConfig> = {} ): WindowConfig {
	return {
		id: 'w1',
		url: 'http://example.test/wp-admin/edit.php',
		title: 'Editor',
		icon: 'dashicons-admin-post',
		x: 40,
		y: 40,
		width: 800,
		height: 600,
		minWidth: 320,
		minHeight: 200,
		...overrides,
	};
}

/**
 * Mount a window in a parent that has deterministic dimensions so
 * maximize() has something to size against. Returns the window and a
 * cleanup that removes both nodes from the DOM.
 */
function mountWindow( cfg: WindowConfig ): { win: Window; cleanup: () => void } {
	const parent = document.createElement( 'div' );
	Object.defineProperty( parent, 'clientWidth', { value: 1200, configurable: true } );
	Object.defineProperty( parent, 'clientHeight', { value: 800, configurable: true } );
	document.body.appendChild( parent );
	const win = new Window( cfg );
	parent.appendChild( win.element );
	return {
		win,
		cleanup: () => {
			parent.remove();
		},
	};
}

describe( 'Window — lifecycle hook firing', () => {
	let hooks: FakeWpHooks;
	let handle: { win: Window; cleanup: () => void };

	beforeEach( () => {
		hooks = installHooksStub();
		handle = mountWindow( baseConfig() );
	} );

	afterEach( () => {
		handle.cleanup();
		clearHooksStub();
	} );

	test( 'setTitle fires window.title-changed with { windowId, title }', () => {
		const log = recordActions( hooks, LIFECYCLE_HOOKS );

		handle.win.setTitle( 'New Title' );

		const evt = log.find( ( e ) => e.name === 'os.window.title-changed' );
		expect( evt ).toBeDefined();
		const payload = evt!.args[ 0 ] as { windowId: string; title: string };
		expect( payload.windowId ).toBe( 'w1' );
		expect( payload.title ).toBe( 'New Title' );
	} );

	test( 'minimize fires window.minimized', () => {
		const log = recordActions( hooks, LIFECYCLE_HOOKS );

		handle.win.minimize();

		const evt = log.find( ( e ) => e.name === 'os.window.minimized' );
		expect( evt ).toBeDefined();
		expect(
			( evt!.args[ 0 ] as { windowId: string } ).windowId,
		).toBe( 'w1' );
	} );

	test( 'restore (from minimized) fires window.restored; no-op when already normal fires nothing', () => {
		// First, minimized -> restored: restored fires.
		handle.win.minimize();
		const log = recordActions( hooks, LIFECYCLE_HOOKS );
		handle.win.restore();

		const restored = log.filter( ( e ) => e.name === 'os.window.restored' );
		expect( restored ).toHaveLength( 1 );

		// Calling restore again with state already normal must NOT
		// re-fire the hook — the API is state-change-driven.
		const log2 = recordActions( hooks, LIFECYCLE_HOOKS );
		handle.win.restore();
		expect(
			log2.some( ( e ) => e.name === 'os.window.restored' ),
		).toBe( false );
	} );

	test( 'maximize() (one-way) fires window.maximized', () => {
		const log = recordActions( hooks, LIFECYCLE_HOOKS );

		handle.win.maximize();

		const evts = log.filter( ( e ) => e.name === 'os.window.maximized' );
		expect( evts ).toHaveLength( 1 );
	} );

	test( 'maximize() is idempotent — second call fires nothing', () => {
		handle.win.maximize();
		const log = recordActions( hooks, LIFECYCLE_HOOKS );
		handle.win.maximize();

		expect( log ).toEqual( [] );
	} );

	test( 'toggleMaximize enters with maximized, exits with unmaximized', () => {
		const log = recordActions( hooks, LIFECYCLE_HOOKS );

		handle.win.toggleMaximize(); // enter
		handle.win.toggleMaximize(); // exit

		const names = log
			.filter(
				( e ) =>
					e.name === 'os.window.maximized'
					|| e.name === 'os.window.unmaximized',
			)
			.map( ( e ) => e.name );
		expect( names ).toEqual( [
			'os.window.maximized',
			'os.window.unmaximized',
		] );
	} );

	test( 'toggleFullscreen enters with fullscreen-entered, exits with fullscreen-exited', () => {
		const log = recordActions( hooks, LIFECYCLE_HOOKS );

		handle.win.toggleFullscreen();
		handle.win.toggleFullscreen();

		const names = log
			.filter(
				( e ) =>
					e.name === 'os.window.fullscreen-entered'
					|| e.name === 'os.window.fullscreen-exited',
			)
			.map( ( e ) => e.name );
		expect( names ).toEqual( [
			'os.window.fullscreen-entered',
			'os.window.fullscreen-exited',
		] );
	} );

	test( 'detach fires window.detached with { windowId, url } stripped of chromeless flags', () => {
		// Use a URL with the chromeless param — detach should strip it
		// and add the classic flag before emitting the payload. Must
		// be same-origin with the test window (jsdom defaults) so
		// detach's origin gate doesn't refuse it.
		handle.cleanup();
		handle = mountWindow(
			baseConfig( {
				id: 'posts',
				url: `${ window.location.origin }/wp-admin/edit.php?openstation_chromeless=1`,
			} ),
		);

		// detach calls window.open — stub it so jsdom doesn't warn
		// about the unimplemented navigation.
		const openSpy = vi
			.spyOn( window, 'open' )
			.mockImplementation( () => null );

		const log = recordActions( hooks, LIFECYCLE_HOOKS );

		handle.win.detach();

		const evt = log.find( ( e ) => e.name === 'os.window.detached' );
		expect( evt ).toBeDefined();
		const payload = evt!.args[ 0 ] as { windowId: string; url: string };
		expect( payload.windowId ).toBe( 'posts' );
		expect( payload.url ).not.toContain( 'openstation_chromeless=1' );
		expect( payload.url ).toContain( 'desktop_mode_classic=1' );

		openSpy.mockRestore();
	} );

	test( 'detach opens the page an unreadable frame reported, not the one the window opened on', () => {
		// Elementor's editor is isolated from the shell, and `src` still
		// names the block editor "Edit with Elementor" navigated from.
		const origin = window.location.origin;
		handle.cleanup();
		handle = mountWindow( baseConfig( { id: 'post-2', url: `${ origin }/wp-admin/post.php?post=2&action=edit` } ) );
		const iframe = handle.win.iframe as HTMLIFrameElement;
		const isolated = {
			get location(): Location {
				throw new DOMException( 'Blocked a frame', 'SecurityError' );
			},
		};
		Object.defineProperty( iframe, 'contentWindow', { value: isolated, configurable: true } );
		const elementor = `${ origin }/wp-admin/post.php?post=2&action=elementor`;
		const landed = new MessageEvent( 'message', { data: { type: 'os-iframe-navigated', url: elementor }, origin } );
		Object.defineProperty( landed, 'source', { value: isolated } );
		window.dispatchEvent( landed );
		const openSpy = vi.spyOn( window, 'open' ).mockImplementation( () => null );

		handle.win.detach();

		expect( openSpy ).toHaveBeenCalledWith( `${ elementor }&desktop_mode_classic=1`, '_blank', 'noopener' );
		// Pointed elsewhere by the shell, the report no longer applies.
		iframe.src = `${ origin }/wp-admin/edit.php`;
		expect( handle.win.getCurrentUrl() ).toBe( iframe.src );
		openSpy.mockRestore();
	} );

	test( 'a page that focuses itself while loading does not raise its window', () => {
		// The block editor focuses an empty title on `post-new.php`. On a
		// boot that restored such a window, it rose over the page the
		// user had just opened by URL.
		const iframe = handle.win.iframe as HTMLIFrameElement;
		const raise = vi.fn();
		handle.win.onFocusRequest = raise;
		const activation = { isActive: false };
		Object.defineProperty( navigator, 'userActivation', { value: activation, configurable: true } );
		try {
			iframe.dispatchEvent( new FocusEvent( 'focusin', { bubbles: true } ) );
			expect( raise ).not.toHaveBeenCalled();

			activation.isActive = true;
			iframe.dispatchEvent( new FocusEvent( 'focusin', { bubbles: true } ) );
			expect( raise ).toHaveBeenCalledTimes( 1 );
		} finally {
			delete ( navigator as unknown as { userActivation?: unknown } ).userActivation;
		}
	} );

	test( 'an unreadable frame that rewrites its own address is followed', () => {
		// The block editor's first save replaces `post-new.php` with the
		// draft's own URL without navigating; "Copy link" must share that.
		const origin = window.location.origin;
		handle.cleanup();
		handle = mountWindow( baseConfig( { id: 'post-new', url: `${ origin }/wp-admin/post-new.php` } ) );
		const iframe = handle.win.iframe as HTMLIFrameElement;
		const isolated = {
			get location(): Location {
				throw new DOMException( 'Blocked a frame', 'SecurityError' );
			},
		};
		Object.defineProperty( iframe, 'contentWindow', { value: isolated, configurable: true } );
		const draft = `${ origin }/wp-admin/post.php?post=9&action=edit`;
		const moved = new MessageEvent( 'message', { data: { type: 'os-iframe-location', url: draft }, origin } );
		Object.defineProperty( moved, 'source', { value: isolated } );
		window.dispatchEvent( moved );

		expect( handle.win.getCurrentUrl() ).toBe( draft );
	} );

	test( 'detach refuses cross-origin URLs and fires nothing', () => {
		handle.cleanup();
		handle = mountWindow(
			baseConfig( {
				id: 'external',
				url: 'https://evil.example.com/wp-admin/',
			} ),
		);
		const openSpy = vi
			.spyOn( window, 'open' )
			.mockImplementation( () => null );

		const log = recordActions( hooks, LIFECYCLE_HOOKS );
		handle.win.detach();

		expect(
			log.some( ( e ) => e.name === 'os.window.detached' ),
		).toBe( false );
		expect( openSpy ).not.toHaveBeenCalled();

		openSpy.mockRestore();
	} );
} );

describe( 'Window: pointing at a window from outside', () => {
	const RING = 'wp-window--highlight-persistent';
	let hooks: FakeWpHooks;
	let win: Window;
	let cleanup: () => void;

	beforeEach( () => {
		vi.useFakeTimers();
		hooks = installHooksStub();
		( { win, cleanup } = mountWindow( baseConfig() ) );
	} );

	afterEach( () => {
		cleanup();
		clearHooksStub();
		vi.useRealTimers();
	} );

	test( 'attention goes to the tile in the dock, not to a ring on the window', () => {
		const setAttention = vi.fn();
		Object.assign( window.wp!, { os: { dock: { setAttention } } } );
		win.requestAttention( 'bounce', { durationMs: 900, intensity: 'strong' } );
		expect( setAttention.mock.calls ).toEqual( [
			[ 'w1', 'bounce', { durationMs: 900, intensity: 'strong' } ],
		] );
		expect( win.element.classList ).not.toContain( RING );
	} );

	test( 'with no dock the window itself gets a ring, for as long as asked', () => {
		win.requestAttention( 'pulse' );
		vi.advanceTimersByTime( 3999 );
		expect( win.element.classList ).toContain( RING );
		vi.advanceTimersByTime( 1 );
		expect( win.element.classList ).not.toContain( RING );

		// 0 is "until I say so".
		win.requestAttention( 'pulse', { durationMs: 0 } );
		vi.advanceTimersByTime( 60_000 );
		expect( win.element.classList ).toContain( RING );
		win.requestAttention( null );
		expect( win.element.classList ).not.toContain( RING );
	} );

	test( 'a plugin can turn a request down, mute it or soften it', () => {
		const setAttention = vi.fn();
		Object.assign( window.wp!, { os: { dock: { setAttention } } } );
		const intent = 'os.activity.os.window-attention-requested';

		hooks.addFilter( intent, 'test/dnd', ( v ) => ( { ...( v as object ), cancel: true } ) );
		win.requestAttention( 'pulse' );
		expect( setAttention ).not.toHaveBeenCalled();
		hooks.removeFilter( intent, 'test/dnd' );

		hooks.addFilter( intent, 'test/soften', ( v ) => ( {
			...( v as object ),
			mode: 'pulse',
			durationMs: 500,
			intensity: 'subtle',
		} ) );
		win.requestAttention( 'shake', { durationMs: 8000 } );
		expect( setAttention ).toHaveBeenLastCalledWith( 'w1', 'pulse', {
			durationMs: 500,
			intensity: 'subtle',
		} );

		hooks.addFilter( 'os.window.attention', 'test/mute', () => null );
		win.requestAttention( 'shake' );
		expect( setAttention ).toHaveBeenLastCalledWith( 'w1', null, expect.anything() );
	} );

	test( 'a highlight takes a colour, and clearing it takes both away', () => {
		const log = recordActions( hooks, [ HOOKS.WINDOW_HIGHLIGHT_CHANGED ] );
		const look = () => [
			Array.from( win.element.classList ).filter( ( c ) => c.includes( 'highlight' ) ),
			win.element.style.getPropertyValue( '--wp-window-highlight-color' ),
		];

		win.setHighlight( 'preview', { color: '#f59e0b' } );
		expect( look() ).toEqual( [ [ 'wp-window--highlight-preview' ], '#f59e0b' ] );
		win.setHighlight( 'persistent' );
		expect( look() ).toEqual( [ [ RING ], '#f59e0b' ] );
		win.setHighlight( null );
		expect( look() ).toEqual( [ [], '' ] );
		expect( log.map( ( entry ) => entry.args[ 0 ] ) ).toEqual( [
			{ windowId: 'w1', mode: 'preview', color: '#f59e0b' },
			{ windowId: 'w1', mode: 'persistent', color: undefined },
			{ windowId: 'w1', mode: null, color: undefined },
		] );
	} );

	test( 'a shake ends with its animation, and a plugin can mute it', () => {
		win.shake();
		expect( win.element.classList ).toContain( 'os-window--shaking' );
		win.element.dispatchEvent( new Event( 'animationend' ) );
		expect( win.element.classList ).not.toContain( 'os-window--shaking' );

		hooks.addFilter(
			'os.window.shake',
			'test/no-shake',
			( allow, detail ) => ( detail as { windowId: string } ).windowId !== 'w1' && allow,
		);
		win.shake();
		expect( win.element.classList ).not.toContain( 'os-window--shaking' );
	} );
} );
