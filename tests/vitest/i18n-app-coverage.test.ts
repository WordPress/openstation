/**
 * The translation scripts name their sources by hand, so an app can be
 * missing from them without anything failing: its window just stays in
 * English. This pins every `apps/<dir>/*.os.ts` client view to an entry
 * in the handle map of bin/build-i18n.sh.
 */

import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve( __dirname, '../..' );
const read = ( path: string ) => readFileSync( join( ROOT, path ), 'utf8' );

const clientApps = readdirSync( join( ROOT, 'apps' ), { withFileTypes: true } )
	.filter( ( entry ) => entry.isDirectory() )
	.map( ( entry ) => entry.name )
	.filter( ( dir ) =>
		readdirSync( join( ROOT, 'apps', dir ) ).some( ( file ) => file.endsWith( '.os.ts' ) ),
	);

describe( 'translation scripts cover the app windows', () => {
	test.each( clientApps )( 'apps/%s has a script handle for its translations', ( dir ) => {
		expect( read( 'bin/build-i18n.sh' ) ).toContain( `"apps/${ dir }/=openstation-app-` );
	} );

	test( 'the extractor reads apps/ as well as src/', () => {
		expect( read( 'bin/extract-i18n.sh' ) ).toContain( '"{src,apps}/**/*.{js,jsx,ts,tsx}"' );
	} );
} );
