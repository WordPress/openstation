/**
 * Tests the focus timer's window-manager adapter. A top-of-stack window
 * is only a valid focus target when the public active check confirms it
 * is visible, excluding minimized and off-desktop windows.
 */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { getFocusedWindow, type DesktopWindow } from './desktop';

interface WindowManagerStub {
	getFocused: () => DesktopWindow | undefined;
	isActive: ( id: string ) => boolean;
}

function installWindowManager( windowManager: WindowManagerStub ): void {
	( window as unknown as {
		wp: { os: { windowManager: WindowManagerStub } };
	} ).wp = { os: { windowManager } };
}

afterEach( () => {
	delete ( window as unknown as { wp?: unknown } ).wp;
} );

describe( 'focus timer active window lookup', () => {
	test( 'returns the focused window when the manager reports it active', () => {
		const focused = {
			id: 'editor',
			config: { title: 'Editor' },
			element: document.createElement( 'div' ),
		};
		const isActive = vi.fn( () => true );
		installWindowManager( {
			getFocused: () => focused,
			isActive,
		} );

		expect( getFocusedWindow() ).toBe( focused );
		expect( isActive ).toHaveBeenCalledWith( 'editor' );
	} );

	test( 'ignores a focused window that is not active', () => {
		const focused = {
			id: 'editor',
			config: { title: 'Editor' },
			element: document.createElement( 'div' ),
		};
		installWindowManager( {
			getFocused: () => focused,
			isActive: () => false,
		} );

		expect( getFocusedWindow() ).toBeUndefined();
	} );
} );
