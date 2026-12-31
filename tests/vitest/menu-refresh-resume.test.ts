/**
 * When the shell asks for a fresh menu, and what it does with the answer.
 *
 * `bindResumeMenuRefresh`: an installed app on a phone rarely navigates,
 * and iOS keeps the page in memory across days. The shell must ask for a
 * menu payload update whenever the page returns to the foreground, so
 * tile badges (e.g. pending plugin updates) ripen on their own. It asks
 * at most once per interval, and never while the page is hidden.
 *
 * `bindMenuRefresh`: the hidden admin page that brings the payload, and
 * the three messages a window sends when the menu, the plugins or the
 * update counts changed. What each payload key does is in
 * `menu-refresh-apply.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest';
import {
	_resetResumeMenuCheck,
	bindMenuRefresh,
	bindResumeMenuRefresh,
	MENU_RESUME_CHECK_MIN_INTERVAL_MS,
	noteMenuRefreshed,
	type MenuRefreshDeps,
} from '../../src/boot/menu-refresh';
import { HOOKS } from '../../src/hooks';
import {
	clearHooksStub,
	installHooksStub,
	recordActions,
	type FakeWpHooks,
} from './helpers/hooks-stub';

function setVisibility( state: 'visible' | 'hidden' ): void {
	Object.defineProperty( document, 'visibilityState', { value: state, configurable: true } );
	document.dispatchEvent( new Event( 'visibilitychange' ) );
}

describe( 'bindResumeMenuRefresh', () => {
	beforeEach( () => {
		_resetResumeMenuCheck();
		vi.useFakeTimers();
		vi.setSystemTime( new Date( '2026-06-01T10:00:00Z' ) );
	} );

	afterEach( () => {
		_resetResumeMenuCheck();
		Object.defineProperty( document, 'visibilityState', { value: 'visible', configurable: true } );
		vi.useRealTimers();
		vi.restoreAllMocks();
	} );

	test( 'triggers refresh when returning to foreground after interval has passed', async () => {
		const refresh = vi.fn( async () => undefined );
		bindResumeMenuRefresh( refresh );

		// Immediate return after registration is throttled.
		setVisibility( 'visible' );
		expect( refresh ).not.toHaveBeenCalled();

		vi.advanceTimersByTime( MENU_RESUME_CHECK_MIN_INTERVAL_MS + 1 );
		setVisibility( 'visible' );
		expect( refresh ).toHaveBeenCalledTimes( 1 );

		// Another return a minute later is inside the window.
		vi.advanceTimersByTime( 60_000 );
		setVisibility( 'visible' );
		expect( refresh ).toHaveBeenCalledTimes( 1 );

		// pageshow (back-forward cache resume) triggers refresh once interval passes.
		vi.advanceTimersByTime( MENU_RESUME_CHECK_MIN_INTERVAL_MS );
		window.dispatchEvent( new Event( 'pageshow' ) );
		expect( refresh ).toHaveBeenCalledTimes( 2 );
	} );

	test( 'never checks while the page is hidden', async () => {
		const refresh = vi.fn( async () => undefined );
		bindResumeMenuRefresh( refresh );

		vi.advanceTimersByTime( MENU_RESUME_CHECK_MIN_INTERVAL_MS + 1 );
		setVisibility( 'hidden' );
		expect( refresh ).not.toHaveBeenCalled();
	} );

	test( 'a failing/rejected refresh is swallowed and asked again next time', async () => {
		const refresh = vi.fn( async () => undefined );
		refresh.mockRejectedValueOnce( new Error( 'network error' ) );
		bindResumeMenuRefresh( refresh );

		vi.advanceTimersByTime( MENU_RESUME_CHECK_MIN_INTERVAL_MS + 1 );
		setVisibility( 'visible' );
		await Promise.resolve();
		expect( refresh ).toHaveBeenCalledTimes( 1 );

		vi.advanceTimersByTime( MENU_RESUME_CHECK_MIN_INTERVAL_MS + 1 );
		setVisibility( 'visible' );
		expect( refresh ).toHaveBeenCalledTimes( 2 );
	} );

	test( 'noteMenuRefreshed pushes the next resume check forward', async () => {
		const refresh = vi.fn( async () => undefined );
		bindResumeMenuRefresh( refresh );

		vi.advanceTimersByTime( MENU_RESUME_CHECK_MIN_INTERVAL_MS + 1 );
		// A manual or in-session refresh happens.
		noteMenuRefreshed();

		// Returning immediately is now within the new throttle window.
		setVisibility( 'visible' );
		expect( refresh ).not.toHaveBeenCalled();

		vi.advanceTimersByTime( MENU_RESUME_CHECK_MIN_INTERVAL_MS + 1 );
		setVisibility( 'visible' );
		expect( refresh ).toHaveBeenCalledTimes( 1 );
	} );

	test( 'unbind cleans up all listeners', async () => {
		const refresh = vi.fn( async () => undefined );
		const unbind = bindResumeMenuRefresh( refresh );
		unbind();

		vi.advanceTimersByTime( MENU_RESUME_CHECK_MIN_INTERVAL_MS + 1 );
		setVisibility( 'visible' );
		window.dispatchEvent( new Event( 'pageshow' ) );
		expect( refresh ).not.toHaveBeenCalled();
	} );
} );

describe( 'bindMenuRefresh', () => {
	/** The ids of every dock list the shell applied, in order. */
	let docks: string[][];
	/** The same for the desktop icon lists. */
	let icons: string[][];
	let hooks: FakeWpHooks;
	let addListener: MockInstance< typeof window.addEventListener >;

	const ids = ( list: unknown ): string[] =>
		( list as Array< { id: string } > ).map( ( { id } ) => id );

	function bind( config: Record< string, unknown > = {} ): () => Promise< void > {
		const sync = async (): Promise< void > => undefined;
		return bindMenuRefresh( {
			layoutDispatcher: {
				applyDockItems: ( list: unknown ) => docks.push( ids( list ) ),
				applyDesktopIcons: ( list: unknown ) => icons.push( ids( list ) ),
			},
			desktopArea: document.createElement( 'div' ),
			config: { adminUrl: `${ location.origin }/wp-admin/`, menuSig: 'boot', ...config },
			syncNativeWindows: sync,
			syncServerWidgets: sync,
			syncServerWallpapers: sync,
			syncServerCommands: sync,
			syncServerSettingsTabs: sync,
			syncServerTitleBarButtons: sync,
			syncServerWindowActions: sync,
			syncServerUnfocusEffects: sync,
			syncServerWindowLinkRenderers: sync,
			syncServerDockRailRenderers: sync,
			syncServerGames: sync,
			renderIcons: () => undefined,
		} as unknown as MenuRefreshDeps );
	}

	/** The hidden admin pages that are loading right now. */
	const probes = (): HTMLIFrameElement[] => [ ...document.querySelectorAll( 'iframe' ) ];

	function post( data: unknown, from: Partial< MessageEventInit > = {} ): void {
		window.dispatchEvent(
			new MessageEvent( 'message', { data, origin: location.origin, ...from } ),
		);
	}

	/** The one loading probe reports its payload, as the bridge in it does. */
	async function answer( payload: Record< string, unknown > = {} ): Promise< void > {
		post(
			{ type: 'os-plugins-changed', payload: { dockItems: [ { id: 'dashboard' } ], ...payload } },
			{ source: probes()[ 0 ].contentWindow },
		);
		await vi.advanceTimersByTimeAsync( 0 );
	}

	beforeEach( () => {
		docks = [];
		icons = [];
		hooks = installHooksStub();
		vi.useFakeTimers();
		addListener = vi.spyOn( window, 'addEventListener' );
	} );

	afterEach( () => {
		// The shell binds once for the life of the page; a test has to
		// take its listener away itself.
		for ( const [ type, listener ] of addListener.mock.calls ) {
			window.removeEventListener( type, listener as EventListener );
		}
		addListener.mockRestore();
		_resetResumeMenuCheck();
		probes().forEach( ( probe ) => probe.remove() );
		vi.useRealTimers();
		clearHooksStub();
	} );

	test( 'a refresh loads one hidden admin page and settles with its payload', async () => {
		const refresh = bind();
		const calls = [ refresh(), refresh() ];

		const [ probe, second ] = probes();
		expect( second ).toBeUndefined();
		const url = new URL( probe.src );
		expect( url.pathname ).toBe( '/wp-admin/admin.php' );
		expect( Object.fromEntries( url.searchParams ) ).toEqual( {
			openstation_chromeless: '1',
			openstation_menu_refresh: '1',
		} );
		// Out of reach for a screen reader and for Tab.
		expect( probe.getAttribute( 'aria-hidden' ) ).toBe( 'true' );
		expect( probe.tabIndex ).toBe( -1 );

		// Another window reporting meanwhile is not this page's answer,
		// and neither is another message from this page.
		post( { type: 'os-plugins-changed' }, { source: window } );
		post( { type: 'os-ready' }, { source: probe.contentWindow } );
		expect( probe.isConnected ).toBe( true );

		await answer( { dockItems: [ { id: 'dashboard' }, { id: 'acme' } ] } );
		await Promise.all( calls );
		expect( docks ).toEqual( [ [ 'dashboard', 'acme' ] ] );
		expect( probes() ).toEqual( [] );

		void refresh();
		expect( probes() ).toHaveLength( 1 );
	} );

	test( 'a page that never reports is given up on, and the caller goes on', async () => {
		const errors = recordActions( hooks, [ HOOKS.SHELL_ERROR ] );
		const refresh = bind()();

		await vi.advanceTimersByTimeAsync( 7999 );
		expect( probes() ).toHaveLength( 1 );
		await vi.advanceTimersByTimeAsync( 1 );
		await refresh;

		expect( probes() ).toEqual( [] );
		expect( errors ).toMatchObject( [ { args: [ { scope: 'menu-refresh' } ] } ] );
	} );

	test.each( [ '', 'not a url' ] )(
		'with the admin URL %o there is no page to load, and the caller goes on',
		async ( adminUrl ) => {
			await bind( { adminUrl } )();
			expect( probes() ).toEqual( [] );
		},
	);

	test( 'a payload from a window lands on the dock and on the desktop icons', () => {
		bind();
		post( {
			type: 'os-plugins-changed',
			payload: { dockItems: [ { id: 'dashboard' } ], desktopIcons: [ { id: 'acme' } ] },
		} );
		expect( docks ).toEqual( [ [ 'dashboard' ] ] );
		expect( icons ).toEqual( [ [ 'acme' ] ] );
	} );

	test( 'another origin cannot rewrite the dock, and a report without a payload keeps it', () => {
		bind();
		post(
			{ type: 'os-plugins-changed', payload: { dockItems: [ { id: 'evil' } ] } },
			{ origin: 'https://attacker.test' },
		);
		post( { type: 'os-plugins-changed' } );
		post( null );
		expect( docks ).toEqual( [] );
	} );

	test( 'a burst of update reports costs one page; one that lands late asks again', async () => {
		bind();
		post( { type: 'os-updates-changed' } );
		vi.advanceTimersByTime( 500 );
		post( { type: 'os-updates-changed' } );
		vi.advanceTimersByTime( 599 );
		expect( probes() ).toEqual( [] );
		vi.advanceTimersByTime( 1 );
		const [ first ] = probes();
		expect( first ).toBeDefined();

		// Two more updates finish while the page loads. Its counts can be
		// older than they are, so one more page follows, not two.
		post( { type: 'os-updates-changed' } );
		vi.advanceTimersByTime( 600 );
		post( { type: 'os-updates-changed' } );
		vi.advanceTimersByTime( 600 );
		expect( probes() ).toHaveLength( 1 );

		await answer();
		expect( first.isConnected ).toBe( false );
		expect( probes() ).toHaveLength( 1 );
		await answer();
		expect( probes() ).toEqual( [] );
	} );

	test( 'an update report asks again when a page that somebody else asked for is loading', async () => {
		bind();
		vi.advanceTimersByTime( MENU_RESUME_CHECK_MIN_INTERVAL_MS );
		window.dispatchEvent( new Event( 'pageshow' ) );
		const [ first ] = probes();
		post( { type: 'os-updates-changed' } );
		vi.advanceTimersByTime( 600 );
		expect( probes() ).toEqual( [ first ] );

		await answer();
		expect( first.isConnected ).toBe( false );
		expect( probes() ).toHaveLength( 1 );
	} );

	test( 'a page whose menu the dock already shows costs nothing', () => {
		bind( { menuSig: 'boot' } );
		post( { type: 'os-menu-signature', sig: 'boot' } );
		post( { type: 'os-menu-signature', sig: '' } );
		post( { type: 'os-menu-signature' } );
		expect( probes() ).toEqual( [] );
	} );

	test( 'a changed menu costs one page, whose payload settles it', async () => {
		bind( { menuSig: 'boot' } );
		post( { type: 'os-menu-signature', sig: 'with-books' } );
		post( { type: 'os-menu-signature', sig: 'with-books' } );
		expect( probes() ).toHaveLength( 1 );

		await answer( { menuSig: 'with-books' } );
		post( { type: 'os-menu-signature', sig: 'with-books' } );
		expect( probes() ).toEqual( [] );
	} );

	test( 'a changed menu is asked for again after a page that never reported', async () => {
		bind( { menuSig: 'boot' } );
		post( { type: 'os-menu-signature', sig: 'with-books' } );
		await vi.advanceTimersByTimeAsync( 8000 );
		expect( probes() ).toEqual( [] );

		post( { type: 'os-menu-signature', sig: 'with-books' } );
		expect( probes() ).toHaveLength( 1 );
	} );

	test( 'coming back to the page after a while asks too', () => {
		bind();
		vi.advanceTimersByTime( MENU_RESUME_CHECK_MIN_INTERVAL_MS );
		window.dispatchEvent( new Event( 'pageshow' ) );
		expect( probes() ).toHaveLength( 1 );
	} );
} );
