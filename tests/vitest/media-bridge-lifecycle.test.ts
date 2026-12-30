/**
 * Repeated requests and media DOM updates must not multiply bridge callbacks,
 * and the two copies of the iframe bridge must do the same.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

const ROOT = resolve( __dirname, '../..' );
const documents: JSDOM[] = [];

function frame( markup = '' ) {
	const dom = new JSDOM( `<body>${ markup }</body>`, {
		url: 'http://localhost/wp-admin/upload.php?openstation_chromeless=1',
		runScripts: 'outside-only',
	} );
	documents.push( dom );
	const w = dom.window;
	const messages: Array< Record< string, unknown > > = [];
	Object.defineProperty( w, 'parent', {
		value: { postMessage: ( message: Record< string, unknown > ) => messages.push( message ) },
	} );
	const load = ( path: string ) => {
		const source = readFileSync( resolve( ROOT, path ), 'utf8' );
		if ( ! path.endsWith( '.ts' ) ) {
			return w.eval( source );
		}
		const compilerOptions = { module: ModuleKind.CommonJS, target: ScriptTarget.ESNext };
		return w.eval( `( ( exports ) => { ${ transpileModule( source, { compilerOptions } ).outputText } } )( {} )` );
	};
	return { w, messages, load };
}

afterEach( () => {
	for ( const dom of documents.splice( 0 ) ) {
		dom.window.close();
	}
} );

function networkFrame( fetchStatus?: number ) {
	const f = frame();
	if ( fetchStatus !== undefined ) {
		f.w.fetch = async () => new Response( '', { status: fetchStatus } );
	}
	class XHR extends f.w.EventTarget {
		status = 200;
		failSend = false;
		open() {}
		setRequestHeader() {}
		send() {
			if ( this.failSend ) {
				throw new Error( 'send failed' );
			}
		}
	}
	f.w.XMLHttpRequest = XHR as unknown as typeof f.w.XMLHttpRequest;
	f.load( 'src/chromeless-bridge.js' );
	f.messages.length = 0;
	return { ...f, xhr: new f.w.XMLHttpRequest() as unknown as XHR };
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

describe( 'the two copies of the iframe bridge', () => {
	const COPIES = [ 'src/chromeless-bridge.js', 'src/iframe-bridge-standalone.ts' ];
	const STRANGER = 'https://example.org';
	const SCREEN_META = `
		<div id="screen-meta">
			<div id="screen-options-wrap" class="hidden"><input type="checkbox"></div>
			<div id="contextual-help-wrap" class="hidden"><div class="help-tab-content">Help</div></div>
		</div>
		<div id="screen-meta-links">
			<div class="screen-meta-toggle"><button id="show-settings-link" aria-controls="screen-options-wrap" aria-expanded="false"></button></div>
			<div class="screen-meta-toggle"><button id="contextual-help-link" aria-controls="contextual-help-wrap" aria-expanded="false"></button></div>
		</div>`;

	async function bridge( path: string, markup = SCREEN_META ) {
		const { w, messages, load } = frame( markup );
		await new Promise( ( loaded ) => w.addEventListener( 'load', loaded ) );
		const hear = ( name: string ) => ( ...args: unknown[] ) => {
			messages.push( { name, args } );
		};
		const shell = ( data: object, origin = w.location.origin ) =>
			w.dispatchEvent( new w.MessageEvent( 'message', { data, origin } ) );
		Object.assign( w.parent, { location: w.location } );
		w.console.warn = hear( 'warn' );
		( w as any ).Math.random = () => 0.5;
		load( path );
		return { w, messages, hear, shell, os: ( w as any ).wp?.os };
	}

	/** Takes the same steps with each copy. What the shell gets and the page hears must be equal. */
	async function compare( steps: ( on: Awaited< ReturnType< typeof bridge > > ) => void | Promise< void > ) {
		const [ chromeless, standalone ] = await Promise.all( COPIES.map( async ( path ) => {
			const on = await bridge( path );
			// The chromeless copy also tells the shell about its page.
			const shared = on.messages.filter( ( { type } ) => /^os-(ready|screen-meta)/.test( String( type ) ) );
			on.messages.length = 0;
			await steps( on );
			return [ ...shared, ...on.messages ];
		} ) );
		expect( standalone ).toEqual( chromeless );
	}

	test( 'offer the same API over the same messages', () => compare( async ( { w, messages, hear, shell, os } ) => {
		const { iframe } = os;
		const broken = () => {
			throw new Error( 'a listener that throws must not silence the next one' );
		};
		hear( 'api' )( Object.keys( iframe ).sort(), Object.keys( iframe.chrome ).sort(), iframe.isParentReachable() );

		iframe.publish( 'early', 1 );
		iframe.whenWindowId().then( hear( 'window id' ) );
		iframe.onConnection( broken );
		iframe.onConnection( hear( 'connection' ) );
		shell( { type: 'os-bridge-handshake', connectionId: 'x' }, STRANGER );
		shell( { type: 'os-bridge-handshake', connectionId: 'a', topics: [ 'topic' ], targetWindowId: 'w' } );
		shell( { type: 'os-bridge-handshake', connectionId: 'a' } );
		shell( { type: 'os-bridge-handshake', connectionId: 'b' } );
		iframe.onConnection( hear( 'connection, asked late' ) );
		await iframe.whenWindowId().then( hear( 'window id, asked late' ) );
		hear( 'windowId' )( iframe.windowId );

		iframe.subscribe( 'topic', broken );
		const unsubscribe = iframe.subscribe( 'topic', hear( 'topic' ) );
		iframe.subscribe( '*', broken );
		iframe.subscribe( '*', hear( 'any topic' ) );
		shell( { type: 'os-bridge-publish', connectionId: 'a', topic: 'topic', payload: 1 } );
		unsubscribe();
		shell( { type: 'os-bridge-publish', connectionId: 'a', topic: 'topic', payload: 2 } );
		iframe.publish( 'topic', 3 );
		iframe.publish( '', 4 );
		shell( { type: 'os-bridge-disconnect', connectionId: 'a' } );
		iframe.publish( 'topic', 5 );

		os.on( 'channel', broken );
		const off = os.on( 'channel', hear( 'channel' ) );
		os.on( '*', broken );
		os.on( '*', hear( 'any channel' ) );
		for ( const channel of [ 'channel', 'another', '', undefined ] ) {
			shell( { type: 'os-window-send', channel, payload: 6 } );
			os.send( channel, 7 );
		}
		off();
		shell( { type: 'os-window-send', channel: 'channel', payload: 8 } );

		for ( const value of [ { '--os-token': 'red' }, null, undefined ] ) {
			iframe.chrome.setTheme( value );
			iframe.chrome.setControls( value );
		}
		iframe.chrome.setSlot( 'title', '<b>Title</b>' );
		iframe.chrome.setSlot( 'title' );
		iframe.chrome.setSlot( '', 'nowhere' );

		for ( const reply of [ { accepted: true, connectionId: 'c' }, { accepted: true }, { reason: 'busy' }, {}, null ] ) {
			const request = iframe.requestConnection( { topics: [ 'topic' ], timeoutMs: 1, onOpen: hear( 'open' ) } );
			const answer = { type: 'os-bridge-connection-ack', requestId: messages.at( -1 )!.requestId, ...reply };
			shell( { ...answer, accepted: true }, STRANGER );
			shell( { ...answer, accepted: true, requestId: 'another' } );
			if ( reply ) {
				shell( answer );
			}
			await request.then( hear( 'accepted' ), ( error: Error ) => hear( 'refused' )( error.message ) );
		}
		( w as any ).setTimeout = ( _: unknown, wait: number ) => hear( 'timer' )( wait );
		iframe.requestConnection();
	} ) );

	test( 'ask the page the same way whether it may close', () => compare( ( { w, hear, shell } ) => {
		const query = { type: 'os-bridge-beforeunload-query' };
		shell( query );
		for ( const listener of [
			( event: Event ) => event.preventDefault(),
			( event: Event ) => Object.assign( event, { returnValue: 'Unsaved' } ),
		] ) {
			w.addEventListener( 'beforeunload', listener, { once: true } );
			shell( { ...query, requestId: 'tab' } );
		}
		w.addEventListener( 'beforeunload', hear( 'asked twice' ) );
		w.onbeforeunload = () => 'Unsaved changes';
		shell( query );
		w.dispatchEvent( new w.Event( 'pagehide' ) );
	} ) );

	test( 'open and close the same Screen Options and Help panels', () => compare( async ( { w, hear, shell } ) => {
		// Core's own toggle, without the animation.
		for ( const button of w.document.querySelectorAll( 'button' ) ) {
			button.addEventListener( 'click', () => {
				const open = button.getAttribute( 'aria-expanded' ) !== 'true';
				const panel = w.document.getElementById( button.getAttribute( 'aria-controls' )! )!;
				button.setAttribute( 'aria-expanded', String( open ) );
				button.classList.toggle( 'screen-meta-active', open );
				panel.classList.toggle( 'hidden', ! open );
				for ( const toggle of w.document.querySelectorAll< HTMLElement >( '.screen-meta-toggle' ) ) {
					toggle.style.visibility = open && toggle !== button.parentElement ? 'hidden' : '';
				}
			} );
		}
		( w as any ).jQuery = ( panel: Element ) => ( { stop: hear( `stop ${ panel.id }` ) } );
		shell( { type: 'os-toggle-panel', panel: 'help' }, STRANGER );
		for ( const panel of [ 'help', 'screen-options', 'help', 'help', 'another' ] ) {
			shell( { type: 'os-toggle-panel', panel } );
			await new Promise( ( observed ) => setTimeout( observed ) );
			hear( panel )( w.document.body.innerHTML );
		}
	} ) );

	test.each( [
		[ 'nothing', '' ],
		[ 'only what core always prints', SCREEN_META.replace( '"checkbox"', '"submit"' ).replace( '>Help<', '> <' ) ],
		[ 'one real option', SCREEN_META.replace( '<input type="checkbox">', '<select></select>' ).replace( '>Help<', '><' ) ],
		[ 'a help sidebar', SCREEN_META.replace( '"checkbox"', '"hidden"' ).replace( 'help-tab-content', 'contextual-help-sidebar' ) ],
	] )( 'announce the same panels for a page with %s', async ( _, markup ) => {
		const [ chromeless, standalone ] = await Promise.all( COPIES.map( async ( path ) =>
			( await bridge( path, markup ) ).messages.filter( ( m ) => String( m.type ).startsWith( 'os-screen-meta' ) ) ) );
		expect( chromeless ).not.toEqual( [] );
		expect( standalone ).toEqual( chromeless );
	} );

	test( 'forward drags, drops and the pointer the same way', () => compare( ( { w, hear, shell } ) => {
		const { body } = w.document;
		let now = 1000;
		( w as any ).Date.now = () => now;
		( w as any ).setTimeout = ( _: unknown, wait: number ) => hear( 'timer' )( wait );
		// jsdom has no layout, so nothing would count as visible.
		w.Element.prototype.getClientRects = function () {
			return ( this.closest( '[hidden]' ) ? [] : [ {} ] ) as any;
		};
		( w as any ).DataTransfer = class {
			files: unknown[] = [];
			items = { add: ( file: unknown ) => this.files.push( file ) };
		};
		const fire = ( type: string, target: Element, types = [ 'Files' ] ) => {
			const dataTransfer = { types, files: types.includes( 'Files' ) ? [ 'one', 'two' ] : [], dropEffect: 'none' };
			const event = Object.assign( new w.Event( type, { bubbles: true, cancelable: true } ), { dataTransfer, clientX: 3, clientY: 4 } );
			target.dispatchEvent( event );
			hear( type )( event.defaultPrevented, dataTransfer.dropEffect );
		};
		/** In small steps, so a longer or shorter pause between two reports shows. */
		const keepFiring = ( type: string, types?: string[] ) => {
			for ( let step = 0; step < 100; step++ ) {
				now += 5;
				fire( type, body, types );
			}
		};

		keepFiring( 'dragover' );
		keepFiring( 'dragover', [ 'text/plain' ] );
		fire( 'drop', body );
		fire( 'drop', body, [ 'text/plain' ] );

		// Places that take the files themselves.
		body.innerHTML = `
			<p class="components-drop-zone"></p><p data-drop-zone></p><p class="uploader-window"></p><p class="media-frame-content"></p>
			<p id="claimed"></p>
			<form class="wp-upload-form"><input type="file"><button></button></form>
			<form class="wp-upload-form"><input type="file" class="refuses-files"><button></button></form>
			<form class="wp-upload-form"><input type="file" multiple><button></button></form>
			<form class="wp-upload-form"><input type="file" disabled><button></button></form>
			<form class="wp-upload-form"><input type="file" hidden><button></button></form>
			<form class="wp-upload-form"><input type="file"><input type="file"><button></button></form>`;
		w.document.getElementById( 'claimed' )!.addEventListener( 'drop', ( event ) => event.preventDefault() );
		for ( const input of w.document.querySelectorAll( 'input:not( .refuses-files )' ) ) {
			Object.defineProperty( input, 'files', { value: null, writable: true } );
			for ( const type of [ 'input', 'change' ] ) {
				input.addEventListener( type, () => hear( type )( [ ...( input as any ).files ] ) );
			}
		}
		for ( const target of w.document.querySelectorAll( 'p, input, button' ) ) {
			fire( 'dragover', target );
			hear( 'marked' )( body.innerHTML );
			fire( 'drop', target );
			hear( 'after the drop' )( body.innerHTML );
		}

		for ( const [ enabled, origin ] of [ [ true, STRANGER ], [ true ], [ false ] ] as Array< [ boolean, string? ] > ) {
			shell( { type: 'os-pointer-track', enabled }, origin );
			keepFiring( 'pointermove' );
		}
	} ) );
} );
