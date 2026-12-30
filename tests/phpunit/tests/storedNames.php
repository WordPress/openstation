<?php

use PhpParser\Node;
use PhpParser\Node\Expr;
use PhpParser\Node\Scalar;

/**
 * Every name the plugin stores something under, compared with
 * docs/data-model.md in both directions.
 *
 * Live sites have data under these names. A renamed one points the code
 * at an empty place, and no other test can tell: they all start with an
 * empty database, where a new name works just as well.
 *
 * The code is parsed, with the parser PHPUnit brings, because a name can
 * be a constant, have an id in it, or come from another function. `*`
 * stands for the part only a request knows. The page writes it as
 * `{user_id}`.
 *
 * What the browser stores is in tests/vitest/web-storage-keys.test.ts.
 *
 * @package WordPress
 * @subpackage UnitTests
 *
 * @group openstation
 */
class Tests_OpenStation_StoredNames extends WP_UnitTestCase {

	/**
	 * What stores or deletes something: the section of the page its name
	 * belongs in, and which argument the name is.
	 */
	const STORES = array(
		'/^(add|update|delete)_(site_)?option$/'           => array( 'Options', 0 ),
		'/^(add|update|delete)_(network|blog)_option$/'    => array( 'Options', 1 ),
		'/^(add|update|delete)_user_(meta|option)$/'       => array( 'User meta', 1 ),
		'/^(add|update|delete)_(post|comment|term)_meta$/' => array( 'Post meta and comment meta', 1 ),
		'/^(set|delete)_(site_)?transient$/'               => array( 'Transients', 0 ),
		'/^register_post_type$/'                           => array( 'Custom post types', 0 ),
		'/^wp_schedule_event$/'                            => array( 'Cron hooks', 2 ),
		'/^wp_schedule_single_event$/'                     => array( 'Cron hooks', 1 ),
		'/^wp_(clear_scheduled|unschedule)_hook$/'         => array( 'Cron hooks', 0 ),
	);

	/** Names of WordPress that the plugin writes too. */
	const WORDPRESS = array(
		'Post meta and comment meta: _wp_attachment_image_alt',
		'Transients: update_plugins',
		'User meta: locale',
	);

	/** The section with ids, which are in registries and not in a call that stores them. */
	const IDS = '/^Ids in saved choices: /';

	/** @var Node\Stmt\Function_[] Every function, by name. */
	private $functions = array();

	/** @var Expr\FuncCall[][] Every call, by the name of the function. */
	private $calls = array();

	public function tear_down() {
		// PHPUnit keeps this object, and the parsed code is large.
		$this->functions = array();
		$this->calls     = array();
		parent::tear_down();
	}

	public function test_the_page_and_the_code_have_the_same_names() {
		$page = preg_grep( self::IDS, self::names_on_the_page(), PREG_GREP_INVERT );
		$code = $this->names_in_the_code();

		$this->assertSame(
			array(
				'only on the page' => array(),
				'only in the code' => array(),
			),
			array(
				'only on the page' => array_values( array_diff( $page, array_keys( $code ) ) ),
				'only in the code' => array_diff_key( $code, array_flip( $page ) ),
			),
			"Live sites have data under the names in docs/data-model.md.\n"
			. "Only on the page: the code has another name for it now, or none. Put the old one back, or move the data in includes/migrations.php before you change the page.\n"
			. "Only in the code: add a new name to the page. A lone `*` is a name this test cannot read: write it out where it is used.\n"
		);
	}

	/**
	 * Other tests leave ids of their own in these registries, so this one
	 * cannot ask for the ids that are not on the page.
	 */
	public function test_what_a_user_picked_is_still_there() {
		$page = preg_replace( self::IDS, '', preg_grep( self::IDS, self::names_on_the_page() ) );
		$code = openstation_desktop_wallpaper_registry() + openstation_desktop_widget_registry() + openstation_file_opener_registry();

		$this->assertNotEmpty( $page );
		$this->assertSame(
			array(),
			array_values( array_diff( $page, array_keys( $code ) ) ),
			'Users have these ids in their saved choices, and nothing has them any more. Put the old id back, or move the choices before you change docs/data-model.md.'
		);
	}

	/**
	 * The first column of each table that starts with a name, under the
	 * heading of its section.
	 *
	 * @return string[] "Section: name".
	 */
	private static function names_on_the_page() {
		$names = array();
		foreach ( preg_split( '/^## /m', file_get_contents( OPENSTATION_DIR . 'docs/data-model.md' ) ) as $section ) {
			$heading = trim( strtok( $section, "(\n" ) );
			if ( 'Browser storage' === $heading ) {
				continue;
			}
			// A row, but not the header, which has a line of dashes below it.
			preg_match_all( '/^\| (`[^|]+)\|.*\n(?!\|-)/m', $section, $cells );
			preg_match_all( '/`([^`]+)`/', implode( $cells[1] ), $found );
			foreach ( $found[1] as $name ) {
				$names[] = "$heading: " . preg_replace( '/\{\w+\}/', '*', $name );
			}
		}
		return $names;
	}

	/**
	 * @return array<string,string> "Section: name" => a place in the code that has it.
	 */
	private function names_in_the_code() {
		$names = array();
		foreach ( openstation_site_table_names() as $table ) {
			$names[ "Plugin-owned tables: $table" ] = 'openstation_site_table_names()';
		}
		foreach ( $this->read_the_code() as list( $section, $name, $place ) ) {
			foreach ( $this->values_of( $name ) as $value ) {
				// A sweep deletes the rows it finds, whatever they are called.
				if ( '*' !== $value || false === strpos( $place, ' delete_' ) ) {
					$names[ "$section: " . trim( $value, '/' ) ] = $place;
				}
			}
		}
		return array_diff_key( $names, array_flip( self::WORDPRESS ) );
	}

	/**
	 * Every place that names something the plugin stores.
	 *
	 * @return array[] Section, the expression for the name, and the place.
	 */
	private function read_the_code() {
		$parser    = ( new PhpParser\ParserFactory() )->createForHostVersion();
		$finder    = new PhpParser\NodeFinder();
		$traverser = new PhpParser\NodeTraverser(
			new PhpParser\NodeVisitor\NameResolver( null, array( 'replaceNodes' => false ) ),
			new PhpParser\NodeVisitor\ParentConnectingVisitor()
		);
		$found     = array();
		foreach ( self::files() as $file ) {
			$tree = $traverser->traverse( $parser->parse( file_get_contents( OPENSTATION_DIR . $file ) ) );
			foreach ( $finder->findInstanceOf( $tree, Node::class ) as $node ) {
				$place = "$file:{$node->getStartLine()}";
				if ( $node instanceof Node\Stmt\Function_ ) {
					$this->functions[ (string) $node->name ] = $node;
				} elseif ( $node instanceof Expr\FuncCall && $node->name instanceof Node\Name ) {
					$function                   = $node->name->getLast();
					$this->calls[ $function ][] = $node;
					foreach ( self::STORES as $pattern => list( $section, $position ) ) {
						if ( preg_match( $pattern, $function ) ) {
							$found[] = array( $section, $node->args[ $position ]->value, "$place $function()" );
						}
					}
				} elseif ( $node instanceof Expr\MethodCall && $node->name instanceof Node\Identifier && 'prepare' === (string) $node->name ) {
					// `INSERT IGNORE` is the one write WordPress has no function for.
					if ( preg_match( '/^INSERT .*\(option_name,/', $this->text_of( $node->args[0]->value ) ) ) {
						$found[] = array( 'Options', $node->args[1]->value, $place );
					}
				} elseif ( $node instanceof Expr\ArrayDimFetch && $node->var instanceof Expr\Variable && in_array( $node->var->name, array( '_GET', '_REQUEST' ), true ) ) {
					if ( preg_match( '/^(desktop_mode|openstation|os)_/', $this->text_of( $node->dim ) ) ) {
						$found[] = array( 'URL parameters', $node->dim, $place );
					}
				} elseif ( $node instanceof Expr\BinaryOp\Concat && ! $node->left instanceof Expr\BinaryOp\Concat ) {
					$is_uploads = static function ( $part ) {
						return $part instanceof Expr\ArrayDimFetch && $part->dim instanceof Scalar\String_ && in_array( $part->dim->value, array( 'basedir', 'baseurl' ), true );
					};
					if ( $finder->findFirst( $node->left, $is_uploads ) ) {
						$found[] = array( 'Upload folders', $node->right, $place );
					}
				}
			}
		}
		return $found;
	}

	/**
	 * @return string[] The plugin's PHP files, from its root.
	 */
	private static function files() {
		$files = array( 'desktop-mode.php' );
		foreach ( array( 'includes', 'apps' ) as $folder ) {
			foreach ( new RecursiveIteratorIterator( new RecursiveDirectoryIterator( OPENSTATION_DIR . $folder ) ) as $file ) {
				$files[] = substr( $file, strlen( OPENSTATION_DIR ) );
			}
		}
		return preg_grep( '/\.php$/', $files );
	}

	/**
	 * Every value an expression can have.
	 *
	 * @param Node   $expr Expression.
	 * @param Node[] $seen The expressions that led here.
	 * @return string[]
	 */
	private function values_of( Node $expr, array $seen = array() ) {
		if ( in_array( $expr, $seen, true ) ) {
			return array();
		}
		$seen[] = $expr;
		$values = array();
		foreach ( $this->sources_of( $expr ) as $source ) {
			$values = array_merge( $values, $this->values_of( $source, $seen ) );
		}
		return $values ? $values : array( $this->text_of( $expr ) );
	}

	/**
	 * Where an expression has its value from: either branch of a
	 * condition, the returns of a function, the callers for a parameter,
	 * the assignments for another variable.
	 *
	 * @param Node $expr Expression.
	 * @return Node[] None when it says so itself.
	 */
	private function sources_of( Node $expr ) {
		$finder = new PhpParser\NodeFinder();
		if ( $expr instanceof Expr\Cast ) {
			return array( $expr->expr );
		}
		if ( $expr instanceof Expr\Ternary ) {
			return array( $expr->if ?? $expr->cond, $expr->else );
		}
		if ( $expr instanceof Expr\FuncCall && $expr->name instanceof Node\Name && isset( $this->functions[ $expr->name->getLast() ] ) ) {
			return array_filter( array_column( $finder->findInstanceOf( $this->functions[ $expr->name->getLast() ]->stmts, Node\Stmt\Return_::class ), 'expr' ) );
		}
		$function = $expr instanceof Expr\Variable ? self::around( $expr, Node\FunctionLike::class ) : null;
		if ( ! $function ) {
			return array();
		}
		foreach ( $function->getParams() as $i => $param ) {
			if ( $param->var->name === $expr->name ) {
				return $function instanceof Node\Stmt\Function_
					? array_column( array_column( array_column( $this->calls[ (string) $function->name ] ?? array(), 'args' ), $i ), 'value' )
					: array();
			}
		}
		$assignments = $finder->find(
			(array) $function->getStmts(),
			static function ( $node ) use ( $expr ) {
				return $node instanceof Expr\Assign && $node->var instanceof Expr\Variable && $node->var->name === $expr->name;
			}
		);
		return array_column( $assignments, 'expr' );
	}

	/**
	 * What an expression says, with `*` for what only a request knows.
	 *
	 * @param Node $expr Expression.
	 * @return string
	 */
	private function text_of( Node $expr ) {
		$text = '*';
		if ( $expr instanceof Scalar\String_ || $expr instanceof Node\InterpolatedStringPart ) {
			$text = $expr->value;
		} elseif ( $expr instanceof Expr\BinaryOp\Concat ) {
			$text = $this->text_of( $expr->left ) . $this->text_of( $expr->right );
		} elseif ( $expr instanceof Scalar\InterpolatedString ) {
			$text = implode( array_map( array( $this, 'text_of' ), $expr->parts ) );
		} elseif ( $expr instanceof Expr\ConstFetch && defined( (string) $expr->name ) ) {
			$text = (string) constant( (string) $expr->name );
		} elseif ( $expr instanceof Expr\ClassConstFetch && 'self' === (string) $expr->class ) {
			$text = constant( self::around( $expr, Node\Stmt\Class_::class )->namespacedName . "::$expr->name" );
		} elseif ( $expr instanceof Expr\FuncCall && 'sprintf' === (string) $expr->name ) {
			$text = preg_replace( '/%\w/', '*', $this->text_of( $expr->args[0]->value ) );
		}
		return preg_replace( '/\*+/', '*', $text );
	}

	/**
	 * @param Node   $node Node.
	 * @param string $type Class or interface of a node.
	 * @return Node|null The nearest one of that type around it.
	 */
	private static function around( Node $node, $type ) {
		while ( $node && ! $node instanceof $type ) {
			$node = $node->getAttribute( 'parent' );
		}
		return $node;
	}
}
