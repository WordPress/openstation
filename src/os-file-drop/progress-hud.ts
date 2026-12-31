/**
 * OS-file drop manager — floating upload-progress HUD.
 *
 * A pinned bottom-right panel that shows one row per in-flight
 * upload. Each row is a `<os-progress-bar>` plus a filename and a
 * Cancel / Dismiss action. The HUD subscribes to the four upload-
 * lifecycle hooks and owns nothing else — its lifecycle is purely
 * reactive:
 *
 *   - `upload-started`  → add row, store `abort` handle, indeterminate.
 *   - `upload-progress` → update value / max on the matching row.
 *   - `after-upload`    → mark success, auto-dismiss after a short
 *                         linger so the user sees the green state.
 *   - `upload-failed`   → mark failed, keep visible until dismissed.
 *
 * The panel renders into `document.body`, ignores window stacking,
 * and uses `pointer-events: auto` on the panel only so drops still
 * land on the wallpaper / windows behind it.
 *
 * Plugins can take this UI over entirely:
 *   - Set `data-os-suppress-upload-hud` on `document.body`
 *     before the shell boots to prevent the default panel from
 *     mounting — useful when a plugin wants to handle the same
 *     hook surface with its own UI.
 */

import { __, _n, sprintf } from '../i18n';
import { addAction } from '../hooks';
import { activity } from '../activity';
import { formatBytes } from './format-bytes';
import { FILE_DROP_HOOKS } from './hooks';
import type { DropContext, DropDialogFields, DropUploadResult } from './types';

import '../ui/components/os-progress-bar/os-progress-bar';
import '../ui/components/os-button/os-button';

interface HudRow {
	file: File;
	abort: () => void;
	root: HTMLElement;
	bar: HTMLElement;
	statusEl: HTMLElement;
	cancelBtn: HTMLElement;
	state: 'running' | 'success' | 'failed' | 'aborted';
	lingerTimer: ReturnType< typeof setTimeout > | null;
}

declare global {
	interface Window {
		/** Set once the HUD is mounted. */
		__wpdUploadHud?: boolean;
	}
}

const ROWS = new Map< File, HudRow >();
let panel: HTMLElement | null = null;

/**
 * Mount the HUD once. Idempotent — subsequent calls are no-ops.
 *
 * Called from `bootOsFileDrop`. Subscribers are attached lazily on
 * the very first started event so the cost is zero when no one ever
 * drops a file.
 */
export function mountUploadProgressHud(): void {
	if ( document.body.hasAttribute( 'data-os-suppress-upload-hud' ) ) {
		return;
	}
	if ( window.__wpdUploadHud ) {
		return;
	}
	window.__wpdUploadHud = true;

	const ns = 'desktop-mode/os-file-drop-hud';

	type StartedPayload = {
		file: File;
		fields: DropDialogFields;
		context: DropContext;
		abort: () => void;
	};
	addAction< [ StartedPayload ] >(
		FILE_DROP_HOOKS.UPLOAD_STARTED,
		ns,
		( payload ) =>
			onStarted( payload.file, payload.fields, payload.abort ),
	);

	addAction<
		[
			{
				file: File;
				fields: DropDialogFields;
				context: DropContext;
				loaded: number;
				total: number;
				indeterminate: boolean;
			},
		]
	>( FILE_DROP_HOOKS.UPLOAD_PROGRESS, ns, ( payload ) =>
		onProgress(
			payload.file,
			payload.loaded,
			payload.total,
			payload.indeterminate,
		),
	);

	addAction<
		[
			{
				file: File;
				result: DropUploadResult;
				fields: DropDialogFields;
				context: DropContext;
			},
		]
	>( FILE_DROP_HOOKS.AFTER_UPLOAD, ns, ( payload ) =>
		onComplete( payload.file, payload.fields, payload.result ),
	);

	addAction<
		[
			{
				file: File;
				error: Error;
				context: DropContext;
			},
		]
	>( FILE_DROP_HOOKS.UPLOAD_FAILED, ns, ( payload ) =>
		onFailed( payload.file, payload.error ),
	);
}

function onStarted(
	file: File,
	fields: DropDialogFields,
	abort: () => void,
): void {
	const p = ensurePanel();
	const row = document.createElement( 'div' );
	row.className = 'os-upload-hud__row';

	const meta = document.createElement( 'div' );
	meta.className = 'os-upload-hud__meta';

	const name = document.createElement( 'div' );
	name.className = 'os-upload-hud__name';
	name.textContent = fields.filename || file.name;
	name.title = fields.filename || file.name;

	const statusEl = document.createElement( 'div' );
	statusEl.className = 'os-upload-hud__status';
	statusEl.textContent = __( 'Uploading…' );

	meta.append( name, statusEl );

	const bar = document.createElement( 'os-progress-bar' );
	bar.setAttribute( 'indeterminate', '' );
	bar.setAttribute( 'show-percent', '' );

	const actions = document.createElement( 'div' );
	actions.className = 'os-upload-hud__actions';

	const cancelBtn = document.createElement( 'os-button' );
	cancelBtn.setAttribute( 'variant', 'tertiary' );
	cancelBtn.setAttribute( 'size', 'small' );
	cancelBtn.textContent = __( 'Cancel' );
	cancelBtn.addEventListener( 'click', () => {
		const r = ROWS.get( file );
		if ( ! r ) {
			return;
		}
		if ( r.state === 'running' ) {
			// Mark the row immediately so the user gets feedback even
			// when we're in the "late cancel" path (server already
			// received the body; we have to wait for its response so
			// we know the attachment id to delete). The actual state
			// flip to `aborted` happens when UPLOAD_FAILED fires.
			r.statusEl.textContent = __( 'Cancelling…' );
			( r.cancelBtn as HTMLElement & { disabled: boolean } ).disabled = true;
			r.abort();
		} else {
			dismissRow( r );
		}
	} );
	actions.appendChild( cancelBtn );

	row.append( meta, bar, actions );
	p.querySelector( '.os-upload-hud__list' )!.appendChild( row );

	ROWS.set( file, {
		file,
		abort,
		root: row,
		bar,
		statusEl,
		cancelBtn,
		state: 'running',
		lingerTimer: null,
	} );
	updateHeader();
}

function onProgress(
	file: File,
	loaded: number,
	total: number,
	indeterminate: boolean,
): void {
	const r = ROWS.get( file );
	if ( ! r || r.state !== 'running' ) {
		return;
	}
	if ( indeterminate || total <= 0 ) {
		r.bar.setAttribute( 'indeterminate', '' );
		r.statusEl.textContent = `${ formatBytes( loaded ) } sent`;
	} else {
		r.bar.removeAttribute( 'indeterminate' );
		r.bar.setAttribute( 'max', String( total ) );
		r.bar.setAttribute( 'value', String( loaded ) );
		r.statusEl.textContent = `${ formatBytes( loaded ) } / ${ formatBytes( total ) }`;
	}
}

function onComplete(
	file: File,
	fields: DropDialogFields,
	result: DropUploadResult,
): void {
	// Match by File identity — two drops of `photo.jpg` from
	// different folders would otherwise route each other's success
	// event to the wrong row and leave one stuck in "running"
	// forever.
	const r = ROWS.get( file );
	if ( ! r ) {
		return;
	}
	r.state = 'success';
	r.bar.removeAttribute( 'indeterminate' );
	r.bar.setAttribute( 'value', '100' );
	r.bar.setAttribute( 'max', '100' );
	r.bar.setAttribute( 'tone', 'success' );
	r.statusEl.textContent = __( 'Uploaded' );
	r.cancelBtn.textContent = __( 'Dismiss' );
	r.lingerTimer = setTimeout( () => dismissRow( r ), 2500 );
	updateHeader();

	activity.publish( 'os/upload-hud-complete', {
		filename: fields.filename || result.filename,
		attachmentId: result.id,
	} );
}

function onFailed( file: File, error: Error ): void {
	const r = ROWS.get( file );
	if ( ! r ) {
		return;
	}
	r.bar.removeAttribute( 'indeterminate' );
	r.bar.setAttribute( 'tone', 'danger' );
	r.cancelBtn.textContent = __( 'Dismiss' );
	( r.cancelBtn as HTMLElement & { disabled: boolean } ).disabled = false;
	if ( error.name === 'UploadAbortedError' ) {
		r.state = 'aborted';
		r.statusEl.textContent = __( 'Cancelled' );
	} else {
		r.state = 'failed';
		r.statusEl.textContent = error.message || __( 'Upload failed' );
	}
	updateHeader();
}

function dismissRow( r: HudRow ): void {
	if ( r.lingerTimer ) {
		clearTimeout( r.lingerTimer );
	}
	ROWS.delete( r.file );
	r.root.remove();
	updateHeader();
	if ( ROWS.size === 0 && panel ) {
		panel.hidden = true;
	}
}

function ensurePanel(): HTMLElement {
	if ( panel && panel.isConnected ) {
		panel.hidden = false;
		return panel;
	}
	const p = document.createElement( 'div' );
	p.className = 'os-upload-hud';
	p.setAttribute( 'role', 'region' );
	p.setAttribute( 'aria-label', __( 'Uploads' ) );

	const header = document.createElement( 'div' );
	header.className = 'os-upload-hud__header';

	const title = document.createElement( 'div' );
	title.className = 'os-upload-hud__title';
	title.textContent = __( 'Uploads' );

	const closeBtn = document.createElement( 'button' );
	closeBtn.type = 'button';
	closeBtn.className = 'os-upload-hud__close';
	closeBtn.setAttribute( 'aria-label', __( 'Hide upload panel' ) );
	closeBtn.textContent = '×';
	closeBtn.addEventListener( 'click', () => {
		// Dismiss every finished row, hide the panel. In-flight uploads
		// stay running — the user must click each row's Cancel to abort.
		for ( const r of [ ...ROWS.values() ] ) {
			if ( r.state !== 'running' ) {
				dismissRow( r );
			}
		}
		if ( ROWS.size === 0 ) {
			p.hidden = true;
		}
	} );

	header.append( title, closeBtn );

	const list = document.createElement( 'div' );
	list.className = 'os-upload-hud__list';

	p.append( header, list );
	document.body.appendChild( p );
	panel = p;
	return p;
}

function updateHeader(): void {
	if ( ! panel ) {
		return;
	}
	const title = panel.querySelector(
		'.os-upload-hud__title',
	) as HTMLElement | null;
	if ( ! title ) {
		return;
	}
	const total = ROWS.size;
	const running = [ ...ROWS.values() ].filter( ( r ) => r.state === 'running' )
		.length;
	if ( running > 0 ) {
		title.textContent =
			running === total
				? sprintf(
					/* translators: %d: number of files. */
					_n( 'Uploading %d file…', 'Uploading %d files…', running ),
					running,
				)
				: sprintf(
					/* translators: 1: number of files uploading, 2: total number of files. */
					__( '%1$d of %2$d uploading…' ),
					running,
					total,
				);
	} else if ( total > 0 ) {
		title.textContent = sprintf(
			/* translators: %d: number of uploads. */
			__( 'Uploads (%d)' ),
			total,
		);
	} else {
		title.textContent = __( 'Uploads' );
	}
}

