/**
 * Custom ESLint rule: `os-untrusted-html`.
 *
 * Text somebody else wrote (a note, a chat message, a model answer)
 * becomes HTML through one renderer, `renderMarkdown()`, or stays text
 * through `textContent`. This rule looks at every place that writes a
 * string into the page as HTML and reports the parts it cannot tell are
 * ours.
 *
 * It has no types and reads one file at a time. What it takes as ours:
 *
 *   - a literal, a number, and a translated string;
 *   - the result of a function that renders, sanitizes or escapes, by its
 *     name; one of this file that says it escapes also has to do it;
 *   - a variable of this file, by every value it is given, and an
 *     imported constant, by its name in capitals (`ICON_CLOSE`);
 *   - what is put together from those: a template, a `+`, a ternary, a
 *     mapped list, or a function of this file that returns one.
 *
 * Everything else is reported, a plain `html: string` parameter
 * included: whoever calls that function decides what is in it.
 */

'use strict';

/** Properties that parse what they are given as HTML. */
const HTML_PROPERTIES = new Set( [ 'innerHTML', 'outerHTML', 'srcdoc' ] );

/** Methods that do, with the position of the HTML among their arguments. */
const HTML_METHODS = new Map( [
	[ 'insertAdjacentHTML', 1 ],
	[ 'createContextualFragment', 0 ],
	[ 'setHTMLUnsafe', 0 ],
] );

/** What a template leaves open when it is about to set one of the properties. */
const HTML_BINDING = /\.(innerHTML|outerHTML|srcdoc)=["']?$/;

/**
 * Functions whose result is safe to parse: the renderer, the icon
 * builder, the sanitizers for HTML and SVG that arrive as such,
 * translations, and what can only give a number. A file that keeps a
 * function of its own under one of these names, without exporting it,
 * has that one looked into.
 */
const SAFE_FUNCTION =
	/^(?:renderMarkdown|osIconSvg|sanitizeHtml|sanitizeIconSvg|__|_x|_n|_nx|Number|parseInt|parseFloat|toFixed)$/;

/** An `escapeHtml()` by any of its names. `CSS.escape()` is not one. */
const ESCAPER = /^_?(?:esc|esc(?:ape)?(?:Html|HTML|Attr))$/;

/**
 * How one of this file shows that it is for HTML: it writes an entity, or
 * drops every character it doesn't list. One for a CSS selector does neither.
 */
const ESCAPES_HTML = /&lt;|\[\^/;

const CONSTANT = /^[A-Z][A-Z0-9_]*$/;

/** `escapeHtml` out of `escapeHtml`, `this.escapeHtml` and `text.escapeHtml`. */
function nameOf( node ) {
	if ( node?.type === 'MemberExpression' ) {
		return node.computed ? node.property.value : nameOf( node.property );
	}
	return node?.name;
}

module.exports = {
	meta: {
		type: 'problem',
		docs: {
			description: 'Disallow turning a string into HTML unless it can only be ours.',
		},
		schema: [],
		messages: {
			untrusted:
				'This becomes HTML through `{{sink}}`. If somebody else wrote it (a note, a chat message, a model answer), it can carry a script. Use `textContent` for text, or `renderMarkdown()` from `src/markdown.ts` when it has formatting, and never write a second renderer. For markup of your own, use the kit\'s `html` template, which escapes what you insert, or wrap this value in `escapeHtml()`. The rule: AGENTS.md, "Untrusted text becomes HTML through one renderer".',
		},
	},

	create( context ) {
		const { sourceCode } = context;
		const reported = new Set();

		function variableOf( { name }, scope ) {
			return scope && ( scope.set.get( name ) ?? variableOf( { name }, scope.upper ) );
		}

		/** The function a call runs, when this file or this class holds it. */
		function functionOf( callee ) {
			let fn;
			if ( callee.type === 'Identifier' ) {
				const definition = variableOf( callee, sourceCode.getScope( callee ) )?.defs[ 0 ]?.node;
				fn = definition?.init ?? definition;
			} else if ( callee.object?.type === 'ThisExpression' ) {
				fn = sourceCode
					.getAncestors( callee )
					.findLast( ( { type } ) => type === 'ClassBody' )
					?.body.find( ( { key } ) => key && nameOf( key ) === nameOf( callee ) )?.value;
			}
			return /Function/.test( fn?.type ) && fn.body ? fn : undefined;
		}

		/** What a function gives back, whichever way it goes. */
		function returnsOf( fn ) {
			if ( fn.body.type !== 'BlockStatement' ) {
				return [ fn.body ];
			}
			const found = [];
			const visit = ( node ) => {
				if ( node.type === 'ReturnStatement' && node.argument ) {
					found.push( node.argument );
				} else if ( ! /Function/.test( node.type ) ) {
					for ( const key of sourceCode.visitorKeys[ node.type ] ) {
						[ node[ key ] ].flat().filter( Boolean ).forEach( visit );
					}
				}
			};
			visit( fn.body );
			return found;
		}

		/** Every value a variable of this file is given; nothing for a name from elsewhere. */
		function valuesOf( variable ) {
			return variable?.defs[ 0 ]?.type === 'Variable'
				? variable.references.map( ( { writeExpr } ) => writeExpr ).filter( Boolean )
				: [];
		}

		/** Whether a name says enough: an imported constant, or the index of a `map()`. */
		function isOursByName( variable ) {
			const [ { type, name, node } = {} ] = variable?.defs ?? [];
			return type === 'ImportBinding'
				? CONSTANT.test( name.name )
				: type === 'Parameter' && node.params[ 1 ] === name && nameOf( node.parent.callee ) === 'map';
		}

		/** The parts of a value that may be somebody else's text. `seen` stops a loop. */
		function foreignParts( node, seen = [] ) {
			const among = ( nodes, inside = seen ) => nodes.filter( Boolean ).flatMap( ( one ) => foreignParts( one, inside ) );

			switch ( node.type ) {
				case 'Literal':
				case 'UnaryExpression':
					return [];
				case 'TemplateLiteral':
					return among( node.expressions );
				case 'BinaryExpression':
					return node.operator === '+' ? among( [ node.left, node.right ] ) : [];
				case 'LogicalExpression':
					// `note.text && row`: the left side only comes through empty.
					return among( node.operator === '&&' ? [ node.right ] : [ node.left, node.right ] );
				case 'ConditionalExpression':
					return among( [ node.consequent, node.alternate ] );
				case 'TSAsExpression':
				case 'TSNonNullExpression':
				case 'TSSatisfiesExpression':
				case 'ChainExpression':
					return among( [ node.expression ] );
				case 'ObjectExpression':
					return among( node.properties.map( ( { value, argument } ) => value ?? argument ) );
				case 'MemberExpression': {
					if ( nameOf( node ) === 'length' ) {
						return [];
					}
					// `ICONS.close` and `ICONS[ name ]`: all that `ICONS` holds, if this file fills it.
					const { object } = node;
					if ( ! CONSTANT.test( nameOf( object ) ) ) {
						return [ node ];
					}
					return object.type === 'Identifier' ? among( [ object ] ) : [];
				}
				case 'Identifier': {
					const variable = variableOf( node, sourceCode.getScope( node ) );
					if ( seen.includes( variable ) || isOursByName( variable ) ) {
						return [];
					}
					const values = valuesOf( variable );
					return values.length ? among( values, [ ...seen, variable ] ) : [ node ];
				}
				case 'CallExpression': {
					const { callee, arguments: args } = node;
					const name = nameOf( callee );
					const fn = functionOf( callee );
					const escapes = ESCAPER.test( name ) && ( ! fn || ESCAPES_HTML.test( sourceCode.getText( fn ) ) );
					const shared = ! fn || fn.parent.type === 'ExportNamedDeclaration';
					if ( escapes || ( shared && SAFE_FUNCTION.test( name ) ) || seen.includes( fn ) ) {
						return [];
					}
					if ( fn ) {
						return among( returnsOf( fn ), [ ...seen, fn ] );
					}
					if ( name === 'sprintf' ) {
						return among( args );
					}
					// `[ a, b ].join( '' )` and `list.map( … ).join( '' )`.
					const list = name === 'join' ? callee.object : undefined;
					const [ mapper ] = nameOf( list?.callee ) === 'map' ? list.arguments : [];
					if ( list?.type === 'ArrayExpression' ) {
						return among( [ ...list.elements, ...args ] );
					}
					return /Function/.test( mapper?.type ) ? among( [ ...returnsOf( mapper ), ...args ] ) : [ node ];
				}
				default:
					return [ node ];
			}
		}

		function check( sink, value ) {
			for ( const node of value ? foreignParts( value ) : [] ) {
				// Two sinks can share a helper.
				if ( ! reported.has( node ) ) {
					reported.add( node );
					context.report( { node, messageId: 'untrusted', data: { sink } } );
				}
			}
		}

		return {
			AssignmentExpression( { left, right } ) {
				if ( left.type === 'MemberExpression' && HTML_PROPERTIES.has( nameOf( left ) ) ) {
					check( nameOf( left ), right );
				}
			},

			CallExpression( { callee, arguments: args } ) {
				if ( callee.type !== 'MemberExpression' ) {
					return;
				}
				const method = nameOf( callee );
				if ( HTML_METHODS.has( method ) ) {
					check( `${ method }()`, args[ HTML_METHODS.get( method ) ] );
				}
				if ( /^write(?:ln)?$/.test( method ) && nameOf( callee.object ) === 'document' ) {
					args.forEach( ( arg ) => check( `document.${ method }()`, arg ) );
				}
			},

			// html`<div .innerHTML=${ value }>`
			TaggedTemplateExpression( { quasi } ) {
				quasi.expressions.forEach( ( value, i ) => {
					const binding = HTML_BINDING.exec( quasi.quasis[ i ].value.raw );
					if ( binding ) {
						check( binding[ 1 ], value );
					}
				} );
			},
		};
	},
};
