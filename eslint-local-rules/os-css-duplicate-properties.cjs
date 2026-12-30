/**
 * Custom ESLint rule: `os-css-duplicate-properties`.
 *
 * Reports a property that is declared twice in the same block. The first
 * one does nothing, and whoever changes it later wonders why.
 *
 * Two different values in consecutive lines are fine. That is how a
 * stylesheet keeps a value for browsers that don't know the second one:
 *
 *     float: right;
 *     float: inline-end;
 */

'use strict';

module.exports = {
	meta: {
		type: 'problem',
		languages: [ 'css/css' ],
		docs: {
			description: 'Disallow declaring a property twice in the same block.',
		},
		schema: [],
		messages: {
			duplicate:
				'"{{property}}" is already declared on line {{line}}, in this same block. Keep one. If the first is there for browsers that do not know the second, put them in consecutive lines.',
		},
	},

	create( context ) {
		const { sourceCode } = context;

		return {
			Block( block ) {
				const seen = new Map();
				block.children.forEach( ( node, index ) => {
					if ( node.type !== 'Declaration' ) {
						return;
					}
					// Custom properties are the only ones where case counts.
					const property = node.property.startsWith( '--' )
						? node.property
						: node.property.toLowerCase();
					const value = sourceCode.getText( node.value );
					const previous = seen.get( property );
					seen.set( property, { node, index, value } );
					if (
						! previous ||
						( previous.index === index - 1 && previous.value !== value )
					) {
						return;
					}
					context.report( {
						loc: node.loc,
						messageId: 'duplicate',
						data: {
							property: node.property,
							line: previous.node.loc.start.line,
						},
					} );
				} );
			},
		};
	},
};
