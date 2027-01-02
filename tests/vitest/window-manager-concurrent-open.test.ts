/**
 * Concurrent `open()` coalescing tests for {@link WindowManager}.
 *
 * Calling `open()` twice for the same `baseId` on the active desktop
 * before the lazy window-system bundles resolve must coalesce onto a
 * single in-flight `createWindow()` call rather than creating two
 * windows with the same id.
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { WindowManager } from '../../src/window-manager';
import { clearHooksStub, installHooksStub } from './helpers/hooks-stub';

function makeDesktop(): HTMLElement {
	const desktop = document.createElement( 'div' );
	desktop.id = 'os-area';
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
	document.body.appendChild( desktop );
	return desktop;
}

describe( 'WindowManager concurrent open()', () => {
	let desktop: HTMLElement;
	let manager: WindowManager;

	beforeEach( () => {
		installHooksStub();
		desktop = makeDesktop();
		manager = new WindowManager( desktop );
	} );

	afterEach( () => {
		manager.destroy();
		desktop.remove();
		clearHooksStub();
	} );

	test( 'coalesces concurrent open() calls for the same baseId on the active desktop', async () => {
		const config = {
			id: 'edit-php',
			url: 'http://example.test/wp-admin/edit.php',
			title: 'Posts',
			icon: 'dashicons-admin-post',
		};

		const p1 = manager.open( config );
		const p2 = manager.open( config );

		const [ w1, w2 ] = await Promise.all( [ p1, p2 ] );

		expect( w1 ).toBe( w2 );
		expect( manager.getAll() ).toHaveLength( 1 );
		expect( manager.getAll()[ 0 ].id ).toBe( 'edit-php' );
	} );
} );
