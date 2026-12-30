<?php
/**
 * Tests for the AI Copilot search loop — network-free via the
 * `openstation_ai_search_generate` pre-filter, which scripts the model's
 * turns. The follow-up on a command has no such filter: it gets a model
 * of its own through `openstation_ai_model_config`.
 *
 * Pins the out-of-rounds behaviour: a run that never answers on its own
 * ends with a toolless wrap-up turn built from everything it found,
 * instead of discarding it for the stock "couldn't find" message. A run
 * that keeps repeating the same call takes the same exit, early.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 * @group os-ai
 */

use WordPress\AiClient\AiClient;
use WordPress\AiClient\Messages\DTO\MessagePart;
use WordPress\AiClient\Messages\DTO\ModelMessage;
use WordPress\AiClient\Providers\DTO\ProviderMetadata;
use WordPress\AiClient\Providers\Models\Contracts\ModelInterface;
use WordPress\AiClient\Providers\Models\DTO\ModelConfig;
use WordPress\AiClient\Providers\Models\DTO\ModelMetadata;
use WordPress\AiClient\Providers\Models\TextGeneration\Contracts\TextGenerationModelInterface;
use WordPress\AiClient\Results\DTO\Candidate;
use WordPress\AiClient\Results\DTO\GenerativeAiResult;
use WordPress\AiClient\Results\DTO\TokenUsage;
use WordPress\AiClient\Results\Enums\FinishReasonEnum;

class Tests_OpenStation_AiSearchLoop extends WP_UnitTestCase {

	protected static $admin_id;

	/**
	 * Every turn the scripted model was asked for, in order.
	 *
	 * @var array[]
	 */
	private $turns = array();

	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ) {
		self::$admin_id = $factory->user->create( array( 'role' => 'administrator' ) );
		$factory->post->create(
			array(
				'post_title'   => 'PlayStation 5 Pro',
				'post_content' => 'A subtle performance boost, but a big jump in image quality.',
				'post_status'  => 'publish',
			)
		);
	}

	public function set_up() {
		parent::set_up();
		if ( ! function_exists( 'wp_get_ability' ) || ! function_exists( 'openstation_ai_user_text_message' ) ) {
			$this->markTestSkipped( 'Abilities API and AI Client required (WordPress 7.0+).' );
		}
		wp_set_current_user( self::$admin_id );
		$this->turns = array();
	}

	/**
	 * Script the model: `$script( $turn_number, $tools )` returns a turn.
	 *
	 * @param callable $script Turn factory.
	 */
	private function script_model( callable $script ) {
		add_filter(
			'openstation_ai_search_generate',
			function ( $generated, $messages, $tools, $context ) use ( $script ) {
				$this->turns[] = array(
					'messages' => $messages,
					'tools'    => $tools,
					'source'   => $context['source'] ?? '',
				);
				return $script( count( $this->turns ), $tools );
			},
			10,
			4
		);
	}

	/**
	 * A turn that calls tools.
	 *
	 * @param array[] $calls Tool name => arguments.
	 * @param int     $n     Number of the turn.
	 * @return array
	 */
	private static function tool_calls( array $calls, $n = 1 ) {
		$turn = array(
			'text'           => null,
			'function_calls' => array(),
			'message'        => openstation_ai_user_text_message( 'tool call ' . $n ),
			'usage'          => null,
			'model'          => null,
		);
		foreach ( $calls as $name => $args ) {
			$turn['function_calls'][] = array(
				'name'      => $name,
				'call_id'   => 'call_' . $n . '_' . $name,
				'arguments' => wp_json_encode( $args ),
			);
		}
		return $turn;
	}

	private static function search_call( $n, $query ) {
		return self::tool_calls(
			array(
				'search_posts' => array(
					'query'  => $query,
					'offset' => 0,
				),
			),
			$n
		);
	}

	private static function answer( $message, array $fields = array() ) {
		return array(
			'text'           => wp_json_encode(
				$fields + array(
					'answer_type' => 'chat',
					'message'     => $message,
					'entity_id'   => null,
					'entity_type' => null,
					'admin_links' => null,
				)
			),
			'function_calls' => array(),
			'message'        => null,
			'usage'          => null,
			'model'          => null,
		);
	}

	/**
	 * What the tools of one turn told the model.
	 *
	 * @param int $n Number of the turn that reads it.
	 * @return array[] Tool name => response.
	 */
	private function told( $n ) {
		$responses = array();
		foreach ( end( $this->turns[ $n - 1 ]['messages'] )->getParts() as $part ) {
			$response                          = $part->getFunctionResponse();
			$responses[ $response->getName() ] = $response->getResponse();
		}
		return $responses;
	}

	/**
	 * A model that says one thing, and keeps what it was asked.
	 *
	 * @param string|Throwable $says Its answer, or how it fails.
	 * @return object With `asked` and `instructions`.
	 */
	private static function model_that_says( $says ) {
		// The client asks for a provider that it knows. This one is
		// WordPress's own, and has no models for any other test to find.
		require_once dirname( DIR_TESTDATA ) . '/includes/wp-ai-client-mock-provider-trait.php';
		AiClient::defaultRegistry()->registerProvider( Mock_Connectors_Test_Provider::class );

		$model = new class() implements ModelInterface, TextGenerationModelInterface {
			public $says;
			public $asked;
			public $instructions;

			public function metadata(): ModelMetadata {
				return new ModelMetadata( 'parrot', 'Parrot', array(), array() );
			}

			public function providerMetadata(): ProviderMetadata {
				return Mock_Connectors_Test_Provider::metadata();
			}

			public function setConfig( ModelConfig $config ): void {
				$this->instructions = $config->getSystemInstruction();
			}

			public function getConfig(): ModelConfig {
				return new ModelConfig();
			}

			public function generateTextResult( array $prompt ): GenerativeAiResult {
				$this->asked = $prompt[0]->getParts()[0]->getText();
				if ( $this->says instanceof Throwable ) {
					throw $this->says;
				}
				return new GenerativeAiResult(
					'1',
					array( new Candidate( new ModelMessage( array( new MessagePart( $this->says ) ) ), FinishReasonEnum::stop() ) ),
					new TokenUsage( 1, 1, 2 ),
					$this->providerMetadata(),
					$this->metadata()
				);
			}
		};
		$model->says = $says;
		add_filter(
			'openstation_ai_model_config',
			static function () use ( $model ) {
				return array( 'model' => $model );
			}
		);
		return $model;
	}

	/**
	 * Ask through the route, as a user who has the assistant on.
	 *
	 * @param array $params Parameters.
	 * @return WP_REST_Response
	 */
	private static function ask( array $params ) {
		openstation_save_os_settings( get_current_user_id(), array( 'ai' => array( 'enabled' => true ) ) );
		$request = new WP_REST_Request( 'POST', '/desktop-mode/v1/ai/search' );
		$request->set_header( 'content-type', 'application/json' );
		$request->set_body( wp_json_encode( $params ) );
		return rest_do_request( $request );
	}

	/**
	 * The production failure: the first search hits, then the model keeps
	 * refining with other words until the rounds run out. The run must end
	 * with a toolless wrap-up turn that sees the first search's hit.
	 *
	 * @covers ::openstation_ai_run_search
	 * @covers ::openstation_ai_search_wrap_up_prompt
	 */
	public function test_out_of_rounds_answers_from_gathered_results() {
		$this->script_model(
			static function ( $n, $tools ) {
				if ( empty( $tools ) ) {
					return self::answer( 'Here is the PlayStation 5 Pro post.' );
				}
				return self::search_call( $n, 1 === $n ? 'performance' : 'direct ' . $n );
			}
		);

		$result = openstation_ai_run_search( 'find the post about performance please' );

		$this->assertIsArray( $result );
		$this->assertSame( 'Here is the PlayStation 5 Pro post.', $result['message'] );

		$wrap_up = end( $this->turns );
		$this->assertSame( 'ai-copilot/search-wrap-up', $wrap_up['source'] );
		$this->assertSame( array(), $wrap_up['tools'], 'The wrap-up turn offers no tools.' );
		$this->assertStringContainsString(
			'PlayStation 5 Pro',
			$wrap_up['messages'][0]->getParts()[0]->getText(),
			'The wrap-up prompt carries the first search hit.'
		);
	}

	/**
	 * An answer on the turn generated after the last round is returned,
	 * not discarded.
	 *
	 * @covers ::openstation_ai_run_search
	 */
	public function test_answer_on_final_turn_is_returned() {
		$this->script_model(
			static function ( $n ) {
				return $n <= OPENSTATION_AI_SEARCH_MAX_ITERATIONS
					? self::search_call( $n, 'performance ' . $n )
					: self::answer( 'Answered on the last turn.' );
			}
		);

		$result = openstation_ai_run_search( 'find the post about performance please' );

		$this->assertSame( 'Answered on the last turn.', $result['message'] );
		$this->assertCount( OPENSTATION_AI_SEARCH_MAX_ITERATIONS + 1, $this->turns, 'No wrap-up turn was needed.' );
	}

	/**
	 * A call repeated with the same arguments is not run again. The first
	 * repeat gets a note, the next one ends the loop, and the wrap-up turn
	 * answers from the one result the run gathered.
	 *
	 * @covers ::openstation_ai_run_search
	 */
	public function test_repeated_call_runs_once_and_ends_the_loop() {
		$runs = 0;
		add_action(
			'openstation_ai_tool_called',
			static function () use ( &$runs ) {
				++$runs;
			}
		);
		$this->script_model(
			static function ( $n, $tools ) {
				return empty( $tools )
					? self::answer( 'Here is the PlayStation 5 Pro post.' )
					: self::search_call( $n, 'performance' );
			}
		);

		$result = openstation_ai_run_search( 'find the post about performance please' );

		$this->assertSame( 1, $runs, 'The repeated search ran once.' );
		$this->assertCount( 4, $this->turns, 'Three search turns, then the wrap-up.' );
		$this->assertSame( 'ai-copilot/search-wrap-up', end( $this->turns )['source'] );
		$this->assertSame( 'Here is the PlayStation 5 Pro post.', $result['message'] );
	}

	/**
	 * A failed wrap-up falls back to the "couldn't find" message rather
	 * than an error.
	 *
	 * @covers ::openstation_ai_run_search
	 */
	public function test_failed_wrap_up_falls_back_to_no_match_message() {
		$this->script_model(
			static function ( $n, $tools ) {
				if ( empty( $tools ) ) {
					return new WP_Error( 'provider_down', 'Provider unavailable.' );
				}
				return self::search_call( $n, 'performance' );
			}
		);

		$result = openstation_ai_run_search( 'find the post about performance please' );

		$this->assertIsArray( $result );
		$this->assertSame( 'chat', $result['answer_type'] );
		$this->assertStringStartsWith( 'I couldn', $result['message'] );
	}

	/**
	 * An answer on the first turn is unchanged: one turn, no wrap-up.
	 *
	 * @covers ::openstation_ai_run_search
	 */
	public function test_immediate_answer_skips_the_loop() {
		$this->script_model(
			static function () {
				return self::answer( 'Hello!' );
			}
		);

		$result = openstation_ai_run_search( 'hi' );

		$this->assertSame( 'Hello!', $result['message'] );
		$this->assertCount( 1, $this->turns );
	}

	/**
	 * The function behind a command is in the page. The run hands its name
	 * back with what to give it, and asks the model nothing more.
	 *
	 * @covers ::openstation_ai_run_search
	 */
	public function test_a_command_goes_back_to_the_page_that_has_it() {
		$this->script_model(
			static function () {
				return self::tool_calls( array( 'command_lights' => array( 'args' => 'off' ) ) );
			}
		);

		$result = self::ask(
			array(
				'query'         => 'It is too bright in here',
				'command_tools' => array(
					array(
						'slug'        => 'lights',
						'label'       => 'Office lights',
						'description' => 'Turns them on or off.',
						'hint'        => 'on | off',
					),
				),
			)
		)->get_data();

		$this->assertSame( 'tool_call', $result['answer_type'] );
		$this->assertSame( array( 'slug' => 'lights', 'args' => 'off' ), $result['tool'] );
		$this->assertCount( 1, $this->turns );
		$offered = array_column( $this->turns[0]['tools'], null, 'name' )['command_lights'];
		$this->assertMatchesRegularExpression( '/^Office lights .+ Turns them on or off\.$/', $offered['description'] );
		$this->assertStringContainsString( 'on | off', $offered['parameters']['properties']['args']['description'] );
	}

	/**
	 * What a model names is an id from the internet: a command that the
	 * site takes away is gone even when the model asks for it.
	 *
	 * @covers ::openstation_ai_run_search
	 */
	public function test_a_site_can_take_a_command_away() {
		add_filter(
			'openstation_ai_command_allowed',
			static function ( $command, $slug, $context ) {
				return 'wipe' === $slug && self::$admin_id === $context['user_id'] ? false : $command;
			},
			10,
			3
		);
		$this->script_model(
			static function ( $n ) {
				return 1 === $n ? self::tool_calls( array( 'command_wipe' => array( 'args' => '' ) ) ) : self::answer( 'I cannot do that.' );
			}
		);

		$result = openstation_ai_run_search(
			'wipe it all',
			null,
			0,
			array( 'command_tools' => array( array( 'slug' => 'lights' ), array( 'slug' => 'wipe' ), array( 'slug' => 'not a slug' ) ) )
		);

		$commands = preg_grep( '/^command_/', array_column( $this->turns[0]['tools'], 'name' ) );
		$this->assertSame( array( 'command_lights' ), array_values( $commands ) );
		$this->assertSame( array( 'error' => "Unknown tool 'command_wipe'." ), $this->told( 2 )['command_wipe'] );
		$this->assertSame( 'I cannot do that.', $result['message'] );
	}

	/**
	 * A provider refuses the whole request when two tools share a name, so
	 * a plugin that adds one a second time would end the assistant.
	 *
	 * @covers ::openstation_ai_run_search
	 */
	public function test_a_plugin_cannot_offer_a_tool_twice() {
		add_filter(
			'openstation_ai_tools',
			static function ( $tools ) {
				return array_merge( $tools, array( array( 'name' => 'search_posts' ), array( 'name' => 'acme_stock' ) ) );
			}
		);
		$this->script_model(
			static function () {
				return self::answer( 'Hello!' );
			}
		);

		openstation_ai_run_search( 'hi' );

		$names = array_column( $this->turns[0]['tools'], 'name' );
		$this->assertSame( array_unique( $names ), $names );
		$this->assertContains( 'acme_stock', $names );
		$this->assertNotEmpty( array_column( $this->turns[0]['tools'], 'description', 'name' )['search_posts'], 'The first one stays.' );
	}

	/**
	 * A tool that refuses is news for the model, not the end of the run.
	 *
	 * @covers ::openstation_ai_run_search
	 */
	public function test_a_tool_that_refuses_does_not_end_the_run() {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );
		$this->script_model(
			static function ( $n ) {
				return 1 === $n
					? self::tool_calls( array( 'get_php_error_log' => array( 'lines' => 20 ) ) )
					: self::answer( 'Only an administrator can read the log.' );
			}
		);
		$errors = new MockAction();
		add_action( 'openstation_ai_search_error', array( $errors, 'action' ) );

		$result = openstation_ai_run_search( 'any errors?' );

		$this->assertSame( 'ability_invalid_permissions', $this->told( 2 )['get_php_error_log']['error_code'] );
		$this->assertSame( 'Only an administrator can read the log.', $result['message'] );
		$this->assertSame( 'get_php_error_log', $errors->get_args()[0][0]['tool_name'], 'A site can log it.' );
	}

	/**
	 * An answer can name a post, and gets its card. The id is the model's,
	 * so the run asks whether this user may read it.
	 *
	 * @covers ::openstation_ai_run_search
	 */
	public function test_an_answer_shows_a_post_to_who_can_read_it() {
		$plan = self::factory()->post->create(
			array(
				'post_title'  => 'Plan for the summer',
				'post_status' => 'private',
			)
		);
		$this->script_model(
			static function () use ( $plan ) {
				return self::answer(
					'This one.',
					array(
						'answer_type' => 'entity',
						'entity_id'   => $plan,
						'entity_type' => 'post',
					)
				);
			}
		);

		$this->assertSame( 'Plan for the summer', openstation_ai_run_search( 'the plan' )['entity']['title'] );

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );
		$this->assertNull( openstation_ai_run_search( 'the plan' )['entity'] );
	}

	/**
	 * @covers ::openstation_rest_ai_search
	 */
	public function test_an_answer_that_is_not_json_is_an_error() {
		$this->script_model(
			static function () {
				return array( 'text' => 'Here is your post' ) + self::answer( '' );
			}
		);
		$errors = new MockAction();
		add_action( 'openstation_ai_search_error', array( $errors, 'action' ) );

		$this->assertSame( 'openstation_ai_result_parse', self::ask( array( 'query' => 'my post' ) )->get_data()['code'] );
		$this->assertSame( 'openstation_ai_result_parse', $errors->get_args()[0][0]['code'], 'A site can log it.' );
	}

	/**
	 * "Keep looking" sends back what the last answer said. A search in the
	 * comments of one post goes on in all of them: the button has no room
	 * for the post.
	 *
	 * @covers ::openstation_ai_run_search
	 * @covers ::openstation_rest_ai_search
	 */
	public function test_keep_looking_goes_on_where_the_search_stopped() {
		$post_id = self::factory()->post->create();
		self::factory()->comment->create_many( OPENSTATION_AI_SEARCH_BATCH_SIZE + 1, array( 'comment_post_ID' => $post_id ) );
		$this->script_model(
			static function ( $n, $tools ) use ( $post_id ) {
				$search = array(
					'post_id' => $post_id,
					'query'   => '',
					'offset'  => 0,
				);
				return $tools ? self::tool_calls( array( 'search_comments_by_post' => $search ), $n ) : self::answer( 'Not yet.' );
			}
		);
		$instructions = '';
		add_filter(
			'openstation_ai_system_prompt',
			static function ( $prompt ) use ( &$instructions ) {
				$instructions = $prompt;
				return $prompt;
			}
		);

		$continue = self::ask( array( 'query' => 'who said hello?' ) )->get_data()['continue'];
		$this->assertStringNotContainsString( 'continuation', $instructions );
		$this->assertSame(
			array(
				'tool'        => 'search_comments',
				'entity_type' => 'comment',
				'offset'      => 10,
				'label'       => 'Continue searching in comments (from item 11)',
			),
			$continue
		);

		self::ask(
			array(
				'query'        => 'who said hello?',
				'resume_tool'  => $continue['tool'],
				'start_offset' => $continue['offset'],
			)
		);
		$this->assertStringContainsString( 'Begin with search_comments using the same search keywords at offset=10', $instructions );

		self::ask(
			array(
				'query'       => 'who said hello?',
				'resume_tool' => 'get_php_error_log',
			)
		);
		$this->assertStringNotContainsString( 'continuation', $instructions, 'Only a search can go on.' );
	}

	/**
	 * A site pays for every turn, the wrap-up too.
	 *
	 * @covers ::openstation_ai_run_search
	 */
	public function test_the_usage_is_that_of_all_the_turns() {
		$this->script_model(
			static function ( $n, $tools ) {
				$spent = array(
					'usage' => array(
						'prompt'     => 100 * $n,
						'completion' => 10,
						'total'      => 100 * $n + 10,
					),
					'model' => array(
						'id'   => 'parrot-' . $n,
						'name' => 'Parrot',
					),
				);
				return $spent + ( $tools ? self::search_call( $n, 'performance' ) : self::answer( 'Done.' ) );
			}
		);
		$completed = new MockAction();
		add_action( 'openstation_ai_search_completed', array( $completed, 'action' ) );

		openstation_ai_run_search( 'find the post about performance please' );

		$this->assertCount( 4, $this->turns );
		$this->assertSame(
			array(
				'prompt'     => 1000,
				'completion' => 40,
				'total'      => 1040,
			),
			$completed->get_args()[0][0]['usage']
		);
		$this->assertSame( 'parrot-4', $completed->get_args()[0][0]['model']['id'] );
	}

	/**
	 * A model takes so much and no more. The last results are the ones the
	 * search was getting closer with, so the first ones go.
	 *
	 * @covers ::openstation_ai_search_wrap_up_prompt
	 */
	public function test_a_long_run_is_answered_from_its_last_results() {
		$found = static function ( $title, $length ) {
			return array(
				'tool'   => 'search_posts',
				'args'   => array(),
				'result' => array( $title => str_repeat( 'x', $length ) ),
			);
		};

		$prompt = openstation_ai_search_wrap_up_prompt( 'the plan', array( $found( 'first', 25000 ), $found( 'second', 25000 ), $found( 'third', 25000 ) ) );
		$this->assertStringContainsString( 'the plan', $prompt );
		$this->assertStringNotContainsString( '"first"', $prompt );
		$this->assertMatchesRegularExpression( '/"second".*"third"/s', $prompt );

		$prompt = openstation_ai_search_wrap_up_prompt( 'the plan', array( $found( 'first', 25000 ), $found( 'huge', 70000 ) ) );
		$this->assertStringContainsString( '"huge"', $prompt, 'One result too many is better than none.' );
	}

	/**
	 * Once the page has run the command, the assistant says how it went,
	 * in the voice the site gave it.
	 *
	 * @covers ::openstation_ai_run_followup
	 * @covers ::openstation_rest_ai_search
	 */
	public function test_the_assistant_says_how_a_command_went() {
		$model = self::model_that_says( ' The lights are off. ' );
		add_filter(
			'openstation_ai_system_prompt_appendix',
			static function () {
				return 'Speak like a captain.';
			}
		);
		$ran = array(
			'slug' => 'lights',
			'args' => 'off',
		);

		$result = self::ask(
			array(
				'query'     => 'It is too bright in here',
				'follow_up' => array(
					'tool'   => $ran,
					'result' => array( 'state' => 'off' ),
				),
			)
		)->get_data();

		$this->assertSame( 'The lights are off.', $result['message'] );
		$this->assertSame( $ran, $result['tool'] );
		$this->assertFalse( $result['fallback'] );
		$this->assertStringContainsString( 'It is too bright in here', $model->asked );
		$this->assertStringContainsString( '{"state":"off"}', $model->asked );
		$this->assertStringContainsString( 'Speak like a captain.', $model->instructions );
	}

	/**
	 * A command may return anything, and the site pays for what the model
	 * reads.
	 *
	 * @covers ::openstation_ai_run_followup
	 */
	public function test_a_long_result_of_a_command_is_cut() {
		$model = self::model_that_says( 'Done.' );

		self::ask(
			array(
				'query'     => 'list them all',
				'follow_up' => array(
					'tool'   => array( 'slug' => 'list' ),
					'result' => str_repeat( 'x', 5000 ),
				),
			)
		);

		preg_match( '/```json\n(.*)…\[truncated\]\n```/s', $model->asked, $sent );
		$this->assertSame( 4000, strlen( $sent[1] ) );
		$this->assertStringStartsWith( '{"value":"xxx', $sent[1] );
	}

	/**
	 * The command did run. A model with nothing to say about it must not
	 * make it look like a failure, and a provider that is down must.
	 *
	 * @covers ::openstation_ai_run_followup
	 */
	public function test_a_command_that_ran_gets_a_reply() {
		$follow_up = static function () {
			return self::ask(
				array(
					'query'     => 'lights off',
					'follow_up' => array( 'tool' => array( 'slug' => 'lights' ) ),
				)
			);
		};

		$model = self::model_that_says( ' ' );
		$this->assertSame( 'Done.', $follow_up()->get_data()['message'] );
		$this->assertTrue( $follow_up()->get_data()['fallback'] );

		$model->says = new RuntimeException( 'No service today.' );
		$this->assertTrue( $follow_up()->is_error() );
		$this->assertStringContainsString( 'No service today.', $follow_up()->get_data()['message'] );
	}
}
