/**
 * OpenStation — Bug Report native window.
 *
 * A built-in native app that lets users file issues against the
 * plugin's GitHub repo without leaving the admin. The form gathers
 * a small structured payload (type, title, description, repro
 * steps, environment) and opens GitHub's `/issues/new` URL with
 * `?title=…&body=…&labels=…` pre-filled — the user reviews on
 * GitHub before submitting, so we never POST on their behalf and
 * never need an OAuth token.
 *
 * Questions go to the plugin's WordPress.org support forum instead,
 * where support questions belong. The forum can't be pre-filled from
 * a URL, so the composed question is copied to the clipboard for the
 * user to paste into the new topic.
 *
 * The System dock tile's "Report a bug" row is its front door,
 * registered in `src/desktop.ts`.
 */

import { __ } from '../i18n';

/** Public window id — shared with `src/desktop.ts` for tile + opener wiring. */
export const BUG_REPORT_WINDOW_ID = 'desktop-mode-bug-report';

/** GitHub repo the issue is filed against. */
const REPO_OWNER = 'WordPress';
const REPO_NAME = 'openstation';

/**
 * WordPress.org support forum, opened at its new-topic form. The slug
 * is frozen at `desktop-mode` (see AGENTS.md).
 */
export const SUPPORT_FORUM_URL = 'https://wordpress.org/support/plugin/desktop-mode/#new-topic-0';

/**
 * Conservative cap on the body length passed via `?body=…`. GitHub
 * accepts up to ~8KB of URL, but the rest of the URL (origin + path
 * + title param + labels) eats some of that — 6KB for `body` keeps
 * us under the limit with a comfortable margin.
 */
const MAX_BODY_LENGTH = 6000;

interface FormState {
	type: 'bug' | 'feature' | 'question';
	title: string;
	description: string;
	steps: string;
}

/**
 * Render the Bug Report form into a native window body.
 *
 * Called by the manager via `config.render(body)` when the window
 * opens. Returns nothing — mutates `body` in place.
 */
export function renderBugReport( body: HTMLElement ): void {
	body.classList.add( 'desktop-mode-bug-report' );
	body.replaceChildren();

	const form = document.createElement( 'form' );
	form.className = 'os-bug-report__form';
	form.setAttribute( 'novalidate', '' );

	const intro = document.createElement( 'p' );
	intro.className = 'os-bug-report__intro';
	intro.textContent = __(
		'Found a bug or have a feature idea? Fill this in and we will open a pre-filled GitHub issue for you to review and submit. Questions go to the WordPress.org support forum.',
	);
	form.appendChild( intro );

	form.appendChild( buildTypeField() );
	form.appendChild( buildTextField( 'title', __( 'Title' ), {
		placeholder: __( 'A short summary' ),
		required: true,
	} ) );
	form.appendChild( buildTextareaField( 'description', __( 'What happened? What did you expect?' ), {
		placeholder: __( 'Describe the issue or the feature you have in mind.' ),
		rows: 5,
		required: true,
	} ) );
	form.appendChild( buildTextareaField( 'steps', __( 'Steps to reproduce (bug only)' ), {
		placeholder: __( 'One step per line' ),
		rows: 4,
	} ) );

	const meta = buildMetadataPreview();
	form.appendChild( meta );

	const actions = document.createElement( 'div' );
	actions.className = 'os-bug-report__actions';

	const submit = document.createElement( 'button' );
	submit.type = 'submit';
	submit.className = 'os-bug-report__submit';
	actions.appendChild( submit );

	const hint = document.createElement( 'span' );
	hint.className = 'os-bug-report__hint';
	actions.appendChild( hint );

	form.appendChild( actions );

	// The destination follows the type: questions go to the support
	// forum, everything else to GitHub. Keep the button honest about it.
	const syncDestination = (): void => {
		if ( 'question' === readFormState( form ).type ) {
			submit.textContent = __( 'Ask on the WordPress.org support forum' );
			hint.textContent = __( 'Your question is copied, ready to paste into a new topic.' );
		} else {
			submit.textContent = __( 'Open issue on GitHub' );
			hint.textContent = __( 'You will review and submit on GitHub.' );
		}
	};
	syncDestination();
	form.addEventListener( 'change', syncDestination );

	form.addEventListener( 'submit', ( e: Event ) => {
		e.preventDefault();
		const state = readFormState( form );
		if ( ! state.title.trim() || ! state.description.trim() ) {
			// Lightweight inline validation — title + description are
			// both load-bearing; the rest is optional. Native HTML
			// validation would clobber our submit handler with a
			// browser-rendered tooltip, so keep it form-driven.
			showInlineError( form, __( 'Title and description are both required.' ) );
			return;
		}
		if ( 'question' === state.type ) {
			// Start the copy before opening the tab: both need the
			// click's user activation, and the copy may be refused.
			navigator.clipboard?.writeText( composeSupportTopic( state ) ).catch( () => {
				// Refused: the question is still in the form, to copy by hand.
			} );
			window.open( SUPPORT_FORUM_URL, '_blank', 'noopener' );
			return;
		}
		const url = buildGithubIssueUrl( state );
		window.open( url, '_blank', 'noopener' );
	} );

	body.appendChild( form );
}

/* ──────────────────────────────────────────────────────────────────
   Field builders.
   ────────────────────────────────────────────────────────────────── */

function buildTypeField(): HTMLElement {
	const wrap = document.createElement( 'div' );
	wrap.className = 'os-bug-report__field os-bug-report__field--type';

	const label = document.createElement( 'span' );
	label.className = 'os-bug-report__label';
	label.textContent = __( 'Type' );
	wrap.appendChild( label );

	const group = document.createElement( 'div' );
	group.className = 'os-bug-report__radio-group';
	group.setAttribute( 'role', 'radiogroup' );

	const options: { value: FormState[ 'type' ]; label: string; checked?: boolean }[] = [
		{ value: 'bug', label: __( 'Bug' ), checked: true },
		{ value: 'feature', label: __( 'Feature request' ) },
		{ value: 'question', label: __( 'Question' ) },
	];
	for ( const opt of options ) {
		const radioLabel = document.createElement( 'label' );
		radioLabel.className = 'os-bug-report__radio';
		const input = document.createElement( 'input' );
		input.type = 'radio';
		input.name = 'type';
		input.value = opt.value;
		if ( opt.checked ) {
			input.checked = true;
		}
		radioLabel.appendChild( input );
		const text = document.createElement( 'span' );
		text.textContent = opt.label;
		radioLabel.appendChild( text );
		group.appendChild( radioLabel );
	}
	wrap.appendChild( group );
	return wrap;
}

function buildTextField(
	name: keyof FormState,
	labelText: string,
	opts: { placeholder?: string; required?: boolean } = {},
): HTMLElement {
	const wrap = document.createElement( 'div' );
	wrap.className = 'os-bug-report__field';

	const label = document.createElement( 'label' );
	label.className = 'os-bug-report__label';
	label.textContent = labelText;
	wrap.appendChild( label );

	const input = document.createElement( 'input' );
	input.type = 'text';
	input.name = name;
	input.className = 'os-bug-report__input';
	if ( opts.placeholder ) {
		input.placeholder = opts.placeholder;
	}
	if ( opts.required ) {
		input.setAttribute( 'aria-required', 'true' );
	}
	label.appendChild( input );

	return wrap;
}

function buildTextareaField(
	name: keyof FormState,
	labelText: string,
	opts: { placeholder?: string; rows?: number; required?: boolean } = {},
): HTMLElement {
	const wrap = document.createElement( 'div' );
	wrap.className = 'os-bug-report__field';

	const label = document.createElement( 'label' );
	label.className = 'os-bug-report__label';
	label.textContent = labelText;
	wrap.appendChild( label );

	const textarea = document.createElement( 'textarea' );
	textarea.name = name;
	textarea.className = 'os-bug-report__textarea';
	textarea.rows = opts.rows ?? 4;
	if ( opts.placeholder ) {
		textarea.placeholder = opts.placeholder;
	}
	if ( opts.required ) {
		textarea.setAttribute( 'aria-required', 'true' );
	}
	label.appendChild( textarea );

	return wrap;
}

/**
 * Read-only summary of what we'll append to the issue body. Showing
 * it inline keeps the user honest about what gets sent — no surprise
 * data leak when the GitHub URL opens.
 */
function buildMetadataPreview(): HTMLElement {
	const details = document.createElement( 'details' );
	details.className = 'os-bug-report__metadata';

	const summary = document.createElement( 'summary' );
	summary.textContent = __( 'Environment included with the report' );
	details.appendChild( summary );

	const pre = document.createElement( 'pre' );
	pre.className = 'os-bug-report__metadata-body';
	pre.textContent = formatMetadata( collectMetadata() );
	details.appendChild( pre );

	return details;
}

function showInlineError( form: HTMLFormElement, msg: string ): void {
	let banner = form.querySelector< HTMLElement >( '.os-bug-report__error' );
	if ( ! banner ) {
		banner = document.createElement( 'div' );
		banner.className = 'os-bug-report__error';
		banner.setAttribute( 'role', 'alert' );
		form.prepend( banner );
	}
	banner.textContent = msg;
}

/* ──────────────────────────────────────────────────────────────────
   State + URL building.
   ────────────────────────────────────────────────────────────────── */

function readFormState( form: HTMLFormElement ): FormState {
	const data = new FormData( form );
	return {
		type: ( data.get( 'type' ) as FormState[ 'type' ] ) ?? 'bug',
		title: ( data.get( 'title' ) as string ) ?? '',
		description: ( data.get( 'description' ) as string ) ?? '',
		steps: ( data.get( 'steps' ) as string ) ?? '',
	};
}

/**
 * Compose the GitHub issue URL with `?title=…&body=…&labels=…`.
 * Exported so tests can pin the contract independently of the form
 * scaffolding.
 */
export function buildGithubIssueUrl( state: FormState ): string {
	const labels = labelsForType( state.type );
	const body = composeIssueBody( state );
	const params = new URLSearchParams();
	params.set( 'title', state.title.trim() );
	params.set( 'body', body );
	if ( labels.length ) {
		params.set( 'labels', labels.join( ',' ) );
	}
	return `https://github.com/${ REPO_OWNER }/${ REPO_NAME }/issues/new?${ params.toString() }`;
}

function labelsForType( type: FormState[ 'type' ] ): string[] {
	switch ( type ) {
		case 'bug':
			return [ 'bug' ];
		case 'feature':
			return [ 'enhancement' ];
		case 'question':
			return [ 'question' ];
		default:
			return [];
	}
}

function composeIssueBody( state: FormState ): string {
	const parts: string[] = [];
	parts.push( state.description.trim() );
	if ( state.type === 'bug' && state.steps.trim() ) {
		parts.push( '' );
		parts.push( '## Steps to reproduce' );
		parts.push( '' );
		parts.push( state.steps.trim() );
	}
	parts.push( '' );
	parts.push( '<details><summary>Environment</summary>' );
	parts.push( '' );
	parts.push( '```' );
	parts.push( formatMetadata( collectMetadata() ) );
	parts.push( '```' );
	parts.push( '' );
	parts.push( '</details>' );
	let out = parts.join( '\n' );
	if ( out.length > MAX_BODY_LENGTH ) {
		out =
			out.slice( 0, MAX_BODY_LENGTH ) +
			'\n\n…(truncated to fit GitHub URL length limit)';
	}
	return out;
}

/**
 * Compose the plain-text question the user pastes into a new forum
 * topic: title, description, then the environment. Exported so tests
 * can pin the contract independently of the form scaffolding.
 */
export function composeSupportTopic( state: FormState ): string {
	return [
		state.title.trim(),
		'',
		state.description.trim(),
		'',
		'Environment:',
		formatMetadata( collectMetadata() ),
	].join( '\n' );
}

/* ──────────────────────────────────────────────────────────────────
   Metadata collection.
   ────────────────────────────────────────────────────────────────── */

interface Metadata {
	pluginVersion: string;
	wordpressVersion: string;
	userAgent: string;
	viewport: string;
	platform: string;
	currentUrl: string;
}

function collectMetadata(): Metadata {
	const cfg = ( window as unknown as {
		wp?: { os?: { config?: { pluginVersion?: string; wordpressVersion?: string } } };
	} ).wp?.os?.config;
	return {
		pluginVersion: cfg?.pluginVersion ?? 'unknown',
		wordpressVersion: cfg?.wordpressVersion ?? 'unknown',
		userAgent: navigator.userAgent,
		viewport: `${ window.innerWidth }x${ window.innerHeight }`,
		platform: navigator.platform || 'unknown',
		currentUrl: window.location.href,
	};
}

function formatMetadata( m: Metadata ): string {
	return [
		`Plugin version:    ${ m.pluginVersion }`,
		`WordPress version: ${ m.wordpressVersion }`,
		`User agent:        ${ m.userAgent }`,
		`Viewport:          ${ m.viewport }`,
		`Platform:          ${ m.platform }`,
		`Current URL:       ${ m.currentUrl }`,
	].join( '\n' );
}
