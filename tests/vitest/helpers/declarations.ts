/**
 * The hand-written styles, one declaration at a time.
 *
 * The guards that hold them to the rules in AGENTS.md all ask about a
 * declaration: which rule it sits in, what it says once the comments are
 * gone, and on which line, so that a failure can say where to look. One
 * small reader answers that for the `.css` files and for the
 * `.styles.ts` modules, whose templates hold the same CSS.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

export const ROOT = resolve( __dirname, '../../..' );

export interface Declaration {
	/** Path from the root of the repository. */
	file: string;
	line: number;
	/** The rule's selector. The media query around it is left out. */
	selector: string;
	property: string;
	value: string;
}

/** Blanks text out and keeps its line breaks, so that lines still count. */
const blank = ( text: string ): string => text.replace( /[^\n]/g, ' ' );

/** A module's templates where they stand, with the code around them blanked. */
const templatesOf = ( source: string ): string =>
	source
		.replace( /^\s*\/\/.*$/gm, blank )
		.split( '`' )
		.map( ( text, i ) =>
			i % 2 ? text.replace( /\$\{[^}]*\}/g, blank ) : blank( text )
		)
		.join( ' ' );

/** Every declaration in a stylesheet or a style module, custom properties included. */
export function readDeclarations( file: string ): Declaration[] {
	const source = readFileSync( resolve( ROOT, file ), 'utf8' ).replace( /\/\*[\s\S]*?\*\//g, blank );
	const css = file.endsWith( '.ts' ) ? templatesOf( source ) : source;
	const found: Declaration[] = [];
	const blocks: string[] = [];
	let start = 0;
	let line = 1;
	let lineAt = 0;
	let depth = 0;
	let quote = '';

	for ( let i = 0; i < css.length; i++ ) {
		const char = css[ i ];
		if ( quote ) {
			if ( char === '\\' ) {
				i++;
			} else if ( char === quote ) {
				quote = '';
			}
		} else if ( char === '"' || char === "'" ) {
			quote = char;
		} else if ( char === '(' ) {
			depth++;
		} else if ( char === ')' ) {
			depth--;
		} else if ( depth === 0 && char === '{' ) {
			blocks.push( css.slice( start, i ).replace( /\s+/g, ' ' ).trim() );
			start = i + 1;
		} else if ( depth === 0 && ( char === ';' || char === '}' ) ) {
			const text = css.slice( start, i );
			const match = /^\s*(-{0,2}[a-z][\w-]*|--[\w-]+)\s*:([\s\S]*)$/i.exec( text );
			if ( match && blocks.length ) {
				const at = start + text.search( /\S/ );
				line += css.slice( lineAt, at ).split( '\n' ).length - 1;
				lineAt = at;
				found.push( {
					file,
					line,
					selector: blocks
						.filter( ( block ) => ! /^@(?:media|supports|container|layer)\b/.test( block ) )
						.join( ' ' ),
					property: match[ 1 ],
					value: match[ 2 ].replace( /\s+/g, ' ' ).trim(),
				} );
			}
			start = i + 1;
			if ( char === '}' ) {
				blocks.pop();
			}
		}
	}
	return found;
}

/** The stylesheets and style modules under a folder, as paths from the root. */
export const styleFiles = ( folder: string ): string[] =>
	readdirSync( resolve( ROOT, folder ), { recursive: true, encoding: 'utf8' } )
		.filter( ( file ) => /\.(?:css|styles\.ts)$/.test( file ) )
		.map( ( file ) => `${ folder }/${ file }` )
		.sort();
