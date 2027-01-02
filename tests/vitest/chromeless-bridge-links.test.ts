/**
 * The chromeless bridge's link and form interceptors, run against a
 * real DOM — one pair of listeners in the source, one file here.
 *
 * The interceptor runs in a document PHPUnit never loads, so the PHP
 * suite can only assert that source strings appear in the right
 * order. That pins the text and not the behaviour, which is how two
 * separate regressions of the same shape both shipped: the
 * capture-phase handler beating the script that owns a link, and the
 * `_wp_http_referer` stamp going missing once we started yielding.
 *
 * So: load the bridge source, run it in jsdom, click real anchors,
 * and assert what the parent shell actually receives.
 *
 * Three outcomes are possible for a click, and every anchor below
 * pins one of them:
 *
 *   1. Handed to the shell, via `preventDefault()` plus an
 *      `os-iframe-admin-link` message. The default for admin links.
 *   2. Yielded untouched, because some in-page script owns the click.
 *   3. Yielded with the href stamped, because nothing owns the click,
 *      so the href IS the navigation and it needs the referer hint
 *      the parent can no longer add on our behalf.
 *
 * The page is a list screen (Media), so the same harness also checks
 * that a content-change broadcast refreshes it, that Cmd+K
 * yields to a block editor that has already claimed it, and that a
 * plugin's own bar moves up to the top of the window.
 *
 * @vitest-environment-options { "url": "http://localhost/wp-admin/upload.php?openstation_chromeless=1" }
 */
import { afterEach, describe, expect, test, beforeAll, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve( __dirname, '../..' );

/** Messages the bridge posted to the (stubbed) parent shell. */
let posted: Array< Record< string, unknown > > = [];

/**
 * The bridge source, read from the file that builds into the bundle
 * every window loads.
 *
 * This used to slice the script out of a nowdoc in
 * `chromeless-bridge.php` and resolve four `str_replace` placeholders
 * by hand. The bridge now lives in `src/chromeless-bridge.js` and
 * takes its per-request values off `window.__osChromelessData`, so the
 * test seeds that global instead — the same shape PHP emits as an
 * inline `before` block, with the values a page carrying no payload
 * gets.
 */
function emittedBridgeScript(): string {
	return readFileSync(
		resolve( ROOT, 'src/chromeless-bridge.js' ),
		'utf8'
	);
}

beforeAll( () => {
	// The script's first act is an escape hatch: a chromeless page
	// that is its own top window strips the flag and reloads as
	// classic admin. jsdom's `window.parent` IS `window`, so stub it
	// before running anything.
	Object.defineProperty( window, 'parent', {
		value: {
			postMessage: ( data: Record< string, unknown > ) => {
				posted.push( data );
			},
		},
		configurable: true,
	} );

	// The per-request block PHP prints ahead of the bundle. Values are
	// what a page with no menu payload gets.
	(
		window as unknown as { __osChromelessData: Record< string, unknown > }
	).__osChromelessData = {
		_menuPayload: null,
		_menuSig: null,
		_identity: null,
		_softReload: [],
	};

	// On a real page the standalone `iframe-bridge.js` prints ahead of
	// this bundle and claims the screen-meta hoist first.
	(
		window as unknown as { __openStationScreenMetaInstalled: boolean }
	).__openStationScreenMetaInstalled = true;

	// The point is to exercise the emitted source rather than a
	// re-implementation of it.
	( 0, eval )( emittedBridgeScript() );

	// Stands in for whatever in-page script owns a yielded click, and
	// keeps jsdom from logging "navigation not implemented" for the
	// anchors the bridge deliberately lets through. Bubble phase, so
	// it always runs after the interceptor.
	document.addEventListener( 'click', ( e ) => e.preventDefault() );
} );

beforeEach( () => {
	posted = [];
	document.body.innerHTML = '';
} );

/** Appends a form and submits it. */
function submitForm(
	html: string,
	onForm?: ( form: HTMLFormElement ) => void
): void {
	document.body.innerHTML = html;
	const form = document.querySelector( 'form' ) as HTMLFormElement;
	onForm?.( form );
	form.dispatchEvent( new Event( 'submit', { bubbles: true, cancelable: true } ) );
}

/** The activity messages the bridge sent for the last submit. */
function activityMessages(): Array< Record< string, unknown > > {
	return posted.filter( ( m ) => m.type === 'os-iframe-activity' );
}

/** Appends an anchor and clicks it. Returns its href afterwards. */
function clickLink( html: string ): string {
	document.body.innerHTML = html;
	const link = document.querySelector( 'a' ) as HTMLAnchorElement;
	link.dispatchEvent(
		new MouseEvent( 'click', { bubbles: true, cancelable: true } )
	);
	return link.getAttribute( 'href' ) ?? '';
}

/** The admin-link messages the bridge sent for the last click. */
function adminLinkMessages(): Array< Record< string, unknown > > {
	return posted.filter( ( m ) => m.type === 'os-iframe-admin-link' );
}

/** The `_wp_http_referer` an href carries, or null. */
function referer( href: string ): string | null {
	return new URL( href, window.location.href ).searchParams.get(
		'_wp_http_referer'
	);
}

describe( 'chromeless bridge: which clicks reach the shell', () => {
	test( 'a plain admin link is handed to the shell', () => {
		clickLink( '<a href="/wp-admin/edit.php">Posts</a>' );

		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( adminLinkMessages()[ 0 ].url ).toContain( '/wp-admin/edit.php' );
		expect( adminLinkMessages()[ 0 ].inPageTab ).toBe( false );
	} );

	test( 'a link in core’s tab strip is marked as an in-page tab', () => {
		clickLink(
			'<nav class="nav-tab-wrapper"><a href="/wp-admin/options-general.php?page=contributor-resume-stats" class="nav-tab">Stats</a></nav>'
		);

		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( adminLinkMessages()[ 0 ].inPageTab ).toBe( true );
	} );

	test( 'core JS buttons are yielded to the script that owns them', () => {
		// `upload.php`'s Add Media File: media-grid.js turns this into
		// an inline uploader toggle and the href is its no-JS fallback.
		// Hijacking it opened a second window on top of the uploader.
		clickLink(
			'<a href="/wp-admin/media-new.php" class="page-title-action aria-button-if-js">Add Media File</a>'
		);

		expect( adminLinkMessages() ).toHaveLength( 0 );
	} );

	test( 'core AJAX buttons stay with updates.js', () => {
		clickLink(
			'<a href="/wp-admin/update.php?action=install-plugin&plugin=x" class="install-now">Install Now</a>'
		);

		expect( adminLinkMessages() ).toHaveLength( 0 );
	} );

	// `plugin-install.php`'s Upload Plugin. Core binds a bubble-phase
	// toggle that opens the drop zone in place above the plugin cards,
	// but stamps no `aria-button-if-js`, so we used to win the click
	// and navigate to `?tab=upload` — a page showing the uploader with
	// no cards and no way back.
	test( 'the Upload Plugin toggle stays with plugin-install.js', () => {
		clickLink(
			'<div class="wrap plugin-install-tab-featured">' +
				'<a href="/wp-admin/plugin-install.php?tab=upload" class="upload-view-toggle page-title-action">Upload Plugin</a>' +
				'</div>'
		);

		expect( adminLinkMessages() ).toHaveLength( 0 );
	} );

	test( 'Thickbox links stay with thickbox.js', () => {
		clickLink(
			'<a href="/wp-admin/plugin-install.php?tab=plugin-information&plugin=hello-dolly&TB_iframe=true" class="thickbox open-plugin-details-modal">View details</a>'
		);

		expect( adminLinkMessages() ).toHaveLength( 0 );
	} );

	// The Dashboard's welcome panel. dashboard.js binds the dismiss on
	// the anchor itself, and `?welcome=0` is a no-JS fallback nothing
	// in core reads any more — routing it opened a second Dashboard
	// window, titled "Dismiss", on top of the one being dismissed.
	test( 'the welcome panel dismiss links stay with dashboard.js', () => {
		clickLink(
			'<div id="welcome-panel"><a class="welcome-panel-close" href="/wp-admin/?welcome=0" aria-label="Dismiss the welcome panel">Dismiss</a></div>'
		);

		expect( adminLinkMessages() ).toHaveLength( 0 );

		clickLink(
			'<div id="welcome-panel"><p class="welcome-panel-dismiss"><a href="/wp-admin/?welcome=0">Dismiss</a></p></div>'
		);

		expect( adminLinkMessages() ).toHaveLength( 0 );
	} );

	// On `?tab=upload` core skips that binding on purpose ("let the
	// link behave like a link"), so the href IS the navigation and the
	// shell has to route it like any other admin link.
	test( 'the same toggle is handed to the shell on the upload page', () => {
		clickLink(
			'<div class="wrap plugin-install-tab-upload">' +
				'<a href="/wp-admin/plugin-install.php" class="upload-view-toggle page-title-action">Browse Plugins</a>' +
				'</div>'
		);

		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( adminLinkMessages()[ 0 ].url ).toContain(
			'/wp-admin/plugin-install.php'
		);
	} );

	// Jetpack Stats writes in-app links root-relative and a delegated
	// handler on `#wpcom` turns them into `#!` routes. Claiming them
	// resolved `/stats/…` against the site root and opened the front
	// end's 404 page as an external sub-tab.
	test( 'Jetpack Stats routes stay with Jetpack', () => {
		const before = window.location.href;
		history.replaceState(
			null,
			'',
			'/wp-admin/admin.php?page=stats&openstation_chromeless=1'
		);

		try {
			clickLink(
				'<div id="wpcom"><a href="/stats/day/referrers/example.com">View all</a></div>'
			);
			expect( posted ).toHaveLength( 0 );

			// Only Jetpack's own routes: a permalink in the app is
			// still escalated to the shell.
			clickLink(
				'<div id="wpcom"><a href="/hello-world/">Hello world</a></div>'
			);
			expect( posted.map( ( m ) => m.type ) ).toEqual( [
				'os-external-link',
			] );
		} finally {
			history.replaceState( null, '', before );
		}
	} );

	// WooCommerce's `wc-orders.js` binds a row-level click handler that
	// calls `window.location = href` on clicks anywhere on the row
	// (date, status, total, cell whitespace). In OpenStation, raw
	// `window.location` wipes out the Orders list window in place. The
	// bridge intercepts row clicks to route the order's edit URL through
	// the parent shell into a new window.
	test( 'WooCommerce order row clicks route to the order in a new window', () => {
		document.body.innerHTML =
			'<div class="woocommerce_page_wc-orders">' +
			'<table class="wp-list-table widefat fixed striped table-view-list orders">' +
			'<tbody>' +
			'<tr id="order-1042">' +
			'<td class="check-column"><input type="checkbox" name="id[]" value="1042"></td>' +
			'<th class="order_number column-order_number has-row-actions column-primary" data-colname="Order" scope="row">' +
			'<a href="#" class="order-preview" data-order-id="1042" title="Preview">Preview</a>' +
			'<a href="/wp-admin/admin.php?page=wc-orders&action=edit&id=1042" class="order-view"><strong>#1042</strong> John Doe</a>' +
			'<div class="order_date small-screen-only"><time datetime="2026-10-19">Oct 19, 2026</time></div>' +
			'<div class="order_status small-screen-only"><mark class="order-status status-pending"><span>Pending payment</span></mark></div>' +
			'<button type="button" class="toggle-row"><span class="screen-reader-text">Show more details</span></button>' +
			'</th>' +
			'<td class="order_date column-order_date"><time datetime="2026-10-19">Oct 19, 2026</time></td>' +
			'<td class="order_status column-order_status"><mark class="order-status status-processing"><span>Processing</span></mark></td>' +
			'<td class="order_total column-order_total"><span class="woocommerce-Price-amount amount">$99.00</span></td>' +
			'<td class="wc_actions column-wc_actions"><a class="button wc-action-button" href="#"></a></td>' +
			'</tr>' +
			'</tbody>' +
			'</table>' +
			'</div>';

		// 1. Click on the Date <time> element (not inside an <a>)
		const time = document.querySelector( 'time' ) as HTMLElement;
		time.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( adminLinkMessages()[ 0 ].url ).toContain(
			'/wp-admin/admin.php?page=wc-orders&action=edit&id=1042'
		);
		expect( adminLinkMessages()[ 0 ].label ).toBe( '#1042 John Doe' );

		// Clear messages
		posted = [];

		// 2. Click on the Status <mark> element
		const status = document.querySelector( 'mark' ) as HTMLElement;
		status.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( adminLinkMessages()[ 0 ].url ).toContain(
			'/wp-admin/admin.php?page=wc-orders&action=edit&id=1042'
		);

		// Clear messages
		posted = [];

		// 3. Click on the Total <span> element
		const total = document.querySelector( '.order_total span' ) as HTMLElement;
		total.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 1 );

		// Clear messages
		posted = [];

		// 4. Click the checkbox - must NOT trigger navigation
		const checkbox = document.querySelector( 'input[type="checkbox"]' ) as HTMLElement;
		checkbox.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 0 );

		// 5. Click the preview button - must NOT trigger navigation
		const previewBtn = document.querySelector( '.order-preview' ) as HTMLElement;
		previewBtn.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 0 );

		// 5b. Click the action button inside .wc_actions - must NOT trigger navigation to the order
		const actionBtn = document.querySelector( '.wc-action-button' ) as HTMLElement;
		actionBtn.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 0 );

		// Clear messages
		posted = [];

		// 5c. Click the toggle-row button in the primary th - must NOT trigger navigation
		const toggleBtn = document.querySelector( '.toggle-row' ) as HTMLElement;
		toggleBtn.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 0 );

		// Clear messages
		posted = [];

		// 5d. Click whitespace in the primary order_number <th> cell - must route to the order
		const thCell = document.querySelector( 'th.column-order_number' ) as HTMLElement;
		thCell.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( adminLinkMessages()[ 0 ].url ).toContain(
			'/wp-admin/admin.php?page=wc-orders&action=edit&id=1042'
		);

		// Clear messages
		posted = [];

		// 5e. Click small-screen elements inside the primary <th> cell - must route to the order
		const smallScreenDate = document.querySelector( 'th .order_date time' ) as HTMLElement;
		smallScreenDate.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( adminLinkMessages()[ 0 ].url ).toContain(
			'/wp-admin/admin.php?page=wc-orders&action=edit&id=1042'
		);

		// Clear messages
		posted = [];

		const smallScreenStatus = document.querySelector( 'th .order_status mark' ) as HTMLElement;
		smallScreenStatus.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( adminLinkMessages()[ 0 ].url ).toContain(
			'/wp-admin/admin.php?page=wc-orders&action=edit&id=1042'
		);

		// Clear messages
		posted = [];

		// 6. Realistic HPOS table without .orders or .woocommerce_page_wc-orders on wrapper
		document.body.innerHTML =
			'<table class="wp-list-table widefat fixed striped wc-orders-list-table wc-orders-list-table-shop_order">' +
			'<tbody>' +
			'<tr id="order-2000">' +
			'<th class="order_number column-order_number" scope="row"><a href="#" class="order-preview" data-order-id="2000">Preview</a><a href="/wp-admin/admin.php?page=wc-orders&action=edit&id=2000" class="order-view"><strong>#2000</strong> Jane Doe</a></th>' +
			'<td class="order_date column-order_date">Oct 19, 2026</td>' +
			'</tr>' +
			'</tbody>' +
			'</table>';

		const hposCell = document.querySelector( '.order_date' ) as HTMLElement;
		hposCell.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( adminLinkMessages()[ 0 ].url ).toContain(
			'/wp-admin/admin.php?page=wc-orders&action=edit&id=2000'
		);

		// Clear messages
		posted = [];

		// 7. Non-order table (e.g. posts list table) must NOT be routed as an order row even if it has an order-number-like cell
		document.body.innerHTML =
			'<table class="wp-list-table widefat fixed striped posts">' +
			'<tbody>' +
			'<tr id="post-50">' +
			'<th class="column-order_number"><a href="/wp-admin/post.php?post=50&action=edit">Sample Post</a></th>' +
			'<td class="title column-title"><a href="/wp-admin/post.php?post=50&action=edit">Sample Post</a></td>' +
			'<td class="date column-date">Oct 19, 2026</td>' +
			'</tr>' +
			'</tbody>' +
			'</table>';

		const postCell = document.querySelector( '.column-date' ) as HTMLElement;
		postCell.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 0 );

		// Clear messages
		posted = [];

		// 8. Clicking a non-link header cell (e.g. Status) must NOT trigger navigation or re-sort
		document.body.innerHTML =
			'<div class="woocommerce_page_wc-orders">' +
			'<table class="wp-list-table widefat fixed striped table-view-list orders">' +
			'<thead>' +
			'<tr>' +
			'<th class="column-order_number"><a href="/wp-admin/admin.php?page=wc-orders&orderby=order_number">Order</a></th>' +
			'<th class="column-order_status">Status</th>' +
			'</tr>' +
			'</thead>' +
			'<tbody>' +
			'<tr id="order-1042">' +
			'<th class="order_number column-order_number"><a href="/wp-admin/admin.php?page=wc-orders&action=edit&id=1042" class="order-view">#1042</a></th>' +
			'<td class="order_status column-order_status">Processing</td>' +
			'</tr>' +
			'</tbody>' +
			'</table>' +
			'</div>';

		const headerStatus = document.querySelector( 'thead .column-order_status' ) as HTMLElement;
		headerStatus.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);
		expect( adminLinkMessages() ).toHaveLength( 0 );
	} );

	test( 'selecting text in an order row does not open the order', () => {
		document.body.innerHTML =
			'<table class="wc-orders-list-table"><tbody><tr>' +
			'<th><a href="/wp-admin/admin.php?page=wc-orders&action=edit&id=1042" class="order-view">#1042</a></th>' +
			'<td>ana@example.com</td>' +
			'</tr></tbody></table>';
		const cell = document.querySelector( 'td' )!;
		const click = () =>
			cell.dispatchEvent( new MouseEvent( 'click', { bubbles: true, cancelable: true } ) );
		window.getSelection()!.selectAllChildren( cell );
		click();
		expect( posted ).toHaveLength( 0 );
		window.getSelection()!.removeAllRanges();
		click();
		expect( adminLinkMessages() ).toHaveLength( 1 );
	} );

	test( 'claimed order row navigation stops propagation to in-page listeners, but ordinary admin links do not', () => {
		document.body.innerHTML =
			'<div class="woocommerce_page_wc-orders">' +
			'<table class="wp-list-table">' +
			'<tbody>' +
			'<tr>' +
			'<td class="order_date"><time datetime="2026-10-19">Oct 19, 2026</time></td>' +
			'<td><a href="/wp-admin/admin.php?page=wc-orders&action=edit&id=1042" class="order-view">#1042</a></td>' +
			'</tr>' +
			'</tbody>' +
			'</table>' +
			'</div>' +
			'<p><a href="/wp-admin/index.php" class="dashboard-link">Dashboard</a></p>';

		let inPageListenerFired = false;
		document.addEventListener( 'click', () => {
			inPageListenerFired = true;
		} );

		// 1. Order row click must stop propagation so WooCommerce's handler does not fire
		const time = document.querySelector( 'time' ) as HTMLElement;
		time.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);

		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( inPageListenerFired ).toBe( false );

		// Clear messages
		posted = [];

		// 2. Ordinary link click must NOT stop propagation so other in-page plugins can observe clicks
		const normalLink = document.querySelector( '.dashboard-link' ) as HTMLElement;
		normalLink.dispatchEvent(
			new MouseEvent( 'click', { bubbles: true, cancelable: true } )
		);

		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( inPageListenerFired ).toBe( true );
	} );
} );

describe( 'chromeless bridge: the label a link ships to the shell', () => {
	/** The `label` on the last admin-link message. */
	function label(): unknown {
		return adminLinkMessages()[ 0 ]?.label;
	}

	test( 'screen-reader text is not part of the visible label', () => {
		// The classic editor's revisions link pairs a terse visible
		// word with a fuller screen-reader one, and `textContent` reads
		// back as both — the window came out titled "Browse Browse
		// revisions".
		clickLink(
			'<a href="/wp-admin/revision.php?revision=24"><span aria-hidden="true">Browse</span> <span class="screen-reader-text">Browse revisions</span></a>'
		);

		expect( label() ).toBe( 'Browse' );
	} );

	test( 'the markup’s indentation whitespace is collapsed', () => {
		clickLink(
			'<a href="/wp-admin/edit.php">\n\t\t\tAll\n\t\t\tPosts\n\t\t</a>'
		);

		expect( label() ).toBe( 'All Posts' );
	} );

	test( 'a link with nothing but screen-reader text falls back to its title', () => {
		clickLink(
			'<a href="/wp-admin/edit.php" title="Posts"><span class="screen-reader-text">Go to posts</span></a>'
		);

		expect( label() ).toBe( 'Posts' );
	} );
} );

describe( 'chromeless bridge: links that name another browsing context', () => {
	// The block editor's revisions sidebar renders "Open classic
	// revisions screen" through `<ExternalLink>`, which hard-codes
	// `target="_blank"`. Yielding on it threw the user out of the
	// shell into a chrome-free wp-admin tab — and under the PWA that
	// tab is inside the app's own scope, so the click relaunched the
	// whole app. A `_blank` on an admin URL means "without losing the
	// page I am on", which the shell answers with another window.
	test( 'a _blank admin link is claimed for a desktop window', () => {
		clickLink(
			'<a href="/wp-admin/revision.php?revision=24" target="_blank" rel="external noopener">Open classic revisions screen</a>'
		);

		expect( adminLinkMessages() ).toHaveLength( 1 );
		expect( adminLinkMessages()[ 0 ].url ).toContain(
			'/wp-admin/revision.php'
		);
		expect( adminLinkMessages()[ 0 ].url ).toContain( 'revision=24' );
		// Tells the parent it may not drive THIS window with it.
		expect( adminLinkMessages()[ 0 ].newContext ).toBe( true );
	} );

	test( 'a _blank to another view of the same admin file is left to the browser', () => {
		// This page is `upload.php`. Whether two URLs on one file are
		// the same "page" is a question about the shell's slug rules,
		// which the iframe can't see — and guessing wrong makes the
		// parent navigate the window the link was clicked in, eating
		// the context the `_blank` asked to keep.
		clickLink(
			'<a href="/wp-admin/upload.php?mode=grid" target="_blank">Grid view</a>'
		);

		expect( adminLinkMessages() ).toHaveLength( 0 );
	} );

	test( 'a plain click carries no new-context flag', () => {
		clickLink( '<a href="/wp-admin/edit.php">Posts</a>' );

		expect( adminLinkMessages()[ 0 ].newContext ).toBe( false );
	} );

	test( 'another admin is handed to the shell for its own instance', () => {
		// `/site2/wp-admin/` shares this origin, and `/wp-admin/network/`
		// shares this admin's own prefix, so both used to be waved
		// through as in-window navigations, which repainted this dock
		// with the other admin's menu. Now the bridge classifies them
		// itself and posts `os-iframe-other-admin-link` — the shell
		// hops to that admin's own shell. Never the
		// same-admin message, and never an href stamped chromeless,
		// which would leave the destination with no way out.
		const open = vi.spyOn( window, 'open' ).mockReturnValue( null );

		try {
			for ( const path of [ '/site2/wp-admin/', '/wp-admin/network/sites.php' ] ) {
				expect( clickLink( `<a href="${ path }">Go</a>` ) ).toBe( path );
				const routed = posted.filter(
					( m ) => m.type === 'os-iframe-other-admin-link'
				);
				expect( routed[ routed.length - 1 ].url ).toBe(
					`http://localhost${ path }`
				);
			}
			expect( open ).not.toHaveBeenCalled();
			expect( adminLinkMessages() ).toHaveLength( 0 );

			// A modifier click is yielded whole — the handler's first
			// guard hands it to the browser, whose native new-tab
			// behavior is the way to stand two desktops side by side.
			document.body.innerHTML =
				'<a href="/wp-admin/network/sites.php">Go</a>';
			const before = posted.length;
			( document.querySelector( 'a' ) as HTMLAnchorElement ).dispatchEvent(
				new MouseEvent( 'click', {
					bubbles: true,
					cancelable: true,
					metaKey: true,
				} )
			);
			expect( posted ).toHaveLength( before );
			expect( open ).not.toHaveBeenCalled();

			// The rule is scope-to-scope, so everything inside THIS
			// admin behaves as it always did.
			clickLink( '<a href="/wp-admin/options-general.php">Settings</a>' );
			expect( adminLinkMessages() ).toHaveLength( 1 );
		} finally {
			open.mockRestore();
		}
	} );

	test( 'a _blank non-admin link still opens a real browser tab', () => {
		// Front-end and off-site URLs have no window to open into; the
		// external-tab escalation is for plain clicks only.
		clickLink(
			'<a href="https://wordpress.org/documentation/" target="_blank">Documentation</a>'
		);

		expect( posted ).toHaveLength( 0 );
	} );

	test( 'a plain off-site link opens a real browser tab without iframing', () => {
		const open = vi.spyOn( window, 'open' ).mockReturnValue( null );

		try {
			clickLink(
				'<a href="https://woocommerce.com/document/google-for-woocommerce/">Documentation</a>'
			);

			expect( open ).toHaveBeenCalledWith(
				'https://woocommerce.com/document/google-for-woocommerce/',
				'_blank',
				'noopener,noreferrer'
			);
			expect( posted ).toHaveLength( 0 );
		} finally {
			open.mockRestore();
		}
	} );

	test( 'a _top admin link keeps its escape from the shell', () => {
		// `_top` is a deliberate "replace the whole shell". Hijacking
		// it into a window would remove the only exit a page has.
		clickLink(
			'<a href="/wp-admin/options-general.php" target="_top">Settings</a>'
		);

		expect( adminLinkMessages() ).toHaveLength( 0 );
	} );

	test( 'a named target is left to the tab it reuses', () => {
		// `post.php`'s Preview reuses one tab per post across clicks —
		// a window cannot honour that contract.
		clickLink(
			'<a href="/wp-admin/edit.php" target="wp-preview-4">Preview</a>'
		);

		expect( adminLinkMessages() ).toHaveLength( 0 );
	} );
} );

describe( 'chromeless bridge: links that are not a visit to a page', () => {
	test.each( [
		'mailto:ana@example.com',
		'tel:+34600000000',
		'javascript:void(0)',
		'data:text/plain,hello',
		'#the-list',
		'ftp://example.com/file',
		'http://[broken',
	] )( '%s is left to the browser', ( href ) => {
		const open = vi.spyOn( window, 'open' ).mockReturnValue( null );
		try {
			expect( clickLink( `<a href="${ href }">Go</a>` ) ).toBe( href );
			expect( posted ).toHaveLength( 0 );
			expect( open ).not.toHaveBeenCalled();
		} finally {
			open.mockRestore();
		}
	} );

	test( 'a download is left to the browser', () => {
		clickLink( '<a href="/wp-admin/export.php?download=true" download>Export</a>' );
		expect( posted ).toHaveLength( 0 );
	} );

	test( '“View activity footprint” opens that person’s activity, not the profile it links to', () => {
		const row = ( id: string ) =>
			`<a href="/wp-admin/user-edit.php?user_id=7" data-os-footprint="${ id }" data-os-footprint-name="Ana">Footprint</a>`;
		clickLink( row( '7' ) );
		expect( posted ).toEqual( [ { type: 'os-open-user-footprint', userId: 7, userName: 'Ana' } ] );
		posted = [];
		// With no person in it, it is the plain link again.
		clickLink( row( '0' ) );
		expect( adminLinkMessages() ).toHaveLength( 1 );
	} );
} );

describe( 'chromeless bridge: the referer stamp on unowned links', () => {
	// The Media list table stamps `aria-button-if-js` on its row
	// actions but binds no handler, so these navigate for real. The
	// parent used to stamp `_wp_http_referer` on them via its
	// destructive-action path; now that it never sees the click, the
	// interceptor has to. Without the hint, a `Referrer-Policy` of
	// `strict-origin` or tighter leaves `post.php` with a bare origin
	// as its referer, and the window lands on the site front page
	// instead of back on the media list.
	const DELETE_LINK =
		'<a href="/wp-admin/post.php?action=delete&post=7&_wpnonce=abc" class="submitdelete aria-button-if-js">Delete Permanently</a>';

	test( 'the href gains the source page as _wp_http_referer', () => {
		const href = clickLink( DELETE_LINK );

		expect( adminLinkMessages() ).toHaveLength( 0 );
		expect( referer( href ) ).toBe( '/wp-admin/upload.php' );
	} );

	test( 'the hint drops the chromeless flag it inherits from this page', () => {
		// This page is `upload.php?openstation_chromeless=1`. WP feeds
		// `wp_get_referer()` into the redirect it builds next, so the
		// flag must not ride along into it.
		const href = clickLink( DELETE_LINK );

		expect( referer( href ) ).not.toContain( 'openstation_chromeless' );
	} );

	test( 'a referer already in the markup is never overwritten', () => {
		const href = clickLink(
			'<a href="/wp-admin/post.php?action=delete&post=7&_wpnonce=abc&_wp_http_referer=%2Fwp-admin%2Fedit.php" class="submitdelete aria-button-if-js">Delete</a>'
		);

		expect( referer( href ) ).toBe( '/wp-admin/edit.php' );
	} );

	test( 'destructive links without the class still go to the shell', () => {
		// The posts list table's Trash carries `submitdelete` but no
		// `aria-button-if-js`, so it keeps the parent-side path where
		// the shell does its own stamping. Guards against widening the
		// bail past the links that actually need it.
		clickLink(
			'<a href="/wp-admin/post.php?action=trash&post=7&_wpnonce=abc" class="submitdelete">Trash</a>'
		);

		expect( adminLinkMessages() ).toHaveLength( 1 );
	} );

	test( 'owned JS buttons are not stamped', () => {
		// wp-lists builds its AJAX payload out of the href, so an
		// extra param would ride along into the request.
		const href = clickLink(
			'<a href="/wp-admin/comment.php?action=unapprovecomment&c=3&_wpnonce=abc" class="vim-u aria-button-if-js" data-wp-lists="dim:the-comment-list:comment-3">Unapprove</a>'
		);

		expect( href ).not.toContain( '_wp_http_referer' );
	} );
} );

describe( 'chromeless bridge: preserving openstation_chromeless on form submits', () => {
	function submitWith(
		html: string,
		submitterSelector?: string
	): HTMLFormElement {
		document.body.innerHTML = html;
		const form = document.querySelector( 'form' ) as HTMLFormElement;
		const submitter = submitterSelector
			? ( form.querySelector( submitterSelector ) as HTMLElement )
			: undefined;
		form.dispatchEvent(
			new SubmitEvent( 'submit', {
				bubbles: true,
				cancelable: true,
				submitter,
			} )
		);
		return form;
	}

	function chromelessInputs( form: HTMLFormElement ): NodeListOf< HTMLInputElement > {
		return form.querySelectorAll( 'input[name="openstation_chromeless"]' );
	}

	test( 'a GET form rewrites action and appends a hidden chromeless input', () => {
		// Theme/Plugin File Editor switchers submit over GET; browsers
		// discard `action`'s query string and send only form inputs.
		const form = submitWith(
			'<form action="theme-editor.php" method="get">' +
				'<select name="theme"><option value="twentytwentyfour" selected>TT4</option></select>' +
				'<input type="submit" name="Submit" value="Select">' +
				'</form>'
		);

		expect( form.getAttribute( 'action' ) ).toContain( 'openstation_chromeless=1' );
		expect( chromelessInputs( form ) ).toHaveLength( 1 );
		expect( chromelessInputs( form )[ 0 ].type ).toBe( 'hidden' );
		expect( chromelessInputs( form )[ 0 ].value ).toBe( '1' );
	} );

	test( 'a GET form whose action already has openstation_chromeless=1 still gets the hidden input', () => {
		const form = submitWith(
			'<form action="/wp-admin/plugin-editor.php?openstation_chromeless=1" method="get">' +
				'<select name="plugin"><option value="foo/foo.php" selected>Foo</option></select>' +
				'</form>'
		);

		expect( chromelessInputs( form ) ).toHaveLength( 1 );
		expect( chromelessInputs( form )[ 0 ].value ).toBe( '1' );
	} );

	test.each( [
		[ 'missing method', '<form action="edit.php"><input name="s"></form>' ],
		[ 'invalid method', '<form action="edit.php" method="invalid"><input name="s"></form>' ],
	] )( 'a form with %s defaults to GET and gets the hidden input', ( _label, html ) => {
		const form = submitWith( html );

		expect( form.getAttribute( 'action' ) ).toContain( 'openstation_chromeless=1' );
		expect( chromelessInputs( form ) ).toHaveLength( 1 );
	} );

	test( 'a POST form submitted via a button with formmethod="get" gets the hidden input', () => {
		const form = submitWith(
			'<form action="edit.php" method="post">' +
				'<button type="submit" formmethod="get" id="go">Go</button>' +
				'</form>',
			'#go'
		);

		expect( form.getAttribute( 'action' ) ).toContain( 'openstation_chromeless=1' );
		expect( chromelessInputs( form ) ).toHaveLength( 1 );
	} );

	test( 'a submitter with formaction rewrites formaction instead of form.action', () => {
		const form = submitWith(
			'<form action="edit.php" method="get">' +
				'<button type="submit" formaction="theme-editor.php" id="switch">Select</button>' +
				'</form>',
			'#switch'
		);
		const button = form.querySelector( '#switch' ) as HTMLButtonElement;

		expect( button.getAttribute( 'formaction' ) ).toContain( 'openstation_chromeless=1' );
		expect( form.getAttribute( 'action' ) ).toBe( 'edit.php' );
		expect( chromelessInputs( form ) ).toHaveLength( 1 );
	} );

	test( 'a POST form rewrites action without injecting a hidden input', () => {
		const form = submitWith(
			'<form action="options.php" method="post"><input name="blogname"></form>'
		);

		expect( form.getAttribute( 'action' ) ).toContain( 'openstation_chromeless=1' );
		expect( chromelessInputs( form ) ).toHaveLength( 0 );
	} );

	test( 'a dialog form does not inject a hidden input', () => {
		const form = submitWith(
			'<form action="edit.php" method="dialog"><button type="submit">Close</button></form>'
		);

		expect( chromelessInputs( form ) ).toHaveLength( 0 );
	} );

	test.each( [
		[ 'front-end URL', '<form action="/" method="get"><input name="s"></form>' ],
		[ 'cross-origin URL', '<form action="https://example.org/wp-admin/edit.php" method="get"></form>' ],
		[ 'network admin URL', '<form action="/wp-admin/network/plugins.php" method="get"></form>' ],
	] )( 'a GET form targeting a %s is left alone', ( _label, html ) => {
		const form = submitWith( html );

		expect( form.getAttribute( 'action' ) ).not.toContain( 'openstation_chromeless=1' );
		expect( chromelessInputs( form ) ).toHaveLength( 0 );
	} );

	test( 'submitting the same GET form twice does not duplicate the hidden input', () => {
		const form = submitWith(
			'<form action="theme-editor.php" method="get"><input name="theme" value="a"></form>'
		);
		form.dispatchEvent( new SubmitEvent( 'submit', { bubbles: true, cancelable: true } ) );

		expect( chromelessInputs( form ) ).toHaveLength( 1 );
	} );
} );

describe( 'chromeless bridge: which submits light the status ring', () => {
	/*
	 * The fetch + XHR wrappers miss the admin's most common save, a
	 * classic POST, which navigates. Getting that half back is easy to
	 * get wrong: a start with no end wedges the ring lit for the life
	 * of the window, so submits that will never navigate stay silent.
	 */
	test( 'a settings POST opens an activity the next document closes', () => {
		submitForm(
			'<form method="post" action="options.php"><input name="blogname"></form>'
		);

		expect( activityMessages() ).toEqual( [
			{ type: 'os-iframe-activity', phase: 'start', navigation: true },
		] );
	} );

	test( 'a bulk action reports, even over GET', () => {
		// `edit.php`, `upload.php` and `edit-comments.php` submit
		// their bulk actions over GET, on the same form as the search
		// box. Trashing twenty posts is a write however it travels.
		submitForm(
			'<form id="posts-filter" method="get">' +
				'<select name="action">' +
				'<option value="-1">Bulk actions</option>' +
				'<option value="trash" selected>Move to Trash</option>' +
				'</select></form>'
		);

		expect( activityMessages() ).toHaveLength( 1 );
	} );

	test( 'the Filter button is not a bulk action, whatever is selected', () => {
		// What core does: `current_action()` returns false outright
		// when `filter_action` is set.
		document.body.innerHTML =
			'<form id="posts-filter" method="get">' +
			'<select name="action">' +
			'<option value="trash" selected>Move to Trash</option>' +
			'</select>' +
			'<input type="submit" name="filter_action" value="Filter">' +
			'</form>';
		const form = document.querySelector( 'form' ) as HTMLFormElement;
		form.dispatchEvent(
			new SubmitEvent( 'submit', {
				bubbles: true,
				cancelable: true,
				submitter: document.querySelector(
					'[name="filter_action"]'
				) as HTMLElement,
			} )
		);

		expect( activityMessages() ).toHaveLength( 0 );
	} );

	test.each( [
		// The search box above every list table: nothing changed, so
		// nothing can have failed to change.
		[ 'a GET form is a read', '<form method="get" action="edit.php"><input name="s"></form>', undefined ],
		// The same form once a list table is on it, with the bulk
		// select left at its default.
		[
			'a GET form with no bulk action picked',
			'<form method="get"><select name="action"><option value="-1" selected>Bulk actions</option></select><input name="s"></form>',
			undefined,
		],
		// Aimed at another browsing context — this document stays put.
		[ 'a submit aimed elsewhere', '<form method="post" action="options.php" target="_blank"></form>', undefined ],
		// Handled in-page: it either fires its own XHR, which is
		// already instrumented, or does nothing at all.
		[
			'a submit a script handles itself',
			'<form method="post" action="options.php"></form>',
			( form: HTMLFormElement ) =>
				form.addEventListener( 'submit', ( e ) => e.preventDefault() ),
		],
	] )( '%s stays silent', ( _label, html, onForm ) => {
		submitForm( html as string, onForm as ( ( f: HTMLFormElement ) => void ) | undefined );

		expect( activityMessages() ).toHaveLength( 0 );
	} );
} );

describe( 'chromeless bridge: a form that opens a page keeps it in the window', () => {
	test.each( [
		[ 'options.php', 'http://localhost/wp-admin/options.php?openstation_chromeless=1' ],
		// No action posts to the page itself, which has the flag already.
		[ '', '' ],
		[ '/wp-admin/edit.php?openstation_chromeless=1', '/wp-admin/edit.php?openstation_chromeless=1' ],
		[ '/wp-login.php', '/wp-login.php' ],
		[ '/site2/wp-admin/options.php', '/site2/wp-admin/options.php' ],
		[ 'https://example.com/wp-admin/subscribe', 'https://example.com/wp-admin/subscribe' ],
	] )( 'action "%s" becomes "%s"', ( action, sentTo ) => {
		submitForm( `<form method="post" action="${ action }"></form>` );
		expect( document.querySelector( 'form' )!.getAttribute( 'action' ) ).toBe( sentTo );
	} );
} );

describe( 'chromeless bridge: a trash on its way to the server', () => {
	const listRow = ( link: string ): string =>
		'<form id="posts-filter" method="get"><table><tbody><tr id="post-1"><td>' +
		`<div class="row-actions">${ link }</div>` +
		'</td></tr></tbody></table></form>';

	test( 'a Trash row action dims its row, locks the list and lights the ring', () => {
		clickLink( listRow( '<a href="/wp-admin/post.php?post=1&action=trash&_wpnonce=abc">Trash</a>' ) );

		expect( document.querySelector( '#post-1' )?.classList.contains( 'os-list-row-pending' ) ).toBe( true );
		expect( document.querySelector( 'form' )?.classList.contains( 'os-list-pending' ) ).toBe( true );
		expect( activityMessages() ).toEqual( [
			{ type: 'os-iframe-activity', phase: 'start', navigation: true },
		] );
	} );

	test( 'a row action that opens a screen leaves the list alone', () => {
		clickLink( listRow( '<a href="/wp-admin/post.php?post=1&action=edit">Edit</a>' ) );

		expect( document.querySelector( '.os-list-row-pending, .os-list-pending' ) ).toBeNull();
		expect( activityMessages() ).toHaveLength( 0 );
	} );

	const bulkForm = ( action: string ): string =>
		'<form id="posts-filter" method="get">' +
		`<select name="action"><option value="${ action }" selected>${ action }</option></select>` +
		'<table><tbody>' +
		'<tr id="post-1"><th class="check-column"><input type="checkbox" name="post[]" value="1" checked></th></tr>' +
		'<tr id="post-2"><th class="check-column"><input type="checkbox" name="post[]" value="2"></th></tr>' +
		'</tbody></table></form>';

	test( 'a bulk Move to Trash dims the checked rows only', () => {
		submitForm( bulkForm( 'trash' ) );

		expect( document.querySelector( '#post-1' )?.classList.contains( 'os-list-row-pending' ) ).toBe( true );
		expect( document.querySelector( '#post-2' )?.classList.contains( 'os-list-row-pending' ) ).toBe( false );
		expect( document.querySelector( 'form' )?.classList.contains( 'os-list-pending' ) ).toBe( true );
	} );

	test( 'a plugin bulk action is not locked: it may answer with a download, not a page', () => {
		submitForm( bulkForm( 'export_csv' ) );

		expect( document.querySelector( '.os-list-row-pending, .os-list-pending' ) ).toBeNull();
	} );
} );

describe( 'chromeless bridge: a content-change broadcast', () => {
	test( 'refreshes the list it matches in place', async () => {
		const fetchMock = vi.fn(
			async () => new Response( '<div id="wpbody-content">Published</div>' )
		);
		vi.stubGlobal( 'fetch', fetchMock );
		document.body.innerHTML = '<div id="wpbody-content">Draft</div>';

		try {
			// What the shell posts to every window when a media item
			// changes somewhere else.
			window.dispatchEvent(
				new MessageEvent( 'message', {
					origin: window.location.origin,
					data: { type: 'os-broadcast', topic: 'os.attachment.changed', payload: {} },
				} )
			);

			await vi.waitFor( () =>
				expect( document.getElementById( 'wpbody-content' )?.textContent ).toBe( 'Published' )
			);
			expect( fetchMock ).toHaveBeenCalledWith( window.location.href, expect.anything() );
		} finally {
			vi.unstubAllGlobals();
		}
	} );

	test( 'keeps the form and the search box of the Plugins screen, which updates.js is bound to', async () => {
		const page = ( rows: string ) =>
			`<ul class="subsubsub">${ rows }</ul><input id="plugin-search-input"><form id="bulk-action-form">${ rows }</form>`;
		vi.stubGlobal( 'fetch', async () => new Response( `<div id="wpbody-content">${ page( 'Two' ) }</div>` ) );
		document.body.innerHTML = `<div id="wpbody-content">${ page( 'One' ) }</div>`;
		const form = document.getElementById( 'bulk-action-form' )!;
		const search = document.getElementById( 'plugin-search-input' )!;

		try {
			window.dispatchEvent(
				new MessageEvent( 'message', {
					origin: window.location.origin,
					data: { type: 'os-broadcast', topic: 'os.attachment.changed', payload: {} },
				} )
			);

			await vi.waitFor( () => expect( form.textContent ).toBe( 'Two' ) );
			expect( document.querySelector( '.subsubsub' )?.textContent ).toBe( 'Two' );
			expect( form.isConnected && search.isConnected ).toBe( true );
		} finally {
			vi.unstubAllGlobals();
		}
	} );
} );

describe( 'the head script for a bar that leaves room for the admin bar', () => {
	/** The script PHP prints, out of the strings PHP puts together. */
	const php = readFileSync( resolve( ROOT, 'includes/render/chromeless-bridge.php' ), 'utf8' );
	const script = [ ...php.matchAll( /^\t\$js +\.?= (['"])(.*)\1;$/gm ) ]
		.map( ( line ) => line[ 2 ] )
		.join( '' )
		.replace( "' . $config . '", JSON.stringify( { tops: [ '32px', '46px' ] } ) );
	const topOf = ( id: string ): string => document.getElementById( id )!.style.top;

	beforeEach( () => {
		vi.useFakeTimers();
		document.body.className = 'os-chromeless';
	} );

	afterEach( () => {
		vi.useRealTimers();
		document.body.className = '';
	} );

	test( 'moves it to the top, and nothing else', () => {
		document.body.innerHTML =
			'<div id="bar" style="position:fixed;top:32px"></div>' +
			'<div id="on-a-phone" style="position:sticky;top:46px"></div>' +
			'<div id="in-the-page" style="position:absolute;top:33px"></div>' +
			'<div id="static" style="top:32px"></div>';

		( 0, eval )( script );

		expect( [ 'bar', 'on-a-phone', 'in-the-page', 'static' ].map( topOf ) ).toEqual( [ '0px', '0px', '33px', '32px' ] );
	} );

	// A plugin's app paints its bar long after the page. Reading a style
	// while the user types makes the browser lay the page out again for
	// every letter, so that waits for a quiet moment.
	test( 'moves one that comes later, when the page is quiet', async () => {
		( 0, eval )( script );
		const read = vi.spyOn( window, 'getComputedStyle' );

		document.body.innerHTML = '<p>One letter</p>';
		document.querySelector( 'p' )!.append( ' more' );
		document.body.insertAdjacentHTML( 'beforeend', '<main><div id="late" style="position:fixed;top:32px"></div></main>' );
		await Promise.resolve();
		expect( read ).not.toHaveBeenCalled();

		vi.runAllTimers();
		expect( topOf( 'late' ) ).toBe( '0px' );
		read.mockRestore();
	} );

	test( 'does nothing outside a window', () => {
		document.body.className = '';
		document.body.innerHTML = '<div id="bar" style="position:fixed;top:32px"></div>';

		( 0, eval )( script );

		expect( topOf( 'bar' ) ).toBe( '32px' );
	} );
} );

describe( 'chromeless bridge: the Cmd+K forwarder', () => {
	/** Presses Cmd+K on the iframe Gutenberg re-dispatches keydowns from. */
	function pressCmdK( handledInCanvas: boolean ): void {
		document.body.innerHTML = '<iframe name="editor-canvas"></iframe>';
		const event = new KeyboardEvent( 'keydown', {
			key: 'k',
			metaKey: true,
			bubbles: true,
			cancelable: true,
		} );
		// The canvas clones a keydown its own handlers already claimed
		// with the flag set — the rich-text Add Link shortcut does.
		if ( handledInCanvas ) {
			event.preventDefault();
		}
		document.querySelector( 'iframe' )?.dispatchEvent( event );
	}

	function paletteMessages(): Array< Record< string, unknown > > {
		return posted.filter( ( m ) => m.type === 'os-palette-cycle' );
	}

	test( 'opens the shell palette when nothing in the page claimed it', () => {
		pressCmdK( false );
		expect( paletteMessages() ).toHaveLength( 1 );
	} );

	test( 'yields to the editor that already claimed it for Add Link', () => {
		pressCmdK( true );
		expect( paletteMessages() ).toHaveLength( 0 );
	} );
} );

describe( 'chromeless bridge: the window shortcuts', () => {
	/** Presses a key in an element that has the focus. */
	function pressIn( markup: string, init: KeyboardEventInit ): KeyboardEvent {
		document.body.innerHTML = markup;
		const target = document.body.querySelector< HTMLElement >( '*' )!;
		// jsdom does not have this property.
		Object.defineProperty( target, 'isContentEditable', { value: target.hasAttribute( 'contenteditable' ) } );
		target.focus();
		const event = new KeyboardEvent( 'keydown', { bubbles: true, cancelable: true, ...init } );
		target.dispatchEvent( event );
		return event;
	}
	const BACKTICK = { code: 'Backquote', key: '`' };

	test( 'a backtick goes to the next window, and with Shift to the one before', () => {
		expect( pressIn( '<button>Apply</button>', BACKTICK ).defaultPrevented ).toBe( true );
		pressIn( '<input type="checkbox">', { ...BACKTICK, shiftKey: true } );
		expect( posted ).toEqual( [
			{ type: 'os-window-switch', direction: 'next' },
			{ type: 'os-window-switch', direction: 'prev' },
		] );
	} );

	test.each( [
		'<input type="text">',
		'<input type="search">',
		'<textarea></textarea>',
		'<p contenteditable="true" tabindex="0"></p>',
		'<iframe tabindex="0"></iframe>',
	] )( 'a backtick typed in %s stays there', ( markup ) => {
		expect( pressIn( markup, BACKTICK ).defaultPrevented ).toBe( false );
		expect( posted ).toHaveLength( 0 );
	} );

	test( 'Ctrl+Alt+W closes all the windows, also while typing', () => {
		pressIn( '<textarea></textarea>', { code: 'KeyW', key: '∑', ctrlKey: true, altKey: true } );
		expect( posted ).toEqual( [ { type: 'os-window-close-all' } ] );
	} );

	test.each( [
		[ 'Ctrl+W', { code: 'KeyW', key: 'w', ctrlKey: true } ],
		[ 'Ctrl+Alt+Shift+W', { code: 'KeyW', key: 'W', ctrlKey: true, altKey: true, shiftKey: true } ],
		[ 'Ctrl+backtick', { ...BACKTICK, ctrlKey: true } ],
		[ 'Cmd+Shift+K', { key: 'K', metaKey: true, shiftKey: true } ],
		[ 'K', { key: 'k' } ],
	] )( '%s is not one of them', ( _name, init ) => {
		expect( pressIn( '<button>Apply</button>', init ).defaultPrevented ).toBe( false );
		expect( posted ).toHaveLength( 0 );
	} );
} );
