/**
 * OpenStation — generic tile spec + renderer.
 *
 * One canonical `<button class="os-file-tile">` everywhere
 * a tile shows up — desktop wallpaper, folder windows, the My
 * WordPress sections (Posts, Pages, Users, Media, drill-in usage),
 * and any plugin surface that wants the same visual chrome.
 *
 * The function is intentionally pure DOM: it returns a button with
 * the right children + data-* attributes + status ribbon, but
 * doesn't wire click / dblclick / pointerdown. Callers attach the
 * behavior they need (open vs select, navigate vs single-click,
 * drag-out via `attachTileDragOut`). That split is the whole point
 * — it's what lets My WordPress's "click to select" coexist with
 * the desktop's "double-click to open" without forking the renderer.
 *
 * The legacy `buildTile(placement, folderId)` in `file-tile.ts`
 * keeps its placement-specific contract and now sits on top of
 * this generic renderer via a `placementToSpec()` adapter so the
 * `os.files.tile-*` hook surface is unchanged for plugin
 * authors.
 */

import { _n, sprintf } from '../i18n';
import { TILE_CLASS, getDragManager } from '../ui/components/os-tile/os-tile';
import { applyFilters } from '../hooks';
import type { ShortcutDragData } from './drag-payloads';

// Re-export so existing consumers (`file-tile.ts`, downstream) keep
// pulling the canonical class from the desktop-files entry without
// caring that the source moved into the component.
export { TILE_CLASS };

/**
 * Status-ribbon discriminators we recognize. Any string is accepted
 * at runtime — callers pass the raw post status — but only these
 * four light up a ribbon (everything else is treated as "no ribbon").
 *
 * @public
 */
export type TileStatus = 'draft' | 'pending' | 'private' | 'future' | string;

/**
 * Generic tile-render input. The renderer reads only what it
 * needs; callers can leave most fields empty and still get the
 * canonical visual chrome.
 *
 * @public
 */
export interface TileSpec {
	/** File-type slug — `'post'`, `'user'`, `'attachment'`, … */
	type: string;
	/** Opaque entity reference (post id as string, etc.). */
	ref: string;
	/** Visible label. */
	label: string;
	/** Dashicon class, http(s) URL, or data: URI. Ignored if `thumbnail` is set. */
	icon?: string;
	/**
	 * Preview image URL (replaces the icon for media tiles + the
	 * desktop link favicon). Renders as `<img class="…__preview">`.
	 */
	thumbnail?: string;
	/**
	 * Layout role:
	 *   - `'entry'`  — leaf entity (post, user, media). Default.
	 *   - `'folder'` — folder/section tile (different highlight).
	 *
	 * Maps to a class modifier the desktop / My WordPress CSS reads.
	 */
	role?: 'folder' | 'entry';
	/**
	 * WordPress post status — surfaces as the diagonal corner
	 * ribbon (`Draft` / `Pending` / `Private` / `Scheduled`) on
	 * non-`publish` values. Omit / pass `'publish'` for no ribbon.
	 *
	 * The ribbon visibility is also gated by the per-user
	 * `showPostStatusRibbons` OS setting — callers don't need to
	 * check it themselves, the renderer does.
	 */
	status?: TileStatus;
	/**
	 * Absolute (x, y) for canvas-positioned surfaces (desktop,
	 * folder windows, My WordPress Posts/Pages canvas). Omit for
	 * flow layouts (My WordPress Media grid, drill-in usage grid).
	 */
	x?: number;
	y?: number;
	/**
	 * Extra data-* attributes — e.g. `placementId` / `folderId`
	 * for desktop files, `postId` / `mediaId` for My WordPress.
	 * Keys are coerced to kebab-case data attribute names.
	 */
	dataset?: Record< string, string | number | undefined >;
	/**
	 * Free-form metadata available to decoration hooks. Mirrors
	 * `placement.meta` from the desktop-files contract.
	 */
	meta?: Record< string, unknown >;
	/** Extra class names appended to the canonical `TILE_CLASS`. */
	extraClasses?: string[];
	/**
	 * Optional `aria-label` override. Falls back to `label`.
	 */
	ariaLabel?: string;
	/**
	 * Visual signal that the underlying entity has been removed —
	 * mirrors the `os-file-tile--missing` modifier the
	 * desktop-files renderer uses.
	 */
	missing?: boolean;
	/**
	 * Visual signal that the viewer doesn't have permission to
	 * open the underlying entity — mirrors the
	 * `os-file-tile--access-gated` modifier.
	 */
	accessGated?: boolean;
}

/**
 * Build a tile from a spec by instantiating a `<os-tile>` element
 * and reflecting the spec fields onto it as attributes. The
 * component owns the DOM rendering (icon vs thumbnail decision,
 * status ribbon, lock badge, drag-out wiring).
 *
 * Returns the `<os-tile>` host so callers can attach event
 * listeners (`click`, `dblclick`, `contextmenu`) directly — those
 * events bubble up from the inner button.
 *
 * @public
 */
export function buildTileFromSpec( spec: TileSpec ): HTMLElement {
	const tile = document.createElement( 'os-tile' );

	tile.setAttribute( 'type', spec.type );
	tile.setAttribute( 'ref', spec.ref );
	tile.setAttribute( 'label', spec.label );
	if ( spec.icon ) {
		tile.setAttribute( 'icon', spec.icon );
	}
	if ( spec.thumbnail ) {
		tile.setAttribute( 'thumbnail', spec.thumbnail );
	}
	if ( spec.role ) {
		tile.setAttribute( 'kind', spec.role );
	}
	if ( spec.status ) {
		tile.setAttribute( 'status', spec.status );
	}
	if ( spec.missing ) {
		tile.setAttribute( 'missing', '' );
	}
	if ( spec.accessGated ) {
		tile.setAttribute( 'access-gated', '' );
	}

	// Host-level data-* attrs (e.g. placementId, folderId, mediaId)
	// so existing selectors / tests can find the tile by id.
	if ( spec.dataset ) {
		for ( const [ key, raw ] of Object.entries( spec.dataset ) ) {
			if ( raw === undefined || raw === null ) {
				continue;
			}
			( tile as HTMLElement ).dataset[ key ] = String( raw );
		}
	}

	// Modifier classes (`__media-tile`, `__tile--user`, etc.) ride
	// on the host so external CSS in `my-wordpress.css` and
	// `desktop-files.css` keeps applying.
	if ( Array.isArray( spec.extraClasses ) ) {
		for ( const c of spec.extraClasses ) {
			if ( c ) {
				tile.classList.add( c );
			}
		}
	}

	// Plugin extension point: tweak the class list before the
	// component paints. `applyFilters` is sync, so the result lands
	// before the first render pass.
	const classFiltered = applyFilters< string, [ TileSpec ] >(
		'os.tile.class',
		tile.className,
		spec,
	);
	if ( classFiltered && classFiltered !== tile.className ) {
		tile.className = classFiltered;
	}

	if ( typeof spec.x === 'number' && typeof spec.y === 'number' ) {
		tile.style.position = 'absolute';
		tile.style.left = `${ spec.x }px`;
		tile.style.top = `${ spec.y }px`;
	}

	return tile;
}

/**
 * Ghost for a multi-item drag: the grabbed tile, with the rest of the
 * set implied by a stack behind it and stated by a count badge.
 *
 * A ghost showing only the grabbed tile would say "you are moving one
 * thing" while five move — and the count is the part users check
 * before releasing over the Trash.
 *
 * @public
 */
export function buildDragStackGhost(
	tile: HTMLElement,
	count: number,
): HTMLElement {
	const wrap = document.createElement( 'div' );
	wrap.className = 'os-drag-stack';
	const rect = tile.getBoundingClientRect();
	wrap.style.width = `${ rect.width }px`;
	wrap.style.height = `${ rect.height }px`;

	const clone = tile.cloneNode( true ) as HTMLElement;
	clone.removeAttribute( 'id' );
	// The clone is decoration — strip the state that would make it
	// read as selected or interactive inside the ghost.
	clone.removeAttribute( 'selected' );
	clone.removeAttribute( 'aria-selected' );
	clone.classList.remove( `${ TILE_CLASS }--selected` );
	clone.style.left = '0px';
	clone.style.top = '0px';
	clone.style.position = 'relative';
	wrap.appendChild( clone );

	const badge = document.createElement( 'span' );
	badge.className = 'os-drag-stack__count';
	badge.textContent = String( count );
	wrap.appendChild( badge );
	return wrap;
}

/**
 * Drag-out payload — what the drag manager carries when the user
 * lifts a tile and drops it on a desktop-files surface (wallpaper,
 * folder window). The receiving drop target creates a placement
 * with `{ kind, ref }` resolved against the file-type registry.
 *
 * @public
 */
export interface TileDragOutPayload {
	/** File-type slug — `'post'`, `'user'`, `'attachment'`, … */
	kind: string;
	/** Opaque ref — entity id as string. */
	ref: string;
	/** Optional human-readable label for diagnostics + ghost. */
	title?: string;
	/** Optional dashicon class for the ghost. */
	icon?: string;
	/**
	 * Source-side My WordPress entity id (`'posts'`, `'pages'`,
	 * `'users'`, plugin-defined). Forwarded onto `ShortcutDragData
	 * .entityId` so drop targets that need to act on the source
	 * entity (notably the recycle bin's drag-to-trash) can resolve
	 * which REST endpoint the `ref` belongs to.
	 */
	entityId?: string;
	/**
	 * Optional cross-frame bridge payload. When set the shell fans
	 * this into `wp.os.dragBridge` while the gesture is live so
	 * iframe receivers (Gutenberg drop-receiver, future Media Library
	 * receiver) can insert a block on `os-drop`. See
	 * `ShortcutDragData.bridgePayload`.
	 */
	bridgePayload?: import( '../drag-bridge' ).DragBridgePayload;
}

/**
 * Wire a tile so a primary-button drag emits the standard
 * `'shortcut'` payload via the DragManager. Single source of
 * truth — no builder duplicates this pointerdown dance any more.
 *
 * @public
 *
 * @param tile            Tile element from `buildTileFromSpec`.
 * @param payload         What the drop target receives.
 * @param onClick         Optional hook fired on a sub-threshold gesture
 *                        (pointerdown without a drag). Most My WordPress
 *                        builders use it to hide the hover tooltip.
 * @param opts            Multi-drag options.
 * @param opts.resolveSet Asked, at lift time, for every entity the
 *                        gesture should carry — the surface's current
 *                        selection when this tile is part of it. Return an
 *                        empty array (or omit it) for a single-item drag.
 */
export function attachTileDragOut(
	tile: HTMLElement,
	payload: TileDragOutPayload,
	onClick?: () => void,
	opts: { resolveSet?: () => TileDragOutPayload[] } = {},
): void {
	tile.addEventListener( 'pointerdown', ( e: PointerEvent ) => {
		if ( e.button !== 0 ) {
			return;
		}
		// A modifier means the user is composing a selection, not
		// picking the tile up — see the same guard in the desktop
		// layer's `attachTileDrag`.
		if ( e.shiftKey || e.ctrlKey || e.metaKey ) {
			return;
		}
		const dragManager = getDragManager();
		if ( ! dragManager ) {
			return;
		}
		const rect = tile.getBoundingClientRect();
		// The surface answers "is this tile part of a selection, and
		// if so what's in it?" — the tile itself has no idea.
		const set = opts.resolveSet?.() ?? [];
		const many = set.length > 1 ? set : [];
		dragManager.start( {
			payload: {
				type: 'shortcut',
				source: tile,
				data: {
					kind: payload.kind,
					ref: payload.ref,
					title: payload.title,
					icon: payload.icon,
					entityId: payload.entityId,
					bridgePayload: payload.bridgePayload,
					// Only present for a real multi-drag, so single-item
					// payloads stay byte-identical to what every
					// existing drop target was written against.
					...( many.length > 0 ? { items: many } : {} ),
				} satisfies ShortcutDragData,
				ghost: {
					offsetX: e.clientX - rect.left,
					offsetY: e.clientY - rect.top,
					element:
						many.length > 0
							? buildDragStackGhost( tile, many.length )
							: undefined,
					hint:
						many.length > 0
							? {
								accept: sprintf(
									/* translators: %d: number of items. */
									_n( 'Add %d item here', 'Add %d items here', many.length ),
									many.length,
								),
								reject: sprintf(
									/* translators: %d: number of items. */
									_n( 'Can’t drop %d item here', 'Can’t drop %d items here', many.length ),
									many.length,
								),
								neutral: sprintf(
									/* translators: %d: number of items. */
									_n( 'Dragging %d item', 'Dragging %d items', many.length ),
									many.length,
								),
							}
							: undefined,
				},
			},
			origin: e,
			onClickOnly: onClick,
		} );
	} );
}
