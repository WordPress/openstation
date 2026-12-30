/**
 * `:host` must not block the palette.
 *
 * A custom property declared on `:host` matches the host ELEMENT, and
 * a declaration matching the element always beats a value the element
 * would otherwise INHERIT. The palette declares on
 * `body.os-active`; a desktop theme declares on
 * `body.os-desktop-theme-<slug>`. Both are ancestors. So
 *
 *     :host { --os-ui-table-bg: var( --os-ui-surface, #fff ); }
 *
 * does not read as "default to the surface colour" — it reads as
 * "`--os-ui-table-bg` can never be set from outside this element again",
 * and the theme's declaration is dead. `<os-table>`, `<os-modal>`,
 * `<os-progress-bar>` and `<os-spinner>` between them pinned
 * eighteen names this way, every one of which the Legacy snapshot
 * carries and none of which reached its component.
 *
 * The fix is to read the public token INTO a private alias:
 *
 *     :host { --_bg: var( --os-ui-table-bg, var( --os-ui-surface, #fff ) ); }
 *
 * With no declaration on the host to find, the `var()` resolves the
 * inherited value — theme first, palette next, the pre-brand literal
 * last — and per-instance overrides in the document tree keep working
 * exactly as before.
 *
 * This test pins that shape, for every public name: a token a component
 * has just invented is as unreachable as one the palette already
 * declares. It reads the BARE `:host` blocks only: state modifiers
 * (`:host( [ compact ] )`, `:host( [ tone='danger' ] )`,
 * `:host( [ preset='inline' ] )`) are a consumer asking for something
 * explicitly, and those deliberately keep declaring the public token so
 * a document-tree rule still outranks them.
 */
import { describe, expect, test } from 'vitest';
import { readDeclarations, styleFiles } from './helpers/declarations';

/**
 * `<os-modal>` is the one deliberate opt-out of the palette, and it is
 * an opt-out from the VALUE, not from reachability. Its dialog surface
 * is dark whatever the admin colour scheme says, so following
 * `--os-ui-fg` would put the light scheme's near-black text on a
 * near-black dialog. It re-points these names, but through
 * `--os-ui-modal-*` names the palette declares, so the station still
 * owns the dialog. Anything added here needs the same: a palette-owned
 * token on the right-hand side.
 *
 * `<os-avatar>` is not about the palette at all. Its five are where the
 * pointer is: the component writes them on the host as inline styles,
 * and the block only says where they rest.
 */
const OPT_OUT: Readonly< Record< string, readonly string[] > > = {
	'os-avatar': [
		'--os-ui-avatar-tilt-x',
		'--os-ui-avatar-tilt-y',
		'--os-ui-avatar-hover',
		'--os-ui-avatar-glare-x',
		'--os-ui-avatar-glare-y',
	],
	'os-modal': [
		'--os-ui-fg',
		'--os-ui-fg-muted',
		'--os-ui-border',
		'--os-window-bg',
		'--os-ui-button-bg-hover',
		'--os-ui-surface',
		'--os-ui-surface-elevated',
		'--os-ui-border-strong',
		'--os-ui-hover',
		// The notice INK: themes pin it for light windows (Legacy:
		// #1d2327), which painted an info hint near-black on the dark
		// dialog. Re-pointed through --os-ui-modal-text, palette-owned.
		'--os-ui-notice-color',
		// The card's own surface set. These chain through --os-ui-surface
		// by default, so the re-point above reaches them — until a theme
		// pins one flat (Legacy: --os-ui-card-bg: #fff) and a light card
		// lands in a dark dialog carrying the dialog's light text.
		'--os-ui-card-bg',
		'--os-ui-card-fg',
		'--os-ui-card-border',
		'--os-ui-card-border-hover',
	],
};

/** `[ component, file, public names ]`: what each bare `:host` block declares. */
const files = styleFiles( 'src/ui/components' ).map( ( file ) => {
	const names = readDeclarations( file )
		.filter( ( { selector } ) =>
			// No attribute, no `::part`: one of the selectors is just `:host`.
			selector.split( ',' ).some( ( one ) => one.trim() === ':host' )
		)
		.map( ( { property } ) => property )
		.filter( ( property ) => property.startsWith( '--' ) && ! property.startsWith( '--_' ) );
	return [ file.split( '/' )[ 3 ], file, names ] as const;
} );

describe( 'components do not block themed tokens on :host', () => {
	test( 'the component sweep found styles to check', () => {
		// Guards the guard: a rename under src/ui/components/ that made
		// the glob match nothing would turn every assertion below into a
		// silent pass.
		expect( files.length ).toBeGreaterThan( 30 );
	} );

	test( 'every opt-out is still declared', () => {
		const declared = files.flatMap( ( [ component, , names ] ) =>
			names.map( ( name ) => `${ component } ${ name }` )
		);
		const listed = Object.entries( OPT_OUT ).flatMap( ( [ component, names ] ) =>
			names.map( ( name ) => `${ component } ${ name }` )
		);
		expect( listed.filter( ( entry ) => ! declared.includes( entry ) ) ).toEqual( [] );
	} );

	/*
	 * A component that opts out of the palette's polarity has to opt
	 * out COMPLETELY.
	 *
	 * `<os-modal>` renders a dark dialog whatever the palette says, so
	 * it re-points the tokens its content reads. For as long as the
	 * palette outside it was dark too, a missing one was invisible —
	 * the inherited value happened to agree. Under a light palette
	 * (Legacy, or any theme in the admin's own colours) the halves come
	 * apart: `--os-ui-surface` stayed `#fff`, so an `<os-select>` in the
	 * dialog painted a white trigger and the re-pointed `--os-ui-fg`
	 * wrote near-white text onto it.
	 *
	 * Foreground and surface are a pair. Re-point one and you own the
	 * other, so this asserts the set is closed rather than trusting the
	 * next person to notice.
	 */
	test( 'a dark-context opt-out covers foreground AND surface', () => {
		const optOut = new Set( OPT_OUT[ 'os-modal' ] );

		for ( const [ fg, surface ] of [
			[ '--os-ui-fg', '--os-ui-surface' ],
			[ '--os-ui-fg-muted', '--os-ui-surface-elevated' ],
			[ '--os-ui-border', '--os-ui-border-strong' ],
			[ '--os-ui-card-fg', '--os-ui-card-bg' ],
			[ '--os-ui-card-border', '--os-ui-card-border-hover' ],
		] as const ) {
			expect(
				optOut.has( fg ) === optOut.has( surface ),
				`os-modal re-points ${
					optOut.has( fg ) ? fg : surface
				} but not ${
					optOut.has( fg ) ? surface : fg
				}. A dark dialog owns both halves of that pair, or the ` +
					'one it left behind is read from a light palette.'
			).toBe( true );
		}

		// A wash is read against whatever it sits on, so it belongs to
		// the surface it darkens.
		expect(
			optOut.has( '--os-ui-hover' ),
			'os-modal must own --os-ui-hover: a black wash over a dark row is no wash.'
		).toBe( true );
	} );

	test.each( files )( '%s', ( component, file, names ) => {
		const allowed = OPT_OUT[ component ] ?? [];
		const blocked = names.filter( ( name ) => ! allowed.includes( name ) );
		const [ first = '' ] = blocked;
		const alias = first.replace( /^--(?:os-(?:ui-)?)?/, '--_' );

		expect(
			blocked,
			`${ file } declares ${ blocked.join(
				', '
			) } on :host, which makes ${
				blocked.length === 1 ? 'it' : 'them'
			} unreachable from the palette and from every desktop theme. ` +
				'Read the public token into a private alias instead, with the default as its fallback, ' +
				`and use the alias: \`:host { ${ alias }: var( ${ first }, <default> ); }\`. ` +
				`A value that only the component itself sets is private from the start: \`${ alias }\`. ` +
				'The rule: src/ui/AGENTS.md, "Never declare a themeable token on a component\'s `:host`".'
		).toEqual( [] );
	} );
} );
