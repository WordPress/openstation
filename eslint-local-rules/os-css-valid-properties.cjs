/**
 * Custom ESLint rule: `os-css-valid-properties`.
 *
 * Reports a property that does not exist, and a value that its property
 * does not take. `css/no-invalid-properties` does the same, but it cuts a
 * value apart at each `var()` with a regular expression. That breaks on
 * how the stylesheets here read tokens: of
 *
 *     width: var( --size, calc( var( --icon, 20px ) * 0.8 ) );
 *
 * it checks `20px ) * 0.8`, and reports it. This rule puts the whole value
 * together first. Once https://github.com/eslint/css/issues/623 is fixed,
 * use the official rule and delete this one.
 */

'use strict';

/**
 * Writes a value in the place of every `var()` and `env()`: the fallback in
 * the call or, without one, what the stylesheet declares for that name. The
 * fallback goes first because nothing else would ever look at it.
 *
 * Returns null when a name has neither, so nobody can tell what the value is.
 */
function substitute( text, declared, depth = 0 ) {
	const call = /\b(?:var|env)\(/i.exec( text );
	if ( ! call ) {
		return text;
	}
	// The limit is for tokens that are declared in terms of each other.
	if ( depth > 20 ) {
		return null;
	}

	const start = call.index + call[ 0 ].length;
	let end = start;
	let comma = -1;
	for ( let open = 1; end < text.length; end++ ) {
		if ( text[ end ] === '(' ) {
			open++;
		} else if ( text[ end ] === ')' && --open === 0 ) {
			break;
		} else if ( text[ end ] === ',' && open === 1 && comma < 0 ) {
			comma = end;
		}
	}

	const value =
		comma < 0
			? declared.get( text.slice( start, end ).trim() )
			: text.slice( comma + 1, end );
	if ( value === undefined ) {
		return null;
	}

	// The spaces keep `var( --a )var( --b )` two values.
	return substitute(
		`${ text.slice( 0, call.index ) } ${ value } ${ text.slice( end + 1 ) }`,
		declared,
		depth + 1
	);
}

module.exports = {
	meta: {
		type: 'problem',
		languages: [ 'css/css' ],
		docs: {
			description:
				'Disallow properties that do not exist and values that their property does not take.',
		},
		schema: [],
		messages: {
			unknownProperty: 'There is no property called "{{property}}".',
			invalidValue:
				'"{{property}}" does not take the value "{{value}}". It expects {{syntax}}.',
		},
	},

	create( context ) {
		const { sourceCode } = context;
		const declared = new Map();
		const declarations = [];

		return {
			'Rule > Block Declaration'( node ) {
				const value = sourceCode
					.getText( node.value )
					.replace( /\/\*[\s\S]*?\*\//g, ' ' );
				if ( node.property.startsWith( '--' ) ) {
					declared.set( node.property, value );
				} else {
					declarations.push( [ node, value ] );
				}
			},

			// At the end, because a token can be declared after its first use.
			'StyleSheet:exit'() {
				for ( const [ node, text ] of declarations ) {
					// Every property takes `initial`, so with a value that nobody
					// can tell, the property's name is still checked.
					const value = substitute( text, declared )?.trim() || 'initial';
					const { error } = sourceCode.lexer.matchProperty(
						node.property,
						value
					);
					if ( ! error ) {
						continue;
					}
					context.report( {
						loc: node.loc,
						messageId: error.syntax ? 'invalidValue' : 'unknownProperty',
						data: {
							property: node.property,
							value: value.replace( /\s+/g, ' ' ),
							syntax: error.syntax,
						},
					} );
				}
			},
		};
	},
};
