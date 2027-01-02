/**
 * OpenStation — where an embedded admin page is now.
 *
 * WordPress sends some screens (the block editor, the Media Library
 * grid) with `Document-Isolation-Policy` in Chromium. Such a frame is
 * cross-origin to the shell even on the same origin, so the shell only
 * knows what the page reports about itself (`os-iframe-navigated`,
 * `os-iframe-location`).
 *
 * The report lives on the element rather than in module state, so every
 * bundle reads the same one.
 */

/**
 * Remember where an embedded admin page says it is, with the `src` it
 * was reported under: a report stops applying once the shell points the
 * frame somewhere else.
 *
 * @param iframe The embedded frame.
 * @param url    The URL it reported.
 */
export function recordFrameLocation( iframe: HTMLIFrameElement, url: string ): void {
	iframe.dataset.osLocation = url;
	iframe.dataset.osLocationSrc = iframe.src;
}

/**
 * Where an embedded frame is now: its own location, its report, or its `src`.
 *
 * @param iframe The embedded frame.
 */
export function frameLocation( iframe: HTMLIFrameElement ): string {
	try {
		const href = iframe.contentWindow?.location.href;
		if ( href && href !== 'about:blank' ) {
			return href;
		}
	} catch {
		// Isolated: fall through to what it reported.
	}
	const { osLocation, osLocationSrc } = iframe.dataset;
	return osLocation && osLocationSrc === iframe.src ? osLocation : iframe.src;
}
