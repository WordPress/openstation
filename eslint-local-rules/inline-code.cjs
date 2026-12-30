/**
 * ESLint processor: reads the code written inside an HTML file.
 *
 * Every inline `<script>` and `<style>` becomes a file of its own, named
 * after the page (`page.html/0.js`, `page.html/1.css`), and the rules for
 * scripts and stylesheets read it like any other. The rest of the page is
 * blanked out instead of cut off, so the lines in a report, and the places
 * where `--fix` writes, are those of the page.
 */

'use strict';

const BLOCK = /(<(script|style)\b([^>]*)>)([\s\S]*?)<\/\2\s*>/gi;

const blank = ( text ) => text.replace( /[^\r\n]/g, ' ' );

function extension( tag, attributes ) {
	if ( tag.toLowerCase() === 'style' ) {
		return 'css';
	}
	const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec( attributes )?.[ 1 ];
	if ( type === 'module' ) {
		return 'mjs';
	}
	// Any other type is data, like an import map.
	return ! type || type === 'text/javascript' ? 'js' : null;
}

module.exports = {
	meta: { name: 'inline-code' },
	supportsAutofix: true,

	preprocess( page ) {
		const blocks = [];
		for ( const match of page.matchAll( BLOCK ) ) {
			const [ , opening, tag, attributes, code ] = match;
			const type = extension( tag, attributes );
			if ( ! type || ! code.trim() ) {
				continue;
			}
			const start = match.index + opening.length;
			blocks.push( {
				filename: `${ blocks.length }.${ type }`,
				text:
					blank( page.slice( 0, start ) ) +
					code +
					blank( page.slice( start + code.length ) ),
			} );
		}
		return blocks;
	},

	postprocess: ( messages ) => messages.flat(),
};
