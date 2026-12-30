<?php
/**
 * OpenStation — Content Graph: REST routes.
 *
 * Three endpoints under `desktop-mode/v1/content-graph`:
 *
 *   GET /post-types
 *     Lists the types eligible for the graph (`slug`, `label`, `icon`,
 *     `count`, `taxonomies`).
 *
 *   GET /nodes?types=post,page,...
 *     Returns the full `{ nodes, edges, groups, stats }` tuple. Cached
 *     server-side, see graph-builder.php. `types` omitted means every
 *     registered type; `types=` (present but empty) means none — the
 *     shell sends the latter when every toolbar chip is off.
 *
 *   GET /post/<id>
 *     Returns the side-panel detail bundle for one post:
 *       { post: {...}, author, contributors, comments, categories,
 *         attached_media, revisions }.
 *
 * @package OpenStation
 */

defined( 'ABSPATH' ) || exit;

/**
 * Capability check shared across every endpoint.
 *
 * @return bool
 */
function openstation_content_graph_rest_permission() {
	return openstation_content_graph_user_can_use();
}

/**
 * Register the routes.
 *
 * @return void
 */
function openstation_content_graph_register_routes() {
	register_rest_route(
		'desktop-mode/v1',
		'/content-graph/post-types',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'callback'            => 'openstation_content_graph_rest_post_types',
			'permission_callback' => 'openstation_content_graph_rest_permission',
		)
	);
	register_rest_route(
		'desktop-mode/v1',
		'/content-graph/nodes',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'callback'            => 'openstation_content_graph_rest_nodes',
			'permission_callback' => 'openstation_content_graph_rest_permission',
			'args'                => array(
				// Deliberately no `default`: the dispatcher copies a
				// registered default into the request before the
				// callback runs, and `WP_REST_Request::has_param()`
				// sees it, so a default here would make an omitted
				// parameter indistinguishable from an explicitly empty
				// one — and the callback tells those two apart.
				'types' => array(
					'description' => 'Comma-separated list of post type slugs to include. Omit for every registered type; pass an empty value for none.',
					'type'        => 'string',
				),
			),
		)
	);
	register_rest_route(
		'desktop-mode/v1',
		'/content-graph/post/(?P<id>\d+)',
		array(
			'methods'             => WP_REST_Server::READABLE,
			'callback'            => 'openstation_content_graph_rest_post_detail',
			'permission_callback' => 'openstation_content_graph_rest_permission',
			'args'                => array(
				'id' => array(
					'type'     => 'integer',
					'required' => true,
				),
			),
		)
	);
}
add_action( 'rest_api_init', 'openstation_content_graph_register_routes' );

/**
 * GET /post-types
 *
 * @return WP_REST_Response
 */
function openstation_content_graph_rest_post_types() {
	$types = openstation_content_graph_post_types();
	$out   = array();
	foreach ( $types as $entry ) {
		$slug = isset( $entry['slug'] ) ? (string) $entry['slug'] : '';
		// 'readable' scopes the private bucket to posts the current
		// user can actually read (others' private posts require the
		// type's read_private_posts capability), keeping the filter-bar
		// counts consistent with the rows /nodes returns.
		$counts = $slug ? wp_count_posts( $slug, 'readable' ) : null;
		$count  = 0;
		if ( $counts && isset( $counts->publish ) ) {
			$count = (int) $counts->publish;
			if ( isset( $counts->private ) ) {
				$count += (int) $counts->private;
			}
		}
		$out[] = array(
			'slug'       => $slug,
			'label'      => isset( $entry['label'] ) ? (string) $entry['label'] : $slug,
			'icon'       => isset( $entry['icon'] ) ? (string) $entry['icon'] : 'dashicons-admin-post',
			'count'      => $count,
			'taxonomies' => $entry['taxonomies'],
		);
	}
	return rest_ensure_response( $out );
}

/**
 * GET /nodes
 *
 * An omitted `types` parameter selects every registered type; a
 * present-but-empty one selects none. The route registers no default
 * for the parameter so the two stay distinguishable through a real
 * dispatch (see the route registration above).
 *
 * @param WP_REST_Request $request
 * @return WP_REST_Response
 */
function openstation_content_graph_rest_nodes( WP_REST_Request $request ) {
	$raw   = $request->get_param( 'types' );
	$types = $request->has_param( 'types' )
		? array_map( 'trim', explode( ',', (string) $raw ) )
		: wp_list_pluck( openstation_content_graph_post_types(), 'slug' );
	$payload = openstation_content_graph_build( (array) $types );
	return rest_ensure_response( openstation_content_graph_filter_payload_for_user( $payload ) );
}

/**
 * Strip revision-derived data the current user may not see from a
 * graph payload before it goes out.
 *
 * Revision authorship is edit-level data in core (wp/v2 exposes a
 * post's revisions only behind `edit_post`), so each node's
 * `contributor_ids` — distinct revision authors — are emptied for
 * posts the user cannot `edit_post`. Authors-catalog entries that
 * were referenced only via stripped contributor ids are removed too,
 * and edges read out of a password-protected body the user may not see
 * are dropped (see `openstation_content_graph_filter_sealed_edges()`).
 * This runs at response time, not build time, because the cached
 * payload is shared across users of the same privilege tier.
 *
 * @param array $payload Payload from `openstation_content_graph_build()`.
 * @return array
 */
function openstation_content_graph_filter_payload_for_user( array $payload ) {
	if ( empty( $payload['nodes'] ) || ! is_array( $payload['nodes'] ) ) {
		return $payload;
	}

	// Bulk-warm the post cache for the cap checks — only nodes that
	// actually carry contributor ids need an edit_post decision.
	$check_ids = array();
	foreach ( $payload['nodes'] as $node ) {
		if ( ! empty( $node['contributor_ids'] ) && ! empty( $node['id'] ) ) {
			$check_ids[] = (int) $node['id'];
		}
	}
	if ( ! empty( $check_ids ) && function_exists( '_prime_post_caches' ) ) {
		_prime_post_caches( $check_ids, false, false );
	}

	$referenced = array();
	foreach ( $payload['nodes'] as $i => $node ) {
		$id       = isset( $node['id'] ) ? (int) $node['id'] : 0;
		$contribs = isset( $node['contributor_ids'] ) && is_array( $node['contributor_ids'] )
			? $node['contributor_ids']
			: array();
		if ( ! empty( $contribs ) && ! current_user_can( 'edit_post', $id ) ) {
			$contribs                                  = array();
			$payload['nodes'][ $i ]['contributor_ids'] = array();
		}
		$author_id = isset( $node['author_id'] ) ? (int) $node['author_id'] : 0;
		if ( $author_id > 0 ) {
			$referenced[ $author_id ] = true;
		}
		foreach ( $contribs as $cid ) {
			if ( (int) $cid > 0 ) {
				$referenced[ (int) $cid ] = true;
			}
		}
	}

	if ( isset( $payload['groups']['authors'] ) && is_array( $payload['groups']['authors'] ) ) {
		$payload['groups']['authors'] = array_intersect_key( $payload['groups']['authors'], $referenced );
	}

	$payload = openstation_content_graph_filter_sealed_edges( $payload );

	return $payload;
}

/**
 * Drop the edges read out of a body the current user may not see.
 *
 * Every edge is a link found in its source post's `post_content`, so
 * the edges leaving a password-protected post describe that post's
 * sealed body. The graph lists such a post as a node — its title is
 * public, as in Core — but its links go out only to a caller for whom
 * `post_password_required()` is false (they entered the password) or
 * who can edit the post, the escape hatch Core's REST posts controller
 * grants. Runs at response time for the same reason the contributor
 * strip does: the cached payload is shared across a privilege tier.
 *
 * @param array $payload Graph payload.
 * @return array
 */
function openstation_content_graph_filter_sealed_edges( array $payload ) {
	if ( empty( $payload['edges'] ) || ! is_array( $payload['edges'] ) ) {
		return $payload;
	}

	$sources = array();
	foreach ( $payload['edges'] as $edge ) {
		$from = isset( $edge['from'] ) ? (int) $edge['from'] : 0;
		if ( $from > 0 ) {
			$sources[ $from ] = true;
		}
	}
	$sources = array_keys( $sources );
	if ( ! empty( $sources ) && function_exists( '_prime_post_caches' ) ) {
		_prime_post_caches( $sources, false, false );
	}

	$sealed = array();
	foreach ( $sources as $source_id ) {
		$source = get_post( $source_id );
		if ( $source instanceof WP_Post && post_password_required( $source ) && ! current_user_can( 'edit_post', $source_id ) ) {
			$sealed[ $source_id ] = true;
		}
	}
	if ( empty( $sealed ) ) {
		return $payload;
	}

	$edges = array();
	foreach ( $payload['edges'] as $edge ) {
		$from = isset( $edge['from'] ) ? (int) $edge['from'] : 0;
		if ( $from <= 0 || isset( $sealed[ $from ] ) ) {
			continue;
		}
		$edges[] = $edge;
	}
	$payload['edges'] = $edges;
	if ( isset( $payload['stats'] ) && is_array( $payload['stats'] ) ) {
		$payload['stats']['edges'] = count( $edges );
	}

	return $payload;
}

/**
 * GET /post/<id>
 *
 * @param WP_REST_Request $request
 * @return WP_REST_Response|WP_Error
 */
function openstation_content_graph_rest_post_detail( WP_REST_Request $request ) {
	$id   = (int) $request['id'];
	$post = $id > 0 ? get_post( $id ) : null;
	if ( ! $post ) {
		return new WP_Error(
			'openstation_content_graph_post_not_found',
			__( 'Post not found.', 'desktop-mode' ),
			array( 'status' => 404 )
		);
	}
	// `read_post` alone is not a gate on a published row: map_meta_cap()
	// resolves it to plain `read` for any `publish` post, so a published
	// row of a type with no readable front end (an order, a submission
	// log) would read like a public post. Such a type is read only by a
	// caller who can edit the row, as `desktop-mode/get-post` does.
	$post_type = get_post_type_object( $post->post_type );
	if (
		! current_user_can( 'read_post', $id )
		|| ( ( ! $post_type || ! is_post_type_viewable( $post_type ) ) && ! current_user_can( 'edit_post', $id ) )
	) {
		return new WP_Error(
			'openstation_content_graph_forbidden',
			__( 'Insufficient permissions.', 'desktop-mode' ),
			array( 'status' => 403 )
		);
	}

	// Revision history (and the identities of who edited the post) is
	// edit-level data in core — wp/v2 only exposes revisions behind
	// edit_post. Mirror that: readers get comment-author contributors
	// only, no revision list.
	//
	// The discussion follows the parent's full read gate rather than
	// `read_post`: Core's comments controller withholds the comments of
	// a post still sealed by its password from anyone who cannot edit
	// it, and the comment authors listed as contributors are the same
	// rows.
	$can_edit          = current_user_can( 'edit_post', $post->ID );
	$can_read_comments = openstation_my_wordpress_can_read_comment_post( $post );
	$author            = openstation_content_graph_format_user( (int) $post->post_author );
	$contributors      = openstation_content_graph_collect_contributors( $post, $can_edit, $can_read_comments );
	$comments          = $can_read_comments ? openstation_content_graph_collect_comments( $post ) : array();
	$categories        = openstation_content_graph_collect_terms( $post );
	$attached          = openstation_content_graph_collect_attached_media( $post );
	$revisions         = $can_edit ? openstation_content_graph_collect_revisions( $post ) : array();

	return rest_ensure_response(
		array(
			'post'           => array(
				'id'       => (int) $post->ID,
				'type'     => $post->post_type,
				'title'    => get_the_title( $post ),
				'status'   => $post->post_status,
				'slug'     => $post->post_name,
				'edit_url' => (string) get_edit_post_link( $post->ID, 'raw' ),
				'view_url' => (string) get_permalink( $post ),
				'date'     => mysql2date( 'c', $post->post_date_gmt, false ),
				'modified' => mysql2date( 'c', $post->post_modified_gmt, false ),
			),
			'author'         => $author,
			'contributors'   => $contributors,
			'comments'       => $comments,
			'categories'     => $categories,
			'attached_media' => $attached,
			'revisions'      => $revisions,
		)
	);
}

/**
 * Format a user record for the side panel.
 *
 * @param int $user_id
 * @return array|null
 */
function openstation_content_graph_format_user( $user_id ) {
	$user_id = (int) $user_id;
	if ( $user_id <= 0 ) {
		return null;
	}
	$user = get_userdata( $user_id );
	if ( ! $user ) {
		return null;
	}
	return array(
		'id'       => $user_id,
		'name'     => openstation_plain_text_title( $user->display_name ),
		'slug'     => (string) $user->user_nicename,
		'avatar'   => (string) get_avatar_url( $user_id, array( 'size' => 64 ) ),
		'edit_url' => (string) get_edit_user_link( $user_id ),
	);
}

/**
 * Collect contributors: distinct revision authors (excluding the
 * current author) plus distinct comment authors who have a
 * registered user account.
 *
 * @param WP_Post $post
 * @param bool    $include_revision_authors Whether to include revision
 *                authors. Pass false for users who cannot `edit_post`
 *                the post — revision authorship is edit-level data;
 *                approved comment authors are public wherever the
 *                post's comments are.
 * @param bool    $include_comment_authors Whether to include comment
 *                authors. Pass false when the caller may not read the
 *                post's comments (a post still sealed by its password).
 * @return array[]
 */
function openstation_content_graph_collect_contributors( WP_Post $post, $include_revision_authors = true, $include_comment_authors = true ) {
	$author_id = (int) $post->post_author;
	$ids       = array();
	if ( $include_revision_authors ) {
		$revs = wp_get_post_revisions(
			$post->ID,
			array(
				'posts_per_page' => 100,
				'fields'         => 'ids',
			)
		);
		foreach ( (array) $revs as $rev_id ) {
			$rev = get_post( $rev_id );
			if ( $rev && (int) $rev->post_author > 0 && (int) $rev->post_author !== $author_id ) {
				$ids[ (int) $rev->post_author ] = true;
			}
		}
	}
	$comment_users = array();
	if ( $include_comment_authors ) {
		$comment_users = get_comments(
			array(
				'post_id' => $post->ID,
				'status'  => 'approve',
				'fields'  => 'ids',
			)
		);
	}
	foreach ( (array) $comment_users as $cid ) {
		$comment = get_comment( $cid );
		if ( $comment && (int) $comment->user_id > 0 && (int) $comment->user_id !== $author_id ) {
			$ids[ (int) $comment->user_id ] = true;
		}
	}
	$out = array();
	foreach ( array_keys( $ids ) as $uid ) {
		$entry = openstation_content_graph_format_user( $uid );
		if ( $entry ) {
			$out[] = $entry;
		}
	}
	return $out;
}

/**
 * Collect approved comments (most recent first, capped at 50).
 *
 * @param WP_Post $post
 * @return array[]
 */
function openstation_content_graph_collect_comments( WP_Post $post ) {
	$comments = get_comments(
		array(
			'post_id' => $post->ID,
			'status'  => 'approve',
			'number'  => 50,
			'orderby' => 'comment_date_gmt',
			'order'   => 'DESC',
		)
	);
	$out      = array();
	foreach ( $comments as $comment ) {
		$out[] = array(
			'id'       => (int) $comment->comment_ID,
			'author'   => openstation_plain_text_title( $comment->comment_author ),
			'user_id'  => (int) $comment->user_id,
			'date'     => mysql2date( 'c', $comment->comment_date_gmt, false ),
			'excerpt'  => openstation_plain_text_title( wp_html_excerpt( openstation_strip_all_tags( (string) $comment->comment_content ), 140, '...' ) ),
			'edit_url' => (string) admin_url( 'comment.php?action=editcomment&c=' . (int) $comment->comment_ID ),
		);
	}
	return $out;
}

/**
 * Collect every taxonomy term attached to the post (categories, tags,
 * and any custom taxonomy registered for the post type).
 *
 * @param WP_Post $post
 * @return array[]
 */
function openstation_content_graph_collect_terms( WP_Post $post ) {
	$taxes = get_object_taxonomies( $post->post_type, 'objects' );
	$out   = array();
	foreach ( $taxes as $tax ) {
		if ( ! $tax->public && ! $tax->show_ui ) {
			continue;
		}
		$terms = get_the_terms( $post, $tax->name );
		if ( empty( $terms ) || is_wp_error( $terms ) ) {
			continue;
		}
		foreach ( $terms as $term ) {
			$out[] = array(
				'id'        => (int) $term->term_id,
				'name'      => openstation_plain_text_title( $term->name ),
				'slug'      => (string) $term->slug,
				'taxonomy'  => (string) $term->taxonomy,
				'tax_label' => (string) $tax->labels->singular_name,
				'count'     => (int) $term->count,
				'edit_url'  => (string) get_edit_term_link( $term->term_id, $term->taxonomy ),
			);
		}
	}
	return $out;
}

/**
 * Collect attached media (anything with this post as its `post_parent`)
 * plus any media referenced from a `wp:image` block. Returns up to 50.
 *
 * @param WP_Post $post
 * @return array[]
 */
function openstation_content_graph_collect_attached_media( WP_Post $post ) {
	$attachments = get_attached_media( '', $post );
	$out         = array();
	foreach ( $attachments as $att ) {
		$out[] = array(
			'id'       => (int) $att->ID,
			'title'    => openstation_plain_text_title( get_the_title( $att ) ),
			'mime'     => (string) $att->post_mime_type,
			'thumb'    => (string) wp_get_attachment_image_url( $att->ID, 'thumbnail' ),
			'edit_url' => (string) get_edit_post_link( $att->ID, 'raw' ),
		);
		if ( count( $out ) >= 50 ) {
			break;
		}
	}
	return $out;
}

/**
 * Collect post revisions (most recent first, capped at 30).
 *
 * @param WP_Post $post
 * @return array[]
 */
function openstation_content_graph_collect_revisions( WP_Post $post ) {
	$revs = wp_get_post_revisions(
		$post->ID,
		array(
			'posts_per_page' => 30,
		)
	);
	$out  = array();
	foreach ( $revs as $rev ) {
		$out[] = array(
			'id'       => (int) $rev->ID,
			'date'     => mysql2date( 'c', $rev->post_date_gmt, false ),
			'author'   => openstation_content_graph_format_user( (int) $rev->post_author ),
			'edit_url' => (string) admin_url( 'revision.php?revision=' . (int) $rev->ID ),
		);
	}
	return $out;
}
