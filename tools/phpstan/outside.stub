<?php
/**
 * Declarations of outside code that the plugin calls and no stubs package has.
 *
 * PHPStan reads this file and never runs it.
 */

namespace {
	// PHP 8 functions. On PHP 7.4 WordPress adds them (`wp-includes/compat.php`).
	function str_contains( string $haystack, string $needle ): bool {}
	function str_ends_with( string $haystack, string $needle ): bool {}
	function str_starts_with( string $haystack, string $needle ): bool {}
}

namespace Automattic\Jetpack\Stats {
	class WPCOM_Stats {
		/**
		 * @param array<string, mixed> $args Query arguments.
		 * @return array<string, mixed>|\WP_Error
		 */
		public function get_visits( $args = array() ) {}
	}
}
