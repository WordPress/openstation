<?php
/**
 * Tests for the Comments app — the App Framework port of the native
 * Comments window: the manifest, the gate, the rail and thread data,
 * the post scope carried by params, and the moderate / reply / edit
 * dispatch cycle end to end.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group comments-app
 */

class Tests_OpenStation_CommentsApp extends WP_UnitTestCase {

	protected static $admin_id;
	protected static $contributor_id;
	protected static $post_id;
	protected static $other_post_id;

	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ) {
		self::$admin_id       = $factory->user->create( array( 'role' => 'administrator' ) );
		self::$contributor_id = $factory->user->create( array( 'role' => 'contributor' ) );
		self::$post_id        = $factory->post->create(
			array(
				'post_status' => 'publish',
				'post_title'  => 'Scoped post',
				'post_author' => self::$admin_id,
			)
		);
		self::$other_post_id  = $factory->post->create(
			array(
				'post_status' => 'publish',
				'post_author' => self::$admin_id,
			)
		);
	}

	public function set_up() {
		parent::set_up();
		wp_set_current_user( self::$admin_id );
	}

	public function tear_down() {
		foreach ( array_keys( openstation_apps_registry()->all() ) as $id ) {
			openstation_unregister_icon( $id );
		}
		parent::tear_down();
	}

	/**
	 * Run one dispatch against the registered app.
	 *
	 * @param string $action Action name.
	 * @param array  $state  Client state.
	 * @param array  $args   Action args.
	 * @param array  $params Open-time params.
	 * @return array Runtime response.
	 */
	protected function dispatch( $action, array $state = array(), array $args = array(), array $params = array() ) {
		return openstation_apps_runtime()->dispatch(
			'desktop-mode-comments',
			array(
				'action' => $action,
				'state'  => $state,
				'args'   => $args,
				'params' => $params,
			),
			openstation_apps_os()
		);
	}

	/**
	 * A comment on a post with a status.
	 *
	 * @param int    $post_id  Post.
	 * @param string $approved `0` | `1` | `spam` | `trash`.
	 * @param int    $parent   Parent comment id.
	 * @param array  $extra    More comment fields.
	 * @return int Comment id.
	 */
	protected function comment( $post_id, $approved = '0', $parent = 0, array $extra = array() ) {
		return self::factory()->comment->create(
			array_merge(
				array(
					'comment_post_ID'  => $post_id,
					'comment_approved' => $approved,
					'comment_parent'   => $parent,
					'comment_content'  => 'Comment body',
				),
				$extra
			)
		);
	}

	/**
	 * @param array $response Dispatch response.
	 * @return int[] The rail's comment ids.
	 */
	protected function rail_ids( array $response ) {
		return array_map( 'intval', wp_list_pluck( $response['data']['rail']['items'], 'id' ) );
	}

	/**
	 * @covers \OpenStation\App::manifest
	 */
	public function test_manifest_mirrors_the_legacy_windows_registration() {
		$app = openstation_apps_registry()->get( 'desktop-mode-comments' );
		$this->assertNotNull( $app );
		$manifest = $app->manifest();
		$this->assertSame( 'Comments', $manifest['title'] );
		$this->assertSame( 'dashicons-admin-comments', $manifest['icon'] );
		$this->assertSame( 1180, $manifest['width'] );
		$this->assertSame( 760, $manifest['height'] );
		$this->assertSame( 760, $manifest['min_width'] );
		$this->assertSame( 480, $manifest['min_height'] );
		// The Comments dock tile is WordPress's own; the remap routes it here.
		$this->assertSame( 'none', $manifest['placement'] );
		$this->assertSame( array( 'comment' ), $manifest['watch'] );
		foreach ( array( 'reopen', 'filter', 'page', 'select', 'moderate', 'reply', 'edit' ) as $action ) {
			$this->assertContains( $action, $manifest['actions'] );
		}
		// A live window reopened from a "comments on this post" link retargets.
		$this->assertContains( 'reopen', $manifest['lifecycle'] );
		// The viewer's facts ride the config, never a response — and
		// only the ones the view reads.
		$this->assertSame( array( 'currentUserId', 'canModerate', 'canEditComments' ), array_keys( $manifest['config'] ) );
		$this->assertTrue( $manifest['config']['canModerate'] );
		$this->assertTrue( $manifest['config']['canEditComments'] );
		$this->assertSame( self::$admin_id, $manifest['config']['currentUserId'] );
		$this->assertSame( array( 'tab', 'search', 'page', 'post', 'selected', 'gen' ), array_keys( $manifest['state'] ) );
		$this->assertSame( 'pending', $manifest['state']['tab'] );
		$this->assertSame( 0, $manifest['state']['post'] );
	}

	/**
	 * @covers \OpenStation\App::allows
	 */
	public function test_gate_follows_the_legacy_capability_filter() {
		$app = openstation_apps_registry()->get( 'desktop-mode-comments' );
		$this->assertTrue( $app->allows( openstation_apps_os() ) );

		add_filter( 'openstation_comments_window_user_can_register', '__return_false' );
		$this->assertFalse( $app->allows( openstation_apps_os() ) );
		remove_filter( 'openstation_comments_window_user_can_register', '__return_false' );

		// A subscriber lacks `edit_posts`.
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );
		$this->assertFalse( $app->allows( openstation_apps_os() ) );
	}

	/**
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_mount_serves_the_pending_rail_with_the_computed_fields() {
		$pending  = $this->comment( self::$post_id, '0' );
		$approved = $this->comment( self::$post_id, '1' );
		$this->comment( self::$post_id, '1', $approved );

		$response = $this->dispatch( 'mount' );
		$this->assertTrue( $response['ok'] );
		$ids = $this->rail_ids( $response );
		$this->assertContains( $pending, $ids );
		$this->assertNotContains( $approved, $ids );
		$this->assertSame( '', $response['data']['rail']['error'] );
		$this->assertSame( '', $response['data']['rail']['code'] );
		$this->assertSame( 'pending', $response['state']['tab'] );
		// The rail auto-selects its first conversation.
		$this->assertSame( $ids[0], $response['state']['selected'] );

		$row = $response['data']['rail']['items'][ array_search( $pending, $ids, true ) ];
		$this->assertSame( 'Scoped post', $row['openstation_post_title'] );
		$this->assertTrue( $row['openstation_can_edit'] );
		$this->assertSame( 0, $row['openstation_replies_count'] );
		$this->assertSame( 0, $row['parent'] );
		// Viewer-wide facts ride the config, not every row.
		$this->assertArrayNotHasKey( 'openstation_can_moderate', $row );

		$this->assertGreaterThanOrEqual( 1, $response['data']['counts']['pending'] );
		$this->assertGreaterThanOrEqual( 2, $response['data']['counts']['approved'] );
		$this->assertStringStartsWith( 'pending|', $response['data']['railKey'] );
	}

	/**
	 * Core's comments collection still lists a comment to its own author
	 * after the post went private, so the computed post fields ask the
	 * parent's readability themselves: a Subscriber's own comment carries
	 * neither the title nor the permalink of a post they can no longer
	 * read.
	 *
	 * @covers ::openstation_comments_window_register_rest_fields
	 */
	public function test_post_fields_are_withheld_when_the_parent_becomes_unreadable() {
		$subscriber = self::factory()->user->create( array( 'role' => 'subscriber' ) );
		$post       = self::factory()->post->create(
			array(
				'post_status' => 'publish',
				'post_title'  => 'Members only',
				'post_author' => self::$admin_id,
			)
		);
		$comment    = $this->comment( $post, '1', 0, array( 'user_id' => $subscriber ) );
		wp_update_post(
			array(
				'ID'          => $post,
				'post_status' => 'private',
			)
		);

		wp_set_current_user( $subscriber );
		$request = new WP_REST_Request( 'GET', '/wp/v2/comments' );
		$request->set_param( 'include', array( $comment ) );
		$rows = rest_get_server()->dispatch( $request )->get_data();
		$this->assertCount( 1, $rows, 'Core still lists the comment to its author.' );
		$this->assertSame( '', $rows[0]['openstation_post_title'] );
		$this->assertSame( '', $rows[0]['openstation_post_link'] );

		wp_set_current_user( self::$admin_id );
		$rows = rest_get_server()->dispatch( $request )->get_data();
		$this->assertStringContainsString( 'Members only', $rows[0]['openstation_post_title'] );
	}

	/**
	 * The reply counts come from one grouped query, not one per row.
	 *
	 * @covers \OpenStation\Apps\Comments\reply_counts
	 */
	public function test_reply_counts_are_one_query_for_the_whole_page() {
		global $wpdb;
		$roots = array();
		for ( $i = 0; $i < 5; $i++ ) {
			$roots[] = $this->comment( self::$post_id, '1' );
		}
		// Two approved replies, one pending, one spam (not counted).
		$this->comment( self::$post_id, '1', $roots[0] );
		$this->comment( self::$post_id, '1', $roots[0] );
		$this->comment( self::$post_id, '0', $roots[1] );
		$this->comment( self::$post_id, 'spam', $roots[1] );

		$before = $wpdb->num_queries;
		$counts = OpenStation\Apps\Comments\reply_counts( $roots );
		$this->assertSame( 1, $wpdb->num_queries - $before );
		$this->assertSame( 2, $counts[ $roots[0] ] );
		$this->assertSame( 1, $counts[ $roots[1] ] );
		$this->assertSame( 0, $counts[ $roots[2] ] );
		$this->assertSame( array(), OpenStation\Apps\Comments\reply_counts( array() ) );

		$response = $this->dispatch( 'refresh', array( 'tab' => 'all' ) );
		$by_id    = array();
		foreach ( $response['data']['rail']['items'] as $row ) {
			$by_id[ (int) $row['id'] ] = (int) $row['openstation_replies_count'];
		}
		$this->assertSame( 2, $by_id[ $roots[0] ] );
		$this->assertSame( 1, $by_id[ $roots[1] ] );
	}

	/**
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_the_post_param_scopes_the_rail_and_a_changed_scope_reopens_it() {
		$here  = $this->comment( self::$post_id, '1' );
		$there = $this->comment( self::$other_post_id, '1' );

		$response = $this->dispatch( 'mount', array(), array(), array( 'post' => self::$post_id ) );
		$this->assertTrue( $response['ok'] );
		// A scoped open lands on All, so the post's whole thread shows.
		$this->assertSame( 'all', $response['state']['tab'] );
		$this->assertSame( self::$post_id, $response['state']['post'] );
		$ids = $this->rail_ids( $response );
		$this->assertContains( $here, $ids );
		$this->assertNotContains( $there, $ids );

		$response = $this->dispatch( 'reopen', $response['state'], array(), array( 'post' => 0 ) );
		$this->assertSame( 0, $response['state']['post'] );
		$this->assertContains( $there, $this->rail_ids( $response ) );
	}

	/**
	 * A dock click reopens the window with the scope it already has:
	 * pages and selection stay.
	 *
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_reopen_with_an_unchanged_scope_keeps_pages_and_selection() {
		$this->comment( self::$post_id, '1' );
		$state = array(
			'tab'      => 'all',
			'search'   => '',
			'page'     => 3,
			'post'     => 0,
			'selected' => 999,
			'gen'      => 4,
		);
		$response = $this->dispatch( 'reopen', $state, array(), array( 'post' => 0 ) );
		$this->assertTrue( $response['ok'] );
		$this->assertSame( 3, $response['state']['page'] );
		$this->assertSame( 999, $response['state']['selected'] );
		$this->assertSame( 4, $response['state']['gen'] );

		$scoped = $this->dispatch( 'reopen', $state, array(), array( 'post' => self::$post_id ) );
		$this->assertSame( 1, $scoped['state']['page'] );
		$this->assertSame( self::$post_id, $scoped['state']['post'] );
	}

	/**
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_filter_switches_tabs_and_restarts_the_accumulation() {
		$spam    = $this->comment( self::$post_id, 'spam' );
		$pending = $this->comment( self::$post_id, '0' );

		$mounted = $this->dispatch( 'mount' );
		$state   = $mounted['state'];
		$state['tab'] = 'spam';
		$state['page'] = 3;
		$response = $this->dispatch( 'filter', $state );
		$this->assertTrue( $response['ok'] );
		$ids = $this->rail_ids( $response );
		$this->assertContains( $spam, $ids );
		$this->assertNotContains( $pending, $ids );
		$this->assertSame( 1, $response['state']['page'] );
		$this->assertGreaterThan( $mounted['state']['gen'], $response['state']['gen'] );
		// The selection followed the view: the pending one left it.
		$this->assertSame( $spam, $response['state']['selected'] );
	}

	/**
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_mine_and_search_narrow_the_rail() {
		$mine   = $this->comment( self::$post_id, '0', 0, array( 'user_id' => self::$admin_id, 'comment_content' => 'Needle in mine' ) );
		$theirs = $this->comment( self::$post_id, '0', 0, array( 'user_id' => self::$contributor_id, 'comment_content' => 'Needle in theirs' ) );
		$other  = $this->comment( self::$post_id, '1', 0, array( 'user_id' => self::$admin_id, 'comment_content' => 'Hay' ) );

		$response = $this->dispatch( 'filter', array( 'tab' => 'mine' ) );
		$ids      = $this->rail_ids( $response );
		$this->assertContains( $mine, $ids );
		$this->assertContains( $other, $ids, 'Mine spans every status' );
		$this->assertNotContains( $theirs, $ids );

		$response = $this->dispatch( 'filter', array( 'tab' => 'all', 'search' => 'Needle' ) );
		$ids      = $this->rail_ids( $response );
		$this->assertContains( $mine, $ids );
		$this->assertContains( $theirs, $ids );
		$this->assertNotContains( $other, $ids );
	}

	/**
	 * A tab lists what it counts: a held, spam or trashed reply is there
	 * as the conversation it belongs to, once, whatever the status of the
	 * comment at its top.
	 *
	 * @covers \OpenStation\Apps\Comments\conversations_page
	 */
	public function test_a_reply_is_listed_as_its_conversation_until_it_leaves_the_tab() {
		$live = $this->comment( self::$post_id, '1' );
		$deep = $this->comment( self::$post_id, '1', $live );
		$this->comment( self::$post_id, '0', $deep, array( 'comment_content' => 'Needle' ) );
		$this->comment( self::$post_id, '0', $live );
		$trashed = $this->comment( self::$post_id, 'trash' );
		$this->comment( self::$post_id, '0', $trashed );
		// Nothing to climb to: its parent is gone, or on another post.
		$orphan  = $this->comment( self::$post_id, '0', 999999 );
		$strayed = $this->comment( self::$other_post_id, '0', $live );

		$pending = $this->rail_ids( $this->dispatch( 'mount' ) );
		$this->assertEqualSets( array( $live, $trashed, $orphan, $strayed ), $pending );
		$this->assertCount( 4, $pending );
		$found = $this->dispatch( 'filter', array( 'tab' => 'pending', 'search' => 'Needle' ) );
		$this->assertSame( array( $live ), $this->rail_ids( $found ) );

		// What the confirmation promises: the reply is in the thread of the
		// row its tab lists, and the row leaves when the reply is restored.
		foreach ( array( 'spam' => 'unspam', 'trash' => 'untrash' ) as $tab => $restore ) {
			$root  = $this->comment( self::$post_id, '1' );
			$reply = $this->comment( self::$post_id, '1', $this->comment( self::$post_id, '1', $root ) );
			$this->dispatch( 'moderate', array( 'tab' => 'all' ), array( 'ids' => array( $reply ), 'action' => $tab ) );

			$listed = $this->dispatch( 'filter', array( 'tab' => $tab, 'selected' => $root ) );
			$this->assertContains( $root, $this->rail_ids( $listed ) );
			$this->assertContains( $reply, wp_list_pluck( $listed['data']['thread']['rows'], 'id' ) );
			$restored = $this->dispatch( 'moderate', $listed['state'], array( 'ids' => array( $reply ), 'action' => $restore ) );
			$this->assertNotContains( $root, $this->rail_ids( $restored ) );
			$this->assertSame( $listed['data']['counts'][ $tab ] - 1, $restored['data']['counts'][ $tab ] );
		}
	}

	/**
	 * Matches that share a conversation neither repeat it on a later page
	 * nor leave a page short.
	 *
	 * @covers \OpenStation\Apps\Comments\conversations_page
	 */
	public function test_rail_pages_are_filled_with_conversations_not_with_matches() {
		$roots = array();
		for ( $i = 1; $i <= 5; $i++ ) {
			$roots[ $i ] = $this->comment( self::$post_id, '1' );
			for ( $j = 1; $j <= 3; $j++ ) {
				$this->comment( self::$post_id, '0', $roots[ $i ], array( 'comment_date_gmt' => "2026-01-0$i 10:00:0$j" ) );
			}
		}
		// `_fields` may be a list as well, in Core and so in this filter.
		$narrow = static function ( array $args ) {
			$args['per_page'] = 2;
			$args['_fields']  = array( 'id', 'openstation_spam_score' );
			return $args;
		};
		add_filter( 'openstation_comments_window_query_args', $narrow );
		$pages = array();
		foreach ( array( 1, 2, 3, 4 ) as $page ) {
			$rail           = $this->dispatch( 'page', array(), array( 'page' => $page ) )['data']['rail'];
			$pages[ $page ] = array( wp_list_pluck( $rail['items'], 'id' ), $rail['pages'] );
			$rail_row       = $rail['items'][0] ?? $rail_row;
		}
		remove_filter( 'openstation_comments_window_query_args', $narrow );

		$this->assertSame( array( array( $roots[5], $roots[4] ), 2 ), $pages[1] );
		$this->assertSame( array( array( $roots[3], $roots[2] ), 3 ), $pages[2] );
		$this->assertSame( array( array( $roots[1] ), 3 ), $pages[3], 'the last page offers no other' );
		$this->assertSame( array(), $pages[4][0], 'past the end' );
		$this->assertArrayHasKey( 'openstation_spam_score', $rail_row );
	}

	/**
	 * A conversation on the rail says that something in it matches, so a
	 * reply the viewer may not read lists nothing. One's own reply stands
	 * alone when the comments around it can't be read.
	 *
	 * @covers \OpenStation\Apps\Comments\conversations
	 * @covers \OpenStation\Apps\Comments\thread
	 */
	public function test_an_unreadable_comment_puts_no_conversation_on_the_rail() {
		register_post_type( 'desk_note', array( 'public' => false, 'show_in_rest' => true ) );
		$internal = self::factory()->post->create( array( 'post_type' => 'desk_note', 'post_author' => self::$admin_id ) );

		$public = $this->comment( self::$post_id, '1' );
		$this->comment( self::$post_id, '0', $public, array( 'comment_content' => 'Needle' ) );
		$mine   = array( 'user_id' => self::$contributor_id );
		$hidden = array( $this->comment( self::$post_id, 'spam' ), $this->comment( $internal, '1' ) );
		$own    = array(
			$this->comment( self::$post_id, '1', $hidden[0], $mine ),
			$this->comment( $internal, '1', $hidden[1], $mine ),
		);
		$this->comment( self::$post_id, '0', $own[0] );
		$this->comment( $internal, '1', $own[1] );

		wp_set_current_user( self::$contributor_id );
		$this->assertSame( array(), $this->rail_ids( $this->dispatch( 'mount' ) ) );
		$found = $this->dispatch( 'filter', array( 'tab' => 'pending', 'search' => 'Needle' ) );
		$this->assertSame( array(), $this->rail_ids( $found ) );
		$this->assertSame( 0, $found['data']['rail']['total'] );

		$listed = $this->dispatch( 'filter', array( 'tab' => 'mine' ) );
		$this->assertEqualSets( $own, $this->rail_ids( $listed ) );
		$this->assertSame( array( 0, 0 ), wp_list_pluck( $listed['data']['rail']['items'], 'openstation_replies_count' ) );
		foreach ( $hidden as $id ) {
			$this->assertNull( $this->dispatch( 'select', array( 'tab' => 'mine' ), array( 'id' => $id ) )['data']['thread'] );
		}
		foreach ( $own as $id ) {
			$thread = $this->dispatch( 'select', array( 'tab' => 'mine' ), array( 'id' => $id ) )['data']['thread'];
			$this->assertSame( array( $id ), wp_list_pluck( $thread['rows'], 'id' ) );
		}
		_unregister_post_type( 'desk_note' );
	}

	/**
	 * Core's collection refuses a `post` whose type is not in REST, the
	 * default of `register_post_type()`, so the thread doesn't ask for one.
	 *
	 * @covers \OpenStation\Apps\Comments\thread
	 */
	public function test_the_thread_opens_on_a_post_type_without_rest() {
		register_post_type( 'recipe', array( 'public' => true ) );
		$recipe = self::factory()->post->create( array( 'post_type' => 'recipe' ) );
		$root   = $this->comment( $recipe, '1' );
		$held   = $this->comment( $recipe, '0', $root );

		$thread = $this->dispatch( 'select', array( 'tab' => 'pending' ), array( 'id' => $root ) )['data']['thread'];
		$this->assertSame( array( $root, $held ), wp_list_pluck( $thread['rows'], 'id' ) );
		_unregister_post_type( 'recipe' );
	}

	/**
	 * The post the window was opened for and the search typed in it beat the
	 * default ones that a plugin adds, in the rail and in the thread.
	 *
	 * @covers \OpenStation\Apps\Comments\read_comments
	 */
	public function test_the_viewers_scope_beats_a_filtered_default_one() {
		$root  = $this->comment( self::$post_id, '1', 0, array( 'comment_date_gmt' => '2019-01-01 00:00:00', 'comment_date' => '2019-01-01 00:00:00' ) );
		$held  = $this->comment( self::$post_id, '0', $root, array( 'comment_content' => 'Needle' ) );
		$scope = static function ( array $args ) {
			$args['post']   = array( self::$other_post_id );
			$args['search'] = 'Something else';
			$args['after']  = '2020-01-01T00:00:00';
			return $args;
		};
		add_filter( 'openstation_comments_window_query_args', $scope );
		$response = $this->dispatch( 'filter', array( 'tab' => 'pending', 'post' => self::$post_id, 'search' => 'Needle' ) );
		remove_filter( 'openstation_comments_window_query_args', $scope );

		$this->assertSame( array( $root ), $this->rail_ids( $response ) );
		$this->assertSame( array( $root, $held ), wp_list_pluck( $response['data']['thread']['rows'], 'id' ) );
	}

	/**
	 * A conversation too long for the pane keeps the comment it is listed
	 * for, and its many matches do not hide the conversations after it.
	 *
	 * @covers \OpenStation\Apps\Comments\listed_for
	 * @covers \OpenStation\Apps\Comments\conversations_page
	 */
	public function test_a_long_conversation_keeps_what_it_is_listed_for() {
		global $wpdb;
		$add = static function ( $count, $parent, $approved, $date ) use ( $wpdb ) {
			$row = $wpdb->prepare( '(%d,%d,%s,%s,%s,%s)', self::$post_id, $parent, $approved, $date, $date, 'One of many' );
			$wpdb->query( "INSERT INTO {$wpdb->comments} (comment_post_ID,comment_parent,comment_approved,comment_date,comment_date_gmt,comment_content) VALUES " . implode( ',', array_fill( 0, $count, $row ) ) ); // phpcs:ignore WordPress.DB.PreparedSQL -- Prepared above; one query, because a thousand factory comments take seconds.
		};
		$older  = $this->comment( self::$post_id, '0', 0, array( 'comment_date_gmt' => '2020-01-01 00:00:00', 'comment_date' => '2020-01-01 00:00:00' ) );
		$root   = $this->comment( self::$post_id, '1' );
		$oldest = $this->comment( self::$post_id, '1', $root, array( 'comment_date_gmt' => '2020-01-02 00:00:00', 'comment_date' => '2020-01-02 00:00:00' ) );
		$add( 1000, $root, '1', '2021-01-01 00:00:00' );
		$add( 120, $oldest, '0', '2022-01-01 00:00:00' );
		$held  = $this->comment( self::$post_id, '0', $oldest, array( 'comment_date_gmt' => '2023-01-01 00:00:00', 'comment_date' => '2023-01-01 00:00:00' ) );
		$other = $this->comment( self::$post_id, '1' );
		$add( 120, $other, '0', '2024-01-01 00:00:00' );

		$offset = static function ( array $args ) {
			return array( 'offset' => 1 ) + $args;
		};
		add_filter( 'openstation_comments_window_query_args', $offset );
		$response = $this->dispatch( 'filter', array( 'tab' => 'pending' ) );
		remove_filter( 'openstation_comments_window_query_args', $offset );
		$this->assertSame( array( $other, $root, $older ), $this->rail_ids( $response ) );
		$thread = $this->dispatch( 'select', array( 'tab' => 'pending' ), array( 'id' => $root ) )['data']['thread'];
		$this->assertTrue( $thread['truncated'] );
		$this->assertSame( array(), array_diff( array( $root, $oldest, $held ), wp_list_pluck( $thread['rows'], 'id' ) ) );
	}

	/**
	 * The documented `per_page` override reaches the rail.
	 *
	 * @covers \OpenStation\Apps\Comments\rail_query
	 */
	public function test_the_query_args_filter_sets_the_page_size() {
		for ( $i = 0; $i < 3; $i++ ) {
			$this->comment( self::$post_id, '0' );
		}
		$narrow = static function ( array $args ) {
			$args['per_page'] = 2;
			return $args;
		};
		add_filter( 'openstation_comments_window_query_args', $narrow );
		$response = $this->dispatch( 'mount' );
		remove_filter( 'openstation_comments_window_query_args', $narrow );

		$this->assertCount( 2, $response['data']['rail']['items'] );
		$this->assertSame( 2, $response['data']['rail']['perPage'] );
		$this->assertSame( 2, $response['data']['rail']['pages'] );
	}

	/**
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_select_serves_the_whole_thread_and_leaves_the_rail_out() {
		$root  = $this->comment( self::$post_id, '1' );
		$reply = $this->comment( self::$post_id, '0', $root );
		$deep  = $this->comment( self::$post_id, 'spam', $reply );
		// Another conversation on the same post is not read with it.
		$this->comment( self::$post_id, '1' );

		$response = $this->dispatch( 'select', array( 'tab' => 'all' ), array( 'id' => $root ) );
		$this->assertTrue( $response['ok'] );
		$this->assertSame( $root, $response['state']['selected'] );
		$this->assertFalse( $response['data']['thread']['truncated'] );
		$thread = array_map( 'intval', wp_list_pluck( $response['data']['thread']['rows'], 'id' ) );
		// All depths, all statuses, oldest first.
		$this->assertSame( array( $root, $reply, $deep ), $thread );
		$this->assertArrayNotHasKey( 'openstation_replies_count', $response['data']['thread']['rows'][0] );
		// The rail did not change; the client keeps what it has.
		$this->assertArrayNotHasKey( 'rail', $response['data'] );
		$this->assertArrayNotHasKey( 'railKey', $response['data'] );
		$this->assertArrayHasKey( 'counts', $response['data'] );
	}

	/**
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_load_more_serves_the_next_rail_page_and_leaves_the_thread_out() {
		for ( $i = 0; $i < 3; $i++ ) {
			$this->comment( self::$post_id, '0' );
		}
		$narrow = static function ( array $args ) {
			$args['per_page'] = 2;
			return $args;
		};
		add_filter( 'openstation_comments_window_query_args', $narrow );
		$mounted  = $this->dispatch( 'mount' );
		$response = $this->dispatch( 'page', $mounted['state'], array( 'page' => 2 ) );
		remove_filter( 'openstation_comments_window_query_args', $narrow );

		$this->assertSame( 2, $response['state']['page'] );
		$this->assertSame( 2, $response['data']['rail']['page'] );
		$this->assertCount( 1, $response['data']['rail']['items'] );
		$this->assertSame( $mounted['data']['railKey'], $response['data']['railKey'], 'the accumulation continues' );
		$this->assertArrayNotHasKey( 'thread', $response['data'] );
	}

	/**
	 * An edit rewrites text; it moves nothing between views, so the
	 * accumulation and the page stay. Under a search it can: the list
	 * starts again.
	 *
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_edit_after_load_more_keeps_the_page_and_the_accumulation() {
		$id    = $this->comment( self::$post_id, '1' );
		$state = array(
			'tab'      => 'all',
			'search'   => '',
			'page'     => 2,
			'post'     => 0,
			'selected' => $id,
			'gen'      => 3,
		);
		$response = $this->dispatch( 'edit', $state, array( 'id' => $id, 'content' => 'Rewritten' ) );
		$this->assertTrue( $response['ok'] );
		$this->assertSame( 2, $response['state']['page'] );
		$this->assertSame( 3, $response['state']['gen'] );
		$this->assertSame( $id, $response['state']['selected'] );
		$this->assertSame( 'Rewritten', get_comment( $id )->comment_content );

		$searched = $this->dispatch( 'edit', array( 'search' => 'Rewritten' ) + $state, array( 'id' => $id, 'content' => 'Rewritten again' ) )['state'];
		$this->assertSame( array( 1, 4, $id ), array( $searched['page'], $searched['gen'], $searched['selected'] ) );

		// A plugin's default search is one, too.
		$default = static function ( array $args ) {
			return array( 'search' => 'Rewritten' ) + $args;
		};
		add_filter( 'openstation_comments_window_query_args', $default );
		$searched = $this->dispatch( 'edit', $state, array( 'id' => $id, 'content' => 'Rewritten once more' ) )['state'];
		remove_filter( 'openstation_comments_window_query_args', $default );
		$this->assertSame( array( 1, 4, $id ), array( $searched['page'], $searched['gen'], $searched['selected'] ) );
	}

	/**
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_moderate_approves_announces_and_fires_after_bulk() {
		$pending = $this->comment( self::$post_id, '0' );
		$fired   = array();
		$listener = static function ( $action, $processed, $skipped ) use ( &$fired ) {
			$fired[] = array( $action, $processed, $skipped );
		};
		add_action( 'openstation_comments_window_after_bulk', $listener, 10, 3 );

		$response = $this->dispatch(
			'moderate',
			array( 'tab' => 'pending' ),
			array(
				'ids'    => array( $pending ),
				'action' => 'approve',
			)
		);
		remove_action( 'openstation_comments_window_after_bulk', $listener, 10 );

		$this->assertTrue( $response['ok'] );
		$this->assertSame( 'approved', wp_get_comment_status( $pending ) );
		$this->assertSame( array( array( 'approve', array( $pending ), array() ) ), $fired );

		$announce = null;
		foreach ( $response['effects'] as $effect ) {
			if ( 'announce' === $effect['type'] ) {
				$announce = $effect;
			}
		}
		$this->assertNotNull( $announce );
		$this->assertSame( 'comment', $announce['contentType'] );
		$this->assertSame( 'updated', $announce['action'] );
		$this->assertSame( array( $pending ), $announce['ids'] );
		// The approved comment left the Pending rail in the same response.
		$this->assertNotContains( $pending, $this->rail_ids( $response ) );
	}

	/**
	 * A batch never aborts on one bad row; a verb the map lacks is refused.
	 *
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_moderate_skips_what_it_cannot_and_refuses_an_unknown_verb() {
		$pending = $this->comment( self::$post_id, '0' );
		$fired   = array();
		$listener = static function ( $action, $processed, $skipped ) use ( &$fired ) {
			$fired[] = array( $action, $processed, $skipped );
		};
		add_action( 'openstation_comments_window_after_bulk', $listener, 10, 3 );
		$response = $this->dispatch( 'moderate', array(), array( 'ids' => array( $pending, 999999 ), 'action' => 'approve' ) );
		remove_action( 'openstation_comments_window_after_bulk', $listener, 10 );
		$this->assertTrue( $response['ok'] );
		$this->assertSame( array( array( 'approve', array( $pending ), array( 999999 ) ) ), $fired );

		$refused = $this->dispatch( 'moderate', array(), array( 'ids' => array( $pending ), 'action' => 'explode' ) );
		$this->assertFalse( $refused['ok'] );
		$this->assertSame( 'action_failed', $refused['error'] );
	}

	/**
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_moderate_is_refused_without_moderate_comments() {
		$pending = $this->comment( self::$post_id, '0' );
		wp_set_current_user( self::$contributor_id );

		$response = $this->dispatch(
			'moderate',
			array(),
			array(
				'ids'    => array( $pending ),
				'action' => 'trash',
			)
		);
		$this->assertFalse( $response['ok'] );
		$this->assertSame( 'action_failed', $response['error'] );
		$this->assertSame( 'unapproved', wp_get_comment_status( $pending ) );
	}

	/**
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_reply_creates_a_child_comment_and_announces_it() {
		$root = $this->comment( self::$post_id, '1' );

		$response = $this->dispatch(
			'reply',
			array( 'tab' => 'all' ),
			array(
				'parent'  => $root,
				'content' => 'Thanks for the comment!',
			)
		);
		$this->assertTrue( $response['ok'] );
		$children = get_comments(
			array(
				'parent' => $root,
				'status' => 'all',
			)
		);
		$this->assertCount( 1, $children );
		$this->assertSame( 'Thanks for the comment!', $children[0]->comment_content );
		$this->assertSame( (string) self::$admin_id, (string) $children[0]->user_id );

		$types = wp_list_pluck( $response['effects'], 'type' );
		$this->assertContains( 'announce', $types );

		// An empty reply is refused, as the route refuses it.
		$refused = $this->dispatch(
			'reply',
			array(),
			array(
				'parent'  => $root,
				'content' => '   ',
			)
		);
		$this->assertFalse( $refused['ok'] );
	}

	/**
	 * The reply gate is `edit_posts` plus `edit_post` on the parent's
	 * post — an author replying on their own post needs no moderation cap.
	 *
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_an_author_can_reply_on_their_own_post_but_not_elsewhere() {
		wp_set_current_user( self::$contributor_id );
		$own_post = self::factory()->post->create(
			array(
				'post_status' => 'pending',
				'post_author' => self::$contributor_id,
			)
		);
		$on_own   = $this->comment( $own_post, '1' );
		$on_other = $this->comment( self::$post_id, '1' );

		$manifest = openstation_apps_registry()->get( 'desktop-mode-comments' )->manifest();
		$this->assertFalse( $manifest['config']['canModerate'] );
		$this->assertTrue( $manifest['config']['canEditComments'] );

		$ok = $this->dispatch( 'reply', array(), array( 'parent' => $on_own, 'content' => 'Thank you' ) );
		$this->assertTrue( $ok['ok'] );
		$this->assertCount( 1, get_comments( array( 'parent' => $on_own, 'status' => 'all' ) ) );

		$refused = $this->dispatch( 'reply', array(), array( 'parent' => $on_other, 'content' => 'Nope' ) );
		$this->assertFalse( $refused['ok'] );
		$this->assertCount( 0, get_comments( array( 'parent' => $on_other, 'status' => 'all' ) ) );
	}

	/**
	 * @covers \OpenStation\App\Runtime::dispatch
	 */
	public function test_edit_rewrites_the_body_through_the_core_controller() {
		$id = $this->comment( self::$post_id, '1' );

		$response = $this->dispatch(
			'edit',
			array(),
			array(
				'id'      => $id,
				'content' => 'Rewritten body',
			)
		);
		$this->assertTrue( $response['ok'] );
		$this->assertSame( 'Rewritten body', get_comment( $id )->comment_content );

		wp_set_current_user( self::$contributor_id );
		$refused = $this->dispatch(
			'edit',
			array(),
			array(
				'id'      => $id,
				'content' => 'Nope',
			)
		);
		$this->assertFalse( $refused['ok'] );
		$this->assertSame( 'Rewritten body', get_comment( $id )->comment_content );
	}

	/**
	 * The public routes answer over the same functions the actions run.
	 *
	 * @covers ::openstation_comments_window_rest_bulk
	 * @covers ::openstation_comments_window_rest_counts
	 */
	public function test_the_bulk_and_counts_routes_still_answer() {
		$pending = $this->comment( self::$post_id, '0' );

		$request = new WP_REST_Request( 'POST', '/desktop-mode/v1/comments/bulk' );
		$request->set_body_params(
			array(
				'ids'    => array( $pending ),
				'action' => 'approve',
			)
		);
		$response = rest_get_server()->dispatch( $request );
		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( $pending ), $response->get_data()['processed'] );
		$this->assertSame( 'approved', wp_get_comment_status( $pending ) );

		$counts = rest_get_server()->dispatch( new WP_REST_Request( 'GET', '/desktop-mode/v1/comments/counts' ) );
		$this->assertSame( 200, $counts->get_status() );
		$this->assertGreaterThanOrEqual( 1, $counts->get_data()['approved'] );
		$this->assertSame( array( 'pending', 'approved', 'spam', 'trash', 'total' ), array_keys( $counts->get_data() ) );
	}
}
