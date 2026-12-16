/**
 * Tests for the Gravatar resolver's HTTPS upgrade: an `http:` Gravatar
 * URL has to be probed and returned as `https:`, and no other host may
 * have its scheme changed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetAvatarResolveCache, resolveAvatarUrl } from './avatar-resolve';

const probes: string[] = [];

class FakeImage {
	crossOrigin: string | null = null;
	onload: ( () => void ) | null = null;
	onerror: ( () => void ) | null = null;
	set src( url: string ) {
		probes.push( url );
		queueMicrotask( () => this.onload?.() );
	}
}

describe( 'resolveAvatarUrl', () => {
	beforeEach( () => {
		_resetAvatarResolveCache();
		probes.length = 0;
		vi.stubGlobal( 'Image', FakeImage );
		// No 2D context: the resolver falls back to the avatar URL.
		vi.spyOn( HTMLCanvasElement.prototype, 'getContext' ).mockReturnValue( null );
	} );

	afterEach( () => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	} );

	it( 'probes and returns an http Gravatar URL over https', async () => {
		const path = '0.gravatar.com/avatar/205e460b479e2e5b48aec07710c08d50';
		const url = await resolveAvatarUrl( `http://${ path }?s=48&d=mm` );
		expect( url ).toBe( `https://${ path }?s=48&d=mm` );
		expect( probes ).toEqual( [ `https://${ path }?s=48&d=blank` ] );
	} );

	it( 'returns a non-Gravatar http URL untouched, without a probe', async () => {
		for ( const raw of [ 'http://example.test/avatar.png', 'http://notgravatar.com/avatar/a?s=48' ] ) {
			expect( await resolveAvatarUrl( raw ) ).toBe( raw );
		}
		expect( probes ).toEqual( [] );
	} );
} );
