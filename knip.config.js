/**
 * What `npm run lint:unused` treats as in use.
 *
 * Every bundle starts at a file named in `TARGETS` in `vite.config.js`, so the
 * list is read from there: a new bundle is covered without a second edit here.
 * Knip's own Vite plugin can't do it, because each build picks one target from
 * the `OPENSTATION_TARGET` variable.
 */
import { readFileSync } from 'node:fs';

const viteConfig = readFileSync( new URL( './vite.config.js', import.meta.url ), 'utf8' );
const bundleEntries = Array.from( viteConfig.matchAll( /entry:\s*'([^']+)'/g ), ( [ , file ] ) => file );

export default {
	vite: false,
	vitest: false,
	eslint: false,
	entry: [
		...bundleEntries,
		'apps/*/*.os.ts',
		// What an app imports as `@openstation/app`: a public module.
		'src/app-runtime/client.ts',
		// A folder's index.ts lists what the module offers, used today or not.
		'src/**/index.ts',
		'{src,apps}/**/*.test.ts',
		'tests/vitest/**/*.ts',
	],
	project: [ '{src,apps}/**/*.ts' ],
	ignoreExportsUsedInFile: true,
};
