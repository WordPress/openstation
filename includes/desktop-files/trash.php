<?php
/**
 * OpenStation — Files-on-the-Desktop trash + restore + purge.
 *
 * Both placements and folders soft-trash before they ever hit the
 * physical row delete. Trashed rows live in the same tables (with
 * `trashed_at_ms` / `trashed_by` columns set; `trashed_via_folder`
 * on placements when the trash cascaded from a folder), so:
 *
 *   - Active queries always filter `trashed_at_ms IS NULL`.
 *   - The recycle bin lists `trashed_at_ms IS NOT NULL`.
 *   - Restore is a single column flip; no row resurrection.
 *   - Folder restore brings back its trashed-via-cascade children
 *     by their `trashed_via_folder` marker, so the original layout
 *     is preserved with no fuzzy time-window heuristics.
 *
 * Every public function gates on a permission filter and emits
 * before/after actions. Plugins can:
 *
 *   - Veto any trash / restore / purge (`*_user_can_*` filters).
 *   - Observe any state transition (`*_before_*` / `*_after_*`).
 *   - React to recycle-bin list / restore / purge of the new types
 *     via the existing recycle-bin hooks (`openstation_recycle_bin_*`).
 *
 * @package OpenStation
 */

defined( 'ABSPATH' ) || exit;

/*
================================================================== *
 *  Capability gates.
 * ==================================================================
 */

/**
 * Default ownership check shared by every trash / restore / purge
 * capability gate: the acting user must be the row's `owner_id`.
 *
 * @access private
 *
 * @param int   $user_id Acting user.
 * @param array $row     Placement or folder row.
 * @return bool
 */
function openstation_files_user_owns_row( $user_id, $row ) {
	$user_id = (int) $user_id;
	return ( $user_id > 0 )
		&& isset( $row['owner_id'] )
		&& (int) $row['owner_id'] === $user_id;
}

/**
 * Whether the given user can trash a placement they own. Defaults
 * to ownership; plugins can broaden via filter.
 *
 * @param int   $user_id Acting user.
 * @param array $row     Placement row (raw from DB or normalized).
 * @return bool
 */
function openstation_files_user_can_trash_placement( $user_id, $row ) {
	/**
	 * Filter whether the user can trash this placement.
	 *
	 * @param bool  $can     Default: ownership match.
	 * @param int   $user_id Acting user.
	 * @param array $row     Placement row.
	 */
	return (bool) apply_filters(
		'openstation_files_user_can_trash_placement',
		openstation_files_user_owns_row( $user_id, $row ),
		(int) $user_id,
		$row
	);
}

/**
 * Whether the given user can restore a trashed placement.
 *
 * @param int   $user_id Acting user.
 * @param array $row     Placement row (already trashed).
 * @return bool
 */
function openstation_files_user_can_restore_placement( $user_id, $row ) {
	/**
	 * @param bool  $can
	 * @param int   $user_id
	 * @param array $row
	 */
	return (bool) apply_filters(
		'openstation_files_user_can_restore_placement',
		openstation_files_user_owns_row( $user_id, $row ),
		(int) $user_id,
		$row
	);
}

/**
 * Whether the given user can permanently purge a trashed placement.
 *
 * @param int   $user_id Acting user.
 * @param array $row     Placement row.
 * @return bool
 */
function openstation_files_user_can_purge_placement( $user_id, $row ) {
	/**
	 * @param bool  $can
	 * @param int   $user_id
	 * @param array $row
	 */
	return (bool) apply_filters(
		'openstation_files_user_can_purge_placement',
		openstation_files_user_owns_row( $user_id, $row ),
		(int) $user_id,
		$row
	);
}

/**
 * Whether the given user can trash a folder. Default: folder owner.
 *
 * @param int   $user_id Acting user.
 * @param array $row     Folder row.
 * @return bool
 */
function openstation_files_user_can_trash_folder( $user_id, $row ) {
	/**
	 * @param bool  $can
	 * @param int   $user_id
	 * @param array $row
	 */
	return (bool) apply_filters(
		'openstation_files_user_can_trash_folder',
		openstation_files_user_owns_row( $user_id, $row ),
		(int) $user_id,
		$row
	);
}

/**
 * Whether the given user can restore a trashed folder.
 *
 * @param int   $user_id Acting user.
 * @param array $row     Folder row.
 * @return bool
 */
function openstation_files_user_can_restore_folder( $user_id, $row ) {
	/**
	 * @param bool  $can
	 * @param int   $user_id
	 * @param array $row
	 */
	return (bool) apply_filters(
		'openstation_files_user_can_restore_folder',
		openstation_files_user_owns_row( $user_id, $row ),
		(int) $user_id,
		$row
	);
}

/**
 * Whether the given user can permanently purge a trashed folder.
 *
 * @param int   $user_id Acting user.
 * @param array $row     Folder row.
 * @return bool
 */
function openstation_files_user_can_purge_folder( $user_id, $row ) {
	/**
	 * @param bool  $can
	 * @param int   $user_id
	 * @param array $row
	 */
	return (bool) apply_filters(
		'openstation_files_user_can_purge_folder',
		openstation_files_user_owns_row( $user_id, $row ),
		(int) $user_id,
		$row
	);
}

/*
================================================================== *
 *  Ancestry snapshot + resurrection.
 *
 *  When a placement is soft-trashed we capture every folder in
 *  its parent chain into a JSON blob on `placements.trashed_meta`.
 *  Restoring later walks that chain top-down: folders that are
 *  still alive are reused, trashed folders cascade-restore, and
 *  hard-deleted folders are recreated (with new ids; the chain is
 *  rewritten as it walks). The placement comes back at the same
 *  visual position inside the (possibly resurrected) parent.
 * ==================================================================
 */

/**
 * Walk up `$parent_id` through the folders + placements tables and
 * return the parent chain root-first.
 *
 * Each entry shape:
 *
 *     array(
 *         'folder_id'           => int,
 *         'folder_name'         => string,
 *         'folder_share_mode'   => string,
 *         'folder_share_meta'   => array|null,
 *         'folder_owner_id'     => int,
 *         'placement_parent_id' => int, // parent of this folder's placement
 *         'placement_x'         => int,
 *         'placement_y'         => int,
 *     )
 *
 * Returns `[]` for a root-level placement (`$parent_id === 0`).
 *
 * @param int $parent_id Immediate parent folder id.
 * @return array<int, array<string, mixed>>
 */
function openstation_files_capture_ancestry( $parent_id ) {
	global $wpdb;
	$chain  = array();
	$cursor = (int) $parent_id;
	$guard  = 0; // depth-bound — defends against accidental cycles.
	while ( $cursor > 0 && $guard < 32 ) {
		++$guard;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh mid-write on the trash path.
		$folder = $wpdb->get_row(
			$wpdb->prepare(
				"SELECT * FROM {$wpdb->desktop_mode_folders} WHERE id = %d",
				$cursor
			),
			ARRAY_A
		);
		if ( ! $folder ) {
			break;
		}
		// The folder's "where I sit on the desktop tree" lives on
		// its placement row. Pick any active or trashed placement
		// of this folder — we just need its parent_id + (x, y).
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh mid-write on the trash path.
		$placement      = $wpdb->get_row(
			$wpdb->prepare(
				"SELECT parent_id, x, y FROM {$wpdb->desktop_mode_file_placements}
				WHERE file_type = 'folder' AND file_ref = %s
				ORDER BY id ASC LIMIT 1",
				(string) $folder['id']
			),
			ARRAY_A
		);
		$share_meta_raw = isset( $folder['share_meta'] ) ? (string) $folder['share_meta'] : '';
		$share_meta     = '' !== $share_meta_raw ? json_decode( $share_meta_raw, true ) : null;
		$entry          = array(
			'folder_id'           => (int) $folder['id'],
			'folder_name'         => (string) $folder['name'],
			'folder_share_mode'   => (string) $folder['share_mode'],
			'folder_share_meta'   => is_array( $share_meta ) ? $share_meta : null,
			'folder_owner_id'     => (int) $folder['owner_id'],
			'placement_parent_id' => $placement ? (int) $placement['parent_id'] : 0,
			'placement_x'         => $placement ? (int) $placement['x'] : 0,
			'placement_y'         => $placement ? (int) $placement['y'] : 0,
		);
		array_unshift( $chain, $entry ); // root-first.
		$cursor = $entry['placement_parent_id'];
	}
	return $chain;
}

/**
 * Walk an ancestry snapshot top-down and return the resolved
 * leaf folder id — every missing or trashed folder along the way
 * is resurrected. The map of `original_id => resolved_id` lets
 * downstream entries rewrite their `placement_parent_id` so a
 * deeper folder lands inside the correct (possibly recreated)
 * parent.
 *
 * @param int   $user_id  Acting user (used as owner for any
 *                        recreated folder).
 * @param array $ancestry Root-first chain captured at trash time.
 * @return int Resolved leaf parent id (0 when the placement was
 *             at desktop root).
 */
function openstation_files_resurrect_ancestry( $user_id, $ancestry ) {
	if ( empty( $ancestry ) ) {
		return 0;
	}
	$user_id  = (int) $user_id;
	$id_map   = array(); // original_id => resolved_id.
	$resolved = 0;
	foreach ( $ancestry as $entry ) {
		$orig_id  = (int) $entry['folder_id'];
		$orig_par = (int) $entry['placement_parent_id'];
		// Rewrite: if our snapshot's recorded parent was ALSO an
		// ancestor we recreated, use the new id.
		$resolved_parent = isset( $id_map[ $orig_par ] )
			? (int) $id_map[ $orig_par ]
			: $orig_par;

		$folder = openstation_files_get_folder( $orig_id, true );
		if ( $folder ) {
			// Folder still exists. If trashed, restore it (cascade
			// brings back its own children that were trashed via
			// folder cascade).
			if ( ! empty( $folder['trashed_at_ms'] ) ) {
				openstation_files_restore_folder( $user_id, $orig_id );
			}
			$id_map[ $orig_id ] = $orig_id;
			$resolved           = $orig_id;
			continue;
		}

		// Folder is gone — recreate it and place it under the
		// resolved parent. The recreated folder always belongs to
		// the acting user: recreating it under the snapshot's owner
		// when that is someone else would let a collaborator restore
		// their own tile and resurrect a folder the owner had
		// permanently deleted, straight back into the owner's
		// account (an owned folder with no placement is auto-placed
		// on its owner's desktop).
		$owner_id = $user_id;
		// The snapshot's share mode may be one the acting user is
		// not allowed to set; the folder comes back private then.
		$mode   = (string) $entry['folder_share_mode'];
		$mode   = openstation_files_user_can_set_share_mode( $owner_id, $mode ) ? $mode : 'private';
		$new_id = openstation_files_create_folder(
			$owner_id,
			array(
				'name'       => (string) $entry['folder_name'],
				'share_mode' => $mode,
				'share_meta' => $entry['folder_share_meta'],
			)
		);
		if ( is_wp_error( $new_id ) ) {
			// Fall back to root — restoring at the wrong place is
			// strictly better than failing the restore outright.
			$resolved           = $resolved_parent;
			$id_map[ $orig_id ] = $resolved;
			continue;
		}
		// Place the recreated folder where the snapshot says.
		openstation_files_place(
			$user_id,
			$resolved_parent,
			'folder',
			(string) $new_id,
			array(
				'x' => (int) $entry['placement_x'],
				'y' => (int) $entry['placement_y'],
			)
		);
		$id_map[ $orig_id ] = (int) $new_id;
		$resolved           = (int) $new_id;
	}
	return $resolved;
}

/*
================================================================== *
 *  Placement: trash / restore / purge.
 * ==================================================================
 */

/**
 * Soft-trash a placement. Sets `trashed_at_ms`, `trashed_by`. Returns
 * `true` on success, `WP_Error` on permission failure / missing row.
 *
 * Idempotent: trashing an already-trashed placement is a no-op
 * success.
 *
 * @param int $user_id      Acting user.
 * @param int $placement_id Placement id.
 * @return true|WP_Error
 */
function openstation_files_trash_placement( $user_id, $placement_id ) {
	global $wpdb;
	$user_id      = (int) $user_id;
	$placement_id = (int) $placement_id;

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh, it decides ownership and trash state.
	$row = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT * FROM {$wpdb->desktop_mode_file_placements} WHERE id = %d",
			$placement_id
		),
		ARRAY_A
	);
	if ( ! $row ) {
		return new WP_Error(
			'openstation_files_placement_not_found',
			__( 'Placement not found.', 'desktop-mode' ),
			array( 'status' => 404 )
		);
	}
	if ( null !== $row['trashed_at_ms'] && '' !== $row['trashed_at_ms'] ) {
		return true;
	}
	if ( ! openstation_files_user_can_trash_placement( $user_id, $row ) ) {
		return new WP_Error(
			'openstation_files_forbidden',
			__( 'You do not have permission to trash this item.', 'desktop-mode' ),
			array( 'status' => 403 )
		);
	}

	/**
	 * Fires before a placement is trashed.
	 *
	 * @param int   $placement_id Placement id.
	 * @param int   $user_id      Acting user.
	 * @param array $row          Placement row.
	 */
	do_action( 'openstation_files_before_trash_placement', $placement_id, $user_id, $row );

	$now      = openstation_files_now_ms();
	$ancestry = openstation_files_capture_ancestry( (int) $row['parent_id'] );
	$meta     = wp_json_encode( array( 'ancestry' => $ancestry ) );
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
	$result = $wpdb->update(
		$wpdb->desktop_mode_file_placements,
		array(
			'trashed_at_ms' => $now,
			'trashed_by'    => $user_id,
			'trashed_meta'  => $meta,
			'updated_at_ms' => $now,
		),
		array( 'id' => $placement_id ),
		array( '%d', '%d', '%s', '%d' ),
		array( '%d' )
	);
	// `$wpdb->update` returns `false` on schema mismatch (e.g. the
	// migration didn't add the column the function writes to). The
	// REST layer would otherwise translate the silent no-op into a
	// 200 OK and the UI would show "moved to trash" with nothing
	// actually trashed.
	if ( false === $result ) {
		return new WP_Error(
			'openstation_files_trash_failed',
			isset( $wpdb->last_error ) && $wpdb->last_error
				? (string) $wpdb->last_error
				: __( 'Failed to write trash row.', 'desktop-mode' ),
			array( 'status' => 500 )
		);
	}

	/**
	 * Fires after a placement is trashed.
	 *
	 * @param int $placement_id Placement id.
	 * @param int $user_id      Acting user.
	 */
	do_action( 'openstation_files_after_trash_placement', $placement_id, $user_id );

	return true;
}

/**
 * Restore a trashed placement back to its original folder + (x, y).
 *
 * @param int $user_id      Acting user.
 * @param int $placement_id Placement id.
 * @return true|WP_Error
 */
function openstation_files_restore_placement( $user_id, $placement_id ) {
	global $wpdb;
	$user_id      = (int) $user_id;
	$placement_id = (int) $placement_id;

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh, it decides ownership and trash state.
	$row = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT * FROM {$wpdb->desktop_mode_file_placements} WHERE id = %d",
			$placement_id
		),
		ARRAY_A
	);
	if ( ! $row ) {
		return new WP_Error(
			'openstation_files_placement_not_found',
			__( 'Placement not found.', 'desktop-mode' ),
			array( 'status' => 404 )
		);
	}
	if ( null === $row['trashed_at_ms'] || '' === $row['trashed_at_ms'] ) {
		return true; // Already active — idempotent.
	}
	if ( ! openstation_files_user_can_restore_placement( $user_id, $row ) ) {
		return new WP_Error(
			'openstation_files_forbidden',
			__( 'You do not have permission to restore this item.', 'desktop-mode' ),
			array( 'status' => 403 )
		);
	}

	// Resolve the parent folder. Three branches:
	// - parent is alive  → reuse the same id
	// - parent is trashed → cascade-restore it (and rest of the
	// chain) before placing the leaf
	// - parent is gone    → walk the captured ancestry and
	// recreate every missing folder in
	// the chain
	$original_parent_id = (int) $row['parent_id'];
	$resolved_parent_id = $original_parent_id;
	if ( $original_parent_id > 0 ) {
		$parent_alive = openstation_files_get_folder( $original_parent_id, true );
		if ( $parent_alive ) {
			if ( ! empty( $parent_alive['trashed_at_ms'] ) ) {
				// Cascade restore — reach into the snapshot the
				// folder itself stored at trash time so any chain
				// above it is also resurrected.
				$folder_restore = openstation_files_restore_folder( $user_id, $original_parent_id );
				if ( is_wp_error( $folder_restore ) ) {
					return $folder_restore;
				}
			}
			$resolved_parent_id = $original_parent_id;
		} else {
			// Hard-deleted parent — read the ancestry snapshot we
			// stored at trash time and resurrect the chain.
			$meta_raw           = isset( $row['trashed_meta'] ) ? (string) $row['trashed_meta'] : '';
			$decoded            = '' !== $meta_raw ? json_decode( $meta_raw, true ) : null;
			$ancestry           = ( is_array( $decoded ) && isset( $decoded['ancestry'] ) && is_array( $decoded['ancestry'] ) )
				? $decoded['ancestry']
				: array();
			$resolved_parent_id = openstation_files_resurrect_ancestry( $user_id, $ancestry );
		}
	}

	// Restoring is writing into the destination folder, so it needs
	// the same `write` cap a fresh placement there would. Without
	// this, a collaborator whose share was revoked (the revoke trashes
	// their tiles inside the folder) could restore every one of them
	// straight back into the owner's folder. A destination the user
	// can no longer write lands the tile on their desktop root
	// instead — restoring at the wrong place beats failing outright,
	// the same trade the missing-ancestry path makes.
	if ( $resolved_parent_id > 0 ) {
		$destination = openstation_files_get_folder( $resolved_parent_id, true );
		if (
			! $destination
			|| (
				(int) $destination['owner_id'] !== $user_id
				&& (
					! function_exists( 'openstation_folder_share_user_capability' )
					|| 'write' !== openstation_folder_share_user_capability( $resolved_parent_id, $user_id )
				)
			)
		) {
			$resolved_parent_id = 0;
		}
	}

	/**
	 * Fires before a placement is restored.
	 *
	 * @param int   $placement_id
	 * @param int   $user_id
	 * @param array $row
	 */
	do_action( 'openstation_files_before_restore_placement', $placement_id, $user_id, $row );

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
	$wpdb->update(
		$wpdb->desktop_mode_file_placements,
		array(
			'parent_id'          => $resolved_parent_id,
			'trashed_at_ms'      => null,
			'trashed_by'         => null,
			'trashed_via_folder' => null,
			'trashed_meta'       => null,
			'updated_at_ms'      => openstation_files_now_ms(),
		),
		array( 'id' => $placement_id ),
		array( '%d', null, null, null, null, '%d' ),
		array( '%d' )
	);

	// Enforce the "tombstones never refer to alive rows" invariant:
	// a placement coming back to life must not carry lingering
	// tombstones from an earlier (reversible) removal. Without this,
	// every heartbeat tick would re-deliver those tombstones to the
	// client and the row would flicker off the desktop on each tick.
	openstation_files_clear_tombstones_for( 'placement', $placement_id );

	/**
	 * @param int $placement_id
	 * @param int $user_id
	 */
	do_action( 'openstation_files_after_restore_placement', $placement_id, $user_id );

	return true;
}

/**
 * Permanently delete a trashed placement.
 *
 * @param int $user_id
 * @param int $placement_id
 * @return true|WP_Error
 */
function openstation_files_purge_placement( $user_id, $placement_id ) {
	global $wpdb;
	$user_id      = (int) $user_id;
	$placement_id = (int) $placement_id;

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh, it decides ownership and trash state.
	$row = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT * FROM {$wpdb->desktop_mode_file_placements} WHERE id = %d",
			$placement_id
		),
		ARRAY_A
	);
	if ( ! $row ) {
		return true; // Already gone — idempotent.
	}
	if ( ! openstation_files_user_can_purge_placement( $user_id, $row ) ) {
		return new WP_Error(
			'openstation_files_forbidden',
			__( 'You do not have permission to delete this item.', 'desktop-mode' ),
			array( 'status' => 403 )
		);
	}

	/**
	 * @param int   $placement_id
	 * @param int   $user_id
	 * @param array $row
	 */
	do_action( 'openstation_files_before_purge_placement', $placement_id, $user_id, $row );

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
	$wpdb->delete( $wpdb->desktop_mode_file_placements, array( 'id' => $placement_id ), array( '%d' ) );

	// Mirror `openstation_files_remove()`: a purge IS a permanent
	// removal, so the same lifecycle action fires. Load-bearing for
	// the `upload` type — the stored-files listener deletes the real
	// bytes when the owner's last placement goes away; without this
	// the recycle-bin "Delete forever" path leaked them.
	do_action(
		'openstation_file_unplaced',
		$placement_id,
		openstation_files_normalize_placement_row( $row )
	);

	/**
	 * @param int $placement_id
	 * @param int $user_id
	 */
	do_action( 'openstation_files_after_purge_placement', $placement_id, $user_id );

	return true;
}

/*
================================================================== *
 *  Folder: trash / restore / purge (cascades to child placements).
 * ==================================================================
 */

/**
 * Soft-trash a folder. Cascades to every child placement (any
 * placement whose `parent_id = folder_id`), marking them with
 * `trashed_via_folder = folder_id` so a later restore brings back
 * the same set without time-window heuristics.
 *
 * Idempotent on already-trashed.
 *
 * @param int $user_id
 * @param int $folder_id
 * @return true|WP_Error
 */
function openstation_files_trash_folder( $user_id, $folder_id ) {
	global $wpdb;
	$user_id   = (int) $user_id;
	$folder_id = (int) $folder_id;

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh, it decides ownership and trash state.
	$row = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT * FROM {$wpdb->desktop_mode_folders} WHERE id = %d",
			$folder_id
		),
		ARRAY_A
	);
	if ( ! $row ) {
		return new WP_Error(
			'openstation_files_folder_not_found',
			__( 'Folder not found.', 'desktop-mode' ),
			array( 'status' => 404 )
		);
	}
	if ( null !== $row['trashed_at_ms'] && '' !== $row['trashed_at_ms'] ) {
		return true;
	}
	if ( ! openstation_files_user_can_trash_folder( $user_id, $row ) ) {
		return new WP_Error(
			'openstation_files_forbidden',
			__( 'You do not have permission to trash this folder.', 'desktop-mode' ),
			array( 'status' => 403 )
		);
	}

	/**
	 * @param int   $folder_id
	 * @param int   $user_id
	 * @param array $row
	 */
	do_action( 'openstation_files_before_trash_folder', $folder_id, $user_id, $row );

	$now = openstation_files_now_ms();
	// Capture the folder's own placement-chain ancestry so a future
	// restore can resurrect any parent folders that got hard-deleted
	// while this one was sitting in trash.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh mid-write on the trash path.
	$folder_placement = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT parent_id FROM {$wpdb->desktop_mode_file_placements}
			WHERE file_type = 'folder' AND file_ref = %s
			ORDER BY id ASC LIMIT 1",
			(string) $folder_id
		),
		ARRAY_A
	);
	$folder_ancestry  = $folder_placement
		? openstation_files_capture_ancestry( (int) $folder_placement['parent_id'] )
		: array();
	$folder_meta      = wp_json_encode( array( 'ancestry' => $folder_ancestry ) );

	// Trash the folder row.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
	$folder_update = $wpdb->update(
		$wpdb->desktop_mode_folders,
		array(
			'trashed_at_ms' => $now,
			'trashed_by'    => $user_id,
			'trashed_meta'  => $folder_meta,
			'updated_at_ms' => $now,
		),
		array( 'id' => $folder_id ),
		array( '%d', '%d', '%s', '%d' ),
		array( '%d' )
	);
	if ( false === $folder_update ) {
		return new WP_Error(
			'openstation_files_trash_failed',
			isset( $wpdb->last_error ) && $wpdb->last_error
				? (string) $wpdb->last_error
				: __( 'Failed to trash folder.', 'desktop-mode' ),
			array( 'status' => 500 )
		);
	}
	// Cascade to child placements that are still active. Mark
	// `trashed_via_folder` so the restore knows which children to
	// resurrect. Already-trashed children keep their state.
	//
	// Each child also gets its own ancestry snapshot so restoring
	// just one child later (after the parent folder was hard-
	// deleted) can still recreate the chain — same shape as a
	// direct trash. Captured per-row because every child shares
	// the same parent chain, so we compute once.
	$ancestry = openstation_files_capture_ancestry( $folder_id );
	$meta     = wp_json_encode( array( 'ancestry' => $ancestry ) );
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$wpdb->desktop_mode_file_placements}
			SET trashed_at_ms = %d,
				trashed_by = %d,
				trashed_via_folder = %d,
				trashed_meta = %s,
				updated_at_ms = %d
			WHERE parent_id = %d
				AND trashed_at_ms IS NULL",
			$now,
			$user_id,
			$folder_id,
			$meta,
			$now,
			$folder_id
		)
	);
	// Cascade trash to nested folders too. Recurses one level via
	// IDs; deep folder trees iterate.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh mid-write on the trash path.
	$child_folder_ids = $wpdb->get_col(
		$wpdb->prepare(
			"SELECT f.id FROM {$wpdb->desktop_mode_folders} f
			INNER JOIN {$wpdb->desktop_mode_file_placements} p ON p.file_type = 'folder' AND p.file_ref = CAST( f.id AS CHAR )
			WHERE p.parent_id = %d AND f.trashed_at_ms IS NULL",
			$folder_id
		)
	);
	foreach ( (array) $child_folder_ids as $child_id ) {
		openstation_files_trash_folder( $user_id, (int) $child_id );
	}

	/**
	 * @param int $folder_id
	 * @param int $user_id
	 */
	do_action( 'openstation_files_after_trash_folder', $folder_id, $user_id );

	return true;
}

/**
 * Restore a trashed folder + every placement that was trashed via
 * its cascade. Items that were trashed BEFORE the folder cascade
 * (i.e. `trashed_via_folder IS NULL`) stay in the recycle bin —
 * the user trashed them deliberately, separate from the folder.
 *
 * @param int $user_id
 * @param int $folder_id
 * @return true|WP_Error
 */
function openstation_files_restore_folder( $user_id, $folder_id ) {
	global $wpdb;
	$user_id   = (int) $user_id;
	$folder_id = (int) $folder_id;

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh, it decides ownership and trash state.
	$row = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT * FROM {$wpdb->desktop_mode_folders} WHERE id = %d",
			$folder_id
		),
		ARRAY_A
	);
	if ( ! $row ) {
		return new WP_Error(
			'openstation_files_folder_not_found',
			__( 'Folder not found.', 'desktop-mode' ),
			array( 'status' => 404 )
		);
	}
	if ( null === $row['trashed_at_ms'] || '' === $row['trashed_at_ms'] ) {
		return true;
	}
	if ( ! openstation_files_user_can_restore_folder( $user_id, $row ) ) {
		return new WP_Error(
			'openstation_files_forbidden',
			__( 'You do not have permission to restore this folder.', 'desktop-mode' ),
			array( 'status' => 403 )
		);
	}

	/**
	 * @param int   $folder_id
	 * @param int   $user_id
	 * @param array $row
	 */
	do_action( 'openstation_files_before_restore_folder', $folder_id, $user_id, $row );

	$now = openstation_files_now_ms();
	// Snapshot nested folder ids BEFORE we null `trashed_via_folder`
	// on the placements — that column is the only stable link from
	// a child folder's placement back to the parent cascade.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh mid-write on the trash path.
	$nested_ids = $wpdb->get_col(
		$wpdb->prepare(
			"SELECT DISTINCT CAST( p.file_ref AS UNSIGNED ) AS fid
			FROM {$wpdb->desktop_mode_file_placements} p
			WHERE p.file_type = 'folder'
				AND p.parent_id = %d
				AND p.trashed_via_folder = %d",
			$folder_id,
			$folder_id
		)
	);

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
	$wpdb->update(
		$wpdb->desktop_mode_folders,
		array(
			'trashed_at_ms' => null,
			'trashed_by'    => null,
			'trashed_meta'  => null,
			'updated_at_ms' => $now,
		),
		array( 'id' => $folder_id ),
		array( null, null, null, '%d' ),
		array( '%d' )
	);
	// If the folder's own placement points at a parent_id that's
	// been hard-deleted in the meantime, resurrect the chain from
	// the snapshot taken at trash time.
	$meta_raw = isset( $row['trashed_meta'] ) ? (string) $row['trashed_meta'] : '';
	$decoded  = '' !== $meta_raw ? json_decode( $meta_raw, true ) : null;
	$ancestry = ( is_array( $decoded ) && isset( $decoded['ancestry'] ) && is_array( $decoded['ancestry'] ) )
		? $decoded['ancestry']
		: array();
	if ( ! empty( $ancestry ) ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh mid-write on the trash path.
		$folder_placement_row = $wpdb->get_row(
			$wpdb->prepare(
				"SELECT id, parent_id FROM {$wpdb->desktop_mode_file_placements}
				WHERE file_type = 'folder' AND file_ref = %s
				ORDER BY id ASC LIMIT 1",
				(string) $folder_id
			),
			ARRAY_A
		);
		if ( $folder_placement_row ) {
			$origin_parent = (int) $folder_placement_row['parent_id'];
			$alive         = $origin_parent > 0
				? openstation_files_get_folder( $origin_parent, true )
				: null;
			if ( $origin_parent > 0 && ! $alive ) {
				$resolved = openstation_files_resurrect_ancestry( $user_id, $ancestry );
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
				$wpdb->update(
					$wpdb->desktop_mode_file_placements,
					array(
						'parent_id'     => $resolved,
						'updated_at_ms' => $now,
					),
					array( 'id' => (int) $folder_placement_row['id'] ),
					array( '%d', '%d' ),
					array( '%d' )
				);
			}
		}
	}
	// Restore placements that this folder's trash had cascaded.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
	$wpdb->query(
		$wpdb->prepare(
			"UPDATE {$wpdb->desktop_mode_file_placements}
			SET trashed_at_ms = NULL,
				trashed_by = NULL,
				trashed_via_folder = NULL,
				trashed_meta = NULL,
				updated_at_ms = %d
			WHERE trashed_via_folder = %d",
			$now,
			$folder_id
		)
	);
	// Recursively restore nested folders captured in the snapshot.
	foreach ( (array) $nested_ids as $nid ) {
		openstation_files_restore_folder( $user_id, (int) $nid );
	}

	// Enforce the "tombstones never refer to alive rows" invariant
	// across the restored cohort: the folder itself, every cascade-
	// restored placement that lived inside it, and every nested
	// folder recursed into above already clears its own. Here we
	// scrub the FOLDER's own tombstones plus those of every cascade-
	// restored placement so a fresh heartbeat tick can't surface
	// them as `removed.*` against the now-alive rows.
	openstation_files_clear_tombstones_for( 'folder', $folder_id );
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh mid-write on the trash path.
	$restored_placement_ids = $wpdb->get_col(
		$wpdb->prepare(
			"SELECT id FROM {$wpdb->desktop_mode_file_placements}
			WHERE trashed_via_folder IS NULL
				AND ( parent_id = %d OR ( file_type = 'folder' AND file_ref = %s ) )",
			$folder_id,
			(string) $folder_id
		)
	);
	foreach ( (array) $restored_placement_ids as $rpid ) {
		openstation_files_clear_tombstones_for( 'placement', (int) $rpid );
	}

	/**
	 * @param int $folder_id
	 * @param int $user_id
	 */
	do_action( 'openstation_files_after_restore_folder', $folder_id, $user_id );

	return true;
}

/**
 * Permanently delete a trashed folder and all its trashed-via-
 * cascade child placements. Independent placements that landed in
 * the trash separately stay there.
 *
 * @param int $user_id
 * @param int $folder_id
 * @return true|WP_Error
 */
function openstation_files_purge_folder( $user_id, $folder_id ) {
	global $wpdb;
	$user_id   = (int) $user_id;
	$folder_id = (int) $folder_id;

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh, it decides ownership and trash state.
	$row = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT * FROM {$wpdb->desktop_mode_folders} WHERE id = %d",
			$folder_id
		),
		ARRAY_A
	);
	if ( ! $row ) {
		return true;
	}
	if ( ! openstation_files_user_can_purge_folder( $user_id, $row ) ) {
		return new WP_Error(
			'openstation_files_forbidden',
			__( 'You do not have permission to delete this folder.', 'desktop-mode' ),
			array( 'status' => 403 )
		);
	}

	/**
	 * @param int   $folder_id
	 * @param int   $user_id
	 * @param array $row
	 */
	do_action( 'openstation_files_before_purge_folder', $folder_id, $user_id, $row );

	// Cascade-revoke every share + per-user decision for the folder
	// BEFORE deleting the folder row. Without this, purge left
	// orphan `folder_shares` + `share_user_decisions` rows pointing
	// at a folder id that no longer exists — `compute_visible_folders`
	// would still join them, and the row leak grew with every
	// recycle-bin empty. Mirrors the same cleanup
	// `openstation_files_delete_folder_recursive` does for the
	// "delete from desktop" path.
	// `target_type` scoping is load-bearing: `folder_id` carries a
	// STORED-FILE id on `target_type='file'` rows, and the two id
	// sequences are independent — without the predicate a folder
	// purge wipes an unrelated user's file share that happens to
	// collide numerically.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh mid-write on the trash path.
	$share_ids = (array) $wpdb->get_col(
		$wpdb->prepare(
			"SELECT id FROM {$wpdb->desktop_mode_folder_shares} WHERE target_type = 'folder' AND folder_id = %d",
			$folder_id
		)
	);
	if ( ! empty( $share_ids ) ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
		$wpdb->query(
			$wpdb->prepare(
				"DELETE FROM {$wpdb->desktop_mode_share_user_decisions} WHERE share_id IN (" . implode( ',', array_fill( 0, count( $share_ids ), '%d' ) ) . ')',
				$share_ids
			)
		);
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
		$wpdb->query(
			$wpdb->prepare(
				"DELETE FROM {$wpdb->desktop_mode_folder_shares} WHERE id IN (" . implode( ',', array_fill( 0, count( $share_ids ), '%d' ) ) . ')',
				$share_ids
			)
		);
	}

	// Drop every placement that points AT this folder (recipients'
	// root tiles + the owner's own), with tombstones so connected
	// clients scrub the tile via the heartbeat.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh mid-write on the trash path.
	$pointing_ids = (array) $wpdb->get_col(
		$wpdb->prepare(
			"SELECT id FROM {$wpdb->desktop_mode_file_placements}
			WHERE file_type = 'folder' AND file_ref = %s",
			(string) $folder_id
		)
	);
	foreach ( $pointing_ids as $pid ) {
		openstation_files_write_tombstone( 'placement', (int) $pid );
	}
	if ( ! empty( $pointing_ids ) ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
		$wpdb->query(
			$wpdb->prepare(
				"DELETE FROM {$wpdb->desktop_mode_file_placements} WHERE id IN (" . implode( ',', array_fill( 0, count( $pointing_ids ), '%d' ) ) . ')',
				$pointing_ids
			)
		);
	}

	// Upload placements among the cascade-trashed children carry
	// real bytes — run the stored-files deletion contract for them
	// after the rows go. Direct guarded call (not the public
	// `openstation_file_unplaced` action) so cascade hook semantics
	// for every other type stay unchanged.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; read fresh mid-write on the trash path.
	$cascade_upload_rows = (array) $wpdb->get_results(
		$wpdb->prepare(
			"SELECT * FROM {$wpdb->desktop_mode_file_placements}
			WHERE trashed_via_folder = %d AND file_type = 'upload'",
			$folder_id
		),
		ARRAY_A
	);
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
	$wpdb->delete(
		$wpdb->desktop_mode_file_placements,
		array( 'trashed_via_folder' => $folder_id ),
		array( '%d' )
	);
	if ( function_exists( 'openstation_stored_files_handle_unplaced' ) ) {
		foreach ( $cascade_upload_rows as $upload_row ) {
			openstation_stored_files_handle_unplaced(
				(int) $upload_row['id'],
				openstation_files_normalize_placement_row( $upload_row )
			);
		}
	}
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; a write, and nothing caches this table.
	$wpdb->delete( $wpdb->desktop_mode_folders, array( 'id' => $folder_id ), array( '%d' ) );

	/**
	 * @param int $folder_id
	 * @param int $user_id
	 */
	do_action( 'openstation_files_after_purge_folder', $folder_id, $user_id );

	return true;
}

/*
================================================================== *
 *  Recycle-bin list builder.
 * ==================================================================
 */

/**
 * Count of trashed placements + folders surfaced to the recycle bin
 * for `$user_id`. Mirrors `_list_trashed_for_recycle_bin`'s "skip
 * cascaded children" rule so the badge matches the visible list.
 *
 * @param int $user_id Owner.
 * @return int
 */
function openstation_files_count_trashed_for_recycle_bin( $user_id ) {
	global $wpdb;
	$user_id = (int) $user_id;
	if ( $user_id <= 0 ) {
		return 0;
	}

	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; the recycle bin must show trash state fresh.
	$placements = (int) $wpdb->get_var(
		$wpdb->prepare(
			"SELECT COUNT(*) FROM {$wpdb->desktop_mode_file_placements}
			WHERE owner_id = %d
				AND trashed_at_ms IS NOT NULL
				AND trashed_via_folder IS NULL",
			$user_id
		)
	);
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; the recycle bin must show trash state fresh.
	$folders = (int) $wpdb->get_var(
		$wpdb->prepare(
			"SELECT COUNT(*) FROM {$wpdb->desktop_mode_folders}
			WHERE owner_id = %d AND trashed_at_ms IS NOT NULL",
			$user_id
		)
	);
	return $placements + $folders;
}

/**
 * Return the trashed placements + folders for a user, shaped as
 * recycle-bin items. Used by the recycle bin's REST list endpoint
 * to merge files-on-the-desktop trash with the WP-core trash.
 *
 * @param int $user_id Owner.
 * @return array[] List of recycle-bin item shapes.
 */
function openstation_files_list_trashed_for_recycle_bin( $user_id ) {
	global $wpdb;
	$user_id = (int) $user_id;
	$out     = array();

	// Trashed placements owned by this user.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; the recycle bin must show trash state fresh.
	$placements = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT * FROM {$wpdb->desktop_mode_file_placements}
			WHERE owner_id = %d AND trashed_at_ms IS NOT NULL
			ORDER BY trashed_at_ms DESC",
			$user_id
		),
		ARRAY_A
	);
	foreach ( (array) $placements as $row ) {
		// Skip cascaded children — the parent folder represents
		// the whole bundle in the recycle bin.
		if ( ! empty( $row['trashed_via_folder'] ) ) {
			continue;
		}
		$file = function_exists( 'openstation_resolve_file' )
			? openstation_resolve_file( $row['file_type'], $row['file_ref'] )
			: null;
		// The viewer's own placement, but the entity behind it may have
		// gone private or draft since; the active listing re-asks
		// `can_read()` per row, and so does the bin, for the title,
		// the icon and the preview alike.
		$readable = $file && $file->can_read( $user_id );
		$title    = $file
			? ( $readable ? openstation_plain_text_title( $file->title() ) : __( 'Restricted item', 'desktop-mode' ) )
			: (string) $row['file_type'];
		$icon     = $file ? ( $readable ? (string) $file->icon() : 'dashicons-lock' ) : 'dashicons-no-alt';
		// Two recycle-bin buckets:
		// - `shortcut`  → plugin-registered icons (file_type='shortcut')
		// - `placement` → every other placement (post / page /
		// attachment / user / term / comment / …)
		// Lets the bin's type-filter tabs split "Shortcuts" from
		// "Files" without overloading either label.
		$bucket   = ( 'shortcut' === (string) $row['file_type'] )
			? 'shortcut'
			: 'placement';
		$subtitle = ( 'shortcut' === $bucket )
			? __( 'Desktop shortcut', 'desktop-mode' )
			: sprintf(
				/* translators: %s: file-type slug like 'post', 'attachment'. */
				__( '%s on desktop', 'desktop-mode' ),
				(string) $row['file_type']
			);
		// `type_label` is the short uppercase badge the JS renders
		// inline before the title. Most placements collapse to the
		// generic "Placement" badge (the JS humanizes the bucket
		// slug when no label is set). `link` placements — created
		// via "New URL" on the desktop — deserve a more specific
		// label so they read as URL-shortcuts, not generic tiles.
		$item = array(
			'id'            => (int) $row['id'],
			'type'          => $bucket,
			'title'         => $title,
			'subtitle'      => $subtitle,
			'mime'          => '',
			'preview'       => $file && $readable ? (string) $file->preview_url() : '',
			'icon'          => $icon,
			'deleted_at'    => gmdate( 'c', (int) round( (int) $row['trashed_at_ms'] / 1000 ) ),
			'deleted_by'    => '',
			'deleted_by_id' => (int) $row['trashed_by'],
			'can_restore'   => openstation_files_user_can_restore_placement( $user_id, $row ),
			'can_purge'     => openstation_files_user_can_purge_placement( $user_id, $row ),
			'edit_link'     => '',
		);
		if ( 'link' === (string) $row['file_type'] ) {
			$item['type_label'] = __( 'URL', 'desktop-mode' );
		}
		$out[] = $item;
	}

	// Trashed folders owned by this user.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; the recycle bin must show trash state fresh.
	$folders = $wpdb->get_results(
		$wpdb->prepare(
			"SELECT * FROM {$wpdb->desktop_mode_folders}
			WHERE owner_id = %d AND trashed_at_ms IS NOT NULL
			ORDER BY trashed_at_ms DESC",
			$user_id
		),
		ARRAY_A
	);
	foreach ( (array) $folders as $row ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Plugin-owned table with no WP API; the recycle bin must show trash state fresh.
		$child_count = (int) $wpdb->get_var(
			$wpdb->prepare(
				"SELECT COUNT(*) FROM {$wpdb->desktop_mode_file_placements}
				WHERE trashed_via_folder = %d",
				(int) $row['id']
			)
		);
		$out[]       = array(
			'id'            => (int) $row['id'],
			'type'          => 'folder',
			'title'         => (string) $row['name'],
			'subtitle'      => $child_count > 0
				? sprintf(
					/* translators: %d: number of items inside the trashed folder. */
					_n( 'Folder · %d item inside', 'Folder · %d items inside', $child_count, 'desktop-mode' ),
					$child_count
				)
				: __( 'Folder · empty', 'desktop-mode' ),
			'mime'          => '',
			'preview'       => '',
			'icon'          => 'dashicons-portfolio',
			'deleted_at'    => gmdate( 'c', (int) round( (int) $row['trashed_at_ms'] / 1000 ) ),
			'deleted_by'    => '',
			'deleted_by_id' => (int) $row['trashed_by'],
			'can_restore'   => openstation_files_user_can_restore_folder( $user_id, $row ),
			'can_purge'     => openstation_files_user_can_purge_folder( $user_id, $row ),
			'edit_link'     => '',
		);
	}

	// Resolve display-name for the deleted-by id once per user.
	$user_cache = array();
	foreach ( $out as &$item ) {
		$uid = (int) $item['deleted_by_id'];
		if ( $uid <= 0 ) {
			continue;
		}
		if ( ! isset( $user_cache[ $uid ] ) ) {
			$u                  = get_userdata( $uid );
			$user_cache[ $uid ] = $u ? $u->display_name : '';
		}
		$item['deleted_by'] = $user_cache[ $uid ];
	}
	unset( $item );

	return $out;
}
