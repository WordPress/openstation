<?php
/**
 * Nobody reads an object WordPress keeps from them.
 *
 * "A status is not a permission" in AGENTS.md is the rule. The other
 * security tests check one gate each. This one asks everything the site
 * has registered, so a new route, ability or app is covered without
 * being named here:
 *
 *   - every GET route of the plugin, and WordPress's own lists that the
 *     plugin adds fields to;
 *   - every ability marked `readonly`;
 *   - every app, with every id and name in its state, and with what it
 *     leads to: a section, a post in it, its comments, one of those.
 *
 * The fixture has one of each thing WordPress hides from a Subscriber,
 * with a marker in every text of it. Every parameter gets the id 0 and
 * every id, name and key in the fixture, and no answer may carry a
 * marker. The owner of it all asks the same questions and has to find
 * every marker: otherwise the test could pass by asking the wrong ones.
 *
 * A new kind of private thing needs a line in hide_everything(). Two
 * reads are tested elsewhere: `POST /ai/search` in aiNativeSearch.php,
 * and the lists of WP Explorer in securityApps.php, because they show a
 * Contributor the titles of drafts, as edit.php does.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group os-security
 * @requires function wp_get_abilities
 */
class Tests_OpenStation_SecurityReadGates extends WP_UnitTestCase {

	/**
	 * What this test cannot ask, and why.
	 */
	const NOT_ASKED = array(
		'GET /desktop-mode/v1/oauth/callback'  => 'Its `state` is a one-time value. See securityCore.php.',
		'ability desktop-mode/analyze-comment' => 'It asks an AI provider. See aiAbilities.php.',
	);

	/**
	 * Answers that count what the caller may not read on purpose, and
	 * where that is written down.
	 */
	const COUNTS_EVERYTHING = array(
		'GET /desktop-mode/v1/living-tree/snapshot' => 'Totals for the whole site: includes/rest/README.md.',
		'ability desktop-mode/search-comments'      => 'Rows are gated after the query, so `total` covers more: AGENTS.md.',
		'app desktop-mode-dashboard'                => 'Published posts and pages. A sealed one is published: WordPress lists it for everyone.',
	);

	/** The tabs of the comments. The app takes their names without listing them. */
	const TABS = array( 'all', 'mine', 'spam', 'trash' );

	const TAXONOMIES = array( 'category', 'post_tag', 'os_rg_label' );

	const POST_TYPES = array( 'post', 'page', 'attachment', 'os_rg_row' );

	/** In every hidden text, so a search for it finds them all. */
	const WORD = 'findable';

	/**
	 * What these parameters take wherever they are. Any other gets
	 * everything in the fixture that its type allows.
	 */
	const VALUES = array(
		'taxonomy'  => self::TAXONOMIES,
		'search'    => array( self::WORD, '' ),
		'query'     => array( self::WORD, '' ),
		'q'         => array( self::WORD, '' ),
		'offset'    => array( 0, 10, 20, 30, 40 ),
		'page'      => array( 1, 2 ),
		'per_page'  => array( 100 ),
		'perPage'   => array( 100 ),
		'limit'     => array( 50 ),
		'line'      => array( 0 ),
		'since'     => array( 0 ),
		'source'    => array( 'debug-log' ),
		'sessionId' => array( 'debug-session' ),
	);

	/** @var array<string,string> Marker => what it is part of. */
	private $markers = array();

	/** @var array<int,int> Every id a parameter gets. */
	private $ids = array();

	/** @var string[] Every name and key a parameter gets. */
	private $words = array();

	/** @var array<string,int> Caller => user id. */
	private $users = array();

	/** @var array<string,int> What anyone may read: a post, a comment, an image, a category and a tag. */
	private $shown = array();

	/** @var array{post?:WP_Post,comment?:WP_Comment} What `get_post( 0 )` and `get_comment( 0 )` answer to the id 0. */
	private $globals = array();

	public function set_up() {
		parent::set_up();
		openstation_files_install_schema();
		openstation_games_install_schema();
		// An order, a log entry: published rows with no front end.
		register_post_type(
			'os_rg_row',
			array(
				'public'       => false,
				'show_ui'      => true,
				'map_meta_cap' => true,
				'supports'     => array( 'title', 'editor', 'excerpt', 'thumbnail', 'comments', 'custom-fields' ),
				'taxonomies'   => array( 'category', 'post_tag' ),
			)
		);
		register_taxonomy( 'os_rg_label', self::POST_TYPES, array( 'public' => false ) );
		foreach ( self::POST_TYPES as $type ) {
			register_post_meta( $type, 'os_rg_meta', array( 'type' => 'string', 'single' => true, 'show_in_rest' => true ) );
		}
		openstation_register_game( 'os-rg-game', array( 'title' => 'Read gates', 'script' => 'jquery' ) );
		add_filter(
			'pre_http_request',
			static function () {
				return new WP_Error( 'offline', 'This test makes no requests.' );
			}
		);

		$this->words = array_merge( array( self::WORD, 'os-rg-game', 'known@example.org' ), self::TAXONOMIES, self::POST_TYPES );
		foreach ( array( 'owner' => 'administrator', 'subscriber' => 'subscriber', 'contributor' => 'contributor' ) as $caller => $role ) {
			$this->users[ $caller ] = $this->know( self::factory()->user->create( array( 'role' => $role ) ) );
			update_user_meta( $this->users[ $caller ], 'desktop_mode_mode', '1' );
			// Anyone can turn this on for themselves. It opens nothing on its own.
			openstation_save_os_settings( $this->users[ $caller ], array( 'developerModeEnabled' => true ) );
		}
		if ( is_multisite() ) {
			grant_super_admin( $this->users['owner'] );
		}
		$post        = self::factory()->post->create( array( 'post_author' => $this->users['owner'] ) );
		$this->shown = array_map(
			array( $this, 'know' ),
			array(
				'post'     => $post,
				'comment'  => self::factory()->comment->create( array( 'comment_post_ID' => $post, 'comment_author_email' => 'known@example.org' ) ),
				'image'    => self::factory()->attachment->create_object( 'shown.jpg', $post, array( 'post_mime_type' => 'image/jpeg' ) ),
				'category' => self::factory()->category->create(),
				'post_tag' => self::factory()->tag->create(),
			)
		);
	}

	public function tear_down() {
		$GLOBALS['wp_rest_server'] = null;
		unset( $GLOBALS['comment'] );
		foreach ( self::POST_TYPES as $type ) {
			unregister_post_meta( $type, 'os_rg_meta' );
		}
		_unregister_post_type( 'os_rg_row' );
		_unregister_taxonomy( 'os_rg_label' );
		openstation_unregister_game( 'os-rg-game' );
		$files = openstation_stored_files_dir( $this->users['owner'] );
		if ( is_dir( $files ) ) {
			$this->rmdir( $files );
			$this->delete_folders( $files );
		}
		parent::tear_down();
	}

	/**
	 * @dataProvider data_callers
	 *
	 * @param string $caller Who asks.
	 */
	public function test_no_answer_carries_what_the_caller_may_not_read( $caller ) {
		$this->hide_everything();
		$this->lead_to_everything();
		$leaks = array();
		foreach ( $this->ask_everything( $caller ) as $question => $answer ) {
			foreach ( $this->told( $question, $answer ) as $what ) {
				$leaks += array( "$answer[of] $what" => "$question tells a $caller $what." );
			}
		}
		$this->assertSame( array(), array_values( $leaks ), 'Gate the read: see "A status is not a permission" in AGENTS.md.' );
	}

	/**
	 * Most routes turn a Subscriber away before they get to an object. A
	 * Contributor gets that far, and may not read any of these either.
	 *
	 * @return array[]
	 */
	public function data_callers() {
		return array(
			'visitor'     => array( 'visitor' ),
			'subscriber'  => array( 'subscriber' ),
			'contributor' => array( 'contributor' ),
		);
	}

	/**
	 * A count that moves when a hidden object appears says that it exists.
	 *
	 * Not asked as a Contributor: edit.php and edit-comments.php count
	 * drafts, held comments and spam for them, and so do the windows that
	 * replace those.
	 */
	public function test_no_count_covers_what_the_caller_may_not_read() {
		$before = array();
		foreach ( array( 'visitor', 'subscriber' ) as $caller ) {
			$before[ $caller ] = $this->told_without_the_clock( $caller );
		}
		$asked = array( $this->ids, $this->words );
		$this->hide_everything();
		list( $this->ids, $this->words ) = $asked;
		// A cached answer would not move.
		$GLOBALS['wpdb']->query( "DELETE FROM {$GLOBALS['wpdb']->options} WHERE option_name LIKE '%\_transient\_%'" );
		self::flush_cache();

		$moved = array();
		foreach ( $before as $caller => $answers ) {
			foreach ( $this->told_without_the_clock( $caller ) as $of => $now ) {
				foreach ( array_diff_assoc( $now, $answers[ $of ] ) as $question => $text ) {
					$moved[ $of ] = "$question told a $caller " . ( $answers[ $of ][ $question ] ?? 'nothing' ) . ", and now $text";
				}
			}
		}
		$this->assertSame( array(), array_diff_key( $moved, self::COUNTS_EVERYTHING ), 'Count what the caller may read: see "A status is not a permission" in AGENTS.md.' );
		$this->assertSame( array(), array_diff_key( self::COUNTS_EVERYTHING, $moved ), 'These do not count everything: take them off the list.' );
	}

	/**
	 * Without this, a parameter that gets the wrong value passes for a gate.
	 */
	public function test_the_owner_finds_everything_the_others_may_not_read() {
		$this->hide_everything();
		$found = array();
		$asked = array();
		foreach ( $this->ask_everything( 'owner' ) as $question => $answer ) {
			$found                 += array_flip( $this->told( $question, $answer ) );
			$asked[ $answer['of'] ] = $answer['ok'] || ! empty( $asked[ $answer['of'] ] );
		}
		$this->assertSame( array(), array_values( array_diff( $this->markers, array_keys( $found ) ) ), 'No answer shows these to their owner, so nothing tells whether they are gated.' );
		$unanswered = array_keys( $asked, false, true );
		$this->assertSame( array(), array_values( array_diff( $unanswered, array_keys( self::NOT_ASKED ) ) ), 'These give their owner no answer. Add what they need to the fixture, or list them in NOT_ASKED with the reason.' );
		$this->assertSame( array(), array_values( array_diff( array_keys( self::NOT_ASKED ), $unanswered ) ), 'These are gone: take them off the list.' );
	}

	/**
	 * The same for the apps, which open one thing after another.
	 */
	public function test_the_owner_opens_an_app_down_to_a_held_comment() {
		$this->hide_everything();
		wp_set_current_user( $this->users['owner'] );
		foreach ( $this->open_app( openstation_apps_registry()->get( 'my-wordpress' ) ) as $question => $answer ) {
			if ( in_array( 'the email on the held comment', $this->told( $question, $answer ), true ) ) {
				$this->assertMatchesRegularExpression( '/"section":"posts","into":\d+,"relation":"comments","item":\d+/', $question );
				return;
			}
		}
		$this->fail( 'No state of WP Explorer shows a held comment to its owner, so nothing tells whether it is gated.' );
	}

	/*
	 * The fixture.
	 */

	/**
	 * One of each thing WordPress keeps from a Subscriber.
	 */
	private function hide_everything() {
		$owner = $this->users['owner'];
		wp_set_current_user( $owner );
		$email         = $this->hide( 'the email of another user' ) . '@example.org';
		$other         = $this->know( self::factory()->user->create( array( 'role' => 'editor', 'user_email' => $email ) ) );
		$this->words[] = $email;
		$label         = $this->know(
			self::factory()->term->create(
				array(
					'taxonomy'    => 'os_rg_label',
					'name'        => $this->hide( 'the name of a term of a private taxonomy' ),
					'slug'        => $this->hide( 'the slug of a term of a private taxonomy' ),
					'description' => $this->hide( 'the description of a term of a private taxonomy' ),
				)
			)
		);

		// WordPress shows everyone the title of a sealed post, and nothing else.
		$sealed = array( 'post_password' => 'open-sesame', 'post_title' => 'Sealed', 'post_name' => 'sealed' );
		$posts  = array(
			'sealed post'    => $sealed,
			'sealed page'    => $sealed + array( 'post_type' => 'page' ),
			'internal row'   => array( 'post_type' => 'os_rg_row' ),
			'private post'   => array( 'post_status' => 'private' ),
			'private page'   => array( 'post_status' => 'private', 'post_type' => 'page' ),
			'draft'          => array( 'post_status' => 'draft' ),
			'pending post'   => array( 'post_status' => 'pending' ),
			'scheduled post' => array( 'post_status' => 'future', 'post_date' => gmdate( 'Y-m-d H:i:s', time() + WEEK_IN_SECONDS ) ),
			'trashed post'   => array( 'post_status' => 'trash' ),
			'private note'   => array( 'post_status' => 'private', 'post_type' => OPENSTATION_NOTES_POST_TYPE ),
		);
		foreach ( $posts as $what => $args ) {
			$id = $this->hide_post( $what, $args );
			foreach ( array( 'category' => $this->shown['category'], 'post_tag' => $this->shown['post_tag'], 'os_rg_label' => $label ) as $taxonomy => $term ) {
				wp_set_object_terms( $id, $term, $taxonomy );
			}
			$comment = $this->hide_comment( "comment on the $what", array( 'comment_post_ID' => $id ) );
			if ( 'private post' === $what ) {
				$this->globals = array( 'post' => get_post( $id ), 'comment' => get_comment( $comment ) );
			}
			// `comment_post_ID` and `comment_parent` are independent, so a thread can cross posts.
			$this->hide_comment( "reply on the $what", array( 'comment_post_ID' => $id, 'comment_parent' => $this->shown['comment'] ) );
			// An attachment has the status of its parent, or the one that had before the trash.
			if ( isset( $args['post_status'] ) && 'trash' !== $args['post_status'] ) {
				$this->hide_attachment( $what, $id );
			}
		}
		$this->hide_comment( 'comment on no post', array( 'comment_post_ID' => 0 ) );
		$this->know( 0 );
		foreach ( array( '0' => 'held', 'spam' => 'spam', 'trash' => 'trashed' ) as $status => $what ) {
			$this->hide_comment( "$what comment", array( 'comment_post_ID' => $this->shown['post'], 'comment_approved' => (string) $status ) );
		}
		$revision = array( 'post_type' => 'revision', 'post_status' => 'inherit', 'post_parent' => $this->shown['post'], 'post_name' => "{$this->shown['post']}-revision-v1" );
		$this->hide_post( 'revision', $revision );

		$this->hide_files( $owner, $other );
		$this->hide_agent_work( $owner );
		$this->hide_error_log( $owner );
		$this->know( openstation_games_create_challenge( 'os-rg-game', $owner, $other, 5, array( 'note' => $this->hide( 'the note on a challenge between others' ) ) ) );
		openstation_save_session( $owner, array( 'windows' => array( array( 'id' => 'one', 'url' => admin_url( 'index.php' ), 'title' => $this->hide( 'a window in the session of another user' ) ) ) ) );
		openstation_debug_publish( self::VALUES['sessionId'][0], self::WORD, array( 'text' => $this->hide( 'a message on the debug channel' ) ) );
		WP_Application_Passwords::create_new_application_password( $owner, array( 'name' => $this->hide( 'the name of an application password of another user' ) ) );
	}

	/**
	 * Remember an id, so that every parameter gets it.
	 *
	 * @param int $id Id.
	 * @return int The same id.
	 */
	private function know( $id ) {
		$this->assertIsInt( $id );
		$this->ids[ $id ] = $id;
		return $id;
	}

	/**
	 * @param string $what What the text is part of.
	 * @return string A text no answer may repeat.
	 */
	private function hide( $what ) {
		$marker                   = 'zq' . ( 100 + count( $this->markers ) ) . 'zq';
		$this->markers[ $marker ] = $what;
		return $marker;
	}

	private function hide_post( $what, array $args ) {
		foreach ( array( 'title', 'content', 'excerpt', 'name' ) as $field ) {
			if ( ! isset( $args[ "post_$field" ] ) ) {
				$args[ "post_$field" ] = $this->hide( "the $field of the $what" ) . ' ' . self::WORD;
			}
		}
		$args['post_content'] .= " <img class=\"wp-image-{$this->shown['image']}\" />";
		$id                    = $this->know( self::factory()->post->create( $args + array( 'post_author' => $this->users['owner'] ) ) );
		$this->words[]         = get_post( $id )->post_name;
		update_post_meta( $id, '_thumbnail_id', $this->shown['image'] );
		// WordPress shows everyone the registered meta of a sealed post too.
		if ( ! isset( $args['post_password'] ) && registered_meta_key_exists( 'post', 'os_rg_meta', get_post_type( $id ) ) ) {
			update_post_meta( $id, 'os_rg_meta', $this->hide( "the meta of the $what" ) );
		}
		return $id;
	}

	private function hide_comment( $what, array $args ) {
		return $this->know(
			self::factory()->comment->create(
				$args + array(
					'comment_content'      => $this->hide( "the text of the $what" ) . ' ' . self::WORD,
					'comment_author'       => $this->hide( "the author of the $what" ),
					'comment_author_email' => $this->hide( "the email on the $what" ) . '@example.org',
					'comment_author_url'   => 'https://example.org/' . $this->hide( "the site on the $what" ),
				)
			)
		);
	}

	private function hide_attachment( $what, $parent ) {
		$what = "file attached to the $what";
		$id   = $this->know(
			self::factory()->attachment->create_object(
				$this->hide( "the path of the $what" ) . '.jpg',
				$parent,
				array(
					'post_mime_type' => 'image/jpeg',
					'post_author'    => $this->users['owner'],
					'post_title'     => $this->hide( "the title of the $what" ) . ' ' . self::WORD,
					'post_excerpt'   => $this->hide( "the caption of the $what" ),
					'post_content'   => $this->hide( "the description of the $what" ),
				)
			)
		);
		update_post_meta( $id, '_wp_attachment_image_alt', $this->hide( "the alt text of the $what" ) );
		$this->hide_comment( "comment on the $what", array( 'comment_post_ID' => $id ) );
	}

	/**
	 * A folder with a file in it, both shared with someone else.
	 *
	 * @param int $owner Whose they are.
	 * @param int $other Whom they are shared with.
	 */
	private function hide_files( $owner, $other ) {
		$disk_name = wp_generate_uuid4();
		file_put_contents( openstation_stored_files_ensure_dir( $owner ) . "/$disk_name", $this->hide( 'the bytes of the file of another user' ) );
		$file   = $this->know(
			openstation_stored_files_create(
				$owner,
				array(
					'display_name' => $this->hide( 'the name of the file of another user' ) . '.txt',
					'disk_name'    => $disk_name,
					'size_bytes'   => 7,
					'mime'         => 'text/plain',
				)
			)
		);
		$folder = $this->know( openstation_files_create_folder( $owner, array( 'name' => $this->hide( 'the name of the folder of another user' ) ) ) );
		$this->know( openstation_files_place( $owner, 0, 'folder', (string) $folder ) );
		$this->know( openstation_files_place( $owner, $folder, 'upload', (string) $file ) );
		$this->know( openstation_folder_share_invite( $folder, $owner, 'user', (string) $other, 'read' ) );
		$this->know( openstation_stored_file_share_invite( $file, $owner, $other ) );
	}

	/**
	 * What anyone may read, and leads to what they may not: a public
	 * reply to each hidden comment, and a folder shared with everyone
	 * with a tile for each hidden thing. Both outlive a post that goes
	 * back to draft.
	 */
	private function lead_to_everything() {
		$owner  = $this->users['owner'];
		$ids    = $this->ids;
		$folder = $this->know( openstation_files_create_folder( $owner, array( 'name' => 'Shared', 'share_mode' => 'all' ) ) );
		foreach ( $ids as $id ) {
			foreach ( array( 'post', 'attachment', 'comment', 'term', 'user' ) as $type ) {
				openstation_files_place( $owner, $folder, $type, (string) $id );
			}
			if ( get_comment( $id ) ) {
				$this->know( self::factory()->comment->create( array( 'comment_post_ID' => $this->shown['post'], 'comment_parent' => $id ) ) );
			}
		}
	}

	/**
	 * A chat with an agent, and a job it finished.
	 *
	 * @param int $owner Whose they are.
	 */
	private function hide_agent_work( $owner ) {
		$agent = $this->know( openstation_agent_create( array( 'name' => 'Read gates', 'role' => 'editor' ) )->ID );
		$chat  = $this->know(
			self::factory()->post->create(
				array(
					'post_type'    => OPENSTATION_AGENT_CHAT_POST_TYPE,
					'post_author'  => $owner,
					'post_title'   => $this->hide( 'the title of the chat of another user' ),
					'post_content' => wp_slash( wp_json_encode( array( array( 'role' => 'user', 'text' => $this->hide( 'the text of the chat of another user' ), 'at' => 1 ) ) ) ),
				)
			)
		);
		update_post_meta( $chat, '_desktop_mode_agent_chat_agent_id', $agent );

		$job           = wp_generate_uuid4();
		$this->words[] = $job;
		update_option(
			"openstation_agent_job_$job",
			array(
				'id'       => $job,
				'owner'    => $owner,
				'agent'    => $agent,
				'status'   => 'completed',
				'result'   => array( 'text' => $this->hide( 'the result of the job of another user' ) ),
				'created'  => time(),
				'deadline' => time() + HOUR_IN_SECONDS,
			)
		);
	}

	/**
	 * A line in the error log, and the source file it names.
	 *
	 * @param int $owner Whose folder the two go in.
	 */
	private function hide_error_log( $owner ) {
		$log     = openstation_stored_files_ensure_dir( $owner ) . '/error.log';
		$source  = openstation_stored_files_ensure_dir( $owner ) . '/source.php';
		$message = $this->hide( 'a line of the error log' );
		file_put_contents( $log, "[01-Sep-2026 10:00:00 UTC] PHP Fatal error:  $message in $source on line 1\n" );
		file_put_contents( $source, '<?php // ' . $this->hide( 'a line of the source code' ) );
		add_filter(
			'openstation_code_blue_log_sources',
			static function () use ( $log ) {
				return array( array( 'id' => self::VALUES['source'][0], 'label' => 'Log', 'path' => $log ) );
			}
		);
		array_push( $this->words, $source, OpenStation\Apps\CodeBlue\signature( 'fatal', $message, $source ) );
	}

	/*
	 * The walk.
	 */

	/**
	 * Every answer a caller can get.
	 *
	 * @param string $caller Who asks.
	 * @return Generator<string,array{of:string,ok:bool,text:string}> Question => the route, ability or app it is for, whether it got an answer, and the answer.
	 */
	private function ask_everything( $caller ) {
		yield from $this->ask_routes_and_abilities( $caller );

		// The plugin adds fields to some of WordPress's own lists.
		foreach ( preg_grep( '#^/wp/v2/[\w-]+$#', array_keys( rest_get_server()->get_routes( 'wp/v2' ) ) ) as $list ) {
			$schema = rest_get_server()->get_route_options( $list )['schema'] ?? null;
			if ( ! $schema || empty( $GLOBALS['wp_rest_additional_fields'][ $schema()['title'] ?? '' ] ) ) {
				continue;
			}
			foreach ( array( 'view', 'edit' ) as $context ) {
				yield "GET $list?context=$context" => $this->ask( "GET $list", $list, array( 'context' => $context, 'per_page' => 100 ) );
				foreach ( $this->ids as $id ) {
					yield "GET $list/$id?context=$context" => $this->ask( "GET $list", "$list/$id", array( 'context' => $context ) );
				}
			}
		}

		yield from $this->ask_apps( $caller );
	}

	/**
	 * Every answer of the apps.
	 *
	 * @param string $caller Who asks.
	 * @return Generator
	 */
	private function ask_apps( $caller ) {
		foreach ( openstation_apps_registry()->all() as $app ) {
			$ask = function ( $state ) use ( $app ) {
				return $this->ask_app( $app, $state );
			};
			// A string in the state is a search, a tab or a filter.
			$strings = array( 'enum' => array_merge( array( self::WORD ), self::POST_TYPES, self::TAXONOMIES ) );
			$args    = array_map(
				static function ( $value ) use ( $strings ) {
					return is_string( $value ) ? $strings : array( 'type' => gettype( $value ) );
				},
				$app->defaults()
			);
			yield from $this->ask_with_every_value( "app {$app->id()}", $ask, $args );
			// Everything opens for the owner, and that takes too long.
			if ( 'owner' !== $caller ) {
				yield from $this->open_app( $app );
			}
		}
	}

	private function ask_app( $app, array $state ) {
		return $this->ask( "app {$app->id()}", "/desktop-mode/v1/apps/{$app->id()}/dispatch", array( 'action' => 'refresh', 'state' => $state ), 'POST' );
	}

	/**
	 * The same without the state, which is the question, and without the
	 * lists of WP Explorer: see the top of this file.
	 *
	 * @param OpenStation\App\App $app   App.
	 * @param array               $state State.
	 * @return array{of:string,ok:bool,text:string}
	 */
	private function look_into_app( $app, array $state ) {
		$answer = $this->ask_app( $app, $state );
		$shown  = json_decode( $answer['text'], true );
		unset( $shown['state'] );
		if ( 'my-wordpress' === $app->id() ) {
			unset( $shown['data']['list'] );
		}
		return array( 'text' => wp_json_encode( $shown ) ) + $answer;
	}

	/**
	 * What an app leads to in four steps: a section, a post in it, its
	 * comments, one of those. A name and an id take turns. The names are
	 * the ones the app lists, under the name of the field or as an `id`.
	 * What shows nothing new leads nowhere.
	 *
	 * @param OpenStation\App\App $app    App.
	 * @param array               $state  What is open.
	 * @param string[]            $known  The ids it listed on the way.
	 * @param string              $before What it showed one step before.
	 * @return Generator
	 */
	private function open_app( $app, array $state = array(), array $known = array(), $before = '' ) {
		$answer = $this->look_into_app( $app, $state );
		yield "app {$app->id()} " . wp_json_encode( $state ) => $answer;
		if ( $answer['text'] === $before || count( $state ) > 3 ) {
			return;
		}
		if ( 3 === count( $state ) ) {
			// The comments of one post opened. Those of a post that shows nothing itself may too.
			foreach ( $this->ids as $id ) {
				$other = array_replace( $state, array( array_keys( $state )[1] => $id ) );
				yield "app {$app->id()} " . wp_json_encode( $other ) => $this->look_into_app( $app, $other );
			}
		}

		$shown = json_decode( $answer['text'], true );
		$names = array( 'id' => array(), 'tab' => array_merge( self::TABS, array_column( $app->menu_tabs(), 'id' ) ) );
		array_walk_recursive(
			$shown,
			static function ( $value, $key ) use ( &$names ) {
				if ( is_string( $value ) ) {
					$names[ $key ][ $value ] = $value;
				}
			}
		);
		$takes_id = count( $state ) % 2;
		foreach ( array_diff_key( $app->defaults(), $state, self::VALUES ) as $field => $default ) {
			$values = array();
			if ( $takes_id && is_int( $default ) ) {
				$values = $this->ids;
			} elseif ( ! $takes_id && is_string( $default ) ) {
				$values = array_diff( $names[ $field ] ?? $names['id'], $known );
			}
			foreach ( $values as $value ) {
				yield from $this->open_app( $app, $state + array( $field => $value ), array_merge( $known, $names['id'] ), $answer['text'] );
			}
		}
	}

	/**
	 * Every answer of the plugin's own GET routes and of the read-only abilities.
	 *
	 * @param string $caller Who asks.
	 * @return Generator
	 */
	private function ask_routes_and_abilities( $caller ) {
		wp_set_current_user( 'visitor' === $caller ? 0 : $this->users[ $caller ] );
		// Some routes and fields register for the user of the request.
		$GLOBALS['wp_rest_server']            = null;
		$GLOBALS['wp_rest_additional_fields'] = array();

		foreach ( preg_grep( '#^(wp|oembed)\b#', rest_get_server()->get_namespaces(), PREG_GREP_INVERT ) as $namespace ) {
			foreach ( rest_get_server()->get_routes( $namespace ) as $route => $handlers ) {
				foreach ( $handlers as $handler ) {
					// The namespace itself is WordPress's list of the routes in it.
					if ( empty( $handler['methods']['GET'] ) || "/$namespace" === $route ) {
						continue;
					}
					$groups = self::groups_of( $route );
					$ask    = function ( $params ) use ( $route, $groups ) {
						$path = strtr( $route, array_combine( array_column( $groups, 'group' ), array_intersect_key( $params, $groups ) ) );
						return $this->ask( "GET $route", $path, array_diff_key( $params, $groups ) );
					};
					yield from $this->ask_with_every_value( "GET $route", $ask, $groups + $handler['args'] );
				}
			}
		}

		foreach ( wp_get_abilities() as $name => $ability ) {
			if ( empty( $ability->get_meta()['annotations']['readonly'] ) ) {
				continue;
			}
			$schema = $ability->get_input_schema();
			$args   = (array) ( $schema['properties'] ?? array() );
			foreach ( $schema['required'] ?? array() as $required ) {
				$args[ $required ]['required'] = true;
			}
			$ask = function ( $input ) use ( $name, $ability ) {
				$this->leave_in_the_globals( '', (array) $input );
				$answer = true === $ability->check_permissions( $input ) ? $ability->execute( $input ) : new WP_Error( 'refused' );
				return array(
					'of'   => "ability $name",
					'ok'   => ! is_wp_error( $answer ),
					'text' => wp_json_encode( is_wp_error( $answer ) ? $answer->errors : $answer ),
				);
			};
			yield from $this->ask_with_every_value( "ability $name", $ask, $args );
		}
	}

	/**
	 * Ask with every value of the required parameters, then again with
	 * each value of each optional one where that got an answer.
	 *
	 * @param string   $of   What is asked.
	 * @param callable $ask  Takes the parameters, returns the answer.
	 * @param array[]  $args Parameter => schema.
	 * @return Generator
	 */
	private function ask_with_every_value( $of, callable $ask, array $args ) {
		// All there is when a required parameter has no value to take.
		yield $of => array( 'of' => $of, 'ok' => false, 'text' => '' );
		if ( isset( self::NOT_ASKED[ $of ] ) ) {
			return;
		}
		$required = array( array() );
		$optional = array();
		foreach ( $args as $name => $schema ) {
			$values = $this->values_for( $name, $schema );
			if ( empty( $schema['required'] ) ) {
				$optional[ $name ] = $values;
				continue;
			}
			$combined = array();
			foreach ( $required as $params ) {
				foreach ( $values as $value ) {
					$combined[] = $params + array( $name => $value );
				}
			}
			$required = $combined;
		}
		foreach ( $required as $params ) {
			$answer = $ask( $params );
			yield "$of " . wp_json_encode( $params ) => $answer;
			foreach ( $answer['ok'] ? $optional : array() as $name => $values ) {
				foreach ( $values as $value ) {
					$more = $params + array( $name => $value );
					yield "$of " . wp_json_encode( $more ) => $ask( $more );
				}
			}
		}
	}

	/**
	 * @param string $name   Parameter.
	 * @param array  $schema Its schema.
	 * @return array Everything in the fixture it could take.
	 */
	private function values_for( $name, array $schema ) {
		if ( isset( self::VALUES[ $name ] ) || isset( $schema['enum'] ) ) {
			return self::VALUES[ $name ] ?? $schema['enum'];
		}
		$strings = array_merge( $this->words, array_map( 'strval', $this->ids ) );
		if ( isset( $schema['pattern'] ) ) {
			return preg_grep( "#^{$schema['pattern']}$#", $strings );
		}
		$by_type = array(
			'integer' => $this->ids,
			'number'  => $this->ids,
			'string'  => array_merge( $strings, array( implode( ',', $this->ids ) ) ),
			'boolean' => array( true, false ),
			'array'   => array( $this->ids, $this->words ),
		);
		$types   = (array) ( $schema['type'] ?? array( 'integer', 'string' ) );
		return array_merge( ...array_values( array_intersect_key( $by_type, array_flip( $types ) ) + array( array() ) ) );
	}

	/**
	 * The named groups of a route, as schemas.
	 *
	 * @param string $route Route.
	 * @return array[] Name => the group and its pattern.
	 */
	private static function groups_of( $route ) {
		// A group ends at the parenthesis that balances the one it starts with.
		preg_match_all( '#\(\?P<(\w+)>((?:[^()\\\\]|\\\\.|\((?2)\))*)\)#', $route, $found, PREG_SET_ORDER );
		$groups = array();
		foreach ( $found as list( $group, $name, $pattern ) ) {
			$groups[ $name ] = compact( 'group', 'pattern' ) + array( 'required' => true );
		}
		return $groups;
	}

	/**
	 * @param string $of     What is asked.
	 * @param string $path   Path.
	 * @param array  $params Parameters.
	 * @param string $method HTTP method.
	 * @return array{of:string,ok:bool,text:string}
	 */
	private function ask( $of, $path, array $params, $method = 'GET' ) {
		$this->leave_in_the_globals( $path, $params );
		$request = new WP_REST_Request( $method, $path );
		if ( 'GET' === $method ) {
			$request->set_query_params( $params );
		} else {
			$request->set_header( 'Content-Type', 'application/json' );
			$request->set_body( wp_json_encode( $params ) );
		}
		$response = rest_do_request( $request );
		$text     = wp_json_encode( rest_get_server()->response_to_data( $response, false ) );
		$download = openstation_files_download_stream( $response );
		if ( $download ) {
			$text .= $download['name'] . file_get_contents( $download['path'] );
			if ( $download['delete_after'] ) {
				unlink( $download['path'] );
			}
		}
		return array(
			'of'   => $of,
			'ok'   => ! $response->is_error(),
			'text' => $text,
		);
	}

	/**
	 * WordPress answers the id 0 with what the last loop left in its
	 * globals. A question with that id finds something hidden there. Any
	 * other finds a public post, which must not vouch for a comment that
	 * has no post.
	 *
	 * @param string $path   Path, or nothing for an ability.
	 * @param array  $params Parameters.
	 */
	private function leave_in_the_globals( $path, array $params ) {
		$asks_for_zero      = preg_match( '/\b0\b/', $path . ' ' . wp_json_encode( $params ) );
		$GLOBALS['post']    = $asks_for_zero ? $this->globals['post'] ?? null : get_post( $this->shown['post'] );
		$GLOBALS['comment'] = $asks_for_zero ? $this->globals['comment'] ?? null : get_comment( $this->shown['comment'] );
	}

	/**
	 * What an answer gives away: the markers in it, but for those the
	 * question already held.
	 *
	 * @param string $question The question, parameters included.
	 * @param array  $answer   The answer.
	 * @return string[] What the markers are part of.
	 */
	private function told( $question, array $answer ) {
		preg_match_all( '/zq\d+zq/i', $answer['text'], $found );
		preg_match_all( '/zq\d+zq/', $question, $known );
		$found = array_diff( array_map( 'strtolower', $found[0] ), $known[0] );
		return array_values( array_intersect_key( $this->markers, array_flip( $found ) ) );
	}

	/**
	 * @param string $caller Who asks.
	 * @return array<string,array<string,string>> Route, ability or app => question => answer, without the times in it.
	 */
	private function told_without_the_clock( $caller ) {
		$told = array();
		foreach ( array( $this->ask_routes_and_abilities( $caller ), $this->ask_apps( $caller ) ) as $answers ) {
			foreach ( $answers as $question => $answer ) {
				$told[ $answer['of'] ][ $question ] = preg_replace( '/\d{10,}|\d\d:\d\d:\d\d/', '', $answer['text'] );
			}
		}
		return $told;
	}
}
