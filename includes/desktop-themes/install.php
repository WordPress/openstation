<?php
/**
 * OpenStation — Desktop-theme ZIP installer.
 *
 * The pipeline, in order, with the staging directory cleaned up on
 * every exit path:
 *
 *   1. Walk the archive with `ZipArchive::statIndex()` and reject it
 *      wholesale on traversal, absolute paths, NUL bytes, forbidden
 *      extensions, or any cap breach. Nothing is written to disk
 *      until the whole archive has passed.
 *   2. Extract into `.staging-<uuid>/` inside the themes base dir.
 *   3. Sanitize the manifest (which resolves every asset reference
 *      against the staging dir — an entry pointing outside it, or at
 *      a file that isn't there, is dropped).
 *   4. Sanitize every referenced SVG in place.
 *   5. Build the replacement in its own directory: move ONLY the
 *      manifest-referenced assets across, then compile and write
 *      `theme.css`. Anything the manifest never mentions never reaches
 *      the live directory.
 *   6. Replace the installed theme dir with the finished one.
 *      **Re-uploading a theme with the same id is an update**, not an
 *      error; a failure before the swap leaves the installed theme and
 *      its index entry intact.
 *   7. Update the option index.
 *
 * @package OpenStation
 */

defined( 'ABSPATH' ) || exit;

/**
 * Recursively delete a directory tree.
 *
 * Guarded: refuses to act on anything that isn't inside the
 * desktop-themes base dir, so a bad caller can't turn this into an
 * arbitrary-delete primitive.
 *
 * @internal
 *
 * @param string $dir Absolute path.
 * @return bool
 */
function openstation_desktop_theme_rmdir( $dir ) {
	$dir  = (string) $dir;
	$base = realpath( openstation_desktop_themes_dir() );
	$real = realpath( $dir );
	if ( false === $base || false === $real ) {
		return false;
	}
	if ( $real !== $base && 0 !== strpos( $real, $base . DIRECTORY_SEPARATOR ) ) {
		return false;
	}
	if ( $real === $base ) {
		// Never wipe the base itself.
		return false;
	}
	if ( ! is_dir( $real ) ) {
		return false;
	}

	$items = scandir( $real );
	if ( false === $items ) {
		return false;
	}
	foreach ( $items as $item ) {
		if ( '.' === $item || '..' === $item ) {
			continue;
		}
		$path = $real . '/' . $item;
		if ( is_dir( $path ) && ! is_link( $path ) ) {
			openstation_desktop_theme_rmdir( $path );
		} else {
			wp_delete_file( $path );
		}
	}
	// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir -- A folder of ours in uploads, emptied above.
	return @rmdir( $real );
}

/**
 * Whether a ZIP entry name should be ignored rather than rejected.
 *
 * `__MACOSX/` resource forks and dotfiles ride along in almost every
 * archive a designer produces on a Mac. Failing the upload over them
 * would be hostile; we simply never extract them.
 *
 * @internal
 *
 * @param string $name Entry name.
 * @return bool
 */
function openstation_desktop_theme_zip_entry_ignored( $name ) {
	if ( 0 === strpos( $name, '__MACOSX/' ) ) {
		return true;
	}
	foreach ( explode( '/', $name ) as $segment ) {
		if ( '' === $segment ) {
			continue;
		}
		if ( '.' === $segment[0] ) {
			return true;
		}
	}
	return false;
}

/**
 * Whether a ZIP entry is something a web server would run or obey.
 *
 * Asks every dot-segment of the name, not only the last: Apache's
 * `AddHandler` runs `icons/x.php.png` as PHP, and the extension
 * allowlist only ever sees the `png`. Applied to every entry, and to
 * every asset path a manifest names
 * ({@see openstation_desktop_theme_staging_asset_resolver()}).
 *
 * @internal
 *
 * @param string $name Entry name.
 * @return bool
 */
function openstation_desktop_theme_zip_entry_executable( $name ) {
	$base = strtolower( wp_basename( $name ) );
	// `.htaccess` and friends, then every dot-segment against the
	// stored-files denylist.
	if ( openstation_stored_files_is_denied_filename( $base ) ) {
		return true;
	}
	return (bool) preg_match( '/\.(php\d*|phtml|phar|pht|phps|cgi|pl|py|sh|shtml|asp|aspx|jsp)$/', $base );
}

/**
 * Validate an uploaded theme ZIP without writing anything.
 *
 * @param string $zip_path Absolute path of the uploaded archive.
 * @return string|WP_Error The manifest's entry name on success
 *                         (root-level or one directory deep),
 *                         `WP_Error` otherwise.
 */
function openstation_desktop_theme_validate_zip( $zip_path ) {
	if ( ! class_exists( 'ZipArchive' ) ) {
		return new WP_Error(
			'openstation_desktop_theme_no_zip_support',
			__( 'This server has no ZipArchive support, so theme uploads are unavailable.', 'desktop-mode' ),
			array( 'status' => 501 )
		);
	}

	$zip = new ZipArchive();
	if ( true !== $zip->open( (string) $zip_path ) ) {
		return new WP_Error(
			'openstation_desktop_theme_bad_zip',
			__( 'That file could not be read as a ZIP archive.', 'desktop-mode' ),
			array( 'status' => 400 )
		);
	}

	$caps       = openstation_desktop_theme_zip_caps();
	$extensions = array_flip( $caps['extensions'] );
	$total      = 0;
	$counted    = 0;
	$manifests  = array();

	for ( $i = 0; $i < $zip->numFiles; $i++ ) {
		$stat = $zip->statIndex( $i );
		if ( ! is_array( $stat ) || ! isset( $stat['name'] ) ) {
			$zip->close();
			return new WP_Error(
				'openstation_desktop_theme_bad_zip',
				__( 'That archive contains an unreadable entry.', 'desktop-mode' ),
				array( 'status' => 400 )
			);
		}
		$name = (string) $stat['name'];

		// Hard rejects — these are attacks, not accidents.
		if ( false !== strpos( $name, "\0" ) || false !== strpos( $name, '\\' ) ) {
			$zip->close();
			return new WP_Error(
				'openstation_desktop_theme_unsafe_entry',
				__( 'That archive contains an unsafe file path.', 'desktop-mode' ),
				array( 'status' => 400 )
			);
		}
		if ( '' !== $name && ( '/' === $name[0] || preg_match( '~^[a-zA-Z]:~', $name ) ) ) {
			$zip->close();
			return new WP_Error(
				'openstation_desktop_theme_unsafe_entry',
				__( 'That archive contains an absolute file path.', 'desktop-mode' ),
				array( 'status' => 400 )
			);
		}
		foreach ( explode( '/', $name ) as $segment ) {
			if ( '..' === $segment ) {
				$zip->close();
				return new WP_Error(
					'openstation_desktop_theme_unsafe_entry',
					__( 'That archive tries to write outside its own folder.', 'desktop-mode' ),
					array( 'status' => 400 )
				);
			}
		}

		if ( openstation_desktop_theme_zip_entry_ignored( $name ) ) {
			// Ignored entries are still unpacked into the staging dir,
			// which sits under uploads, so they skip the extension
			// allowlist but not these checks: nothing a web server would
			// execute or obey, and nothing that dodges the size caps.
			if ( openstation_desktop_theme_zip_entry_executable( $name ) ) {
				$zip->close();
				return new WP_Error(
					'openstation_desktop_theme_bad_extension',
					sprintf(
						/* translators: %s: file name inside the archive. */
						__( '"%s" is not a file type a desktop theme may contain.', 'desktop-mode' ),
						$name
					),
					array( 'status' => 400 )
				);
			}
			$size   = isset( $stat['size'] ) ? (int) $stat['size'] : 0;
			$total += $size;
			if ( $size > $caps['max_file'] || $total > $caps['max_uncompressed'] ) {
				$zip->close();
				return new WP_Error(
					'openstation_desktop_theme_archive_too_large',
					__( 'That theme archive unpacks to more data than is allowed.', 'desktop-mode' ),
					array( 'status' => 400 )
				);
			}
			continue;
		}
		// Directory entry.
		if ( '' === $name || '/' === substr( $name, -1 ) ) {
			continue;
		}

		++$counted;
		if ( $counted > $caps['max_entries'] ) {
			$zip->close();
			return new WP_Error(
				'openstation_desktop_theme_too_many_entries',
				__( 'That theme archive contains too many files.', 'desktop-mode' ),
				array( 'status' => 400 )
			);
		}

		$size = isset( $stat['size'] ) ? (int) $stat['size'] : 0;
		if ( $size > $caps['max_file'] ) {
			$zip->close();
			return new WP_Error(
				'openstation_desktop_theme_entry_too_large',
				sprintf(
					/* translators: %s: file name inside the archive. */
					__( '"%s" is larger than a theme asset is allowed to be.', 'desktop-mode' ),
					$name
				),
				array( 'status' => 400 )
			);
		}
		$total += $size;
		if ( $total > $caps['max_uncompressed'] ) {
			$zip->close();
			return new WP_Error(
				'openstation_desktop_theme_archive_too_large',
				__( 'That theme archive unpacks to more data than is allowed.', 'desktop-mode' ),
				array( 'status' => 400 )
			);
		}

		$ext = strtolower( (string) pathinfo( $name, PATHINFO_EXTENSION ) );
		if ( ! isset( $extensions[ $ext ] ) || openstation_desktop_theme_zip_entry_executable( $name ) ) {
			$zip->close();
			return new WP_Error(
				'openstation_desktop_theme_bad_extension',
				sprintf(
					/* translators: %s: file name inside the archive. */
					__( '"%s" is not a file type a desktop theme may contain.', 'desktop-mode' ),
					$name
				),
				array( 'status' => 400 )
			);
		}

		// Manifest candidates: `theme.json` at the archive root, or
		// one directory deep (what "Compress this folder" produces).
		if ( 'theme.json' === basename( $name ) ) {
			$depth = substr_count( $name, '/' );
			if ( $depth <= 1 ) {
				$manifests[] = $name;
			}
		}
	}

	$zip->close();

	if ( 1 !== count( $manifests ) ) {
		return new WP_Error(
			'openstation_desktop_theme_missing_manifest',
			__( 'A theme archive must contain exactly one theme.json, at its root or in a single top-level folder.', 'desktop-mode' ),
			array( 'status' => 400 )
		);
	}

	return $manifests[0];
}

/**
 * Strip everything scriptable out of an SVG file, in place.
 *
 * Uses DOMDocument with the network disabled and DTD/entity
 * declarations rejected outright (billion-laughs / XXE). Removes
 * script-bearing and embedding elements, every `on*` handler, any
 * `href`/`xlink:href` that isn't a same-document fragment, and any
 * `style` attribute containing `url(` or `javascript:`.
 *
 * When DOMDocument isn't available we **reject** the file rather
 * than shipping unexamined SVG — the browser would happily run it.
 *
 * @param string $file Absolute path of the SVG.
 * @return true|WP_Error
 */
function openstation_desktop_theme_sanitize_svg( $file ) {
	if ( ! class_exists( 'DOMDocument' ) ) {
		return new WP_Error(
			'openstation_desktop_theme_no_dom',
			__( 'This server cannot sanitize SVG files, so SVG icons are not accepted here.', 'desktop-mode' ),
			array( 'status' => 501 )
		);
	}

	// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- A local file from the uploaded theme, not a URL.
	$markup = (string) file_get_contents( $file );
	if ( '' === trim( $markup ) ) {
		return new WP_Error(
			'openstation_desktop_theme_bad_svg',
			__( 'An SVG in that theme is empty.', 'desktop-mode' ),
			array( 'status' => 400 )
		);
	}
	// Refuse doctype / entity declarations before the parser ever
	// sees them — cheapest possible XXE and billion-laughs defence.
	// A byte match only sees UTF-8 (and ASCII) input, so the parsed
	// document is asked again below, whatever its encoding.
	if ( preg_match( '/<!DOCTYPE|<!ENTITY/i', $markup ) ) {
		return new WP_Error(
			'openstation_desktop_theme_bad_svg',
			__( 'An SVG in that theme declares a DOCTYPE or entities, which is not allowed.', 'desktop-mode' ),
			array( 'status' => 400 )
		);
	}

	$previous = libxml_use_internal_errors( true );
	$doc      = new DOMDocument();
	// Never LIBXML_NOENT: it substitutes entities, external ones
	// included, and a UTF-16 document slips past the byte match above
	// with `<!ENTITY xxe SYSTEM "file:///…">` intact. LIBXML_NONET stops
	// http, not `file://` or `php://`.
	$loaded = $doc->loadXML( $markup, LIBXML_NONET );
	libxml_clear_errors();
	libxml_use_internal_errors( $previous );

	if ( $loaded && null !== $doc->doctype ) {
		return new WP_Error(
			'openstation_desktop_theme_bad_svg',
			__( 'An SVG in that theme declares a DOCTYPE or entities, which is not allowed.', 'desktop-mode' ),
			array( 'status' => 400 )
		);
	}

	if ( ! $loaded || ! $doc->documentElement || 'svg' !== strtolower( $doc->documentElement->localName ) ) {
		return new WP_Error(
			'openstation_desktop_theme_bad_svg',
			__( 'An SVG in that theme could not be parsed.', 'desktop-mode' ),
			array( 'status' => 400 )
		);
	}

	$forbidden = array( 'script', 'foreignobject', 'iframe', 'object', 'embed', 'audio', 'video', 'handler', 'set', 'animate' );

	$walk = static function ( DOMNode $node ) use ( &$walk, $forbidden ) {
		// Snapshot children first — we mutate while iterating.
		$children = array();
		foreach ( $node->childNodes as $child ) {
			$children[] = $child;
		}
		foreach ( $children as $child ) {
			if ( XML_PI_NODE === $child->nodeType ) {
				$node->removeChild( $child );
				continue;
			}
			if ( XML_ELEMENT_NODE !== $child->nodeType ) {
				continue;
			}
			/** @var DOMElement $child */
			$tag = strtolower( $child->localName );
			if ( in_array( $tag, $forbidden, true ) ) {
				$node->removeChild( $child );
				continue;
			}

			$attributes = array();
			foreach ( $child->attributes as $attribute ) {
				$attributes[] = $attribute;
			}
			foreach ( $attributes as $attribute ) {
				$name  = strtolower( $attribute->nodeName );
				$local = strtolower( $attribute->localName );
				$value = (string) $attribute->nodeValue;
				// Browsers drop ASCII tabs and newlines anywhere in a URL
				// and control characters and spaces around it, so
				// `java&#9;script:` (the parser has decoded the entity by
				// now) still runs. Match against the value as the URL
				// parser will see it, not as written.
				$squashed = (string) preg_replace( '/[\x00-\x20\x7f]+/', '', $value );

				if ( 0 === strpos( $name, 'on' ) ) {
					$child->removeAttributeNode( $attribute );
					continue;
				}
				if ( 'href' === $local || 'xlink:href' === $name ) {
					// Only same-document fragment references survive:
					// no remote `<use>`, no `javascript:`, no data URI.
					if ( '' === $value || '#' !== $value[0] ) {
						$child->removeAttributeNode( $attribute );
					}
					continue;
				}
				if ( 'style' === $name && preg_match( '/url\s*\(|javascript\s*:|expression\s*\(/i', $value ) ) {
					$child->removeAttributeNode( $attribute );
					continue;
				}
				if ( preg_match( '/javascript\s*:/i', $value ) || false !== stripos( $squashed, 'javascript:' ) ) {
					$child->removeAttributeNode( $attribute );
				}
			}

			$walk( $child );
		}
	};
	$walk( $doc );

	$clean = $doc->saveXML();
	if ( ! is_string( $clean ) || '' === $clean ) {
		return new WP_Error(
			'openstation_desktop_theme_bad_svg',
			__( 'An SVG in that theme could not be re-serialized after sanitization.', 'desktop-mode' ),
			array( 'status' => 400 )
		);
	}
	// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- Writes in uploads directly, as `wp_upload_bits()` does.
	file_put_contents( $file, $clean );

	return true;
}

/**
 * Delete abandoned staging directories.
 *
 * Every install path unwinds its own `.staging-<uuid>` dir, but a
 * request that dies between `wp_mkdir_p()` and the cleanup — a fatal,
 * an OOM kill, a host timeout — leaves one behind with nothing to
 * collect it. At theme-upload frequency that is a slow leak rather
 * than a problem, but it is a leak in a directory the web server
 * serves, so it should not accumulate forever.
 *
 * **Swept here rather than on a hook.** An `init` sweep would put a
 * `glob()` on every request in the site to clean up after an event
 * that happens a few times in a plugin's life, and this module's whole
 * posture is that an unused feature costs nothing. Sweeping at the top
 * of an install runs it exactly when the directory is in use, at a
 * moment already dominated by unzipping.
 *
 * The age floor matters: a CONCURRENT upload owns a staging dir that
 * is seconds old, and deleting it would corrupt a live install.
 *
 * @internal
 *
 * @param int $max_age Seconds before an orphan is collectable.
 * @return int Number of directories removed.
 */
function openstation_desktop_theme_sweep_staging( $max_age = DAY_IN_SECONDS ) {
	$base = openstation_desktop_themes_dir();
	if ( ! is_dir( $base ) ) {
		return 0;
	}
	$max_age = max( 60, (int) $max_age );
	$now     = time();
	$removed = 0;

	foreach ( (array) glob( $base . '/.staging-*', GLOB_ONLYDIR ) as $dir ) {
		$mtime = @filemtime( $dir );
		if ( false === $mtime || ( $now - $mtime ) < $max_age ) {
			continue;
		}
		// `_rmdir()` refuses to act outside the themes base dir, so a
		// symlinked or otherwise unexpected path cannot be followed out.
		if ( openstation_desktop_theme_rmdir( $dir ) ) {
			++$removed;
		}
	}

	return $removed;
}

/**
 * Install (or update) a desktop theme from an uploaded ZIP.
 *
 * @param string $zip_path Absolute path of the uploaded archive.
 * @return array|WP_Error The stored index entry on success.
 */
function openstation_desktop_theme_install_from_zip( $zip_path ) {
	// Collect anything a previously-killed install abandoned. Cheap,
	// and this is the only moment the directory is guaranteed relevant.
	openstation_desktop_theme_sweep_staging();

	$manifest_entry = openstation_desktop_theme_validate_zip( $zip_path );
	if ( is_wp_error( $manifest_entry ) ) {
		return $manifest_entry;
	}

	$base = openstation_desktop_themes_ensure_dir();
	if ( is_wp_error( $base ) ) {
		return $base;
	}

	$staging = $base . '/.staging-' . wp_generate_uuid4();
	if ( ! wp_mkdir_p( $staging ) ) {
		return new WP_Error(
			'openstation_desktop_theme_mkdir_failed',
			__( 'Could not create a staging directory for the upload.', 'desktop-mode' ),
			array( 'status' => 500 )
		);
	}

	require_once ABSPATH . 'wp-admin/includes/file.php';
	if ( ! WP_Filesystem() ) {
		openstation_desktop_theme_rmdir( $staging );
		return new WP_Error(
			'openstation_desktop_theme_filesystem_unavailable',
			__( 'WordPress could not access the filesystem to unpack the theme.', 'desktop-mode' ),
			array( 'status' => 500 )
		);
	}
	// Populated by `WP_Filesystem()` above. Used to move the manifest's
	// assets into the live directory — the same transport `unzip_file()`
	// just used to write them, so the two agree on non-direct setups.
	global $wp_filesystem;

	$unzipped = unzip_file( $zip_path, $staging );
	if ( is_wp_error( $unzipped ) ) {
		openstation_desktop_theme_rmdir( $staging );
		// Surfaced verbatim: on FTP-credentialed filesystems this is
		// the only signal that says WHY, and the generic message we
		// could substitute would be strictly less useful.
		return $unzipped;
	}

	// Re-root when the archive wrapped everything in one folder.
	$root = $staging;
	if ( false !== strpos( $manifest_entry, '/' ) ) {
		$root = $staging . '/' . dirname( $manifest_entry );
	}
	$manifest_file = $root . '/theme.json';
	if ( ! is_file( $manifest_file ) ) {
		openstation_desktop_theme_rmdir( $staging );
		return new WP_Error(
			'openstation_desktop_theme_missing_manifest',
			__( 'The archive unpacked without a theme.json.', 'desktop-mode' ),
			array( 'status' => 400 )
		);
	}

	// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- A local file from the uploaded theme, not a URL.
	$decoded = json_decode( (string) file_get_contents( $manifest_file ), true );
	if ( null === $decoded ) {
		openstation_desktop_theme_rmdir( $staging );
		return new WP_Error(
			'openstation_desktop_theme_bad_json',
			__( 'theme.json is not valid JSON.', 'desktop-mode' ),
			array( 'status' => 400 )
		);
	}

	$manifest = openstation_sanitize_desktop_theme_manifest(
		$decoded,
		openstation_desktop_theme_staging_asset_resolver( $root )
	);
	if ( is_wp_error( $manifest ) ) {
		openstation_desktop_theme_rmdir( $staging );
		return $manifest;
	}

	$slug = (string) $manifest['slug'];

	// Every asset the sanitized manifest actually references. Nothing
	// else crosses into the live directory.
	$assets = array();
	if ( '' !== $manifest['preview'] ) {
		$assets[ $manifest['preview'] ] = true;
	}
	foreach ( $manifest['icons'] as $icon ) {
		if ( 'image' === $icon['type'] ) {
			$assets[ $icon['path'] ] = true;
		}
	}
	foreach ( $manifest['textures'] as $texture ) {
		$assets[ $texture['path'] ] = true;
	}
	foreach ( $manifest['fonts'] as $face ) {
		foreach ( $face['src'] as $source ) {
			$assets[ $source['path'] ] = true;
		}
	}
	foreach ( $manifest['wallpapers'] as $wallpaper ) {
		if ( ! empty( $wallpaper['path'] ) ) {
			$assets[ $wallpaper['path'] ] = true;
		}
	}

	// Sanitize SVGs while they're still in staging. A failure here
	// aborts the whole install — a theme that ships an SVG we can't
	// make safe doesn't get to install with that icon quietly dropped.
	foreach ( array_keys( $assets ) as $relative ) {
		if ( 'svg' !== strtolower( (string) pathinfo( $relative, PATHINFO_EXTENSION ) ) ) {
			continue;
		}
		$sanitized = openstation_desktop_theme_sanitize_svg( $root . '/' . $relative );
		if ( is_wp_error( $sanitized ) ) {
			openstation_desktop_theme_rmdir( $staging );
			return $sanitized;
		}
	}

	// Assemble the replacement in its own directory first. Re-uploading
	// a theme with the same id is an update, so the installed directory
	// and its index entry stay untouched until every file is in place.
	$target = openstation_desktop_themes_dir( $slug );
	$build  = $base . '/.staging-' . wp_generate_uuid4();
	if ( ! wp_mkdir_p( $build ) ) {
		openstation_desktop_theme_rmdir( $staging );
		return new WP_Error(
			'openstation_desktop_theme_mkdir_failed',
			__( 'Could not create the theme directory.', 'desktop-mode' ),
			array( 'status' => 500 )
		);
	}

	foreach ( array_keys( $assets ) as $relative ) {
		$destination = $build . '/' . $relative;
		$dir         = dirname( $destination );
		if ( ! wp_mkdir_p( $dir ) ) {
			openstation_desktop_theme_rmdir( $staging );
			openstation_desktop_theme_rmdir( $build );
			return new WP_Error(
				'openstation_desktop_theme_mkdir_failed',
				__( 'Could not create a theme asset directory.', 'desktop-mode' ),
				array( 'status' => 500 )
			);
		}
		// `WP_Filesystem::move()` rather than `rename()`: it is the
		// documented API, it works on the non-direct transports the
		// extract above already went through, and its Direct
		// implementation falls back to copy-then-delete when a plain
		// rename fails (staging and uploads landing on different
		// devices is the common case). `true` overwrites — the build
		// directory was just created, so nothing should be there,
		// and a stale file must not silently abort the install.
		if ( ! $wp_filesystem->move( $root . '/' . $relative, $destination, true ) ) {
			openstation_desktop_theme_rmdir( $staging );
			openstation_desktop_theme_rmdir( $build );
			return new WP_Error(
				'openstation_desktop_theme_write_failed',
				__( 'Could not move a theme asset into place.', 'desktop-mode' ),
				array( 'status' => 500 )
			);
		}
	}

	// Keep the author's manifest next to the compiled CSS. It is
	// never read back at runtime — the sanitized copy in the option
	// is what the shell sees — but it makes the installed directory
	// self-describing for anyone debugging a theme.
	// Same reasoning as the move above — the documented API rather than
	// a raw `copy()`. Failure is deliberately not fatal: this file is
	// a debugging convenience, never read back at runtime.
	$wp_filesystem->copy( $manifest_file, $build . '/theme.json', true );

	// One timestamp for the compile AND the index entry: it is the
	// cache-buster stamped onto every asset URL the stylesheet
	// references, so the two must agree or a re-upload's textures go
	// stale while its CSS refreshes.
	$installed_at = time();

	$css = openstation_desktop_theme_compile_css(
		$manifest,
		$slug,
		openstation_desktop_themes_url( $slug ),
		(string) $installed_at
	);
	// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- Writes in uploads directly, as `wp_upload_bits()` does.
	if ( false === file_put_contents( $build . '/theme.css', $css ) ) {
		openstation_desktop_theme_rmdir( $staging );
		openstation_desktop_theme_rmdir( $build );
		return new WP_Error(
			'openstation_desktop_theme_write_failed',
			__( 'Could not write the compiled theme stylesheet.', 'desktop-mode' ),
			array( 'status' => 500 )
		);
	}

	openstation_desktop_theme_rmdir( $staging );

	// Swap the finished directory into place. The installed directory is
	// moved aside, not deleted, so it can be put back if the swap fails.
	$backup = '';
	if ( is_dir( $target ) ) {
		$backup = $base . '/.staging-' . wp_generate_uuid4();
		if ( ! $wp_filesystem->move( $target, $backup, true ) ) {
			openstation_desktop_theme_rmdir( $build );
			return new WP_Error(
				'openstation_desktop_theme_write_failed',
				__( 'Could not replace the installed theme.', 'desktop-mode' ),
				array( 'status' => 500 )
			);
		}
	}
	if ( ! $wp_filesystem->move( $build, $target, true ) ) {
		if ( '' !== $backup ) {
			if ( is_dir( $target ) ) {
				openstation_desktop_theme_rmdir( $target );
			}
			$wp_filesystem->move( $backup, $target, true );
		}
		openstation_desktop_theme_rmdir( $build );
		return new WP_Error(
			'openstation_desktop_theme_write_failed',
			__( 'Could not move the new theme into place.', 'desktop-mode' ),
			array( 'status' => 500 )
		);
	}
	if ( '' !== $backup ) {
		openstation_desktop_theme_rmdir( $backup );
	}

	$entry = array(
		'slug'        => $slug,
		'manifest'    => $manifest,
		'installedAt' => $installed_at,
		'installedBy' => get_current_user_id(),
	);

	$index          = openstation_desktop_themes_index();
	$index[ $slug ] = $entry;
	openstation_desktop_themes_put_index( $index );

	/**
	 * Fires after a desktop theme has been installed or updated.
	 *
	 * @param string $slug  Theme slug.
	 * @param array  $entry Stored index entry (`slug`, `manifest`,
	 *                      `installedAt`, `installedBy`).
	 */
	do_action( 'openstation_desktop_theme_installed', $slug, $entry );

	return $entry;
}

/**
 * Delete an installed desktop theme (directory + index entry).
 *
 * Users whose selection pointed at the deleted theme degrade
 * silently to the system default — the enqueue path checks the
 * index on every request, so no user meta needs rewriting.
 *
 * @param string $slug Theme slug.
 * @return true|WP_Error
 */
function openstation_desktop_theme_delete( $slug ) {
	$slug  = sanitize_key( (string) $slug );
	$index = openstation_desktop_themes_index();
	if ( '' === $slug || ! isset( $index[ $slug ] ) ) {
		return new WP_Error(
			'openstation_desktop_theme_not_found',
			__( 'That desktop theme is not installed.', 'desktop-mode' ),
			array( 'status' => 404 )
		);
	}

	$entry = $index[ $slug ];
	$dir   = openstation_desktop_themes_dir( $slug );
	if ( is_dir( $dir ) ) {
		openstation_desktop_theme_rmdir( $dir );
	}
	unset( $index[ $slug ] );
	openstation_desktop_themes_put_index( $index );

	/**
	 * Fires after a desktop theme has been deleted.
	 *
	 * @param string $slug  Theme slug.
	 * @param array  $entry The index entry as it was before removal.
	 */
	do_action( 'openstation_desktop_theme_deleted', $slug, $entry );

	return true;
}
