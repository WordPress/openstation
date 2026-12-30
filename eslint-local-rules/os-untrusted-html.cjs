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
 *   - a literal and a number;
 *   - the result of a shared function that renders, sanitizes or
 *     translates, when it comes from the file that `SHARED` names;
 *   - a text in which `replace()` escapes every character of `ENTITIES`,
 *     or drops all but a few harmless ones;
 *   - a variable of this file, by every value it is given, and an
 *     imported constant, by its name in capitals (`ICON_CLOSE`);
 *   - what is put together from those: a template, a `+`, a ternary, a
 *     mapped list, or a function of this file that returns one.
 *
 * An escaped text is only safe between tags and inside double quotes. In
 * `<a title='${ … }'>` and `<a title=${ … }>` it can still end the
 * attribute, so there only a literal and a number are taken as ours.
 *
 * Everything else is reported, a plain `html: string` parameter
 * included: whoever calls that function decides what is in it.
 */

'use strict';

const { dirname, relative, resolve } = require( 'node:path' );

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
 * The functions whose result is safe to parse, and the file that holds
 * each: the renderer, the icon builder, the sanitizers for SVG and HTML
 * that arrive as such, an escaper, and translations, which are as safe
 * as the text that goes in. Another function under one of these names is
 * not one of them.
 */
const SHARED = {
	renderMarkdown: 'src/markdown',
	osIconSvg: 'src/ui/icons',
	sanitizeIconSvg: 'src/utils',
	sanitizeHtml: 'apps/plugins/parts/html',
	escapeHtml: 'apps/plugins/parts/html',
	__: 'src/i18n',
	_x: 'src/i18n',
	_n: 'src/i18n',
	_nx: 'src/i18n',
	sprintf: 'src/i18n',
};

/** What a text has to lose before it is HTML, or an attribute in double quotes. */
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/** Text that stops in a tag, in the value of an attribute without double quotes. */
const BARE_ATTRIBUTE = /<[^<>]*=\s*(?:'[^']*|[^\s"'<>]*)$/;

/** A pattern that is one list of what to keep: `[^a-z0-9-]`. */
const ALL_BUT = /^\[\^[^\]]+\]$/;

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
				'This becomes HTML through `{{sink}}`. If somebody else wrote it (a note, a chat message, a model answer), it can carry a script. Use `textContent` for text, or `renderMarkdown()` from `src/markdown.ts` when it has formatting, and never write a second renderer. For markup of your own, use the kit\'s `html` template, which escapes what you insert, or escape `&`, `<`, `>` and `"` in this value. The rule: AGENTS.md, "Untrusted text becomes HTML through one renderer".',
			bareAttribute:
				'This becomes HTML through `{{sink}}`, in an attribute without double quotes. An apostrophe or a space in it can end that attribute and start another, even when it is escaped. Put double quotes around the value.',
		},
	},

	create( context ) {
		const { sourceCode } = context;
		const reported = new Set();
		const inBareAttribute = new Set();

		function variableOf( { name }, scope ) {
			return scope && ( scope.set.get( name ) ?? variableOf( { name }, scope.upper ) );
		}

		/** Where this file imports or declares a function; nothing for a global. */
		function definitionOf( callee ) {
			return callee.type === 'Identifier' ? variableOf( callee, sourceCode.getScope( callee ) )?.defs[ 0 ] : undefined;
		}

		/** `src/markdown`, for `../markdown` in a file of `src/notes/` and for that file itself. */
		function moduleOf( path ) {
			return relative( dirname( __dirname ), resolve( dirname( context.filename ), path ) )
				.replaceAll( '\\', '/' )
				.replace( /(\/index)?(\.ts)?$/, '' );
		}

		/** The function of `SHARED` that a call runs, whatever this file calls it. */
		function sharedOf( callee ) {
			const { type, name, node, parent } = definitionOf( callee ) ?? {};
			if ( type === 'ImportBinding' ) {
				const imported = node.imported?.name;
				return SHARED[ imported ] === moduleOf( parent.source.value ) ? imported : undefined;
			}
			return type === 'FunctionName' && SHARED[ name.name ] === moduleOf( context.filename ) ? name.name : undefined;
		}

		/** Whether a call can only give a number, or its digits. */
		function givesNumber( callee ) {
			return callee.type === 'MemberExpression'
				? nameOf( callee ) === 'toFixed'
				: /^(?:Number|parseInt|parseFloat)$/.test( callee.name ) && ! definitionOf( callee );
		}

		/**
		 * Whether a chain of `replace()` escapes a text for HTML. One that
		 * escapes it for a CSS selector is not enough.
		 */
		function escapesHtml( node ) {
			const left = new Set( Object.keys( ENTITIES ) );
			let call = node;
			while ( call?.callee?.type === 'MemberExpression' && nameOf( call.callee ) === 'replace' ) {
				const [ pattern, by ] = call.arguments;
				// Not every match, or something that could be markup again.
				if ( ! pattern?.regex?.flags.includes( 'g' ) || typeof by?.value !== 'string' || /[<>"]/.test( by.value ) ) {
					return false;
				}
				for ( const character of left ) {
					const { regex, value } = pattern;
					const escaped = regex.pattern === character && by.value === ENTITIES[ character ];
					if ( escaped || ( by.value === '' && ALL_BUT.test( regex.pattern ) && character.search( value ) === 0 ) ) {
						left.delete( character );
					}
				}
				call = call.callee.object;
			}
			return ! left.size;
		}

		/** The function a call runs, when this file or this class holds it. */
		function functionOf( callee ) {
			let fn;
			if ( callee.type === 'Identifier' ) {
				const variable = variableOf( callee, sourceCode.getScope( callee ) );
				const [ value, ...others ] = valuesOf( variable );
				fn = variable?.defs[ 0 ]?.type === 'FunctionName' ? variable.defs[ 0 ].node : ! others.length && value;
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

		/** What a template or a `+` puts together, in order: text, and a node for the rest. */
		function piecesOf( node ) {
			switch ( node?.type ) {
				case undefined:
					return [];
				case 'Literal':
					return [ String( node.value ) ];
				case 'TemplateLiteral':
					return node.quasis.flatMap( ( { value }, i ) => [ value.raw, ...piecesOf( node.expressions[ i ] ) ] );
				case 'BinaryExpression':
					return node.operator === '+' ? [ node.left, node.right ].flatMap( piecesOf ) : [ node ];
				default:
					return [ node ];
			}
		}

		/** The parts of a template or a `+` that may be somebody else's text. */
		function foreignPieces( node, seen, bare ) {
			let before = '';
			return piecesOf( node ).flatMap( ( piece ) => {
				const text = typeof piece === 'string';
				const startsBare = ! bare && BARE_ATTRIBUTE.test( before );
				const parts = text ? [] : foreignParts( piece, seen, bare || startsBare );
				before += text ? piece : '-';
				if ( startsBare && parts.length ) {
					inBareAttribute.add( piece );
					return [ piece ];
				}
				return parts;
			} );
		}

		/**
		 * The parts of a value that may be somebody else's text. `seen`
		 * stops a loop. In a `bare` attribute an escaped text is foreign too.
		 */
		function foreignParts( node, seen = [], bare = false ) {
			const among = ( nodes, inside = seen ) => nodes.filter( Boolean ).flatMap( ( one ) => foreignParts( one, inside, bare ) );

			switch ( node.type ) {
				case 'Literal':
				case 'UnaryExpression':
					return [];
				case 'TemplateLiteral':
					return foreignPieces( node, seen, bare );
				case 'BinaryExpression':
					return node.operator === '+' ? foreignPieces( node, seen, bare ) : [];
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
					const shared = sharedOf( callee );
					const fn = functionOf( callee );
					if ( givesNumber( callee ) || seen.includes( fn ) ) {
						return [];
					}
					if ( bare && ( shared || escapesHtml( node ) ) ) {
						return [ node ];
					}
					if ( SHARED[ shared ] === 'src/i18n' ) {
						// `_n( one, many, number )`: the number only chooses.
						return among( shared === 'sprintf' ? args : args.slice( 0, 2 ) );
					}
					if ( shared || escapesHtml( node ) ) {
						return [];
					}
					if ( fn ) {
						return among( returnsOf( fn ), [ ...seen, fn ] );
					}
					// `[ a, b ].join( '' )` and `list.map( … ).join( '' )`.
					const list = nameOf( callee ) === 'join' ? callee.object : undefined;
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
					context.report( { node, messageId: inBareAttribute.has( node ) ? 'bareAttribute' : 'untrusted', data: { sink } } );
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
