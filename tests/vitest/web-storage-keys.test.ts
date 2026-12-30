/**
 * Every key the plugin writes to web storage, compared with
 * docs/data-model.md in both directions.
 *
 * Browsers have data under these keys. A renamed one does not throw: the
 * code finds nothing there and starts over, and the user's widgets are
 * back where they were on the first day.
 *
 * TypeScript's own compiler reads the keys, because one can be a constant
 * of another file, have an id in it, or come from a function. `*` stands
 * for the part only the browser knows. The page writes it as `{user_id}`.
 *
 * What the server stores is in tests/phpunit/tests/storedNames.php.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, test } from 'vitest';

const ROOT = join( __dirname, '../..' );

const { config } = ts.readConfigFile( join( ROOT, 'tsconfig.json' ), ts.sys.readFile );
const { fileNames, options } = ts.parseJsonConfigFileContent( config, ts.sys, ROOT );
const sources = fileNames.filter( ( file ) => ! file.endsWith( '.test.ts' ) );
// Only the plugin's own symbols matter, so the libraries stay out.
const program = ts.createProgram( sources, { ...options, noLib: true, types: [] } );
const checker = program.getTypeChecker();

/** Every node of a kind in a tree. */
function all< T extends ts.Node >( tree: ts.Node, is: ( node: ts.Node ) => node is T ): T[] {
	const found: T[] = is( tree ) ? [ tree ] : [];
	ts.forEachChild( tree, ( child ) => {
		found.push( ...all( child, is ) );
	} );
	return found;
}

/** The calls of a function or a method, wherever they are. */
function callsOf( name: string ): ts.CallExpression[] {
	return sources
		.map( ( file ) => program.getSourceFile( file )! )
		.filter( ( file ) => file.text.includes( name ) )
		.flatMap( ( file ) => all( file, ts.isCallExpression ) )
		.filter( ( { expression } ) => ( ts.isPropertyAccessExpression( expression ) ? expression.name : expression ).getText() === name );
}

/** Where a name is declared. */
function declarationOf( name: ts.Node ): ts.Declaration | undefined {
	const symbol = checker.getSymbolAtLocation( name );
	const imported = symbol && symbol.flags & ts.SymbolFlags.Alias;
	return ( imported ? checker.getAliasedSymbol( symbol ) : symbol )?.valueDeclaration;
}

/**
 * Where an expression has its value from: the initial value of a
 * variable, the returns of a function, the callers for a parameter.
 */
function sourcesOf( node: ts.Expression ): ts.Expression[] {
	const declaration = declarationOf( ts.isCallExpression( node ) ? node.expression : node );
	if ( ! declaration ) {
		return [];
	}
	if ( ts.isVariableDeclaration( declaration ) && declaration.initializer ) {
		return [ declaration.initializer ];
	}
	if ( ts.isFunctionDeclaration( declaration ) ) {
		return all( declaration, ts.isReturnStatement ).flatMap( ( { expression } ) => expression ?? [] );
	}
	if ( ts.isParameter( declaration ) && ts.isFunctionDeclaration( declaration.parent ) ) {
		const { name, parameters } = declaration.parent;
		return callsOf( name!.text ).flatMap( ( call ) => call.arguments[ parameters.indexOf( declaration ) ] ?? [] );
	}
	return [];
}

/** What an expression says, with `*` for what only the browser knows. */
function textOf( node: ts.Expression ): string {
	if ( ts.isStringLiteralLike( node ) ) {
		return node.text;
	}
	if ( ts.isTemplateExpression( node ) ) {
		return node.head.text + node.templateSpans.map( ( { expression, literal } ) => textOf( expression ) + literal.text ).join( '' );
	}
	if ( ts.isBinaryExpression( node ) && node.operatorToken.kind === ts.SyntaxKind.PlusToken ) {
		return textOf( node.left ) + textOf( node.right );
	}
	const declaration = declarationOf( node );
	return declaration && ts.isVariableDeclaration( declaration ) && declaration.initializer ? textOf( declaration.initializer ) : '*';
}

/** Every value an expression can have. */
function valuesOf( node: ts.Expression, seen: ts.Expression[] = [] ): string[] {
	if ( seen.includes( node ) ) {
		return [];
	}
	const values = sourcesOf( node ).flatMap( ( source ) => valuesOf( source, [ ...seen, node ] ) );
	return values.length ? values : [ textOf( node ).replace( /\*+/g, '*' ) ];
}

test( 'the page and the code have the same keys', () => {
	const written = [ ...new Set( callsOf( 'setItem' ).flatMap( ( call ) => valuesOf( call.arguments[ 0 ] ) ) ) ];
	const [ , section = '' ] = readFileSync( join( ROOT, 'docs/data-model.md' ), 'utf8' ).split( /^## Browser storage$/m );
	const documented = [ ...section.split( /^## /m )[ 0 ].matchAll( /^\| (`[^|]+)\|/gm ) ]
		.flatMap( ( [ , cell ] ) => [ ...cell.matchAll( /`([^`]+)`/g ) ] )
		.map( ( [ , key ] ) => key.replace( /\{\w+\}/g, '*' ) );

	expect(
		{
			'only on the page': documented.filter( ( key ) => ! written.includes( key ) ),
			'only in the code': written.filter( ( key ) => ! documented.includes( key ) ),
		},
		'Browsers have data under the keys in docs/data-model.md, "Browser storage". ' +
			'Only on the page: put the old key back, or read it once more and move what it holds. ' +
			'Only in the code: add a new key to the page. A lone `*` is a key this test cannot read: write it out where it is used.',
	).toEqual( { 'only on the page': [], 'only in the code': [] } );
}, 20_000 );
