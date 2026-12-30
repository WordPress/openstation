/**
 * Pinned-notes layer: owner vs read-only rendering, z-order,
 * heartbeat deltas, the wallpaper-menu create path, and the
 * trash/restore round trip.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DragManager } from '../../src/drag/manager';
import {
	NotesLayer,
	type NoteController,
	type NotesLayerOptions,
} from '../../src/notes/layer';
import { __resetNotesHeartbeatForTests } from '../../src/notes/heartbeat';
import { __resetNotesRestForTests, installNotesRestDeps } from '../../src/notes/rest';
import type { Note } from '../../src/notes/types';
import { clearHooksStub, installHooksStub } from './helpers/hooks-stub';
import { _resetWorkAreaForTests, installWorkArea, reserveWorkArea } from '../../src/work-area';

function makeNote( overrides: Partial< Note > = {} ): Note {
	return {
		id: 1,
		text: 'buy milk',
		color: 'butter',
		x: 0.1,
		y: 0.2,
		z: 3,
		public: false,
		seed: 123,
		ownerId: 5,
		ownerName: 'Me',
		ownerAvatar: '',
		canEdit: true,
		updatedAtMs: 1000,
		...overrides,
	};
}

/** The layers of the running test. */
const layers: NotesLayer[] = [];

function makeLayer(
	canCreatePosts = false,
	options: Partial< NotesLayerOptions > = {},
): NotesLayer {
	const host = document.createElement( 'div' );
	// jsdom has no layout — pin down the geometry the position math reads.
	Object.defineProperty( host, 'clientWidth', { value: 1000 } );
	Object.defineProperty( host, 'clientHeight', { value: 500 } );
	host.getBoundingClientRect = () =>
		( {
			left: 0,
			top: 0,
			width: 1000,
			height: 500,
			right: 1000,
			bottom: 500,
			x: 0,
			y: 0,
			toJSON: () => ( {} ),
		} ) as DOMRect;
	document.body.appendChild( host );
	const layer = new NotesLayer( {
		host,
		pluginUrl: 'https://example.test/plugin',
		canCreatePosts,
		...options,
	} );
	layers.push( layer );
	return layer;
}

/** A server that accepts every save. Returns what it was sent, in order. */
function recordSaves(): Array< Record< string, unknown > > {
	const saves: Array< Record< string, unknown > > = [];
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( _url: string, init?: RequestInit ) => {
			const { updatedAtMs, ...changes } = JSON.parse( String( init?.body ) );
			saves.push( changes );
			return new Response(
				JSON.stringify(
					makeNote( { ...changes, updatedAtMs: updatedAtMs + 1000 } ),
				),
			);
		} ),
	);
	return saves;
}

/** `vi.waitFor()` without its 50 ms between tries. */
const soon = ( check: () => void ) => vi.waitFor( check, { interval: 1 } );

function press( el: Element, key: string, init: KeyboardEventInit = {} ): void {
	el.dispatchEvent(
		new KeyboardEvent( 'keydown', { key, bubbles: true, cancelable: true, ...init } ),
	);
}

const pinOf = ( controller: NoteController ) =>
	controller.element.querySelector< HTMLElement >( '.os-pinned-note__pin' )!;
/** Where the note is painted, in percent of the desktop. */
const placeOf = ( controller: NoteController ) => [
	parseFloat( controller.element.style.left ),
	parseFloat( controller.element.style.top ),
];
const announced = () => document.querySelector( '.os-notes__live' )?.textContent;

describe( 'NotesLayer', () => {
	beforeEach( () => {
		installHooksStub();
		__resetNotesHeartbeatForTests();
		__resetNotesRestForTests();
		installNotesRestDeps( { baseUrl: 'https://example.test/notes', nonce: 'n' } );
		vi.stubGlobal(
			'fetch',
			vi.fn( async () =>
				new Response( JSON.stringify( { notes: [] } ), { status: 200 } ),
			),
		);
	} );

	afterEach( () => {
		// A note that came to the front saves that 800 ms later, which
		// is in the middle of another test.
		for ( const { dataset } of document.querySelectorAll< HTMLElement >( '[data-note-id]' ) ) {
			layers.forEach( ( layer ) => layer.removeNote( Number( dataset.noteId ) ) );
		}
		layers.length = 0;
		document.body.innerHTML = '';
		clearHooksStub();
		vi.unstubAllGlobals();
	} );

	test( 'owner note renders an editable paper with a pin button', () => {
		const layer = makeLayer();
		const controller = layer.upsertNote( makeNote() );
		const el = controller.element;
		expect( el.classList.contains( 'os-pinned-note' ) ).toBe( true );
		expect( el.dataset.owner ).toBe( 'me' );
		expect( el.dataset.noteColor ).toBe( 'butter' );
		// Pin is a real, focusable button.
		const pin = el.querySelector( 'button.os-pinned-note__pin' );
		expect( pin ).not.toBeNull();
		expect( pin?.getAttribute( 'aria-pressed' ) ).toBe( 'false' );
		// Owner paper carries the editor, color dot, visibility toggle.
		expect( el.querySelector( 'os-textarea' ) ).not.toBeNull();
		expect( el.querySelector( '.os-pinned-note__color-dot' ) ).not.toBeNull();
		expect( el.querySelector( '.os-pinned-note__visibility' ) ).not.toBeNull();
		// The pushpin image points at the plugin asset.
		const img = el.querySelector( 'img' );
		expect( img?.getAttribute( 'src' ) ).toBe(
			'https://example.test/plugin/assets/images/pushpin.svg',
		);
		expect( img?.draggable ).toBe( false );
	} );

	test( 'read-only public note renders inert pin + attribution chip', () => {
		const layer = makeLayer();
		const controller = layer.upsertNote(
			makeNote( { id: 2, canEdit: false, public: true, ownerName: 'Ana García' } ),
		);
		const el = controller.element;
		expect( el.dataset.owner ).toBe( 'other' );
		expect( el.getAttribute( 'role' ) ).toBe( 'note' );
		expect( el.getAttribute( 'aria-label' ) ).toContain( 'Ana García' );
		// The pin is scenery: a span, hidden from the a11y tree.
		expect( el.querySelector( 'button.os-pinned-note__pin' ) ).toBeNull();
		const pin = el.querySelector( 'span.os-pinned-note__pin' );
		expect( pin?.getAttribute( 'aria-hidden' ) ).toBe( 'true' );
		// No editor, no owner chrome; a body div + attribution instead.
		expect( el.querySelector( 'os-textarea' ) ).toBeNull();
		expect( el.querySelector( '.os-pinned-note__color-dot' ) ).toBeNull();
		expect(
			el.querySelector( '.os-pinned-note__body' )?.textContent,
		).toBe( 'buy milk' );
		const chip = el.querySelector( '.os-pinned-note__attribution' );
		expect( chip?.textContent ).toContain( 'Ana García' );
		expect( chip?.querySelector( 'os-avatar' ) ).not.toBeNull();
	} );

	test( 'filter-added color slugs survive to the DOM unclamped', () => {
		// A plugin can extend openstation_notes_colors server-side and
		// ship its own [data-note-color="seafoam"] CSS — the client
		// must not rewrite the slug to a built-in.
		const layer = makeLayer();
		const controller = layer.upsertNote( makeNote( { color: 'seafoam' } ) );
		expect( controller.element.dataset.noteColor ).toBe( 'seafoam' );
	} );

	test( 'a reserved band moves notes out of it, display only, and back', () => {
		_resetWorkAreaForTests();
		const layer = makeLayer();
		// The layer's host as the measured desktop area.
		const shell = document.createElement( 'div' );
		const body = document.createElement( 'div' );
		shell.append( body );
		body.append( layer.host );
		document.body.append( shell );
		const ctl = installWorkArea( { shell, shellBody: body, area: layer.host } );
		const controller = layer.upsertNote( makeNote( { id: 1, x: 0.1, y: 0.02 } ) );
		expect( parseFloat( controller.element.style.top ) ).toBe( 2 );

		const release = reserveWorkArea( 'test/band', { edge: 'top', size: 100 } );
		controller.applyPosition();
		// 100px of a 500px host: the note is drawn at 20 %, not 2 %.
		expect( parseFloat( controller.element.style.top ) ).toBe( 20 );
		expect( controller.note.y ).toBe( 0.02 );

		release();
		controller.applyPosition();
		expect( parseFloat( controller.element.style.top ) ).toBe( 2 );
		ctl.destroy();
		_resetWorkAreaForTests();
	} );

	test( 'remote z changes apply to the element on replace', () => {
		const layer = makeLayer();
		const controller = layer.upsertNote( makeNote( { id: 1, z: 3 } ) );
		controller.replace( makeNote( { id: 1, z: 9, updatedAtMs: 2000 } ) );
		expect( controller.element.style.zIndex ).toBe( '9' );
	} );

	test( 'a truncated heartbeat delta triggers a full re-hydration', async () => {
		const fetchSpy = vi.fn( async () =>
			new Response(
				JSON.stringify( { notes: [ makeNote( { id: 5, text: 'missed', updatedAtMs: 100 } ) ] } ),
				{ status: 200 },
			),
		);
		vi.stubGlobal( 'fetch', fetchSpy );
		const layer = makeLayer();
		layer.applyHeartbeatPayload( { notes: [], serverTimeMs: 9000, truncated: true } );
		await new Promise( ( r ) => setTimeout( r, 10 ) );
		// The capped-out note arrived via the list fallback.
		expect( layer.has( 5 ) ).toBe( true );
	} );

	test( 'a re-hydration updates what changed and drops what is gone', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn( async () =>
				new Response(
					JSON.stringify( {
						notes: [ makeNote( { id: 1, text: 'buy oat milk', updatedAtMs: 2000 } ) ],
					} ),
				),
			),
		);
		const layer = makeLayer();
		const kept = layer.upsertNote( makeNote( { id: 1 } ) );
		layer.upsertNote( makeNote( { id: 2 } ) );
		layer.applyHeartbeatPayload( { truncated: true } );

		await soon( () => expect( layer.has( 2 ) ).toBe( false ) );
		expect( layer.get( 1 ) ).toBe( kept );
		expect(
			kept.element.querySelector( '.os-pinned-note__body' )?.textContent,
		).toBe( 'buy oat milk' );
	} );

	test( 'jitter comes from the creation seed and survives text edits', () => {
		const layer = makeLayer();
		const a = layer.upsertNote( makeNote( { id: 1, seed: 42 } ) );
		const rotation = a.element.style.getPropertyValue( '--dm-note-rot' );
		expect( rotation ).not.toBe( '' );
		// A text update (same seed) must NOT re-tilt the paper.
		a.replace( makeNote( { id: 1, seed: 42, text: 'edited', updatedAtMs: 2000 } ) );
		expect( a.element.style.getPropertyValue( '--dm-note-rot' ) ).toBe( rotation );
		// Two notes with different seeds get different tilts.
		const b = layer.upsertNote( makeNote( { id: 2, seed: 43 } ) );
		expect( b.element.style.getPropertyValue( '--dm-note-rot' ) ).not.toBe( rotation );
	} );

	test( 'bringToFront raises z above every other note', () => {
		const layer = makeLayer();
		const a = layer.upsertNote( makeNote( { id: 1, z: 5 } ) );
		const b = layer.upsertNote( makeNote( { id: 2, z: 9 } ) );
		layer.bringToFront( a );
		expect( Number( a.element.style.zIndex ) ).toBeGreaterThan( 9 );
		expect( Number( a.element.style.zIndex ) ).toBeGreaterThan(
			Number( b.element.style.zIndex ),
		);
	} );

	test( 'heartbeat payload adds, updates, and removes notes', () => {
		const layer = makeLayer();
		layer.upsertNote( makeNote( { id: 1 } ) );
		layer.upsertNote( makeNote( { id: 2, canEdit: false, ownerName: 'Bob' } ) );

		layer.applyHeartbeatPayload( {
			notes: [
				makeNote( { id: 2, canEdit: false, text: 'updated text', updatedAtMs: 5000 } ),
				makeNote( { id: 3, canEdit: false, text: 'brand new', updatedAtMs: 5000 } ),
			],
			removed: [ 1 ],
			serverTimeMs: 6000,
		} );

		expect( layer.has( 1 ) ).toBe( false );
		expect( layer.has( 3 ) ).toBe( true );
		expect(
			layer
				.get( 2 )
				?.element.querySelector( '.os-pinned-note__body' )
				?.textContent,
		).toBe( 'updated text' );
		// High-water advanced → next subscription echoes it.
		expect( layer.getHeartbeatSubscription()?.sinceMs ).toBe( 6000 );
		expect( layer.getHeartbeatSubscription()?.knownIds.sort() ).toEqual( [ 2, 3 ] );
	} );

	test( 'stale heartbeat copies never clobber a newer local note', () => {
		const layer = makeLayer();
		layer.upsertNote( makeNote( { id: 2, canEdit: false, text: 'newer', updatedAtMs: 9000 } ) );
		layer.applyHeartbeatPayload( {
			notes: [ makeNote( { id: 2, canEdit: false, text: 'older', updatedAtMs: 100 } ) ],
		} );
		expect(
			layer
				.get( 2 )
				?.element.querySelector( '.os-pinned-note__body' )
				?.textContent,
		).toBe( 'newer' );
	} );









	test( 'without the right to share, the toggle only takes a public note down', () => {
		const layer = makeLayer();
		const toggle = ( note: Note ) =>
			layer.upsertNote( note ).element.querySelector< HTMLElement >( '.os-pinned-note__visibility' );
		expect( toggle( makeNote( { id: 1 } ) )?.hidden ).toBe( true );
		expect( toggle( makeNote( { id: 2, public: true } ) )?.hidden ).toBe( false );
	} );

	test( 'createNoteAt pins optimistically and POSTs', async () => {
		const fetchSpy = vi.fn< ( url: string, init?: RequestInit ) => Promise< Response > >( async () =>
			new Response(
				JSON.stringify(
					makeNote( { id: 77, text: '', updatedAtMs: 3000 } ),
				),
				{ status: 200 },
			),
		);
		vi.stubGlobal( 'fetch', fetchSpy );

		// A viewer who may not share asks for a public note and gets a
		// private one: the server would refuse the share.
		const layer = makeLayer();
		const controller = layer.createNoteAt( { x: 0.4, y: 0.6, focus: true, isPublic: true } );

		// Paper is on the wall before the network answers.
		expect( controller.element.isConnected ).toBe( true );
		expect( controller.note.id ).toBeLessThan( 0 );

		await new Promise( ( r ) => setTimeout( r, 10 ) );
		const post = fetchSpy.mock.calls.find(
			( call ) => ( call[ 1 ] as RequestInit | undefined )?.method === 'POST',
		);
		expect( post ).toBeDefined();
		const body = JSON.parse( String( ( post?.[ 1 ] as RequestInit ).body ) );
		expect( body.x ).toBeCloseTo( 0.4 );
		expect( body.public ).toBe( false );
		// The temp id gave way to the server's.
		expect( layer.has( 77 ) ).toBe( true );
	} );

	test( 'a copy listed before the create answers is not left on the wall', async () => {
		let answer: () => void = () => undefined;
		const answered = new Promise< void >( ( resolve ) => {
			answer = resolve;
		} );
		vi.stubGlobal(
			'fetch',
			vi.fn( async () => {
				await answered;
				return new Response( JSON.stringify( makeNote( { id: 77 } ) ), { status: 200 } );
			} ),
		);

		const layer = makeLayer();
		layer.createNoteAt( { x: 0.1, y: 0.2 } );
		// The boot list (or a Heartbeat delta) sees the note first.
		layer.upsertNote( makeNote( { id: 77 } ) );
		answer();
		await new Promise( ( r ) => setTimeout( r, 10 ) );

		expect( document.querySelectorAll( '.os-pinned-note' ) ).toHaveLength( 1 );
		// Convert and trash evict by id; nothing may stay behind.
		layer.removeNote( 77 );
		expect( document.querySelectorAll( '.os-pinned-note' ) ).toHaveLength( 0 );
	} );

	test( 'convert saves the last typed text before the server builds the draft', async () => {
		const calls: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn( async ( url: string, init?: RequestInit ) => {
				const method = new Headers( init?.headers ).get( 'X-HTTP-Method-Override' ) ?? init?.method ?? 'GET';
				calls.push( `${ method } ${ url }` );
				const body = url.endsWith( '/convert' )
					? { noteId: 5, postId: 9, editUrl: 'https://example.test/wp-admin/post.php?post=9&action=edit' }
					: makeNote( { id: 5, text: 'Cinco cafés', updatedAtMs: 2000 } );
				return new Response( JSON.stringify( body ), { status: 200 } );
			} ),
		);
		const w = window as unknown as { wp?: Record< string, unknown > };
		w.wp = {
			...( w.wp ?? {} ),
			os: { showToast: vi.fn(), deriveWindowId: ( url: string ) => url, windowManager: { open: vi.fn() } },
		};

		const layer = makeLayer( true );
		const controller = layer.upsertNote( makeNote( { id: 5, text: '' } ) );
		controller.element
			.querySelector( '.os-pinned-note__editor' )!
			.dispatchEvent( new CustomEvent( 'os-input-change', { detail: { value: 'Cinco cafés' } } ) );
		// Inside the save debounce, and twice, like a double click.
		layer.convertNote( controller.note );
		layer.convertNote( controller.note );
		await new Promise( ( r ) => setTimeout( r, 20 ) );
		delete ( w.wp as Record< string, unknown > ).os;

		const patch = calls.findIndex( ( call ) => call.startsWith( 'PATCH' ) );
		const converts = calls.filter( ( call ) => call.endsWith( '/convert' ) );
		expect( patch ).toBeGreaterThanOrEqual( 0 );
		expect( converts ).toHaveLength( 1 );
		expect( calls.indexOf( converts[ 0 ] ) ).toBeGreaterThan( patch );
	} );

	test( 'empty notes still get distinct tilts', () => {
		// `hashNoteSeed('')` is a constant and the wallpaper-menu path
		// always starts empty, so every note from it would be parallel.
		const layer = makeLayer();
		const a = layer.createNoteAt( { x: 0.2, y: 0.3 } );
		const b = layer.createNoteAt( { x: 0.6, y: 0.7 } );
		expect( a.note.seed ).not.toBe( b.note.seed );
		expect( a.element.style.getPropertyValue( '--dm-note-rot' ) ).not.toBe(
			b.element.style.getPropertyValue( '--dm-note-rot' ),
		);
		// Notes with text still hash from the text; the drop path relies on it.
		const c = layer.createNoteAt( { x: 0.2, y: 0.3, text: 'buy milk' } );
		expect( c.note.seed ).not.toBe( a.note.seed );
	} );


	test( 'an owner note shows its Markdown rendered and edits the source on click', () => {
		const layer = makeLayer();
		const controller = layer.upsertNote( makeNote( { text: '# Shop\n**milk**' } ) );
		const el = controller.element;
		const body = el.querySelector( '.os-pinned-note__body' ) as HTMLElement;
		const editor = el.querySelector( 'os-textarea' ) as HTMLElement;
		expect( body.innerHTML ).toBe( '<h3>Shop</h3><p><strong>milk</strong></p>' );
		expect( editor.hidden ).toBe( true );

		body.click();
		expect( el.classList.contains( 'is-editing' ) ).toBe( true );
		expect( body.hidden ).toBe( true );
		expect( editor.hidden ).toBe( false );

		// Typing, then focus leaving the editor, shows the new text rendered.
		editor.dispatchEvent( new CustomEvent( 'os-input-change', { detail: { value: '*oat* milk' } } ) );
		editor.dispatchEvent( new FocusEvent( 'focusout', { relatedTarget: null } ) );
		expect( el.classList.contains( 'is-editing' ) ).toBe( false );
		expect( body.hidden ).toBe( false );
		expect( body.innerHTML ).toBe( '<p><em>oat</em> milk</p>' );
	} );

	test( 'ticking a box on your own note saves [x] into its text; theirs are inert and escaped', async () => {
		const patches: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn( async ( _url: string, init?: RequestInit ) => {
				if ( typeof init?.body === 'string' ) {
					patches.push( JSON.parse( init.body ).text );
				}
				return new Response(
					JSON.stringify( makeNote( { text: '- [x] milk\n- [ ] eggs', updatedAtMs: 2000 } ) ),
					{ status: 200 },
				);
			} ),
		);
		const layer = makeLayer();
		const mine = layer.upsertNote( makeNote( { text: '- [ ] milk\n- [ ] eggs' } ) );
		const box = mine.element.querySelector( 'os-checkbox[value="0"]' ) as HTMLElement;
		expect( box.hasAttribute( 'disabled' ) ).toBe( false );
		box.dispatchEvent(
			new CustomEvent( 'os-checkbox-change', {
				detail: { checked: true, value: '0' },
				bubbles: true,
				composed: true,
			} ),
		);
		await new Promise( ( r ) => setTimeout( r, 10 ) );
		expect( patches ).toEqual( [ '- [x] milk\n- [ ] eggs' ] );
		// A tick is not a request to edit, and the box it came from stays.
		expect( mine.element.classList.contains( 'is-editing' ) ).toBe( false );
		expect( mine.element.querySelector( 'os-checkbox[value="0"]' ) ).toBe( box );

		const theirs = layer.upsertNote(
			makeNote( { id: 2, canEdit: false, public: true, text: '- [ ] <img src=x onerror=alert(1)>' } ),
		);
		const theirBody = theirs.element.querySelector( '.os-pinned-note__body' )!;
		expect( theirBody.querySelector( 'img' ) ).toBeNull();
		expect( theirBody.querySelector( 'os-checkbox' )?.hasAttribute( 'disabled' ) ).toBe( true );
	} );

	test( 'every action sits together in the footer, clear of the pushpin', () => {
		// The pin is painted over the meta row and covers its middle,
		// so that row holds the colour dot and nothing else.
		const layer = makeLayer( true );
		const el = layer.upsertNote( makeNote() ).element;

		const actions = el.querySelector( '.os-pinned-note__actions' );
		expect( actions ).not.toBeNull();
		expect( actions?.parentElement?.className ).toBe( 'os-pinned-note__footer' );
		expect(
			[ ...( actions?.children ?? [] ) ].map( ( c ) => c.className ),
		).toEqual( [
			'os-pinned-note__edit',
			'os-pinned-note__visibility',
			'os-pinned-note__convert',
			'os-pinned-note__trash',
		] );
		expect(
			el.querySelector( '.os-pinned-note__trash' )?.getAttribute( 'aria-label' ),
		).toBe( 'Move to Trash' );

		// The meta row carries the save chip left, colour dot right —
		// the two positions the pin doesn't cover.
		expect(
			[ ...( el.querySelector( '.os-pinned-note__meta' )?.children ?? [] ) ].map(
				( c ) => c.className,
			),
		).toEqual( [
			'os-pinned-note__status',
			'os-pinned-note__color-dot',
		] );

		// Viewers get no actions at all; they can't mutate the note.
		const theirs = layer.upsertNote(
			makeNote( { id: 2, canEdit: false, public: true } ),
		);
		expect(
			theirs.element.querySelector( '.os-pinned-note__actions' ),
		).toBeNull();
	} );

	test( 'a refused save says why once, then stays quiet until a save lands', async () => {
		let status = 403;
		const fetchSpy = vi.fn( async ( _url: string, init?: RequestInit ) => {
			if ( init?.method === 'PATCH' ) {
				return status === 403
					? new Response(
						JSON.stringify( {
							code: 'openstation_notes_forbidden',
							message: 'Only the note owner can change it.',
						} ),
						{ status: 403 },
					)
					: new Response(
						JSON.stringify( makeNote( { id: 1, updatedAtMs: 9000 } ) ),
						{ status: 200 },
					);
			}
			return new Response( JSON.stringify( { notes: [] } ), { status: 200 } );
		} );
		vi.stubGlobal( 'fetch', fetchSpy );
		const errorSpy = vi.spyOn( console, 'error' ).mockImplementation( () => {} );

		const onError = vi.fn();
		const host = document.createElement( 'div' );
		document.body.appendChild( host );
		const layer = new NotesLayer( {
			host,
			pluginUrl: 'https://example.test/plugin',
			canCreatePosts: false,
			onError,
		} );
		layer.upsertNote( makeNote( { id: 1 } ) );
		const controller = layer.get( 1 )!;
		const editor = controller.element.querySelector( 'os-textarea' )!;
		const type = ( value: string ) => {
			editor.dispatchEvent(
				new CustomEvent( 'os-input-change', { detail: { value } } ),
			);
			controller.flushPendingEdits();
		};

		type( 'one' );
		await new Promise( ( r ) => setTimeout( r, 10 ) );
		type( 'two' );
		await new Promise( ( r ) => setTimeout( r, 10 ) );

		// Two refused saves, one toast: the server's words, coloured as a failure.
		expect( onError ).toHaveBeenCalledTimes( 1 );
		expect( onError ).toHaveBeenCalledWith(
			expect.objectContaining( {
				message: 'Only the note owner can change it.',
				type: 'error',
			} ),
		);

		// A save that lands re-arms the toast for the next failure.
		status = 200;
		type( 'three' );
		await new Promise( ( r ) => setTimeout( r, 10 ) );
		status = 403;
		type( 'four' );
		await new Promise( ( r ) => setTimeout( r, 10 ) );
		expect( onError ).toHaveBeenCalledTimes( 2 );
		errorSpy.mockRestore();
	} );

	test( 'trashNote evicts optimistically, DELETEs, and Undo restores', async () => {
		const restored = makeNote( { id: 1, updatedAtMs: 7000 } );
		const fetchSpy = vi.fn( async ( _url: string, init?: RequestInit ) => {
			if ( init?.method === 'DELETE' ) {
				return new Response( JSON.stringify( { trashed: true, id: 1 } ), { status: 200 } );
			}
			return new Response( JSON.stringify( restored ), { status: 200 } );
		} );
		vi.stubGlobal( 'fetch', fetchSpy );

		let undoAction = null as ( () => void ) | null;
		const showToast = vi.fn( ( opts: { action?: { onClick: () => void } } ) => {
			undoAction = opts.action?.onClick ?? null;
		} );
		// Merge, don't replace — the hooks stub lives on `window.wp` too.
		( window as unknown as { wp: { os: { showToast: unknown } } } ).wp.os = {
			showToast,
		};

		const layer = makeLayer();
		const note = makeNote( { id: 1 } );
		layer.upsertNote( note );
		layer.trashNote( note );

		// Optimistic eviction is synchronous.
		expect( layer.has( 1 ) ).toBe( false );

		await new Promise( ( r ) => setTimeout( r, 10 ) );
		expect(
			fetchSpy.mock.calls.some(
				( call ) =>
					( call[ 1 ] as RequestInit | undefined )?.method === 'DELETE' &&
					String( call[ 0 ] ).endsWith( '/notes/1' ),
			),
		).toBe( true );
		expect( showToast ).toHaveBeenCalledTimes( 1 );

		// Undo → POST /restore → the note returns to the wall.
		undoAction?.();
		await new Promise( ( r ) => setTimeout( r, 10 ) );
		expect(
			fetchSpy.mock.calls.some( ( call ) =>
				String( call[ 0 ] ).endsWith( '/notes/1/restore' ),
			),
		).toBe( true );
		expect( layer.has( 1 ) ).toBe( true );
	} );

	test( 'boot hangs the saved notes and joins the live updates', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn( async () =>
				new Response(
					JSON.stringify( {
						notes: [ makeNote( { id: 4 } ), makeNote( { id: 8, updatedAtMs: 5000 } ) ],
					} ),
				),
			),
		);
		const layer = makeLayer();
		await layer.boot();
		expect( document.querySelectorAll( '.os-pinned-note' ) ).toHaveLength( 2 );
		// The next Heartbeat asks only for what is newer than this.
		expect( layer.getHeartbeatSubscription() ).toEqual( {
			knownIds: [ 4, 8 ],
			sinceMs: 5000,
		} );
	} );

	test( 'the colour dot paints the next colour and saves it', async () => {
		const saves = recordSaves();
		const note = makeLayer().upsertNote( makeNote( { color: 'butter' } ) );
		const dot = note.element.querySelector< HTMLElement >(
			'.os-pinned-note__color-dot',
		)!;
		dot.click();
		expect( note.element.dataset.noteColor ).toBe( 'blush' );
		// The dot always offers the colour after the current one.
		expect( dot.getAttribute( 'aria-label' ) ).toContain( 'sky' );
		await note.settleEdits();
		expect( saves ).toEqual( [ { color: 'blush' } ] );
	} );

	test( 'the share toggle publishes a note and takes it down again', async () => {
		const saves = recordSaves();
		const note = makeLayer( false, { canShare: true } ).upsertNote( makeNote() );
		const toggle = note.element.querySelector( '.os-pinned-note__visibility' )!;

		toggle.dispatchEvent( new CustomEvent( 'os-button-activate' ) );
		expect( announced() ).toBe( 'Note is now public.' );
		await note.settleEdits();

		toggle.dispatchEvent( new CustomEvent( 'os-button-activate' ) );
		expect( announced() ).toBe( 'Note is now private.' );
		await note.settleEdits();

		expect( saves ).toEqual( [ { public: true }, { public: false } ] );
	} );

	test( 'a note changed in another session shows that version and says so', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn( async () =>
				new Response(
					JSON.stringify( {
						code: 'openstation_notes_conflict',
						message: 'Stale.',
						data: {
							status: 409,
							current: makeNote( { text: 'buy oat milk', updatedAtMs: 5000 } ),
						},
					} ),
					{ status: 409 },
				),
			),
		);
		const onError = vi.fn();
		const note = makeLayer( false, { onError } ).upsertNote( makeNote() );
		note.element
			.querySelector( 'os-textarea' )!
			.dispatchEvent(
				new CustomEvent( 'os-input-change', { detail: { value: 'buy bread' } } ),
			);
		await note.settleEdits();

		expect(
			note.element.querySelector( '.os-pinned-note__body' )?.textContent,
		).toBe( 'buy oat milk' );
		expect( onError ).toHaveBeenCalledTimes( 1 );
		expect( onError.mock.calls[ 0 ][ 0 ].message ).toContain( 'changed in another session' );
	} );

	test( 'typing saves once, a second after the last key', async () => {
		vi.useFakeTimers();
		try {
			const saves = recordSaves();
			const note = makeLayer().upsertNote( makeNote() );
			const editor = note.element.querySelector( 'os-textarea' )!;
			const type = ( value: string ) =>
				editor.dispatchEvent(
					new CustomEvent( 'os-input-change', { detail: { value } } ),
				);
			type( 'buy' );
			await vi.advanceTimersByTimeAsync( 900 );
			type( 'buy bread' );
			await vi.advanceTimersByTimeAsync( 900 );
			expect( saves ).toEqual( [] );
			await vi.advanceTimersByTimeAsync( 100 );
			expect( saves ).toEqual( [ { text: 'buy bread' } ] );
		} finally {
			vi.useRealTimers();
		}
	} );

	test( 'raising a note over and over saves its place in the pile once', async () => {
		vi.useFakeTimers();
		try {
			const saves = recordSaves();
			const note = makeLayer().upsertNote( makeNote( { z: 3 } ) );
			for ( let i = 0; i < 3; i++ ) {
				note.element.dispatchEvent( new Event( 'pointerdown' ) );
			}
			await vi.advanceTimersByTimeAsync( 800 );
			expect( saves ).toEqual( [ { z: 6 } ] );
		} finally {
			vi.useRealTimers();
		}
	} );

	test( 'Escape leaves the editor with the text kept, and the shell never sees it', () => {
		recordSaves();
		const note = makeLayer().upsertNote( makeNote() );
		const body = note.element.querySelector< HTMLElement >( '.os-pinned-note__body' )!;
		const editor = note.element.querySelector( 'os-textarea' )!;
		const shellKeys = vi.fn();
		document.addEventListener( 'keydown', shellKeys );
		body.click();
		editor.dispatchEvent(
			new CustomEvent( 'os-input-change', { detail: { value: 'buy bread' } } ),
		);

		press( editor, 'Escape' );

		document.removeEventListener( 'keydown', shellKeys );
		expect( note.element.classList.contains( 'is-editing' ) ).toBe( false );
		expect( body.textContent ).toBe( 'buy bread' );
		expect( document.activeElement ).toBe( body );
		expect( shellKeys ).not.toHaveBeenCalled();
	} );

	test( 'switching to another tab keeps the editor open', () => {
		const note = makeLayer().upsertNote( makeNote() );
		note.element.querySelector< HTMLElement >( '.os-pinned-note__body' )!.click();
		const hasFocus = vi.spyOn( document, 'hasFocus' ).mockReturnValue( false );
		note.element
			.querySelector( 'os-textarea' )!
			.dispatchEvent( new FocusEvent( 'focusout', { relatedTarget: null } ) );
		hasFocus.mockRestore();
		expect( note.element.classList.contains( 'is-editing' ) ).toBe( true );
	} );

	test( 'a copy that arrives while the owner types does not hide the conflict', async () => {
		// The save has to name the version the owner was editing. Naming
		// the new one would make the server drop the other session's
		// text without a word.
		const save = vi.fn< ( url: string, init: RequestInit ) => Promise< Response > >(
			async () => new Response( JSON.stringify( makeNote() ) ),
		);
		vi.stubGlobal( 'fetch', save );
		const layer = makeLayer();
		const note = layer.upsertNote( makeNote( { updatedAtMs: 1000 } ) );
		note.element
			.querySelector( 'os-textarea' )!
			.dispatchEvent(
				new CustomEvent( 'os-input-change', { detail: { value: 'buy bread' } } ),
			);
		layer.applyHeartbeatPayload( {
			notes: [ makeNote( { text: 'buy oat milk', updatedAtMs: 5000 } ) ],
		} );
		await note.settleEdits();
		expect( JSON.parse( String( save.mock.calls[ 0 ][ 1 ].body ) ) ).toEqual( {
			text: 'buy bread',
			updatedAtMs: 1000,
		} );
	} );

	describe( 'moving a note with the keyboard', () => {
		test( 'the pin picks it up, the arrows move it, and Enter saves the place', async () => {
			const saves = recordSaves();
			const note = makeLayer().upsertNote( makeNote( { x: 0.1, y: 0.2 } ) );
			const pin = pinOf( note );
			press( pin, 'ArrowRight' );
			expect( placeOf( note ) ).toEqual( [ 10, 20 ] );

			pin.click();
			expect( pin.getAttribute( 'aria-pressed' ) ).toBe( 'true' );
			expect( announced() ).toContain( 'Arrow keys to move' );

			// The desktop is 1000 x 500: 10px a step, 1px with Shift.
			press( pin, 'ArrowRight' );
			press( pin, 'ArrowLeft', { shiftKey: true } );
			press( pin, 'ArrowDown' );
			press( pin, 'ArrowUp', { shiftKey: true } );
			expect( placeOf( note ) ).toEqual( [ 10.9, 21.8 ] );
			expect( saves ).toEqual( [] );

			press( pin, 'Enter' );
			expect( pin.getAttribute( 'aria-pressed' ) ).toBe( 'false' );
			expect( announced() ).toBe( 'Note placed.' );
			await note.settleEdits();
			expect( saves ).toHaveLength( 1 );
			expect( saves[ 0 ].x ).toBeCloseTo( 0.109 );
			expect( saves[ 0 ].y ).toBeCloseTo( 0.218 );
		} );

		test.each( [
			[ 'Escape', ( pin: HTMLElement ) => press( pin, 'Escape' ) ],
			[ 'focus leaving the pin', ( pin: HTMLElement ) => pin.dispatchEvent( new FocusEvent( 'blur' ) ) ],
		] )( '%s puts it back and saves nothing', async ( _name, leave ) => {
			const saves = recordSaves();
			const note = makeLayer().upsertNote( makeNote( { x: 0.1, y: 0.2 } ) );
			const pin = pinOf( note );
			pin.click();
			press( pin, 'ArrowRight' );
			leave( pin );
			expect( placeOf( note ) ).toEqual( [ 10, 20 ] );
			expect( pin.getAttribute( 'aria-pressed' ) ).toBe( 'false' );
			await note.settleEdits();
			expect( saves ).toEqual( [] );
		} );

		test( 'Delete asks before it moves the note to the Trash', async () => {
			const layer = makeLayer();
			const pin = pinOf( layer.upsertNote( makeNote( { id: 1 } ) ) );
			const answer = async ( event: string ) => {
				await soon( () =>
					expect( document.querySelector( 'os-confirm-dialog' ) ).not.toBeNull(),
				);
				document
					.querySelector( 'os-confirm-dialog' )!
					.dispatchEvent( new CustomEvent( event ) );
				// The answer travels through a promise.
				await Promise.resolve();
				await Promise.resolve();
			};

			pin.click();
			press( pin, 'Delete' );
			await answer( 'os-cancel' );
			expect( layer.has( 1 ) ).toBe( true );

			pin.click();
			press( pin, 'Delete' );
			await answer( 'os-confirm' );
			expect( layer.has( 1 ) ).toBe( false );
		} );
	} );

	describe( 'dragging a note by its pin', () => {
		let manager: DragManager;

		beforeEach( () => {
			manager = new DragManager();
			Object.assign( window.wp as object, { os: { dragManager: manager } } );
			document.elementFromPoint = () => null;
		} );

		// The manager listens on the document: a drag left open would
		// answer the next test's pointer.
		afterEach( () => manager.getActive()?.cancel() );

		/** jsdom has no `PointerEvent`; the manager reads only these fields. */
		function pointer( type: string, on: EventTarget, clientX: number, clientY: number ): void {
			on.dispatchEvent(
				Object.assign( new Event( type, { bubbles: true, cancelable: true } ), {
					pointerId: 1,
					button: 0,
					clientX,
					clientY,
				} ),
			);
		}

		test( 'a press that does not travel picks the note up for the keyboard', () => {
			const note = makeLayer().upsertNote( makeNote() );
			pointer( 'pointerdown', pinOf( note ), 100, 100 );
			pointer( 'pointerup', document, 101, 100 );
			expect( note.element.classList.contains( 'os-pinned-note--move-mode' ) ).toBe( true );
			expect( manager.getActive() ).toBeNull();
		} );

		test( 'the paper in hand shows when the bin would take it', () => {
			const bin = document.createElement( 'div' );
			document.body.appendChild( bin );
			const release = manager.registerDropTarget( {
				id: 'recycle-bin-icon',
				element: bin,
				accept: () => true,
				onDrop: () => undefined,
			} );
			const note = makeLayer().upsertNote( makeNote() );
			pointer( 'pointerdown', pinOf( note ), 100, 100 );
			pointer( 'pointermove', document, 140, 100 );
			const inHand = document.querySelector( '.os-pinned-note-ghost' )!;
			const doomed = () => inHand.classList.contains( 'os-pinned-note-ghost--doom' );
			expect( doomed() ).toBe( false );

			document.elementFromPoint = () => bin;
			pointer( 'pointermove', document, 200, 100 );
			expect( doomed() ).toBe( true );

			document.elementFromPoint = () => null;
			pointer( 'pointermove', document, 300, 100 );
			expect( doomed() ).toBe( false );
			release();
		} );

		test( 'dropped where nothing takes it, the note stays put and no paper is left over', async () => {
			const saves = recordSaves();
			const note = makeLayer().upsertNote( makeNote( { x: 0.1, y: 0.2 } ) );
			pointer( 'pointerdown', pinOf( note ), 100, 100 );
			pointer( 'pointermove', document, 300, 100 );
			pointer( 'pointerup', document, 300, 100 );

			// A copy flies home from where it was let go.
			expect( document.querySelectorAll( '.os-pinned-note-ghost--flyback' ) ).toHaveLength( 1 );
			await soon( () =>
				expect( document.querySelector( '.os-pinned-note-ghost' ) ).toBeNull(),
			);
			expect( note.element.isConnected ).toBe( true );
			expect( placeOf( note ) ).toEqual( [ 10, 20 ] );
			await note.settleEdits();
			expect( saves ).toEqual( [] );
		} );
	} );
} );
