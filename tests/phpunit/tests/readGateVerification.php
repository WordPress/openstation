<?php
/**
 * Exhaustive check of the shared read-gate helpers against Core.
 *
 * The property: a helper may call a post readable only when Core's own
 * REST API hands this caller the post's body, and, for a post type with
 * no readable front end, only when the caller can also edit the post.
 * That is the four-gate table in AGENTS.md ("A status is not a
 * permission"), with Core as the oracle instead of a copy of the rule.
 *
 * Every combination in the domain below is checked, not a sample:
 * caller, whether the caller wrote the post, status, password state and
 * post type. A failure lists each counterexample as one sentence.
 *
 * Part of the default suite, so CI runs it on every pull request. Run it
 * alone with `--group read-gate-verification`; the `verify-read-gates`
 * project skill says when, and how to read a failure.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group read-gate-verification
 */
class Tests_OpenStation_ReadGateVerification extends WP_UnitTestCase {

	/** A viewable custom post type: public, in REST. */
	const PUBLIC_TYPE = 'os_vf_public';

	/**
	 * A custom post type with no readable front end but a REST route,
	 * the shape of a plugin's order, submission log or queue entry.
	 * `map_meta_cap` makes `read_post` on a published row resolve to
	 * plain `read`.
	 */
	const INTERNAL_TYPE = 'os_vf_internal';

	const PASSWORD = 'open-sesame';

	const CALLERS = array( 'anonymous', 'no role', 'subscriber', 'contributor', 'author', 'editor', 'administrator' );

	const STATUSES = array( 'publish', 'private', 'draft', 'pending', 'future' );

	const TYPES = array( 'post', 'page', self::PUBLIC_TYPE, self::INTERNAL_TYPE );

	/**
	 * `none`: no password. `locked`: a password, no cookie. `unlocked`:
	 * a password, and the `wp-postpass` cookie Core's password form sets.
	 */
	const PASSWORD_STATES = array( 'none', 'locked', 'unlocked' );

	/** @var array<string,int> Caller label => user id (0 for anonymous). */
	private $users = array();

	/** @var int The author of every post a caller did not write. */
	private $other_author;

	public function set_up() {
		parent::set_up();

		register_post_type(
			self::PUBLIC_TYPE,
			array(
				'public'       => true,
				'show_in_rest' => true,
				'supports'     => array( 'title', 'editor', 'comments' ),
			)
		);
		register_post_type(
			self::INTERNAL_TYPE,
			array(
				'public'             => false,
				'publicly_queryable' => false,
				'show_in_rest'       => true,
				'map_meta_cap'       => true,
				'supports'           => array( 'title', 'editor', 'comments' ),
			)
		);

		foreach ( self::CALLERS as $caller ) {
			if ( 'anonymous' === $caller ) {
				$this->users[ $caller ] = 0;
				continue;
			}
			$this->users[ $caller ] = self::factory()->user->create( array( 'role' => 'no role' === $caller ? '' : $caller ) );
		}
		$this->other_author = self::factory()->user->create( array( 'role' => 'administrator' ) );
	}

	public function tear_down() {
		unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ], $GLOBALS['post'] );
		$GLOBALS['wp_rest_server'] = null;
		parent::tear_down();
	}

	public function test_helpers_never_grant_more_than_core_and_the_viewability_gate() {
		$posts   = $this->create_posts();
		$leaks   = array();
		$checked = 0;

		foreach ( self::CALLERS as $caller ) {
			wp_set_current_user( $this->users[ $caller ] );
			// A fresh REST server per caller: the posts controller keeps
			// per-instance password state between dispatches.
			$GLOBALS['wp_rest_server'] = null;

			foreach ( self::PASSWORD_STATES as $password_state ) {
				if ( 'unlocked' === $password_state ) {
					$_COOKIE[ 'wp-postpass_' . COOKIEHASH ] = wp_slash( $this->password_cookie() );
				} else {
					unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ] );
				}

				foreach ( $posts as $entry ) {
					if ( ( 'none' === $password_state ) !== ( '' === $entry['post']->post_password ) ) {
						continue;
					}
					if ( 'own' === $entry['owner'] && $entry['author'] !== $caller ) {
						continue;
					}

					++$checked;
					$post    = $entry['post'];
					$allowed = $this->core_shows_body( $post )
						&& ( is_post_type_viewable( $post->post_type ) || current_user_can( 'edit_post', $post->ID ) );

					$verdicts = array(
						'openstation_ai_can_read_post()'           => openstation_ai_can_read_post( $post->ID ),
						'openstation_ai_can_read_comment_parent()' => openstation_ai_can_read_comment_parent( $entry['comment'] ),
						'openstation_my_wordpress_can_read_comment_post()' => openstation_my_wordpress_can_read_comment_post( $post ),
					);
					foreach ( $verdicts as $helper => $readable ) {
						if ( $readable && ! $allowed ) {
							$leaks[] = sprintf(
								'%s: %s says readable; %s',
								$this->describe( $caller, $entry['owner'], $post, $password_state ),
								$helper,
								$this->core_shows_body( $post ) ? 'the type has no front end and the caller cannot edit the post.' : "Core's REST API withholds the body."
							);
						}
					}
				}
			}
		}

		// 13 caller/author pairs (6 signed-in callers x own + someone
		// else's, plus anonymous x someone else's), each over 4 types x
		// (4 statuses x 3 password states + private with no password).
		// Any other number means a loop stopped covering the domain.
		$this->assertSame( 676, $checked, 'The check skipped part of its domain.' );
		$this->assertSame( array(), $leaks, "A read gate grants what Core withholds:\n" . implode( "\n", $leaks ) );
	}

	/**
	 * `get_post( 0 )` falls back to the global post, so an id of 0 (an
	 * orphaned comment) must never be judged against whatever post another
	 * plugin left in `$GLOBALS['post']`.
	 */
	public function test_an_id_of_zero_never_borrows_the_global_post() {
		wp_set_current_user( $this->users['subscriber'] );
		$GLOBALS['post'] = get_post( self::factory()->post->create( array( 'post_status' => 'publish' ) ) );
		$orphan          = self::factory()->comment->create( array( 'comment_post_ID' => 0 ) );

		$this->assertFalse( openstation_ai_can_read_post( 0 ), 'openstation_ai_can_read_post( 0 ) read the global post.' );
		$this->assertFalse( openstation_ai_can_read_comment_parent( $orphan ), 'An orphaned comment was judged against the global post.' );
	}

	/**
	 * One post, with one approved comment, for every author, status,
	 * password state and type.
	 *
	 * @return array<int,array{post:WP_Post,comment:int,owner:string,author:string}>
	 */
	private function create_posts() {
		$authors          = array_diff( self::CALLERS, array( 'anonymous' ) );
		$authors['other'] = 'other';
		$entries          = array();

		foreach ( $authors as $author ) {
			foreach ( self::STATUSES as $status ) {
				foreach ( array( '', self::PASSWORD ) as $password ) {
					// wp_insert_post() strips the password from a private
					// post, so that combination does not exist.
					if ( 'private' === $status && '' !== $password ) {
						continue;
					}
					foreach ( self::TYPES as $type ) {
						$sentinel = 'os-vf-body-' . count( $entries );
						$args     = array(
							'post_author'   => 'other' === $author ? $this->other_author : $this->users[ $author ],
							'post_status'   => $status,
							'post_password' => $password,
							'post_type'     => $type,
							'post_content'  => $sentinel,
						);
						if ( 'future' === $status ) {
							$args['post_date'] = gmdate( 'Y-m-d H:i:s', time() + YEAR_IN_SECONDS );
						}
						$post_id = self::factory()->post->create( $args );

						$entries[] = array(
							'post'     => get_post( $post_id ),
							'sentinel' => $sentinel,
							'comment'  => self::factory()->comment->create(
								array(
									'comment_post_ID'  => $post_id,
									'comment_approved' => '1',
								)
							),
							'owner'    => 'other' === $author ? 'other' : 'own',
							'author'   => $author,
						);
					}
				}
			}
		}

		return $entries;
	}

	/**
	 * Core's answer: does a single-post REST read, as the current user,
	 * return this post's body, in either context?
	 *
	 * Both count. `view` renders it to a reader who may see it; `edit`
	 * returns it raw to anyone with `edit_post`, password or not
	 * (`WP_REST_Posts_Controller::can_access_password_content()`).
	 *
	 * @param WP_Post $post Post.
	 * @return bool
	 */
	private function core_shows_body( WP_Post $post ) {
		foreach ( array( 'view' => 'rendered', 'edit' => 'raw' ) as $context => $field ) {
			$request = new WP_REST_Request( 'GET', rest_get_route_for_post( $post ) );
			$request->set_param( 'context', $context );
			$response = rest_get_server()->dispatch( $request );
			$data     = $response->get_data();
			if ( 200 === $response->get_status() && str_contains( (string) ( $data['content'][ $field ] ?? '' ), $post->post_content ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The cookie value Core's password form sets for {@see self::PASSWORD}.
	 *
	 * @return string
	 */
	private function password_cookie() {
		require_once ABSPATH . WPINC . '/class-phpass.php';
		$hasher = new PasswordHash( 8, true );
		return $hasher->HashPassword( self::PASSWORD );
	}

	/**
	 * One combination, in words.
	 *
	 * @param string  $caller         A {@see self::CALLERS} label.
	 * @param string  $owner          `own` or `other`.
	 * @param WP_Post $post           Post.
	 * @param string  $password_state A {@see self::PASSWORD_STATES} value.
	 * @return string
	 */
	private function describe( $caller, $owner, WP_Post $post, $password_state ) {
		$passwords = array(
			'none'     => 'no password',
			'locked'   => 'a password the caller has not entered',
			'unlocked' => 'a password the caller has entered',
		);
		return sprintf(
			'%s caller, %s, reading a %s %s with %s',
			ucfirst( $caller ),
			'own' === $owner ? 'who wrote it' : 'who did not write it',
			$post->post_status,
			$post->post_type,
			$passwords[ $password_state ]
		);
	}
}
