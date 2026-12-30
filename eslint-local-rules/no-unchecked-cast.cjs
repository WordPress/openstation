/**
 * Custom ESLint rule: `no-unchecked-cast`.
 *
 * The compiler checks `x as T`. It refuses the cast when the two types
 * have nothing in common. A cast of a cast (`x as unknown as T`) gets
 * around that check, and so does `x as never`. After one of them, a
 * renamed property or a wrong argument is an error that nobody sees until
 * the code runs.
 *
 * `any` does the same, and `@typescript-eslint/no-explicit-any` refuses
 * it. "Casts" in `docs/DEVELOPMENT.md` says what to write instead.
 */

'use strict';

const CASTS = [ 'TSAsExpression', 'TSTypeAssertion' ];

module.exports = {
	meta: {
		type: 'problem',
		docs: {
			description: 'Refuse a cast that the compiler cannot check.',
		},
		schema: [],
		messages: {
			uncheckedCast:
				'The compiler cannot check this cast, so it hides a renamed property or a wrong argument. Give the value its type: declare the global, write `x as typeof x & { … }` for a property that the type lacks, or check data that comes from outside. If none of them fits, give the reason: `// eslint-disable-next-line local-rules/no-unchecked-cast -- <reason>`.',
		},
	},

	create( context ) {
		// A test may hand over a fake.
		if ( context.filename.endsWith( '.test.ts' ) ) {
			return {};
		}

		const check = ( node ) => {
			if (
				CASTS.includes( node.expression.type ) ||
				node.typeAnnotation.type === 'TSNeverKeyword'
			) {
				context.report( { node, messageId: 'uncheckedCast' } );
			}
		};

		return { TSAsExpression: check, TSTypeAssertion: check };
	},
};
