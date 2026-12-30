/**
 * Exceptions with a number, for the guards that read the source.
 *
 * Some files still break a rule that a guard holds everyone else to.
 * The guard lists them, with how many times they do it and what for.
 * The number is exact: one more fails, and so does one fewer, so that a
 * list can only get shorter.
 */
import { expect } from 'vitest';

/** What a guard found, and where. */
export interface Finding {
	/** Path from the root of the repository. */
	file: string;
	line: number;
	text: string;
}

export type Listed = Readonly< Record< string, readonly [ allowed: number, what: string ] > >;

/**
 * Fails when a file has more findings than its row allows, or fewer.
 *
 * @param list   The list's name and file, for the message.
 * @param rows   The list.
 * @param found  Everything the guard found.
 * @param advice What to do instead, and where the rule is written.
 */
export function holdTo( list: string, rows: Listed, found: readonly Finding[], advice: string ): void {
	const added: string[] = [];
	const gone: string[] = [];
	for ( const file of new Set( [ ...Object.keys( rows ), ...found.map( ( one ) => one.file ) ] ) ) {
		const here = found.filter( ( one ) => one.file === file );
		const allowed = rows[ file ]?.[ 0 ] ?? 0;
		if ( here.length > allowed ) {
			added.push(
				[
					`${ file } has ${ here.length }, and ${ list } allows ${ allowed }:`,
					...here.map( ( { line, text } ) => `${ file }:${ line }  ${ text }` ),
				].join( '\n    ' )
			);
		} else if ( here.length < allowed ) {
			gone.push(
				`${ file } has ${ here.length }, and ${ list } still allows ${ allowed }. ` +
					'Lower the number, or drop the row at zero, so that the old one cannot come back.'
			);
		}
	}
	const problems = [ ...added, ...( added.length ? [ advice ] : [] ), ...gone ];
	if ( problems.length ) {
		expect.fail( `\n\n${ problems.join( '\n\n' ) }\n` );
	}
}
