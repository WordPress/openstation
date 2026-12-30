/**
 * Tests for the title-bar-button registry.
 *
 * Verifies validation rules, predicate filtering, owner-scoped
 * unregistration, and that registry changes notify subscribers
 * exactly once per write. The last block checks what an open window
 * does with the registered buttons.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	registerTitleBarButton,
	unregisterTitleBarButton,
	unregisterTitleBarButtonsByOwner,
	listTitleBarButtons,
	buttonsForWindow,
	subscribeTitleBarButtons,
} from '../../src/title-bar-buttons/registry';
import { Window as RealWindow } from '../../src/window';
import type { Window as DesktopWindow } from '../../src/window';
import { clearHooksStub, installHooksStub } from './helpers/hooks-stub';

function fakeWindow( id: string, overrides: Partial< DesktopWindow > = {} ): DesktopWindow {
	return {
		id,
		config: { id, native: false, url: 'http://example.test/wp-admin/post.php', title: id },
		...overrides,
	} as unknown as DesktopWindow;
}

describe( 'title-bar-buttons registry', () => {
	beforeEach( () => {
		// Drain any state left by earlier tests.
		for ( const def of listTitleBarButtons() ) {
			unregisterTitleBarButton( def.id );
		}
	} );

	afterEach( () => {
		for ( const def of listTitleBarButtons() ) {
			unregisterTitleBarButton( def.id );
		}
	} );

	test( 'registers a button with onClick', () => {
		registerTitleBarButton( {
			id: 'a',
			label: 'A',
			icon: 'dashicons-admin-generic',
			match: () => true,
			onClick: () => void 0,
		} );
		expect( listTitleBarButtons() ).toHaveLength( 1 );
	} );

	test( 'accepts the vendor/sub-id namespacing convention', () => {
		registerTitleBarButton( {
			id: 'wpglp/version',
			label: 'Version',
			icon: 'dashicons-info',
			match: () => true,
			onClick: () => void 0,
		} );
		expect( listTitleBarButtons().map( ( b ) => b.id ) ).toContain(
			'wpglp/version',
		);
	} );

	test( 'throws RegistrationError when onClick + render both missing', () => {
		expect( () =>
			registerTitleBarButton( {
				id: 'b',
				label: 'B',
				icon: 'dashicons-admin-generic',
				match: () => true,
			} as never ),
		).toThrow( /TitleBarButton registration rejected/ );
		expect( listTitleBarButtons() ).toHaveLength( 0 );
	} );

	test( 'throws RegistrationError on truly invalid id characters', () => {
		expect( () =>
			registerTitleBarButton( {
				id: 'has spaces',
				label: 'X',
				icon: 'i',
				match: () => true,
				onClick: () => void 0,
			} ),
		).toThrow( /TitleBarButton registration rejected/ );
		expect( listTitleBarButtons() ).toHaveLength( 0 );
	} );

	test( 'predicate filters which windows see the button', () => {
		registerTitleBarButton( {
			id: 'gut',
			label: 'Gutenberg',
			icon: 'i',
			match: ( w ) => w.config.url?.includes( 'post.php' ) ?? false,
			onClick: () => void 0,
		} );
		const gut = fakeWindow( 'edit-post' );
		const other = fakeWindow( 'plugins', {
			config: {
				id: 'plugins',
				native: false,
				url: 'http://example.test/wp-admin/plugins.php',
				title: 'plugins',
			},
		} as unknown as DesktopWindow );

		expect( buttonsForWindow( gut ).left.map( ( b ) => b.id ) ).toEqual( [ 'gut' ] );
		expect( buttonsForWindow( other ).left ).toEqual( [] );
	} );

	test( 'placement + order partition + sort within side', () => {
		registerTitleBarButton( {
			id: 'l1',
			label: 'L1',
			icon: 'i',
			placement: 'left',
			order: 20,
			match: () => true,
			onClick: () => void 0,
		} );
		registerTitleBarButton( {
			id: 'l2',
			label: 'L2',
			icon: 'i',
			placement: 'left',
			order: 10,
			match: () => true,
			onClick: () => void 0,
		} );
		registerTitleBarButton( {
			id: 'r1',
			label: 'R1',
			icon: 'i',
			placement: 'right',
			match: () => true,
			onClick: () => void 0,
		} );
		const w = fakeWindow( 'w' );
		const { left, right } = buttonsForWindow( w );
		expect( left.map( ( b ) => b.id ) ).toEqual( [ 'l2', 'l1' ] );
		expect( right.map( ( b ) => b.id ) ).toEqual( [ 'r1' ] );
	} );

	test( 'unregisterTitleBarButtonsByOwner drops owned + notifies once', () => {
		const cb = vi.fn();
		const off = subscribeTitleBarButtons( cb );

		registerTitleBarButton( {
			id: 'a',
			label: 'A',
			icon: 'i',
			match: () => true,
			onClick: () => void 0,
			owner: 'plugin-x',
		} );
		registerTitleBarButton( {
			id: 'b',
			label: 'B',
			icon: 'i',
			match: () => true,
			onClick: () => void 0,
			owner: 'plugin-x',
		} );
		registerTitleBarButton( {
			id: 'c',
			label: 'C',
			icon: 'i',
			match: () => true,
			onClick: () => void 0,
			owner: 'plugin-y',
		} );
		const before = cb.mock.calls.length;
		const removed = unregisterTitleBarButtonsByOwner( 'plugin-x' );
		expect( removed ).toBe( 2 );
		expect( cb.mock.calls.length ).toBe( before + 1 );
		expect( listTitleBarButtons().map( ( b ) => b.id ) ).toEqual( [ 'c' ] );
		off();
	} );

	test( 'predicate that throws is treated as not-matching', () => {
		registerTitleBarButton( {
			id: 'broken',
			label: 'X',
			icon: 'i',
			match: () => {
				throw new Error( 'boom' );
			},
			onClick: () => void 0,
		} );
		const w = fakeWindow( 'w' );
		expect( buttonsForWindow( w ).left ).toEqual( [] );
	} );
} );

describe( 'title-bar buttons on an open window', () => {
	let win: DesktopWindow;

	beforeEach( () => {
		installHooksStub();
		win = new RealWindow( {
			id: 'edit-php',
			url: window.location.origin + '/wp-admin/edit.php',
			title: 'Posts',
			icon: 'dashicons-admin-post',
			x: 0,
			y: 0,
			width: 800,
			height: 600,
			minWidth: 320,
			minHeight: 200,
		} );
		document.body.append( win.element );
	} );

	afterEach( () => {
		for ( const def of listTitleBarButtons() ) {
			unregisterTitleBarButton( def.id );
		}
		win.element.remove();
		vi.restoreAllMocks();
		clearHooksStub();
	} );

	const painted = ( side: 'left' | 'right' ) =>
		Array.from(
			win.element.querySelectorAll(
				`.os-window__custom-buttons--${ side } [data-button-id]`,
			),
		).map( ( button ) => button.getAttribute( 'aria-label' ) );
	const activate = ( id: string ) => {
		const event = new CustomEvent( 'os-button-activate' );
		win.element.querySelector( `[data-button-id="${ id }"]` )!.dispatchEvent( event );
		return event;
	};

	test( 'one registered later is painted, answers, and goes with its plugin', () => {
		const onClick = vi.fn();
		registerTitleBarButton( {
			id: 'acme/pin',
			label: 'Pin',
			icon: 'dashicons-star-filled',
			placement: 'right',
			match: () => true,
			onClick,
			owner: 'acme',
		} );
		registerTitleBarButton( {
			id: 'acme/word-count',
			label: 'Word count',
			icon: 'dashicons-editor-ol',
			match: () => true,
			render: ( host, w ) => {
				host.textContent = `312 words in ${ w.id }`;
			},
			owner: 'acme',
		} );

		expect( painted( 'left' ) ).toEqual( [ 'Word count' ] );
		expect( painted( 'right' ) ).toEqual( [ 'Pin' ] );
		expect( win.element.textContent ).toContain( '312 words in edit-php' );
		const event = activate( 'acme/pin' );
		expect( onClick.mock.calls ).toEqual( [ [ win, event ] ] );

		unregisterTitleBarButtonsByOwner( 'acme' );
		expect( [ ...painted( 'left' ), ...painted( 'right' ) ] ).toEqual( [] );
	} );

	test( 'one that throws does not take the others with it', () => {
		const logged = vi.spyOn( console, 'error' ).mockImplementation( () => {} );
		const boom = () => {
			throw new Error( 'boom' );
		};
		const onClick = vi.fn();
		const button = { icon: 'i', match: () => true };
		registerTitleBarButton( { ...button, id: 'bad/paint', label: 'A', order: 1, render: boom } );
		registerTitleBarButton( { ...button, id: 'bad/click', label: 'B', order: 2, onClick: boom } );
		registerTitleBarButton( { ...button, id: 'good', label: 'C', order: 3, onClick } );
		expect( painted( 'left' ) ).toEqual( [ 'A', 'B', 'C' ] );

		logged.mockClear();
		activate( 'bad/click' );
		expect( logged.mock.calls[ 0 ] ).toContain( 'bad/click' );
		activate( 'good' );
		expect( onClick ).toHaveBeenCalledTimes( 1 );
	} );
} );
