/**
 * OS-file drop manager — upload confirmation dialog.
 *
 * Renders a `<os-modal>` with one editable form per dropped
 * file. Every field arrives pre-filled with a sensible default
 * (see `defaultFields()` in `manager.ts`) but is fully editable.
 *
 * The dialog drives the upload loop itself — it doesn't hand
 * the result back to the manager. This keeps the per-file
 * progress + error state local to the dialog (the manager is
 * stateless between drops).
 */

import { __, _n, sprintf } from '../i18n';
import '../ui/components/os-modal/os-modal';
import '../ui/components/os-text-field/os-text-field';
import '../ui/components/os-textarea/os-textarea';
import '../ui/components/os-button/os-button';
import '../ui/components/os-segmented/os-segmented';
import { showToast } from '../toast';
import { formatBytes } from './format-bytes';
import {
	uploadFile,
	UploadAbortedError,
	UploadCancelledError,
} from './upload';
import { uploadFileToDesktop } from './desktop-upload';
import {
	ensureUploadPath,
	listFolders,
	listPlacements,
} from '../desktop-files/rest';
import {
	ingestCreatedFolders,
	setFolderPlacements,
	setFolders,
} from '../desktop-files/store';
import type {
	DesktopStorageConfig,
	DropContext,
	DropFileEntry,
	DropDialogFields,
} from './types';

type Destination = 'desktop' | 'media';

interface OpenDialogArgs {
	entries: DropFileEntry[];
	context: DropContext;
	mediaUrl: string;
	restNonce: string;
	/** Files REST base — enables the desktop-storage destination. */
	filesUrl?: string;
	storage?: DesktopStorageConfig;
	/** Folder drops: the Media Library has no tree concept. */
	forceDesktop?: boolean;
	/**
	 * Soft desktop preference — used by the explicit "Upload
	 * files…" pickers, whose whole point is desktop storage. Unlike
	 * `forceDesktop` the selector stays visible.
	 */
	preferDesktop?: boolean;
	/** Empty directories from a tree drop, created after the files. */
	emptyDirs?: string[];
	/**
	 * Per-file cap for the Media Library sink (`dropConfig.maxSize`,
	 * server default `wp_max_upload_size()`). The Desktop sink's cap
	 * rides on `storage.maxBytes`. 0 = no client-side cap.
	 */
	mediaMaxBytes?: number;
}

/** Grid math mirrored from `src/desktop-files/grid.ts` (16/96/110). */
function snapToGrid( x: number, y: number ): { x: number; y: number } {
	const col = Math.max( 0, Math.round( ( x - 16 ) / 96 ) );
	const row = Math.max( 0, Math.round( ( y - 16 ) / 110 ) );
	return { x: 16 + col * 96, y: 16 + row * 110 };
}

/** image/video/audio are "media kinds" — the Media Library's home turf. */
const MEDIA_KIND_RE = /^(image|video|audio)\//;

/**
 * Destination default, by drop intent:
 *
 *   1. Folder-tree drops and the explicit desktop pickers →
 *      Desktop.
 *   2. WordPress admin windows (Media, Posts, Pages, …) → Media
 *      Library.
 *   3. A drop aimed at a folder (window or closed tile) → Desktop,
 *      into that folder.
 *   4. Flat files on the desk: Media Library when EVERY file is a
 *      media kind (image/video/audio — the things the Media
 *      Library exists for), Desktop otherwise.
 *
 * Exported for tests.
 */
export function resolveDefaultDestination( opts: {
	desktopAllowed: boolean;
	surface: DropContext[ 'surface' ];
	folderId?: number;
	forceDesktop?: boolean;
	preferDesktop?: boolean;
	mimes: string[];
} ): Destination {
	if ( ! opts.desktopAllowed ) {
		return 'media';
	}
	if ( opts.forceDesktop || opts.preferDesktop ) {
		return 'desktop';
	}
	if ( opts.surface === 'window' || opts.surface === 'iframe' ) {
		return 'media';
	}
	if ( ( opts.folderId ?? 0 ) > 0 ) {
		return 'desktop';
	}
	const allMedia =
		opts.mimes.length > 0 &&
		opts.mimes.every( ( m ) => MEDIA_KIND_RE.test( m ) );
	return allMedia ? 'media' : 'desktop';
}

/**
 * The one live dialog. A drop while a dialog is already open (and
 * not yet uploading) REPLACES its pending batch with the latest
 * drop — no stacked modals, and no mixing of two drops with
 * different intents (destination defaults, target folder, tree
 * semantics) into one batch.
 */
let activeDialog: {
	replace: ( next: OpenDialogArgs ) => void;
} | null = null;

export async function openUploadDialog( args: OpenDialogArgs ): Promise< void > {
	if ( args.entries.length === 0 && ! args.emptyDirs?.length ) {
		return;
	}
	// Second drop while a dialog is open: the dialog updates to the
	// latest drop and the earlier, unconfirmed batch is discarded.
	if ( activeDialog ) {
		activeDialog.replace( args );
		return;
	}
	const desktopAllowed = !! ( args.storage?.canUpload && args.filesUrl );
	let destination: Destination = resolveDefaultDestination( {
		desktopAllowed,
		surface: args.context.surface,
		folderId: args.context.folderId,
		forceDesktop: args.forceDesktop,
		preferDesktop: args.preferDesktop,
		mimes: args.entries.map( ( e ) => e.mime ),
	} );

	const modal = document.createElement( 'os-modal' );
	modal.setAttribute( 'open', '' );
	modal.setAttribute( 'size', 'md' );
	document.body.appendChild( modal );

	const syncTitle = (): void => {
		const count = args.entries.length;
		let target = __( 'Media Library' );
		if ( destination === 'desktop' ) {
			target = ( args.context.folderId ?? 0 ) > 0 ? __( 'this folder' ) : __( 'Desktop' );
		}
		let title = sprintf(
			/* translators: 1: number of files, 2: destination, such as "Media Library". */
			_n( 'Upload %1$d file to %2$s', 'Upload %1$d files to %2$s', count ),
			count,
			target,
		);
		if ( count === 0 ) {
			// Pure empty-dirs tree drop — matches the "Create
			// folders" primary button.
			title = ( args.context.folderId ?? 0 ) > 0
				? __( 'Create folders in this folder' )
				: __( 'Create folders on Desktop' );
		} else if ( count === 1 ) {
			title = sprintf(
				/* translators: %s: destination, such as "Media Library". */
				__( 'Upload to %s' ),
				target,
			);
		}
		modal.setAttribute( 'title', title );
	};
	syncTitle();

	const draft: DropDialogFields[] = args.entries.map( ( entry ) => ( {
		...entry.fields,
	} ) );

	const renderBody = (): void => {
		modal.innerHTML = '';

		// Destination selector — only when both sinks are viable.
		// Folder drops force desktop storage (no selector).
		if ( desktopAllowed && ! args.forceDesktop ) {
			const destWrap = document.createElement( 'div' );
			destWrap.style.cssText =
				'display:flex;align-items:center;gap:10px;margin-bottom:14px;';
			const destLabel = document.createElement( 'span' );
			destLabel.textContent = __( 'Upload to' );
			destLabel.style.cssText = 'font-weight:600;';
			destWrap.appendChild( destLabel );

			const segmented = document.createElement( 'os-segmented' );
			segmented.setAttribute( 'value', destination );
			segmented.setAttribute( 'label', __( 'Destination' ) );
			segmented.style.setProperty( '--os-ui-segmented-bg', 'rgba(255,255,255,0.06)' );
			const segDesktop = document.createElement( 'os-segment' );
			segDesktop.setAttribute( 'value', 'desktop' );
			segDesktop.textContent = __( 'Desktop' );
			segmented.appendChild( segDesktop );
			const segMedia = document.createElement( 'os-segment' );
			segMedia.setAttribute( 'value', 'media' );
			segMedia.textContent = __( 'Media Library' );
			segmented.appendChild( segMedia );
			segmented.addEventListener( 'os-pick', ( e ) => {
				const detail = ( e as CustomEvent< { value: Destination } > ).detail;
				destination = detail.value;
				syncTitle();
				renderBody();
			} );
			destWrap.appendChild( segmented );
			modal.appendChild( destWrap );
		} else if ( args.forceDesktop ) {
			const note = document.createElement( 'div' );
			note.style.cssText = 'opacity:0.7;font-size:12px;margin-bottom:14px;';
			note.textContent =
				__( 'Folder uploads land in your desktop storage, preserving the folder structure.' );
			modal.appendChild( note );
		}

		// Per-file size cap for the active destination — the server's
		// `wp_max_upload_size()` (min of upload_max_filesize and
		// post_max_size), each sink independently filterable.
		const maxBytes =
			destination === 'desktop'
				? args.storage?.maxBytes ?? 0
				: args.mediaMaxBytes ?? 0;
		if ( maxBytes > 0 ) {
			const cap = document.createElement( 'div' );
			cap.className = 'os-upload-dialog__max-size';
			cap.style.cssText = 'opacity:0.6;font-size:12px;margin-bottom:14px;';
			cap.textContent = sprintf(
				/* translators: %s: file size, such as "8 MB". */
				__( 'Maximum file size: %s' ),
				formatBytes( maxBytes ),
			);
			modal.appendChild( cap );
		}

		const list = document.createElement( 'div' );
		list.style.cssText =
			'display:flex;flex-direction:column;gap:18px;max-height:60vh;overflow:auto;padding-right:6px;';
		args.entries.forEach( ( entry, i ) => {
			list.appendChild( renderEntry( entry, draft[ i ], i + 1 ) );
		} );
		modal.appendChild( list );

		const footer = document.createElement( 'div' );
		footer.setAttribute( 'slot', 'footer' );
		footer.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

		const cancel = document.createElement( 'os-button' );
		cancel.setAttribute( 'variant', 'secondary' );
		cancel.textContent = __( 'Cancel' );
		cancel.addEventListener( 'click', () => {
			modal.remove();
		} );

		const upload = document.createElement( 'os-button' );
		upload.setAttribute( 'variant', 'primary' );
		if ( args.entries.length === 0 ) {
			upload.textContent = __( 'Create folders' ); // Pure empty-dirs tree drop.
		} else {
			upload.textContent =
				args.entries.length === 1
					? __( 'Upload' )
					: sprintf(
						/* translators: %d: number of files. */
						_n( 'Upload %d file', 'Upload %d files', args.entries.length ),
						args.entries.length,
					);
		}
		upload.addEventListener( 'click', () => {
			void runUploads( upload, cancel );
		} );

		footer.appendChild( cancel );
		footer.appendChild( upload );
		modal.appendChild( footer );
	};

	const renderEntry = (
		entry: DropFileEntry,
		fields: DropDialogFields,
		index: number,
	): HTMLElement => {
		const wrap = document.createElement( 'div' );
		wrap.style.cssText =
			'display:flex;flex-direction:column;gap:8px;border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:14px;';
		const heading = document.createElement( 'div' );
		heading.style.cssText =
			'display:flex;gap:10px;align-items:center;font-weight:600;';
		const tag = document.createElement( 'span' );
		tag.textContent = args.entries.length === 1 ? '' : `#${ index } · `;
		tag.style.opacity = '0.6';
		const fname = document.createElement( 'span' );
		fname.textContent = entry.file.name;
		fname.style.cssText =
			'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
		const size = document.createElement( 'span' );
		size.textContent = `${ entry.mime || 'unknown' } · ${ formatBytes(
			entry.file.size,
		) }`;
		size.style.cssText = 'opacity:0.6;font-size:12px;';
		heading.appendChild( tag );
		heading.appendChild( fname );
		heading.appendChild( size );
		wrap.appendChild( heading );

		if ( destination === 'desktop' ) {
			// Desktop storage keeps only the filename — title / alt /
			// caption / description are Media Library metadata.
			if ( entry.relativePath ) {
				const path = document.createElement( 'div' );
				path.textContent = entry.relativePath;
				path.style.cssText = 'opacity:0.55;font-size:12px;';
				wrap.appendChild( path );
			}
			wrap.appendChild(
				textField( __( 'Filename' ), fields.filename, ( v ) => ( fields.filename = v ) ),
			);
			return wrap;
		}

		wrap.appendChild( textField( __( 'Title' ), fields.title, ( v ) => ( fields.title = v ) ) );
		wrap.appendChild( textField( __( 'Filename' ), fields.filename, ( v ) => ( fields.filename = v ) ) );
		if ( entry.mime.startsWith( 'image/' ) ) {
			wrap.appendChild(
				textField( __( 'Alt text' ), fields.altText, ( v ) => ( fields.altText = v ) ),
			);
		}
		wrap.appendChild( textField( __( 'Caption' ), fields.caption, ( v ) => ( fields.caption = v ) ) );
		wrap.appendChild(
			textareaField( __( 'Description' ), fields.description, ( v ) => ( fields.description = v ) ),
		);
		return wrap;
	};

	const runUploads = async (
		uploadBtn: HTMLElement,
		cancelBtn: HTMLElement,
	): Promise< void > => {
		// The batch is now frozen — a drop from here on opens a
		// fresh dialog instead of merging into a running upload.
		if ( activeDialog === handle ) {
			activeDialog = null;
		}
		( uploadBtn as HTMLElement & { disabled: boolean } ).disabled = true;
		( cancelBtn as HTMLElement & { disabled: boolean } ).disabled = true;
		uploadBtn.textContent = __( 'Uploading…' );
		const total = args.entries.length;
		let successes = 0;
		let failures = 0;
		let cancelled = 0;
		// Per-file failure messages — kept for single-file batches
		// where the summary toast doesn't carry the error detail.
		const failureDetails: string[] = [];
		// Desktop destination: place the FIRST flat file at the
		// snapped drop point; every other file omits coords so the
		// server picks the next free grid slot (no origin stacking).
		const parentId = args.context.folderId ?? 0;
		let firstFlatPlaced = false;
		// NOTE: sequential `await` — uploads run one at a time on
		// purpose. The HUD assumes one active progress bar per
		// `UPLOAD_STARTED` and won't reconcile concurrent streams
		// (the per-file state is keyed by `File`, but the panel's
		// "Uploading N of M…" header reads from a single counter).
		// Parallelising here would also let a 10-file batch swamp
		// the WordPress process pool / fpm workers on shared hosts.
		// If a future change introduces a concurrency knob, the HUD
		// header logic and the rate-limit story both need a look.
		for ( let i = 0; i < total; i++ ) {
			const entry = args.entries[ i ];
			try {
				if ( destination === 'desktop' && args.filesUrl ) {
					const isFlat = ! entry.relativePath;
					const coords =
						isFlat &&
						! firstFlatPlaced &&
						args.context.surface === 'wallpaper'
							? snapToGrid( args.context.x, args.context.y )
							: undefined;
					if ( coords ) {
						firstFlatPlaced = true;
					}
					await uploadFileToDesktop( {
						file: entry.file,
						mime: entry.mime,
						fields: draft[ i ],
						context: args.context,
						filesUrl: args.filesUrl,
						restNonce: args.restNonce,
						parentId,
						relativePath: entry.relativePath ?? '',
						coords,
					} );
				} else {
					await uploadFile( {
						file: entry.file,
						mime: entry.mime,
						fields: draft[ i ],
						context: args.context,
						mediaUrl: args.mediaUrl,
						restNonce: args.restNonce,
					} );
				}
				successes++;
			} catch ( err ) {
				if ( err instanceof UploadCancelledError ) {
					// Plugin filter blocked it — count as a soft skip
					// alongside user cancellations so the summary
					// reads consistently.
					cancelled++;
					continue;
				}
				if ( err instanceof UploadAbortedError ) {
					// User cancelled mid-flight via the HUD button.
					cancelled++;
					continue;
				}
				failures++;
				const message =
					err instanceof Error ? err.message : __( 'Upload failed.' );
				failureDetails.push( `“${ entry.file.name }” — ${ message }` );
			}
		}
		// Empty directories from a tree drop — created after the
		// files so shared path segments already exist and dedupe.
		if ( destination === 'desktop' && args.emptyDirs?.length ) {
			for ( const dir of args.emptyDirs ) {
				try {
					const res = await ensureUploadPath( parentId, dir );
					// Same immediacy as the file responses: the new
					// folder tile paints as soon as it exists.
					ingestCreatedFolders( res.createdFolders, 'local' );
				} catch {
					// Non-fatal: the tree's files made it; an empty
					// stub folder failing is cosmetic.
				}
			}
		}
		// Tree uploads create FOLDER rows + placements server-side
		// (mkdir-p from relativePath / emptyDirs) that the per-file
		// responses never carry — each response only holds that
		// file's own placement. Without a resync the new folder tile
		// stays invisible until the next heartbeat tick. Pull the
		// canonical container list, same pattern share-accept uses.
		const createdFolders =
			args.entries.some( ( e ) => e.relativePath ) ||
			!! args.emptyDirs?.length;
		if ( destination === 'desktop' && createdFolders ) {
			try {
				const [ foldersRes, placementsRes ] = await Promise.all( [
					listFolders(),
					listPlacements( parentId ),
				] );
				setFolders( foldersRes.folders );
				setFolderPlacements( parentId, placementsRes.placements );
			} catch {
				// Non-fatal — the heartbeat delta catches up.
			}
		}
		modal.remove();
		showBatchSummaryToast( {
			total,
			successes,
			failures,
			cancelled,
			failureDetails,
			destination,
		} );
	};

	const handle = {
		replace: ( next: OpenDialogArgs ): void => {
			// Adopt the new drop wholesale — files, tree metadata,
			// and the drop's context (target folder, coordinates).
			args.entries = next.entries;
			args.emptyDirs = next.emptyDirs;
			args.forceDesktop = next.forceDesktop;
			args.preferDesktop = next.preferDesktop;
			args.context = next.context;
			args.mediaMaxBytes = next.mediaMaxBytes ?? args.mediaMaxBytes;
			draft.length = 0;
			for ( const entry of next.entries ) {
				draft.push( { ...entry.fields } );
			}
			// Recompute the destination default for the NEW drop's
			// intent — a manual pick on the discarded batch does not
			// carry over.
			destination = resolveDefaultDestination( {
				desktopAllowed,
				surface: next.context.surface,
				folderId: next.context.folderId,
				forceDesktop: next.forceDesktop,
				preferDesktop: next.preferDesktop,
				mimes: next.entries.map( ( e ) => e.mime ),
			} );
			syncTitle();
			renderBody();
		},
	};
	activeDialog = handle;

	renderBody();
	await new Promise< void >( ( resolve ) => {
		const finish = (): void => {
			if ( activeDialog === handle ) {
				activeDialog = null;
			}
			resolve();
		};
		modal.addEventListener( 'os-modal-cancel', () => {
			modal.remove();
			finish();
		} );
		// Resolve when the modal leaves the DOM.
		const observer = new MutationObserver( () => {
			if ( ! modal.isConnected ) {
				observer.disconnect();
				finish();
			}
		} );
		observer.observe( document.body, { childList: true, subtree: true } );
	} );
}

function textField(
	label: string,
	value: string,
	onChange: ( v: string ) => void,
): HTMLElement {
	const el = document.createElement( 'os-text-field' );
	el.setAttribute( 'label', label );
	el.setAttribute( 'value', value );
	el.addEventListener( 'input', () => {
		const v = ( el as HTMLElement & { value?: string } ).value;
		if ( typeof v === 'string' ) {
			onChange( v );
		}
	} );
	return el;
}

function textareaField(
	label: string,
	value: string,
	onChange: ( v: string ) => void,
): HTMLElement {
	const el = document.createElement( 'os-textarea' );
	el.setAttribute( 'label', label );
	el.setAttribute( 'value', value );
	el.setAttribute( 'rows', '3' );
	el.addEventListener( 'input', () => {
		const v = ( el as HTMLElement & { value?: string } ).value;
		if ( typeof v === 'string' ) {
			onChange( v );
		}
	} );
	return el;
}

interface BatchSummaryArgs {
	total: number;
	successes: number;
	failures: number;
	cancelled: number;
	failureDetails: string[];
	destination: Destination;
}

/**
 * One-line summary toast for the end of a batch. The phrasing
 * adapts to what actually happened:
 *
 *   - All succeeded → "Uploaded N files to Media Library."
 *   - All cancelled → "All uploads cancelled."
 *   - All failed → either the lone error or "N uploads failed."
 *   - Mixed → "Uploaded N. Cancelled X. Failed Y." (only the
 *     non-zero clauses appear, so two-state batches stay short).
 *
 * Single-file batches keep the existing "<file> — <error>" toast
 * for failures because there's no other way to surface the
 * server's message.
 */
function showBatchSummaryToast( args: BatchSummaryArgs ): void {
	const { total, successes, failures, cancelled, failureDetails } = args;
	const target =
		args.destination === 'desktop' ? __( 'your desktop' ) : __( 'Media Library' );

	// Empty batch — a pure empty-dirs tree drop still deserves an ack.
	if ( total === 0 ) {
		if ( args.destination === 'desktop' ) {
			showToast( { message: __( 'Folder created on your desktop.' ) } );
		}
		return;
	}

	// Single-file batch — preserve the original tight feedback:
	// one toast that either confirms or carries the server error.
	if ( total === 1 ) {
		if ( successes === 1 ) {
			showToast( { message: sprintf(
				/* translators: %s: destination, such as "Media Library". */
				__( 'Uploaded to %s.' ),
				target,
			) } );
		} else if ( failures === 1 && failureDetails[ 0 ] ) {
			showToast( { message: failureDetails[ 0 ] } );
		} else if ( cancelled === 1 ) {
			showToast( { message: __( 'Upload cancelled.' ) } );
		}
		return;
	}

	// Single-state shortcuts.
	if ( successes === total ) {
		showToast( {
			message: sprintf(
				/* translators: 1: number of files, 2: destination, such as "Media Library". */
				_n( 'Uploaded %1$d file to %2$s.', 'Uploaded %1$d files to %2$s.', successes ),
				successes,
				target,
			),
		} );
		return;
	}
	if ( cancelled === total ) {
		showToast( { message: __( 'All uploads cancelled.' ) } );
		return;
	}
	if ( failures === total ) {
		showToast( {
			message:
				failures === 1 && failureDetails[ 0 ]
					? failureDetails[ 0 ]
					: sprintf(
						/* translators: %d: number of uploads. */
						_n( '%d upload failed.', '%d uploads failed.', failures ),
						failures,
					),
		} );
		return;
	}

	// Mixed result — assemble the non-zero clauses.
	const parts: string[] = [];
	if ( successes > 0 ) {
		parts.push(
			sprintf(
				/* translators: %d: number of files. */
				_n( 'Uploaded %d file.', 'Uploaded %d files.', successes ),
				successes,
			),
		);
	}
	if ( cancelled > 0 ) {
		parts.push( sprintf(
			/* translators: %d: number of uploads. */
			_n( 'Cancelled %d.', 'Cancelled %d.', cancelled ),
			cancelled,
		) );
	}
	if ( failures > 0 ) {
		parts.push( sprintf(
			/* translators: %d: number of uploads. */
			_n( 'Failed %d.', 'Failed %d.', failures ),
			failures,
		) );
	}
	showToast( { message: parts.join( ' ' ) } );
}
