/**
 * When the assistant is turned off, the overlay offers a link that opens
 * OpenStation Preferences on the tab that turns it back on, both from
 * the Ask AI tab itself and from a server error.
 *
 * Which tab that is comes from the server, as `settings_tab` in the
 * error data. The client used to recover it by matching the tab path out
 * of the error message, so these cover the contract that replaced it:
 * the link follows the data, not the wording, and an error carrying no
 * hint gets no link.
 *
 * The last block is the assistant turned on: a question, its answer, and
 * what the answer offers to open.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { clearHooksStub, installHooksStub } from './helpers/hooks-stub';

import { AiAssistant } from '../../src/ai-assistant/impl';
import type { AiAssistantConfig } from '../../src/ai-assistant/types';
import { registerCommand, unregisterCommand } from '../../src/commands';

const BASE_CONFIG: AiAssistantConfig = {
	aiSearchUrl: 'https://example.test/wp-json/desktop-mode/v1/ai/search',
	restNonce: 'test-nonce',
	adminUrl: 'https://example.test/wp-admin/',
	isAiAvailable: () => false,
	isOverrideEnabled: () => false,
};

/** Stub the REST call with a non-ok response carrying `body`. */
function stubErrorResponse( status: number, body: unknown ): void {
	vi.stubGlobal(
		'fetch',
		vi.fn( () =>
			Promise.resolve( {
				ok: false,
				status,
				json: async () => body,
			} as Response ),
		),
	);
}

describe( 'AiAssistant — error recovery link', () => {
	let assistant: AiAssistant;
	const openOsSettings = vi.fn();

	beforeEach( () => {
		openOsSettings.mockClear();
		installHooksStub();
		const existing = ( window as unknown as Record< string, unknown > ).wp ?? {};
		( window as unknown as Record< string, unknown > ).wp = {
			...existing,
			os: { openOsSettings },
		};
		assistant = new AiAssistant( BASE_CONFIG );
	} );

	afterEach( () => {
		if ( assistant && assistant.isOpen ) {
			assistant.close();
		}
		document
			.querySelectorAll( '#desktop-mode-ai-assistant' )
			.forEach( ( el ) => el.remove() );
		clearHooksStub();
		vi.restoreAllMocks();
	} );

	test( 'the link opens the tab the server named', async () => {
		// A message with none of the English wording the old regex looked
		// for — the hint alone has to be enough.
		stubErrorResponse( 403, {
			code: 'openstation_ai_disabled',
			message: 'El asistente de IA está desactivado.',
			data: { status: 403, settings_tab: 'features' },
		} );

		assistant.open();
		await assistant[ '_runSearchRequest' ]( 'hola', null, 0 );

		const link = document.querySelector< HTMLButtonElement >(
			'.os-ai__settings-link',
		);
		expect( link ).not.toBeNull();

		link!.click();
		expect( openOsSettings ).toHaveBeenCalledWith( { tabId: 'features' } );
	} );

	test( 'closing the panel drops the in-flight answer', async () => {
		// Resolve only when the test says so, so the panel can close first.
		let release: ( v: Response ) => void = () => {};
		vi.stubGlobal(
			'fetch',
			vi.fn(
				( _url: string, init?: RequestInit ) =>
					new Promise< Response >( ( resolve, reject ) => {
						init?.signal?.addEventListener( 'abort', () =>
							reject( new DOMException( 'aborted', 'AbortError' ) ),
						);
						release = resolve;
					} ),
			),
		);

		assistant.open();
		const pending = assistant[ '_runSearchRequest' ]( 'hola', null, 0 );

		assistant.close();
		release( {
			ok: true,
			status: 200,
			json: async () => ( {
				answer_type: 'chat',
				message: 'Answer that arrived too late.',
				entity: null,
				admin_links: null,
			} ),
		} as Response );
		await pending;

		const res = document.querySelector( '.os-ai__results' )!;
		expect( res.textContent ).not.toContain( 'Answer that arrived too late.' );
	} );

	test( 'Ask AI is offered before AI is set up, and Enter or its link opens the setup tab', () => {
		document.getElementById( 'desktop-mode-ai-assistant' )?.remove();
		assistant = new AiAssistant( { ...BASE_CONFIG, isAiSupported: () => true } );
		assistant.open();

		const aiMode = document.querySelector< HTMLButtonElement >(
			'.os-ai__mode[data-mode="ai"]',
		)!;
		expect( aiMode.getAttribute( 'aria-pressed' ) ).toBe( 'false' );

		aiMode.click();
		const input = document.querySelector< HTMLInputElement >( '.os-ai__input' )!;
		expect( input.readOnly ).toBe( true );
		expect( document.querySelector( '.os-ai__settings-link' ) ).not.toBeNull();

		input.dispatchEvent( new KeyboardEvent( 'keydown', { key: 'Enter', bubbles: true } ) );
		expect( openOsSettings ).toHaveBeenCalledWith( { tabId: 'features' } );

		assistant.open();
		aiMode.click();
		document.querySelector< HTMLButtonElement >( '.os-ai__settings-link' )!.click();
		expect( openOsSettings ).toHaveBeenCalledTimes( 2 );
		expect( assistant.isOpen ).toBe( false );
	} );

	test( 'Ask AI sends a user who cannot connect a provider to an administrator', () => {
		document.getElementById( 'desktop-mode-ai-assistant' )?.remove();
		assistant = new AiAssistant( {
			...BASE_CONFIG,
			isAiSupported: () => true,
			canConnectProvider: () => false,
		} );
		assistant.open();
		document.querySelector< HTMLButtonElement >( '.os-ai__mode[data-mode="ai"]' )!.click();

		expect( document.querySelector( '.os-ai__settings-link' ) ).toBeNull();
		expect( document.getElementById( 'os-ai-setup-message' )?.textContent ).toContain(
			'administrator',
		);

		const input = document.querySelector< HTMLInputElement >( '.os-ai__input' )!;
		input.dispatchEvent( new KeyboardEvent( 'keydown', { key: 'Enter', bubbles: true } ) );
		expect( openOsSettings ).not.toHaveBeenCalled();
	} );

	test( 'an error with no settings hint gets no link', async () => {
		stubErrorResponse( 500, { code: 'oops', message: 'Boom.' } );

		assistant.open();
		await assistant[ '_runSearchRequest' ]( 'hola', null, 0 );

		expect( document.querySelector( '.os-ai__settings-link' ) ).toBeNull();
		expect(
			document.querySelector( '.os-ai__state--error' )?.textContent?.trim(),
		).toBe( 'Boom.' );
	} );
} );

/**
 * A plugin card's icon is a URL the model copied out of the WordPress.org
 * results, and an image loads without a click. Only WordPress.org's hosts
 * are fetched: a URL that a prompt injection picked could carry what the
 * model read to someone else's server.
 */
describe( 'AiAssistant — admin link icons', () => {
	let assistant: AiAssistant;

	beforeEach( () => {
		installHooksStub();
		assistant = new AiAssistant( BASE_CONFIG );
	} );

	afterEach( () => {
		assistant.close();
		document
			.querySelectorAll( '#desktop-mode-ai-assistant' )
			.forEach( ( el ) => el.remove() );
		clearHooksStub();
	} );

	test( 'paints a WordPress.org plugin icon and fetches no other URL', () => {
		const pluginIcon = 'https://ps.w.org/wordpress-seo/assets/icon-128x128.gif?rev=3419908';
		const link = { url: 'https://example.test/wp-admin/', description: '' };

		assistant.open();
		assistant[ '_showResult' ]( 'seo', {
			answer_type: 'navigation',
			message: 'Some SEO plugins.',
			entity: null,
			admin_links: [
				{ ...link, title: 'Yoast SEO', icon: pluginIcon },
				{ ...link, title: 'Elsewhere', icon: 'https://attacker.example/i.png?d=secret' },
				{ ...link, title: 'Plugins', icon: 'dashicons-admin-plugins' },
			],
			iterations: 2,
			exhausted: false,
			continue: null,
		} );

		const icons = document.querySelectorAll( '.os-ai__admin-link-icon' );
		expect( icons[ 0 ].getAttribute( 'src' ) ).toBe( pluginIcon );
		expect( document.querySelector( '[src*="attacker.example"]' ) ).toBeNull();
		expect( icons[ 1 ].classList.contains( 'dashicons-admin-generic' ) ).toBe( true );
		expect( icons[ 2 ].classList.contains( 'dashicons-admin-plugins' ) ).toBe( true );
	} );
} );

describe( 'AiAssistant: a question and its answer', () => {
	const ANSWER = {
		answer_type: 'chat',
		message: 'You have **two** drafts.',
		entity: null,
		admin_links: null,
		iterations: 1,
		exhausted: false,
		continue: null,
	};
	const windowOpen = vi.fn();
	let request: ReturnType< typeof vi.fn >;
	let assistant: AiAssistant;

	const find = < T extends HTMLElement = HTMLElement >( selector: string ) =>
		document.querySelector< T >( `#desktop-mode-ai-assistant ${ selector }` );
	const field = () => find< HTMLInputElement >( '.os-ai__input' )!;
	const results = () => find( '.os-ai__results' )!.textContent!.replace( /\s+/g, ' ' ).trim();
	const mode = ( name: 'ai' | 'commands' ) => find( `.os-ai__mode[data-mode="${ name }"]` )!.click();
	/** What each request asked the server. */
	const asked = () => request.mock.calls.map( ( [ , init ] ) => JSON.parse( init.body ) );

	/** The server's next answer. */
	function answerWith( answer: object ): void {
		request.mockResolvedValueOnce( {
			ok: true,
			status: 200,
			json: async () => ( { ...ANSWER, ...answer } ),
		} );
	}
	function type( text: string ): void {
		field().value = text;
		field().dispatchEvent( new Event( 'input', { bubbles: true } ) );
	}
	/** Ask, and wait until the field takes the next question. */
	async function ask( question: string ): Promise< void > {
		type( question );
		field().dispatchEvent( new KeyboardEvent( 'keydown', { key: 'Enter', bubbles: true } ) );
		await settled();
	}
	const settled = () => vi.waitFor( () => expect( field().disabled ).toBe( false ), { interval: 1 } );

	beforeEach( () => {
		installHooksStub();
		windowOpen.mockClear();
		Object.assign( window.wp!, { os: { windowManager: { open: windowOpen } } } );
		request = vi.fn();
		vi.stubGlobal( 'fetch', request );
		assistant = new AiAssistant( {
			...BASE_CONFIG,
			isAiAvailable: () => true,
			isOverrideEnabled: () => true,
		} );
		assistant.open();
	} );

	afterEach( () => {
		assistant.close();
		document.getElementById( 'desktop-mode-ai-assistant' )?.remove();
		clearHooksStub();
	} );

	test( 'is sent as typed, says it is thinking, and reads as text', async () => {
		answerWith( {} );
		const answered = ask( '  Where are my drafts?  ' );
		expect( results() ).toBe( 'Thinking…' );
		expect( field().disabled ).toBe( true );
		await answered;
		expect( request ).toHaveBeenCalledWith(
			BASE_CONFIG.aiSearchUrl,
			expect.objectContaining( {
				method: 'POST',
				headers: expect.objectContaining( { 'X-WP-Nonce': 'test-nonce' } ),
			} ),
		);
		expect( asked() ).toEqual( [ { query: 'Where are my drafts?' } ] );
		expect( results() ).toBe( 'You have two drafts.' );
		expect( find( '.os-ai__bubble strong' )!.textContent ).toBe( 'two' );
	} );

	test.each( [
		[
			{ type: 'post', title: 'Málaga', ai_summary: 'A trip.', excerpt: 'Raw text', topic: 'Travel' },
			'Travel Post Málaga A trip. Open post in desktop',
			{ title: 'Málaga', icon: 'dashicons-admin-post' },
		],
		[
			{ type: 'page', title: undefined, ai_summary: '', excerpt: 'Raw text', topic: '' },
			'Page Untitled Raw text Open page in desktop',
			{ title: 'Page', icon: 'dashicons-admin-page' },
		],
		[
			{ type: 'comment', post_title: 'A <b> tag', ai_summary: 'They like it.', topic: '' },
			'Comment Comment on “A <b> tag” They like it. Open comment in desktop',
			{ title: 'A <b> tag', icon: 'dashicons-admin-comments' },
		],
	] )( 'a $type it finds is a card that opens the editor in a window', async ( entity, card, expected ) => {
		const edit = 'https://example.test/wp-admin/post.php?post=7&action=edit';
		answerWith( {
			answer_type: 'entity',
			message: '',
			entity: { id: 7, url: 'https://example.test/7/', edit_url: edit, ...entity },
		} );
		await ask( 'my trip' );
		expect( results() ).toBe( card );
		find( '.os-ai__entity-open' )!.click();
		expect( windowOpen ).toHaveBeenCalledWith( { id: expect.any( String ), url: edit, ...expected } );
		expect( assistant.isOpen ).toBe( false );
	} );

	test( 'with no window manager yet, a result opens in a browser tab', async () => {
		Object.assign( window.wp!, { os: undefined } );
		const tab = vi.spyOn( window, 'open' ).mockReturnValue( null );
		const url = 'https://example.test/wp-admin/edit-tags.php?taxonomy=category';
		answerWith( {
			answer_type: 'navigation',
			admin_links: [ { url, title: 'Categories', description: '', icon: 'dashicons-category' } ],
		} );
		await ask( 'categories' );
		find( '.os-ai__admin-link' )!.click();
		expect( tab ).toHaveBeenCalledWith( url, '_blank', 'noopener' );
		tab.mockRestore();
	} );

	test( 'a search that ran out of turns goes on from where it stopped', async () => {
		answerWith( {
			exhausted: true,
			continue: { tool: 'search_posts', entity_type: 'post', offset: 40, label: 'Keep looking' },
		} );
		await ask( 'the one about "tapas"' );
		answerWith( { message: 'Found it.' } );
		expect( find( '.os-ai__continue-btn' )!.textContent!.trim() ).toBe( 'Keep looking' );
		find( '.os-ai__continue-btn' )!.click();
		await settled();
		expect( asked()[ 1 ] ).toEqual( {
			query: 'the one about "tapas"',
			resume_tool: 'search_posts',
			start_offset: 40,
		} );
		expect( results() ).toBe( 'Found it.' );
	} );

	test( 'with no network it says so, and takes the question again', async () => {
		request.mockRejectedValueOnce( new TypeError( 'Failed to fetch' ) );
		await ask( 'hello' );
		expect( results() ).toBe( 'Network error — please check your connection and try again.' );
		answerWith( { message: 'Hello.' } );
		await ask( 'hello' );
		expect( results() ).toBe( 'Hello.' );
	} );

	test( 'a server error without a message shows the status', async () => {
		request.mockResolvedValueOnce( {
			ok: false,
			status: 502,
			json: () => Promise.reject( new SyntaxError( 'not JSON' ) ),
		} );
		await ask( 'hello' );
		expect( results() ).toBe( 'Server returned 502' );
	} );

	test( 'each mode keeps its own text, and the answer comes back with its question', async () => {
		answerWith( {} );
		await ask( 'Where are my drafts?' );
		mode( 'commands' );
		expect( field().value ).toBe( '' );
		expect( field().placeholder ).toBe( 'Search commands…' );
		expect( results() ).not.toContain( 'two drafts' );
		type( 'dra' );
		mode( 'ai' );
		expect( field().value ).toBe( 'Where are my drafts?' );
		expect( results() ).toBe( 'You have two drafts.' );
		mode( 'commands' );
		expect( field().value ).toBe( 'dra' );
		expect( request ).toHaveBeenCalledTimes( 1 );

		assistant.close();
		assistant.open();
		expect( field().value ).toBe( '' );
		expect( results() ).toContain( 'Try asking' );
		mode( 'commands' );
		expect( field().value ).toBe( '' );
	} );

	test( 'a prompt it offers fills the field and waits for Enter', () => {
		const prompt = find( '.os-ai__suggestion' )!;
		prompt.click();
		expect( field().value ).toBe( prompt.textContent!.trim() );
		expect( document.activeElement ).toBe( field() );
		expect( request ).not.toHaveBeenCalled();
		// The first letter of a question clears the offers.
		type( 'W' );
		expect( find( '.os-ai__results' )!.hidden ).toBe( true );
	} );

	test( 'commands of the window in front are offered first, and never run by a question', async () => {
		const run = vi.fn();
		registerCommand( { slug: 'block/copy', label: 'Copy block', eager: true, run } );
		expect( results() ).toBe( 'Suggested commands Copy block' );
		expect( find( '.is-selected' ) ).not.toBeNull();
		type( 'What is a block?' );
		expect( results() ).toBe( 'Suggested commands Copy block' );
		expect( find( '.is-selected' ) ).toBeNull();
		answerWith( { message: 'A piece of content.' } );
		await ask( 'What is a block?' );
		expect( run ).not.toHaveBeenCalled();
		expect( results() ).toBe( 'A piece of content.' );
		unregisterCommand( 'block/copy' );
	} );

	test( 'a site with no AI at all only says so', () => {
		assistant.close();
		document.getElementById( 'desktop-mode-ai-assistant' )?.remove();
		assistant = new AiAssistant( { ...BASE_CONFIG, isAiSupported: () => false } );
		assistant.open();
		mode( 'ai' );
		expect( results() ).toBe( 'AI features aren’t available on this site. You can still use Commands.' );
		expect( find( '.os-ai__settings-link' ) ).toBeNull();
	} );

	test( 'opened while it is open, it keeps what is typed', () => {
		type( 'Where' );
		document.dispatchEvent( new CustomEvent( 'os-open-ai' ) );
		expect( assistant.isOpen ).toBe( true );
		expect( field().value ).toBe( 'Where' );
		assistant.close();
		document.dispatchEvent( new CustomEvent( 'os-open-ai' ) );
		expect( assistant.isOpen ).toBe( true );
		expect( field().value ).toBe( '' );
	} );
} );
