/**
 * OpenStation — Folder share-settings modal.
 *
 * Imperative `openShareSettingsModal( folderId )` — mounts a
 * `<os-modal>` on `document.body` configured to manage the
 * folder's share list. Owner-only; the caller is expected to
 * have gated on ownership before calling.
 */

import { __, _n, sprintf } from '../i18n';
import { showToast } from '../toast';
import { toastRestFailure } from '../core/rest-failure';
import {
	acceptFileShare,
	acceptShare,
	denyFileShare,
	denyShare,
	inviteFileShare,
	inviteShare,
	listFileShares,
	listPlacements,
	listShares,
	revokeFileShare,
	revokeShare,
	updateShareCapability,
	type RestFileShareShape,
	type RestShareShape,
} from './rest';
import { setFolderPlacements } from './store';
import { setSharesForFolder, sharesStore, upsertShare, removeShare } from './shares-store';

// Side-effect-import every component the modal renders so it
// upgrades the moment the modal is mounted — no waiting on the
// shell-overlays lazy bundle, no race-y "missing import" warning.
import '../ui/components/os-modal/os-modal';
import '../ui/components/os-user-search/os-user-search';
import '../ui/components/os-role-picker/os-role-picker';
import '../ui/components/os-segmented/os-segmented';
import '../ui/components/os-button/os-button';
import '../ui/components/os-toast/os-toast';
// No `os-confirm-dialog` import: the modal renders no confirm
// prompt, and the class belongs to the lazy shell-overlays bundle.
// Pulling it in here registered the tag at boot, which used to make
// the overlays loader think its bundle was already in the tab.

interface OpenOptions {
	folderId: number;
	folderName: string;
	ownerName?: string;
}

/**
 * Build a Read / Read+Write segmented control wired to a callback.
 * Encapsulates the two-segment layout the share modal uses
 * everywhere it needs to pick a capability.
 *
 * The component's default theme assumes a LIGHT surface (selected
 * segment = pure white, unselected text = light gray). The share
 * modal is dark, so we override the inherited theme variables on
 * the host: pill background is a translucent white slab, the
 * selected segment becomes the accent color, unselected text is
 * a high-contrast rgba(255,255,255,…) muted.
 */
function buildCapSegmented(
	initial: 'read' | 'write',
	onChange: ( next: 'read' | 'write' ) => void,
): HTMLElement {
	const segmented = document.createElement( 'os-segmented' );
	segmented.setAttribute( 'value', initial );
	segmented.setAttribute( 'label', __( 'Capability' ) );

	// Dark-theme CSS-variable overrides. These cascade through the
	// component's shadow boundary because custom properties inherit.
	segmented.style.setProperty( '--os-ui-segmented-bg', 'rgba(255,255,255,0.06)' );
	segmented.style.setProperty(
		'--os-window-bg',
		'var(--wp-admin-theme-color, #2271b1)',
	);
	segmented.style.setProperty( '--os-ui-fg', '#fff' );
	segmented.style.setProperty( '--os-ui-fg-muted', 'rgba(255,255,255,0.65)' );

	const segRead = document.createElement( 'os-segment' );
	segRead.setAttribute( 'value', 'read' );
	segRead.textContent = __( 'Read' );
	segmented.appendChild( segRead );

	const segWrite = document.createElement( 'os-segment' );
	segWrite.setAttribute( 'value', 'write' );
	segWrite.textContent = __( 'Read + Write' );
	segmented.appendChild( segWrite );

	segmented.addEventListener( 'os-pick', ( e ) => {
		const detail = ( e as CustomEvent< { value: 'read' | 'write' } > ).detail;
		onChange( detail.value );
	} );
	return segmented;
}

/**
 * Build a small "×" icon button styled for the dark modal. Uses
 * `<os-button>` so it inherits the rest of the design system,
 * but with explicit CSS-variable overrides for legibility on
 * the dark surface.
 */
function buildIconButton(
	label: string,
	onClick: () => void,
	opts: { danger?: boolean } = {},
): HTMLElement {
	const btn = document.createElement( 'os-button' );
	btn.setAttribute( 'variant', 'ghost' );
	btn.setAttribute( 'aria-label', opts.danger ? __( 'Remove' ) : __( 'Dismiss' ) );
	btn.textContent = label;
	const fg = opts.danger ? '#ff8080' : 'rgba(255,255,255,0.75)';
	const border = opts.danger
		? '1px solid rgba(255,128,128,0.45)'
		: '1px solid rgba(255,255,255,0.18)';
	btn.style.setProperty( '--os-ui-button-fg', fg );
	btn.style.setProperty( '--os-ui-button-border', border );
	// Match the segmented control's vertical metrics (~34px total
	// height) so the × button doesn't visually float above the row.
	btn.style.setProperty( '--os-ui-button-padding', '6px 12px' );
	btn.style.setProperty( '--os-ui-button-border-radius', '7px' );
	btn.style.setProperty( '--os-ui-button-min-height', '34px' );
	btn.style.minWidth = '34px';
	btn.style.fontSize = '18px';
	btn.style.lineHeight = '1';
	btn.addEventListener( 'click', onClick );
	return btn;
}

/** The text of an invite dialog: what accepting does, and the access it gives. */
function buildInviteBody( intro: string, access: string ): HTMLElement {
	const body = document.createElement( 'div' );
	const introEl = document.createElement( 'p' );
	introEl.style.cssText = 'margin:0 0 12px;';
	introEl.textContent = intro;
	const accessEl = document.createElement( 'p' );
	accessEl.style.cssText = 'margin:0;opacity:0.75;';
	const value = document.createElement( 'strong' );
	value.textContent = access;
	accessEl.append( __( 'Access level:' ), ' ', value );
	body.append( introEl, accessEl );
	return body;
}

export async function openShareSettingsModal( opts: OpenOptions ): Promise< void > {
	const modal = document.createElement( 'os-modal' );
	modal.setAttribute( 'open', '' );
	modal.setAttribute( 'size', 'lg' );
	modal.setAttribute( 'title', sprintf(
		/* translators: %s: folder or file name. */
		__( 'Share "%s"' ),
		opts.folderName,
	) );
	document.body.appendChild( modal );

	let shares: RestShareShape[] = [];
	let pendingPicks: Array< {
		kind: 'user' | 'role';
		ref: string;
		label: string;
		cap: 'read' | 'write';
	} > = [];

	const renderBody = (): void => {
		modal.innerHTML = '';

		// Owner caption.
		const owner = document.createElement( 'div' );
		owner.style.cssText = 'opacity:0.7;margin-bottom:14px;font-size:12px;';
		owner.textContent = opts.ownerName
			? sprintf(
				/* translators: %s: owner’s name. */
				__( 'Owner: %s — cannot be changed' ),
				opts.ownerName,
			)
			: __( 'Owner cannot be changed' );
		modal.appendChild( owner );

		// Add people row.
		const addPeople = document.createElement( 'div' );
		addPeople.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-bottom:14px;';
		const addPeopleLabel = document.createElement( 'div' );
		addPeopleLabel.textContent = __( 'Add people' );
		addPeopleLabel.style.cssText = 'font-weight:600;';
		addPeople.appendChild( addPeopleLabel );

		const userSearch = document.createElement( 'os-user-search' );
		const excludedUserIds = shares
			.filter( ( s ) => s.principalType === 'user' )
			.map( ( s ) => s.principalRef )
			.concat( pendingPicks.filter( ( p ) => p.kind === 'user' ).map( ( p ) => p.ref ) );
		userSearch.setAttribute( 'exclude', excludedUserIds.join( ',' ) );
		userSearch.setAttribute( 'placeholder', __( 'Search users…' ) );
		userSearch.addEventListener( 'os-user-pick', ( e ) => {
			const detail = ( e as CustomEvent< { user: { id: number; name: string } } > ).detail;
			pendingPicks.push( {
				kind: 'user',
				ref: String( detail.user.id ),
				label: detail.user.name,
				cap: 'read',
			} );
			renderBody();
		} );
		addPeople.appendChild( userSearch );
		modal.appendChild( addPeople );

		// Add roles row.
		const addRoles = document.createElement( 'div' );
		addRoles.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-bottom:14px;';
		const addRolesLabel = document.createElement( 'div' );
		addRolesLabel.textContent = __( 'Add roles' );
		addRolesLabel.style.cssText = 'font-weight:600;';
		addRoles.appendChild( addRolesLabel );

		const rolePicker = document.createElement( 'os-role-picker' );
		const grantedRoles = shares
			.filter( ( s ) => s.principalType === 'role' )
			.map( ( s ) => s.principalRef );
		const pickedRoles = pendingPicks
			.filter( ( p ) => p.kind === 'role' )
			.map( ( p ) => p.ref );
		rolePicker.setAttribute( 'selected', [ ...grantedRoles, ...pickedRoles ].join( ',' ) );
		rolePicker.addEventListener( 'os-role-toggle', ( e ) => {
			const detail = ( e as CustomEvent< { slug: string; selected: boolean } > ).detail;
			// If the role is already a granted share, treat toggle as a revoke.
			const existing = shares.find(
				( s ) => s.principalType === 'role' && s.principalRef === detail.slug,
			);
			if ( existing ) {
				if ( ! detail.selected ) {
					void revoke( existing );
				}
				return;
			}
			if ( detail.selected ) {
				const eligible =
					( window.openStationConfig?.shareEligibleRoles ?? [] ).find(
						( r ) => r.slug === detail.slug,
					);
				pendingPicks.push( {
					kind: 'role',
					ref: detail.slug,
					label: eligible ? eligible.name : detail.slug,
					cap: 'read',
				} );
			} else {
				pendingPicks = pendingPicks.filter(
					( p ) => ! ( p.kind === 'role' && p.ref === detail.slug ),
				);
			}
			renderBody();
		} );
		addRoles.appendChild( rolePicker );
		modal.appendChild( addRoles );

		// Pending picks (not yet sent to server) — show as chips with
		// per-row capability toggle + a "Send invites" action below.
		if ( pendingPicks.length > 0 ) {
			const pendingBlock = document.createElement( 'div' );
			pendingBlock.style.cssText =
				'border:1px dashed rgba(255,255,255,0.18);border-radius:8px;padding:10px;margin-bottom:14px;';
			const pendingTitle = document.createElement( 'div' );
			pendingTitle.textContent = __( 'New invites (not sent yet)' );
			pendingTitle.style.cssText = 'font-weight:600;margin-bottom:6px;font-size:12px;';
			pendingBlock.appendChild( pendingTitle );

			for ( const pick of pendingPicks ) {
				const row = document.createElement( 'div' );
				row.style.cssText =
					'display:flex;align-items:center;gap:8px;padding:4px 0;font-size:13px;';
				const tag = document.createElement( 'span' );
				tag.textContent = pick.kind === 'role' ? sprintf(
					/* translators: %s: role name. */
					__( 'Role: %s' ),
					pick.label,
				) : pick.label;
				tag.style.flex = '1';
				row.appendChild( tag );

				const capSeg = buildCapSegmented( pick.cap, ( next ) => {
					pick.cap = next;
				} );
				row.appendChild( capSeg );

				const removeBtn = buildIconButton( '×', () => {
					pendingPicks = pendingPicks.filter(
						( p ) => ! ( p.kind === pick.kind && p.ref === pick.ref ),
					);
					renderBody();
				} );
				row.appendChild( removeBtn );

				pendingBlock.appendChild( row );
			}

			const sendBtn = document.createElement( 'os-button' );
			sendBtn.setAttribute( 'variant', 'primary' );
			sendBtn.textContent = sprintf(
				/* translators: %d: number of invites. */
				_n( 'Send %d invite', 'Send %d invites', pendingPicks.length ),
				pendingPicks.length,
			);
			sendBtn.style.marginTop = '8px';
			sendBtn.addEventListener( 'click', async () => {
				if ( pendingPicks.length === 0 ) {
					return;
				}
				sendBtn.setAttribute( 'busy', '' );
				sendBtn.setAttribute( 'disabled', '' );
				// Snapshot the picks BEFORE any mutation. Each pick
				// already carries its `cap` so we don't reach into the
				// DOM at send time (the old code did, which broke when
				// the modal re-rendered mid-send).
				const snapshot = pendingPicks.slice();
				let succeeded = 0;
				let firstError: Error | null = null;
				for ( const pick of snapshot ) {
					try {
						// We don't trust the inline response for store
						// updates — `refresh()` below pulls the canonical
						// list. This makes us resilient to a server that
						// happens to ship a parseable-but-truncated body
						// (PHP notice, gzip glitch, etc.).
						await inviteShare( opts.folderId, {
							principalType: pick.kind,
							principalRef: pick.ref,
							capability: pick.cap,
						} );
						succeeded++;
					} catch ( err ) {
						firstError = err as Error;
						break;
					}
				}
				if ( succeeded > 0 ) {
					pendingPicks = pendingPicks.slice( succeeded );
				}
				try {
					await refresh();
				} catch ( _e ) {
					// `refresh()` swallows its own errors via toast.
				}
				if ( firstError ) {
					toastRestFailure( showToast, firstError, { lead: __( 'Could not send invites' ), fallback: __( 'Could not send invites.' ) } );
				} else {
					showToast( {
						message:
							1 === succeeded
								? __( 'Invite sent.' )
								: sprintf(
									/* translators: %d: number of invites. */
									_n( '%d invite sent.', '%d invites sent.', succeeded ),
									succeeded,
								),
					} );
				}
				sendBtn.removeAttribute( 'busy' );
				sendBtn.removeAttribute( 'disabled' );
				renderBody();
			} );
			pendingBlock.appendChild( sendBtn );
			modal.appendChild( pendingBlock );
		}

		// Existing access rows.
		const listTitle = document.createElement( 'div' );
		listTitle.textContent = __( 'Who has access' );
		listTitle.style.cssText = 'font-weight:600;margin:8px 0 6px;';
		modal.appendChild( listTitle );

		if ( shares.length === 0 ) {
			const empty = document.createElement( 'div' );
			empty.textContent = __( 'Only you can see this folder.' );
			empty.style.cssText = 'opacity:0.6;font-size:12px;';
			modal.appendChild( empty );
		} else {
			for ( const s of shares ) {
				const row = document.createElement( 'div' );
				row.style.cssText =
					'display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.04);';

				const label = document.createElement( 'div' );
				label.style.flex = '1';
				label.textContent =
					s.principalType === 'role' ? sprintf(
						/* translators: %s: role name. */
						__( 'Role: %s' ),
						s.displayName,
					) : s.displayName;
				if ( s.state === 'pending' ) {
					const tag = document.createElement( 'span' );
					tag.textContent = ` · ${ __( 'pending' ) }`;
					tag.style.cssText = 'opacity:0.6;font-size:12px;';
					label.appendChild( tag );
				} else if ( s.state === 'denied' ) {
					const tag = document.createElement( 'span' );
					tag.textContent = ` · ${ __( 'denied' ) }`;
					tag.style.cssText = 'color:#d63638;font-size:12px;';
					label.appendChild( tag );
				}
				row.appendChild( label );

				const cap = s.capability === 'write' ? 'write' : 'read';
				const capSeg = buildCapSegmented( cap, ( next ) => {
					void changeCap( s, next );
				} );
				row.appendChild( capSeg );

				const removeBtn = buildIconButton(
					'×',
					() => {
						void revoke( s );
					},
					{ danger: true },
				);
				row.appendChild( removeBtn );

				modal.appendChild( row );
			}
		}

		// Footer. The wrapper itself is the flex container that
		// spaces its buttons — relying on the modal's shadow-DOM
		// slot styles doesn't reliably propagate `gap` to the
		// slotted children across browsers.
		const footer = document.createElement( 'div' );
		footer.setAttribute( 'slot', 'footer' );
		footer.style.display = 'flex';
		footer.style.justifyContent = 'flex-end';
		footer.style.gap = '10px';
		footer.style.flexWrap = 'wrap';
		const doneBtn = document.createElement( 'os-button' );
		doneBtn.setAttribute( 'variant', 'secondary' );
		doneBtn.textContent = __( 'Done' );
		doneBtn.addEventListener( 'click', () => modal.remove() );
		footer.appendChild( doneBtn );
		modal.appendChild( footer );
	};

	const refresh = async (): Promise< void > => {
		try {
			const res = await listShares( opts.folderId );
			shares = res.shares;
			setSharesForFolder( opts.folderId, shares );
		} catch ( err ) {
			toastRestFailure( showToast, err, { lead: __( 'Could not load shares' ), fallback: __( 'Could not load shares.' ) } );
		}
		renderBody();
	};

	const revoke = async ( s: RestShareShape ): Promise< void > => {
		try {
			await revokeShare( opts.folderId, s.id );
			removeShare( opts.folderId, s.id );
			await refresh();
			showToast( { message: __( 'Access revoked.' ) } );
		} catch ( err ) {
			toastRestFailure( showToast, err, { lead: __( 'Could not revoke' ), fallback: __( 'Could not revoke.' ) } );
		}
	};

	const changeCap = async ( s: RestShareShape, cap: 'read' | 'write' ): Promise< void > => {
		try {
			const next = await updateShareCapability( opts.folderId, s.id, cap );
			upsertShare( next );
			await refresh();
		} catch ( err ) {
			toastRestFailure( showToast, err, { lead: __( 'Could not update capability' ), fallback: __( 'Could not update capability.' ) } );
		}
	};

	modal.addEventListener( 'os-modal-cancel', () => modal.remove() );

	renderBody();
	await refresh();
}

/**
 * Owner-facing modal for a single uploaded file
 * (`target_type='file'` shares). Deliberately simpler than the
 * folder modal: user principals only, and NO capability control —
 * file shares are read + download by design (DESKMOD-45's
 * owner-locked model; the write tier does not exist here).
 */
export async function openFileShareModal( opts: {
	fileId: number;
	fileName: string;
} ): Promise< void > {
	const modal = document.createElement( 'os-modal' );
	modal.setAttribute( 'open', '' );
	modal.setAttribute( 'size', 'md' );
	modal.setAttribute( 'title', sprintf(
		/* translators: %s: folder or file name. */
		__( 'Share "%s"' ),
		opts.fileName,
	) );
	document.body.appendChild( modal );

	let shares: RestFileShareShape[] = [];

	const refresh = async (): Promise< void > => {
		try {
			const res = await listFileShares( opts.fileId );
			shares = res.shares;
		} catch ( err ) {
			toastRestFailure( showToast, err, { lead: __( 'Could not load shares' ), fallback: __( 'Could not load shares.' ) } );
		}
		renderBody();
	};

	const renderBody = (): void => {
		modal.innerHTML = '';

		const note = document.createElement( 'div' );
		note.style.cssText = 'opacity:0.7;margin-bottom:14px;font-size:12px;';
		note.textContent =
			__( 'People you share with can view and download this file. Only you can move, rename, or delete it.' );
		modal.appendChild( note );

		const addLabel = document.createElement( 'div' );
		addLabel.textContent = __( 'Add people' );
		addLabel.style.cssText = 'font-weight:600;margin-bottom:6px;';
		modal.appendChild( addLabel );

		const userSearch = document.createElement( 'os-user-search' );
		userSearch.setAttribute(
			'exclude',
			shares.map( ( s ) => s.principalRef ).join( ',' ),
		);
		userSearch.setAttribute( 'placeholder', __( 'Search users…' ) );
		userSearch.addEventListener( 'os-user-pick', ( e ) => {
			const detail = ( e as CustomEvent< { user: { id: number; name: string } } > )
				.detail;
			void ( async () => {
				try {
					await inviteFileShare( opts.fileId, detail.user.id );
					showToast( { message: sprintf(
						/* translators: %s: person’s name. */
						__( 'Invite sent to %s.' ),
						detail.user.name,
					) } );
				} catch ( err ) {
					toastRestFailure( showToast, err, { lead: __( 'Could not invite' ), fallback: __( 'Could not invite.' ) } );
				}
				await refresh();
			} )();
		} );
		modal.appendChild( userSearch );

		const listTitle = document.createElement( 'div' );
		listTitle.textContent = __( 'Who has access' );
		listTitle.style.cssText = 'font-weight:600;margin:14px 0 6px;';
		modal.appendChild( listTitle );

		if ( shares.length === 0 ) {
			const empty = document.createElement( 'div' );
			empty.textContent = __( 'Only you can see this file.' );
			empty.style.cssText = 'opacity:0.6;font-size:12px;';
			modal.appendChild( empty );
		} else {
			for ( const s of shares ) {
				const row = document.createElement( 'div' );
				row.style.cssText =
					'display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.04);';
				const label = document.createElement( 'div' );
				label.style.flex = '1';
				const display = ( s as { displayName?: string } ).displayName;
				label.textContent = display || sprintf(
					/* translators: %s: user ID. */
					__( 'User #%s' ),
					s.principalRef,
				);
				if ( s.state === 'pending' ) {
					const tag = document.createElement( 'span' );
					tag.textContent = ` · ${ __( 'pending' ) }`;
					tag.style.cssText = 'opacity:0.6;font-size:12px;';
					label.appendChild( tag );
				} else if ( s.state === 'denied' ) {
					const tag = document.createElement( 'span' );
					tag.textContent = ` · ${ __( 'denied' ) }`;
					tag.style.cssText = 'color:#d63638;font-size:12px;';
					label.appendChild( tag );
				}
				row.appendChild( label );

				const cap = document.createElement( 'span' );
				cap.textContent = __( 'Read + download' );
				cap.style.cssText = 'opacity:0.6;font-size:12px;';
				row.appendChild( cap );

				const removeBtn = buildIconButton(
					'×',
					() => {
						void ( async () => {
							try {
								await revokeFileShare( opts.fileId, s.id );
								showToast( { message: __( 'Access revoked.' ) } );
							} catch ( err ) {
								toastRestFailure( showToast, err, { lead: __( 'Could not revoke' ), fallback: __( 'Could not revoke.' ) } );
							}
							await refresh();
						} )();
					},
					{ danger: true },
				);
				row.appendChild( removeBtn );
				modal.appendChild( row );
			}
		}

		const footer = document.createElement( 'div' );
		footer.setAttribute( 'slot', 'footer' );
		footer.style.cssText =
			'display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;';
		const doneBtn = document.createElement( 'os-button' );
		doneBtn.setAttribute( 'variant', 'secondary' );
		doneBtn.textContent = __( 'Done' );
		doneBtn.addEventListener( 'click', () => modal.remove() );
		footer.appendChild( doneBtn );
		modal.appendChild( footer );
	};

	modal.addEventListener( 'os-modal-cancel', () => modal.remove() );

	renderBody();
	await refresh();
}

/**
 * Recipient-facing modal for a FILE share invite. Same
 * Accept / Deny / Decide-later flow as the folder variant, minus
 * the capability line (file shares are always read + download).
 */
export function openPendingFileInviteModal( invite: {
	id: number;
	fileId: number;
	fileName?: string;
	ownerName?: string;
} ): Promise< 'accepted' | 'denied' | 'dismissed' > {
	return new Promise( ( resolve ) => {
		const modal = document.createElement( 'os-modal' );
		modal.setAttribute( 'open', '' );
		modal.setAttribute(
			'title',
			invite.fileName
				? sprintf(
					/* translators: 1: person’s name, 2: folder or file name. */
					__( '%1$s shared "%2$s" with you' ),
					invite.ownerName ?? __( 'Someone' ),
					invite.fileName,
				)
				: __( 'File shared with you' ),
		);

		modal.appendChild(
			buildInviteBody(
				__( 'Accept the invite to add this file to your desktop.' ),
				__( 'Read + download' ),
			),
		);

		const footer = document.createElement( 'div' );
		footer.setAttribute( 'slot', 'footer' );
		footer.style.cssText =
			'display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;';

		const laterBtn = document.createElement( 'os-button' );
		laterBtn.setAttribute( 'variant', 'secondary' );
		laterBtn.textContent = __( 'Decide later' );
		laterBtn.addEventListener( 'click', () => {
			modal.remove();
			resolve( 'dismissed' );
		} );

		const denyBtn = document.createElement( 'os-button' );
		denyBtn.setAttribute( 'variant', 'danger' );
		denyBtn.textContent = __( 'Deny' );
		denyBtn.addEventListener( 'click', async () => {
			denyBtn.setAttribute( 'busy', '' );
			denyBtn.setAttribute( 'disabled', '' );
			try {
				await denyFileShare( invite.fileId, invite.id );
				sharesStore().state.deniedFiles.add( invite.fileId );
				sharesStore().notify();
				modal.remove();
				resolve( 'denied' );
			} catch ( err ) {
				toastRestFailure( showToast, err, { lead: __( 'Could not deny' ), fallback: __( 'Could not deny.' ) } );
				denyBtn.removeAttribute( 'busy' );
				denyBtn.removeAttribute( 'disabled' );
			}
		} );

		const acceptBtn = document.createElement( 'os-button' );
		acceptBtn.setAttribute( 'variant', 'primary' );
		acceptBtn.textContent = __( 'Accept' );
		acceptBtn.addEventListener( 'click', async () => {
			acceptBtn.setAttribute( 'busy', '' );
			acceptBtn.setAttribute( 'disabled', '' );
			try {
				await acceptFileShare( invite.fileId, invite.id );
				// Pull the canonical root list so the new tile paints
				// without waiting for the next heartbeat tick.
				try {
					const res = await listPlacements( 0 );
					setFolderPlacements( 0, res.placements );
				} catch ( _e ) {
					// Non-fatal.
				}
				modal.remove();
				resolve( 'accepted' );
			} catch ( err ) {
				toastRestFailure( showToast, err, { lead: __( 'Could not accept' ), fallback: __( 'Could not accept.' ) } );
				acceptBtn.removeAttribute( 'busy' );
				acceptBtn.removeAttribute( 'disabled' );
			}
		} );

		footer.appendChild( laterBtn );
		footer.appendChild( denyBtn );
		footer.appendChild( acceptBtn );
		modal.appendChild( footer );

		modal.addEventListener( 'os-modal-cancel', () => {
			modal.remove();
			resolve( 'dismissed' );
		} );

		document.body.appendChild( modal );
	} );
}

/**
 * Recipient-facing modal: shows an invite and offers
 * Accept / Deny / Decide later. Returns when the user makes
 * a decision (or dismisses without deciding).
 */
export function openPendingInviteModal( invite: {
	id: number;
	folderId: number;
	folderName?: string;
	ownerName?: string;
	capability: string;
} ): Promise< 'accepted' | 'denied' | 'dismissed' > {
	return new Promise( ( resolve ) => {
		const modal = document.createElement( 'os-modal' );
		modal.setAttribute( 'open', '' );
		modal.setAttribute( 'title', invite.folderName
			? sprintf(
				/* translators: 1: person’s name, 2: folder or file name. */
				__( '%1$s shared "%2$s" with you' ),
				invite.ownerName ?? __( 'Someone' ),
				invite.folderName,
			)
			: __( 'Folder shared with you' ) );

		modal.appendChild(
			buildInviteBody(
				__( 'Accept the invite to add this folder to your desktop.' ),
				invite.capability === 'write' ? __( 'Read + Write' ) : __( 'Read' ),
			),
		);

		const footer = document.createElement( 'div' );
		footer.setAttribute( 'slot', 'footer' );
		// Light-DOM flex on the footer wrapper — the most reliable
		// way to space the slotted buttons. Shadow-DOM slot styles
		// don't always propagate `gap` to children across browsers.
		footer.style.display = 'flex';
		footer.style.justifyContent = 'flex-end';
		footer.style.gap = '10px';
		footer.style.flexWrap = 'wrap';

		const laterBtn = document.createElement( 'os-button' );
		laterBtn.setAttribute( 'variant', 'secondary' );
		laterBtn.textContent = __( 'Decide later' );
		laterBtn.addEventListener( 'click', () => {
			modal.remove();
			resolve( 'dismissed' );
		} );

		const denyBtn = document.createElement( 'os-button' );
		denyBtn.setAttribute( 'variant', 'danger' );
		denyBtn.textContent = __( 'Deny' );
		denyBtn.addEventListener( 'click', async () => {
			denyBtn.setAttribute( 'busy', '' );
			denyBtn.setAttribute( 'disabled', '' );
			try {
				await denyShare( invite.folderId, invite.id );
				sharesStore().state.deniedFolders.add( invite.folderId );
				sharesStore().notify();
				modal.remove();
				resolve( 'denied' );
			} catch ( err ) {
				toastRestFailure( showToast, err, { lead: __( 'Could not deny' ), fallback: __( 'Could not deny.' ) } );
				denyBtn.removeAttribute( 'busy' );
				denyBtn.removeAttribute( 'disabled' );
			}
		} );

		const acceptBtn = document.createElement( 'os-button' );
		acceptBtn.setAttribute( 'variant', 'primary' );
		acceptBtn.textContent = __( 'Accept' );
		acceptBtn.addEventListener( 'click', async () => {
			acceptBtn.setAttribute( 'busy', '' );
			acceptBtn.setAttribute( 'disabled', '' );
			try {
				await acceptShare( invite.folderId, invite.id );
				// The server just created our placement of the
				// shared folder at parent_id=0. Pull the canonical
				// root placement list so the new tile appears on
				// the desktop without waiting for the next
				// heartbeat tick (which can take up to ~60s).
				try {
					const res = await listPlacements( 0 );
					setFolderPlacements( 0, res.placements );
				} catch ( _e ) {
					// Non-fatal — heartbeat will eventually sync.
				}
				modal.remove();
				resolve( 'accepted' );
			} catch ( err ) {
				toastRestFailure( showToast, err, { lead: __( 'Could not accept' ), fallback: __( 'Could not accept.' ) } );
				acceptBtn.removeAttribute( 'busy' );
				acceptBtn.removeAttribute( 'disabled' );
			}
		} );

		footer.appendChild( laterBtn );
		footer.appendChild( denyBtn );
		footer.appendChild( acceptBtn );
		modal.appendChild( footer );

		modal.addEventListener( 'os-modal-cancel', () => {
			modal.remove();
			resolve( 'dismissed' );
		} );

		document.body.appendChild( modal );
	} );
}
