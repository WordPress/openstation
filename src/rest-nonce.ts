/**
 * Read the WordPress REST nonce that is current right now.
 *
 * The Heartbeat nonce-refresh (`src/nonce-refresh.ts`) rewrites
 * `window.openStationConfig.restNonce` in place when the nonce tick
 * rolls. Clients that captured the value at boot keep sending the stale
 * nonce and 403 after that point, so read it per request and use the
 * installed value only as the fallback for tests and headless contexts.
 *
 * @internal
 */
export function liveRestNonce( installed: string ): string {
	if ( typeof window === 'undefined' ) {
		return installed;
	}
	const cfg = (
		window as unknown as {
			openStationConfig?: { restNonce?: unknown };
		}
	).openStationConfig;
	return typeof cfg?.restNonce === 'string' && cfg.restNonce
		? cfg.restNonce
		: installed;
}
