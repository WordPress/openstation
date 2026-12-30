import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig( ( { mode } ) => ( {
	build: {
		outDir: 'assets/js',
		emptyOutDir: false,
		target: 'es2020',
		minify: mode === 'production',
		sourcemap: false,
		lib: {
			entry: resolve( import.meta.dirname, 'src/index.ts' ),
			formats: [ 'iife' ],
			name: 'openStationFeedBuddy',
			fileName: () =>
				mode === 'production' ? 'feed-buddy.min.js' : 'feed-buddy.js',
		},
		rolldownOptions: {
			// Rolldown writes no "use strict" into an IIFE. The sources
			// are modules, which are always strict, so say it here. It
			// also drops every comment that is not JSDoc, so the
			// translators notes in `src/` start with `/**`.
			output: { intro: '"use strict";' },
		},
	},
} ) );
