/**
 * What the lint rule `os-untrusted-html` takes as ours. When it reports
 * too much, the lint shows it. When it trusts one thing too many, only
 * this does.
 */
import { createRequire } from 'node:module';
import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

const rule = createRequire( import.meta.url )( '../../eslint-local-rules/os-untrusted-html.cjs' );

RuleTester.describe = describe;
RuleTester.it = it;

/** An example, as a file of `src/notes/`. */
const inNotes = ( code: string ) => ( { code, filename: 'src/notes/example.ts' } );

const escaped = ( quote: string ) => `s.replace( /&/g, '&amp;' ).replace( /</g, '&lt;' ).replace( />/g, '&gt;' )${ quote }`;
const QUOTE = `.replace( /"/g, '&quot;' )`;
const ESC = `const esc = ( s ) => ${ escaped( QUOTE ) };`;

new RuleTester().run( 'os-untrusted-html', rule, {
	valid: [
		`import { renderMarkdown as md } from '../markdown'; box.innerHTML = md( note.text );`,
		`import { osIconSvg } from '../ui/icons'; box.innerHTML = osIconSvg( note.icon );`,
		`import { __, sprintf } from '../i18n'; box.innerHTML = sprintf( __( '%d notes' ), notes.length );`,
		`import { _n } from '../i18n'; box.innerHTML = _n( 'One note', 'Many notes', total );`,
		`${ ESC } box.innerHTML = '<b>' + esc( note.text ) + '</b>';`,
		`const attr = ( s ) => s.replace( /[^a-z0-9 _-]/gi, '' ); box.innerHTML = '<i class="' + attr( note.icon ) + '">';`,
		`box.innerHTML = size.toFixed( 1 ) + Number( note.text );`,
		`${ ESC } box.innerHTML = \`<a class='\${ open ? 'on' : '' }' width=\${ Number( note.size ) } title="\${ esc( note.text ) }">\`;`,
		`${ ESC } box.innerHTML = \`<a \${ note.text ? \`title="\${ esc( note.text ) }"\` : '' }>\`;`,
		`${ ESC } box.innerHTML = '<p>name=' + esc( note.text ) + '</p>';`,
		`${ ESC } box.innerHTML = \`<style>b { width: 1px }</style><img src="\${ esc( note.icon ) }">\${ esc( note.text ) }\`;`,
	].map( inNotes ),
	invalid: [
		`box.innerHTML = note.text;`,
		`frame.setAttribute( 'srcdoc', note.text );`,
		"html`<iframe srcdoc=${ note.text }></iframe>`;",
		// The right name on the wrong function.
		`export function renderMarkdown( s ) { return s; } box.innerHTML = renderMarkdown( note.text );`,
		`import { renderMarkdown } from './mine'; box.innerHTML = renderMarkdown( note.text );`,
		`import { strip as renderMarkdown } from '../markdown'; box.innerHTML = renderMarkdown( note.text );`,
		`box.innerHTML = helpers.sanitizeHtml( note.text );`,
		`function show( renderMarkdown ) { box.innerHTML = renderMarkdown( note.text ); }`,
		`import { __, sprintf } from '../i18n'; box.innerHTML = sprintf( __( 'By %s' ), note.author );`,
		`import { __ } from '../i18n'; box.innerHTML = __( note.text );`,
		// An escaper that leaves a way through.
		`const esc = ( s ) => /* &lt; */ s; box.innerHTML = esc( note.text );`,
		`const esc = ( s ) => ${ escaped( '' ) }; box.innerHTML = esc( note.text );`,
		`const esc = ( s ) => ${ escaped( QUOTE.replace( '/g', '/' ) ) }; box.innerHTML = esc( note.text );`,
		`const esc = ( s ) => ${ escaped( QUOTE ) }.replace( /&lt;/g, '<' ); box.innerHTML = esc( note.text );`,
		`const attr = ( s ) => s.replace( /[^ -~]/g, '' ); box.innerHTML = attr( note.icon );`,
		// Safe between two tags, but not where it stands.
		`import { renderMarkdown } from '../markdown'; box.innerHTML = \`<A title="\${ renderMarkdown( note.text ) }">\`;`,
		`${ ESC } box.innerHTML = [ '<a title=', esc( note.text ), '>' ].join( "'" );`,
		`${ ESC } const row = ( s ) => \`<b class="\${ esc( s ) }">\`; box.innerHTML = \`<a title="\${ row( note.text ) }">\`;`,
		`${ ESC } box.innerHTML = \`<a class="\${ esc( note.kind ) }" title='\${ esc( note.text ) }'>\`;`,
		`${ ESC } const title = esc( note.text ); box.innerHTML = '<a title=' + title + '>';`,
		`import { __ } from '../i18n'; box.innerHTML = \`<a title='\${ __( 'Close' ) }'>\`;`,
		`${ ESC } box.innerHTML = \`<\${ open ? 'a' : 'b' } title='\${ esc( note.text ) }'>\`;`,
		// Escaped, where it can run.
		`${ ESC } box.innerHTML = \`<a href="\${ esc( note.url ) }">\`;`,
		`${ ESC } box.innerHTML = \`<img><iframe src="\${ esc( note.url ) }">\`;`,
		`${ ESC } frame.srcdoc = \`<style>b { color: \${ esc( note.color ) } }</style>\`;`,
	].map( ( code ) => ( { ...inNotes( code ), errors: 1 } ) ),
} );
