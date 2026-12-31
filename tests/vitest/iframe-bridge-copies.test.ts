/**
 * A page in a window gets `wp.os.iframe` from one of two scripts, and both must
 * do the same: the first tests take the same steps with each one, in a page of
 * its own. The last ones load both in one page, as a window does.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

const ROOT = resolve( __dirname, '../..' );
const documents: JSDOM[] = [];

/** `wp.os` in the page. It takes anything, because the tests also hand it wrong values. */
interface PageApi {
	on( ...args: unknown[] ): () => void;
	send( ...args: unknown[] ): void;
	iframe: {
		windowId: string | null;
		isParentReachable(): boolean;
		whenWindowId(): Promise< string >;
		onConnection( ...args: unknown[] ): void;
		subscribe( ...args: unknown[] ): () => void;
		publish( ...args: unknown[] ): void;
		requestConnection( ...args: unknown[] ): Promise< unknown >;
		chrome: Record< 'setTheme' | 'setControls' | 'setSlot', ( ...args: unknown[] ) => void >;
	};
}

afterEach( () => {
	for ( const dom of documents.splice( 0 ) ) {
		dom.window.close();
	}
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

	/** The script as the page gets it. */
	function script( path: string ): string {
		const source = readFileSync( resolve( ROOT, path ), 'utf8' );
		if ( ! path.endsWith( '.ts' ) ) {
			return source;
		}
		const compilerOptions = { module: ModuleKind.CommonJS, target: ScriptTarget.ESNext };
		return `( ( exports ) => { ${ transpileModule( source, { compilerOptions } ).outputText } } )( {} )`;
	}

	async function bridge( path: string, markup = SCREEN_META ) {
		const dom = new JSDOM( `<body>${ markup }</body>`, {
			url: 'http://localhost/wp-admin/upload.php?openstation_chromeless=1',
			runScripts: 'outside-only',
		} );
		documents.push( dom );
		const w = dom.window;
		const messages: Array< Record< string, unknown > > = [];
		const parent = {
			location: w.location,
			postMessage: ( message: Record< string, unknown > ) => messages.push( message ),
		};
		Object.defineProperty( w, 'parent', { value: parent } );
		await new Promise( ( loaded ) => w.addEventListener( 'load', loaded ) );
		const hear = ( name: string ) => ( ...args: unknown[] ) => {
			messages.push( { name, args } );
		};
		const shell = ( data: object, origin = w.location.origin ) =>
			w.dispatchEvent( new w.MessageEvent( 'message', { data, origin } ) );
		w.console.warn = hear( 'warn' );
		w.Math.random = () => 0.5;
		w.eval( script( path ) );
		// A page without Screen Options and Help may have none. Those tests only read the messages.
		const { os } = ( w as unknown as { wp?: { os: PageApi } } ).wp ?? {};
		return { w, messages, hear, shell, os: os! };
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
		Object.assign( w, { setTimeout: ( _: unknown, wait: number ) => hear( 'timer' )( wait ) } );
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
		Object.assign( w, { jQuery: ( panel: Element ) => ( { stop: hear( `stop ${ panel.id }` ) } ) } );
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
		w.Date.now = () => now;
		Object.assign( w, { setTimeout: ( _: unknown, wait: number ) => hear( 'timer' )( wait ) } );
		// jsdom has no layout, so nothing would count as visible.
		w.Element.prototype.getClientRects = function () {
			return ( this.closest( '[hidden]' ) ? [] : [ {} ] ) as unknown as DOMRectList;
		};
		Object.assign( w, {
			DataTransfer: class {
				files: unknown[] = [];
				items = { add: ( file: unknown ) => this.files.push( file ) };
			},
		} );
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
		for ( const input of w.document.querySelectorAll< HTMLInputElement >( 'input:not( .refuses-files )' ) ) {
			Object.defineProperty( input, 'files', { value: null, writable: true } );
			for ( const type of [ 'input', 'change' ] ) {
				input.addEventListener( type, () => hear( type )( [ ...input.files! ] ) );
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

	describe( 'in a window, which loads both and the standalone one first', () => {
		/** A real frame, because some messages go to `window.top`, which no test can replace. */
		function windowPage() {
			const dom = new JSDOM( '<iframe></iframe>', { url: 'http://localhost/wp-admin/', runScripts: 'outside-only' } );
			documents.push( dom );
			const sent: unknown[] = [];
			dom.window.postMessage = ( message: { type: string; topic?: string } ) => {
				sent.push( message.topic ?? message.type );
			};
			const w = dom.window.document.querySelector( 'iframe' )!.contentWindow as unknown as JSDOM[ 'window' ];
			w.document.body.innerHTML = SCREEN_META;
			const handlers: Array< { name: string; run: ( event: object, data?: object ) => void } > = [];
			const jQuery = () => ( {
				on: ( names: string, run: () => void ) => {
					handlers.push( ...names.split( ' ' ).map( ( name ) => ( { name: name.split( '.' )[ 0 ], run } ) ) );
				},
			} );
			const updates = { queue: [] as Array< { action: string } > };
			Object.assign( w, { jQuery, wp: { updates } } );
			w.eval( script( 'src/iframe-bridge-standalone.ts' ) );
			w.eval( script( 'src/chromeless-bridge.js' ) );
			/** What the shell gets when core fires this event in the page. */
			const after = ( name: string, data?: object ) => {
				sent.length = 0;
				handlers.filter( ( handler ) => handler.name === name ).forEach( ( { run } ) => run( { type: name }, data ) );
				return [ ...sent ];
			};
			return { sent, updates, after };
		}

		test( 'installs what both have only once', () => {
			const { sent } = windowPage();

			for ( const type of [ 'os-ready', 'os-screen-meta', 'os-screen-meta-state' ] ) {
				expect( sent.filter( ( message ) => message === type ), type ).toHaveLength( 1 );
			}
		} );

		test( 'tells the shell when core has updated or installed a plugin', () => {
			const { updates, after } = windowPage();

			updates.queue = [ { action: 'update-plugin' } ];
			expect( after( 'wp-plugin-update-success' ) ).toEqual( [] );
			updates.queue = [];
			expect( after( 'wp-plugin-update-success' ) ).toEqual( [ 'os-updates-changed' ] );
			expect( after( 'wp-plugin-install-success' ) ).toEqual( [ 'os.plugin.changed' ] );

			// The install waited behind the update, so it ends the queue.
			updates.queue = [ { action: 'install-plugin' } ];
			expect( after( 'wp-plugin-update-success' ) ).toEqual( [] );
			updates.queue = [];
			expect( after( 'wp-plugin-install-success' ) ).toEqual( [ 'os-updates-changed', 'os.plugin.changed' ] );

			// Core drops this job from the queue, and no event follows.
			updates.queue = [ { action: 'check_plugin_dependencies' } ];
			expect( after( 'wp-plugin-update-success' ) ).toEqual( [ 'os-updates-changed' ] );
		} );

		test( 'tells the shell about a new login, and not about a session that never ended', () => {
			const { after } = windowPage();
			const tick = ( alive: boolean ) => after( 'heartbeat-tick', { 'wp-auth-check': alive } );

			expect( tick( true ) ).toEqual( [] );
			expect( tick( false ) ).toEqual( [] );
			expect( tick( true ) ).toEqual( [ 'os-reauth-detected' ] );
		} );
	} );
} );
