import wordpress from '@wordpress/eslint-plugin';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig( {
	extends: [
		wordpress.configs[ 'recommended-with-formatting' ],
		tseslint.configs.recommended,
	],
	languageOptions: { globals: globals.browser },
	rules: {
		'@wordpress/dependency-group': 'off',
		'@wordpress/valid-sprintf': 'off',
		'jsdoc/require-jsdoc': 'off',
		'jsdoc/require-param': 'off',
		'jsdoc/require-param-type': 'off',
		'jsdoc/require-returns': 'off',
		'jsdoc/require-returns-type': 'off',
		'no-duplicate-imports': 'off',
		'func-call-spacing': 'off',
		'no-mixed-operators': 'off',
		'no-unused-vars': 'off',
		// A `catch ( err )` that doesn't read `err` is fine.
		'@typescript-eslint/no-unused-vars': [
			'error',
			{
				argsIgnorePattern: '^_',
				varsIgnorePattern: '^_',
				caughtErrors: 'none',
			},
		],
		// `typescript-eslint` dropped its own copy of this rule.
		'no-loss-of-precision': 'error',
		'no-restricted-syntax': [
			'error',
			{
				selector: 'CallExpression[callee.name="fetch"]',
				message: 'Use wp.os.fetch so OpenStation can track the request.',
			},
			{
				selector:
					'CallExpression[callee.object.name="window"][callee.property.name=/^(confirm|alert|prompt)$/]',
				message: 'Use a OpenStation dialog or status surface.',
			},
		],
	},
} );
