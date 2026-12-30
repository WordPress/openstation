/**
 * A comment says how the code is, never when it got that way.
 *
 * "Since 0.8.4" tells a reader nothing about the code in front of them,
 * and git already knows it. So the code and the docs name no version of
 * this plugin as a date: no `@since`, no "as of 0.9.1", no "fixed in
 * 0.8.5", no `*(0.8.3)*` beside a status.
 *
 * Another program's version is a fact, and passes. So does a
 * deprecation that says when something "will be removed in 2.0.0".
 */
import { expect, test } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Finding, type Listed, holdTo } from './helpers/listed';

const ROOT = resolve( __dirname, '../..' );
const read = ( file: string ): string => readFileSync( resolve( ROOT, file ), 'utf8' );

/**
 * What may name a version: a migration note is about one, a plan is
 * dated, a test has them in its data, and AGENTS.md quotes what it bans.
 */
const MAY_NAME_A_VERSION = /\.test\.ts$|\bdocs\/(?:migration-|plans\/)|\bAGENTS\.md$/;

const files = [ 'apps', 'docs', 'includes', 'packages/openstation-types/src', 'src' ]
	.flatMap( ( folder ) =>
		readdirSync( resolve( ROOT, folder ), { recursive: true, encoding: 'utf8' } ).map(
			( file ) => `${ folder }/${ file }`
		)
	)
	.concat( 'README.md', 'desktop-mode.php' )
	.filter( ( file ) => /\.(?:md|php|ts)$/.test( file ) && ! MAY_NAME_A_VERSION.test( file ) );

const [ major ] = ( JSON.parse( read( 'package.json' ) ) as { version: string } ).version.split( '.' );

/** A version of ours always has its three parts, and no major above today's. */
const OURS = `(?:(?:version|release|OpenStation)\\s+)?v?[0-${ major }]\\.\\d+\\.\\d+\\b`;

/** The word before the version may end the line above, so a comment's `*` or `//` can sit between. */
const HISTORY = new RegExp(
	'@since\\b|@deprecated\\s+v?\\d|' +
		`(?<!\\bbe \\w+ )\\b(?:since|as of|in|until|before|after|earlier|pre-|post-)[\\s*/#]*${ OURS }|` +
		`\\(${ OURS }\\)`,
	'gi'
);

const STILL_TOLD: Listed = {
	'includes/migrations.php': [ 1, 'which installs have no migration version to read' ],
	'includes/my-wordpress/user-footprint.php': [ 1, 'what an active day used to be' ],
	'includes/session.php': [ 1, 'sessions saved without desktops' ],
	'src/auth-recovery/index.ts': [ 1, 'why the page no longer reloads to get a nonce' ],
	'src/iframe-bridge-standalone.ts': [ 1, 'parents that send no window id' ],
	'src/layout/index.ts': [ 1, 'why the helper exists' ],
	'src/native-windows.ts': [ 1, 'where the context is wrapped' ],
	'src/toast.ts': [ 1, 'which bundle has the toast classes' ],
	'src/ui/components/os-tabs/os-tabs.ts': [ 1, 'why a panel has a shadow root' ],
	'src/window/index.ts': [ 1, 'the older attention filter' ],
};

test( 'the sweep found the code and the docs', () => {
	expect( files.length ).toBeGreaterThan( 1000 );
} );

test( 'no comment and no doc tells which version changed something', () => {
	const found = files.flatMap( ( file ): Finding[] => {
		const source = read( file );
		return [ ...source.matchAll( HISTORY ) ]
			.map( ( { index } ) => {
				const line = source.slice( 0, index ).split( '\n' ).length;
				return { file, line, text: source.split( '\n' )[ line - 1 ].trim() };
			} )
			// The index of the migration notes says which version each is for.
			.filter( ( { text } ) => ! text.includes( './migration-' ) );
	} );

	holdTo(
		'STILL_TOLD in tests/vitest/version-history.test.ts',
		STILL_TOLD,
		found,
		'Say what the code does now and leave the version out: git has the history. ' +
			'If plugin authors have to know when it changed, that is a breaking change, and it goes in a `docs/migration-*.md` note.\n' +
			'The rule: AGENTS.md, "No version-history annotations in docs or comments".'
	);
} );
