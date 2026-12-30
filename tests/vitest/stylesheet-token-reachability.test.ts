/**
 * What a hand-written stylesheet may not do to the palette.
 *
 * `variables.css` declares the palette on `body.os-active`, and a
 * desktop theme declares its own values there too. Every check below is
 * about a declaration that cuts a surface off from both, or that spends
 * the brand where it means nothing. They read the features' `.css` files
 * and the `.styles.ts` modules, and each failure names the section of
 * AGENTS.md it comes from.
 */
import { describe, expect, test } from 'vitest';
import { type Listed, holdTo } from './helpers/listed';
import { type Declaration, readDeclarations, styleFiles } from './helpers/declarations';

const PALETTE = 'assets/css/variables.css';
const THIS_FILE = 'tests/vitest/stylesheet-token-reachability.test.ts';

/** Every custom property `variables.css` declares, with its value. */
const palette = new Map(
	readDeclarations( PALETTE )
		.filter( ( { property } ) => property.startsWith( '--' ) )
		.map( ( { property, value } ) => [ property, value ] as const ),
);

const files = [ 'assets/css', 'apps', 'src' ]
	.flatMap( styleFiles )
	.filter( ( file ) => file !== PALETTE );
const declarations = files.flatMap( ( file ) => readDeclarations( file ) );

const hold = ( list: string, rows: Listed, offenders: Declaration[], advice: string ): void =>
	holdTo(
		`${ list } in ${ THIS_FILE }`,
		rows,
		offenders.map( ( { file, line, selector, property, value } ) => (
			{ file, line, text: `${ selector } { ${ property }: ${ value } }` }
		) ),
		advice,
	);

/**
 * Stylesheets no theme reaches, so their colours can only be their own:
 * `chromeless.css` paints wp-admin pages inside a window, which look as
 * they do outside one; `announce.css` opts out for the reasons at its
 * top; `deactivation-feedback.css` also loads on the classic
 * `plugins.php`, where `variables.css` does not; and a game paints its
 * own scene.
 */
const OUTSIDE_THE_PALETTE =
	/^assets\/css\/(?:chromeless|announce|deactivation-feedback|game-[\w-]+)\.css$/;

const isColourLiteral = ( value: string ): boolean =>
	/^(?:#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|color-mix\()/i.test( value );

/** Palette tokens that a stylesheet redeclares as a literal. */
const pinned = declarations.filter(
	( { property, value } ) =>
		palette.has( property ) &&
		// A `var()` anywhere in the value means the palette is
		// still on the resolution path.
		! /\bvar\(/.test( value ) &&
		isColourLiteral( value ),
);

test( 'the sweep found the stylesheets', () => {
	// A folder that moves would turn every check below into a silent pass.
	expect( files.length ).toBeGreaterThan( 100 );
	expect( declarations.length ).toBeGreaterThan( 15000 );
	expect( palette.size ).toBeGreaterThan( 300 );
} );

/*
 * A stylesheet that redeclares a palette token as a literal:
 *
 *     .my-surface { --os-tile-fg-muted: rgba( 0, 0, 0, 0.55 ); }
 *
 * wins for everything inside it, because a declaration on a nearer
 * ancestor beats an inherited one. The palette's value is then dead in
 * that subtree, and so is every desktop theme's, including Legacy.
 *
 * That is not hypothetical: this exact declaration painted the user
 * tiles' secondary line near-black inside My WordPress. On the brand's
 * dark surface it measured 1.11:1 against the background, invisible,
 * while the label directly beside it followed the theme correctly,
 * because IT chained through the palette. Reading the public token into
 * the chain instead restored it to 8.18:1.
 *
 * The fix is always the same shape: keep the pre-brand literal as the
 * final fallback and read the palette on the way to it.
 *
 *     --os-tile-fg-muted: var(
 *         --my-surface-fg-muted,
 *         var( --os-ui-fg-muted, rgba( 0, 0, 0, 0.55 ) )
 *     );
 *
 * This is the light-DOM counterpart of
 * `component-token-reachability.test.ts`, which guards `:host`.
 */
describe( 'palette token reachability', () => {
	/**
	 * Declarations that are deliberately a fixed colour, with the reason.
	 *
	 * A surface may opt out of a palette VALUE. What it must not do is
	 * opt out of REACHABILITY for names it does not own. Anything added
	 * here needs the same justification.
	 */
	const PINNED = new Map( [
		[
			'assets/css/desktop-files.css --os-tile-hover-bg',
			'Pre-brand hover wash on the folder-window tile canvas. Flagged, not fixed: changing a hover wash is a visual decision, not a bug fix.',
		],
		[
			'assets/css/desktop-files.css --os-tile-selected-bg',
			'As above: the selection wash on the same canvas.',
		],
		[
			'src/plugins/drafts-widget/styles.css --os-ui-button-bg',
			'A wash of the text colour on one kind of button. It names no colour, so it reads on any card.',
		],
		[
			'src/plugins/drafts-widget/styles.css --os-ui-button-bg-hover',
			'As above: the same buttons under the pointer.',
		],
		[
			'src/plugins/focus-timer-widget/styles.css --os-ui-fg',
			'A widget card is dark glass in every theme, and the kit inside it would write near-black on it under Legacy.',
		],
		[
			'src/plugins/focus-timer-widget/styles.css --os-ui-fg-muted',
			'As above: the secondary text.',
		],
	] );

	const key = ( { file, property }: Declaration ): string => `${ file } ${ property }`;

	test( 'no stylesheet pins a palette token to a bare colour literal', () => {
		const offenders = pinned
			.filter( ( d ) => ! PINNED.has( key( d ) ) )
			.map( ( d ) =>
				`${ d.file }:${ d.line } ${ d.property } = ${ d.value }\n` +
					`    ${ d.property } is declared by variables.css, so this literal makes ` +
					`the palette and every desktop theme unreachable inside that rule.\n` +
					`    Chain through it instead: var( --local-name, var( ${ d.property }, ${ d.value } ) )\n` +
					`    or add '${ key( d ) }' to PINNED in this test with the reason it is deliberate.`,
			);

		expect( offenders.join( '\n\n' ) ).toBe( '' );
	} );

	test( 'the allowlist has no stale entries', () => {
		const live = new Set( pinned.map( key ) );
		expect( [ ...PINNED.keys() ].filter( ( k ) => ! live.has( k ) ) ).toEqual( [] );
	} );
} );

describe( 'the palette lives in variables.css', () => {
	const COLOUR =
		/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^()]*\)|(?<![-\w])(?:black|white|gr[ae]y|red|green|blue|yellow|orange|purple|pink)(?![-\w])/gi;

	/** Near black or near white: what a shadow is made of in every theme. */
	const SHADE =
		/^(?:black|white|#(?:0+|f+)|rgba?\(\s*(?:(?:\d{1,2}[\s,]+){2}\d{1,2}|(?:2[45]\d[\s,]+){2}2[45]\d)\b.*)$/i;

	/**
	 * A colour that reads no token at all. Two things are left out: a
	 * mask, where only the alpha counts, and the paper, shade and ink of
	 * the colours a person can give a note, which are its own palette.
	 */
	const fixesColour = ( { property, value }: Declaration ): boolean =>
		! /mask|^--dm-note-/.test( property ) &&
		! /\bvar\(/.test( value ) &&
		( value.replace( /url\([^)]*\)|"[^"]*"|'[^']*'/g, '' ).match( COLOUR ) ?? [] ).some(
			( colour ) => ! /shadow|filter/.test( property ) || ! SHADE.test( colour ),
		);

	const FIXED_COLOURS: Listed = {
		'apps/my-wordpress/my-wordpress.css': [ 2, 'the backdrop of a zoomed picture, and the glow of a term swatch' ],
		'apps/os-settings/os-settings.css': [ 7, 'washes on the upload and library tiles, the saved and failed chips, and the drawing of the system theme' ],
		'apps/station-home/station-home.css': [ 2, 'the red of the dedication\'s heart' ],
		'assets/css/agents.css': [ 15, 'washes and lines on the bubbles and the sidebar, two greys, and white text on a person\'s own bubble' ],
		'assets/css/content-graph.css': [ 8, 'the blue, green and amber badges' ],
		'assets/css/desktop-files.css': [ 14, 'where a drop lands, the drag hint, the red ring of a locked folder, and washes on the status bar' ],
		'assets/css/desktop.css': [ 13, 'white text and lines on the widget cards and the widget picker, both dark glass in every theme' ],
		'assets/css/dock-peek.css': [ 24, 'washes and white text on the preview cards, their three window dots, and the Recycle Bin drawing' ],
		'assets/css/dock.css': [ 5, 'white washes on a stacked icon, and the red pulse of an icon that asks for attention' ],
		'assets/css/mobile.css': [ 1, 'white digits on a red badge' ],
		'assets/css/my-wordpress.css': [ 10, 'the violet of tags, the amber and red of a comment\'s status, and a scrollbar' ],
		'assets/css/notes.css': [ 1, 'the ring around the dot that shows a note\'s colour' ],
		'assets/css/window-chrome.css': [ 3, 'a grey divider, the pressed button of a window in the back, and a shape used as a mask' ],
		'assets/css/window-overview.css': [ 16, 'white text and washes over the darkened desktop' ],
		'assets/css/window-states.css': [ 1, 'the veil behind Split overview' ],
		'src/plugins/focus-timer-widget/styles.css': [ 3, 'the timer\'s two colours, and white text on them' ],
		'src/plugins/heartbeat-widget/styles.css': [ 6, 'the pink of the heartbeat, and white text on a card that is dark glass in every theme' ],
		'src/plugins/notes-widget/styles.css': [ 1, 'the glued edge of the paper pad' ],
		'src/plugins/post-stats-widget/styles.css': [ 1, 'the red of an error' ],
		'src/plugins/recent-comments-widget/styles.css': [ 5, 'the amber badge, white text on the badge, avatar and status, and the red of an error' ],
		'src/plugins/site-views-widget/styles.css': [ 5, 'up, down and flat, the red of an error, and the wash behind code' ],
		'src/plugins/starter-widget/styles.css': [ 1, 'white text on the counter button' ],
		'src/ui/components/os-switch/os-switch.styles.ts': [ 2, 'the glow of a switch that is on, in the danger and success tones' ],
	};

	test( 'a stylesheet names no colour of its own', () => {
		hold(
			'FIXED_COLOURS',
			FIXED_COLOURS,
			declarations.filter(
				( d ) => ! OUTSIDE_THE_PALETTE.test( d.file ) && ! pinned.includes( d ) && fixesColour( d ),
			),
			'A colour written in a stylesheet stays the same in every desktop theme, so it ends up unreadable in one of them. ' +
				'Read a token and keep the colour as its fallback: `color: var( --os-ui-danger, #d63638 )`. ' +
				`The tokens are in ${ PALETTE }; if none fits, declare one there.\n` +
				`If the colour has to stay the same in every theme, raise the number in FIXED_COLOURS in ${ THIS_FILE } and say what it paints.\n` +
				'The rule: AGENTS.md, "The palette lives in `variables.css`".',
		);
	} );

	const NO_FALLBACK: Listed = {
		'assets/css/desktop.css': [ 4, 'the wallpaper, the window background, and the layers of the shell' ],
		'assets/css/dock.css': [ 6, 'the dock\'s own size, colours and layer' ],
		'assets/css/window-chrome.css': [ 16, 'the window frame and the title bar, and the text of the Related menu' ],
		'assets/css/window-links.css': [ 1, 'the window shadow behind the glow of a linked window' ],
		'assets/css/window-states.css': [ 6, 'the resize handles, and the layer of a fullscreen window' ],
	};

	test( 'a stylesheet reads a palette token with its fallback', () => {
		hold(
			'NO_FALLBACK',
			NO_FALLBACK,
			// Any other name is the sheet's own, or one that a script sets on the element.
			declarations.filter( ( { value } ) =>
				[ ...value.matchAll( /var\(\s*(--[\w-]+)\s*\)/g ) ].some( ( [ , token ] ) => palette.has( token ) ),
			),
			'A token read without a fallback paints nothing where the palette is not declared: inside an iframe window, or when variables.css fails to load. ' +
				'Write the value wp-admin would use after the comma: `color: var( --os-ui-fg, #1d2327 )`.\n' +
				'The rule: AGENTS.md, "The palette lives in `variables.css`".',
		);
	} );
} );

/*
 * `accent-reach.test.ts` counts every read of `--os-ui-accent` in the
 * component kit. A feature reads it in many more places, most of them a
 * hover or a selected row, so this asks a narrower question: which of
 * those rules name no state at all? The kit answers it too, for the
 * accent's other two names.
 */
describe( 'the accent marks state; it never decorates', () => {
	const OTHER_NAMES = /--(?:os-accent|wp-admin-theme-color)\b/;

	/** The ink that goes on top of the accent is not the accent. */
	const ACCENT = new RegExp( `--os-ui-accent(?!-ink)\\b|${ OTHER_NAMES.source }` );

	/** Tokens the palette sets to nothing, which is how it keeps an accent quiet. */
	const howMuch = [ ...palette ]
		.filter( ( [ , value ] ) => /^0(?:%|px)$/.test( value ) )
		.map( ( [ token ] ) => token );

	const WORDS =
		'active|checked|current|cursor|drag\\w*|drop|expanded|focus\\w*|hover|live|on|open|phase|pressed|selected|target';

	/**
	 * A pseudo-class, a modifier or an attribute that says which one you
	 * are on, or something that only shows while you drag.
	 */
	const STATE = new RegExp(
		`(?::|--)(?:${ WORDS })\\b|\\[[^\\]]*\\b(?:${ WORDS })\\b|\\.(?:is|has)-\\w|(?:marquee|snap|drop)(?![a-z])`,
	);
	const ICON_OR_LINK = /icon|glyph|link|(?:^|[\s>])a(?![\w-])/;

	/**
	 * A value as the palette paints it. What stands behind a token that
	 * the palette declares is the look from before the brand:
	 * `var( --os-ui-ribbon-bg, var( --wp-admin-theme-color, #2271b1 ) )`.
	 */
	const painted = ( value: string ): string => {
		for ( const { 0: start, 1: token, index } of value.matchAll( /var\(\s*(--[\w-]+)\s*,/g ) ) {
			if ( palette.has( token ) ) {
				let end = index + start.length;
				for ( let open = 1; open && end < value.length; end++ ) {
					open += Number( value[ end ] === '(' ) - Number( value[ end ] === ')' );
				}
				return painted( value.slice( 0, index ) + token + value.slice( end ) );
			}
		}
		return value;
	};

	const decorates = ( { file, selector, property, value }: Declaration ): boolean => {
		const names = file.startsWith( 'src/ui/components/' ) ? OTHER_NAMES : ACCENT;
		if (
			! names.test( painted( value ) ) ||
			howMuch.some( ( token ) => value.includes( token ) ) ||
			// A native control's checked colour, and the text cursor.
			/^(?:accent|caret)-color$/.test( property )
		) {
			return false;
		}
		const isInk = /^(?:color|fill|stroke)$/.test( property );
		return selector
			.split( /,(?![^(]*\))/ )
			.some( ( one ) => ! STATE.test( one ) && ! ( isInk && ICON_OR_LINK.test( `${ one } ${ value }` ) ) );
	};

	/** What wears it without a state today. The decoration among these is still to be made neutral. */
	const ACCENTED: Listed = {
		'apps/code-blue/code-blue.css': [ 1, 'the link that looks an issue up' ],
		'apps/comments/comments.css': [ 2, 'the banner that says the list is filtered, and the row actions' ],
		'apps/my-wordpress/my-wordpress.css': [ 4, 'a term swatch, the activity chart, and an agent\'s tagline' ],
		'apps/os-settings/os-settings.css': [ 9, 'the About page, and the page, section and control a search landed on' ],
		'apps/pages/parts/atlas.styles.ts': [ 2, 'the mark of a sheet, and the parent line in the legend' ],
		'apps/plugins/plugins.css': [ 1, 'the ring around a featured card' ],
		'apps/posts/parts/desk.styles.ts': [ 2, 'a scheduled post, the role of a page, and the drawing of a page' ],
		'apps/posts/parts/paper.styles.ts': [ 1, 'the margin line of the ruled paper' ],
		'apps/posts/posts.css': [ 3, 'the backdrop of the two term canvases, and their main button' ],
		'apps/station-home/station-home.css': [ 3, 'the dot that says where you are, and the tone of the cards' ],
		'apps/users/parts/activity.styles.ts': [ 3, 'the arrow, the first place and the bars of the leaderboard' ],
		'apps/users/parts/people.styles.ts': [ 2, 'the stripe of a member card, and the word "You"' ],
		'assets/css/agents.css': [ 2, 'a person\'s own bubble, and the light that crosses an answer on its way' ],
		'assets/css/ai-assistant.css': [ 5, 'the disc behind an icon, the topic chip, and the Open button' ],
		'assets/css/bug-report.css': [ 2, 'the Send button' ],
		'assets/css/content-graph.css': [ 3, 'the main button, and the blue badge' ],
		'assets/css/desktop-files.css': [ 1, 'how many items are being dragged' ],
		'assets/css/dock-peek.css': [ 2, 'the drawing of Preferences, and the label of a Recycle Bin that is not empty' ],
		'assets/css/dock.css': [ 2, 'the button that opens another window, and an icon that asks for attention without moving' ],
		'assets/css/games.css': [ 1, 'a challenge that waits for an answer' ],
		'assets/css/mobile.css': [ 2, 'the names the phone layout reads the accent through' ],
		'assets/css/my-wordpress-woocommerce.css': [ 1, 'an email address, which is a link' ],
		'assets/css/my-wordpress.css': [ 27, 'the charts and the activity grid, and the chips, initials, quotes and callouts of a profile' ],
		'assets/css/openstation-layout.css': [ 2, 'the light beside an open window' ],
		'assets/css/window-chrome.css': [ 2, 'the activity spinner, and the ring a plugin puts around a window' ],
		'assets/css/window-states.css': [ 1, 'a window that would shake, for people who turned motion off' ],
		'src/plugins/drafts-widget/styles.css': [ 2, 'the name the card reads the accent through, and a suggested tag under the pointer' ],
		'src/ui/components/os-category-picker/os-category-picker.styles.ts': [ 1, 'the spinner of a term being created' ],
		'src/ui/components/os-chip/os-chip.styles.ts': [ 2, 'the accent tone, which a caller asks for' ],
		'src/ui/components/os-confirm-dialog/os-confirm-dialog.styles.ts': [ 1, 'the confirm button' ],
		'src/ui/components/os-key/os-key.styles.ts': [ 1, 'the primary key' ],
		'src/ui/components/os-multiselect/os-multiselect.styles.ts': [ 1, 'the link that clears the list' ],
		'src/ui/components/os-save-status/os-save-status.styles.ts': [ 2, 'the ring, before anything is saved' ],
		'src/ui/components/os-spinner/os-spinner.styles.ts': [ 1, 'the spinner' ],
		'src/ui/components/os-stat/os-stat.styles.ts': [ 1, 'the number' ],
		'src/ui/components/os-table/os-table.styles.ts': [ 1, 'the arrow of the sorted column' ],
	};

	test( 'a stylesheet wears the accent only for a state, an icon or a link', () => {
		hold(
			'ACCENTED',
			ACCENTED,
			declarations.filter( ( d ) => ! OUTSIDE_THE_PALETTE.test( d.file ) && decorates( d ) ),
			'The accent marks the thing you are on. A border, a ring, a counter or a button that always wears it is decoration, ' +
				'and hides the one that is selected. Make it neutral (`--os-ui-border-strong`, `--os-ui-fg-muted`), or use `<os-button>`. ' +
				'If it does show a state, name the state in the selector: `:hover`, `.is-active`, `[ aria-selected="true" ]`.\n' +
				'If it has to wear the accent all the time, mix it in by a token that variables.css sets to 0%, as `--os-ui-cg-chip-accent` does, ' +
				`or raise the number in ACCENTED in ${ THIS_FILE } and say what it paints.\n` +
				'The rule: AGENTS.md, "The accent marks state; it never decorates".',
		);
	} );
} );

describe( 'the holographic layer lives in src/ui/holo.ts', () => {
	const HOLOGRAPHIC: Listed = {
		'apps/os-settings/os-settings.css': [ 2, 'the featured story on the About page, and the glow of its journal link' ],
		'apps/station-home/station-home.css': [ 4, 'the aurora behind the rail, and the film and edge it takes off the buttons there' ],
		'assets/css/dock-taskbar.css': [ 1, 'the banner down the edge of the taskbar menu' ],
		'assets/css/openstation-layout.css': [ 6, 'the constellation panel: its edge, its head, and the row under the pointer' ],
		'src/ui/components/os-coachmark/os-coachmark.styles.ts': [ 1, 'it takes the pink out of the main button\'s glow' ],
		'src/ui/components/os-menu/os-menu.styles.ts': [ 3, 'the box of a checked item' ],
		'src/ui/components/os-segmented/os-segmented.styles.ts': [ 1, 'the film over the key under the pointer' ],
	};

	test( 'only the listed surfaces are holographic', () => {
		hold(
			'HOLOGRAPHIC',
			HOLOGRAPHIC,
			declarations.filter( ( { property, value } ) =>
				/--os-(?:mesh-|ui-holo-|ui-hero-mesh)/.test( `${ property } ${ value }` ),
			),
			'The mesh is for the one surface that speaks for the brand, and src/ui/holo.ts decides which that is. ' +
				'Use a plain surface, `background: var( --os-ui-surface, #fff )`, or `<os-button variant="holo">` for the action that deserves it. ' +
				'A component takes the fragments from src/ui/holo.ts instead of reading the tokens.\n' +
				`If this is a hero surface, raise the number in HOLOGRAPHIC in ${ THIS_FILE } and say which.\n` +
				'The rule: src/ui/AGENTS.md, "The holographic layer lives in `src/ui/holo.ts`".',
		);
	} );
} );
