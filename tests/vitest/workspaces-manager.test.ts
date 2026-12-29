/**
 * Workspace operations: create, edit, provision, and the server sync.
 *
 * The one with real ordering in it is provisioning, and the rule it
 * exists to pin is that the launch list runs **once per workspace, not
 * once per visit**. Close a window the workspace opened, switch away,
 * come back — the desk stays as the user left it. Get that wrong and
 * the workspace refuses to be tidied.
 */

import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from 'vitest';
import { WindowManager } from '../../src/window-manager';
import type { NavItem } from '../../src/nav';
import {
	applyServerWorkspacePresets,
	applyWorkspaceView,
	applyWorkspaceWidgets,
	captureWorkspaceWindows,
	createWorkspace,
	findWorkspacePreset,
	getWorkspaceProfile,
	installWorkspacePresetSync,
	listWorkspacePresets,
	provisionWorkspace,
	reopenWorkspaceWindows,
	saveDeskToWorkspace,
	setWorkspaceProfile,
	absoluteAdminUrl,
	WORKSPACE_MAX_WINDOWS,
	type WorkspaceDeps,
} from '../../src/workspaces';
import {
	_resetNativeUrlRemap,
	bindNativeUrlRemap,
	registerNativeUrlRemap,
} from '../../src/native-url-remap';
import {
	clearHooksStub,
	installHooksStub,
	recordActions,
	type FakeWpHooks,
} from './helpers/hooks-stub';

const ADMIN_URL = 'http://example.test/wp-admin/';

const WORKSPACE_HOOKS = [
	'os.workspaces.updated',
	'os.workspaces.provisioned',
] as const;

function navItems(): NavItem[] {
	return [
		{
			id: 'edit-php',
			kind: 'core',
			title: 'Posts',
			icon: 'dashicons-admin-post',
			menu: {
				id: 'edit.php',
				title: 'Posts',
				icon: 'dashicons-admin-post',
				url: 'edit.php',
				badge: 0,
				submenu: [ { title: 'Add Post', url: 'post-new.php' } ],
				selfLabel: 'All Posts',
				multi: true,
				isCore: true,
			},
		},
		{
			id: 'my-panel',
			kind: 'app',
			title: 'My panel',
			icon: 'dashicons-admin-generic',
			windowId: 'my-panel',
		},
		// A control, so the tests that must never name one have one
		// to not name.
		{
			id: 'os-exit',
			kind: 'control',
			title: 'Exit',
			icon: 'dashicons-exit',
			locked: true,
		},
	];
}

describe( 'workspace operations', () => {
	let hooks: FakeWpHooks;
	let desktop: HTMLElement;
	let manager: WindowManager;
	let deps: WorkspaceDeps;
	let openNative: Mock< WorkspaceDeps[ 'openNative' ] >;
	let refreshLayout: Mock< WorkspaceDeps[ 'refreshLayout' ] >;
	let setVisibleWidgets: Mock< NonNullable< WorkspaceDeps[ 'setVisibleWidgets' ] > >;
	let setAppearance: Mock< NonNullable< WorkspaceDeps[ 'setAppearance' ] > >;

	beforeEach( () => {
		hooks = installHooksStub();
		desktop = document.createElement( 'div' );
		Object.defineProperty( desktop, 'getBoundingClientRect', {
			value: () =>
				( {
					left: 0,
					top: 0,
					right: 1600,
					bottom: 900,
					width: 1600,
					height: 900,
					x: 0,
					y: 0,
					toJSON: () => ( {} ),
				} ) as DOMRect,
		} );
		Object.defineProperty( desktop, 'clientWidth', {
			value: 1600,
			configurable: true,
		} );
		Object.defineProperty( desktop, 'clientHeight', {
			value: 900,
			configurable: true,
		} );
		document.body.appendChild( desktop );
		manager = new WindowManager( desktop );
		openNative = vi.fn();
		refreshLayout = vi.fn();
		setVisibleWidgets = vi.fn();
		setAppearance = vi.fn();
		deps = {
			manager,
			getNavItems: navItems,
			adminUrl: ADMIN_URL,
			deriveWindowId: ( url: string ) =>
				url.replace( /[^a-z0-9]+/gi, '-' ).toLowerCase(),
			openNative,
			refreshLayout,
			setVisibleWidgets,
			setAppearance,
		};
	} );

	afterEach( async () => {
		// `provisionWorkspace` settles two animation frames later — the
		// layout pass and the `os.workspaces.provisioned` action. A test
		// that returns before those frames land would leave the action to
		// fire against a torn-down hooks stub, an unhandled error that
		// only shows on a slow runner. Let the frames drain first.
		await new Promise< number >( ( resolve ) =>
			requestAnimationFrame( () => requestAnimationFrame( resolve ) ),
		);
		for ( const win of manager.getAll() ) {
			win.destroy();
		}
		desktop.remove();
		_resetNativeUrlRemap();
		clearHooksStub();
		vi.restoreAllMocks();
	} );

	test( 'create() from a template names, profiles and activates the desk', () => {
		const before = manager.getDesktops().length;
		const created = createWorkspace( deps, { preset: 'publishing' } );

		expect( manager.getDesktops() ).toHaveLength( before + 1 );
		expect( created.label ).toBe( 'Publishing' );
		expect( manager.getActiveDesktopId() ).toBe( created.id );

		const profile = getWorkspaceProfile( manager, created.id );
		expect( profile?.preset ).toBe( 'publishing' );
		expect( profile?.layout ).toBe( 'focus' );
		// The rails answer to the profile, so a write has to repaint.
		expect( refreshLayout ).toHaveBeenCalled();
	} );

	test( 'create() without a template leaves a plain Space', () => {
		const created = createWorkspace( deps, { activate: false } );
		expect( getWorkspaceProfile( manager, created.id ) ).toBeNull();
		// Not activated: the caller said so.
		expect( manager.getActiveDesktopId() ).not.toBe( created.id );
	} );

	test( 'the profile filter can extend a template before it lands', () => {
		hooks.addFilter(
			'os.workspaces.profile',
			'test/extend',
			( profile: unknown ) => ( {
				...( profile as Record< string, unknown > ),
				icon: 'dashicons-star-filled',
			} ),
		);
		const created = createWorkspace( deps, { preset: 'commerce' } );
		expect( getWorkspaceProfile( manager, created.id )?.icon ).toBe(
			'dashicons-star-filled',
		);
	} );

	test( 'setProfile( null ) turns a workspace back into a plain Space', () => {
		const created = createWorkspace( deps, { preset: 'commerce' } );
		const log = recordActions( hooks, WORKSPACE_HOOKS );

		expect( setWorkspaceProfile( deps, created.id, null ) ).toBe( true );
		expect( getWorkspaceProfile( manager, created.id ) ).toBeNull();
		expect(
			log.some( ( e ) => e.name === 'os.workspaces.updated' ),
		).toBe( true );
	} );

	test( 'setProfile on an unknown desktop reports failure', () => {
		expect( setWorkspaceProfile( deps, 'desktop-nope', null ) ).toBe(
			false,
		);
	} );

	test( 'provision opens the launch list once and never again', async () => {
		// `openNew`, not `open`: a desk's list declares N windows, and
		// two entries that resolve to one window (two tabs of the
		// native Posts window) have to be two of them.
		const open = vi
			.spyOn( manager, 'openNew' )
			.mockResolvedValue( {} as never );
		const created = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				windows: [
					{ match: 'edit.php', url: 'post-new.php' },
					{ match: 'my-panel' },
				],
				layout: 'free',
				provisioned: false,
			},
		} );

		provisionWorkspace( deps, created.id );

		expect( open ).toHaveBeenCalledTimes( 1 );
		expect( open.mock.calls[ 0 ][ 0 ] ).toMatchObject( {
			url: `${ ADMIN_URL }post-new.php`,
			desktopId: created.id,
		} );
		// An entry with no url opens the matched item's native window.
		expect( openNative ).toHaveBeenCalledWith( 'my-panel' );
		expect(
			getWorkspaceProfile( manager, created.id )?.provisioned,
		).toBe( true );

		// Second pass: the user has since closed one of these, and the
		// desk must stay as they left it.
		open.mockClear();
		openNative.mockClear();
		provisionWorkspace( deps, created.id );
		expect( open ).not.toHaveBeenCalled();
		expect( openNative ).not.toHaveBeenCalled();
	} );

	test( 'a focus desk leads with its first entry, not the window that opened last', async () => {
		// The Publishing template: the blank draft first, the Posts list
		// second, so the list is the window focused when the layout runs.
		const created = createWorkspace( deps, { preset: 'publishing' } );

		provisionWorkspace( deps, created.id );
		await new Promise< number >( ( resolve ) =>
			requestAnimationFrame( () => requestAnimationFrame( resolve ) ),
		);

		const pageOf = ( page: string ) =>
			manager
				.getAll()
				.find( ( w ) => w.config.url === `${ ADMIN_URL }${ page }` )!;
		// The work area is 1568 wide after padding; the lead takes 0.64.
		expect( pageOf( 'post-new.php' ).element.style.left ).toBe( '16px' );
		expect( pageOf( 'post-new.php' ).element.style.width ).toBe(
			`${ Math.floor( 1568 * 0.64 ) }px`,
		);
		expect( pageOf( 'edit.php' ).element.style.left ).not.toBe( '16px' );

		// Restore puts the desk back the way it was defined, whichever
		// window the user reached for since.
		manager.focus( pageOf( 'edit.php' ) );
		provisionWorkspace( deps, created.id, { force: true } );
		await new Promise< number >( ( resolve ) =>
			requestAnimationFrame( () => requestAnimationFrame( resolve ) ),
		);
		expect( manager.getAll() ).toHaveLength( 2 );
		expect( pageOf( 'post-new.php' ).element.style.left ).toBe( '16px' );
		expect( pageOf( 'edit.php' ).element.style.left ).not.toBe( '16px' );

		// A reload bringing the list back re-arranges the desk, and the
		// reopened list, focused as it lands, still takes the margin.
		pageOf( 'edit.php' ).close();
		reopenWorkspaceWindows( deps, created.id );
		for ( let i = 0; i < 2; i++ ) {
			await new Promise< number >( ( resolve ) =>
				requestAnimationFrame( () => requestAnimationFrame( resolve ) ),
			);
		}
		expect( manager.getAll() ).toHaveLength( 2 );
		expect( pageOf( 'post-new.php' ).element.style.left ).toBe( '16px' );
		expect( pageOf( 'edit.php' ).element.style.left ).not.toBe( '16px' );
	} );

	test( 'a launch opens the way a menu pick does, one window per entry', async () => {
		const openNew = vi
			.spyOn( manager, 'openNew' )
			.mockResolvedValue( {} as never );
		const native: string[] = [];
		const claim = ( id: string ) => {
			native.push( id );
			return true;
		};
		bindNativeUrlRemap( {
			getSnapshot: () => ( {} ) as never,
			openById: claim,
			openNewById: claim,
			adminUrl: ADMIN_URL,
		} );
		registerNativeUrlRemap( {
			id: 'desktop-mode-posts',
			nativeWindowId: 'desktop-mode-posts',
			matches: ( _url, parsed ) => parsed.pathname.endsWith( '/post-new.php' ),
		} );
		const created = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				windows: [
					// A page the opt-in gives a native window: the desk
					// must get THAT window, not an iframe of the URL.
					{ match: 'edit.php', url: 'post-new.php' },
					// One nothing claims still carries the menu's own
					// metadata, so it comes up with its tab strip.
					{ match: 'edit.php', url: 'edit.php' },
				],
				layout: 'free',
				provisioned: false,
			},
		} );

		provisionWorkspace( deps, created.id );

		expect( native ).toEqual( [ 'desktop-mode-posts' ] );
		expect( openNew ).toHaveBeenCalledTimes( 1 );
		expect( openNew.mock.calls[ 0 ][ 0 ] ).toMatchObject( {
			url: `${ ADMIN_URL }edit.php`,
			parentUrl: 'edit.php',
			submenu: [ { title: 'Add Post', url: 'post-new.php' } ],
			selfLabel: 'All Posts',
		} );

		// Restore is the user asking again, and an intact desk has to
		// come out of it with the windows it had rather than a second
		// set: every entry takes a window before it opens one.
		openNew.mockRestore();
		const baseId = deps.deriveWindowId(
			absoluteAdminUrl( 'edit.php', ADMIN_URL ),
		);
		await manager.openNew( {
			id: baseId,
			baseId,
			url: `${ ADMIN_URL }edit.php`,
			title: 'Posts',
			desktopId: created.id,
		} );
		const again = vi
			.spyOn( manager, 'openNew' )
			.mockResolvedValue( {} as never );
		provisionWorkspace( deps, created.id, { force: true } );
		expect( again ).not.toHaveBeenCalled();
	} );

	test( 'reopen brings back a closed launch window and leaves the open ones alone', async () => {
		const created = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				// The Publishing desk's pair, and a native window.
				windows: [
					{ match: 'edit.php', url: 'post-new.php' },
					{ match: 'edit.php', url: 'edit.php' },
					{ match: 'my-panel' },
				],
				layout: 'free',
				// Already provisioned once — this is the F5 case.
				provisioned: true,
			},
		} );

		// Session restore brought the Posts list back, under the ids a
		// launch opens it with, on the Categories tab the user had
		// switched it to; the draft and the native window they closed.
		const baseId = deps.deriveWindowId(
			absoluteAdminUrl( 'edit.php', ADMIN_URL ),
		);
		await manager.openNew( {
			id: baseId,
			baseId,
			url: `${ ADMIN_URL }edit-tags.php?taxonomy=category`,
			title: 'Posts',
			desktopId: created.id,
		} );
		const open = vi
			.spyOn( manager, 'openNew' )
			.mockResolvedValue( {} as never );

		reopenWorkspaceWindows( deps, created.id );

		// The list is left alone and the draft comes back, not a
		// second list: the draft's entry comes first, but the window
		// is the list's by its id, whichever page it is on.
		expect( open ).toHaveBeenCalledTimes( 1 );
		expect( open.mock.calls[ 0 ][ 0 ] ).toMatchObject( {
			url: `${ ADMIN_URL }post-new.php`,
		} );
		// …and the closed native one is.
		expect( openNative ).toHaveBeenCalledWith( 'my-panel' );
	} );

	test( 'on a desk with suffixed ids, an entry takes the window on its page first', async () => {
		const created = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				windows: [
					{ match: 'edit.php', url: 'post-new.php' },
					{ match: 'edit.php', url: 'edit.php' },
				],
				layout: 'free',
				provisioned: true,
			},
		} );
		// A second Publishing desk: the first holds the ids its
		// entries open under, so this one's windows landed on suffixed
		// ids that name no entry.
		const baseId = deps.deriveWindowId(
			absoluteAdminUrl( 'edit.php', ADMIN_URL ),
		);
		const openOnDesk = ( id: string, page: string ) =>
			manager.openNew( {
				id,
				baseId,
				url: `${ ADMIN_URL }${ page }`,
				title: 'Posts',
				desktopId: created.id,
			} );
		await openOnDesk( `${ baseId }-3`, 'edit.php' );
		const open = vi
			.spyOn( manager, 'openNew' )
			.mockResolvedValue( {} as never );

		provisionWorkspace( deps, created.id, { force: true } );

		// The list is on its page, so Restore brings back the draft.
		expect( open ).toHaveBeenCalledTimes( 1 );
		expect( open.mock.calls[ 0 ][ 0 ] ).toMatchObject( {
			url: `${ ADMIN_URL }post-new.php`,
		} );

		// A draft saved since is on no entry's page, but it is still
		// the draft: with nothing closer, that entry takes what the
		// list's entry left.
		open.mockRestore();
		await openOnDesk( `${ baseId }-2`, 'post.php?post=5&action=edit' );
		const again = vi
			.spyOn( manager, 'openNew' )
			.mockResolvedValue( {} as never );
		provisionWorkspace( deps, created.id, { force: true } );
		expect( again ).not.toHaveBeenCalled();
	} );

	test( 'reopen re-runs the layout only when it brought a window back', async () => {
		const tile = vi.spyOn( manager, 'tile' );
		const created = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				windows: [ { match: 'edit.php', url: 'edit.php' } ],
				layout: 'tile',
				provisioned: true,
			},
		} );
		const baseId = deps.deriveWindowId(
			absoluteAdminUrl( 'edit.php', ADMIN_URL ),
		);
		const list = await manager.openNew( {
			id: baseId,
			baseId,
			url: `${ ADMIN_URL }edit.php`,
			title: 'Posts',
			desktopId: created.id,
		} );
		refreshLayout.mockClear();

		// A desk that came back whole keeps any window moved by hand.
		reopenWorkspaceWindows( deps, created.id );
		await new Promise< void >( ( resolve ) =>
			requestAnimationFrame( () => requestAnimationFrame( () => resolve() ) ),
		);
		expect( tile ).not.toHaveBeenCalled();

		// A window it brings back has no place of its own, so the desk
		// gets its arrangement back with it.
		list.destroy();
		await vi.waitFor( () => expect( manager.getById( baseId ) ).toBeUndefined() );
		reopenWorkspaceWindows( deps, created.id );
		await vi.waitFor( () => expect( tile ).toHaveBeenCalledTimes( 1 ) );

		// And `provisioned` is not written again.
		expect( refreshLayout ).not.toHaveBeenCalled();
	} );

	test( 'reopen is a no-op on a never-provisioned desk and a plain Space', () => {
		const open = vi
			.spyOn( manager, 'open' )
			.mockResolvedValue( {} as never );
		vi.spyOn( manager, 'getById' ).mockReturnValue( undefined );

		// A plain Space — no profile at all.
		const plain = createWorkspace( deps, {} );
		reopenWorkspaceWindows( deps, plain.id );

		// A workspace whose launch list has never run: that is
		// `provisionWorkspace`'s job, not this one's.
		const fresh = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				windows: [ { match: 'edit.php', url: 'edit.php' } ],
				layout: 'free',
				provisioned: false,
			},
		} );
		reopenWorkspaceWindows( deps, fresh.id );

		expect( open ).not.toHaveBeenCalled();
		expect( openNative ).not.toHaveBeenCalled();
	} );

	test( 'provision skips a launch whose app is not installed', () => {
		const open = vi
			.spyOn( manager, 'openNew' )
			.mockResolvedValue( {} as never );
		const created = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				windows: [ { match: 'woocommerce', url: 'admin.php?page=wc' } ],
				layout: 'free',
				provisioned: false,
			},
		} );

		provisionWorkspace( deps, created.id );

		expect( open ).not.toHaveBeenCalled();
	} );

	test( 'a forced provision runs the list again', async () => {
		const open = vi
			.spyOn( manager, 'openNew' )
			.mockResolvedValue( {} as never );
		const created = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				windows: [ { match: 'edit.php', url: 'edit.php' } ],
				layout: 'free',
				provisioned: true,
			},
		} );

		// Not forced: already provisioned, so nothing happens.
		provisionWorkspace( deps, created.id );
		expect( open ).not.toHaveBeenCalled();

		// Forced — the user pressed "Open them now".
		provisionWorkspace( deps, created.id, { force: true } );
		expect( open ).toHaveBeenCalledTimes( 1 );
	} );

	test( 'capture shapes the open windows into a launch list', async () => {
		const created = createWorkspace( deps, { preset: 'publishing' } );
		await manager.open( {
			id: 'edit-php',
			url: `${ ADMIN_URL }edit.php`,
			title: 'Posts',
			icon: 'dashicons-admin-post',
		} );
		await manager.open( {
			id: 'my-panel',
			url: '#my-panel',
			title: 'My panel',
			icon: 'dashicons-admin-generic',
			native: true,
		} );

		const captured = captureWorkspaceWindows( manager, created.id );

		// `toMatchObject`: each entry also carries a `place` (where the
		// window is, as fractions of the work area), which the
		// positioning test below pins on its own.
		expect( captured ).toMatchObject( [
			{
				match: 'edit-php',
				title: 'Posts',
				url: `${ ADMIN_URL }edit.php`,
			},
			// A native window carries no url — its `#slug` is a marker,
			// never somewhere to navigate — so it reopens through the
			// registry instead.
			{ match: 'my-panel', title: 'My panel' },
		] );
		expect( captured[ 1 ] ).not.toHaveProperty( 'url' );
	} );

	test( 'capture records where each window is, in a form that survives a resize', async () => {
		const created = createWorkspace( deps, { preset: 'publishing' } );
		// A free window: its box becomes fractions of the work area.
		const free = await manager.open( {
			id: 'edit-php',
			url: `${ ADMIN_URL }edit.php`,
			title: 'Posts',
			icon: 'dashicons-admin-post',
		} );
		free.element.style.left = '160px';
		free.element.style.top = '90px';
		Object.defineProperty( free.element, 'offsetLeft', { value: 160, configurable: true } );
		Object.defineProperty( free.element, 'offsetTop', { value: 90, configurable: true } );
		Object.defineProperty( free.element, 'offsetWidth', { value: 800, configurable: true } );
		Object.defineProperty( free.element, 'offsetHeight', { value: 450, configurable: true } );
		// A grid-snapped window: its cells come along as they are.
		const snapped = await manager.open( {
			id: 'upload-php',
			url: `${ ADMIN_URL }upload.php`,
			title: 'Media',
			icon: 'dashicons-admin-media',
		} );
		snapped._gridSpan = {
			anchor: { col: 3, row: 0 },
			cursor: { col: 5, row: 2 },
			cols: 6,
			rows: 6,
		};

		const captured = captureWorkspaceWindows( manager, created.id );

		expect( captured.find( ( w ) => w.match === 'edit-php' )?.place ).toEqual( {
			x: 0.1,
			y: 0.1,
			width: 0.5,
			height: 0.5,
		} );
		expect( captured.find( ( w ) => w.match === 'upload-php' )?.gridSpan ).toEqual(
			snapped._gridSpan,
		);
	} );

	test( 'saveDesk makes the workspace open the way the desk is', async () => {
		const created = createWorkspace( deps, { preset: 'commerce' } );
		await manager.open( {
			id: 'edit-php',
			url: `${ ADMIN_URL }edit.php`,
			title: 'Posts',
			icon: 'dashicons-admin-post',
		} );
		const log = recordActions( hooks, WORKSPACE_HOOKS );

		const saved = saveDeskToWorkspace( deps, created.id, {
			visibleAppIds: [ 'edit-php', 'my-panel', 'os-exit' ],
			mountedWidgetIds: [ 'clock', 'desktop-mode/notes' ],
		} );

		expect( saved?.windows.map( ( w ) => w.match ) ).toEqual( [ 'edit-php' ] );
		// The positions ARE the arrangement now; an algorithm re-laying
		// them out would undo the thing just saved.
		expect( saved?.layout ).toBe( 'free' );
		// What it would open is already open.
		expect( saved?.provisioned ).toBe( true );
		expect( saved?.widgets ).toEqual( { mode: 'only', ids: [ 'clock', 'desktop-mode/notes' ] } );
		// Controls are never named: the narrowing cannot hide them
		// and a checklist should not offer "Exit" as a choice.
		expect( saved?.apps ).toEqual( { mode: 'only', ids: [ 'edit-php', 'my-panel' ] } );
		// The template's own identity is kept — this is the same desk,
		// opening differently.
		expect( saved?.preset ).toBe( 'commerce' );
		expect( getWorkspaceProfile( manager, created.id ) ).toEqual( saved );
		expect( log.some( ( e ) => e.name === 'os.workspaces.updated' ) ).toBe( true );
	} );

	test( 'saveDesk turns a plain Space into a workspace', () => {
		const plain = manager.getDesktops()[ 0 ].id;
		expect( getWorkspaceProfile( manager, plain ) ).toBeNull();
		const saved = saveDeskToWorkspace( deps, plain );
		expect( saved ).not.toBeNull();
		expect( getWorkspaceProfile( manager, plain )?.provisioned ).toBe( true );
		// Nothing was said about apps or widgets, so nothing narrows.
		expect( saved?.apps.mode ).toBe( 'all' );
		expect( saved?.widgets?.mode ).toBe( 'all' );
		expect( saveDeskToWorkspace( deps, 'desktop-nope' ) ).toBeNull();
	} );

	test( 'provision puts a window where its entry says', async () => {
		const open = vi.spyOn( manager, 'openNew' );
		const created = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				windows: [
					{
						match: 'edit.php',
						url: 'edit.php',
						place: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
					},
				],
				layout: 'free',
				provisioned: false,
			},
		} );

		provisionWorkspace( deps, created.id );
		const win = await open.mock.results[ 0 ].value;

		// 1600×900 desk: a quarter in, half wide.
		expect( win.element.style.left ).toBe( '400px' );
		expect( win.element.style.top ).toBe( '225px' );
		expect( win.element.style.width ).toBe( '800px' );
		expect( win.element.style.height ).toBe( '450px' );
	} );

	test( 'capture stops at the number the server will keep', async () => {
		const created = createWorkspace( deps, {} );
		for ( let i = 0; i < WORKSPACE_MAX_WINDOWS + 3; i++ ) {
			await manager.open( {
				id: `w-${ i }`,
				url: `${ ADMIN_URL }w-${ i }.php`,
				title: `w-${ i }`,
				icon: 'dashicons-admin-generic',
			} );
		}
		// The desk would otherwise be told it kept fifteen and get back
		// twelve on the next reload.
		expect( captureWorkspaceWindows( manager, created.id ) ).toHaveLength(
			WORKSPACE_MAX_WINDOWS,
		);
	} );

	test( 'capture ignores windows on other desks', async () => {
		const first = manager.getActiveDesktopId();
		await manager.open( {
			id: 'edit-php',
			url: `${ ADMIN_URL }edit.php`,
			title: 'Posts',
			icon: 'dashicons-admin-post',
		} );
		const other = createWorkspace( deps, {} );

		expect( captureWorkspaceWindows( manager, other.id ) ).toEqual( [] );
		expect( captureWorkspaceWindows( manager, first ) ).toHaveLength( 1 );
	} );

	test( 'provision is a no-op on a plain Space', () => {
		const open = vi
			.spyOn( manager, 'open' )
			.mockResolvedValue( {} as never );
		provisionWorkspace( deps, manager.getActiveDesktopId() );
		expect( open ).not.toHaveBeenCalled();
	} );

	test( 'the desk’s look follows it, and hands back on a plain Space', () => {
		const woo = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				appearance: { wallpaper: 'mono', accent: 'rose' },
				windows: [],
				layout: 'free',
				provisioned: true,
			},
		} );

		applyWorkspaceView( deps, woo.id );
		expect( setAppearance ).toHaveBeenCalledWith( {
			wallpaper: 'mono',
			accent: 'rose',
		} );

		setAppearance.mockClear();
		applyWorkspaceView( deps, manager.getDesktops()[ 0 ].id );
		expect( setAppearance ).toHaveBeenCalledWith( null );
	} );

	test( 'the look is applied before the widgets', () => {
		// The column reads the accent and the dock placement the
		// appearance just set; the other order paints it twice.
		const order: string[] = [];
		setAppearance.mockImplementation( () => order.push( 'appearance' ) );
		setVisibleWidgets.mockImplementation( () => order.push( 'widgets' ) );

		applyWorkspaceView( deps, manager.getActiveDesktopId() );

		expect( order ).toEqual( [ 'appearance', 'widgets' ] );
	} );

	test( 'the widget column follows the desk, and only mounts', () => {
		const woo = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				widgets: { mode: 'only', ids: [ 'desktop-mode/site-views' ] },
				windows: [],
				layout: 'free',
				provisioned: true,
			},
		} );

		applyWorkspaceWidgets( deps, woo.id );
		expect( setVisibleWidgets ).toHaveBeenCalledWith( [
			'desktop-mode/site-views',
		] );

		// A plain Space hands the column back to the user — `null`,
		// never an empty list, which would blank what they built.
		setVisibleWidgets.mockClear();
		applyWorkspaceWidgets( deps, manager.getDesktops()[ 0 ].id );
		expect( setVisibleWidgets ).toHaveBeenCalledWith( null );
	} );

	test( 'a profile with no widgets field hands the column back', () => {
		// Every profile written before workspaces had widgets is in
		// this shape. It must mean "the user's own column", not "an
		// empty one".
		const desk = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				windows: [],
				layout: 'free',
				provisioned: true,
			},
		} );
		setVisibleWidgets.mockClear();
		applyWorkspaceWidgets( deps, desk.id );
		expect( setVisibleWidgets ).toHaveBeenCalledWith( null );
	} );

	test( 'editing a desk you are not on leaves the visible column alone', () => {
		const other = createWorkspace( deps, { activate: false } );
		manager.switchDesktop( manager.getDesktops()[ 0 ].id );
		setVisibleWidgets.mockClear();

		setWorkspaceProfile( deps, other.id, {
			preset: '',
			icon: 'dashicons-desktop',
			color: '',
			apps: { mode: 'all', ids: [] },
			widgets: { mode: 'only', ids: [ 'clock' ] },
			windows: [],
			layout: 'free',
			provisioned: true,
		} );

		// The editor can be opened on any desk; repainting the column
		// in front of the user with another desk's widgets would be a
		// write they did not ask for.
		expect( setVisibleWidgets ).not.toHaveBeenCalled();
	} );

	test( 'a profile write that keeps the look repaints the widgets, not the look', () => {
		const woo = createWorkspace( deps, {
			profile: {
				preset: '',
				icon: 'dashicons-desktop',
				color: '',
				apps: { mode: 'all', ids: [] },
				widgets: { mode: 'only', ids: [ 'clock' ] },
				appearance: { wallpaper: 'mono' },
				windows: [],
				layout: 'free',
				provisioned: true,
			},
		} );
		const profile = getWorkspaceProfile( manager, woo.id )!;
		setAppearance.mockClear();
		setVisibleWidgets.mockClear();

		// Adding a widget on the desk records it on the profile. Painting
		// the look again from that write put the workspace's wallpaper
		// back over the one the user had just picked on this desk.
		setWorkspaceProfile( deps, woo.id, {
			...profile,
			widgets: { mode: 'only', ids: [ 'clock', 'notes' ] },
		} );
		expect( setAppearance ).not.toHaveBeenCalled();
		expect( setVisibleWidgets ).toHaveBeenCalledWith( [ 'clock', 'notes' ] );

		// An edit that does change the look still paints it.
		setWorkspaceProfile( deps, woo.id, {
			...profile,
			appearance: { wallpaper: 'aurora' },
		} );
		expect( setAppearance ).toHaveBeenCalledWith( { wallpaper: 'aurora' } );
	} );

	test( 'a relative launch url resolves against wp-admin', () => {
		expect( absoluteAdminUrl( 'edit.php?post_type=product', ADMIN_URL ) ).toBe(
			`${ ADMIN_URL }edit.php?post_type=product`,
		);
		// An absolute one is a plugin's deliberate choice.
		expect(
			absoluteAdminUrl( 'https://other.test/x', ADMIN_URL ),
		).toBe( 'https://other.test/x' );
	} );
} );

describe( 'template server sync', () => {
	let teardown: ( () => void ) | null = null;

	beforeEach( () => {
		installHooksStub();
		teardown = installWorkspacePresetSync();
	} );

	afterEach( () => {
		_resetNativeUrlRemap();
		teardown?.();
		teardown = null;
		clearHooksStub();
	} );

	test( 'before the server has spoken, every built-in stands', () => {
		// A shell booting without the config key must not show an
		// empty switcher.
		expect( listWorkspacePresets().map( ( p ) => p.id ) ).toEqual( [
			'commerce',
			'learning',
			'publishing',
		] );
	} );

	test( 'a template the server no longer names is dropped', () => {
		applyServerWorkspacePresets( [
			{ id: 'learning' },
			{ id: 'publishing' },
		] );
		// The PHP filter removed Commerce — a blog with no store.
		expect( listWorkspacePresets().map( ( p ) => p.id ) ).toEqual( [
			'learning',
			'publishing',
		] );
		expect( findWorkspacePreset( 'commerce' ) ).toBeNull();
	} );

	test( 'a server template with an id of its own is registered whole', () => {
		applyServerWorkspacePresets( [
			{ id: 'commerce' },
			{ id: 'learning' },
			{ id: 'publishing' },
			{
				id: 'support',
				label: 'Support',
				icon: 'dashicons-sos',
				layout: 'columns',
				apps: [ 'edit-comments.php' ],
				windows: [ { match: 'edit-comments.php' } ],
				order: 40,
			},
		] );
		const support = findWorkspacePreset( 'support' );
		expect( support ).toMatchObject( {
			label: 'Support',
			layout: 'columns',
			apps: [ 'edit-comments.php' ],
		} );
		// Order 40 puts it after the three shipped desks.
		expect( listWorkspacePresets().at( -1 )?.id ).toBe( 'support' );
	} );

	test( 'a server template survives a payload that still names it', () => {
		applyServerWorkspacePresets( [ { id: 'commerce' }, { id: 'support' } ] );
		applyServerWorkspacePresets( [ { id: 'commerce' }, { id: 'support' } ] );
		expect( findWorkspacePreset( 'support' ) ).not.toBeNull();
	} );

	test( 'a server template retires when its plugin is deactivated', () => {
		applyServerWorkspacePresets( [ { id: 'commerce' }, { id: 'support' } ] );
		expect( findWorkspacePreset( 'support' ) ).not.toBeNull();
		applyServerWorkspacePresets( [ { id: 'commerce' } ] );
		expect( findWorkspacePreset( 'support' ) ).toBeNull();
	} );

	test( 'a malformed layout on a server template falls back', () => {
		applyServerWorkspacePresets( [
			{ id: 'commerce' },
			{ id: 'weird', layout: 'diagonal' },
		] );
		expect( findWorkspacePreset( 'weird' )?.layout ).toBe( 'free' );
	} );
} );
