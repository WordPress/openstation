/**
 * Picking a command in the palette, from real input events.
 *
 * Issue #705 was reported as "the palette lists third-party commands
 * and never invokes them": a row that highlighted, accepted Enter and
 * a click, and then did nothing — no error, no console line, no
 * network request. The two behaviours that made a real failure look
 * like nothing at all are pinned here:
 *
 *   - a command whose `run()` throws renders as a failure in the
 *     panel, rather than leaving the surface exactly as it was;
 *   - a row runs the command it was RENDERED from, not whatever has
 *     since slid into its index — the shell harvester republishes by
 *     dropping every `owner: 'global'` command and re-adding it,
 *     which reorders the registry under a list already on screen.
 *
 * The rest is what the palette promises around that: the keyboard, the
 * arguments a command suggests, the hooks a plugin can listen to, and
 * where the focus goes.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	clearHooksStub,
	installHooksStub,
	recordActions,
	type FakeWpHooks,
} from './helpers/hooks-stub';

import { AiAssistant } from '../../src/ai-assistant/impl';
import type { AiAssistantConfig } from '../../src/ai-assistant/types';
import {
	listCommands,
	registerCommand,
	unregisterCommand,
	type CommandSuggestion,
} from '../../src/commands';
import { HOOKS } from '../../src/hooks';

const CONFIG: AiAssistantConfig = {
	aiSearchUrl: 'https://example.test/wp-json/desktop-mode/v1/ai/search',
	restNonce: 'test-nonce',
	adminUrl: 'https://example.test/wp-admin/',
	// Commands mode only — the palette half of the assistant is what
	// #705 is about, and it is the surface every install has.
	isAiAvailable: () => false,
	isOverrideEnabled: () => false,
};

/** Drain the shared registry between tests. */
function clearRegistry(): void {
	for ( const cmd of listCommands() ) {
		unregisterCommand( cmd.slug );
	}
}

/** The palette input, once the overlay is mounted. */
function paletteInput(): HTMLInputElement {
	return document.querySelector< HTMLInputElement >(
		'#desktop-mode-ai-assistant .os-ai__input',
	)!;
}

/** Type into the palette the way a person does — value plus `input`. */
function typeQuery( query: string ): void {
	const input = paletteInput();
	input.value = query;
	input.dispatchEvent( new Event( 'input', { bubbles: true } ) );
}

/** The rendered command rows. */
function rows(): HTMLButtonElement[] {
	return Array.from(
		document.querySelectorAll< HTMLButtonElement >(
			'#desktop-mode-ai-assistant .os-ai__cmd-item',
		),
	);
}

/** The panel's results text, whitespace-collapsed. */
function resultsText(): string {
	return (
		document
			.querySelector( '#desktop-mode-ai-assistant .os-ai__results' )
			?.textContent?.replace( /\s+/g, ' ' )
			.trim() ?? ''
	);
}

describe( 'AiAssistant — picking a command', () => {
	let assistant: AiAssistant;
	let hooks: FakeWpHooks;

	beforeEach( () => {
		hooks = installHooksStub();
		vi.stubGlobal(
			'fetch',
			vi.fn( () =>
				Promise.resolve( {
					ok: true,
					status: 200,
					json: async () => [],
				} as unknown as Response ),
			),
		);
		clearRegistry();
	} );

	afterEach( () => {
		if ( assistant && assistant.isOpen ) {
			assistant.close();
		}
		document.getElementById( 'desktop-mode-ai-assistant' )?.remove();
		clearRegistry();
		clearHooksStub();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	} );

	test( 'Enter on the input runs the highlighted command', async () => {
		const run = vi.fn();
		registerCommand( { slug: 'plugin/goto-theme', label: 'SN: Theme', run } );

		assistant = new AiAssistant( CONFIG );
		assistant.open();
		typeQuery( 'SN: Theme' );
		expect( rows() ).toHaveLength( 1 );

		paletteInput().dispatchEvent(
			new KeyboardEvent( 'keydown', { key: 'Enter', bubbles: true } ),
		);

		await vi.waitFor( () => expect( run ).toHaveBeenCalled() );
	} );

	test( 'a command that throws renders a failure instead of nothing', async () => {
		registerCommand( {
			slug: 'plugin/broken',
			label: 'SN: Broken',
			run: () => {
				throw new Error( 'sntAbilityRun is not defined' );
			},
		} );

		assistant = new AiAssistant( CONFIG );
		assistant.open();
		typeQuery( 'SN: Broken' );

		paletteInput().dispatchEvent(
			new KeyboardEvent( 'keydown', { key: 'Enter', bubbles: true } ),
		);

		await vi.waitFor( () => {
			expect( resultsText() ).toContain( 'sntAbilityRun is not defined' );
		} );
	} );

	test( 'a clicked row runs the command it displays, through a republish', async () => {
		const alpha = vi.fn();
		const beta = vi.fn();
		// `owner: 'global'` mirrors the shell harvester's tag — the
		// republish below is exactly what that harvester does on every
		// `core/commands` tick whose fingerprint changed: drop every
		// global command, re-add it, moving the rest in insertion order.
		registerCommand( { slug: 'global/a', label: 'ZZZ Alpha', owner: 'global', run: alpha } );
		registerCommand( { slug: 'plugin/b', label: 'ZZZ Beta', run: beta } );

		assistant = new AiAssistant( CONFIG );
		assistant.open();
		typeQuery( 'ZZZ' );
		expect( rows()[ 0 ].textContent ).toContain( 'ZZZ Alpha' );

		unregisterCommand( 'global/a' );
		registerCommand( { slug: 'global/a', label: 'ZZZ Alpha', owner: 'global', run: alpha } );

		// Whatever the republish did to the order, the row on screen
		// and the command it runs are the same one.
		const [ topRow ] = rows();
		const topLabel = topRow.textContent ?? '';
		topRow.click();

		const expected = topLabel.includes( 'Alpha' ) ? alpha : beta;
		const other = expected === alpha ? beta : alpha;
		await vi.waitFor( () => expect( expected ).toHaveBeenCalled() );
		expect( other ).not.toHaveBeenCalled();
	} );

	test( 'a result stays up when the WordPress commands finish loading', async () => {
		registerCommand( {
			slug: 'plugin/say-hi',
			label: 'SN: Say hi',
			run: () => ( { message: 'Hello from the command' } ),
		} );

		assistant = new AiAssistant( CONFIG );
		assistant.setBaselineLoading( true );
		assistant.open();
		typeQuery( 'SN: Say hi' );
		rows()[ 0 ].click();
		await vi.waitFor( () =>
			expect( resultsText() ).toContain( 'Hello from the command' ),
		);

		// The Core palette runtime settles when it settles: seconds
		// after the panel opened on a slow connection, and with a
		// rejection when one of its scripts 404s. Its commands register
		// as it lands, and both the registration and the loading row
		// coming down used to repaint the list over whatever the panel
		// was showing.
		registerCommand( {
			slug: 'core/add-new-post',
			label: 'Add new post',
			run: () => undefined,
		} );
		assistant.setBaselineLoading( false );

		expect( resultsText() ).toContain( 'Hello from the command' );
	} );

	test( 'the list says the WordPress commands are still coming, and stops saying it', () => {
		const note = () =>
			document.querySelector< HTMLElement >( '#desktop-mode-ai-assistant .os-ai__state--loading' )!.hidden;
		assistant = new AiAssistant( CONFIG );
		assistant.open();
		expect( note() ).toBe( true );
		assistant.setBaselineLoading( true );
		expect( note() ).toBe( false );
		// A keystroke repaints the list, and the load is still running.
		typeQuery( 'zzz' );
		expect( note() ).toBe( false );
		assistant.setBaselineLoading( false );
		expect( note() ).toBe( true );
	} );

	/** A key pressed in the field, or in whatever is named. */
	function press( key: string, init: KeyboardEventInit = {}, on: Element = paletteInput() ): KeyboardEvent {
		const event = new KeyboardEvent( 'keydown', { key, bubbles: true, cancelable: true, ...init } );
		on.dispatchEvent( event );
		return event;
	}

	/** Label of the highlighted row, command or suggestion. */
	function highlighted(): string[] {
		return Array.from(
			document.querySelectorAll( '#desktop-mode-ai-assistant .is-selected' ),
			( row ) => row.textContent!.replace( /\s+/g, ' ' ).trim(),
		);
	}

	test( 'the arrows choose what Enter runs, and a mouse at rest does not take it back', async () => {
		const ran: string[] = [];
		for ( const slug of [ 'one', 'two', 'three' ] ) {
			registerCommand( { slug, label: `ZZZ ${ slug }`, run: () => void ran.push( slug ) } );
		}
		assistant = new AiAssistant( CONFIG );
		assistant.open();
		typeQuery( 'ZZZ' );
		press( 'ArrowUp' );
		expect( highlighted() ).toEqual( [ 'ZZZ one' ] );
		press( 'ArrowDown' );
		press( 'ArrowDown' );
		press( 'ArrowDown' );
		expect( highlighted() ).toEqual( [ 'ZZZ three' ] );

		// The row scrolled in under a pointer nobody moved.
		rows()[ 0 ].dispatchEvent( new MouseEvent( 'mouseenter' ) );
		expect( highlighted() ).toEqual( [ 'ZZZ three' ] );
		press( 'ArrowUp' );
		press( 'Enter' );
		await vi.waitFor( () => expect( ran ).toEqual( [ 'two' ] ), { interval: 1 } );

		// Now somebody moves it.
		typeQuery( 'ZZZ' );
		press( 'ArrowDown' );
		rows()[ 0 ].dispatchEvent( new MouseEvent( 'mousemove', { bubbles: true } ) );
		rows()[ 0 ].dispatchEvent( new MouseEvent( 'mouseenter' ) );
		expect( highlighted() ).toEqual( [ 'ZZZ one' ] );
		document.querySelector< HTMLElement >( '.os-ai__submit' )!.click();
		await vi.waitFor( () => expect( ran ).toEqual( [ 'two', 'one' ] ), { interval: 1 } );
	} );

	test( 'Tab completes a slash command, and what follows is its argument', async () => {
		const run = vi.fn();
		registerCommand( { slug: 'publish', label: 'Publish', hint: '[post id]', run } );
		registerCommand( { slug: 'purge', label: 'Purge', run: () => {} } );
		assistant = new AiAssistant( CONFIG );
		assistant.open();
		typeQuery( '/pu' );
		expect( press( 'Tab' ).defaultPrevented ).toBe( true );
		expect( paletteInput().value ).toBe( '/publish ' );
		expect( resultsText() ).toBe( '/publish [post id] Press ↵ to run' );

		typeQuery( '/publish 42' );
		press( 'Enter' );
		await vi.waitFor( () => expect( run ).toHaveBeenCalledWith( '42', expect.anything() ), { interval: 1 } );
	} );

	test.each( [
		[ '/nope', 'Unknown command: /nope' ],
		[ '/nope at all', 'Unknown command: /nope' ],
		[ 'nope', 'No commands matching nope.' ],
	] )( 'Enter on "%s" says why nothing runs', ( query, message ) => {
		assistant = new AiAssistant( CONFIG );
		assistant.open();
		typeQuery( query );
		press( 'Enter' );
		expect( resultsText() ).toContain( message );
	} );

	describe( 'a command that suggests its arguments', () => {
		const run = vi.fn();
		let suggest: ( args: string ) => CommandSuggestion[] | Promise< CommandSuggestion[] >;
		const STATUSES = [
			{ value: 'draft', label: 'Drafts' },
			{ value: 'pending', label: 'Pending', description: 'Waiting for review' },
			{ value: 'trash', label: 'Trash' },
		];

		beforeEach( () => {
			run.mockClear();
			suggest = ( args ) => STATUSES.filter( ( status ) => status.value.startsWith( args ) );
			registerCommand( { slug: 'list', label: 'ZZZ List', run, suggest: ( args ) => suggest( args ) } );
			assistant = new AiAssistant( CONFIG );
			assistant.open();
		} );

		test( 'is not run when picked: it asks which one, and Enter runs the highlighted one', async () => {
			typeQuery( 'ZZZ' );
			press( 'Enter' );
			expect( paletteInput().value ).toBe( '/list ' );
			expect( run ).not.toHaveBeenCalled();
			press( 'ArrowUp' );
			expect( highlighted() ).toEqual( [ 'Drafts' ] );
			press( 'ArrowDown' );
			expect( highlighted() ).toEqual( [ 'Pending Waiting for review' ] );
			press( 'Tab' );
			expect( paletteInput().value ).toBe( '/list pending' );
			expect( run ).not.toHaveBeenCalled();
			press( 'Enter' );
			await vi.waitFor( () => expect( run ).toHaveBeenCalledWith( 'pending', expect.anything() ), { interval: 1 } );
		} );

		test( 'runs the one that is clicked', async () => {
			typeQuery( '/list ' );
			const last = document.querySelectorAll< HTMLElement >( '.os-ai__cmd-suggest-item' )[ 2 ];
			last.dispatchEvent( new MouseEvent( 'mouseenter' ) );
			expect( highlighted() ).toEqual( [ 'Trash' ] );
			last.click();
			await vi.waitFor( () => expect( run ).toHaveBeenCalledWith( 'trash', expect.anything() ), { interval: 1 } );
		} );

		test.each( [
			[ 'has nothing to suggest', () => [] ],
			[ 'throws', () => {
				throw new Error( 'down' );
			} ],
			[ 'is refused by its server', () => Promise.reject( new Error( 'down' ) ) ],
		] )( 'takes free text when it %s', async ( _what, broken ) => {
			suggest = broken;
			typeQuery( '/list anything' );
			await vi.waitFor( () =>
				expect( resultsText() ).toContain( 'No suggestions — press ↵ to run with the text you typed.' ),
			{ interval: 1 } );
			press( 'Enter' );
			await vi.waitFor( () => expect( run ).toHaveBeenCalledWith( 'anything', expect.anything() ), { interval: 1 } );
		} );

		test( 'an answer that comes after another keystroke is dropped', async () => {
			const answers: Array< ( list: CommandSuggestion[] ) => void > = [];
			suggest = () => new Promise( ( resolve ) => answers.push( resolve ) );
			typeQuery( '/list d' );
			typeQuery( '/list t' );
			answers[ 1 ]( [ STATUSES[ 2 ] ] );
			await vi.waitFor( () => expect( highlighted() ).toEqual( [ 'Trash' ] ), { interval: 1 } );
			answers[ 0 ]( [ STATUSES[ 0 ] ] );
			await Promise.resolve();
			await Promise.resolve();
			expect( highlighted() ).toEqual( [ 'Trash' ] );
		} );
	} );

	test( 'a plugin can refuse a command, and hears what the others did', async () => {
		const run = vi.fn( ( args: string ) => {
			if ( args === 'bad' ) {
				throw new Error( 'no such post' );
			}
			return `Opened ${ args }`;
		} );
		registerCommand( { slug: 'open', label: 'Open', run } );
		let gate: Record< string, unknown > = { proceed: false };
		hooks.addFilter( HOOKS.COMMAND_BEFORE_RUN, 'acme/gate', ( command ) => ( {
			...( command as object ),
			...gate,
		} ) );
		const log = recordActions( hooks, [ HOOKS.COMMAND_AFTER_RUN, HOOKS.COMMAND_ERROR ] );
		assistant = new AiAssistant( CONFIG );
		assistant.open();
		const enter = async ( query: string, answer: string ) => {
			typeQuery( query );
			press( 'Enter' );
			await vi.waitFor( () => expect( resultsText() ).toContain( answer ), { interval: 1 } );
		};

		await enter( '/open 7', 'Command /open was cancelled.' );
		gate = { proceed: false, reason: 'Editors only.' };
		await enter( '/open 7', 'Editors only.' );
		expect( run ).not.toHaveBeenCalled();
		expect( log ).toEqual( [] );

		gate = {};
		await enter( '/open 7', 'Opened 7' );
		await enter( '/open bad', 'Command /open failed: no such post' );
		expect( log ).toEqual( [
			{
				name: HOOKS.COMMAND_AFTER_RUN,
				args: [ expect.objectContaining( { slug: 'open', args: '7', result: 'Opened 7' } ) ],
			},
			{
				name: HOOKS.COMMAND_ERROR,
				args: [ expect.objectContaining( { slug: 'open', args: 'bad', error: new Error( 'no such post' ) } ) ],
			},
		] );
	} );

	test( 'a command can answer with admin pages, which open as windows', async () => {
		const open = vi.fn();
		Object.assign( window.wp!, { os: { windowManager: { open } } } );
		registerCommand( {
			slug: 'where',
			label: 'Where',
			run: () => ( {
				message: 'Here.',
				answer_type: 'navigation',
				admin_links: [ {
					title: 'Tools',
					url: 'https://example.test/wp-admin/tools.php',
					description: 'Import and export',
					icon: 'dashicons-admin-tools',
				} ],
			} ),
		} );
		assistant = new AiAssistant( CONFIG );
		assistant.open();
		typeQuery( 'Where' );
		press( 'Enter' );
		const link = await vi.waitFor( () => {
			const found = document.querySelector< HTMLElement >( '.os-ai__admin-link' );
			expect( found?.textContent ).toContain( 'Import and export' );
			return found!;
		}, { interval: 1 } );
		link.click();
		expect( open ).toHaveBeenCalledWith( {
			id: expect.any( String ),
			url: 'https://example.test/wp-admin/tools.php',
			title: 'Tools',
			icon: 'dashicons-admin-tools',
		} );
		expect( assistant.isOpen ).toBe( false );
	} );

	describe( 'opening and closing', () => {
		const panel = () => document.getElementById( 'desktop-mode-ai-assistant' )!;
		/** The browser reports the end of the fade. */
		const fadeEnds = ( propertyName = 'opacity' ) =>
			panel().dispatchEvent( Object.assign( new Event( 'transitionend' ), { propertyName } ) );
		let launcher: HTMLButtonElement;

		beforeEach( () => {
			launcher = document.createElement( 'button' );
			document.body.append( launcher );
			launcher.focus();
			assistant = new AiAssistant( CONFIG );
		} );
		afterEach( () => launcher.remove() );

		test.each( [
			[ 'Escape', () => press( 'Escape' ) ],
			[ 'a press outside the panel', () => panel().dispatchEvent( new MouseEvent( 'mousedown', { bubbles: true } ) ) ],
			[ 'the same shortcut again', () => assistant.toggle() ],
		] )( '%s closes it and gives the focus back once it has faded', ( _what, dismiss ) => {
			assistant.toggle();
			paletteInput().focus();
			panel().querySelector( '.os-ai__footer' )!.dispatchEvent( new MouseEvent( 'mousedown', { bubbles: true } ) );
			expect( assistant.isOpen ).toBe( true );

			dismiss();
			expect( assistant.isOpen ).toBe( false );
			fadeEnds( 'transform' );
			expect( panel().hidden ).toBe( false );
			fadeEnds();
			expect( panel().hidden ).toBe( true );
			expect( document.activeElement ).toBe( launcher );
		} );

		test( 'opened again before it has faded, it stays', () => {
			assistant.open();
			assistant.close();
			assistant.open();
			fadeEnds();
			expect( panel().hidden ).toBe( false );
			expect( panel().getAttribute( 'aria-hidden' ) ).toBe( 'false' );
		} );

		test( 'closed by a command, it does not pull the focus back to where it was opened from', async () => {
			registerCommand( { slug: 'go', label: 'Go', run: ( _args, ctx ) => ctx.close() } );
			assistant.open();
			typeQuery( 'Go' );
			press( 'Enter' );
			await vi.waitFor( () => expect( assistant.isOpen ).toBe( false ), { interval: 1 } );
			fadeEnds();
			expect( panel().hidden ).toBe( true );
			expect( document.activeElement ).not.toBe( launcher );
		} );

		test( 'a command can ask first, in the shell’s own dialog', async () => {
			const answers: boolean[] = [];
			registerCommand( {
				slug: 'wipe',
				label: 'Wipe',
				run: async ( _args, ctx ) => {
					answers.push( await ctx.confirm( 'Delete everything?', 'There is no way back.' ) );
				},
			} );
			assistant.open();
			for ( const reply of [ 'os-confirm', 'os-cancel' ] ) {
				typeQuery( 'Wipe' );
				press( 'Enter' );
				const dialog = await vi.waitFor( () => {
					const found = document.querySelector( 'os-confirm-dialog' )!;
					expect( found.getAttribute( 'title' ) ).toBe( 'Delete everything?' );
					expect( found.getAttribute( 'message' ) ).toBe( 'There is no way back.' );
					return found;
				}, { interval: 1 } );
				dialog.dispatchEvent( new CustomEvent( reply ) );
				await vi.waitFor( () => expect( paletteInput().disabled ).toBe( false ), { interval: 1 } );
			}
			expect( answers ).toEqual( [ true, false ] );
		} );

		test( 'Tab stays inside, both ways round', () => {
			assistant.open();
			const last = panel().querySelector< HTMLElement >( '.os-ai__mode[data-mode="commands"]' )!;
			last.focus();
			expect( press( 'Tab', {}, last ).defaultPrevented ).toBe( true );
			expect( document.activeElement ).toBe( paletteInput() );
			press( 'Tab', { shiftKey: true } );
			expect( document.activeElement ).toBe( last );
			expect( press( 'Tab', { shiftKey: true }, last ).defaultPrevented ).toBe( false );
		} );
	} );
} );
