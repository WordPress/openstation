/**
 * ESLint configuration for everything in this repository.
 *
 * `npm run lint` reads every JavaScript, TypeScript and CSS file, and the
 * scripts and styles inside HTML files. A new file is read without being
 * listed anywhere. What is left out is named in the first two blocks: what
 * git ignores, and the few committed files that nobody writes by hand.
 *
 * What the plugin itself is made of (`src/` and `apps/`) follows the house
 * rules. Their baseline is WordPress's first-party rule set,
 * `@wordpress/eslint-plugin`, the same package Calypso uses (Calypso layers
 * its own overrides on top of it). That gives us WP coding-standard
 * alignment (tabs, snake_case vs camelCase, hook-namespacing, dependency
 * groups) with sane modern-JS hygiene out of the box. Then we add TypeScript
 * on top via `typescript-eslint` so the same config covers .ts files.
 *
 * Tests, scripts and the other extensions get the recommended rules, which
 * look for mistakes and leave style alone.
 *
 * The script names this file (`-c`) because ESLint otherwise takes the
 * nearest `eslint.config.mjs` for each file. An extension with its own would
 * then lose every rule below that its own does not repeat.
 */
import { join } from 'node:path';

import css from '@eslint/css';
import js from '@eslint/js';
import wordpress from '@wordpress/eslint-plugin';
import { defineConfig, globalIgnores, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

import inlineCode from './eslint-local-rules/inline-code.cjs';
import localRules from './eslint-local-rules/index.js';
import feedBuddy from './extensions/desktop-mode-feed-buddy/eslint.config.mjs';
import electronAdapter from './extensions/openstation-electron-adapter/eslint.config.mjs';

const FEED_BUDDY = 'extensions/desktop-mode-feed-buddy';
const ELECTRON_ADAPTER = 'extensions/openstation-electron-adapter';
const POPUP_SIEGE = 'extensions/desktop-mode-popup-siege';

const SCRIPTS = '**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}';
const PLUGIN = [ 'src/**/*.{js,ts}', 'apps/**/*.{js,ts}' ];
// The plugin, and the code of two extensions that have rules of their own.
const WITH_OWN_RULES = [
	...PLUGIN,
	`${ FEED_BUDDY }/src/**/*.ts`,
	`${ ELECTRON_ADAPTER }/{src,app/src,tests}/**/*.ts`,
];
// What a page loads as it is, without a build.
const PAGE_SCRIPTS = [
	'assets/js/*.js',
	'extensions/openstation-beta/assets/*.js',
	'**/*.html/*.{js,mjs}',
];

// A leading `_` says that a name is unused on purpose, and a `catch ( err )`
// that doesn't read `err` is fine.
const UNUSED_VARS = [
	'error',
	{
		argsIgnorePattern: '^_',
		varsIgnorePattern: '^_',
		caughtErrors: 'none',
	},
];

export default defineConfig( [
	includeIgnoreFile(
		[ '.gitignore', `${ ELECTRON_ADAPTER }/.gitignore` ].map( ( file ) =>
			join( import.meta.dirname, file )
		),
		{ gitignoreResolution: true }
	),
	globalIgnores( [
		// PixiJS, copied from its package.
		'assets/vendor/',
		// Build output that these extensions commit.
		'extensions/mio-js/dist/',
		`${ POPUP_SIEGE }/games/*/assets/popup-siege-runtime-*.js`,
		`${ FEED_BUDDY }/assets/js/`,
		`${ ELECTRON_ADAPTER }/assets/js/`,
	] ),
	{
		// The parser wants to know the project's folder when a configuration
		// imports others, as this one does below.
		files: [ SCRIPTS ],
		languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } },
	},
	{
		files: PLUGIN,
		extends: [
			wordpress.configs[ 'recommended-with-formatting' ],
			tseslint.configs.recommended,
		],
		plugins: { 'local-rules': { rules: localRules } },
		languageOptions: { globals: globals.browser },
		rules: {
			// TS already checks types; JSDoc @param types are redundant
			// noise in a TypeScript-first codebase.
			'jsdoc/require-param-type': 'off',
			'jsdoc/require-returns-type': 'off',
			'jsdoc/no-undefined-types': 'off',
			// Public APIs are typed. Requiring a JSDoc block on every
			// internal helper creates churn without catching bugs.
			'jsdoc/require-jsdoc': 'off',
			'jsdoc/require-param': 'off',
			'jsdoc/require-returns': 'off',
			// @wordpress/* ships with @wordpress/dependency-group which is
			// meant for Gutenberg-style import ordering. We're a plugin
			// shell with no @wordpress/* runtime deps — turn it off.
			'@wordpress/dependency-group': 'off',
			// We deliberately use `console.warn` / `console.error` for
			// plugin-author diagnostics in hot paths (hooks registry, REST
			// failures). Keep those; silence the default no-console.
			'no-console': [ 'error', { allow: [ 'warn', 'error', 'info' ] } ],
			// camelCase mismatches: a lot of our code interfaces with
			// PHP-generated configs (currentPage, pluginUrl, defaultWindow)
			// that serialize to camelCase already — the rule isn't useful
			// here but WP's recommended flags e.g. REST response fields
			// like `source_url` and `wp_desktop_portal`. Allow snake_case
			// from known outside sources (REST payloads, URL params).
			camelcase: [
				'error',
				{
					allow: [
						'^_wp',
						'^wp_',
						'^source_url$',
						'^media_details$',
						'^alt_text$',
						'^post_type$',
						'^per_page$',
						'^rendered$',
					],
					properties: 'never',
					ignoreDestructuring: true,
				},
			],
			// @typescript-eslint/no-unused-vars supersedes the base rule.
			'no-unused-vars': 'off',
			'@typescript-eslint/no-unused-vars': UNUSED_VARS,
			// `typescript-eslint` dropped its own copy of this rule.
			'no-loss-of-precision': 'error',
			// Comments name `@font-face` and `@click` as plain text, and
			// one-line comments end in `@internal`.
			'jsdoc/escape-inline-tags': 'off',
			// We store strings like `wp-desktop.window.opened` as hook IDs;
			// @wordpress/valid-sprintf fires false positives on them.
			'@wordpress/valid-sprintf': 'off',
			// It reports every translated string that shares a template
			// with an icon, markup or a ` · ` separator, which is most of
			// what we join: no sentence is split between translators.
			'@wordpress/i18n-no-concatenation': 'off',
			// The code has math-heavy paths (scene physics, dock geometry,
			// window-manager cascade) where `a * b + c` is standard-precedence
			// math, not ambiguous. Parenthesizing every intermediate op adds
			// noise without clarity — keep operator precedence implicit and
			// trust the reader knows multiplication binds tighter than
			// addition.
			'no-mixed-operators': 'off',
			// The WP/ESLint indent rule was tuned for JSX — it has special
			// handling for JSXElement / JSXExpressionContainer nodes so
			// ternaries indented deeper inside `prop={ cond ? x : y }` read
			// naturally. We use tagged-template DSLs (`html\`...\``) instead,
			// and the rule has no equivalent awareness there: ternaries
			// inside `${...}` get flattened against the enclosing block and
			// lose their visual alignment with the surrounding template. Opt
			// out inside template literals so the author's visual indent is
			// preserved; everything outside templates is still checked.
			indent: [ 'error', 'tab', {
				ignoredNodes: [ 'TemplateLiteral *' ],
				SwitchCase: 1,
			} ],
			// Steer authors away from raw browser globals that bypass
			// the framework. Use `wp.os.fetch` / `trackedFetch`
			// instead of `fetch()` so requests feed the loading
			// spinner + activity bus. Use `wp.os.confirm` /
			// `osConfirm()` instead of `window.confirm()` /
			// `window.prompt()` / `window.alert()` so prompts use
			// `<os-confirm-dialog>` and match the rest of the desktop
			// visually. Sites that genuinely need the raw global —
			// service worker, the framework wrapper itself, last-resort
			// fallbacks — can opt out with an inline `eslint-disable`.
			// `no-duplicate-imports` (the ESLint core rule) is supposed
			// to allow side-effect imports alongside named imports from
			// the same source, but v8.x flags
			//   import '../ui/components/os-foo/os-foo';
			//   import type { OsFoo } from '../ui/components/os-foo/os-foo';
			// as a duplicate — which is exactly the shape our component
			// registration pattern needs (side-effect to trigger
			// `defineComponent`, plus `import type` for the type
			// surface). `@typescript-eslint`'s replacement
			// (`import/no-duplicates` with `prefer-inline`) isn't on the
			// dep tree, so we just turn the rule off rather than carry
			// disable comments on every component leaf-import block.
			'no-duplicate-imports': 'off',
			// `x as unknown as T` hides as much as `any`, which the
			// recommended set refuses already.
			'local-rules/no-unchecked-cast': 'error',
			// Local rule — fails when a module calls
			// `document.createElement( 'os-foo' )` without also
			// side-effect-importing `'…/ui/components/os-foo/os-foo'`.
			// Catches the regression class that broke posts / pages /
			// users / plugins / comments / recycle-bin: a secondary
			// bundle does `import { OsFoo } from '…'` purely for the
			// TS type, the build elides the import, the
			// `defineComponent( 'os-foo', OsFoo )` side-effect never
			// runs, and `<os-foo>` renders as an inert un-upgraded
			// custom element. See the rule source for details.
			'local-rules/os-component-registration': 'error',
			// A nudge, not a gate: past 1,000 lines a file gets one warning
			// suggesting a split toward the 300–600-line comfort zone. The
			// PHP twin is the `OpenStation.Files.FileLength` sniff.
			'local-rules/os-file-length': [ 'warn', { max: 1000, idealMin: 300, idealMax: 600 } ],
			// `eslint-suppressions.json` counts the places that still
			// break these two, so that the number can only go down.
			'local-rules/os-no-raw-controls': 'error',
			'local-rules/os-untrusted-html': 'error',
			'no-restricted-syntax': [
				'error',
				{
					selector: 'CallExpression[callee.name="fetch"]',
					message:
						'Use the framework fetch (`wp.os.fetch` or the `trackedFetch` helper from `src/tracked-fetch.ts`) so the request feeds the loading spinner + activity bus. If you really need the raw global, opt out with `// eslint-disable-next-line no-restricted-syntax` and a comment explaining why.',
				},
				{
					selector: 'MemberExpression[object.name="window"][property.name="fetch"]',
					message:
						'Use `wp.os.fetch` / `trackedFetch` instead of `window.fetch` so the request feeds the loading spinner + activity bus.',
				},
				{
					selector: 'CallExpression[callee.object.name="window"][callee.property.name="confirm"]',
					message:
						'Use `wp.os.confirm` (or `osConfirm()`) — the framework `<os-confirm-dialog>` — instead of `window.confirm()` so the prompt matches the rest of the desktop visually.',
				},
				{
					selector: 'CallExpression[callee.object.name="window"][callee.property.name="alert"]',
					message:
						'Use a toast (`wp.os.toasts`) or `wp.os.confirm` instead of `window.alert()` so users get framework-styled feedback.',
				},
				{
					selector: 'CallExpression[callee.object.name="window"][callee.property.name="prompt"]',
					message:
						'Build a small `<os-confirm-dialog>`-style modal with a `<os-text-field>` instead of `window.prompt()`.',
				},
			],
		},
	},
	{
		// Node runs all of it, except what a page loads as it is.
		files: [ SCRIPTS ],
		ignores: [ ...WITH_OWN_RULES, ...PAGE_SCRIPTS ],
		languageOptions: { globals: globals.node },
	},
	{
		basePath: FEED_BUDDY,
		files: [ 'src/**/*.ts' ],
		extends: [ feedBuddy ],
	},
	{
		basePath: ELECTRON_ADAPTER,
		files: [ '{src,app/src,tests}/**/*.ts' ],
		extends: [ electronAdapter ],
		rules: {
			// The adapter installs its own packages, and this has to work without.
			'import/no-unresolved': [ 'error', { ignore: [ '^electron$' ] } ],
		},
	},
	{
		files: [ SCRIPTS ],
		ignores: WITH_OWN_RULES,
		extends: [ js.configs.recommended, tseslint.configs.recommended ],
		rules: { '@typescript-eslint/no-unused-vars': UNUSED_VARS },
	},
	{
		// Classic scripts, which cannot `import` or `await`.
		files: PAGE_SCRIPTS,
		ignores: [ '**/*.mjs' ],
		languageOptions: { sourceType: 'script' },
	},
	{
		// The tests have a page too, from jsdom or from the browser. Popup
		// Siege runs in a page, and its tests load the same files in Node.
		files: [ ...PAGE_SCRIPTS, 'tests/**/*.{ts,mjs,cjs}', `${ POPUP_SIEGE }/**/*.js` ],
		languageOptions: { globals: { ...globals.browser, wp: 'readonly' } },
	},
	{
		files: [ '**/*.cjs', 'eslint-local-rules/*.js', `${ POPUP_SIEGE }/**/*.js` ],
		languageOptions: { sourceType: 'commonjs' },
		rules: {
			'@typescript-eslint/no-require-imports': 'off',
			// These files have a scope of their own, so `crypto` can be Node's.
			'no-redeclare': [ 'error', { builtinGlobals: false } ],
		},
	},
	{
		// Layers of a released game. `verify-release.mjs` and the tests check
		// their hashes, so not even a comment can change in them.
		files: [ `${ POPUP_SIEGE }/games/*/assets/popup-breaker-0.{2.1,4.0,7.0}.js` ],
		rules: {
			'@typescript-eslint/no-unused-vars': 'off',
			'@typescript-eslint/no-unused-expressions': 'off',
		},
	},
	{
		files: [ '**/*.css' ],
		language: 'css/css',
		extends: [ css.configs.recommended ],
		plugins: { 'local-rules': { rules: localRules } },
		rules: {
			'local-rules/os-css-duplicate-properties': 'error',
			// Takes the place of the official rule. Its file says why.
			'local-rules/os-css-valid-properties': 'error',
			'css/no-invalid-properties': 'off',
			// These two are not about mistakes. Beating wp-admin's own styles
			// takes `!important`, and which browsers can do without a feature
			// is a choice, made where the feature is used.
			'css/no-important': 'off',
			'css/use-baseline': 'off',
		},
	},
	{
		files: [ '**/*.html' ],
		processor: inlineCode,
	},
	{
		// The chromeless bridge — the one first-class bundle whose
		// source is plain JavaScript, because it was lifted
		// verbatim out of a PHP nowdoc. It gets the syntactic half
		// of the safety net (undefined names, unused bindings,
		// unreachable code); the type-checked half needs the
		// TypeScript conversion tracked in the file header.
		files: [ 'src/chromeless-bridge.js' ],
		rules: {
			// The bridge's whole job includes wrapping `fetch` and
			// `XMLHttpRequest` so an admin page's own requests move
			// the window's activity ring. It runs inside a
			// wp-admin document with no `wp.os` of its own, so the
			// framework helper the rule points at does not exist
			// here — this file is where that plumbing is built.
			'no-restricted-syntax': 'off',
			// Neither does the component kit.
			'local-rules/os-no-raw-controls': 'off',
			// The file is deliberately ES5-flavoured: it executes
			// in a real wp-admin document beside whatever else that
			// page loads. The rules below encode the house *modern*
			// style, and auto-fixing them across a 3,500-line
			// verbatim lift would rewrite working code for taste —
			// `no-var` in particular changes binding semantics
			// around closures. They come back with the TypeScript
			// conversion, when the whole file is being rewritten
			// deliberately rather than by `--fix`.
			'no-var': 'off',
			'object-shorthand': 'off',
			'space-before-function-paren': 'off',
			'brace-style': 'off',
			'comma-dangle': 'off',
			curly: 'off',
			'no-multi-spaces': 'off',
			'operator-linebreak': 'off',
			'key-spacing': 'off',
			'wrap-iife': 'off',
			'func-call-spacing': 'off',
			'@typescript-eslint/no-this-alias': 'off',
			// No React here; the plugin's heuristic misfires on
			// plain callbacks that happen to look like hooks.
			'react-hooks/exhaustive-deps': 'off',
			// `document.activeElement` is correct inside the
			// iframe's own document, which is the only document
			// this file ever runs in.
			'@wordpress/no-global-active-element': 'off',
		},
	},
	{
		// A test writes the markup it needs, and nobody else's text.
		files: [ '**/*.test.ts' ],
		rules: {
			'local-rules/os-no-raw-controls': 'off',
			'local-rules/os-untrusted-html': 'off',
		},
	},
	{
		// The kit is what the raw controls are wrapped in.
		files: [ 'src/ui/**' ],
		rules: { 'local-rules/os-no-raw-controls': 'off' },
	},
] );
