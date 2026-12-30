<?php
/**
 * Tests for the three layers of the system prompt, which meet in
 * `openstation_ai_compose_instructions()` for the primary run and for
 * the follow-up leg alike.
 *
 * What a plugin can change in the run itself (its tools, its commands,
 * its answer) is in aiSearchLoop.php.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group os-ai
 */
class Tests_OpenStation_AiSearchExtensibility extends WP_UnitTestCase {

	public function tear_down() {
		// Filters added in tests leak across cases otherwise.
		remove_all_filters( 'openstation_ai_system_prompt_appendix' );
		remove_all_filters( 'openstation_ai_system_prompt_replace_capability' );
		remove_all_filters( 'openstation_ai_system_prompt' );
		parent::tear_down();
	}

	// -----------------------------------------------------------------
	// openstation_ai_compose_instructions
	// -----------------------------------------------------------------

	/**
	 * @covers ::openstation_ai_compose_instructions
	 */
	public function test_core_instructions_pass_through_when_nothing_extends() {
		$out = openstation_ai_compose_instructions( 'CORE', array( 'user_id' => 1 ) );
		$this->assertSame( 'CORE', $out );
	}

	/**
	 * @covers ::openstation_ai_compose_instructions
	 */
	public function test_appendix_filter_stacks_onto_core() {
		add_filter( 'openstation_ai_system_prompt_appendix', static function () {
			return 'APPENDIX';
		} );
		$out = openstation_ai_compose_instructions( 'CORE', array( 'user_id' => 1 ) );
		$this->assertSame( "CORE\n\nAPPENDIX", $out );
	}

	/**
	 * @covers ::openstation_ai_compose_instructions
	 */
	public function test_client_append_concatenates() {
		$out = openstation_ai_compose_instructions(
			'CORE',
			array( 'user_id' => 1 ),
			array( 'text' => 'CLIENT', 'mode' => 'append' )
		);
		$this->assertSame( "CORE\n\nCLIENT", $out );
	}

	/**
	 * @covers ::openstation_ai_compose_instructions
	 */
	public function test_client_replace_from_admin_replaces_everything() {
		$admin = $this->factory()->user->create( array( 'role' => 'administrator' ) );
		add_filter( 'openstation_ai_system_prompt_appendix', static function () {
			return 'WOULD_BE_IGNORED';
		} );
		$out = openstation_ai_compose_instructions(
			'CORE',
			array( 'user_id' => $admin ),
			array( 'text' => 'REPLACEMENT', 'mode' => 'replace' )
		);
		$this->assertSame( 'REPLACEMENT', $out );
	}

	/**
	 * @covers ::openstation_ai_compose_instructions
	 */
	public function test_client_replace_from_non_admin_silently_downgrades_to_append() {
		$subscriber = $this->factory()->user->create( array( 'role' => 'subscriber' ) );
		$out        = openstation_ai_compose_instructions(
			'CORE',
			array( 'user_id' => $subscriber ),
			array( 'text' => 'DOWNGRADED', 'mode' => 'replace' )
		);
		// Downgraded to append; `CORE` is preserved + `DOWNGRADED` concatenated.
		$this->assertSame( "CORE\n\nDOWNGRADED", $out );
	}

	/**
	 * @covers ::openstation_ai_compose_instructions
	 */
	public function test_replace_capability_filter_can_loosen_gate() {
		$subscriber = $this->factory()->user->create( array( 'role' => 'subscriber' ) );
		// Loosen — any logged-in reader can replace.
		add_filter( 'openstation_ai_system_prompt_replace_capability', static function () {
			return 'read';
		} );
		$out = openstation_ai_compose_instructions(
			'CORE',
			array( 'user_id' => $subscriber ),
			array( 'text' => 'REPLACEMENT', 'mode' => 'replace' )
		);
		$this->assertSame( 'REPLACEMENT', $out );
	}

	/**
	 * @covers ::openstation_ai_compose_instructions
	 */
	public function test_final_transform_filter_runs_last() {
		add_filter( 'openstation_ai_system_prompt_appendix', static function () {
			return 'APPENDIX';
		} );
		add_filter( 'openstation_ai_system_prompt', static function ( $s ) {
			return $s . "\n---\nDISCLAIMER";
		} );
		$out = openstation_ai_compose_instructions( 'CORE', array( 'user_id' => 1 ) );
		$this->assertSame( "CORE\n\nAPPENDIX\n---\nDISCLAIMER", $out );
	}

	/**
	 * @covers ::openstation_ai_compose_instructions
	 */
	public function test_appendix_filter_receives_context_shape() {
		$captured = null;
		add_filter( 'openstation_ai_system_prompt_appendix', static function ( $a, $ctx ) use ( &$captured ) {
			$captured = $ctx;
			return $a;
		}, 10, 2 );

		openstation_ai_compose_instructions(
			'CORE',
			array(
				'query'      => 'what is the weather?',
				'user_id'    => 42,
				'request_id' => 'abc-123',
				'phase'      => 'follow_up',
			),
			array( 'text' => 'X', 'mode' => 'append' )
		);

		$this->assertIsArray( $captured );
		$this->assertSame( 'what is the weather?', $captured['query'] );
		$this->assertSame( 42, $captured['user_id'] );
		$this->assertSame( 'abc-123', $captured['request_id'] );
		$this->assertSame( 'follow_up', $captured['phase'] );
		$this->assertSame( 'append', $captured['client_override'] );
	}

	/**
	 * @covers ::openstation_ai_compose_instructions
	 */
	public function test_client_override_context_is_null_when_no_client_text() {
		$captured = null;
		add_filter( 'openstation_ai_system_prompt_appendix', static function ( $a, $ctx ) use ( &$captured ) {
			$captured = $ctx;
			return $a;
		}, 10, 2 );

		openstation_ai_compose_instructions( 'CORE', array( 'user_id' => 1 ) );

		$this->assertNull( $captured['client_override'] );
	}
}
