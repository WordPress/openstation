/**
 * OpenStation — Media Library entries on upload tiles.
 *
 * A file dragged onto the desktop lives in desktop storage, not the
 * Media Library. These tile-menu entries are the way across:
 *
 *   Add to Media Library      — any stored file the site would
 *                               accept as an upload (`file.isMedia`,
 *                               decided server-side and filterable
 *                               there). Multi-select aware: one call
 *                               per file, one toast for the batch.
 *   Start a post with this…   — images only. The server copies the
 *   Start a page with this…     file into the Media Library, creates
 *                               an auto-draft with the image block
 *                               and featured image in place, and the
 *                               edit screen opens in a window.
 *
 * The copy is idempotent per stored file, so "Add" twice, or "Add"
 * then "Start a post", never duplicates the attachment.
 *
 * Contributed through the public `os.files.tile-menu` filter, like
 * every other built-in entry, so a plugin can reorder or hide them.
 * Activated once on boot from `src/desktop-files/index.ts`.
 */

import { __, _n, sprintf } from '../i18n';
import { addFilter } from '../hooks';
import { showToast } from '../toast';
import { toastRestFailure } from '../core/rest-failure';
import { openUrlWindow } from './open';
import {
	addUploadToMediaLibrary,
	startPostFromUpload,
	type RestMediaAttachmentShape,
	type RestPlacementShape,
} from './rest';
import type { TileMenuItem } from './tile-menu';
import type { DesktopConfig } from '../types';

function mediaConfig(): Partial< NonNullable< DesktopConfig[ 'desktopStorage' ] > > {
	return window.openStationConfig?.desktopStorage ?? {};
}

interface UploadFields {
	isMedia?: boolean;
	kind?: string;
}

/** The stored-file id of a media-capable upload tile, or `null`. */
function mediaFileId( placement: RestPlacementShape ): number | null {
	if ( placement.file.type !== 'upload' ) {
		return null;
	}
	if ( ( placement.file as UploadFields ).isMedia !== true ) {
		return null;
	}
	const id = Number( placement.file.ref );
	return Number.isFinite( id ) && id > 0 ? id : null;
}

function isImage( placement: RestPlacementShape ): boolean {
	return ( placement.file as UploadFields ).kind === 'image';
}

/** The toast for one file added — with the attachment a click away. */
function toastAdded( attachment: RestMediaAttachmentShape ): void {
	showToast( {
		message: attachment.created
			? __( 'Added to the Media Library.' )
			: __( 'Already in the Media Library.' ),
		action: {
			label: __( 'Open' ),
			onClick: () => {
				openUrlWindow( {
					url: attachment.editUrl,
					title: attachment.title || __( 'Attachment' ),
					icon: 'dashicons-admin-media',
				} );
			},
		},
	} );
}

async function addOne( fileId: number ): Promise< void > {
	try {
		toastAdded( await addUploadToMediaLibrary( fileId ) );
	} catch ( err ) {
		toastRestFailure( showToast, err, { lead: __( 'Could not add to the Media Library' ), fallback: __( 'Could not add to the Media Library.' ) } );
	}
}

/**
 * The batched runner, ONE reference for every entry that declares
 * it — the resolver batches by identity, so a shared reference is
 * what turns a multi-selection into one toast.
 */
const addMany = async ( placements: RestPlacementShape[] ): Promise< void > => {
	let added = 0;
	let existing = 0;
	let failed = 0;
	for ( const placement of placements ) {
		const fileId = mediaFileId( placement );
		if ( fileId === null ) {
			continue;
		}
		try {
			const res = await addUploadToMediaLibrary( fileId );
			if ( res.created ) {
				added += 1;
			} else {
				existing += 1;
			}
		} catch {
			failed += 1;
		}
	}
	const parts: string[] = [];
	if ( added > 0 ) {
		parts.push( sprintf(
			/* translators: %d: number of files. */
			_n( 'Added %d file to the Media Library.', 'Added %d files to the Media Library.', added ),
			added,
		) );
	}
	if ( existing > 0 ) {
		parts.push( sprintf(
			/* translators: %d: number of files. */
			_n( '%d already there.', '%d already there.', existing ),
			existing,
		) );
	}
	if ( failed > 0 ) {
		parts.push( sprintf(
			/* translators: %d: number of files. */
			_n( '%d could not be added.', '%d could not be added.', failed ),
			failed,
		) );
	}
	if ( parts.length > 0 ) {
		showToast( { message: parts.join( ' ' ) } );
	}
};

async function startPost( fileId: number, postType: 'post' | 'page' ): Promise< void > {
	try {
		const res = await startPostFromUpload( fileId, postType );
		const opened = openUrlWindow( {
			url: res.editUrl,
			title: postType === 'page' ? __( 'Add New Page' ) : __( 'Add New Post' ),
			icon: postType === 'page' ? 'dashicons-admin-page' : 'dashicons-admin-post',
		} );
		if ( ! opened ) {
			window.location.href = res.editUrl;
		}
	} catch ( err ) {
		toastRestFailure( showToast, err, { lead: postType === 'page' ? __( 'Could not start a page' ) : __( 'Could not start a post' ), fallback: postType === 'page' ? __( 'Could not start a page.' ) : __( 'Could not start a post.' ) } );
	}
}

/**
 * Boot — register the tile-menu entries.
 */
export function installMediaMenuItems(): void {
	addFilter(
		'os.files.tile-menu',
		'desktop-mode/media-library',
		(
			items: TileMenuItem[],
			placement: RestPlacementShape,
		): TileMenuItem[] => {
			const fileId = mediaFileId( placement );
			if ( fileId === null ) {
				return items;
			}
			const config = mediaConfig();
			if ( ! config.canAddToMedia ) {
				return items;
			}

			items.push( {
				id: 'desktop-mode/upload-add-to-media',
				label: __( 'Add to Media Library' ),
				icon: 'dashicons-admin-media',
				sort: 50,
				multi: true,
				bulkLabel: ( n ) => sprintf(
					/* translators: %d: number of files. */
					_n( 'Add %d file to Media Library', 'Add %d files to Media Library', n ),
					n,
				),
				bulk: addMany,
				onClick: () => addOne( fileId ),
			} );

			if ( ! isImage( placement ) ) {
				return items;
			}
			if ( config.canStartPost ) {
				items.push( {
					id: 'desktop-mode/upload-start-post',
					label: __( 'Start a post with this image' ),
					icon: 'dashicons-admin-post',
					sort: 55,
					onClick: () => startPost( fileId, 'post' ),
				} );
			}
			if ( config.canStartPage ) {
				items.push( {
					id: 'desktop-mode/upload-start-page',
					label: __( 'Start a page with this image' ),
					icon: 'dashicons-admin-page',
					sort: 56,
					onClick: () => startPost( fileId, 'page' ),
				} );
			}
			return items;
		},
	);
}
