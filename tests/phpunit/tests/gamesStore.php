<?php
/**
 * Tests for the games store: score persistence + sanitization, the
 * leaderboard query, and the challenge state machine.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group desktop-mode-games
 */
class Tests_OpenStation_GamesStore extends WP_UnitTestCase {

	protected static $player_a;
	protected static $player_b;

	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ) {
		self::$player_a = $factory->user->create( array( 'role' => 'editor', 'display_name' => 'Player A' ) );
		self::$player_b = $factory->user->create( array( 'role' => 'editor', 'display_name' => 'Player B' ) );
	}

	public function set_up() {
		parent::set_up();
		openstation_games_install_schema();
		wp_set_current_user( self::$player_a );
		openstation_register_game( 'test-game', array(
			'title'  => 'Test Game',
			'script' => 'test-game-script',
		) );
	}

	public function tear_down() {
		global $wpdb;
		foreach ( openstation_games_table_names() as $t ) {
			$wpdb->query( "TRUNCATE TABLE $t" );
		}
		openstation_unregister_game( 'test-game' );
		remove_all_filters( 'openstation_games' );
		remove_all_filters( 'openstation_game_score_pre_save' );
		parent::tear_down();
	}

	/**
	 * @covers ::openstation_games_save_score
	 */
	public function test_save_score_rejects_unknown_game() {
		$result = openstation_games_save_score( 'nope', self::$player_a, 10 );
		$this->assertWPError( $result );
		$this->assertSame( 'openstation_unknown_game', $result->get_error_code() );
	}

	/**
	 * @covers ::openstation_games_save_score
	 */
	public function test_save_score_clamps_negative_scores() {
		$id = openstation_games_save_score( 'test-game', self::$player_a, -50 );
		$this->assertIsInt( $id );
		$scores = openstation_games_get_scores( 'test-game' );
		$this->assertSame( 0, $scores['rows'][0]['score'] );
	}

	/**
	 * @covers ::openstation_games_sanitize_score_meta
	 */
	public function test_score_meta_is_bounded_and_flat() {
		$meta = array(
			'wpm'      => 62.5,
			'level'    => 7,
			'Bad Key!' => 'kept-under-sanitized-key',
			'nested'   => array( 'not' => 'allowed' ),
			'note'     => str_repeat( 'x', 500 ),
		);
		for ( $i = 0; $i < 30; $i++ ) {
			$meta[ "extra_$i" ] = $i;
		}
		$clean = openstation_games_sanitize_score_meta( $meta );
		$this->assertLessThanOrEqual( 20, count( $clean ) );
		$this->assertSame( 62.5, $clean['wpm'] );
		$this->assertArrayNotHasKey( 'nested', $clean );
		$this->assertSame( 200, strlen( $clean['note'] ) );
	}

	/**
	 * @covers ::openstation_games_save_score
	 */
	public function test_pre_save_filter_vetoes() {
		add_filter(
			'openstation_game_score_pre_save',
			static function () {
				return new WP_Error( 'nope', 'Blocked.' );
			}
		);
		$result = openstation_games_save_score( 'test-game', self::$player_a, 10 );
		$this->assertWPError( $result );
		$this->assertSame( 'nope', $result->get_error_code() );
		$scores = openstation_games_get_scores( 'test-game' );
		$this->assertSame( 0, $scores['total'] );
	}

	/**
	 * @covers ::openstation_games_get_scores
	 */
	public function test_leaderboard_orders_and_pages() {
		foreach ( array( 10, 30, 20 ) as $score ) {
			openstation_games_save_score( 'test-game', self::$player_a, $score );
		}
		openstation_games_save_score( 'test-game', self::$player_b, 40 );

		$page1 = openstation_games_get_scores( 'test-game', array( 'per_page' => 2 ) );
		$this->assertSame( 4, $page1['total'] );
		$this->assertSame( array( 40, 30 ), wp_list_pluck( $page1['rows'], 'score' ) );

		$page2 = openstation_games_get_scores( 'test-game', array( 'per_page' => 2, 'page' => 2 ) );
		$this->assertSame( array( 20, 10 ), wp_list_pluck( $page2['rows'], 'score' ) );

		$mine = openstation_games_get_scores( 'test-game', array( 'user_id' => self::$player_b ) );
		$this->assertSame( 1, $mine['total'] );
		$this->assertSame( 'Player B', $mine['rows'][0]['userName'] );
		$this->assertNotEmpty( $mine['rows'][0]['userAvatar'] );
	}

	/**
	 * @covers ::openstation_games_create_challenge
	 */
	public function test_create_challenge_validates_parties() {
		$self = openstation_games_create_challenge( 'test-game', self::$player_a, self::$player_a, 10 );
		$this->assertWPError( $self );
		$this->assertSame( 'openstation_self_challenge', $self->get_error_code() );

		$ghost = openstation_games_create_challenge( 'test-game', self::$player_a, 999999, 10 );
		$this->assertWPError( $ghost );
		$this->assertSame( 'openstation_invalid_recipient', $ghost->get_error_code() );
	}

	/**
	 * A recipient is a player of THIS site, and the challenge names them
	 * back. An account with no role here is refused like a missing id;
	 * on a network so is a non-member, even one (a super admin) who
	 * would pass `read` everywhere.
	 *
	 * @covers ::openstation_games_create_challenge
	 */
	public function test_create_challenge_refuses_a_recipient_who_is_not_a_player_here() {
		$roleless = self::factory()->user->create( array( 'role' => '' ) );
		$result   = openstation_games_create_challenge( 'test-game', self::$player_a, $roleless, 10 );
		$this->assertWPError( $result );
		$this->assertSame( 'openstation_invalid_recipient', $result->get_error_code() );

		if ( is_multisite() ) {
			$outsider = self::factory()->user->create( array( 'role' => 'subscriber' ) );
			remove_user_from_blog( $outsider, get_current_blog_id() );
			add_user_to_blog( self::factory()->blog->create(), $outsider, 'subscriber' );
			grant_super_admin( $outsider );
			$result = openstation_games_create_challenge( 'test-game', self::$player_a, $outsider, 10 );
			$this->assertWPError( $result );
			$this->assertSame( 'openstation_invalid_recipient', $result->get_error_code() );
		}
	}

	/**
	 * @covers ::openstation_games_set_challenge_state
	 * @covers ::openstation_games_complete_challenge
	 */
	public function test_challenge_state_machine() {
		$id = openstation_games_create_challenge( 'test-game', self::$player_a, self::$player_b, 100 );
		$this->assertIsInt( $id );
		$row = openstation_games_get_challenge( $id );
		$this->assertSame( 'pending', $row['state'] );

		// Completing a pending challenge is illegal.
		$early = openstation_games_complete_challenge( $id, 120 );
		$this->assertWPError( $early );
		$this->assertSame( 'openstation_challenge_state_conflict', $early->get_error_code() );

		$this->assertTrue( openstation_games_set_challenge_state( $id, 'accepted' ) );

		// A decided challenge cannot be re-decided.
		$again = openstation_games_set_challenge_state( $id, 'declined' );
		$this->assertWPError( $again );
		$this->assertSame( 'openstation_challenge_state_conflict', $again->get_error_code() );

		$updated = openstation_games_complete_challenge( $id, 120, array( 'wpm' => 60 ) );
		$this->assertIsArray( $updated );
		$this->assertSame( 'completed', $updated['state'] );
		$this->assertSame( 'beaten', $updated['result'] );
		$this->assertSame( 120, (int) $updated['result_score'] );

		// The run also landed on the leaderboard, credited to the
		// recipient.
		$scores = openstation_games_get_scores( 'test-game' );
		$this->assertSame( 1, $scores['total'] );
		$this->assertSame( self::$player_b, $scores['rows'][0]['userId'] );
	}

	/**
	 * @covers ::openstation_games_complete_challenge
	 */
	public function test_matching_score_does_not_beat() {
		$id = openstation_games_create_challenge( 'test-game', self::$player_a, self::$player_b, 100 );
		openstation_games_set_challenge_state( $id, 'accepted' );
		$updated = openstation_games_complete_challenge( $id, 100 );
		$this->assertSame( 'not_beaten', $updated['result'] );
	}

	/**
	 * @covers ::openstation_games_get_challenges_for_user
	 */
	public function test_challenge_deltas_are_version_gated() {
		$id = openstation_games_create_challenge( 'test-game', self::$player_a, self::$player_b, 100 );

		$all = openstation_games_get_challenges_for_user( self::$player_b, 0 );
		$this->assertCount( 1, $all );

		$version = (int) $all[0]['updated_at_ms'];
		$this->assertSame( array(), openstation_games_get_challenges_for_user( self::$player_b, $version ) );

		// A state change bumps the row past the client's version.
		openstation_games_set_challenge_state( $id, 'accepted' );
		$fresh = openstation_games_get_challenges_for_user( self::$player_a, $version );
		$this->assertCount( 1, $fresh );
		$this->assertSame( 'accepted', $fresh[0]['state'] );
	}

	/**
	 * @covers ::openstation_games_get_inbox_challenges
	 */
	public function test_inbox_returns_newest_first_and_filters_before_cap() {
		global $wpdb;

		$ids = array();
		foreach ( array( 1, 2, 3 ) as $score ) {
			$ids[] = openstation_games_create_challenge( 'test-game', self::$player_a, self::$player_b, $score );
		}
		foreach ( $ids as $index => $id ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Test setup on a plugin-owned table.
			$wpdb->update( $wpdb->desktop_mode_game_challenges, array( 'updated_at_ms' => ( $index + 1 ) * 10 ), array( 'id' => $id ), array( '%d' ), array( '%d' ) );
		}

		$newest = openstation_games_get_inbox_challenges( self::$player_b, array( 'cap' => 2 ) );
		$this->assertCount( 2, $newest );
		$this->assertSame( 3, (int) $newest[0]['score_to_beat'] );
		$this->assertSame( 2, (int) $newest[1]['score_to_beat'] );

		// Filter before the cap: the oldest row matches when capped at one.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Test setup on a plugin-owned table.
		$wpdb->update( $wpdb->desktop_mode_game_challenges, array( 'state' => 'accepted' ), array( 'id' => $ids[0] ), array( '%s' ), array( '%d' ) );
		$accepted = openstation_games_get_inbox_challenges(
			self::$player_b,
			array( 'box' => 'incoming', 'state' => 'accepted', 'cap' => 1 )
		);
		$this->assertCount( 1, $accepted );
		$this->assertSame( 1, (int) $accepted[0]['score_to_beat'] );
	}

	/**
	 * @covers ::openstation_games_shape_challenge
	 */
	public function test_shape_challenge_carries_both_parties() {
		$id    = openstation_games_create_challenge( 'test-game', self::$player_a, self::$player_b, 100, array( 'wpm' => 50 ) );
		$shape = openstation_games_shape_challenge( openstation_games_get_challenge( $id ) );
		$this->assertSame( 'Player A', $shape['challengerName'] );
		$this->assertSame( 'Player B', $shape['recipientName'] );
		$this->assertSame( 100, $shape['scoreToBeat'] );
		$this->assertSame( 50, $shape['scoreMeta']['wpm'] );
		$this->assertSame( 'pending', $shape['state'] );
		$this->assertNull( $shape['result'] );
	}
}
