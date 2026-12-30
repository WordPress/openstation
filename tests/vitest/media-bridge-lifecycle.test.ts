/**
 * The scripts of a page inside a window, each test in a page of its own.
 *
 * Repeated requests and media DOM updates must not multiply bridge callbacks.
 * The rest is what the shell learns from a page besides its links (which are
 * in `chromeless-bridge-links.test.ts`), and what a page does when the shell
 * speaks to it.
 */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve( __dirname, '../..' );
const documents: JSDOM[] = [];

function frame( markup = '', page = 'upload.php?openstation_chromeless=1' ) {
	const dom = new JSDOM( `<body>${ markup }</body>`, {
		url: `http://localhost/wp-admin/${ page }`,
		runScripts: 'outside-only',
	} );
	documents.push( dom );
	const w = dom.window;
	const messages: Array< Record< string, unknown > > = [];
	Object.defineProperty( w, 'parent', {
		value: { postMessage: ( message: Record< string, unknown > ) => messages.push( message ) },
	} );
	const load = ( path: string ) => w.eval( readFileSync( resolve( ROOT, path ), 'utf8' ) );
	return { w, messages, load };
}

afterEach( () => {
	for ( const dom of documents.splice( 0 ) ) {
		dom.window.close();
	}
} );

const REPLY_HEADERS = { 'x-reply': 'yes', 'x-time': '10:30' };

function networkFrame( fetchStatus?: number ) {
	const f = frame();
	/** The headers of each request that `fetch` sent. */
	const fetched: Array< Record< string, string > > = [];
	if ( fetchStatus !== undefined ) {
		f.w.fetch = async ( _input, init ) => {
			fetched.push( { ...init?.headers as Record< string, string > } );
			return new Response( '', { status: fetchStatus, headers: REPLY_HEADERS } );
		};
	}
	class XHR extends f.w.EventTarget {
		status = 200;
		failSend = false;
		headers: Record< string, string > = {};
		open() {}
		setRequestHeader( name: string, value: string ) {
			this.headers[ name ] = value;
		}
		getAllResponseHeaders() {
			return Object.entries( REPLY_HEADERS ).map( ( pair ) => `${ pair.join( ': ' ) }\r\n` ).join( '' );
		}
		send() {
			if ( this.failSend ) {
				throw new Error( 'send failed' );
			}
		}
	}
	f.w.XMLHttpRequest = XHR as unknown as typeof f.w.XMLHttpRequest;
	f.load( 'src/chromeless-bridge.js' );
	f.messages.length = 0;
	return { ...f, fetched, xhr: new f.w.XMLHttpRequest() as unknown as XHR };
}

describe( 'media bridge lifecycle', () => {
	test.each( [ 'xhr', 'fetch' ] )( '%s Heartbeat failures do not accelerate Heartbeat, while other auth failures still do', async ( transport ) => {
		const { w, messages, xhr } = networkFrame( 403 );
		let authChecks = 0;
		( w as { wp?: unknown } ).wp = { heartbeat: { connectNow: () => { authChecks++; } } };
		xhr.status = 403;
		const form = new w.FormData();
		form.set( 'action', 'heartbeat' );
		const send = async ( url: string, body: string | URLSearchParams | FormData ) => {
			if ( transport === 'fetch' ) {
				await w.fetch( url, { method: 'POST', body } );
			} else {
				const request = xhr as unknown as XMLHttpRequest;
				request.open( 'POST', url );
				request.send( body );
				xhr.dispatchEvent( new w.Event( 'loadend' ) );
			}
		};
		// Core's jQuery transport sends the action in this serialized POST body.
		await send( '/wp-admin/admin-ajax.php', '_nonce=test&action=heartbeat&screen_id=post' );
		await send( '/wp-admin/admin-ajax.php', new w.URLSearchParams( { action: 'heartbeat' } ) );
		await send( '/wp-admin/admin-ajax.php', form );
		await send( '/wp-admin/admin-ajax.php?action=heartbeat', '' );
		expect( authChecks ).toBe( 0 );
		expect( messages.filter( ( m ) => m.type === 'os-iframe-activity' ) ).toHaveLength( 0 );
		// A similar action name must not be mistaken for Heartbeat. Nor may a
		// skipped Heartbeat consume the cooldown for a real auth failure.
		await send( '/wp-admin/admin-ajax.php', 'action=heartbeat-settings' );
		expect( authChecks ).toBe( 1 );
		expect( messages.filter( ( m ) => m.type === 'os-iframe-activity' ) ).toHaveLength( 2 );
	} );

	test( 'a refused request asks WordPress to check the login, once for several, and only on this site', async () => {
		const { w } = networkFrame( 403 );
		const connectNow = vi.fn();
		Object.assign( w, { wp: { heartbeat: { connectNow } } } );
		await w.fetch( 'https://api.example.com/v1' );
		// The form that the check opens is refused too, until it is filled in.
		await w.fetch( '/wp-login.php' );
		expect( connectNow ).not.toHaveBeenCalled();
		await w.fetch( '/wp-json/wp/v2/posts' );
		await w.fetch( '/wp-json/wp/v2/pages' );
		expect( connectNow ).toHaveBeenCalledTimes( 1 );
	} );

	test.each( [ 'xhr', 'fetch' ] )( '%s keeps reads quiet and balances failed writes', async ( transport ) => {
		const { w, messages, xhr } = networkFrame( 500 );
		xhr.status = 500;
		const send = async ( method: string ) => {
			if ( transport === 'fetch' ) {
				await w.fetch( '/wp-admin/admin-ajax.php', { method, body: 'action=query-attachments' } );
			} else {
				const request = xhr as unknown as XMLHttpRequest;
				request.open( method, '/wp-admin/admin-ajax.php' );
				request.send( 'action=query-attachments' );
				xhr.dispatchEvent( new w.Event( 'loadend' ) );
			}
		};
		// QUERY carries a body but is still a read. Classification must use
		// the method, and a refused start must not emit an unmatched end.
		for ( const method of [ 'GET', 'HEAD', 'OPTIONS', 'QUERY' ] ) {
			await send( method );
		}
		expect( messages.filter( ( m ) => m.type === 'os-iframe-activity' ) ).toEqual( [] );
		await send( 'POST' );
		expect( messages.filter( ( m ) => m.type === 'os-iframe-activity' ) ).toEqual( [
			expect.objectContaining( { phase: 'start' } ),
			expect.objectContaining( { phase: 'end', failed: true, status: 500 } ),
		] );
	} );

	test( 'reusing an XHR reports each completion once, with balanced activity', () => {
		const { w, xhr, messages } = networkFrame();
		for ( let i = 0; i < 100; i++ ) {
			( xhr as unknown as XMLHttpRequest ).open( 'POST', `/wp-admin/async-upload.php?chunk=${ i }` );
			xhr.send();
			xhr.dispatchEvent( new w.Event( 'loadend' ) );
		}
		const network = messages.filter( ( m ) => m.type === 'os-iframe-network' );
		expect( network ).toHaveLength( 100 );
		expect( new Set( network.map( ( m ) => m.url ) ).size ).toBe( 100 );
		expect( messages.filter( ( m ) => m.type === 'os-iframe-activity' && m.phase === 'start' ) ).toHaveLength( 100 );
		expect( messages.filter( ( m ) => m.type === 'os-iframe-activity' && m.phase === 'end' ) ).toHaveLength( 100 );
	} );

	test( 'a synchronous send failure settles activity and leaves no callback on retry', () => {
		const { w, xhr, messages } = networkFrame();
		( xhr as unknown as XMLHttpRequest ).open( 'POST', '/wp-admin/async-upload.php' );
		xhr.failSend = true;
		expect( () => xhr.send() ).toThrow( 'send failed' );
		expect( messages.filter( ( m ) => m.type === 'os-iframe-activity' && m.phase === 'end' ) ).toEqual( [
			expect.objectContaining( { failed: true, status: 0 } ),
		] );
		xhr.failSend = false;
		( xhr as unknown as XMLHttpRequest ).open( 'POST', '/wp-admin/async-upload.php' );
		xhr.send();
		xhr.dispatchEvent( new w.Event( 'loadend' ) );
		expect( messages.filter( ( m ) => m.type === 'os-iframe-network' ) ).toHaveLength( 2 );
		expect( messages.filter( ( m ) => m.type === 'os-iframe-activity' && m.phase === 'end' ) ).toHaveLength( 2 );
	} );

	test( 'enhances grid and detail elements already present when the script loads', () => {
		const { w, load } = frame( '<li class="attachment" data-id="1"></li><div class="attachment-details" data-id="1"></div>' );
		load( 'assets/js/media-library-enhanced.js' );
		for ( const el of w.document.querySelectorAll( '.attachment, .attachment-details' ) ) {
			expect( el.getAttribute( 'draggable' ) ).toBe( 'true' );
		}
	} );

	test( 'repeated list refreshes still send one start and end per drag', async () => {
		const { w, messages, load } = frame( '<table class="media"><tbody></tbody></table>' );
		load( 'assets/js/media-library-enhanced.js' );
		const tbody = w.document.querySelector( 'tbody' )!;
		for ( let i = 0; i < 100; i++ ) {
			tbody.innerHTML = `<tr id="post-${ i + 1 }"><td><a class="row-title" href="/photo.jpg"><img src="/photo.jpg"></a></td></tr>`;
			await Promise.resolve();
			const img = tbody.querySelector( 'img' )!;
			const event = new w.Event( 'dragstart', { bubbles: true, cancelable: true } );
			Object.defineProperty( event, 'dataTransfer', { value: { setData() {} } } );
			img.dispatchEvent( event );
			img.dispatchEvent( new w.Event( 'dragend', { bubbles: true } ) );
		}
		expect( messages.filter( ( m ) => m.type === 'os-drag-start' ) ).toHaveLength( 100 );
		expect( messages.filter( ( m ) => m.type === 'os-drag-end' ) ).toHaveLength( 100 );
	} );
} );

type Page = JSDOM[ 'window' ];
type Message = Record< string, unknown >;

/** A page with the chromeless bridge running. */
function bridged( { markup = '', page, data = {}, before }: {
	markup?: string;
	/** The admin screen, with its query. */
	page?: string;
	/** What PHP prints for this one page. */
	data?: Message;
	/** What the page has before the bridge runs. */
	before?: ( w: Page ) => void;
} = {} ) {
	const f = frame( markup, page );
	const { w } = f;
	// The bridge fetches lists and writes to a top window that is not its parent.
	const request = vi.fn( async ( ..._args: unknown[] ): Promise< Response > => new Response( '' ) );
	const top: Message[] = [];
	Object.assign( w, {
		fetch: request,
		postMessage: ( message: Message ) => top.push( message ),
		__osChromelessData: data,
	} );
	before?.( w );
	f.load( 'src/chromeless-bridge.js' );
	return {
		...f,
		request,
		top,
		/** The messages of one kind that the page sent to the shell. */
		told: ( type: string ) => f.messages.filter( ( message ) => message.type === type ),
		/** The shell, or somebody else, posts a message to the page. */
		say: ( message: Message, from: unknown = w.parent ) =>
			w.dispatchEvent( new w.MessageEvent( 'message', {
				origin: 'http://localhost',
				source: from as Page,
				data: message,
			} ) ),
	};
}

const tick = () => new Promise( ( resolve ) => setTimeout( resolve ) );

describe( 'what a page says as it loads', () => {
	test( 'who it is and which menu it belongs to, before anything can fail', () => {
		const identity = { type: 'post', id: 7 };
		const named = bridged( { data: { _identity: identity, _menuOwner: 'menu-posts' } } );
		expect( named.messages.slice( 0, 2 ) ).toEqual( [
			{ type: 'os-content-identity', identity },
			{ type: 'os-menu-owner', menu: 'menu-posts' },
		] );
		// Empty ones are sent too: they clear what the last page said.
		expect( bridged().messages.slice( 0, 2 ) ).toEqual( [
			{ type: 'os-content-identity', identity: null },
			{ type: 'os-menu-owner', menu: '' },
		] );
	} );

	test( 'the menu goes to the shell from any depth, or its signature when there is no menu', () => {
		const payload = { dockItems: [] };
		const both = bridged( { data: { _menuPayload: payload, _menuSig: 'abc' } } );
		expect( both.top ).toEqual( [ { type: 'os-plugins-changed', payload } ] );
		expect( bridged( { data: { _menuSig: 'abc' } } ).top ).toEqual( [
			{ type: 'os-menu-signature', sig: 'abc' },
		] );
		expect( bridged().top ).toEqual( [] );
	} );

	const LOGO = 'data:image/svg+xml;base64,PHN2Zy8+';
	test.each( [
		[ 'an image', `<img src="${ LOGO }">`, {}, LOGO ],
		[ 'a picture in its CSS', '', { '::before': { backgroundImage: `url("${ LOGO }")` } }, `url("${ LOGO }")` ],
		[ 'a mask in its CSS', '', { '::before': { maskImage: `url("${ LOGO }")` } }, `url("${ LOGO }")` ],
		[ 'a picture on its box', '', { '': { backgroundImage: `url("${ LOGO }")` } }, `url("${ LOGO }")` ],
		[ 'none, so the default stays', '', { '::before': { backgroundImage: 'none' } }, 'dashicons-admin-generic' ],
	] )( 'the icon a plugin draws in the menu goes to the dock: %s', ( _what, image, css, icon ) => {
		const item = ( url: string, own = 'dashicons-admin-generic' ) => ( { url, icon: own } );
		const { top } = bridged( {
			markup: `<ul id="adminmenu">
				<li class="menu-top"><a href="admin.php?page=acme"><div class="wp-menu-image dashicons-before">${ image }</div></a></li>
			</ul>`,
			data: { _menuPayload: { dockItems: [
				item( 'http://localhost/wp-admin/admin.php?page=acme' ),
				item( 'http://localhost/wp-admin/admin.php?page=acme', 'dashicons-star-filled' ),
				item( 'http://localhost/wp-admin/admin.php?page=other' ),
			] } },
			before: ( w ) => {
				w.getComputedStyle = ( ( _el, pseudo ) =>
					( css as Record< string, object > )[ pseudo ?? '' ] ?? {} ) as typeof w.getComputedStyle;
			},
		} );
		const { dockItems } = top[ 0 ].payload as { dockItems: Array< { icon: string } > };
		expect( dockItems.map( ( entry ) => entry.icon ) ).toEqual( [
			icon,
			'dashicons-star-filled',
			'dashicons-admin-generic',
		] );
	} );

	test( 'opened outside the shell, it goes back to the classic screen, unless a host shows it', () => {
		const real = Object.getOwnPropertyDescriptor( window, 'location' )!;
		const replace = vi.fn();
		const load = () => ( 0, eval )( readFileSync( resolve( ROOT, 'src/chromeless-bridge.js' ), 'utf8' ) );
		Object.defineProperty( window, 'location', { configurable: true, value: {
			href: 'http://localhost/wp-admin/edit.php?post_type=page&openstation_chromeless=1&desktop_mode_portal=1',
			replace,
		} } );
		try {
			Object.assign( window, { openStationChromelessHost: true } );
			load();
			expect( replace ).not.toHaveBeenCalled();
			Reflect.deleteProperty( window, 'openStationChromelessHost' );
			load();
			expect( replace.mock.calls ).toEqual( [ [ 'http://localhost/wp-admin/edit.php?post_type=page' ] ] );
		} finally {
			Object.defineProperty( window, 'location', real );
		}
	} );
} );

describe( 'what goes wrong in a page', () => {
	test( 'a script error reaches the shell with its place', () => {
		const { w, told } = bridged();
		const error = new Error( 'x is not defined' );
		w.dispatchEvent( new w.ErrorEvent( 'error', {
			message: 'Uncaught ReferenceError: x is not defined',
			filename: 'http://localhost/acme.js',
			lineno: 3,
			colno: 7,
			error,
		} ) );
		expect( told( 'os-iframe-error' ) ).toEqual( [ {
			type: 'os-iframe-error',
			kind: 'error',
			message: 'Uncaught ReferenceError: x is not defined',
			filename: 'http://localhost/acme.js',
			lineno: 3,
			colno: 7,
			stack: error.stack,
		} ] );
	} );

	const failure = new Error( 'No route' );
	test.each( [
		[ 'an error', ( w: Page ) => Object.assign( new w.Error( 'No route' ), { stack: failure.stack } ), 'No route', failure.stack ],
		[ 'a text', () => 'No route', 'No route', null ],
		[ 'nothing', () => undefined, '', null ],
		[ 'something with no text', () => Object.create( null ), '[unstringifiable]', null ],
	] )( 'a promise nobody caught, rejected with %s, does too', ( _what, reason, message, stack ) => {
		const { w, told } = bridged();
		w.dispatchEvent( Object.assign( new w.Event( 'unhandledrejection' ), { reason: reason( w ) } ) );
		expect( told( 'os-iframe-error' ) ).toEqual( [
			expect.objectContaining( { kind: 'unhandledrejection', message, stack } ),
		] );
	} );

	test( 'leaving the page is told, so that a prompt the person accepted is not waited for', () => {
		const { w, told } = bridged();
		expect( told( 'os-iframe-unloading' ) ).toHaveLength( 0 );
		w.dispatchEvent( new w.Event( 'pagehide' ) );
		expect( told( 'os-iframe-unloading' ) ).toHaveLength( 1 );
	} );
} );

describe( 'what the devtools see of the requests of a page', () => {
	/** The devtools ask for headers on every request, and to read them. */
	const instrument = ( w: Page, headers: object, observe: boolean, source: unknown = w.parent ) =>
		w.dispatchEvent( new w.MessageEvent( 'message', {
			origin: 'http://localhost',
			source: source as Page,
			data: { type: 'os-instrument-set', headers, observe },
		} ) );

	test.each( [ 'xhr', 'fetch' ] )( '%s: their headers ride along, and are read only on request', async ( transport ) => {
		const { w, messages, xhr, fetched } = networkFrame( 200 );
		/** Send a request with a header of its own: what went out, and what the shell was told. */
		const send = async () => {
			messages.length = 0;
			if ( transport === 'fetch' ) {
				await w.fetch( '/wp-json/', { method: 'POST', headers: { 'X-Own': '1' } } );
			} else {
				const request = xhr as unknown as XMLHttpRequest;
				xhr.headers = {};
				request.open( 'POST', '/wp-json/' );
				request.setRequestHeader( 'X-Own', '1' );
				request.send();
				xhr.dispatchEvent( new w.Event( 'loadend' ) );
			}
			return {
				sent: transport === 'fetch' ? fetched.at( -1 ) : xhr.headers,
				report: messages.find( ( m ) => m.type === 'os-iframe-network' ),
			};
		};
		const plain = {
			sent: { 'X-Own': '1' },
			report: {
				type: 'os-iframe-network',
				method: 'POST',
				url: '/wp-json/',
				status: 200,
				duration: expect.any( Number ),
				failed: false,
			},
		};
		const traced = { 'X-Own': '1', 'X-Trace': 'abc' };

		// Only the shell may ask.
		instrument( w, { 'X-Trace': 'evil' }, true, w );
		expect( await send() ).toEqual( plain );
		instrument( w, { 'X-Trace': 'abc' }, true );
		expect( await send() ).toEqual( {
			sent: traced,
			report: {
				...plain.report,
				requestHeaders: traced,
				responseHeaders: expect.objectContaining( REPLY_HEADERS ),
			},
		} );
		// Without `observe` no header leaves the page, theirs included.
		instrument( w, { 'X-Trace': 'abc' }, false );
		expect( await send() ).toEqual( { sent: traced, report: plain.report } );
		instrument( w, {}, false );
		expect( await send() ).toEqual( plain );
	} );

	test.each( [
		[ 'a Headers object', ( w: Page ) => [ '/wp-json/', { headers: new w.Headers( { 'x-own': '1' } ) } ] ],
		[ 'a list of pairs', () => [ '/wp-json/', { headers: [ [ 'x-own', '1' ] ] } ] ],
		[ 'part of a Request', ( w: Page ) =>
			[ { url: '/wp-json/', method: 'GET', headers: new w.Headers( { 'x-own': '1' } ) }, {} ] ],
	] )( 'the page’s own headers are kept when they come as %s', async ( _what, own ) => {
		const { w, request, told } = bridged();
		instrument( w, { 'x-trace': 'abc' }, false );
		const args = own( w ) as Parameters< typeof fetch >;
		await w.fetch( ...args );
		expect( request ).toHaveBeenCalledWith( args[ 0 ], { headers: { 'x-own': '1', 'x-trace': 'abc' } } );
		expect( told( 'os-iframe-network' ) ).toEqual( [ expect.objectContaining( { method: 'GET', url: '/wp-json/' } ) ] );
	} );

	test( 'a request that never got an answer failed, unless the page called it off', async () => {
		const { w, request, told } = bridged();
		const last = () => told( 'os-iframe-network' ).at( -1 );
		const lost = new TypeError( 'Failed to fetch' );
		request.mockRejectedValueOnce( lost );
		await expect( w.fetch( '/a' ) ).rejects.toBe( lost );
		expect( last() ).toMatchObject( { url: '/a', status: 0, failed: true } );
		expect( last() ).not.toHaveProperty( 'aborted' );
		request.mockRejectedValueOnce( Object.assign( new Error(), { name: 'AbortError' } ) );
		await expect( w.fetch( '/b' ) ).rejects.toThrow();
		expect( last() ).toMatchObject( { url: '/b', status: 0, failed: true, aborted: true } );

		const { w: page, xhr, messages } = networkFrame();
		xhr.status = 0;
		( xhr as unknown as XMLHttpRequest ).open( 'GET', '/c' );
		xhr.send();
		xhr.dispatchEvent( new page.Event( 'abort' ) );
		xhr.dispatchEvent( new page.Event( 'loadend' ) );
		expect( messages ).toEqual( [ expect.objectContaining( { url: '/c', failed: true, aborted: true } ) ] );
	} );

	test( 'a beacon is sent as it was, or as a request when it has to carry their headers', async () => {
		const beacon = vi.fn( () => true );
		const { w, request, told } = bridged( {
			before: ( page ) => Object.assign( page.navigator, { sendBeacon: beacon } ),
		} );
		expect( w.navigator.sendBeacon( '/collect', 'bye' ) ).toBe( true );
		expect( beacon ).toHaveBeenCalledWith( '/collect', 'bye' );
		beacon.mockReturnValueOnce( false );
		expect( w.navigator.sendBeacon( '/collect', 'too long' ) ).toBe( false );
		expect( told( 'os-iframe-network' ).map( ( m ) => m.failed ) ).toEqual( [ false, true ] );

		instrument( w, { 'x-trace': 'abc' }, false );
		expect( w.navigator.sendBeacon( '/collect', 'bye' ) ).toBe( true );
		expect( beacon ).toHaveBeenCalledTimes( 2 );
		expect( request ).toHaveBeenCalledWith( '/collect', expect.objectContaining( {
			method: 'POST',
			body: 'bye',
			keepalive: true,
			headers: { 'x-trace': 'abc' },
		} ) );
	} );
} );

describe( 'a window that is not in front', () => {
	/** WordPress's Heartbeat: asked without a number, it tells its pace. */
	function heartbeat( seconds: number ) {
		const state = { seconds };
		return { state, interval: ( next = state.seconds ) => ( state.seconds = next ) };
	}
	function paced( seconds: number ) {
		const f = bridged();
		const beat = heartbeat( seconds );
		Object.assign( f.w, { wp: { heartbeat: beat } } );
		return {
			...f,
			beat: beat.state,
			front: ( active: boolean, from?: unknown ) => f.say( { type: 'os-window-active', active }, from ),
		};
	}

	test( 'asks the server less often, and goes back to its pace in front', () => {
		const { w, beat, front } = paced( 15 );
		front( false, w );
		expect( beat.seconds ).toBe( 15 );
		front( false );
		front( false );
		expect( beat.seconds ).toBe( 120 );
		front( true );
		expect( beat.seconds ).toBe( 15 );
	} );

	test( 'keeps a pace that something else needs', () => {
		// Five seconds is Core asking for a login that has just ended.
		const urgent = paced( 5 );
		urgent.front( false );
		expect( urgent.beat.seconds ).toBe( 5 );
		const retuned = paced( 60 );
		retuned.front( false );
		retuned.beat.seconds = 30;
		retuned.front( true );
		expect( retuned.beat.seconds ).toBe( 30 );
	} );

	test( 'comes to the front when it is pressed, also inside a frame of the page', async () => {
		const { w, told } = bridged( { markup: '<p>Text</p><iframe></iframe>' } );
		const press = ( doc: Document ) =>
			doc.body.dispatchEvent( new w.PointerEvent( 'pointerdown', { bubbles: true } ) );
		const { document } = w;
		press( document );
		expect( told( 'os-focus-request' ) ).toHaveLength( 1 );
		press( document.querySelector( 'iframe' )!.contentDocument! );
		expect( told( 'os-focus-request' ) ).toHaveLength( 2 );

		// The block editor adds its canvas when it is ready.
		const later = document.createElement( 'div' );
		later.innerHTML = '<iframe name="editor-canvas"></iframe>';
		document.body.append( later );
		await tick();
		const canvas = later.querySelector( 'iframe' )!;
		press( canvas.contentDocument! );
		expect( told( 'os-focus-request' ) ).toHaveLength( 3 );
		// And the canvas then loads the document that people press.
		const loaded = document.implementation.createHTMLDocument();
		Object.defineProperty( canvas, 'contentDocument', { value: loaded } );
		canvas.dispatchEvent( new w.Event( 'load' ) );
		press( loaded );
		expect( told( 'os-focus-request' ) ).toHaveLength( 4 );
	} );

	test( 'tells where the pointer is only while the shell follows it', () => {
		const { w, say, told } = bridged();
		const now = vi.spyOn( w.Date, 'now' ).mockReturnValue( 1000 );
		const move = ( clientX: number ) => w.document.body.dispatchEvent(
			new w.PointerEvent( 'pointermove', { bubbles: true, clientX, clientY: 5 } ),
		);
		move( 1 );
		say( { type: 'os-pointer-track', enabled: true } );
		move( 2 );
		now.mockReturnValue( 1010 );
		move( 3 );
		now.mockReturnValue( 1060 );
		move( 4 );
		say( { type: 'os-pointer-track', enabled: false } );
		now.mockReturnValue( 2000 );
		move( 5 );
		expect( told( 'os-pointer-move' ) ).toEqual( [
			{ type: 'os-pointer-move', x: 2, y: 5 },
			{ type: 'os-pointer-move', x: 4, y: 5 },
		] );
	} );
} );

describe( 'a list whose content changed in another window', () => {
	/** The rule that PHP prints for the order list of WooCommerce. */
	const _softReload = [ {
		topic: 'os.shop_order.changed',
		path: 'admin.php',
		query: { page: 'wc-orders' },
		queryAbsent: [ 'action' ],
	} ];
	const list = ( rows: string ) => `<div id="wpbody-content">${ rows }</div>`;
	const answer = ( rows: string, status = 200 ) => new Response( `<body>${ list( rows ) }</body>`, { status } );

	function screen( page: string, rows = 'Old' ) {
		const f = bridged( { markup: list( rows ), page, data: { _softReload } } );
		f.w.console.warn = vi.fn();
		return {
			...f,
			changed: ( topic: string ) => f.say( { type: 'os-broadcast', topic, payload: {} } ),
			body: () => f.w.document.getElementById( 'wpbody-content' )!,
		};
	}

	test.each( [
		[ 'edit.php', 'os.post.changed', 1 ],
		[ 'edit.php?post_type=page', 'os.page.changed', 1 ],
		[ 'edit.php?post_type=page', 'os.post.changed', 0 ],
		[ 'edit-comments.php', 'os.comment.changed', 1 ],
		[ 'plugins.php', 'os.plugin.changed', 1 ],
		[ 'admin.php?page=wc-orders', 'os.shop_order.changed', 1 ],
		[ 'admin.php?page=wc-orders', 'os.post.changed', 0 ],
		[ 'admin.php?page=wc-settings', 'os.shop_order.changed', 0 ],
		// A refresh here would throw away what the person is doing.
		[ 'admin.php?page=wc-orders&action=edit&id=3', 'os.shop_order.changed', 0 ],
		[ 'post.php?post=7&action=edit', 'os.post.changed', 0 ],
		[ 'plugin-install.php?s=forms', 'os.plugin.changed', 0 ],
	] )( '%s, told %s, fetches itself %i times', ( page, topic, times ) => {
		const { request, changed } = screen( page );
		changed( topic );
		expect( request ).toHaveBeenCalledTimes( times );
	} );

	test( 'is fetched once more for all the changes that came meanwhile', async () => {
		const { request, changed, body } = screen( 'edit.php' );
		let reply: ( response: Response ) => void = () => {};
		request.mockImplementationOnce( () => new Promise( ( resolve ) => ( reply = resolve ) ) );
		request.mockResolvedValueOnce( answer( 'Newest' ) );
		changed( 'os.post.changed' );
		changed( 'os.post.changed' );
		changed( 'os.post.changed' );
		expect( request ).toHaveBeenCalledTimes( 1 );
		reply( answer( 'Newer' ) );
		await vi.waitFor( () => expect( body().textContent ).toBe( 'Newest' ), { interval: 1 } );
		expect( request ).toHaveBeenCalledTimes( 2 );
	} );

	test.each( [
		[ 'an error', () => Promise.resolve( answer( 'Critical error', 500 ) ) ],
		[ 'no network', () => Promise.reject( new TypeError( 'Failed to fetch' ) ) ],
		[ 'a page of another shape', () => Promise.resolve( new Response( '<body>Log in</body>' ) ) ],
	] )( 'stays as it is after %s, and the next change tries again', async ( _what, reply ) => {
		const { request, changed, body } = screen( 'edit.php' );
		request.mockImplementationOnce( reply );
		changed( 'os.post.changed' );
		await tick();
		expect( body().textContent ).toBe( 'Old' );
		request.mockResolvedValueOnce( answer( 'New' ) );
		changed( 'os.post.changed' );
		await vi.waitFor( () => expect( body().textContent ).toBe( 'New' ), { interval: 1 } );
	} );

	/** As much of jQuery as the list screens of WordPress need here. */
	function jQueryFor( document: Document ) {
		const $ = ( target: string | Element ) => {
			const all = typeof target === 'string' ? [ ...document.querySelectorAll( target ) ] : [ target ];
			return {
				on: ( type: string, inner: string, run: ( this: Element ) => void ) =>
					all.forEach( ( el ) => el.addEventListener( type, ( e ) => {
						const hit = ( e.target as Element ).closest( inner );
						if ( hit ) {
							run.call( hit );
						}
					} ) ),
				closest: ( selector: string ) => $( all[ 0 ].closest( selector )! ),
				toggleClass: ( name: string ) => all.forEach( ( el ) => el.classList.toggle( name ) ),
				attr: ( name: string, value: string ) => all.forEach( ( el ) => el.setAttribute( name, value ) ),
				data: ( key: string ) => ( all[ 0 ] as HTMLElement ).dataset[ key ],
			};
		};
		return $;
	}

	test( 'still opens its rows and Quick Edit afterwards, even when one of the editors fails', async () => {
		const { w, request, changed } = screen( 'edit.php' );
		const post = vi.fn( () => {
			throw new Error( 'not here' );
		} );
		const tax = vi.fn();
		Object.assign( w, {
			jQuery: jQueryFor( w.document ),
			inlineEditPost: { init: post },
			inlineEditTax: { init: tax },
		} );
		const refreshed = new Promise( ( resolve ) => w.document.addEventListener( 'os-soft-reloaded', resolve ) );
		request.mockResolvedValueOnce( answer(
			'<table><tbody id="the-list"><tr><td><button class="toggle-row">More</button></td></tr></tbody></table>',
		) );
		changed( 'os.post.changed' );
		await refreshed;
		expect( post ).toHaveBeenCalledTimes( 1 );
		expect( tax ).toHaveBeenCalledTimes( 1 );
		expect( w.console.warn ).toHaveBeenCalledTimes( 1 );
		w.document.querySelector< HTMLElement >( '.toggle-row' )!.click();
		expect( w.document.querySelector( 'tr' )!.className ).toBe( 'is-expanded' );
	} );

	test( 'still answers and edits a comment in place, and moderates it once', async () => {
		const { w, request, changed } = screen( 'edit-comments.php' );
		const commentReply = { init: vi.fn(), open: vi.fn() };
		// Core binds these on the document, which the refresh keeps.
		const setCommentsList = vi.fn();
		Object.assign( w, { jQuery: jQueryFor( w.document ), commentReply, setCommentsList } );
		const refreshed = new Promise( ( resolve ) => w.document.addEventListener( 'os-soft-reloaded', resolve ) );
		request.mockResolvedValueOnce( answer( `<table><tbody id="the-comment-list"><tr><td>
			<button class="comment-inline" data-comment-id="3" data-post-id="7" data-action="edit">Edit</button>
			<button class="comment-inline" data-comment-id="3" data-post-id="7">Reply</button>
		</td></tr></tbody></table>` ) );
		changed( 'os.comment.changed' );
		await refreshed;
		expect( commentReply.init ).toHaveBeenCalledTimes( 1 );
		expect( setCommentsList ).not.toHaveBeenCalled();
		const buttons = w.document.querySelectorAll< HTMLElement >( '.comment-inline' );
		buttons.forEach( ( button ) => button.click() );
		expect( commentReply.open.mock.calls ).toEqual( [ [ '3', '7', 'edit' ], [ '3', '7', 'replyto' ] ] );
		expect( buttons[ 0 ].getAttribute( 'aria-expanded' ) ).toBe( 'true' );
	} );

	test( 'a script of the page hears every broadcast of the shell, and only of the shell', () => {
		const { w, say } = screen( 'admin.php?page=acme' );
		const heard = vi.fn();
		w.document.addEventListener( 'os-broadcast', ( e ) => heard( ( e as CustomEvent ).detail ) );
		say( { type: 'os-broadcast', topic: 'acme/saved', payload: { id: 7 } } );
		w.dispatchEvent( new w.MessageEvent( 'message', {
			origin: 'https://elsewhere.example',
			data: { type: 'os-broadcast', topic: 'acme/saved', payload: { id: 8 } },
		} ) );
		expect( heard.mock.calls ).toEqual( [ [ { topic: 'acme/saved', payload: { id: 7 } } ] ] );
	} );
} );
