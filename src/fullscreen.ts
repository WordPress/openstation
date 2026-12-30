/**
 * Browser fullscreen for the whole shell.
 *
 * The System tile's "Fullscreen" row is its front door.
 *
 * Note this is BROWSER fullscreen (the whole document leaves the
 * browser chrome behind), not a window's focus mode, which is a
 * different thing the window manager owns under the same word.
 */

/** Is the document currently fullscreen? */
export function isFullscreen(): boolean {
	return document.fullscreenElement !== null;
}

/**
 * Toggle fullscreen on the document element.
 *
 * Both directions can reject — the request needs a user gesture, and
 * some environments (an iframe without `allow="fullscreen"`, a policy)
 * refuse outright. The promise is swallowed rather than surfaced: a
 * failed toggle leaves the user exactly where they were, which is a
 * complete outcome, and there is nothing they could do with the error.
 */
export function toggleFullscreen(): void {
	if ( isFullscreen() ) {
		void document.exitFullscreen?.().catch( () => {
			// Refused: the page stays fullscreen.
		} );
		return;
	}
	void document.documentElement.requestFullscreen?.().catch( () => {
		// Refused: the page stays as it is.
	} );
}
