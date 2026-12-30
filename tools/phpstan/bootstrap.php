<?php
/**
 * Constants whose value PHPStan cannot read from the code, because a function
 * call or WordPress sets it.
 *
 * PHPStan runs this file before it analyses anything. The folders are the real
 * ones, so a `require` of a file that does not exist is an error as well.
 */

define( 'WPINC', 'wp-includes' );

$plugins = array(
	'OPENSTATION'          => '',
	'FEED_BUDDY'           => 'extensions/desktop-mode-feed-buddy/',
	'OPENSTATION_BETA'     => 'extensions/openstation-beta/',
	'OPENSTATION_ELECTRON' => 'extensions/openstation-electron-adapter/',
	'POPUP_SIEGE'          => 'extensions/desktop-mode-popup-siege/',
);
foreach ( $plugins as $prefix => $folder ) {
	define( $prefix . '_DIR', dirname( __DIR__, 2 ) . '/' . $folder );
	define( $prefix . '_URL', 'https://example.org/' . $folder );
}
