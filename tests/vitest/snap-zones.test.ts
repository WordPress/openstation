/**
 * Edge-snap + split-overview behavioral tests.
 *
 * Covers:
 *   - detectSnapZone: left/right threshold + null zone
 *   - snapZoneBounds: exactly half-area, rounded to ints
 *   - updateSnapZoneForDrag: fires zone-pending + zone-canceled
 *     transitions at the right edges
 *   - commitSnapIfPending: writes target geometry, flips state, fires
 *     zone-committed
 *   - enterSplitOverview: thumbnails + click backdrop → exit,
 *     click window → fill + exit
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { WindowManager } from '../../src/window-manager';
import {
	detectSnapZone,
	oppositeHalfRect,
	snapZoneBounds,
	SNAP_EDGE_THRESHOLD,
	updateSnapZoneForDrag,
	commitSnapIfPending,
} from '../../src/window-manager/snap-zones';
import {
	enterSplitOverview,
	exitSplitOverview,
	fillOppositeHalfAndExit,
} from '../../src/window-manager/split-overview';
import { computeOverviewLayout } from '../../src/window-manager/geometry';
import {
	clearHooksStub,
	installHooksStub,
	recordActions,
	type FakeWpHooks,
} from './helpers/hooks-stub';

const SNAP_HOOKS = [
	'os.snap.zone-pending',
	'os.snap.zone-canceled',
	'os.snap.zone-committed',
	'os.snap.split-filled',
] as const;

function openConfig( id: string ) {
	return {
		id,
		url: `http://example.test/wp-admin/${ id }.php`,
		title: id,
		icon: 'dashicons-admin-generic',
	};
}

function mockDesktopRect(): DOMRect {
	return {
		left: 0,
		top: 0,
		right: 1600,
		bottom: 900,
		width: 1600,
		height: 900,
		x: 0,
		y: 0,
		toJSON: () => ( {} ),
	} as DOMRect;
}

describe( 'snap-zones — pure math', async () => {
	test( 'detectSnapZone returns left near the left edge', async () => {
		expect( detectSnapZone( 0, mockDesktopRect() ) ).toBe( 'left' );
		expect( detectSnapZone( SNAP_EDGE_THRESHOLD, mockDesktopRect() ) ).toBe( 'left' );
		expect( detectSnapZone( SNAP_EDGE_THRESHOLD + 1, mockDesktopRect() ) ).toBeNull();
	} );

	test( 'detectSnapZone returns right near the right edge', async () => {
		expect( detectSnapZone( 1600, mockDesktopRect() ) ).toBe( 'right' );
		expect( detectSnapZone( 1600 - SNAP_EDGE_THRESHOLD, mockDesktopRect() ) ).toBe( 'right' );
		expect( detectSnapZone( 1600 - SNAP_EDGE_THRESHOLD - 1, mockDesktopRect() ) ).toBeNull();
	} );

	test( 'detectSnapZone returns top near the top edge', async () => {
		expect( detectSnapZone( 800, mockDesktopRect(), 0 ) ).toBe( 'top' );
		expect( detectSnapZone( 800, mockDesktopRect(), SNAP_EDGE_THRESHOLD ) ).toBe( 'top' );
		expect( detectSnapZone( 800, mockDesktopRect(), SNAP_EDGE_THRESHOLD + 1 ) ).toBeNull();
		expect( detectSnapZone( 800, mockDesktopRect(), 0, false ) ).toBeNull();
	} );

	test( 'detectSnapZone returns null in the middle', async () => {
		expect( detectSnapZone( 800, mockDesktopRect() ) ).toBeNull();
		expect( detectSnapZone( 800, mockDesktopRect(), 500 ) ).toBeNull();
		expect( detectSnapZone( 500, mockDesktopRect() ) ).toBeNull();
	} );
} );

describe( 'snap-zones — manager lifecycle', async () => {
	let hooks: FakeWpHooks;
	let desktop: HTMLElement;
	let manager: WindowManager;

	beforeEach( async () => {
		hooks = installHooksStub();
		desktop = document.createElement( 'div' );
		Object.defineProperty( desktop, 'getBoundingClientRect', {
			value: () => mockDesktopRect(),
		} );
		Object.defineProperty( desktop, 'clientWidth', { value: 1600, configurable: true } );
		Object.defineProperty( desktop, 'clientHeight', { value: 900, configurable: true } );
		document.body.appendChild( desktop );
		manager = new WindowManager( desktop );
	} );

	afterEach( async () => {
		for ( const win of manager.getAll() ) {
			win.destroy();
		}
		desktop.remove();
		clearHooksStub();
	} );

	test( 'snapZoneBounds gives half area for left/right and full area for top', async () => {
		const left = snapZoneBounds( manager, 'left' );
		const right = snapZoneBounds( manager, 'right' );
		const top = snapZoneBounds( manager, 'top' );
		expect( left ).toEqual( { x: 0, y: 0, width: 800, height: 900 } );
		expect( right ).toEqual( { x: 800, y: 0, width: 800, height: 900 } );
		expect( top ).toEqual( { x: 0, y: 0, width: 1600, height: 900 } );
	} );

	test( 'updateSnapZoneForDrag fires pending when entering and canceled when leaving', async () => {
		const win = await manager.open( openConfig( 'a' ) );
		const log = recordActions( hooks, SNAP_HOOKS );

		// Enter the left zone.
		updateSnapZoneForDrag( manager, win, 10, 200 );
		expect( log.some( ( e ) => e.name === 'os.snap.zone-pending' ) ).toBe( true );

		// Move to the middle — cancels.
		updateSnapZoneForDrag( manager, win, 800, 200 );
		expect( log.some( ( e ) => e.name === 'os.snap.zone-canceled' ) ).toBe( true );

		// Re-enter — pending fires again. Count rather than truthy so
		// the hysteresis is obvious if we ever add it.
		const pendingBefore = log.filter( ( e ) => e.name === 'os.snap.zone-pending' ).length;
		updateSnapZoneForDrag( manager, win, 10, 200 );
		const pendingAfter = log.filter( ( e ) => e.name === 'os.snap.zone-pending' ).length;
		expect( pendingAfter ).toBe( pendingBefore + 1 );
	} );

	test( 'updateSnapZoneForDrag fires pending when entering top zone and canceled when leaving', async () => {
		const win = await manager.open( openConfig( 'a' ) );
		const log = recordActions( hooks, SNAP_HOOKS );

		// Move below top threshold to arm readiness.
		updateSnapZoneForDrag( manager, win, 800, 100 );
		expect( manager._snapTopReady ).toBe( true );
		expect( manager._snapPendingZone ).toBeNull();

		// Enter the top zone in the middle of the screen.
		updateSnapZoneForDrag( manager, win, 800, 10 );
		const pending = log.find( ( e ) => e.name === 'os.snap.zone-pending' );
		expect( pending ).toBeDefined();
		expect( ( pending!.args[ 0 ] as { zone: string } ).zone ).toBe( 'top' );

		// Move down toward the middle of the screen — cancels.
		updateSnapZoneForDrag( manager, win, 800, 400 );
		expect( log.some( ( e ) => e.name === 'os.snap.zone-canceled' ) ).toBe( true );

		// Re-enter top zone.
		const pendingBefore = log.filter( ( e ) => e.name === 'os.snap.zone-pending' ).length;
		updateSnapZoneForDrag( manager, win, 800, 5 );
		const pendingAfter = log.filter( ( e ) => e.name === 'os.snap.zone-pending' ).length;
		expect( pendingAfter ).toBe( pendingBefore + 1 );
	} );

	test( 'drag starting inside top band and moving sideways does not arm top snap', async () => {
		const win = await manager.open( openConfig( 'a' ) );
		const log = recordActions( hooks, SNAP_HOOKS );

		// Drag moves sideways within the top band without having dipped below it.
		updateSnapZoneForDrag( manager, win, 400, 25 );
		updateSnapZoneForDrag( manager, win, 600, 25 );

		expect( manager._snapTopReady ).toBe( false );
		expect( manager._snapPendingZone ).toBeNull();
		expect( log.some( ( e ) => e.name === 'os.snap.zone-pending' ) ).toBe( false );
	} );

	test( 'updateSnapZoneForDrag is idempotent within the same zone', async () => {
		const win = await manager.open( openConfig( 'a' ) );
		const log = recordActions( hooks, SNAP_HOOKS );
		updateSnapZoneForDrag( manager, win, 5, 200 );
		updateSnapZoneForDrag( manager, win, 10, 200 );
		updateSnapZoneForDrag( manager, win, 15, 200 );
		const pending = log.filter( ( e ) => e.name === 'os.snap.zone-pending' );
		expect( pending.length ).toBe( 1 );
	} );

	test( 'commitSnapIfPending writes target bounds + flips state + fires committed', async () => {
		const win = await manager.open( openConfig( 'a' ) );
		// Arm the left zone.
		updateSnapZoneForDrag( manager, win, 5, 200 );
		const log = recordActions( hooks, SNAP_HOOKS );

		const consumed = commitSnapIfPending( manager, win );
		expect( consumed ).toBe( true );

		expect( win.state ).toBe( 'snapped-left' );
		expect( win.element.style.left ).toBe( '0px' );
		expect( win.element.style.width ).toBe( '800px' );
		expect( win.element.classList.contains( 'os-window--snapped-left' ) ).toBe( true );

		const committed = log.find( ( e ) => e.name === 'os.snap.zone-committed' );
		expect( committed ).toBeDefined();
		expect(
			( committed!.args[ 0 ] as { zone: string } ).zone,
		).toBe( 'left' );
	} );

	test( 'commitSnapIfPending for top zone maximizes window and does not enter split overview', async () => {
		const win = await manager.open( openConfig( 'a' ) );
		// Arm the top zone by moving below threshold and then to the top edge.
		updateSnapZoneForDrag( manager, win, 800, 100 );
		updateSnapZoneForDrag( manager, win, 800, 5 );
		const log = recordActions( hooks, SNAP_HOOKS );

		const consumed = commitSnapIfPending( manager, win );
		expect( consumed ).toBe( true );

		expect( win.state ).toBe( 'maximized' );
		expect( win.element.style.left ).toBe( '0px' );
		expect( win.element.style.top ).toBe( '0px' );
		expect( win.element.style.width ).toBe( '1600px' );
		expect( win.element.style.height ).toBe( '900px' );
		expect( win.element.classList.contains( 'os-window--maximized' ) ).toBe( true );

		const committed = log.find( ( e ) => e.name === 'os.snap.zone-committed' );
		expect( committed ).toBeDefined();
		expect(
			( committed!.args[ 0 ] as { zone: string } ).zone,
		).toBe( 'top' );

		// Top snap must NOT enter split overview.
		expect( manager._splitOverviewActive ).toBe( false );
	} );

	test( 'commitSnapIfPending for top zone restores pre-drag floating rect from _snapDragOrigin', async () => {
		const win = await manager.open( openConfig( 'a' ) );
		const origin = { x: 112, y: 237, width: 800, height: 600 };
		manager._snapDragOrigin = origin;

		// Move below then to top edge.
		updateSnapZoneForDrag( manager, win, 800, 100 );
		updateSnapZoneForDrag( manager, win, 800, 5 );

		commitSnapIfPending( manager, win );

		expect( win.state ).toBe( 'maximized' );
		expect( win._savedGeometry ).toEqual( origin );

		win.toggleMaximize();
		expect( win.state ).toBe( 'normal' );
		expect( win.element.style.left ).toBe( '112px' );
		expect( win.element.style.top ).toBe( '237px' );
	} );

	test( 'snapTo remembers the floating rect, and a snap from a snapped state does not overwrite it', async () => {
		// A scripted snap (the shell tour's "Do it for me") went through
		// `applySnap`, which is the geometry alone: dragging the window off
		// the edge afterwards restored a default size, not the user's.
		const win = await manager.open( openConfig( 'a' ) );
		const floating = { offsetLeft: 300, offsetTop: 200, offsetWidth: 700, offsetHeight: 500 };
		for ( const [ prop, value ] of Object.entries( floating ) ) {
			Object.defineProperty( win.element, prop, { value, configurable: true } );
		}
		win._savedGeometry = null;

		win.snapTo( 'left' );
		expect( win.state ).toBe( 'snapped-left' );
		expect( win._savedGeometry ).toEqual( { x: 300, y: 200, width: 700, height: 500 } );

		// Now the rect on screen is the snap's, not the user's.
		Object.defineProperty( win.element, 'offsetWidth', { value: 800, configurable: true } );
		win.snapTo( 'right' );
		expect( win.state ).toBe( 'snapped-right' );
		expect( win._savedGeometry ).toEqual( { x: 300, y: 200, width: 700, height: 500 } );
	} );

	test( 'a half widens to a minimum width, and the other side takes the remainder', async () => {
		// The bug: a 1000px-minimum window snapped to 800px whatever it
		// declared. The preview has to show what the commit will do.
		const wide = await manager.open( { ...openConfig( 'wide' ), minWidth: 1000 } );
		const narrow = await manager.open( openConfig( 'narrow' ) );
		const geometry = ( w: typeof wide ) => [ w.element.style.left, w.element.style.width ];

		narrow.snapTo( 'right' );
		expect( geometry( narrow ) ).toEqual( [ '800px', '800px' ] );

		expect( snapZoneBounds( manager, 'left', wide ) ).toEqual( { x: 0, y: 0, width: 1000, height: 900 } );
		wide.snapTo( 'left' );
		expect( geometry( wide ) ).toEqual( [ '0px', '1000px' ] );
		// Already snapped across: it makes room rather than hiding under.
		expect( geometry( narrow ) ).toEqual( [ '1000px', '600px' ] );

		// The wide one leaves, and the split goes back to the middle.
		wide.unsnap();
		expect( geometry( narrow ) ).toEqual( [ '800px', '800px' ] );
	} );

	test( 'two halves whose minimums cannot both fit each keep theirs and overlap', async () => {
		const a = await manager.open( { ...openConfig( 'a' ), minWidth: 1000 } );
		const b = await manager.open( { ...openConfig( 'b' ), minWidth: 1000 } );
		a.snapTo( 'left' );
		b.snapTo( 'right' );
		// Each against its own edge, inside the work area.
		expect( [ a.element.style.left, a.element.style.width ] ).toEqual( [ '0px', '1000px' ] );
		expect( [ b.element.style.left, b.element.style.width ] ).toEqual( [ '600px', '1000px' ] );
	} );

	test( 'commitSnapIfPending returns false when no zone is armed', async () => {
		const win = await manager.open( openConfig( 'a' ) );
		expect( commitSnapIfPending( manager, win ) ).toBe( false );
	} );

	test( 'second drag while split-overview is active does NOT re-arm snap', async () => {
		// Simulate the picker being up.
		const win = await manager.open( openConfig( 'a' ) );
		manager._splitOverviewActive = true;
		const log = recordActions( hooks, SNAP_HOOKS );

		updateSnapZoneForDrag( manager, win, 5, 200 );
		expect(
			log.some( ( e ) => e.name === 'os.snap.zone-pending' ),
		).toBe( false );
	} );

	test( 'commit picks up zone from the most-recent updateSnapZoneForDrag', async () => {
		const win = await manager.open( openConfig( 'a' ) );
		updateSnapZoneForDrag( manager, win, 5, 200 ); // left
		updateSnapZoneForDrag( manager, win, 1595, 200 ); // right
		commitSnapIfPending( manager, win );
		expect( win.state ).toBe( 'snapped-right' );
		expect( win.element.style.left ).toBe( '800px' );
	} );

	test( 'picked partner is re-clickable after the fill (no lingering --overview class)', async () => {
		// Regression: after picking a thumbnail in the split
		// overview, the fill path left the `--overview` CSS class on
		// the picked window. That class pointer-events:none-s all
		// children AND makes the window's own pointerdown handler
		// early-return before firing onFocusRequest — so subsequent
		// clicks silently failed.
		const anchor = await manager.open( openConfig( 'anchor' ) );
		const partner = await manager.open( openConfig( 'partner' ) );
		// Stub offsetWidth/Height so computeOverviewLayout produces
		// finite numbers (jsdom has no layout engine).
		for ( const w of [ anchor, partner ] ) {
			Object.defineProperty( w.element, 'offsetWidth', { value: 800, configurable: true } );
			Object.defineProperty( w.element, 'offsetHeight', { value: 600, configurable: true } );
		}

		// Mark the anchor as snapped-left (mirroring the real flow
		// where `commitSnapIfPending` fires first).
		anchor.state = 'snapped-left';

		enterSplitOverview( manager, anchor, 'left' );
		// Overview class is on the partner (the eligible thumbnail).
		expect( partner.element.classList.contains( 'os-window--overview' ) ).toBe( true );

		// Drive the commit path directly — jsdom can't dispatch
		// `PointerEvent`s so the integration test goes through the
		// internal function rather than synthesizing events.
		fillOppositeHalfAndExit( manager, partner );

		// Partner is now snapped right + has shed the overview
		// class. That's the bug-regression assertion.
		expect( partner.state ).toBe( 'snapped-right' );
		expect( partner.element.classList.contains( 'os-window--overview' ) ).toBe( false );
		expect( partner.element.classList.contains( 'os-window--snapped-right' ) ).toBe( true );

		// A subsequent focus click on the partner must reach the
		// focus handler — i.e. the pointerdown listener inside
		// `Window.bindEvents` must NOT early-return because the
		// overview class is gone. Dispatch a plain Event (jsdom-
		// safe) at the window element; the focus-request branch
		// fires for every non-overview pointerdown regardless of
		// event subtype.
		let focusFired = 0;
		partner.onFocusRequest = () => {
			focusFired++;
		};
		partner.element.dispatchEvent(
			new Event( 'pointerdown', { bubbles: true } ),
		);
		expect( focusFired ).toBeGreaterThan( 0 );
	} );

	async function openSplitWithPartners() {
		const anchor = await manager.open( openConfig( 'anchor' ) );
		const first = await manager.open( openConfig( 'first' ) );
		const second = await manager.open( openConfig( 'second' ) );
		for ( const w of [ anchor, first, second ] ) {
			Object.defineProperty( w.element, 'offsetWidth', { value: 800, configurable: true } );
			Object.defineProperty( w.element, 'offsetHeight', { value: 600, configurable: true } );
		}
		// Raise `first` so stacking order (the grid) differs from DOM order.
		manager.focus( first );
		anchor.state = 'snapped-left';
		enterSplitOverview( manager, anchor, 'left' );
		return { first, second };
	}

	function press( key: string, init: KeyboardEventInit = {} ) {
		document.activeElement?.dispatchEvent(
			new KeyboardEvent( 'keydown', { key, bubbles: true, cancelable: true, ...init } ),
		);
	}

	test( 'snap assist thumbnails are one Tab stop that arrows move through in grid order, and Enter picks', async () => {
		const { first, second } = await openSplitWithPartners();
		// Grid order follows the stack: `second` first, then the raised `first`.
		const [ a, b ] = [ second.element, first.element ];

		expect( document.activeElement ).toBe( a );
		expect( a.getAttribute( 'tabindex' ) ).toBe( '0' );
		expect( b.getAttribute( 'tabindex' ) ).toBe( '-1' );
		for ( const el of [ a, b ] ) {
			expect( el.getAttribute( 'role' ) ).toBe( 'button' );
			expect( el.hasAttribute( 'aria-labelledby' ) ).toBe( false );
			expect( [ ...el.children ].every( ( c ) => ( c as HTMLElement ).inert ) ).toBe( true );
		}
		expect( b.getAttribute( 'aria-label' ) ).toBe( 'first' );

		press( 'ArrowRight' );
		expect( document.activeElement ).toBe( b );
		expect( a.getAttribute( 'tabindex' ) ).toBe( '-1' );
		expect( b.getAttribute( 'tabindex' ) ).toBe( '0' );
		press( 'ArrowRight' );
		expect( document.activeElement ).toBe( a );

		// Modified arrows and Enter belong to the browser, not the grid.
		const alt = new KeyboardEvent( 'keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true } );
		a.dispatchEvent( alt );
		expect( alt.defaultPrevented ).toBe( false );
		expect( document.activeElement ).toBe( a );
		press( 'Enter', { metaKey: true } );
		expect( manager._splitOverviewActive ).toBe( true );

		press( 'ArrowLeft' );
		press( 'Enter' );

		expect( first.state ).toBe( 'snapped-right' );
		expect( manager._splitOverviewActive ).toBe( false );
		for ( const el of [ a, b ] ) {
			expect( el.hasAttribute( 'tabindex' ) ).toBe( false );
			expect( el.getAttribute( 'role' ) ).toBe( 'dialog' );
			expect( el.hasAttribute( 'aria-label' ) ).toBe( false );
			expect( el.hasAttribute( 'aria-labelledby' ) ).toBe( true );
			expect( [ ...el.children ].some( ( c ) => ( c as HTMLElement ).inert ) ).toBe( false );
			expect( el.style.getPropertyValue( '--os-thumb-scale' ) ).toBe( '' );
		}
	} );

	test( 'Escape returns focus to where it was, unless focus already left the thumbnails', async () => {
		const before = document.createElement( 'button' );
		const elsewhere = document.createElement( 'button' );
		document.body.append( before, elsewhere );
		before.focus();
		await openSplitWithPartners();
		press( 'Escape' );
		expect( document.activeElement ).toBe( before );

		enterSplitOverview( manager, manager.getById( 'anchor' )!, 'left' );
		elsewhere.focus();
		press( 'Escape' );
		expect( document.activeElement ).toBe( elsewhere );
		before.remove();
		elsewhere.remove();
	} );

	test( 'opening Overview closes snap assist and keeps its own thumbnails', async () => {
		const { first, second } = await openSplitWithPartners();

		manager.enterOverview();

		expect( manager._splitOverviewActive ).toBe( false );
		expect( manager._splitOverviewThumbAttrs.size ).toBe( 0 );
		// Snap assist's delayed cleanup must not strip Overview's class.
		await new Promise( ( r ) => setTimeout( r, 300 ) );
		expect( first.element.classList.contains( 'os-window--overview' ) ).toBe( true );
		expect( second.element.classList.contains( 'os-window--overview' ) ).toBe( true );
		manager.exitOverview();
	} );

	test( 'session-restored snapped window gets the snap class from frame 1', async () => {
		// Regression: reloading the page with two partner-snapped
		// windows showed a visible gap at the inner join because
		// `--snapped-*` was never re-applied on restore. Border
		// radius stayed rounded on all 4 corners and the inner edge
		// read as a seam.
		const win = await manager.open( {
			id: 'a',
			url: 'http://example.test/wp-admin/edit.php',
			title: 'Editor',
			icon: 'dashicons-admin-post',
			// Session fields — simulates what desktop.ts passes when
			// rehydrating a saved snapshot with state='snapped-left'.
			initialState: 'snapped-left',
		} );

		// Class applied synchronously before the first paint — no
		// wait for the rAF to tick.
		expect(
			win.element.classList.contains( 'os-window--snapped-left' ),
		).toBe( true );

		// applyInitialState runs in the next rAF; wait for it.
		await new Promise( ( r ) => requestAnimationFrame( () => r( undefined ) ) );

		// Geometry re-snapped to the current viewport's halfW — the
		// window fills exactly the left half, flush with the area.
		expect( win.state ).toBe( 'snapped-left' );
		expect( win.element.style.left ).toBe( '0px' );
		expect( win.element.style.top ).toBe( '0px' );
		expect( win.element.style.width ).toBe( '800px' );
		expect( win.element.style.height ).toBe( '900px' );
	} );

	test( 'snapped-right restore lands on the right half with the right class', async () => {
		const win = await manager.open( {
			id: 'b',
			url: 'http://example.test/wp-admin/upload.php',
			title: 'Media',
			icon: 'dashicons-admin-media',
			initialState: 'snapped-right',
		} );
		expect(
			win.element.classList.contains( 'os-window--snapped-right' ),
		).toBe( true );
		await new Promise( ( r ) => requestAnimationFrame( () => r( undefined ) ) );
		expect( win.state ).toBe( 'snapped-right' );
		expect( win.element.style.left ).toBe( '800px' );
		expect( win.element.style.width ).toBe( '800px' );
	} );

	test( 'oppositeHalfRect returns area-relative coords so thumbnails land in the right half', async () => {
		// Regression: before, oppositeHalfRect returned viewport-relative
		// coords. computeOverviewLayout ignored rect.left, so thumbnails
		// landed at x≈40 (left half) no matter what zone was requested.
		// The rect and the layout now agree on area-relative space.
		const rightHalf = oppositeHalfRect( manager, 'left' );
		expect( rightHalf.left ).toBe( 800 );
		expect( rightHalf.width ).toBe( 800 );

		const leftHalf = oppositeHalfRect( manager, 'right' );
		expect( leftHalf.left ).toBe( 0 );
		expect( leftHalf.width ).toBe( 800 );

		// Feed the right-half rect through the layout — every
		// thumbnail's x must fall in [halfW, width]. jsdom doesn't
		// compute layout, so seed the windows with non-zero offsets
		// first (otherwise the scale divisions would yield NaN).
		const w1 = await manager.open( openConfig( 'a' ) );
		const w2 = await manager.open( openConfig( 'b' ) );
		for ( const w of [ w1, w2 ] ) {
			Object.defineProperty( w.element, 'offsetWidth', { value: 800, configurable: true } );
			Object.defineProperty( w.element, 'offsetHeight', { value: 600, configurable: true } );
		}
		const layout = computeOverviewLayout( [ w1, w2 ], rightHalf, 0 );
		for ( const item of layout ) {
			expect( item.x ).toBeGreaterThanOrEqual( 800 );
			expect( item.x ).toBeLessThanOrEqual( 1600 );
		}
	} );
} );
