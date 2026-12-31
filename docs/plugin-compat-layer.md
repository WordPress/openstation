# Plugin compatibility layer

*Internals doc. Plugin authors usually don't need this — it's how OpenStation adapts third-party plugins whose CSS / menu data was written assuming classic admin chrome.*

## Why this exists

Chromeless iframes (`?openstation_chromeless=1`) hide the admin bar, sidebar menu, and wp-footer. Most admin pages render correctly without modification. **Some don't** — because the plugin authoring them hardcoded assumptions about classic admin geometry into their CSS or menu registration. We can't ship a fix upstream for every plugin in the directory; instead, we maintain a small, documented **compatibility layer** that adapts the chromeless render to common patterns.

This doc is the contract: what the layer does, why each piece is there, and how to add a new fix when a plugin surfaces a new shape we haven't handled.

## The three tiers

We try fixes in this order. Lower-numbered tiers cover broader plugin sets and have lower blast radius — only escalate when a tier above it can't reach the issue.

### Tier 1 — CSS variable rebinds

**File**: `assets/css/chromeless.css` (the rule near the top, scoped to `html.wp-toolbar:has( body.os-chromeless )`).

Core defines exactly two layout-related CSS custom properties on `<html>`:

```css
--wp-admin--admin-bar--height            /* 32px / 46px on small screens */
--wp-admin--admin-bar--position-offset   /* derived from above */
```

Plugins that reference these via `var()` (e.g., `top: var(--wp-admin--admin-bar--height)`) will resolve correctly inside chromeless because we rebind both to `0px`. **No JS, no runtime cost** — first-paint correct.

When this is enough: any plugin that uses `var(...)` instead of literal pixels.

When it isn't: plugins that compile literal pixel values into their CSS (SCSS interpolation, build-time constants).

### Tier 2 — Runtime offset neutralizer

**File**: `includes/render/chromeless-bridge.php` → `openstation_chromeless_offset_neutralizer_script()`.

Inline script injected at `admin_head` priority 1. Runs one full walk at `DOMContentLoaded` over every positioned element (`fixed | sticky | absolute`), overriding any `top` value matching the admin-bar offset set (defaults: `32px`, `46px`) to `0px !important`; a `MutationObserver` then corrects late-added nodes (React-mounted components, etc.) as they appear. A second full walk at `load` only runs as a fallback on browsers without `MutationObserver`.

Match is exact-pixel — we don't catch `top: 33px`. False positives are possible but unlikely; a plugin would have to use `32px` for an unrelated reason AND need that exact value to remain inside chromeless.

Filter to extend or narrow:

```php
add_filter( 'openstation_chromeless_admin_bar_top_values', function ( $values ) {
    $values[] = '50px'; // a11y theme that bumps admin-bar height
    return $values;
} );
```

When this is enough: plugins using literal pixel `top` values that match the admin-bar height set.

When it isn't: plugins whose offending value is on a different property (`width`, `left`, `padding-*`), uses an unusual literal (e.g., `top: 60px`), or whose layout breaks for a reason other than reserving admin-chrome space.

### Tier 3 — Targeted CSS overrides

**File**: `assets/css/chromeless.css` (the WC sections, search for `WooCommerce`).

When tiers 1 and 2 don't reach a specific layout bug, we ship a **scoped CSS override** that targets the offending plugin selector. Each override carries a docblock that:

1. Quotes the plugin's CSS rule we're countering, with the upstream filename.
2. Explains the geometry assumption that breaks under chromeless.
3. Justifies why this is the smallest fix possible.

Example shape (from the existing WC entry):

```css
/*
 * WooCommerce sidebar-reservation override.
 *
 * `.woocommerce-layout__header` is `position: fixed` with
 * `width: calc(100% - 160px)` (sidebar reservation, baked in
 * from SCSS). Inside chromeless we hide the sidebar, so the
 * header ends 160px short of the iframe right edge — and the
 * activity-panel wrapper, positioned relative to that fixed
 * header, leaks 160px of gray fill into the visible area.
 *
 * Reclaim the reservation: pin to full iframe width.
 */
.os-chromeless .woocommerce-layout__header {
    width: 100% !important;
}
```

When this is enough: any plugin with a self-contained layout breakage you can target by selector.

When it isn't: there is no when-it-isn't here. If a generic mechanism doesn't reach it, write a targeted override.

#### Core's own reservations count too

The tier exists for third-party CSS, but Core bakes in the same assumption in places, and the fix is the same shape.

**The metabox one-column breakpoint.** Core collapses every `#poststuff` two-column screen — the classic post editor, any CPT editor, a WooCommerce order — to one column at `max-width: 850px` (`wp-admin/css/edit.css`). That threshold is a viewport width measured with the 160px admin menu still in it: at 851px it leaves roughly 650px of content, less than the 763px two columns need, which is why Core's own two-column layout scrolls sideways just above its breakpoint. A chromeless iframe has no admin menu, so the same 851px carries 835px of content and stacks anyway — and because the classic editor grows to fit its text, a long post then pushes Publish, Categories, Tags and Featured image thousands of pixels below the fold. Reported from the field as the right column having "vanished".

The override re-applies the two-column rules between 796px and 850px — 763px of content, the 16px `#wpbody-content` gutter, and up to 17px for a classic scrollbar, which a media query does not subtract from the width it matches on. Below 796px two columns genuinely stop fitting and Core's single column is correct, so it stays. Attachments are excluded: `.post-type-attachment` has its own, wider, 1200px breakpoint in Core and needs the room.

The reservation is written flow-relative (`margin-inline-end`, `float: inline-end` behind a `float: right` fallback) because Core ships the mirrored values in a separate `edit-rtl.css` and `chromeless.css` has no RTL build.

**The classic editor's pinned right column.** `wp-admin/js/editor-expand.js` pins the right column and the editor toolbar while a long post scrolls, and it assumes three pieces of chrome a window does not show.

- **The footer.** On scroll-up, Core keeps the column above `$( '#wpfooter' ).offset().top`. The chromeless hide (`display: none`) makes that `0`, so the column moves above the page and Publish, Categories and Tags disappear. On classic two-column metabox screens, `chromeless.css` keeps `#wpfooter` laid out but invisible and zero-height, so Core measures the real bottom of the page. Every other window keeps `display: none`.
- **The admin bar.** `getHeights()` reads `$( '#wpadminbar' ).outerHeight()` with no `|| 0`, and a window has no admin bar. The `undefined` turns into `NaN`: the column jumps out of view when it leaves its top pin, and the editor toolbar never sticks to the top. `openstation_chromeless_admin_bar_placeholder()` (`includes/core/routing.php`) prints an empty, hidden, zero-height `#wpadminbar`, so Core measures `0`. It is part of the server's HTML because Core looks the element up as the script loads, and it is printed only where `editor-expand` is enqueued, because other scripts take the element's presence to mean there is an admin bar. It becomes inert if Core adds the `|| 0`.
- **The page heading.** Core pins the column 56px from the top, and puts it back in its normal place only when `#post-body` starts at least that far down the page. In wp-admin the admin bar and the heading guarantee that. In a window the editor starts at 10px, unless a notice pushes it down, so the column could stay too low at the top of the page, or above it with Publish out of reach. `openstation_chromeless_editor_top()` (`includes/core/routing.php`) makes `#post-body` report a top of at least 56px, so Core resets the column at the top of the page. It changes a measurement that Core uses only for this column, not the layout.

## The dock side: menu data adaptations

Some plugins register WordPress admin menu entries in shapes that our dock can't naively render. These adaptations live in `includes/core/payload.php` (`openstation_build_dock_items()`, `openstation_menu_item_url()`) and have PHPUnit coverage.

### Embedded query parameters in menu slugs

`add_submenu_page()` accepts a slug like `wc-admin&path=/customers` (slug + query string). Naive `rawurlencode()`-ing the whole string mangles the `&` to `%26` and breaks the consuming plugin's router.

**Fix**: `openstation_menu_item_url()` splits the slug on the first `&`, encodes only the page portion, and rebuilds the URL via `add_query_arg()` so each value is encoded once and `&` separators stay literal.

**Plugins this addresses**: every wc-admin React route (Customers, Analytics, Marketing, …); also Yoast SEO and other plugins that pack paths into menu slugs.

### Legacy file-path menu slugs (`vendor/file.php`)

Old-school plugins register their admin page with a file-path slug — `add_management_page( …, 'wp-sweep/admin.php' )` — instead of a plain slug. The slug contains `.php`, so a naive "does it look like an admin file?" test routes it to `admin_url( 'wp-sweep/admin.php' )`, a 404. WordPress actually serves the page at `tools.php?page=wp-sweep/admin.php` (the slug is a key in the `$_parent_pages` global, exactly like a plain plugin-page slug).

**Fix**: both URL resolvers — `openstation_menu_item_url()` (dock / window tabs) and `openstation_build_command_menu_map()` (command palette) — check `$_parent_pages` for the raw slug **before** the direct-file test. A registered slug goes through the canonical `menu_page_url()`-style resolution regardless of what characters it contains; only unregistered `.php` slugs are treated as real files under `wp-admin/`.

**Refinement**: the registered-page check alone over-matched. URL-style slugs — ACF's `add_menu_page( …, 'edit.php?post_type=acf-field-group' )` — *also* land in `$_parent_pages`, yet reference a real `wp-admin/` file; routing them through `admin.php?page=…` makes core's dispatcher die with "Cannot load edit.php?post_type=acf-field-group." The resolvers now apply the same tiebreaker classic admin's `menu-header.php` uses: `openstation_is_admin_file_slug()` strips the query portion and checks whether the remaining path exists under `wp-admin/`. A real admin file stays a direct link even when registered; a registered non-file slug (WP-Sweep) still resolves through its parent.

**Plugins this addresses**: WP-Sweep; any plugin still using the pre-3.0-era file-path registration style; ACF and any plugin registering URL-style menu slugs (`edit.php?post_type=…`).

### `esc_url_raw()` for JSON contexts

Dock URLs flow into the shell config as JSON, then end up assigned to `iframe.src` / `window.location.href`. Browsers do **not** decode `&#038;` HTML entities in those JS string contexts.

**Fix**: `openstation_menu_item_url()` returns `esc_url_raw()`-sanitized URLs, not `esc_url()`-sanitized. Same XSS-safe sanitization, no entity encoding.

### Parent menu URL fallthrough

Some plugins register a top-level menu with a stub callback whose actual landing page is the first submenu (`add_menu_page( …, 'woocommerce', null, … )` then `add_submenu_page( 'woocommerce', …, 'wc-admin', … )`). Classic admin's `wp-admin/menu-header.php` rewrites the parent's clickable link to the first submenu's URL. Hitting `?page=woocommerce` directly invokes the stub and 500s.

**Fix**: `openstation_build_dock_items()` mirrors this — if a parent menu has any visible submenu, the parent's effective URL is the first capability-passing submenu's URL. A menu that registered a self-link keeps its own URL instead, wherever in the list that link sits: it has a working page of its own, and the fallthrough is only for menus that don't.

**Plugins this addresses**: WooCommerce, historically Yoast SEO, several membership / LMS plugins.

### Admin menus that point at another host (WordPress.com)

A site can be hosted somewhere that extends the admin menu with links to its own control panel. WordPress.com is the case that surfaced this: My Home, Theme Showcase, Hosting and friends are `wordpress.com` URLs, and Jetpack also repoints Core entries — Appearance → Themes, Plugins → Add Plugin, Users → All Users — at their Calypso counterparts. None of them can load in a window; the remote origin refuses the frame. Routing them to a browser tab instead, which is what the shell used to do, takes the user out of the desktop on a click that looked like every other dock click.

**Fix**, all in `openstation_build_dock_items()`:

1. Any menu whose resolved URL is off-site is dropped. `openstation_menu_item_is_external()` is the classifier, and it is filterable.
2. A child of a menu a regular plugin registered (`pluginFile` non-null) is the exception — a docs or account link under a plugin's own menu is a normal thing to ship. It keeps its row, flagged `offSite`, which the constellation marks with an outbound glyph and the in-window tab strip skips.
3. Rows carrying `hide-if-js` are dropped, which is also what removes the duplicate submenus WordPress.com produced: Jetpack keeps the wp-admin original and marks it hidden rather than replacing it, so the dock was rendering both copies.
4. Except when that hidden row is the original of an off-site row we just dropped — then it takes the dropped row's place in the list, and the menu opens the wp-admin screen Core registered. This is what puts Themes, Add Plugin and All Users back.
5. Every menu URL those rules classify resolves through `openstation_menu_admin_url()`, never through `self_admin_url()`. That function's filter receives the path, and on the default WordPress.com interface wpcomsh uses it to answer `plugin-install.php` with the Calypso installer. Resolved through it, the original in rule 4 reads as off-site too and is dropped along with its replacement, leaving Plugins with no Add Plugin row.

**Icons**: `Base_Admin_Menu::override_svg_icons()` moves every SVG-data-URI menu icon into an inline stylesheet and sets `$menu[ $i ][6]` to `'none'`, which left Jetpack, MailPoet and every other plugin shipping vector art with a generic gear in the dock. `openstation_snapshot_menu_icons()` samples `$menu` at several points across `admin_menu` and records, write-once, the first real icon each slug wore; the builder falls back to it when the live value has been blanked. Sampling rather than parking one priority below the known rewriter is deliberate — registrations and rewrites both happen at arbitrary priorities, and the live value still wins whenever there is one, so a menu that genuinely changes its icon is unaffected.

Nothing here is WordPress.com-specific: the rules read the menu arrays, not the host. That cuts both ways, and rule 1 is the one to know about: a plugin that registers its **top-level** menu as a link to its own hosted service loses its dock tile on any site, where before it opened a browser tab. Children are the documented exception, top-level entries are not, because a tile that can never open a window is a tile that lies about what a dock click does.

### Empty submenu titles

Plugins (notably WooCommerce's `wc-addons` Extensions row) register `menu_title => null` to keep a page reachable while hiding the row from classic admin's left menu. Our dock would otherwise render an empty, label-less tab that visually duplicates a sibling entry.

**Fix**: `openstation_build_dock_items()` skips submenu entries whose cleaned title is empty / null / whitespace.

### Menu entries removed on `admin_head`

A second way to keep a page reachable while hiding its row: register it on `admin_menu`, then call `remove_submenu_page()` on `admin_head`. Removing it on `admin_menu` would blank the page's own heading, because Core reads the screen title from the submenu entry at the top of `admin-header.php`. Classic admin prints the menu after `admin_head`, so the row never shows there. The shell config is built on `admin_enqueue_scripts`, before `admin_head`, and the menu-refresh probe exits on `admin_init`. Both shipped the hidden rows to the dock, so a reload brought them back.

**Fix**: `openstation_resync_shell_dock_after_admin_head()` (`admin_head @ PHP_INT_MAX`) compares the menu signature with the one the config was built from. When they differ, it re-sends `dockItems` and `menuSig` through a `before` inline on the footer `openstation` handle, which still has not printed. The probe replays `admin_head` into a discarded buffer before it builds its payload, the same way it already replays `admin_enqueue_scripts`. The chromeless bridge on `plugins.php` and the other pages it covers runs on `admin_footer` and needs neither.

### Row links in the native Plugins window

A plugin that hides its settings page from the menu usually leaves its **Settings** link on its row in the Plugins screen, from `plugin_action_links` / `plugin_action_links_{$plugin_file}`. The native Plugins window reads `/wp/v2/plugins`, which carries no row links, so the page had no way in from there.

**Fix**: `apps/plugins/parts/action-links.php` answers `wp_ajax_openstation_plugins_action_links` with every plugin's row links. It runs both filters the way `WP_Plugins_List_Table::single_row()` does, seeded with Core's own actions for the row (`deactivate` for an active plugin, `activate` and `delete` otherwise), then drops Core's keys and keeps the http(s) links. It runs on admin-ajax rather than as a REST field because many plugins add the filter only behind `is_admin()`, which is false on a REST request. The window shows the links on each card, in the inspector and in the table's row menu. A link into this site's wp-admin opens as a window, through the same remap the dock uses; any other link opens in a browser tab. The window refetches when a plugin is installed, removed, activated or deactivated. **Test**: `tests/phpunit/tests/pluginsWindowActionLinks.php`.

### Row links in the native Posts and Pages windows

Plugins add their own verbs to a post's row on `edit.php` (Duplicate Post's **Clone** and **New Draft**, a page builder's **Edit with …**) through `page_row_actions` and `post_row_actions`. The native Posts and Pages windows read `/wp/v2/posts` and `/wp/v2/pages`, which carry no row actions, so those verbs had no way in from there.

**Fix**: `apps/posts/parts/row-actions.php` answers `wp_ajax_openstation_posts_row_actions` with the row links of the rows a window has loaded (at most 100 ids a request). For each post it runs the filter `WP_Posts_List_Table::handle_row_actions()` runs for the post's type, `page_row_actions` for a hierarchical type and `post_row_actions` otherwise, with Core's arguments `( $actions, $post )`, seeded with Core's own actions for the row: `edit` and `inline hide-if-no-js`, `trash` (or `untrash` and `delete` for a trashed post), and `view` (Preview for an unpublished post). It then drops Core's keys and keeps the http(s) links, through the same extraction the Plugins window uses (`openstation_plugins_window_links_from_actions()`). It runs on admin-ajax rather than as a REST field for the same reason: many plugins add the filter only behind `is_admin()`, which is false on a REST request.

The gate is the endpoint's own nonce (`desktop-mode-posts-row-actions`, kept fresh by the Heartbeat nonce refresh), then the gate of the window that asks (`openstation_pages_window_user_can_register()` for `mode=pages`, `openstation_posts_window_user_can_register()` otherwise), then `edit_post` on each id. `mode` names the asking window and does not limit which posts it may ask about: `edit_post` is the gate that decides, and an id the caller cannot edit is left out of the answer. A wp-admin link comes back with the post type's classic list as its `_wp_http_referer`, the page it sits on in `edit.php`, so an action that redirects to `wp_get_referer()` (Duplicate Post's Clone) returns to that list rather than to the desktop the window was opened from. A row link bound to JavaScript (a `#` or `javascript:` href, a button such as Quick Edit) opens nothing outside the list table and is dropped, not emulated.

Each row's `⋯` menu shows the links between the window's own entries (Edit, Quick edit in Pages, View, Move to trash or Restore), on the Page directory and Writing desk cards, in the details pane and at the end of the Details table's title cell. An entry is left out where the surface already has a button or link for it: the card's Edit button, the details pane's Open editor and View on site, and the table's title link, View link and Quick edit button. A link into this site's wp-admin opens as a window; any other link opens in a browser tab and is marked ` ↗`. A link that changes content and redirects (Clone) refreshes the list through the window's content watch.

The same request returns each row's labels: the "Bricks", "Elementor" or "WooCommerce Shop Page" a plugin puts beside the title on `edit.php` through `display_post_states`. For each post that passed the gates it runs Core's `get_post_states( $post )`, which applies the filter with Core's arguments `( $post_states, $post )`, and drops Core's own entries: the keys `protected`, `private`, `draft`, `pending`, `sticky`, `scheduled`, `page_on_front`, `page_for_posts` and `page_for_privacy_policy`, and the unkeyed "Customization Draft". The windows paint a row's status, Front page and Posts page with badges of their own, so those would show twice; Core's other states are left out on purpose, so a row shows only what a plugin added. Each label is decoded text, cleaned like a link label (tags stripped, entities decoded, trimmed), so it can hold a literal `<` and is always written as text, never as HTML; an empty, non-string or repeated label is dropped, and the rest keep the filter's order. The answer is `{ "<id>": { "links": [ { key, label, url, admin } ], "states": [ "Bricks" ] } }`, both keys present for an id in the answer, and an id with neither links nor labels absent. Labels follow the same `edit_post` gate as the links, so a row the caller cannot edit shows none, unlike `edit.php`, which lists them for every row it shows.

The labels show as neutral badges, in the plugin's own casing, after the window's own badges: in the Details table's title cell (before View, Quick edit and the `⋯` menu), on the Page directory and Writing desk cards (on a line of their own under the status, page role and id, so they read in full), and in the details pane (beside the status, above the title). They are not shown in the Pages atlas. A label wider than its line ends in an ellipsis with its full text on hover, and in a crowded table row the labels give way, down to their first few characters, before the row's own controls. **Test**: `tests/phpunit/tests/postsWindowRowActions.php`.

### Synthetic "Add Theme" tab on the Appearance window

Core does not register `theme-install.php` as a submenu of `themes.php` — classic admin only surfaces it through the in-page "Add Theme" `.page-title-action` button at the top of `themes.php`. Inside chromeless that button scrolls out of view on first paint (the focus-target heuristic on the visible theme grid steals the scroll position), leaving no entry point to the install flow.

**Fix**: `openstation_inject_appearance_tabs()` (in `includes/themes-tabs.php`) hooks `openstation_dock_item` and prepends `{ title: 'Add Theme', url: theme-install.php?browse=popular }` to the Appearance dock item's submenu when the current user has `install_themes`. An explicit per-page rule in `assets/css/chromeless.css` (`.os-chromeless.themes-php .wrap > .page-title-action { display: none; }`) hides the in-page button on `themes.php` — the tab is the canonical entry point. The generic de-duplication below can't cover this one, because the injected tab carries `?browse=popular` and the in-page button points at plain `theme-install.php`.

**Chromeless `browse=:sort` sanitization**: Core's Backbone router pattern `theme-install.php?browse=:sort` greedy-captures `&openstation_chromeless=1` as part of `:sort` (and when `openstation_chromeless=1` precedes `browse=` or is the sole query param, Backbone's root `theme-install.php` route passes the query string itself to `route:sort`), which breaks both the `query-themes` AJAX request (showing "No themes found. Try a different search.") and the active tab highlight. `openstation_theme_install_active_tab_script()` (in `includes/themes-tabs.php`) hooks `admin_enqueue_scripts` and uses `wp_add_inline_script( 'theme', ..., 'after' )` to wrap `wp.themes.view.Installer.prototype.sort()`, stripping `&...`, recovering `browse` via `URLSearchParams` whenever the value is empty or contains `=`, and defaulting to `'popular'` before Core calls `browse()` or highlights the active tab.

Resulting tab order: Appearance | Add Theme | Editor | Fonts | …

**Duplicate Header / Background tabs on classic themes**: Classic themes supporting `custom-header` or `custom-background` register both Customizer autofocus entries in `wp-admin/menu.php` and `add_theme_page()` fallbacks (`themes.php?page=custom-header` and `custom-background`) without a CSS class, which classic `wp-admin` hides via `.customize-support` CSS in `wp-admin/css/admin-menu.css`. `openstation_filter_appearance_customize_fallbacks()` (in `includes/themes-tabs.php`) hooks `openstation_dock_item` and drops each fallback entry when `current_user_can( 'customize' )` and the corresponding `current_theme_supports()` check pass.

The chromeless `themes.php` presentation also adapts Core's two native states without replacing its behavior. A single visible theme becomes a screenshot-led active-site workspace with its actions pinned beside the details, rather than Core's headerless inline Theme Details dialog. With multiple themes, the cards use a responsive library grid and Theme Details stays a closable modal sized to the iframe instead of reserving the classic admin sidebar gutter. The markup, actions, Backbone views, AJAX updates, and keyboard behavior remain Core-owned; the adaptation is page-scoped CSS plus a small orientation header emitted by `openstation_render_themes_workspace_intro()`.

### In-page "Add New" buttons that duplicate a window tab

**File**: `includes/render/chromeless-title-actions.php`.

WordPress renders a `.page-title-action` button beside the page `<h1>` on most list screens. Inside a window the same destination is usually already a tab in the submenu strip a few pixels above it, so the button is a second copy of a control the user is looking straight at.

**Fix**: on chromeless requests the module walks `$submenu[ $parent_file ]`, resolves each entry through `openstation_menu_item_url()`, and adds one inline rule per URL to the `os-chromeless` stylesheet:

```css
.os-chromeless .wrap .page-title-action[href="https://example.com/wp-admin/post-new.php"],
.os-chromeless .wrap .page-title-action[href="post-new.php"] {
    display: none;
}
```

Both spellings, because a CSS attribute selector compares the attribute's parsed value, which is entity-decoded but not resolved against the document URL: core writes the absolute URL, plenty of plugins hand-write the admin-relative one. Inline CSS rather than a DOM pass so the rule is in `<head>` before first paint (no button that appears and then vanishes) and the element stays in the DOM for the core scripts that toggle it.

**The button is matched at any depth inside `.wrap`.** Core renders it as a direct child of the wrap, but a plugin is free to re-parent it, and on a Jetpack site one does: the external-media package lifts core's "Add Media File" anchor into a `div.wpcom-media-library-action-buttons` of its own so it can append "Import Media" beside it, and Big Sky's image studio inserts "Generate Image" into the same box. A child combinator stops at that wrapper, so a Media window shows a row of buttons under a tab strip that already leads to the same places. Depth says nothing about where a button goes, so it is not part of the test.

**Matching is on the exact href**, and that is the entire design. What the rule does *not* hide:

| Screen | Button | Nearest tab | Result |
|---|---|---|---|
| `plugin-install.php` | Upload Plugin (`plugin-install.php?tab=upload`) | Add Plugin (`plugin-install.php`) | kept |
| WooCommerce Orders | Add order (`admin.php?page=wc-orders&action=new`) | Orders (`admin.php?page=wc-orders`) | kept |
| Any screen with no submenu strip | anything | — | kept |
| Plugin screens (`admin.php?page=…`) | anything | — | kept; core hasn't resolved `$parent_file` this early, so there are no URLs to match against |

A missed match leaves a redundant button on screen. A loose match takes away the user's only route to a page. An earlier attempt at this compared pathnames and treated everything else as equal, which is what swallowed Upload Plugin.

**In-page toggles are excluded by class**, because on those the href is not where the button goes — an in-page script preventDefaults the click and the href is only the no-JS fallback. Every selector carries `:not( .aria-button-if-js ):not( .upload-view-toggle )`:

- `aria-button-if-js` is core's own marker. On `upload.php` in grid mode it sits on "Add Media File", where media-grid.js expands a drop zone above the grid instead of leaving for `media-new.php`. The list-mode copy of that button carries no marker, so it *is* de-duplicated.
- `upload-view-toggle` is `plugin-install.php`'s "Upload Plugin", which plugin-install.js flips into "Browse Plugins" and back. Its href always points at the state it is *not* in, so on `?tab=upload` it reads `plugin-install.php` — byte-identical to the Add Plugin tab.

**Two ways the URL set can still disagree with the tab strip the shell renders**, both ending with a hidden button and no tab replacing it. Start here if that gets reported:

- `openstation_dock_item` can add or remove submenu entries, and `includes/themes-tabs.php` uses it in-tree. Firing that filter here would mean inventing a dock item to pass through it, so the module doesn't.
- A window whose URL matches no dock entry gets no tab strip at all, while `$parent_file` still resolves inside the iframe.

Sites that want the button hidden somewhere the rule deliberately doesn't reach can add their own via the `openstation_chromeless_styles` action.

**Test**: `tests/phpunit/tests/openStationChromelessTitleActions.php`.

### `plugin-install.php`'s Upload Plugin toggle

Core binds a bubble-phase handler to `.upload-view-toggle` that preventDefaults and opens the drop zone in place, above the plugin cards, with a second click closing it. It does **not** stamp `aria-button-if-js` on that anchor, so the chromeless bridge's capture-phase interceptor won the click and navigated to `?tab=upload` — a page that renders the uploader alone, with the cards gone and the toggle turned into a "Browse Plugins" link.

**Fix**: the interceptor yields clicks on `.upload-view-toggle`, except when the anchor's `.wrap` carries `plugin-install-tab-upload`. That is core's own condition ("when we're in this page, let the link behave like a link"), so on the upload page the href really is the navigation and the shell routes it normally. `theme-install.php`'s Upload Theme twin needs nothing: core renders that one as a `<button>`, which never reaches the link handler.

**Test**: `tests/vitest/chromeless-bridge-links.test.ts` — both directions, run against the emitted script in jsdom.

### Jetpack Stats and Blaze in-app links

Jetpack mounts its Stats (`admin.php?page=stats`) and Blaze (`?page=advertising`) dashboards into `<div id="wpcom">` and writes their in-app links root-relative, the way WordPress.com does: Referrers' **View all** is `/stats/day/referrers/<site>`. A delegated jQuery handler on `#wpcom` rewrites any href starting with `/<page slug>` into a `#!` route on the current screen. The bridge's capture-phase interceptor won the click, resolved the href against the site root, and opened the front end's 404 page as an external sub-tab.

**Fix**: `isJetpackAppRoute()` in `src/chromeless-bridge.js` yields exactly the links Jetpack's handler claims: inside `#wpcom`, with an href starting with `/` plus the screen's `page` arg. Any other link in those apps, such as a post permalink, still reaches the shell.

**Test**: `tests/vitest/chromeless-bridge-links.test.ts` — both directions, run against the emitted script in jsdom.

### WordPress.com / Jetpack notifications under a hidden admin bar

Jetpack's Notifications module, and the WordPress.com masterbar that shares its markup, put a bell in the admin bar: `#wp-admin-bar-notes`, whose `#wpnt-notes-unread-count` carries the unread state, and a panel (`#wpnt-notes-panel2`, or `-panel3` on the v3 opt-in) that Jetpack's own script fills with an iframe and toggles from a click on the bell. The shell hides the bar by default (`adminBarMode: 'hidden'`), so out of the box the bell, its count and its panel never showed, and the only way back to them was the whole bar.

**Fix**, while the mode is `hidden` and only on a site that registers the node:

1. `src/admin-bar-notes.ts` adds a **Notifications** dock tile (`os-notifications`, a `control` tile ahead of Site assistant, placeable in Preferences → Navigation). Its badge mirrors the bell's count, and a click clicks the bell, so the panel, the unread logic and the keyboard handling stay Jetpack's. In `static` and `dynamic` the bell is on the bar and the tile is removed; the mode is read off the `os-admin-bar-<mode>` body class, so it follows the `openstation_admin_bar_mode` filter, and a switch in Preferences lands without a reload.
2. `desktop.css` keeps the bar laid out instead of `display: none` on those sites, as `visibility: hidden` at zero height, and turns `visibility` back on for the panel alone. Hidden items take no pointer events and no focus, and a zero-height bar publishes no `--os-admin-bar-height`, so the rest of the desktop sees no bar. Third-party CSS or script that reads the bar's `display` sees `block` at zero height on those sites, not `none`. Fullscreen and solo still remove it.

Jetpack closes the panel on a press outside it, and a press on the tile is one. The tile therefore decides between opening and closing from the state the press found, and clicks the bell only after its own click has finished bubbling. A click inside a window's iframe never reaches the shell document, so it does not close the panel; that is true of the bell in `static` mode too. The node is looked up once, when the shell boots: Jetpack renders it server-side, and a bell added to the page later gets no tile.

**Test**: `tests/vitest/admin-bar-notes.test.ts`, against Jetpack's markup and a stand-in for its toggle.

### WooCommerce order row clicks

WooCommerce's `wc-orders.js` binds a delegated click handler to the body cells of the order list (`tbody td` and `tbody th`, minus `.check-column`), on both the legacy CPT table (`.post-type-shop_order .wp-list-table`, `edit.php?post_type=shop_order`) and the HPOS one (`.woocommerce_page_wc-orders .wp-list-table.orders`, `admin.php?page=wc-orders`). A click that lands on anything but a link, a button or a `.no-link` element (the date, the status badge, the total, the cell's padding) reads the row's `a.order-view` and runs `window.location = href`, so in classic admin the whole row acts as a link. Inside OpenStation that raw in-iframe navigation replaced the Orders list window in place, discarding the list.

**Fix**: `resolveOrderRowLink()` in `src/chromeless-bridge.js` claims those clicks first, in the capture phase. A click inside a body cell (`tbody td` / `tbody th`) of an order table resolves to the row's `a.order-view` and is routed through `os-iframe-admin-link`, so the order opens in its own window beside the list. It yields, and WooCommerce's own handling applies, when text is selected or the click lands on a control: `button`, `input`, `select`, `textarea`, `label`, `.check-column`, `.order-preview`, `.no-link` or `.wc_actions`. Header and footer cells are never claimed, so a click on a column title still sorts. Only a claimed row click calls `stopPropagation()` and `stopImmediatePropagation()`, which keeps WooCommerce's bubble-phase handler from navigating in place as well; ordinary link clicks still reach the page's own listeners.

The match also covers `table.wc-orders-list-table`, the class WooCommerce's HPOS list table gives every order type's list, so the list screens of other HPOS order types (an extension's, such as Subscriptions) get the same claim wherever their rows carry an `a.order-view` link, even though WooCommerce does not make those rows clickable.

**Test**: `tests/vitest/chromeless-bridge-links.test.ts`.

### Elementor 4's legacy menus

Elementor 4 keeps its old **Elementor** menu and the **Templates** menu registered for their URLs, under the new `elementor-home` menu, and hides both from the classic sidebar with CSS the dock can't see. **Fix**: `includes/compat/elementor.php` hides those two slugs through `openstation_dock_placement` once `elementor-home` exists. The same file prints the navigation ping in Elementor's editor head, which never fires `admin_head`. **Test**: `tests/phpunit/tests/openStationBuildDockItems.php`.

## The script side: dependency repairs

Some plugins / themes register block-editor scripts with incomplete `wp_enqueue_script()` dep arrays. When script load order accidentally resolves in their favor in classic admin, nobody notices; when our chromeless render shifts timing, the underlying bug surfaces and the plugin's React integration crashes before it can mount any UI.

We can't change the plugin's PHP, but `WP_Scripts::$registered` is a mutable in-memory map. Adding a missing dep onto an existing registration is idempotent, side-effect-free, and silently becomes a no-op the day the plugin ships a real fix upstream.

### Divi — `et-builder-gutenberg` dep order + cross-frame `et_gb` scope

**File**: `includes/compat/divi.php`.

Two problems sit on the same script registration. Both manifest as the same console error: `Uncaught TypeError: Cannot read properties of undefined (reading 'isCleanNewPost')` thrown from `gutenberg.js` at module-load time. Symptom for the user: no "Use Divi Builder" block on new posts, no Divi `PluginSidebar`, no toggle — Divi appears completely absent inside a desktop window.

**Problem 1 — missing deps.** Divi (both the Divi theme and the standalone Divi Builder plugin) registers `et-builder-gutenberg` with only `[ 'jquery', 'wp-hooks' ]` as deps. The bundle reads from `wp.data` at module-load time. Without `wp-data` and `wp-editor` declared as deps, WordPress doesn't guarantee `@wordpress/editor` (which registers the `core/editor` store) has run by the time Divi's bundle executes.

**Problem 2 — cross-frame `window.et_gb`.** Divi's bundle is webpack-built with `@wordpress/data` externalised to `window.et_gb.wp.data` — not `window.wp.data`. The inline script Divi adds (`before` the bundle) sets `window.et_gb` via this expression:

```js
window.et_gb = (window.top && window.top.Cypress && window.parent === window.top && window)
    || (window.top && window.top.Cypress && window.parent !== window.top && window.parent)
    || window.top   // ← falls through to here in our chromeless iframe
    || window;
```

In classic admin `window.top === window`, so `et_gb = window` and the bundle resolves `wp.data` against the page's own globals. Inside a chromeless iframe `window.top` is the desktop shell — a different document with no `wp.data` — so `et_gb.wp.data` is undefined and the bundle throws on first access.

**Fix**: `openstation_compat_divi_fix_gutenberg_deps()` hooks `enqueue_block_editor_assets` at priority 999 (after Divi's priority 4) and does two things:

1. Push `wp-data` + `wp-editor` onto Divi's existing registration's `deps`. The script loader then orders the bundle after `core/editor` registers.
2. *Only inside chromeless requests*, append an inline `before` script that re-assigns `window.et_gb = window;`. Multiple `wp_add_inline_script( …, 'before' )` calls concatenate in registration order, so ours runs after Divi's and wins. We scope this to chromeless because Divi's original `et_gb = window.top` is legitimate for top-level page loads and for the Cypress-iframe case.

**Plugins this addresses**: Divi theme (4.x and 5.x as of 5.5.2), Divi Builder plugin (same `et-builder-gutenberg` handle).

**Test**: `tests/phpunit/tests/diviCompat.php` — pins dep injection (`test_injects_missing_wp_editor_and_wp_data_deps`), the no-op-when-absent case (`test_no_op_when_divi_not_registered`), idempotence (`test_does_not_duplicate_deps_when_already_present`), the chromeless `et_gb` override (`test_chromeless_request_appends_et_gb_window_override`), and the classic-admin guard (`test_classic_request_does_not_append_et_gb_override`).

### Divi — Visual Builder `top_window` resolves to the desktop shell

**File**: `includes/compat/divi.php` (`openstation_compat_divi_vb_iframe_signal`).

A second class of cross-frame bug bites once Divi's Visual Builder launches inside our chromeless iframe (e.g., user clicks the "Use Divi Builder" block, the iframe navigates to `/?p=N&et_fb=1`, VB attempts to mount). The VB bundle imports a `top_window` helper from `frontend-builder/build/frame-helpers.js`. Its resolver, simplified:

```js
try { u = !!window.top.document && window.top; } catch ( _ ) { u = false; }
if ( u && u.__Cypress__ ) {                  // Cypress escape hatch
    top_window = ( window.parent === u ) ? window : window.parent;
    is_iframe  = ( window.parent !== u );
} else if ( u ) {
    top_window = u;                          // ← falls through here for us
    is_iframe  = ( u !== window.self );      // ← so is_iframe = true
}
window.ET_Builder = …({ Frames: { top: top_window } });
```

Inside our chromeless iframe `window.top` is the desktop shell — a same-origin document with no Divi globals, no `wp.data`, no REST nonce. VB then routes its REST roundtrips, state queries, and DOM ops through that shell window and waits forever. Symptom: the `et-fb-page-preloading` loader spins forever after clicking "Use Divi Builder".

**Fix part 1 — `__Cypress__` flag.** Hook `wp_head` priority 1 and, when the current request is front-end AND the current user has OpenStation enabled, emit a tiny inline script that sets `window.top.__Cypress__ = true`. That trips Divi's first branch; since `window.parent === window.top` for our single-level iframe, `top_window` resolves to `window` (the iframe itself) and `is_iframe` becomes `false`. The flag is idempotent (`OR`-with-existing) and reads nowhere else in the WP stack.

**Fix part 2 — preloader bridge (VB-top frame only).** Divi 5's VB architecture is 2 frames deep (`/?et_fb=1` hosts an inner `<iframe id="et-vb-app-frame" src="…&app_window=1">`). Inside OpenStation that becomes 3 frames: shell → chromeless iframe (VB-top) → inner app-frame. The cleanup in `visual-builder/build/root.js` runs inside the inner app-frame and does:

```js
e( document );
window.top && window.top !== window && window.top.document && e( window.top.document );
```

…where `e()` strips `et-fb-page-preloading` from `#et-fb-app` and `#et-fb-app-body-root`. In classic admin `window.top` IS the VB-top. In OpenStation `window.top` is the shell, which has no Divi elements — so the cleanup never reaches the visible preloader at the chromeless iframe level, and the loader spins forever.

We mirror the removal by watching the inner app-frame from the VB-top: a MutationObserver on the child iframe's document fires the local cleanup once the inner `#et-fb-app` loses the class. A 30s watchdog timeout strips the preloader even if the observer never fires. Detection is via the `app_window=1` query flag Divi sets on the inner iframe URL — present means we're the inner frame and skip the bridge; absent means we're the VB-top and emit it.

**Plugins this addresses**: Divi theme (frontend Visual Builder, `et_fb=1` activation flow) — applies to Divi 5.x with the two-frame VB architecture. Older 4.x Visual Builder uses a single frame; only Fix part 1 applies there.

**Tests**: `tests/phpunit/tests/diviCompat.php` — `test_vb_iframe_signal_emits_on_front_end_for_desktop_user`, `test_vb_iframe_signal_skips_admin_requests`, `test_vb_iframe_signal_skips_when_openstation_disabled`, `test_vb_top_frame_emits_preloader_bridge`, `test_inner_app_frame_skips_preloader_bridge`.

### Divi — hand the VB session off to a standalone browser tab

**File**: `includes/compat/divi.php` (`openstation_compat_divi_eject_iframe_patch` + `openstation_compat_divi_eject_parent_listener` + `openstation_compat_divi_is_active`).

Even with shims 1–3 above, Divi VB inside our three-level iframe nesting (shell → chromeless iframe → Divi's inner app-frame) is materially slower than running at top level — the browser de-prioritizes resource loading at each nesting depth, image-measurement scripts read 0 because `load` fires before `naturalWidth` settles, and the `et-fb-page-preloading` overlay sits up for many seconds while ~100 builder scripts parse on the throttled main thread. VB is a focus-mode editor that takes over the entire viewport anyway — the desktop metaphor doesn't add value while you're inside it.

**Strategy**: detect the user's *intent* to enter VB at the click layer, ask for explicit confirmation, then navigate the top tab to a classic-admin post-edit page so Divi can run in its native single-frame environment. Two clicks total to enter VB, but each is deliberate.

**Why click-by-text-content instead of patching navigation primitives**:

Earlier iterations tried to transparently intercept Divi's navigation — patching `Location.prototype.href`, intercepting `fetch` / `XHR`, watching iframe `load` events — and all of them failed in different ways. Divi captures `Location` references early in its bundle init, makes its REST save through a path our `fetch`/`XHR` wraps don't reach (it goes through `@wordpress/api-fetch` which bundles its own `fetch` reference), and the page-leave tears down our console before any diagnostic we add survives. The honest fix is to detect at a layer we *can* see — the click itself — and explicitly ask the user before doing anything irreversible.

Detection is by visible text content on the clicked element rather than by selector — Divi changes the button class across versions but the user-facing label has been stable for years. We match: `"Use Divi Builder"`, `"Use The Divi Builder"`, `"Edit With The Divi Builder"`, `"Edit With Divi"` (case-insensitive, trimmed). The "Use Default Editor" sibling button is not in the match set, so users can still keep editing in Gutenberg.

**Fix**:

1. **Iframe-side click handler** (`admin_head` priority 0, chromeless + Divi-active only). Installs a capture-phase `click` listener that walks up from `e.target` looking for a `BUTTON`, `A`, `INPUT`, or `SPAN` whose trimmed lowercase text matches the VB button set. On match: `preventDefault` + `stopPropagation` + `stopImmediatePropagation`, then `postMessage` to the parent shell with `{ type: 'os-divi-vb-handoff', url: window.location.href }`. The handler is also installed inside every reachable same-origin nested iframe (Gutenberg's editor canvas, etc.) — a `MutationObserver` on `document.documentElement` walks new iframes as they're added.

2. **Parent-shell listener** (`admin_footer` priority 1, non-chromeless + Divi-active only). Listens for `os-divi-vb-handoff` postMessages, checks `ev.origin === window.location.origin`, then reshapes the URL: strip `openstation_chromeless` (the iframe-only flag would keep us in chromeless render at top level), add `desktop_mode_classic=1` (consumed by `openstation_redirect_plain_admin_to_portal()` in `includes/portal.php`, whose classic-flag check skips the portal-redirect for this request). Then shows `wp.os.confirm()` with `hideCancel: true` + `dismissable: true` — a single "Open Divi in this tab" action plus an X to close. On confirm, sets `window.top.location.href` to the reshaped URL. On X-close or Escape, does nothing — the user stays where they were and can click the button again later to re-show the dialog.

3. **`openstation_compat_divi_is_active()`** — small helper that returns true for the Divi theme or the Divi Builder plugin. Both halves of the fix are gated on it so non-Divi sites pay nothing.

**Plugins this addresses**: Divi theme + Divi Builder plugin, every editing flow whose "Use Divi Builder" / "Edit With Divi" button text matches one of the patterns above — Gutenberg block placeholder, Classic Editor row action, admin-bar Edit-With-Divi link.

**Tests**: `tests/phpunit/tests/diviCompat.php` — `test_iframe_patch_emits_in_chromeless_for_divi`, `test_iframe_patch_skips_when_not_chromeless`, `test_iframe_patch_skips_without_divi`, `test_parent_listener_emits_on_shell_for_divi`, `test_parent_listener_skips_in_chromeless_request`, `test_parent_listener_skips_when_openstation_disabled`, `test_parent_listener_skips_without_divi`, `test_is_active_true_for_divi_theme`, `test_is_active_false_for_other_theme`. Vitest covers `os-confirm-dialog`'s `hideCancel` / `dismissable` props in `src/ui/components/os-confirm-dialog/os-confirm-dialog.test.ts`.

> **Note**: shims 1–3 remain in place. Shim 1 (deps fix) is needed so the Divi block actually *renders* with its "Use Divi Builder" button — that label is what the click handler matches on. Shims 2 (`__Cypress__`) and 3 (preloader bridge) remain as defense-in-depth for users who *don't* take the handoff and let VB load inside the iframe anyway (e.g., older Divi versions that don't show our match-text buttons, or third-party plugins that activate VB through an unintercepted path).

## The asset side: force-dequeue plugins (the asset guard)

**File**: `includes/render/asset-guard.php`.

A class of plugins force-dequeues every admin style and script that
isn't on their own allowlist when one of their screens renders, to
protect their (usually React-heavy) UI from foreign CSS. The
canonical example is **MailPoet's `ConflictResolver`**: on every
MailPoet page it strips all styles/scripts whose `src` doesn't match
its allowlist, hooked at `PHP_INT_MAX` on the enqueue hooks and
`PHP_INT_MIN` on the print hooks. Several "asset cleanup" plugins
ship the same pattern.

Inside a chromeless iframe that strips `os-chromeless` — the sidebar
menu and classic layout come back *inside the window* (the admin bar
stays gone, because its suppression is PHP-side; the visual split is
the tell for this bug class). On a shell page it would strip the
desktop's own CSS/JS wholesale.

No enqueue priority can win a war both sides fight with
`PHP_INT_MAX`, so the guard doesn't fight there. It snapshots every
queued handle served from the OpenStation plugin URL during
`admin_enqueue_scripts`, then re-asserts any that went missing via
Core's `print_styles_array` / `print_scripts_array` filters — which
run *inside* `WP_Dependencies::do_items()`, after every dequeue at
every priority has already had its say. Re-asserted styles land at
the end of the print list, i.e. after the stripper's own sheets in
the cascade — exactly where chromeless overrides want to be.

The guard never re-asserts assets that aren't ours: the stripper is
usually stripping for a reason, and undoing it wholesale would
recreate the conflicts it resolves. Our sheets are scoped to the
`os-chromeless` / `os-active` body classes, so re-asserting them
can't bleed into the host page's UI. Third-party chromeless
overrides can opt in via the `openstation_guarded_styles` /
`openstation_guarded_scripts` filters (see
[hooks-reference](./hooks-reference.md#openstation_guarded_styles--openstation_guarded_scripts--stable-filters)).

**Plugins this addresses**: MailPoet (all admin screens), and any
allowlist-based asset-cleanup plugin active on an admin page a
OpenStation user opens.

**Test**: `tests/phpunit/tests/assetGuard.php` — snapshot scoping and
idempotence, dependency-ordered re-assertion, done/present/unregistered
skips, the filter escape hatch, and the footer-pass-only rule for
scripts.

## The site-window side: WooCommerce

`includes/my-wordpress/integrations/woocommerce.php` plus the
`my-wordpress-woocommerce` bundle. Everything in both is inert unless
`class_exists( 'WooCommerce' )`, and the bundle is enqueued only for
users who can open the site window on a store — a site without
WooCommerce ships and runs none of it.

Three problems, each one a general shape worth recognising:

**The folder name didn't fit.** Group labels come from the plugin's
`Plugin Name` header, and "WooCommerce" wraps onto two lines in an
88px tile. The `openstation_my_wordpress_post_type_group` filter
relabels the folder to **Woo** and swaps the generic plugin dashicon
for WooCommerce's own mark. The mark is re-emitted with
`fill="currentColor"` rather than WooCommerce's hard-coded grey, so
`renderIcon()` masks it and the icon follows the desktop theme.
WooCommerce builds the same glyph inline in
`WC_Admin_Menus::admin_menu()` as a local variable, so there is nothing
to read at runtime.

**Orders were an empty folder.** `shop_order` is a registered
`show_ui` post type, so the generic pass gave it a section — but
WooCommerce's High-Performance Order Storage keeps orders in its own
tables, not `wp_posts`, so the `WP_Query` behind that section returns
nothing on any modern store. The integration registers its own Orders
section at filter priority 5, claiming `post_type => 'shop_order'` so
the generic pass skips it, pointed at
`desktop-mode/v1/woocommerce/orders`. That route reads through
`wc_get_orders()`, which is storage-agnostic — one code path serves
HPOS and legacy stores alike. The search is the exception: `s` finds
customers and items only with HPOS, so a legacy store is searched with
`wc_order_search()` and the ids go into the same query. Rows are shaped
like posts (`title.rendered`, `date`, `status`, `link`), so the
window's existing list, detail, and pagination fetchers consume them
unchanged.

**Refunds are not orders here.** `wc_get_orders()` answers with them
too, but a refund has no number and no screen of its own. The section
neither lists nor counts them, and asking for one by its id, as an
order or as an order's summary, answers `404`.

**Dates are the shop's.** Every date in these payloads is ISO 8601 in
the site's timezone, with its offset, and the panels print the day it
says. A merchant abroad reads the same day as in WooCommerce.

Order rows deliberately report `status: 'publish'`. The tile's status
ribbon only speaks `draft` / `pending` / `private` / `future`, and a
`wc-processing` value would paint a meaningless ribbon on every single
order. The real status is in the right pane.

**The right pane said nothing useful.** Products, orders and coupons
got the generic post preview — a title and some prose. The bundle
subscribes to
[`os.my-wordpress.preview-extras`](./javascript-reference.md#action--osmy-wordpresspreview-extras)
and paints merchant facts into the `header` slot: price / stock /
units sold for a product, total / customer / line items for an order,
validity / discount / usage for a coupon. It also subscribes to
[`os.my-wordpress.group-extras`](./javascript-reference.md#action--osmy-wordpressgroup-extras)
to show revenue this month, orders awaiting action, and out-of-stock
count on the Woo folder itself. Data comes from
`desktop-mode/v1/woocommerce/summary/<type>/<id>` and
`/woocommerce/store`, both read-only and capability-gated (`edit_post`
for products and coupons, the `shop_order` edit capability for orders
and store totals).

**Customers were a report, not a place.** WooCommerce ships two views
of the people who buy from a store and neither is somewhere you can
work: `users.php` is a role list that knows nothing about money, and
Analytics → Customers is a report you read and then leave. Neither one
opens next to the order it explains.

`includes/my-wordpress/integrations/woocommerce-customers.php` adds a
**Customers** section rendering through the built-in `user` entity kind
— avatar tiles, the dossier pane, the footprint route, the drag-out
seam — so a customer is a first-class desktop object. Rows carry an
`openstation_woo_customer` payload (lifetime spend, order count,
average order, first and last order, days since) that the bundle turns
into a money sub-line on the tile, a VIP / Lapsed corner ribbon, and a
Customer panel in the preview pane.

The whole section costs **one grouped query** over the order store,
cached for five minutes and flushed on any order change. Band
ordering, per-row facts and folder counts all read that one map, so a
page of customers fires no per-row order queries. See the
[Customers hooks](./hooks-reference.md#woocommerce-integration--experimental-filters)
for the bands and the thresholds behind them.

Because the field is registered on the core `user` REST resource
rather than only on our collection, the built-in **Users** section
gets the same decoration for free. That is the point: on a store,
"who is this person" and "what have they spent" are the same question.

Two seams had to exist for the pane to read right, and both are
generic. The built-in user dossier answers *"what has this person
written"* — post and page counts, a publishing sparkline, recent
posts — which for someone who came to buy a hat is four zeroes above
the figure you actually wanted;
[`os.my-wordpress.user-dossier-sections`](./javascript-reference.md#filter--osmy-wordpressuser-dossier-sections)
drops them. And "View activity footprint" opens a publishing-history
surface that for a customer is an empty screen;
[`os.my-wordpress.user-preview-actions`](./javascript-reference.md#filter--osmy-wordpressuser-preview-actions)
swaps it for **View their orders**, which opens the filtered orders
screen as its own window — beside the customer, not instead of them.

The panel paints into the `meta` slot rather than `header`: money
above an avatar reads as a label on the person, and you cannot tell
whose figure it is until you have scrolled past it to the name. Name
and face first, then the summary.

The tile marker is a small badge on the bottom edge of the avatar, the
way a status dot sits on a contact photo — not the `<os-ribbon>`
corner banner the Products grid uses, and not a line of text under the
name. A 45° banner across the artwork works on a product photo and is
vandalism on a face; a line of text crowds an 88px icon and pushes the
name down the grid. An icon is a face, a name, and at most one mark.
Everything else is one click away, where there is room to say it
properly.

**Double-clicking a customer opens the Customer window**
(`desktop-mode-woo-customer`, registered in
`woocommerce-customer-window.php`, rendered from the same integration
bundle): identity, the four numbers a merchant reads first, what they
buy most, their recent orders, and their addresses — each order
opening in its own window. It exists because both screens WordPress
offers instead are the wrong one: the activity footprint answers "what
has this person published", which for someone who came to buy a hat is
an empty page, and `user-edit.php` is a settings form.

The window is a retargeting singleton — its id is "the customer
window", and *which* customer is an open-time
[`params`](./javascript-reference.md#wposopenwindow-id-opts---stable)
value. Sections claim the double-click through
[`os.my-wordpress.user-activate`](./javascript-reference.md#filter--osmy-wordpressuser-activate);
only the Customers section does, so a person in the Users folder still
opens their footprint.

One trap worth naming, because it cost a real bug report: the panel's
links used to carry `target="_blank"`. In a browser tab that threw the
admin screen out of the shell entirely — and once OpenStation is
installed as a PWA, a `_blank` navigation to a same-origin admin URL
is inside the app's scope, so **clicking a product name relaunched the
whole app**. Panel links now keep a real `href` (middle-click and
"copy link" still work) and claim the plain click to open a desktop
window instead.

**An order was the most connected object in WordPress and the least
connected screen.** It names a customer, some products, maybe a coupon
— and every one of those is text. To go from an order to the product
it sold you go back to the catalogue and search for it.

`includes/my-wordpress/integrations/woocommerce-relations.php` wires
WooCommerce into the two relation surfaces the shell already has.
[`openstation_window_content_identity`](./hooks-reference.md#openstation_window_content_identity--experimental)
gives an order window an identity plus `links` refs to its customer
(`user`), its products (`product`) and its coupons (`shop_coupon`), so
opening any of those beside it draws a tie on the desktop.
[`openstation_window_related_entities`](./hooks-reference.md#openstation_window_related_entities--experimental)
fills the title bar's Related menu: the customer's profile, all their
orders, every line item, every coupon — each opening as its own window
rather than navigating away from what you were reading.

The menu runs **both directions**, which is the half WooCommerce never
had. An order names its products, so order → product was always
possible; the reverse — *is this selling, and to whom?* — is the
question a merchant actually asks, and the catalogue screen has no
answer at all. A **product** now lists its categories, tags, reviews,
variations, the recent orders containing it, the customers on those
orders, and the coupons that discount it. A **coupon** lists what it
is restricted to plus the orders that redeemed it and who redeemed
them — its usage count was a bare number with nothing behind it.

Those reverse lookups read `{$prefix}woocommerce_order_items` +
`woocommerce_order_itemmeta` directly, because no WooCommerce API
answers "orders containing product X" and walking orders to find one
would mean loading every order on the store. Those two tables are the
right index and are populated under **both** storages — HPOS moves
the order rows, not the line items. Coupon restrictions are a
comma-joined id string in postmeta, which no meta query can search
safely (`LIKE '%12%'` matches 112 and 121), so those rows are read and
split in PHP under a bounded scan.

Every group carries an explicit budget. The relations engine hard-caps
a window's `related` list at 64 items, and an unbudgeted group pushes
the trailing ones silently over — you'd lose the orders because a
product happened to carry thirty tags. Product worst case is 48,
coupon 58.

The **Reviews** item needed its own identity, and the reason is worth
remembering because it generalises: a tie needs **both** windows to
have one. Every other item in a product's Related menu drew a line
because its target already announces an identity (a term screen, a
post editor, a profile, an order). WooCommerce moved reviews off
`edit-comments.php` onto its own admin page
(`edit.php?post_type=product&page=product-reviews&product_id=N`), which
the built-in detection has no reason to know about — so the window
opened and sat there unconnected. It now announces
`{ type: 'reviews', id, root: { type: 'product', id } }`, rooted at
the product exactly as core's comments identity is rooted at its post.
The unfiltered all-reviews list stays identity-less, for the same
reason core leaves the unfiltered comments list alone: a window
showing everything belongs to nothing in particular.

**If you add a Related item and it opens but draws no line, that is
the thing to check first** — not the menu, the destination.

The Customer window hit the same wall from the other side, and it is
worth stating plainly because it catches every native window: **an
iframe window announces its identity for free, a native window never
does.** The chromeless bridge builds one from the real admin screen
and posts it up; a native window has no such screen, so nothing speaks
on its behalf and the engine simply doesn't know it exists. It calls
[`wp.os.relations.set()`](./javascript-reference.md#wposrelations--experimental) in
its render callback — before the summary fetch, since the identity is
already in the window's `params` and waiting a round trip would leave
it unconnected exactly while the user is looking at it next to the
order they came from.

It announces `type: 'user'` rather than a private `wc-customer` type,
which is the whole trick: that is what `user-edit.php` announces too,
so the Customer window and a profile window on the same person join
one group — and an order, whose identity links `user:<id>`, ties to
either.

**Following "Customer" from an order** used to land on the profile
editor, which is the wrong answer to the question being asked: from an
order, *customer* means "this is who bought it", not "change their
role". The Related menu can only express a destination as a URL, and
the only URL WordPress has for a person is `user-edit.php?user_id=N`
— so the item and the profile editor were competing for one address.
The `os_person_view=wc-customer` flag settles it: the shell's built-in
profile remap stands down on any person-URL carrying the marker, and
the WooCommerce remap claims it and opens the Customer window with
`params: { customerId }`. No registration-order race, and the profile
editor is still one item away in the same menu, unmarked. Buyer
entries on a product or a coupon carry the marker too. With the
integration bundle absent the marker is just an unused query arg and
the profile opens, which is the right fallback.

HPOS matters here twice over. It moves the order editor to
`admin.php?page=wc-orders&action=edit&id=N`, where the built-in
`post.php` detection can never see it — so under HPOS this file is the
only source of an order identity at all. Under legacy storage the
built-in detection does fire, but the identity arrives with no links:
an order has no `post_content`, so the hyperlink / media / term
extractor finds nothing.

The `user` half of that needed one built-in: `user-edit.php` and
`profile.php` now announce a `user` identity (see
`includes/window-links.php`), gated on `edit_user`. It is generic —
a post's author and a comment's writer point at the same root — and it
is what lets an order tie to a profile window opened from anywhere.

The integration talks to the site window only through the public
action contract — nothing in `apps/my-wordpress/` knows WooCommerce
exists (the client half is its own bundle, `src/plugins/my-wordpress-woocommerce/`). A third-party plugin would write exactly the same
code.

**Known gap:** the Customers grid is band-*ordered* (VIP first, then
lapsed, repeat, new, no-orders) but not band-*headed*. Banding chrome
lives in the post-kind list renderer; the user-kind renderer doesn't
have it yet. The order is right, the headings aren't there — the band
shows on the tile as a ribbon instead.

## Adding a new fix

Decision tree, in order:

1. **Does the plugin use `var(...)` to read an admin-chrome dimension?** → Tier 1 already covers it. Verify by inspecting the iframe's computed styles.
2. **Is the offending CSS rule a `top: <pixel>` on a positioned element, with an admin-bar-height pixel value?** → Tier 2 covers it. Verify the value is in the default set or extend via `openstation_chromeless_admin_bar_top_values`.
3. **Is the offending CSS rule selector-targetable and self-contained?** → Tier 3 — write a scoped CSS override in `chromeless.css`. Follow the docblock template above.
4. **Is the breakage in menu data, not CSS?** → Add a dock-side adaptation in `includes/core/payload.php` and a PHPUnit test under `tests/phpunit/tests/openStationBuildDockItems.php` (or `openStationMenuItemUrl.php` if it's a URL-builder issue).
5. **Is a block-editor script crashing at module load because of a missing `wp_enqueue_script()` dep?** → Add a registration-mutation shim under `includes/compat/<plugin>.php` and a PHPUnit test that pins the shape. Follow `includes/compat/divi.php` as the template.
6. **Is a plugin's content shaped wrong in the site window** — an empty folder, a useless preview, a label that doesn't fit? → Add an integration under `includes/my-wordpress/integrations/<plugin>.php`, gated on the plugin being active, and drive the UI through the site window's public filters and actions rather than special-casing the window's own code. `woocommerce.php` is the template.
7. **Is it none of the above?** Open an issue. Don't escalate to broad fixes (`overflow: hidden` on body, JS-rewriting stylesheets, etc.) without a discussion — those tend to break more than they fix.

## Test discipline

Every menu-data adaptation gets a PHPUnit test that pins the plugin scenario it addresses. Look at:

- `tests/phpunit/tests/openStationBuildDockItems.php` — `test_parent_url_falls_through_to_first_submenu_when_different`, `test_skips_submenu_items_with_empty_title`, etc.
- `tests/phpunit/tests/openStationMenuItemUrl.php` — `test_routes_slug_with_embedded_query_params`, `test_routes_slug_with_multiple_embedded_query_params`, etc.

CSS-tier fixes don't have automated tests — they're verified by reloading the relevant plugin's window and inspecting the result. Document the verification steps in the docblock.

## What we deliberately don't do

- **No `overflow-x: hidden` or `overflow: clip` on the iframe `<html>` / `<body>`**. Tempting but breaks `position: sticky`, `position: fixed` containing-block resolution, and creates scroll containers that interfere with editor pages.
- **No JS-rewriting of stylesheets at runtime**. Cross-origin issues, fragile, performance.
- **No removing elements from the DOM.** A plugin author can rely on a hidden `<div>` being present for measurements; removing it can break things in subtler ways than visibility / overflow.
- **No global `* { ... }` rules**. Specificity wars with plugin CSS, hard to reason about.

## Related

- [Hooks Reference — `openstation_chromeless_styles`](./hooks-reference.md#openstation_chromeless_styles--stable) — escape hatch for **plugin authors** to add iframe-side overrides for their own plugin (or a dependency) without us shipping it in the layer.
- [Hooks Reference — `openstation_chromeless_admin_bar_top_values`](./hooks-reference.md) — extend the runtime neutralizer's match set.
- [Architecture](./architecture.md) — how chromeless rendering fits into the bigger picture.
- [Examples — `chromeless-style-override`](./examples/chromeless-style-override.md) — plugin-author recipe for the same idea, scoped to the iframe of their own page.
