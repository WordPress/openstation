# Architecture

A high-level tour, mostly so hook reference + examples make sense.

## Layered layout (in progress)

The plugin is mid-way through a structural refactor that splits the
historical god-modules (`src/desktop.ts`, `includes/render.php`,
`includes/components.php`, `includes/helpers.php`) into layered
folders with explicit boundaries. Foundations have landed; the
heavy splits ship in subsequent phases. Until they do, the legacy
locations remain authoritative.

| Layer | Location | Status |
|---|---|---|
| `tsconfig` path aliases (`@core/*`, `@api/*`, `@protocol/*`, `@ui/*`, `@layout/*`, `@boot/*`, `@features/*`, `@window-system/*`) | `tsconfig.json` + `vite.config.js` + `vitest.config.ts` | Stable |
| Generic reactive registry + server-sync + REST client primitives. Every REST client whose failure reaches the user throws `RestError` from `api-client.ts` (the users-profile client and a few loaders that only flip a boolean error state still throw a fixed string) (status, `WP_Error` code, data, the server's message): the notes and desktop-files clients are `createFeatureClient()` with a console prefix and a conflict shape each, a `trackedFetch` caller uses `restErrorFromResponse()`, a caller that already parsed the body uses `restErrorFromBody()`. `src/core/rest-failure.ts` turns one into the sentence a toast or notice shows, and `toastRestFailure()` is the one way a failure becomes a toast: the server's own message for a refusal, a line of its own for offline, an expired session or an unreadable reply, the surface's generic line plus the status for a 5xx. | `src/core/{reactive-registry,server-sync,api-client,rest-failure}.ts` | Stable |
| PHP registry factory | `includes/core/registry-factory.php` | Stable |
| Bridge protocol (typed messages + guards + version) | `src/protocol/{window-messages,guards,version}.ts` | Stable |
| Public API barrel + deprecation alias helper | `src/api/{index,deprecated}.ts` | Stable |
| Boot decomposition — `origin.ts`, `geometry.ts`, `session.ts`, `session-saver.ts`, `tracked-fetch.ts`, `link-interceptor.ts`, `menu-refresh.ts`, `shell-lifecycle.ts`, plus `src/api/facade.ts` (`buildPublicApi` + `installPublicApi`) | `src/boot/*` + `src/api/facade.ts` | Stable — init() body still owns its own setup but the facade and 9 boot helpers are extracted |
| `src/window-system/` umbrella barrel re-exporting window/ + window-manager/ + window-chrome/ | `src/window-system/index.ts` | Stable — additive; legacy paths still resolve |
| `src/ui/core/tokens.ts` — typed `--os-ui-*` design-token namespace + `readToken` / `setToken` helpers | `src/ui/core/tokens.ts` | Stable |
| Window-system rename (`src/window/`, `src/window-manager/`, `src/window-chrome/` → `src/window-system/*`) | planned | Planned |
| `helpers.php` slicing — `core/{routing,payload,registry-factory}.php` | `includes/core/*.php` | Stable — helpers.php is a thin remainder (~260 LOC) |
| `components.php` slicing — 5 registries under `includes/registries/` (native-windows, window-tabs, icons, wallpapers, widgets) | `includes/registries/*.php` | Stable — components.php is a thin remainder (~400 LOC) |
| `render.php` slicing — 8 files under `includes/render/` (body-classes, assets, asset-guard, shell, chromeless-bridge, chromeless-title-actions, classic-link-interceptor, media-grid-query) | `includes/render/*.php` | Stable — render.php is a ~40-line umbrella |
| REST-route centralization under `includes/rest/`, `ai-copilot/search.php` split | planned | Planned |
| Heavy native windows rebuilt as App Framework apps (Posts, Pages, Users, User Edit, Plugins, Comments, Trash, WP Explorer, Code Blue, Station Home, Preferences) | `apps/<name>/` | Stable |
| Web-component base class (`Component`) + design-token catalogue | `src/ui/core/component.ts` (pre-existing) + `src/ui/core/tokens.ts` | Stable |
| Extension base library — `OpenStation_Extension_Window` / `OpenStation_Extension_Rest` PHP bases + `createExtensionWindow` TS helper | `extensions/base/` | Stable |
| Cross-bundle layout single-source-of-truth (`getCurrentLayout` / `subscribeLayout`) | `src/layout/` | Stable |
| Types package (`@openstation/types`) for plugin authors | `packages/openstation-types/` | Stable (in-tree; npm publish later) |
| REST route discoverability index | `includes/rest/README.md` | Stable |

Plugin authors should prefer the new locations when they exist;
re-exports keep old import paths working for the duration of the
current major line. Renames that have nowhere to forward to ship with
deprecation shims (PHP via `_doing_it_wrong`, JS via
`installDeprecatedAlias` from `@api/deprecated`) — no name in the
public surface disappears silently.

## The big picture

```
Browser tab
├── Parent shell  (wp-admin, desktop class on body)
│   ├── Admin bar            — classic WP toolbar + OpenStation toggle
│   ├── Dock                 — unified rail (core + plugin menus from $menu)
│   │                           placement (left / right / bottom) = desktop layout
│   ├── Desktop area         — wallpaper; hosts windows + desktop icons
│   │   ├── Window A         — <iframe src="edit.php?openstation_chromeless=1">
│   │   ├── Window B         — <iframe src="upload.php?openstation_chromeless=1">
│   │   └── Window C (native)— <div> with plugin-rendered content
│   └── Mio layer         — optional soft-body companion, above windows,
│                              below the dock (see docs/mio.md)
│
└── Each iframe renders a chromeless admin page
    — real WordPress request, stripped of wp-admin chrome
```

### Folders with no page of their own

Every other folder under `src/`, `includes/` and `apps/` is named where its feature is described. These are not:

| Folder | What it holds |
|---|---|
| `src/bug-report/` | The Bug Report window. It fills in a GitHub issue form and opens it, so the user reviews and submits it there. |
| `src/content-changes/` | Tells open windows that a post, comment or term changed somewhere else: another tab, another user, WP-CLI. It listens to the Heartbeat. |
| `src/dock-peek/` | The cards that fan out when you hover a dock tile that has open windows. |
| `src/dock-rail/` | The registry behind `wp.os.registerDockRailRenderer()`. |
| `src/effects/` | The registry behind `wp.os.registerUnfocusEffect()`, with the built-in `darken`. |
| `src/icon-canvas/` | The right-click menu that every window with a grid of icons shares. |
| `src/modules/` | Shared libraries, such as PixiJS, that a script asks for by name and that load once. |
| `src/related-entities/` | The Related button in a window's title bar. |
| `src/revisions/` | The View revisions entry in a window's menu. |
| `src/selection/` | Selecting several items in a grid, and which actions a mixed selection offers. Public as `wp.os.selection`. |
| `src/shell-overlays/` | The bundle with the toasts, the confirm dialog and the other components that load only when something triggers them. |
| `src/shell-tour/` | The tour that a user sees on their first boot. |
| `src/title-bar-buttons/` | The registry behind `wp.os.registerTitleBarButton()`. |
| `includes/station-home/` | The cards that plugins register for Station Home. |

## PHP flow (per request)

1. `admin_init` — the portal redirect sends a plain admin GET into the desktop: straight to the shell screen (`admin.php?page=openstation`, `includes/shell-screen.php`) with the URL as its `target` when the portal would only hand that URL back, through `/openstation/?target=…` otherwise. A URL carrying the frozen `desktop_mode_portal` flag is an alias and goes to the screen too. The screen itself, windows, solo boots and classic-flagged requests pass through. So does a sub-resource fetch: an `<img>`, a script or an XHR whose URL is an admin page (Jetpack's admin-bar sparkline is `admin.php?page=stats&noheader&proxy&chart=…`) carries a `Sec-Fetch-Mode` other than `navigate`, and gets the bytes it asked for rather than the shell.
2. `admin_body_class` — the `os-active` or `os-chromeless` class is appended so CSS and JS can key off it.
3. `admin_enqueue_scripts` — CSS and JS are registered on a per-mode basis (shell assets on the shell screen, chromeless overrides in iframes). `openstation_is_shell_request()` is the one predicate for "this request paints the shell".
4. `in_admin_header @ 5` — on the shell screen only, the shell markup is injected right after the admin bar (`<div id="os-shell">`). No other screen's scripts, render callback or HTML reach the shell document.
5. `admin_footer` — the chromeless bridge script is injected inside iframes so they can `postMessage` back to the shell.

Key server-side entry points:

| File | Purpose |
|---|---|
| `desktop-mode.php` | Plugin bootstrap — loads the `includes/` files. |
| `includes/helpers.php` | `openstation_is_enabled()`, the `openstation_rest_require_enabled()` REST gate, misc shared helpers (default wallpaper, registration errors). |
| `includes/core/routing.php` | Chromeless / classic request detection (`openstation_is_chromeless_request()`), admin-target allowlist, chromeless admin-bar suppression, redirect preservation. |
| `includes/core/payload.php` | Dock builder (`openstation_build_dock_items()`) plus menu / native-window payload assembly. |
| `includes/ajax.php` | `openstation_ajax_save()` — the `wp_ajax_save-openstation` endpoint. |
| `includes/admin-bar.php` | Toggle node + inline JS click handler. |
| `includes/assets.php` | Registers CSS/JS handles on `init`. |
| `includes/render.php` | Umbrella loader for `includes/render/` — body classes, asset enqueueing, shell markup, chromeless bridge, classic link interceptor, Media Library grid query cleanup. |
| `includes/portal.php` | Portal URL (`/openstation/`, with the pre-rebrand `/desktop-mode/` still accepted) and redirect rules. |
| `includes/shell-screen.php` | The shell screen (`admin.php?page=openstation`), `openstation_shell_url()`, the `openstation_is_shell_request()` predicate, the boot-target resolver and the `openstation_shell_dequeue_handles` filter. |
| `includes/session.php` | REST endpoints for saving/restoring the per-user window session. |

## Browser flow

1. `/wp-admin/...` loads → `admin_init` redirects into the desktop. For an ordinary admin URL the portal would resolve `?target=` straight back to the page being served, so the request goes straight to the shell screen, `admin.php?page=openstation&target=<original-url>&intent=1`, in one hop (route through `/openstation/` anyway with `openstation_skip_redundant_portal_forward`). It bounces through `/openstation/?target=<original-url>` **only** when the portal might land the user somewhere else: a network-admin or otherwise non-allowlisted path, or a URL carrying a query arg the portal would strip. A URL tagged with the frozen `desktop_mode_portal=1` flag — an old bookmark, a hand-built link — is an alias for the desktop and goes to the screen with that URL as its target.
2. `/openstation/` forwards to the shell screen: bare when there is no `target`, so the screen resolves the entry itself (the saved session's focused window, the default-window preference, the Dashboard); with `target=<admin path>&intent=1` when the redirect resolved from a user-supplied `target` (admin-bar link, bookmark, etc.). The portal answered to `/desktop-mode/` before the rebrand and still does, so bookmarks of that address keep working — it is an alias, not a second canonical URL: `openstation_portal_url()` always emits `/openstation/`. The screen re-validates `target` on read; `currentPage` is the result, and the booleans `fromPortal` / `fromPortalIntent` ride along in the shell config so the boot flow can distinguish "the screen picked this page" from "the user actually asked for it." Validation refuses two URLs that resolve but must not become a window: the shell screen itself (it would boot a second desktop in an iframe) and a `page`-less `admin.php` (core's bootstrap with nothing to dispatch to — 200 with an empty body). Either falls back to the entry resolver.
3. The shell screen renders the shell and nothing else: OpenStation's own assets plus Core's every-admin-page baseline, no host screen's scripts, render callback or hidden HTML (`openstation_shell_dequeue_handles` lets a site name globally-enqueued handles it never wants there). The entry window opens `currentPage` (Station Home through the Dashboard URL remap when the user has opted in via `stationHomeEnabled`, the classic Dashboard iframe otherwise; the user's saved focused window, the default-window preference, or the `target` URL take precedence), titled after its dock entry until the iframe reports its own title.
4. The shell's Vite-built TypeScript bundle (`desktop.js` in dev, `desktop.min.js` in prod) initializes:
   - Creates the `WindowManager`.
   - Creates the **layout dispatcher** which owns the dock(s) for the active `desktopLayout` (see [Desktop layout modes](#desktop-layout-modes)).
   - Restores the saved session (if one exists). Then `shouldAutoOpenCurrentPage()` (see `src/boot/auto-open.ts`) decides whether to ALSO open `currentPage`. The decision: open when `fromPortal=false` (direct nav) **or** `fromPortalIntent=true` (portal redirected here from a user-clicked link). Suppress on bare portal entries that landed via the default-window / session-focused fallback so a restored stack isn't disturbed.
   - Strips the consumed `target` / `intent` args from the address bar (`shellUrlWithoutBootArgs()` in `src/shell-url.ts`, one `history.replaceState()`), leaving the canonical `admin.php?page=openstation`. They are a one-shot boot instruction, already read server-side into `currentPage` / `fromPortalIntent`; left in the URL, every reload re-opens that page on top of the restored session. The URL is otherwise left alone — normalising it to `/openstation/` was tried and reverted, since that route costs a redirect, and an address-bar flash, on every reload.
   - Wires persistence — debounced `POST /wp-json/desktop-mode/v1/session`.
5. When a dock icon is clicked, the manager opens a window whose iframe `src` is the admin URL with `?openstation_chromeless=1` appended.
6. The iframe renders WordPress normally, but the chromeless stylesheet hides the admin bar, side menu, and wp-footer.
7. The iframe `postMessage`s its title, navigation, and screen-meta state up to the parent.

### When OpenStation stops being active underneath the shell

The server cannot announce this, because the next request no longer loads OpenStation. `src/plugin-presence.ts` detects it client side instead, in two halves.

Triggers are cheap and allowed to be wrong: an iframe loading on an admin path whose `<body>` lacks `os-chromeless` (catches deactivate and delete from the classic `plugins.php`, row and bulk), or a Heartbeat tick without the `desktop_mode_nonces` field (catches another tab or WP-CLI). Neither is conclusive, since `wp_die()` screens carry no `admin_body_class` and core skips `heartbeat_received` on a tick with no client data.

Confirmation is a `GET` of the `desktop-mode/v1` REST namespace index, needing neither nonce nor capability. Only a `404` carrying WordPress's own `rest_no_route` body evicts, because a bare 404 is also what a REST-hardening plugin or a firewall rule on `/wp-json` returns while OpenStation is perfectly healthy. A network error, a non-JSON body, or a shell config with no `restUrl` all leave the shell up. On a confirmed absence the shell toasts and navigates the top frame to `adminUrl` via `leaveForClassicAdmin()`, the same helper the native Plugins window's `reloadOutOfOpenStation()` uses.

The watcher stops pinging after three consecutive "still here" answers, and any proof the plugin is alive (a chromeless page, a tick carrying the field) resets that. The Heartbeat field is gated on `openstation_is_enabled()`, not on the plugin being loaded, so a user who turns OpenStation off in another tab would otherwise make every later tick a trigger forever.

State lives in a `createSharedStore` because this module compiles into both the main bundle and the lazy `window-system` one.

The Plugins app keeps its own faster path (the self-deactivate check in `apps/plugins/`), since it knows which plugin the user just acted on.

### The deactivation feedback dialog

Before OpenStation is deactivated, one optional question. Three surfaces show it and all three post to the same `POST /desktop-mode/v1/feedback/deactivation` route: the classic `plugins.php` (the primary surface, since the sites we most need to hear from never opened the shell), the same page in a chromeless window, and the native Plugins app, which lazy-loads the bundle before a self-deactivate (`askBeforeSelfDeactivate()` in `apps/plugins/parts/mutations.ts`). One plain-DOM renderer (`src/deactivation-feedback/`) serves all three, because the classic screen has no `<os-*>` kit.

The browser posts to the site and the site forwards to the intake (`includes/feedback/`): a small WordPress plugin on openstation.blog, the host the About tab already reads, which stores each submission in a table read from that site's wp-admin. Not browser-direct: ad blockers drop third-party telemetry hosts, the intake then sees the server's IP rather than the person's, and the payload is assembled in PHP where a host can filter it or turn the feature off. The forward is synchronous, three seconds at most, and best-effort — the plugin is about to be deactivated, so no cron callback of ours would ever run. Nothing is stored on the site. The payload has no site id and no URL hash; `readme.txt` lists every field, and the PHPUnit suite pins that list.

### Usage feedback

The deactivation dialog only hears from people on their way out; usage feedback asks the people who stayed. Once a user has had OpenStation on for seven whole days by the `openstation_enabled_at` stamp (`includes/first-run/stamps.php`), the shell config carries `usageFeedback`, and a few seconds after boot `src/usage-feedback/index.ts` loads the lazy `usage-feedback` bundle and shows a card in the bottom corner of the work area asking whether they have two minutes to say how it is going (`prompt.ts`). A card and not a dialog on purpose: it blocks nothing and takes no focus. It is not a toast either: it does not time out and has no close button, so it stays until the user picks "No thanks" or "Sure".

"Sure" swaps the card for the form (`form.ts`), an `<os-modal>` with three optional questions and an optional email field that starts empty, so feedback is anonymous unless its author decides otherwise. `POST /desktop-mode/v1/feedback/usage` forwards the answers to the intake's `usage` route the same way the deactivation answer travels, and marks the `usage-feedback` slug in the seen-intros registry in the same request; "No thanks" or leaving the form without sending marks it from the client. Once per user, whatever they answer. `includes/feedback/usage.php` owns the gate, the payload and the route; only an eligible user ever fetches the bundle.

## Navigation

Everything the shell can put in front of you — WordPress's admin menus, plugin menus, installed apps, OpenStation's own controls — is one flat list of **nav items**, and where each one shows up is a pure function of what it IS plus the user's preference. The model lives in `src/nav/`; `computeNav()` is the whole specification, and every surface renders what it returns.

### Kinds, regions, zones

A nav item has a **kind**, and the kind decides everything the user has not overridden:

| Kind | Where it comes from | Default |
|---|---|---|
| `core` | An admin menu WordPress registered (`openstation_is_core_menu_slug()`) | a rail |
| `plugin` | An admin menu a plugin registered | a rail |
| `app` | `openstation_register_icon()`, or a native window's launcher | the desktop |
| `control` | OpenStation's own affordances: Mio, Workspaces, System, Trash, Exit | a rail |

Placement is stored as a subset of two **regions**, never as a rail name: `'rail' | 'desktop' | 'both' | 'hidden'`. Which physical rail `'rail'` resolves to is one line (`railFor()` in `src/nav/defaults.ts`): the sidebar for a `core` menu while the split layout is on, the dock for everything else. That indirection is why switching layouts is a re-render rather than a data migration, and why OpenStation Preferences can offer four options rather than five while still naming the rail the user is actually looking at.

**Zones** are runs of tiles on a rail with a divider between each adjacent pair, and zone membership is derived from the kind — `core`, `apps` (plugin menus, app launchers, and running windows with no home), `controls`. Because nothing stores a zone, a tile cannot be dragged into another one: there is no value a drag could write. Ordering within a zone comes from one flat `navOrder` list that spans every zone, so a core menu keeps the position the user dragged it to when a layout switch moves it between the dock and the sidebar.

**A running window always has a tile.** Any item whose window is open but which the navigation puts on neither rail gets a transient tile in the dock's apps zone — the dock, never the sidebar, which is a menu rather than a taskbar. It arrives with the window and leaves with it, and its right-click menu offers "Keep in dock" instead of "Hide from dock". Without this, sending an app to the wallpaper would make its open window unswitchable with nowhere to minimize into, while every other window kept a tile.

The same rule covers a window nothing on a rail answers for at all: `computeNav` synthesizes a tile from the window itself (`transient: true` — no placement to store, no row in Preferences, no context menu).

Two exclusions keep that from producing tiles the rail already has. **Admin pages** never get one: an iframe window is reachable through the menu it belongs to, whose tile lights up for its child pages and whose hover peek fans out every instance, so the post editor does not grow a second tile beside Posts. And **a tile with a submenu answers for whatever its rows open** (`NavItem.answersFor`, collected from each row's `windowId`): the System tile carries OpenStation Preferences, so opening Preferences lights that tile instead of minting a gear beside it. A launcher of its own always wins over a tile standing in for one.

**One thing registered twice is still one thing.** `openstation_register_icon()` and `openstation_register_window()` are orthogonal and an app may legitimately use both, so `buildNavItems()` collapses them by id (and by the window an icon names) into a single item with a single default. Before the navigation model each surface asked its own registration where an item lived, and for Games — a native window with a dock tile *and* a desktop icon — they answered differently until the user picked a value explicitly: Preferences said "On the desktop" while the dock painted a tile anyway.

### Hidden by role

An administrator can hide any item the Navigation page lists for a role (Preferences → Navigation → Navigation by role; stored by `includes/role-navigation.php`). The rule is applied before `computeNav()`, in two places, because the items come from two places:

- **Admin menus, on the server.** An `openstation_dock_items` callback at priority 100 drops them, so a later callback has the last word. The shell never filters an item with a `menu` source again.
- **Apps and controls, in the shell.** They are registered in the browser, so their hidden ids travel in the boot config as `roleHiddenNav`, and the dispatcher's `recompute()` drops them with `withoutRoleHidden()` right after `buildNavItems()`. Every surface that reads the navigation loses them at once. Hidden admin menus are never in `roleHiddenNav`: an id can name a plugin or post type the user has no access to. The administrator's shell says which kind an item is when it saves (`shell` on the `role-menu` action), because the server cannot list the tiles JavaScript registers.

It hides launchers and blocks nothing. Exit OpenStation is `locked` and always stays. Nothing is unregistered, so an open window of a hidden app keeps its tile like any other running window. The rule never writes the person's own `navPlacement` and `navOrder`, so an item that is switched back on returns to the surfaces they had it on. Its position can differ: dragging a tile saves the order of the tiles on screen, so a person who reorders the dock while an item is hidden can find it in another place.

Two side effects to know about:

- **A workspace does not open a hidden item.** `resolveLaunches()` looks its launch list up in `getNavItems()` and skips an entry that matches nothing, as it does for an app that is not installed.
- **A desktop folder keeps it.** The files-layer sync only handles the top level of the desktop, so an app icon the person moved into a desktop folder stays there and still opens. "Hidden" in a person's own Navigation settings has the same limit.

The files layer needs the removed items too. The server hydrates a placement for every registered icon, and `syncDesktopShortcuts()` only pulls out the icons it is told about, so `src/desktop.ts` passes it `getNavItems()` plus the dispatcher's internal `getRoleHiddenNavItems()`.

### Preferences

Two per-user fields inside the OpenStation Preferences blob, REST-synced to user meta:

- `navPlacement` — `Record< id, 'rail' | 'desktop' | 'both' | 'hidden' >`. Written sparsely: a newly-activated plugin's menu takes its kind's default with no write and no reconciliation pass.
- `navOrder` — a flat ordered id list. Unlisted ids render after the listed ones in registration order; unknown ids survive the round-trip so a reactivated plugin lands back where the user had it.

Users who arranged their shell before this model keep that arrangement: `openstation_sanitize_os_settings()` reads the pre-navigation `itemVisibility` / `dockOrder` fields when the new ones are absent and writes them back on the next save. The only value that moves is `'dock'` → `'rail'`. See [`migration-navigation.md`](./migration-navigation.md).

## Desktop layout modes

OpenStation Preferences → Appearance lets the user pick **Unified** or **Split**. The shell root reflects the choice in `data-os-layout`; the layout dispatcher (`src/desktop-layout.ts`) owns every rail instance, tearing down and rebuilding when the user switches.

| Mode | Dock (`wp.os.dock`) | Sidebar (`wp.os.sideDock`) |
|---|---|---|
| **Unified** *(default)* | All three zones: WordPress menus, apps, controls | — *(no sidebar)* |
| **Classic** (shown as "Split") | Apps and controls | WordPress's admin menus, and nothing else |

The dispatcher itself decides nothing about placement. It collects the four registration paths into nav items, calls `computeNav()`, and pushes the answer to each rail through one write path — `DockRailController.setZones()`, or `replaceItems` + `appendSystemItem` for renderers written before zones existed. Rails mount empty and are filled on the same turn, so a renderer only ever learns its contents from one place.

**The dividers.** Between each pair of adjacent non-empty zones. The one before the controls is the rail's structural line, because it is the only boundary where behaviour changes: before it a tile opens something, after it a tile acts on the desktop or on the station. The core→apps boundary is provenance rather than behaviour and is drawn quietly. The two read through `--os-dock-divider` and `--os-dock-divider-soft`. A split-layout dock has an empty core zone and so opens with apps rather than with a lonely separator.

**The constellation** (`src/dock-constellation/`) is the flyout a menu tile fans out on hover, carrying the menu's own page, its live windows, one row per submenu entry, and a new-window row. It serves every rail in every layout and fans away from whichever edge the rail is parked on, reading the direction off that rail's `data-os-dock-placement`. `dock-peek` stands down for menu tiles wherever a constellation is mounted (the shared predicate lives in `src/dock-constellation/active.ts`) so the two hover surfaces never stack; system tiles keep the peek everywhere.

**The way out is drawn differently.** The `os-exit` tile leaves the desktop rather than opening something closeable, and with the admin bar hidden by default it is the only route back to classic admin. It is the one item marked `locked`: not movable, not hideable, not draggable, and absent from the Navigation preferences list. `dock.css` gives it `order: 1` (always last, whatever order plugin-owned launchers sync in), its own wider gap, a ring instead of a filled plate, and a hover that leans toward the edge it leads to instead of lifting toward the pointer. The rules key on `[data-system-id="os-exit"]`, the same idiom the Recycle Bin badge uses; `tests/vitest/dock-exit-tile.test.ts` pins that attribute.

**Dock placement.** Unified sits on the edge named by the `dockPlacement` preference (`bottom` — the default — `left`, or `right`), reflected on each rail as `data-os-dock-placement`. Classic ignores it, and `primaryOrientation()` in the dispatcher is the one place that decides so: its sidebar already owns the left edge, and honouring the pick would stack both rails on one side. OpenStation Preferences paints the Dock position control inside the Unified card, the one offered layout that reads it, and paints Dock size under both cards, since both have a dock to size. The pick is remembered while Classic is worn and applies again the moment the user returns to Unified. Moving the dock is a full rebuild (placement reaches a renderer through `mount()`), and fires `os-layout-changed` for the same reason a layout switch does.

Both values are user meta (`desktopLayout` and `dockPlacement` inside the OpenStation Preferences JSON blob, REST-synced via the existing `/wp-json/desktop-mode/v1/os-settings` endpoint).

Listen for `os-layout-changed` on `document` to react to a switch in plugin code — the event detail carries the new `layout` and `placement` strings plus current `primary`/`side` `Dock` references.

**The work area.** A side dock is a flex sibling of `#os-area`, so the area is already narrower for it; the bottom dock is a pill that floats *over* the area's lower band. Every surface that places content used to reserve that band on its own guess (an 80px padding, a 100px canvas margin, nothing at all), so `src/work-area/index.ts` now measures the area and every `.os-dock` in the shell body, works out which bands the chrome overlays, and publishes one rectangle: as `--os-work-area-inset-*` custom properties on `#os-shell` for stylesheets, as `wp.os.workArea` for scripts, and as the `os-work-area-changed` event once per actual change. Every default placement reads it — window open and restore, cascade and tile, the widget clamp, the icon grid, sticky notes, the graphs' Fit — and maximize and snap use the same safe area, reflowing on dock size, placement and behavior changes. Fullscreen and deliberate manual placement still use the whole desktop. Only chrome that floats over the area claims a band; the admin bar needs no case (the shell already starts below it — below its *measured* bottom edge, `--os-admin-bar-height` from `src/admin-bar-height.ts`, rather than Core's 32px token, so a host that makes the bar taller or pushes it down cannot paint it over the title bars), and a rail set to the **Dynamic** behavior (Preferences → Appearance → Desktop layout, Dock behavior and, in Split, Sidebar behavior; `data-os-dock-behavior` on the rail, `src/dock-behavior.ts` for the edge reveal) folds into a thin indicator line at its edge and claims nothing either. Details in [`javascript-reference.md`](./javascript-reference.md#workarea--experimental).

## Dock customization — two registries

Layered on top of the layout dispatcher: two orthogonal extensibility registries plugin authors can use to customize the dock without forking the renderer. Each registry is opt-in; the shipped baseline works unchanged when no plugins register.

| Registry | Surface | When to reach for it |
|---|---|---|
| **Decoration hooks** | Render-pipeline filters and actions fired by the default rail renderer — `tile-class`, `tile-element`, `tile-rendered`, `tile-tooltip`, `before-render`, `after-render`. | Animations, classNames, wrappers, custom tooltips. Composable across plugins; plugin authors don't have to replace the rail. |
| **Dock rail renderer** | `wp.os.registerDockRailRenderer( { id, label, mount } )` — owns the entire rail. | Circular ring, Stage-Manager stack, floating cluster. The default ships the icon-strip backed by the `Dock` class. |

How they plug in:

- **Default rail renderer** wraps the existing `Dock` class. The layout dispatcher calls `renderer.mount({ container, items, openItem, openSubmenuPick, openSystemItem, ... })` which constructs a `Dock` and returns a controller. Every downstream update goes through the controller — `setZones()` for the rail's contents, plus badge and attention calls.
- **Custom rail renderers** receive the same `mount-deps` shape and return their own controller. The `openItem` / `openSubmenuPick` / `openSystemItem` callbacks are the routing surface — renderers SHOULD use them rather than reaching for `windowManager` directly so they stay compatible with future shell features (multi-instance, session restore, per-window theming).
- **Decoration hooks** are emitted from inside the default rail renderer. Custom rail renderers SHOULD emit equivalent hooks at equivalent points so plugins that decorate through the hook surface keep working when the user picks a different renderer. The shell can't enforce this — the hook calls are `applyFilters` / `doAction` calls a renderer chooses to make. Helpers (`wp.os.applyTileClasses` / `applyTileElement` / `applyTileTooltip` / `dispatchTileRendered`) make it a one-liner per phase.

Robustness guarantees:

- Every rail-renderer `mount()` runs inside try/catch. A throwing renderer logs via `HOOKS.SHELL_ERROR` and the dispatcher falls back to the built-in `'default'` for that rail.
- `apiVersion: 1` is enforced at registration so an out-of-date plugin can't stand on a load-bearing bug; an unsupported version throws.
- Owner-tagged registrations sweep on plugin deactivation: every renderer whose `owner` is the plugin's script handle leaves the registry; if the user had one of them active, the dispatcher rebuilds with the shipped baseline. When the plugin is activated again, its renderers and the user's pick come back. No reload required.
- `wp.os.dock` and `wp.os.sideDock` continue to return the underlying `Dock` instance when the default renderer is active (Symbol-keyed escape hatch). With a custom renderer active, both return `null` — plugin authors who need renderer-agnostic access reach for `windowManager` / `activity` / hooks instead.

Persistence:

- `dockRailRenderer` lives on `OsSettingsState` (REST-synced to user meta via `/wp-json/desktop-mode/v1/os-settings`). The field takes any `sanitize_key()`-clean string; the JS-side registry resolves at use time and falls back to `'default'` when the named renderer is missing (plugin deactivated, typo). No server-side allow-list — renderers register from JS at runtime.
- `unfocusEffect` lives on `OsSettingsState` the same way (default `'darken'`, `'none'` disables). The value is an unfocus-effect registry id or `'none'`; it is lower-cased and stripped to `[a-z0-9_/-]` server-side (slashes preserved so `vendor/sub-id` round-trips — unlike `sanitize_key()`). The engine resolves it at use time and treats an unknown id as "no effect". Plugin effects register from JS at runtime; PHP opt-in via `openstation_register_unfocus_effect_script()` adds the `serverUnfocusEffectScripts` payload entry so a plugin's effect surfaces in OpenStation Preferences → Effects without an F5.
- `windowReveal` follows the same pattern (default `'none'` — reveals are opt-in), and drives the transition that uncovers a window's content once it finishes loading. The shell paints an opaque surface (`.os-window__reveal`) into the window body at construction and on every subsequent loading edge, then animates its `clip-path` away on `WINDOW_CONTENT_LOADED`. The surface is a sibling of the `<iframe>`, so clipping never touches the framed document, the content's compositing layer, or its hit-testing; native windows take the identical path. Shapes come from `src/reveals/shapes.ts`, which guarantees interpolable `from`/`to` pairs (same shape function, constant vertex count, holes made by reverse winding rather than `evenodd`). Two layers are painted: the surface (`--os-window-reveal-surface`) and, behind it, a leading edge (`--os-window-reveal-edge`) running the same keyframes over a longer span so it trails as a band along the clip boundary — which is how every reveal gets an edge matching its own geometry without describing one. The surface token is white (it must be opaque or there is nothing to reveal from) and the edge token `transparent`; either layer that resolves to no paint is dropped rather than animated, which both makes `transparent` a working per-layer off switch and keeps the opt-in edge free until a theme colours it. A def may override either colour via `surfaceColor` / `edgeColor`, or per layer via `layers[].color` — `obturator` is the only built-in that does, shading each of its six leaves differently. That per-layer tone is what renders an overlap at all: same-coloured layers composite into one silhouette, and no trailing edge can substitute, because an edge only ever shows `union( edges ) − union( surfaces )` — one band around the uncovered area, never per-part seams. Multi-layer reveals therefore normally set `edgeLag: 0`. A def may also ship `layers` (several matched pairs) instead of one `from`/`to`, which is what lets a reveal be a mechanism whose parts overlap rather than a single shape: A def may instead ship `render()`, taking over the covering DOM entirely while keeping the shell's timing — `obturator` uses it, because a lens iris has a cyclic overlap (every leaf over the next, the last back under the first) that a linear paint order cannot represent; as SVG it becomes six equilateral `<path>` wedges sliding tangentially under a shared `<mask>`, with no restacking at all (`src/reveals/obturator.ts`). `--os-window-reveal-edge-thickness` (a `%`/unitless fraction of travel, or an absolute time) overrides the def's `edgeLag`. Duration resolves user setting (`windowRevealDuration`, `0` = per reveal) → `--os-window-reveal-duration` theme token → the def's own `duration`, with the edge lag scaled by the same ratio so the band keeps its apparent width. Themes may also recommend `windowReveal` / `windowRevealDuration` through `recommendedOsSettings`; the latter is the first user of the schema's `int` grammar. Registration is JS-only for now — there is no `serverWindowRevealScripts` payload entry, so a reveal from a plugin activated mid-session needs an F5 to appear in OpenStation Preferences → Effects (the same known gap as palettes).
- `windowLinkRenderer` / `windowLinkVisibility` follow the `unfocusEffect` pattern for the window-links feature — visual ties between windows showing related content (`src/window-links/`). The renderer id uses the same `[a-z0-9_/-]` charset (default `'svg-splines'`, `'none'` disables; the render host falls back to the built-in for unknown ids); visibility is the closed set `'always' | 'focus' | 'off'` (default `'always'`). Three boolean feature switches (`windowLinksEnabled`, `windowLinkRaiseOnFocus`, `windowLinkHighlight`, all default `true`) live in OpenStation Preferences → Features and gate the whole feature / the group-raise / the related-window outline respectively. PHP opt-in via `openstation_register_window_link_renderer_script()` adds the `serverWindowLinkRendererScripts` payload entry. The active renderer mounts into a dedicated overlay layer (`#os-window-links`, `z-index: var(--os-z-window-links, 50)` — above the widget layer, behind the windows, `pointer-events: none`) that exists only while a relation group is renderable. Per-window content identity arrives from the chromeless bridge's `os-content-identity` postMessage, built by `openstation_build_content_identity()` in `includes/window-links.php` and filterable via `openstation_window_content_identity`. The identity also carries `related` navigation items (the title bar's Related menu; filter `openstation_window_related_entities`), and `GET /wp-json/desktop-mode/v1/content-identity?post=N` (`edit_post`-gated) recomputes a post's identity outside a page render — the bridge's block-editor save-watcher hits it after every real save and re-announces, so the menu and the window ties stay fresh without a reload.

See [`docs/dock-customization.md`](./dock-customization.md) for the plugin-author overview and [`docs/examples/`](./examples/README.md) for full walk-throughs.

## Two window types

### Iframe windows (default)

Used for **every existing admin page**. Zero plugin changes required — the chromeless request strips chrome and the iframe does the rest. Trade-off: no direct DOM access between parent and iframe (so cross-frame communication is `postMessage`-only).

### Native windows (shipped)

Registered via `openstation_register_window()` (PHP) or `wp.os.registerWindow()` (JS). Content renders **directly in the parent DOM** — no iframe, direct shell access, lower overhead. Good for lightweight tools (color picker, settings panels, quick notes) and for anything that wants to participate in cross-window interactions directly.

Additional tabs can be attached to any native window with `openstation_register_window_tab()` — the first tab is the window's own template, and subsequent registrations (from any plugin) append after it. When two or more tabs exist the shell auto-wraps the render tree in `<os-stack>` + `<os-tabs>` so plugin authors don't hand-write tabstrip markup.

A window registered with `'placement' => 'dock'` proposes a **launcher** for itself, which reaches the rail as a system tile and carries `'rail'` as its proposed default placement, so a plugin's launcher stays on the dock rather than taking the wallpaper an app would otherwise default to. `'nav_kind'` says what the window IS — `'app'` (the default, and what every plugin wants) or `'control'` for one of OpenStation's own affordances — and that is what decides the launcher's default placement and its dock zone, not the fact that it was registered with a placement. The Navigation preferences tab does not list a launcher unless the window passes `'placeable' => true`, because most of those tiles are load-bearing and OpenStation Preferences is how you reach the screen that would hide it. An opted-in launcher gets the same four-way row every other item has. A window that also registers a desktop icon needs no opt-in and no second row: the two collapse into one nav item. The Trash is the shipped `'control'`.

Sending a system tile to the wallpaper goes through `syncDesktopShortcuts` in `src/nav/desktop-sync.ts`, which synthesizes a `shortcut` placement for it the way it already does for a promoted admin-menu item. The placement carries `shortcutSystemTile` rather than a url, and the built-in shortcut opener runs the tile's own `onOpen` — so the wallpaper copy does exactly what the dock copy does, including for a tile that toggles something instead of opening a window (Mio's).

The shell's own **Station Home** is the opt-in replacement for the ordinary `index.php` Dashboard destination (`stationHomeEnabled` in OS Settings → Features, default off — the classic Dashboard iframe is what a user gets until they opt in). It is an [App Framework](./app-framework.md) app (`apps/station-home/`, window id `desktop-mode-dashboard`) painted entirely on the server — no bundle, no REST routes of its own; the body is re-rendered through the app dispatch route on every interaction and morphed in place. It keeps the existing URL as its entry contract through `registerNativeUrlRemap()` (the matcher lives in `src/open-targets/station-home-url.ts`), while `desktop_mode_classic=1` deliberately falls through to a classic iframe window. Plugins extend the home surface through the structured PHP card registry (`openstation_register_station_home_card()`), not raw HTML: registry metadata always reaches the per-user picker, but a card's callback runs only when that user has enabled it. Explicit on/off choices live in `openstation_station_home_card_preferences`, written by `openstation_station_home_set_card_preference()` — which is what the app's Customize switches call. **OpenStation Preferences** (wallpaper / accent / layout / themes / effects / navigation / features) is an App Framework app too (`apps/os-settings/`, window id `desktop-mode-os-settings`, see [`migration-os-settings-app.md`](./migration-os-settings-app.md)) — the reference for an app that edits *shell* state: the settings store stays in the shell bundle (it applies before the first paint), and the app's client view reads and writes it through the public `wp.os.getOsSettings()` / `updateOsSettings()` API. Lifecycle hooks — `os.native-window.before-render` (filter), `after-render`, `before-close` — let a plugin decorate or wrap another plugin's render output.

#### When a window's bundle loads — and what gets injected

**A native window's script loads the first time the window opens.** Not at boot. The shell reads the render callback off `window.openStationNativeWindows[ <id> ]` at open time, so a bundle printed on every admin page is weight for a window most of those pages never open.

The script handle declared in `openstation_register_window( …, [ 'script' => $handle ] )` therefore reaches the page through one of two paths:

- **Deferred (the default)** — the shell appends `<script src="…">` via `loadVendorScript( url, extras )` when the window first opens, or when the `nativeWindows` payload arrives mid-session (e.g. after a `os-plugins-changed` postMessage from the chromeless `plugins.php` iframe) for a window that declared `preload_script`. **This path bypasses `wp_print_scripts()` entirely.** Deferred does not mean cold: once a sync has settled and the browser is idle, the shell appends a `<link rel="prefetch">` for every deferred window's bundle, companion scripts and companion styles (skipped under Save-Data and on a 2G link, and for anything already in the tab), so the first open's `<script>` is served from the HTTP cache and the click waits only on the window's own `mount`.
- **Eager (`'preload_script' => true`)** — `openstation_enqueue_native_window_scripts()` calls `wp_enqueue_script( $handle )` on `admin_enqueue_scripts:5`, so WordPress prints the tag normally through `wp_print_scripts()` along with all `extra` data. Opt in only when the bundle has a boot-time job that must run whether or not the window is ever opened — a dock-badge poller, a `wp.os` API surface. Prefer splitting that job into an always-loaded bundle.

Three related knobs:

- **`'scripts' => [ $handle, … ]`** — companion bundles, loaded in order immediately *before* the window's own script. For code that extends the window from outside it and must be subscribed before its render callback paints. `my-wordpress-woocommerce` is the in-tree example: it hooks WP Explorer's `preview-extras` / `group-extras` actions, and riding the window is what keeps 47 KB off every admin page of a store.
- **`'styles' => [ $handle, … ]`** — companion stylesheets, injected on the window's *first open*, after the window's own `style`, in declared order (payload key `companionStyles[]`, carrying `styleUrl` / `styleHandle` / `styleInline` per entry). Deliberately later than `style`, which lands when the window registers: a sheet that only paints surfaces inside the window is dead weight on every document that never shows it — chromeless iframes included. Because it is appended after everything already in `<head>`, its equal-specificity overrides win by source order, the same ordering a `wp_register_style()` dependency buys on the print path. **Every built-in window ships its CSS this way** — WP Explorer (plus the Woo integration's sheet, appended after it by the `window_args` filter), Posts/Pages/Users/Profile, Comments, Plugins, Corkboard, Station Home, Agent chat, Code Blue, Games (whose per-game sheets ride the Games window through `openstation_games_window_args`, since every launch funnels through that bundle) and the Woo Customer window. The one deliberate exception is the Recycle Bin: its sheet styles the dock tile's drag-over drop target, a boot-time shell surface, so it stays eager. With `preload_script`, companion styles are enqueued at boot alongside the scripts.

**The shell-bundle diet.** `desktop[.min].js` itself carries only what a boot actually paints. Five features whose right moment is a user gesture (or a presence signal) ride their own bundles, each leaving a small sentinel in the shell: the OS-file-drop machinery (`file-drop[.min].js`, loaded on the first dragenter carrying files — with synchronous capture-and-replay for a drop that beats the fetch), the click-opened desktop-files surfaces (`files-overlays[.min].js`: share modals + URL dialog, loaded on first open through `src/desktop-files/overlays-loader.ts`), pinned notes (`notes[.min].js`, presence-gated on `config.hasNotes` and the gestures that would create the first one), the dock hover flyout (`dock-constellation[.min].js`, first pointer entering a rail), and the window-link visuals (`window-link-visuals[.min].js`, first `os.window-links.groups-changed` — the relations *engine* stays resident). A caution that motivated all of this: **Vite inlines dynamic imports in IIFE output**, so a `void import( './heavy' )` inside the shell lands the whole module in the boot bundle anyway — lazy has to mean a separate build target, and `tests/vitest/shell-bundle-boundary.test.ts` walks the import graph (dynamic imports included) to keep each split's modules unreachable from the shell.

Shell surfaces that render on demand but are **not** native windows — the AI assistant, the bug-report window — get the same deferral through a different pipe: `openstation_build_deferred_styles()` resolves their handles into `openStationConfig.deferredStyles` (handle → `{ url, inline }`), and the surface's open path calls `ensureDeferredStyle( handle )` (`src/deferred-styles.ts`) to inject the sheet once, in parallel with whatever bundle the open is already fetching. Internal plumbing rather than public API — a plugin's own on-demand surface should be a native window and use `styles`.
- **`wp.os.loadWindowScript( id )`** — load a window's bundle without opening the window, for the case where another bundle needs an API that one publishes. See [`javascript-reference.md`](./javascript-reference.md).

The payload builders harvest each registered handle's `extra['data']` (localize), `extra['before']` / `extra['after']` (inline), and `wp_set_script_translations()` snippet into a **handle-keyed map** — `scriptDepPayloads[handle] = { handle, url, before, after, l10n, translations }`, the one map every entry list shares (GH#898; it was a separate `nativeWindowScriptData` before) — while the `nativeWindows[]` entries carry only handle NAMES (`scriptHandle`, `companionScripts` as an ordered handle list, `tabs[].scriptHandle`). The shell joins the two on receipt (`hydrateServerEntries()` in `src/native-windows.ts`, tolerant of the old inline-entry format for cross-version bridge payloads) and injects the data as inline `<script>` tags around the `<script src>` in `wp_print_scripts` order — translations → l10n → before → src → after. Each loadable handle's map entry also names its dependency closure in `deps` — ordered handles, every one a key of the same map, so a package shared by several bundles is serialized once — and the loader brings those into the tab before the bundle (`ScriptExtras.deps` in `src/wallpapers/vendor-loader.ts`); a src-less alias handle lands with an empty `url` and its inline data replayed in print order. So `wp_localize_script` / `wp_add_inline_script` / `wp_set_script_translations` — and a declared dependency — work transparently on both paths. This is why the enqueue hook runs at priority **5**: `openstation_enqueue_assets()` builds the payload at 10, and data attached after that would ship a bundle with no config.

Two further pieces the boot config deliberately does NOT carry, because the boot page delivers them another way: `nativeWindows[].templateHtml` is stripped (`''`) — every registered window's template is server-printed as a real `<template>` tag at `admin_footer` @ 20, before footer scripts, and `ensureTemplate()` adopts it by id; the payload copy exists for mid-session activations, so bridge and probe payloads keep theirs. And `serverDesktopThemes[]` entries ship without `cssText` / `tokens` (`cssDeferred: true`) — see [desktop-themes.md](./desktop-themes.md) for the on-demand fetch that fills them. The command-palette manifest plays the same trick on Core's `initializeCommandPalette` inline: the embedded ~20 KB menu-command list is stripped and the call synthesized against `window.__openStationMenuCommands`, the copy the boot page already ships for the shell harvester's classification lookup.

Keying the data by handle is also what keeps **shared bundles** correct (every App Framework window rides the one `openstation-app-runtime` handle, with its own client view as a companion): script data is a property of the handle, not of the window, so one map entry serves however many windows name it — where the old inline shape serialized the same blobs once per window (~100 KB of the boot payload was that repetition). The synthesized `openStationWindowConfig[ id ]` assignments group into the handle's `l10n` for the same reason: the shell fetches a URL once, and a bundle can serve one window from inside another, so whichever entry loads the bundle must deliver the whole handle's config set. On the client, the script *tag* dedupes by URL but each entry's inline data is replayed on that entry's own first open regardless — the second window onto an already-loaded bundle still gets its data injected before its render callback runs.

**Deduping by URL alone is not enough for Core packages**, which is what a lazily-delivered bundle's dependency closure is made of. Core concatenates everything below `wp-includes/js/` and `wp-admin/js/` into a single `load-scripts.php` response — on by default in wp-admin, off under `SCRIPT_DEBUG` or an explicit `CONCATENATE_SCRIPTS = false`, which is why no developer environment shows this — so `wp-hooks` and its neighbours are in the tab with no `<script src>` carrying their path. A path-only presence test therefore answered "absent", the loader appended the file, and re-executing it assigned a *fresh registry* to `window.wp.hooks`: every subscriber the shell installed at boot went deaf while the actions kept firing on the new one, and every window sat under its loading overlay. A blob is not opaque, though — it names the handles it carries in its own query string, because that is how `load-scripts.php` knows what to serve. `src/script-presence.ts` reads them back and answers `isScriptInDocument( { url, handle } )` from both signals; every payload that ships a script URL ships its handle alongside for exactly this reason, and that is why `handle` on a `scriptDeps` entry or a `commandPalette.scripts` entry is load-bearing rather than informational.

**`scriptDeps` travel as handles.** A dependency's payload (URL, l10n, before/after, translations) is the same wherever it is declared, so the shell payload carries it once, in `scriptDepPayloads` keyed by handle, and every entry's `scriptDeps` is a list of handles (`openstation_compact_script_deps()`, run on the finished boot config and menu-refresh payload). `src/script-dep-payloads.ts` resolves them back to full objects, in order, at boot and at the top of every menu refresh, so every loader and `isScriptInDocument()` sees the shape it always did. Before this, a plugin's 5.5 KB localized object on a script its 27 commands and 11 widgets shared came to ~400 KB of a 489 KB `openStationConfig` (GH#892).

The `'config'` arg on `openstation_register_window()` ships through the same delivery path and is the recommended way to pass session-bound data to a bundle. See [`docs/examples/window-with-config.md`](./examples/window-with-config.md).

#### Wallpapers and widgets load the same way

**Wallpapers.** A canvas wallpaper's bundle is registered but never enqueued. The boot payload's metadata (label, preview swatch, description) is enough for the shell to register a **stub** def and paint a picker tile; the bundle arrives when something needs the callbacks — the shell hydrates the user's *active* wallpaper during the boot sync, and the wallpaper picker hydrates the rest when it opens. `src/wallpapers/lazy.ts` owns the deferral; a stub that gets mounted without either of those happening hydrates itself and delegates.

**Widgets.** Simpler still, because everything the picker shows is server-declared: `openstation_register_widget()` supplies label, description, icon and size constraints, and the bundle's only contribution is `mount`. `src/widgets/server-sync.ts` assembles the def from the payload and its `mount` loads the script on first use, so a widget the user has never enabled costs a row in the picker and nothing else. An *enabled* widget still lands on screen in the same beat — `mountIfEnabled()` runs immediately after registration and triggers the load.

Nothing changes for plugin authors on either: `openstation_register_wallpaper()` / `openstation_register_widget()` and the `window.openStationWallpapers[ id ]` / `window.openStationWidgets[ id ]` contracts are unchanged.

### App windows — `.os.php` (Experimental)

A third way to fill a native window, built on the two above rather than beside them: an **app** is a native window whose body is **server-rendered PHP and re-rendered on every interaction**, driven by one shared client bundle. Full contract in [`app-framework.md`](./app-framework.md).

- **Definition.** `OpenStation\App::define( $id )` — title, icon, size, title-bar buttons, ⋯ rows, per-window chrome, a typed `state( $defaults )`, `action()` handlers, and a `view()` that paints `<os-*>` markup. An `.os.php` file `return`s one. `App::manifest()` is the whole window as data.
- **Host-agnostic core.** `includes/framework/` (`App`, `App\State`, `App\Runtime`, `App\Registry`, `App\Os`, `App\Effects`, `App\Html\*`) calls no WordPress function. The `$os` handle every callback receives is the data-access layer: five contracts (`Auth`, `Settings`, `Hooks`, `Cache`, `Env`) with WordPress adapters in `app/wordpress/` and pure-PHP ones in `app/standalone/`. `define( 'OPENSTATION_STANDALONE', true )` + the autoloader runs the same framework — and the same app files — on a bare PHP host.
- **WordPress host.** `includes/framework/wordpress.php`: `init` @5 registers the `openstation-app-runtime` script + stylesheet; @10 loads `apps/` (+ `openstation_apps_directories`) and fires `openstation_apps_loaded`; @20 calls `openstation_register_window()` / `openstation_register_icon()` for every app the current user may use, with a template that is just the mount root (`<div data-os-app="…">` + spinner) and a `config` blob flagged `osApp: true`. One REST route, `POST desktop-mode/v1/apps/<id>/dispatch`, moves `{ action, state, args, client }` in and `{ state, html, effects }` out of `App\Runtime`.
- **Client runtime.** `src/app-runtime/` → `assets/js/app-runtime[.min].js`. Publishes a render callback per app on `window.openStationNativeWindows[ id ]`, registers the manifest's title-bar buttons / ⋯ rows through the ordinary registries, and on open mounts a session: `mount` dispatch, delegated `os-action` / `os-bind` triggers, serialised requests, a keyed DOM morph of each response, effects, `os-poll` timers. The **state lives on the client, typed by the app's declared defaults and rebuilt server-side on every dispatch** — the server keeps nothing between requests, which is what makes the model boringly robust.
- **Why not "render once, hydrate in JS".** Every existing native window is a PHP `template` plus a bundle that re-implements the view imperatively (Code Blue: 929 lines of `paintX()` functions). Making the view a function of state on the server removes that whole layer: no client model, no diffing code, no per-app bundle, and a second host (CLI, tests, another CMS) gets the window for free by calling `Runtime::describe()`.

The reference app is **Code Blue** (`apps/code-blue/`), rebuilt from its former PHP-module-plus-bundle shape into one app file with identical features in under half the lines and zero TypeScript; `tests/phpunit/tests/codeBlue.php` pins that budget. The cost is one WordPress request per interaction — see [`app-framework.md` → Latency](./app-framework.md#latency--what-a-round-trip-costs).

### One channel bus, either kind of window, across the bundle seam

`Window.on()` / `Window.send()`, `ctx.window.send/on` inside a native render, `whenContentReady()`, the loading → ready edge that `WINDOW_CONTENT_LOADING` / `WINDOW_CONTENT_LOADED` report, and the in-process leg of `wp.os.connect()` all read and write **one** set of per-window registries (`src/window-channels.ts`): parent-side subscribers, native-side subscribers, transport readiness, visual loading state, and the queue that holds a `send()` issued before the content is ready.

Those registries live in a `createSharedStore` (`desktop-mode/window-channels`) because the module compiles into both the main bundle and the lazy `window-system` one — `createWindowElement()` marks a window loading from the latter, while `native-windows.ts`' synthetic-iframe readiness signal and `connection/index.ts`' subscriber registration run in the former. On module-level state the two halves kept separate books and every pairing failed silently in one direction: a window whose loading mark and ready signal landed in different copies never fired `WINDOW_CONTENT_LOADED` and sat under its loading overlay for good.

`src/connection/index.ts` straddles the same seam and shares its registries the same way (`desktop-mode/connection`). The bridge runs in the shell, but `Window.send()` reaches in for `getSyntheticIframe()` to decide whether a window's payload goes out by `postMessage` or in-process — and for an `iframeContent` native window the answer lives in a registry the shell wrote. Split across two copies, `send()` resolved no target and routed to `dispatchToNative()`, where a shell-synthesised body has no subscriber to receive it.

`tests/vitest/bundle-shared-state.test.ts` checks each key is present in both built bundles; `window-channels-cross-bundle.test.ts` and `connection-cross-bundle.test.ts` drive the seams themselves, built with the `loadTwoBundleCopies()` helper in `tests/vitest/helpers/bundle-seam.ts`.

## A third rendering path: solo mode, and the native desktop host

*Experimental. Full narrative: [`docs/desktop-host.md`](./desktop-host.md).*

OpenStation can be hosted by a small Electron app that loads the same site and
adds real OS windows. **Core knows nothing about it.** The app and everything
that talks to it ship as an extension
(`extensions/openstation-electron-adapter/`), a separate WordPress plugin;
deactivate it and OpenStation is exactly the browser experience it was.

```
OpenStation core
├── Window Manager          ← untouched
├── App Registry            ← untouched
│
└── extensions
      └── Electron Adapter
            ├── IPC / native windows / OS integration   (app/)
            ├── Host contract, REST + liveness pulse    (includes/)
            └── Shell adapter, ⋯ menu row               (src/)
```

Two generic capabilities were added to core to make it possible, and both
stand on their own:

- **`wp.os.registerWindowAction()`** (`src/window-actions/registry.ts`) — a
  registry for rows in every window's ⋯ menu. The menu was the one title-bar
  surface with no extension point; "Send to your Mac" is the case that made
  the gap obvious, not the only one that fills it. `label`, `icon` and
  `isVisible` may each be functions of the window, re-read on every menu open,
  which is what lets a single row express a state-dependent toggle.
- **Solo mode** (`includes/solo-window.php`, `assets/css/solo.css`) —
  `?openstation_solo=<id>` boots the whole shell and paints exactly one
  window, with no dock, taskbar, wallpaper, desk, or session restore.

Solo mode exists because of the two window types above. An **iframe window**
can be shown anywhere by loading its chromeless URL. A **native window** has
no URL at all — it is a render callback painting into the shell's DOM — so the
only way for it to *be* the same window elsewhere is to bring the framework
along. Solo mode is that: same registries, same render callback, same theme
and title-bar buttons, desk removed.

Which shape a freed window gets is decided in the adapter, never in the app;
the app takes a URL and opens a window on it.

Server-side, the adapter records the attached host on one user-meta row,
refreshed by a deliberately slow liveness pulse whose interval the *server*
dictates. The server never claims a host is attached *now* — the same user can
have a browser tab open at the same moment, so only the client's probe (a
global the Electron preload injects) can answer that.

## Preference persistence

The full inventory of what the plugin persists — tables, post types, meta
keys, options, transients, disk and cron — is on the
[Data model](./data-model.md) page; this section and the next cover the
two per-user stores the shell itself reads at boot.

User preferences (`OsSettingsState` — wallpaper, accent, dock size, layout, feature toggles, and everything else OpenStation Preferences edits) live in the `desktop_mode_os_settings` user meta and sync through `/wp-json/desktop-mode/v1/os-settings`. The client keeps a full copy in `localStorage` as a read cache, but the server snapshot in `openStationConfig.osSettings` outranks it at boot, so a change made on another device is honoured on the next load.

**A save sends only what changed.** `POST /os-settings` accepts a **partial** payload: a key the request omits keeps the value already stored for that user rather than resetting to the shipped default. The shell diffs the live state against the last state the server confirmed (`src/settings/state.ts`, `_buildPayload()`) and posts just those fields; when nothing moved, no request is made at all.

That is what keeps two open sessions of the same account from overwriting each other. A session that booted an hour ago and then changes only its accent has no opinion about the wallpaper another session changed in the meantime — the key simply isn't in the request. The diff baseline is deliberately *this session's* last confirmed state, not the server's current truth: diffing against fresh server state would make the other session's change look like a local edit and post the stale value straight back.

The baseline is primed **only** from the server snapshot. `loadState()` falls back to the `localStorage` cache when `openStationConfig.osSettings` is absent, and that cache can hold values a previous session never got as far as saving — calling those confirmed would mean never sending them, a field silently stuck on one machine. An unprimed baseline makes the first save post the full snapshot instead, so the divergence heals itself and every save after that is a diff again.

Three things this is not:

- **Not a conflict protocol.** There is no revision token and no 409. Two sessions editing the *same* field is still last-write-wins, which is the right trade for per-user preferences.
- **Not a live sync.** A session doesn't learn about another's change until it reloads; the guarantee is about what gets *persisted*, not what's on screen.
- **Not a deep merge.** Merging is one level. A request that sends a map-shaped field (`wallpaperSettings`, `navPlacement`, `navOrder`, `dockPromotedPositions`) replaces that whole map — deep-merging would leave no way to delete an entry.

A client that still posts the complete snapshot behaves exactly as it always did: every key is present, so every key wins.

The merge lives in the REST handler, **not** in `openstation_save_os_settings()`. That function's contract is replace, and `includes/migrations.php` depends on it — migration 1 `unset()`s keys and re-saves precisely so the sanitizer backfills the new defaults. A saver that merged would turn that migration into a silent no-op, invisible to a test suite that builds fresh meta every run.

## Session persistence

Every window lifecycle event — open, close, focus, move, resize, state change — plus virtual-desktop create / switch / close is pushed into a debounced writer that `POST`s the full stack to a REST endpoint. On next load, the shell reads the session and rebuilds the stack before the user sees anything (no "flash of default layout"). Clamping logic adapts window coordinates when the viewport shrinks. Desktop-only state still counts: if the user has multiple Spaces but no open windows, the desktop registry and active desktop are restored.

REST surface:

- `GET  /wp-json/desktop-mode/v1/network/identity` — this install's OpenStation-network identity (name, URL, shell screen, public key). Public.
- `GET  /wp-json/desktop-mode/v1/network` — the network as a hub lists it (sites and members), for a member signing with a pinned key or an administrator. See [network.md](./network.md).
- `POST /wp-json/desktop-mode/v1/network/hop` — mint a signed hop token towards one of the switcher's entries, so a switch to another install logs the user in there. Body: `{ target, direction }`.
- `GET  /wp-json/desktop-mode/v1/session` — current user's saved session.
- `POST /wp-json/desktop-mode/v1/session` — overwrite the session. Body: `{ session: { windows: [...], desktops: [...], activeDesktop, focused, updated } }`.
- `DELETE /wp-json/desktop-mode/v1/session` — clear it.

Each entry in `windows[]` carries the window's id, geometry, state, desktop assignment — and, for **native** windows, an optional `params` bag: the open-time arguments saying *what* the window was showing (`{ userId: 12 }`, `{ customerId: 7 }`). A native window is addressed by id, and its id is its identity, so a singleton that retargets has nowhere else to record its subject; without `params` such a window restored onto its default and read as having silently changed subject. Values are limited to strings, finite numbers and booleans — anything else is dropped on save rather than taking the whole write down. Iframe windows carry none: their URL already says what they show. See [`wp.os.openWindow`](./javascript-reference.md#wposopenwindow-id-opts---stable).

A window that was grid-snapped also carries a **`gridSpan`** — `{ anchor, cursor, cols, rows }`, its placement in cells. On restore the cells outrank the saved pixels: a span is a fraction of the desk, the pixels are from whatever display the session was written on. `openstation_sanitize_session_grid_span()` accepts a span only when every value is an integer, the grid is within 1×1–24×24, and both cells fit it; anything else is dropped and the window restores on its pixels, as one written before grid snap does.

Param **keys** are filtered to `[A-Za-z0-9_-]` and capped, deliberately *not* passed through `sanitize_key()` — that lowercases, and every param name in the shell is camelCase, so `customerId` would be stored as `customerid` and the client's read would come back `undefined`. A window that restores blank with the data sitting right there under a name nobody looks up is worse than one that doesn't restore at all.

Each entry in `desktops[]` carries an id and a label, plus an optional **`profile`** — the [workspace](./workspaces.md) it is: which apps show on it, which widgets sit on it, what it looks like, which windows it opens with, how they are arranged, and whether its launch list has already run. Absent is meaningful and is what every session written before workspaces carries, so nothing in the shell may assume the field is there. `openstation_sanitize_workspace_profile()` bounds it (128 app ids, 32 widget ids, 12 launch entries, a known layout, a `#rrggbb` colour or nothing, and an appearance patch restricted to an allowlist of visual settings keys); app ids are filtered the same camelCase-preserving way window params are, and for the same reason.

None of it is applied by writing: the rails are recomputed with extra `'hidden'` placements, the widget column is mounted and unmounted, and the appearance is layered over the user's settings and lifted on exit — so a workspace never mutates `navPlacement`, the enabled-widget list, or `desktop_mode_os_settings`.

`updated` is the write-ordering key, in **epoch milliseconds** (`Date.now()`). The server rejects a POST whose `updated` is lower than the stored one, so a slow request that was snapshotted earlier cannot clobber newer state — the case that matters is a `keepalive` fetch still in flight when the `pagehide` beacon fires. Equal values tie and the first processed wins. Omit the field and the server stamps it for you; sessions written before the field moved to milliseconds carry a seconds value, which any current write outranks.

### What comes back, and how

Two kinds of window are persisted, restored by two different routes.

**Iframe windows** are rebuilt from their saved URL. The server only
stores URLs that resolve inside this site's own `wp-admin` — a URL that
fails `openstation_url_is_same_admin()` is dropped from the session
rather than sanitized, so the restore path can never be pointed at a
foreign origin.

**Native windows** (OpenStation Preferences, Bug Report, anything registered via
`openstation_register_window()` / `wp.os.registerWindow`) carry
`native: true` and a `#<id>` marker in place of a URL. A native
window's `render` callback is a JS closure and can't be serialized, but
it doesn't need to be: every native window is addressable by id, so the
shell reopens it by asking its owner — built-ins have their own
openers, everything else goes to `nativeWindows.openById( id )`. The
marker is rebuilt server-side from the sanitized id; the client's `url`
is never stored for a native window. Ids that nothing answers to at
restore time — a plugin deactivated since the session was saved — are
skipped silently.

Because the openers construct their own `manager.open()` config from
the registry, they have no argument to carry restore-time values.
`restoreSession` therefore stages the saved geometry, desktop
assignment, and window state through
`WindowManager.seedWindowRestoreState()` before triggering the opens;
the manager merges each entry into the first window that claims that
id, then forgets it, so a later user-initiated open is unaffected.

**Ephemeral windows** (`ephemeral: true` — editor previews, whose URLs
carry single-use nonces) are the one category that is never persisted,
and never counts as the focused window.

### Desktop themes

A **desktop theme** reskins the whole shell from a ZIP of a
`theme.json` manifest plus images — every `--os-*` token, the
title-bar / dock / desktop textures, the window frame and corners, and
a complete iconset including the window control glyphs. (Distinct from
the per-window **window themes** in `includes/window-chrome.php`; the
`desktop_theme` / `desktopTheme` naming keeps them apart everywhere.)

The load-bearing decision is that **no author-supplied CSS or JS ever
executes**. PHP validates the manifest field by field and *compiles* a
stylesheet of custom-property declarations from it, generating every
`url()` itself from a `rawurlencode`d path. Texturing is therefore
expressed as manifest properties (`repeat`, `size`, `slice`, …) with a
closed grammar, not as CSS.

- **Storage** — `uploads/desktop-mode-themes/<slug>/` holds the
  author's `theme.json`, the compiled `theme.css`, and only the assets
  the sanitized manifest actually references. The directory drops an
  `index.php` and an **exec-off** `.htaccess` — deliberately not the
  deny-all one the stored-files module uses, because theme assets have
  to be servable. The sanitized manifest is indexed in the
  `desktop_mode_desktop_themes` site option (autoload **no** — it
  carries whole manifests).
- **Install pipeline** (`includes/desktop-themes/install.php`) —
  validate the archive entry-by-entry before writing anything → extract
  to `.staging-<uuid>/` → sanitize the manifest (resolving every asset
  reference inside the staging dir) → sanitize referenced SVGs with
  DOMDocument → delete + recreate the final dir (**re-upload = update**)
  → move only referenced assets → compile + write `theme.css` → update
  the index. Staging is cleaned on every exit path.
- **REST** — `POST /wp-json/desktop-mode/v1/desktop-themes`
  (multipart `file`) and
  `DELETE /wp-json/desktop-mode/v1/desktop-themes/<slug>`, both gated on
  `openstation_rest_require_enabled()` plus the
  `openstation_desktop_theme_upload_capability` capability
  (`manage_options` by default). The library rides the boot /
  live-refresh payload as `serverDesktopThemes`; `GET` on the same
  route returns those entries behind `openstation_rest_require_enabled()`
  alone.
- **Selection** — per-user, stored as `desktopTheme` in the existing
  `desktop_mode_os_settings` user meta and synced through the existing
  `/os-settings` route. The sanitizer is a pattern check, not an
  allow-list, so a settings write never has to load the themes option;
  the enqueue path existence-checks instead, which is also what makes
  an orphaned selection degrade silently to the system default.
- **Zero cost when unused** — no active theme means no stylesheet, no
  shell attribute, no body class, and icon resolution is a single null
  check. Every core CSS rule that consumes a texture token reads it as
  `var( --name, <initial> )`.

Client side: `src/desktop-themes/` (a `createSharedStore`-backed
registry, the icon resolver, the activation module, and a synchronous
server-sync) sits in the always-on shell bundle and stays free of
`lit` / `<os-*>` imports; the picker UI lives in the lazy OpenStation Preferences
panel bundle. Full authoring reference:
[`desktop-themes.md`](./desktop-themes.md).

All session routes require a valid `X-WP-Nonce` (the standard REST nonce) and the current user to be logged in **with OpenStation enabled** (`openstation_is_enabled()`, via the shared `openstation_rest_require_enabled()` gate). The `read` capability alone is intentionally insufficient: every authenticated role (including Subscriber) carries `read`, so a `read`-only gate would admit users who never opted into the desktop. It is still required as the floor: the opt-in is network-wide user meta and the REST nonce is not site-bound, so on multisite a user with no role on the current site (super admins excepted) is refused. Logged-out callers get `401`; logged-in callers without OpenStation, or without `read` on the site, get `403`.

We also extend Core's `/wp/v2/media` endpoint with two opt-in query parameters so the OpenStation Preferences wallpaper picker (and any plugin that wants the same capability) can ask the server to filter out images that are too small to look good stretched across the desktop:

- `openstation_min_width=<int>`  — only return images at least this many pixels wide.
- `openstation_min_height=<int>` — only return images at least this many pixels tall.

Both params are purely additive — omitting them keeps the endpoint's default behavior untouched. Implementation lives in `includes/media-query.php`: every new upload gets stamped with two flat numeric post-meta keys (`_desktop_mode_width`, `_desktop_mode_height`) via `wp_generate_attachment_metadata` / `wp_update_attachment_metadata`, and the params translate into a `WP_Meta_Query` NUMERIC `>=` clause. Pre-existing attachments are backfilled opportunistically — each filtered REST request from a **logged-in** user stamps up to 50 unstamped images (anonymous requests can still use the dimension filters, but never trigger the backfill writes) — so a site upgrading into this feature starts seeing real filtered results within a few picker opens rather than requiring a CLI run. Once every image has been stamped, the `desktop_mode_media_dims_backfilled` site option flips to `1` and the sweep query is skipped from then on.

## Command palette bridge (Cmd+K, hijacked)

WordPress 6.4+ ships a command palette via `@wordpress/commands` — the one that opens on Cmd+K in Gutenberg / site editor. Inside a OpenStation iframe we **suppress it** and reroute the keystroke to the shell's own palette, then **harvest** the iframe's `core/commands` registry and re-publish every command as a slash-command in the shell. The user sees one palette; it's ours; it contains whatever the focused window contributes.

This is a deliberate hack — there is no public API on `@wordpress/commands` for a parent frame to read and invoke commands from a child iframe. The implementation lives in two places:

- **Iframe side** (`includes/render/chromeless-bridge.php`):
  1. A capture-phase `keydown` handler `preventDefault`s Cmd/Ctrl+K and posts `os-palette-cycle` to the parent. No more "native palette flashes before ours wins the race."
  2. A React component is mounted into a hidden div (via `wp.element.createRoot`). It `useSelect`s `getCommandLoaders(true)` and `getCommands(true)` from `core/commands`; one child component per loader invokes the loader's hook under a legal render context. Results are collected into a ref-based bucket (state would setState-loop — every hook call returns a fresh array reference).
  3. Callbacks are NOT executed to classify navigation commands. `Location.prototype.href` is non-configurable so a sandbox can't intercept `location.href = X` without real navigation — an earlier attempt cascaded into infinite window spawning. We now match `Function.prototype.toString()` against a string-literal regex instead. Computed URLs fall back to `action`.
  4. React icons (`@wordpress/icons` elements) are flattened to SVG markup via `wp.element.renderToString` so they can cross `postMessage`'s structured clone.
  5. A private `__wpdCommandCallbacks` cache, rebuilt every harvest, keeps live references to the loader commands' callbacks. Loader results aren't in `getCommands()` so the invoke path needs its own lookup.

- **Parent side** (`src/commands/iframe-bridge.ts`):
  1. Streaming is **palette-gated**: on `os-palette-opened` (dispatched by the palette registry and the AI Assistant overlay), send `os-commands-subscribe` to the focused window's iframe; on `os-palette-closed`, send `os-commands-unsubscribe` on a ~250 ms grace delay. The gate exists because the iframe-side harvester re-renders on every `wp.data` store tick — every keystroke in the block editor — so an always-on subscription taxes typing in the focused window for a palette nobody is looking at. The grace delay covers the palette's close-then-run ordering: picking a command closes the overlay before `run()` posts `os-commands-invoke`, and the harvester's callback cache dies with the unsubscribe.
  2. On `os-window-focused` while a palette is open, switch the stream: unsubscribe the previous iframe, subscribe the new one. Whether or not a palette is open, evict the defocused window's commands tagged with owner `iframe:<windowId>`. A plain palette close does NOT evict — the last harvested list stays registered so reopening paints instantly while the fresh harvest streams in.
  3. On `os-commands-list`, re-register everything under the new owner. Navigation-kind commands become "open a new desktop window" via `manager.open`; action-kind commands post `os-commands-invoke` back to the iframe.
  4. On `os-window-changed` with `state: 'minimized'` for the streaming window, stop the stream — minimized windows shouldn't contribute to a palette that's supposed to reflect what's actionable right now. The next focus event rehydrates.
  5. On `os-bridge-ready` (handshake posted by the iframe once its listener is attached), re-send subscribe if the iframe matches the currently streaming window. Fixes the race where the parent sends subscribe before the iframe script has run.

Each harvested command is tagged `eager: true` so it surfaces in the palette without requiring the user to type `/`. The palette renders eager commands on empty input; typing `/` switches to the slash-only surface (disjoint from eager — see [JavaScript Reference](./javascript-reference.md#registercommand-def---stable)).

**Caveats.** Gutenberg block-level loader hooks are tightly coupled to current editor state; invoking a stale closure after the editor re-renders can no-op. The harvester re-runs on every React re-render, so in practice the cache is fresh, but don't expect the bridge to work if the iframe page hasn't booted its editor yet. Non-Gutenberg admin screens generally expose no contextual commands, so the palette falls back to its AI suggestions view when the focused window's registry is empty.

**The shell-side WordPress baseline loads on demand.** Native windows have no iframe to harvest, so the shell also registers the WordPress-wide command set (Add new post, Manage plugins, …) from a `core/commands` store running in its own runtime (`src/commands/shell-harvester.ts`). That store needs `wp-commands` + `wp-core-commands` — whose dependency closure is the entire Gutenberg runtime, ~800 KB gzipped across forty-odd bundles — which the shell used to enqueue on **every boot**. It no longer does: `openstation_build_command_palette_assets_payload()` lets Core's `wp_enqueue_command_palette_assets()` run (menu-command serialization and the `initializeCommandPalette` inline included), unwinds the enqueue so nothing prints, and ships the ordered dependency chain as `openStationConfig.commandPalette`. The first palette invocation calls `ensureCommandPaletteAssets()` (`src/commands/palette-assets.ts`) once the palette's own bundle has loaded, never alongside it, so the forty-odd preloads cannot hold the panel back on a slow connection: every missing URL is `<link rel="preload">`-warmed in parallel, then the handles execute strictly in dependency order with their harvested inline data replayed around each — and handles some other plugin already delivered at boot are skipped by a same-path DOM sniff, because re-executing `wp-data` would wipe every registered store. When the chain lands, `os-command-palette-ready` fires and the harvester (whose idle-time `install()` is a graceful no-op until then) mounts. The palette opens with the shell's own commands either way, with a "Loading WordPress commands…" row under them while the chain is in flight; the WP baseline streams in a moment later on first use, and on every later open it's already there. One prerequisite makes the whole scheme bite on modern Core: WordPress 7.0 hooks `wp_enqueue_command_palette_assets()` on `admin_enqueue_scripts` *by default*, so `openstation_defer_core_command_palette()` unhooks that default on shell pages (where Core's palette UI is suppressed anyway and its runtime can never be shown). Classic-mode requests keep it — a classic page is Core's own UI, where Core's palette is the right one.

**What a harvested command gets when it runs.** A `navigate`-classified command never executes its callback at all — the shell opens the extracted URL as a window (via the native-URL remap registry first). An `action`-classified one is dispatched by calling the callback the store handed us, with the arguments WordPress documents: `callback( { close } )`, where `close` is the palette's real close, so a command that dismisses the overlay before doing its work behaves the same here as in Core's palette. **A callback that throws is a command failure**, not a silent no-op: it propagates to the palette, which renders `Command /<slug> failed: <message>` and fires `HOOKS.COMMAND_ERROR`. That matters more than it sounds — a plugin's command can list, highlight and accept Enter and still throw on its first statement (a helper its own script never loaded, say, because only the palette family is replayed into the shell), and swallowing that made the command indistinguishable from one that ran and did nothing.

The classifier remains the only defence against a callback navigating the shell out of the window model, and it is textual: it reads the callback's own source. **A handler that navigates through a helper — `callback: ( a ) => goTo( url, a.close )` — names no sink, classifies as an action, and will navigate for real when it runs.** There is no runtime net under that, and there cannot be: `location` is `[LegacyUnforgeable]`, so `Object.defineProperty( document | window, 'location', … )` throws `TypeError: Cannot redefine property: location` and any sandbox built on it is inert. Plugin authors who want a command to open a desktop window instead of unloading the shell should either write the destination as a string literal in the callback (which the classifier extracts) or register through `wp.os.registerCommand()` and call `ctx.openInWindow()`.

**Windows drop it too, and drop more than the roots.** A window never shows a palette: ⌘K belongs to the shell, and the parent only asks a window for its commands when the palette is actually opened. Loading the runtime in every window was therefore paying eagerly for something requested on demand — measured at 43 files, 10.66 MB raw / 1.94 MB gzipped on a plain Settings screen, re-parsed in each window's own JavaScript realm where an HTTP cache hit buys nothing. `includes/render/chromeless-trim.php` unhooks Core's enqueue in windows and drops the palette *family*, because dropping the two roots while a dependent survives reclaims nothing — `WP_Dependencies::all_deps()` pulls the whole chain back in on the dependent's behalf. Block-editor screens (`post.php`, `post-new.php`, the site editor, the widgets screen) are exempt: they load that chain for their own reasons, so the palette rides along for the cost of `commands.js` + `core-commands.js`, and those are exactly the screens whose stores hold commands worth harvesting.

Conviction is fenced by structural rules only, never by inference about intent — the dependency graph records "needs", not "is", and `wp-block-editor` declares `wp-commands` for the same honest reason a plugin's admin app does. Core packages are identified by handle name (`wp-*`), since the Gutenberg plugin re-registers the whole family from its own directory and a path test silently fails there; a handle with no `src` is never convicted, because there is no file to reclaim and its inline payload may be a page's entire bootstrap; and nothing a *surviving* handle still depends on is ever dropped. Plugin contributors are not discarded but **hoisted**: they leave the boot document and join the deferred manifest, so their commands reach the palette on first ⌘K instead of being registered at boot against a `core/commands` store that does not exist yet. `openstation_command_palette_family` and `openstation_command_palette_trim_dependents` are the escape hatches. See [`docs/hooks-reference.md`](./hooks-reference.md) for the full filter surface.

### The AI assistant as the shell's ⌘K palette

WordPress 7.0 adds its own command-palette admin-bar icon (`#wp-admin-bar-command-palette`) and a global ⌘K keybinding. In the desktop shell Core's palette is never the right UI — its commands are harvested (above) and its own callbacks hard-navigate via `document.location`, unloading the shell out of the window model — so the shell **suppresses it unconditionally** (both the in-iframe keydown in the chromeless bridge and `installPaletteShortcut()` at the shell level). The shell's ⌘K surface is instead the assistant, which is **always registered** (`registerPalette('desktop-mode-ai-assistant')`), so ⌘K always opens it and Core's admin-bar icon (intercepted with a capture-phase `click` listener in `src/desktop.ts`) routes to it too.

**Two modes.** The overlay (`src/ai-assistant/impl.ts`, titled "Site Assistant") is a superset of the command palette:

- **Commands** — a command palette over the shared registry (`src/commands.ts`): typing filters live, empty input lists *every* command (contextual iframe commands pinned first), and picking one runs it. Always available — pure client, no AI, no server call.
- **Ask AI** — natural-language questions routed through `/ai/search` (read-only [Abilities](hooks-reference.md) + content search). It **suggests** (answers, entity cards, `admin_links` the user clicks) and never auto-runs a command. Answers only when a provider is configured *and* the toggle is on; until then the mode shows a prompt to set it up, which opens Preferences → Features. A user who can't connect a provider (Settings → Connectors is admin-only) is told to ask an administrator instead, and a site without WordPress's AI APIs says AI isn't available.

A **mode switch** at the end of the input row flips between them (replacing the `/` shortcut) and is always shown, so the assistant looks the same whether or not AI is set up. Each mode keeps its own input draft, and the last AI answer is re-shown when returning to Ask AI. The **OpenStation Preferences → Features → "AI assistant"** toggle (`ai.enabled`, off by default, provider-gated) enables Ask AI and makes it the default mode on open (off → Commands). The overlay reads AI support, provider status, whether the user can connect one, and the toggle live via `AiAssistantConfig.isAiSupported()` / `isAiAvailable()` / `canConnectProvider()` / `isOverrideEnabled()`, so connecting a provider or flipping the toggle takes effect on the next open without a reload.

Besides ⌘K and Core's admin-bar icon, the overlay has a dock tile: **Site assistant** (`os-site-assistant`), the first tile of the shell's trailing cluster (only the [Notifications](plugin-compat-layer.md#wordpresscom--jetpack-notifications-under-a-hidden-admin-bar) tile, on a site that has one, sits ahead of it), wearing the brand's copilot sparkle. It is placeable, so Preferences → Navigation can move or hide it.

### AI Agents (opt-in)

Behind the `agents` extended option (default off; while off,
`includes/agents/bootstrap.php` loads nothing). An agent is split
across exactly two layers:

- **Identity — a synthetic `wp_users` row.** Real role, real
  capabilities, real attribution in revisions/comments/audit trails.
  Every login path is blocked (`authenticate` filter, password reset,
  application passwords), the address is a never-delivered synthetic
  email, and the wp-admin Users list labels the row "Agent".
- **Definition — user meta on that row.** Description, instructions
  (system prompt), ability allowlist, triggers, model override, and
  rate limit live in the `_openstation_agent_*` key family
  (`includes/agents/store.php` owns every key). User meta has no
  revisions, so the `openstation_agent_{created,updated,deleted}`
  actions carry before/after values and ARE the audit trail.

**Tools are the WordPress Abilities API.** The Tools picker is a view
over `wp_get_abilities()` (with honest read-only vs mutating badges
from `meta.annotations.readonly`); the picks are the allowlist meta;
each call dispatches through `WP_Ability::execute()` so the ability's
own `permission_callback` gates it. Unlike the AI Copilot (read-only
abilities only), agents may be granted mutating abilities — the
compensating controls are the explicit allowlist set by an
`edit_users` human plus the agent's role.

**The runner** (`includes/agents/runner.php`) generates through the
same Core AI Client adapter the Copilot uses
(`openstation_ai_client_generate()` over `wp_ai_client_prompt()`),
loops tool calls to a hard 8-turn cap (stopping early after three
consecutive turns in which every tool call failed identically, since a
model that did not fix its call on the third try will not on the
eighth), and runs the whole loop with
`wp_set_current_user()` switched to the agent (restored in `finally`)
so permission callbacks see the agent's role, not the human caller.
Per-agent hourly rate limits ride a transient counter.

**Surfaces:** `/desktop-mode/v1/agents` REST CRUD + `/invoke`
(`includes/rest/README.md`), the Agents section inside the WP
Explorer app (`apps/my-wordpress/parts/agents*.php` / `.ts`, over the
same `openstation_agent_*` store the routes wrap), and the lazy
`desktop-mode-agent-run` chat window fed through the cross-bundle
`desktop-mode/agents-chat` shared store. Phase A ships the chat
trigger; send-to/drag, hook, endpoint, and agent-to-agent intakes are
declared in the trigger-kind catalogue and land in later phases.

## WP Explorer — custom post types

The site window's root grid is built by `sections()` in
`apps/my-wordpress/parts/sections.php`, which plugins filter through
`openstation_my_wordpress_app_sections`. Beyond the four built-ins it
carries one section per **eligible custom post type**: non-builtin,
`show_ui => true`, and editable by the current user
(`includes/my-wordpress/post-types.php`). Sections registered by the
same extension collapse into a single root folder that drills into its
members — `Site › WooCommerce › Products` — via the bundle's `group`
route.

**Query scoping.** WP Explorer orders Products and Coupons by band in
its own query (`woo_query_args()` in
`apps/my-wordpress/parts/woocommerce.php`), not through
`rest_product_query` or `rest_shop_coupon_query`. Those fire for *every*
consumer of the collections, and WooCommerce Blocks' Product Collection
renders through the same filter, so ordering there would replace a
storefront's chosen sort. The filters that
`includes/my-wordpress/integrations/woocommerce.php` keeps on them only
act on a request that carries `desktop_mode_bands=1`, which no window
sends.

**Ownership attribution.** `registered_post_type` / `registered_taxonomy`
fire during `init`, where `get_plugins()` does not yet exist — Core
loads `wp-admin/includes/plugin.php` at `wp-admin/admin.php:102`, after
`wp-load.php` has already run `init`. The tracker in
`includes/core/payload.php` therefore records the **registering file
path** (walking the backtrace to the first frame inside an extension
directory, skipping OpenStation's own frames) and resolves it lazily:
to a plugin file for the dock's attribution, and to a
plugin / mu-plugin / theme group for the site window
(`includes/my-wordpress/owner.php`). PHP reports a symlinked plugin
folder by its target (WordPress.com's managed plugins live in
`/wordpress/plugins/<slug>/<version>/`), so backtrace frames and
reflected callbacks are first mapped back through Core's
`$wp_plugin_paths`, the list `plugin_basename()` uses. Recording is gated to admin
requests (`openstation_should_track_type_registrants`, filterable):
only admin surfaces read the map, and a front-end page view registers
the same types — paying a bounded `debug_backtrace()` per registration
there would buy nothing. The predecessor of this code got the same
effect by accident, bailing whenever `get_plugins()` was undefined. Group display names come from
`get_file_data()` on the plugin header and `wp_get_theme()`, never from
`get_plugins()` — both live in `wp-includes` and neither scans the
plugins directory.

Because the entity list is frozen into the window config at
registration time and only emitted later on `admin_enqueue_scripts`,
the window registers on `init` priority **99** — late enough that every
plugin's `register_post_type()` call has run.

**The non-REST bridge.** Post types registered with
`show_in_rest => false` have no `wp/v2` collection, so
`includes/my-wordpress/rest-post-type.php` re-exposes them at
`desktop-mode/v1/post-type/<slug>` by subclassing Core's
`WP_REST_Posts_Controller`. Inheriting the controller means `_fields`,
`_embed`, `search`, `status`, and the `X-WP-Total` /
`X-WP-TotalPages` headers behave exactly as on `wp/v2` — the bundle
needs no special-casing, only a different `restPath`.

The subclass is deliberately narrower than its parent, because these
types opted out of REST on purpose:

- Core's `get_items_permissions_check()` permits **public reads** in
  `view` context. Both read checks and the delete check are overridden
  to require the type's `edit_posts` capability in every context.
- Core's `check_read_permission()` admits any `publish` row. For a type
  with no readable front end (`is_post_type_viewable()` false — an
  order, a submission log) the bridge also requires `edit_post` on the
  row, through `openstation_my_wordpress_can_read_post()`, the same
  rule the WP Explorer app applies before it shows a row's body,
  excerpt, meta or dossier. `X-WP-Total` still counts the rows a
  collection withholds.
- Only `GET` collection, `GET` item, and `DELETE` item (trash, for
  recycle-bin parity) are registered — no create or update.
- `openstation_my_wordpress_post_type_rest_enabled` vetoes the bridge
  per type; a vetoed type disappears from the window rather than
  rendering a folder that cannot open.

Two Core seams need overriding for a non-REST type to work at all, and
neither is reachable by filter: `check_is_post_type_allowed()` reads
`show_in_rest` (left inherited, every row is filtered out and the
collection returns empty), and `rest_get_route_for_post()` /
`rest_get_route_for_post_type_items()` both return `''` and bail
*before* applying their own filters, so `self` / `collection` links are
fixed in `prepare_links()` instead. `wp:featuredmedia` needs no fixing —
it is built from the attachment's route, and `attachment` is
REST-exposed.

## Native workspaces — Users, Posts, Pages

The native Users, Posts and Pages apps (`apps/users/`, `apps/posts/`, `apps/pages/`) are App Framework client views; the contracts below are theirs alone.

### Users role summary

The Users app's Roles tab reads `GET /desktop-mode/v1/users/roles-summary` through the app's tracked REST client. The route and reader require `list_users`; cookie-authenticated calls require WordPress's REST nonce. It returns complete current-site role totals and at most eight avatar/name samples per role, without paging the directory. A single prepared SQL statement combines one conditional count aggregate and bounded per-role sample branches over the current site's serialized capabilities keys. No user-supplied SQL identifiers or ordering expressions are accepted. Multi-role accounts count in each role but once in the site total. Registered empty roles remain available; No role is included when populated. The endpoint deliberately covers the whole site independently of the directory search and query-args filter. The `openstation_users_window_roles_summary` filter extends its result; see the hooks reference for the payload.

The Users Activity tab reads `GET /desktop-mode/v1/users/activity-summary`, also gated by `list_users` and the REST nonce. Grouped published-content, approved-comment and latest-login facts join site members in one query; a server reduction builds complete totals and fixed-size leader/presence/registration samples. Only sampled profiles are hydrated. This replaces browser-driven sequential population loading; server work and temporary memory still scale with membership. The `openstation_users_window_activity_summary` filter extends the snapshot. Directory filters stay independent.

Posts and Pages continuations request one page through the existing server action. Refresh/watch responses replace the already-loaded prefix (using Core REST internally in batches of at most 100), preserving the feed container and loaded range without a second browser request. Data includes a query identity and `list.replace` marker, allowing the client to reject rows from a superseded filter. Viewport-triggered metrics use `ctx.fetch` with `{ silent: true }`, retry transient failures at most three times, and distinguish restricted/unavailable counts from retryable errors; a card offers an explicit retry after automatic attempts are exhausted.

Atlas previews enter at 50% zoom and remain mounted down to 40%. Up to six visible frontend documents remain resident when distance ordering changes; offscreen documents are evicted and explicit selection takes priority. Their 1440×900 viewport stays fixed under CSS transforms. Same-origin script-enabled sandboxing is not an isolation boundary: `inert`, `tabindex=-1`, `aria-hidden` and disabled pointer events keep previews out of interaction and focus flows. They render trusted site frontend content.


### Content cards and touch exploration

Post and page cards show a compact `#ID` copy button alongside their status. Activating it copies the numeric WordPress ID without the hash prefix, with a toast and screen-reader announcement on success or failure. It does not change selection or open the editor.

Page Atlas, Categories and Tags share Corkboard's midpoint-anchored pinch math. Two touch pointers zoom and pan the canvas even when the gesture starts on a sheet or term. The second finger cancels a pending node drag; lifting the fingers cannot reparent a category, open a satellite post, or activate a sheet action. One-finger panning resumes on a fresh gesture. Atlas previews retain their fixed iframe viewport and zoom through the outer camera transform.

The content workspace uses the inherited surface, text, border and semantic status tokens in both its cards and details table. Notebook rules read the declared subtle-surface token. Taxonomy canvases resolve those same tokens inside their stage for Pixi labels, cards and controls, then repaint existing objects when the desktop theme or inherited accent changes without refetching content or resetting the camera. Atlas threads share the same live palette observer. Translucent paint is composited over the resolved surface. Term hues still distinguish groups; count badges choose the more legible theme ink against each hue. Tag cards scale with their world-space layout so zooming out preserves the gaps between cards.


## CSS layering

Core layering only — feature windows ship their own per-feature sheets
(`recycle-bin.css`, `ai-assistant.css`, `desktop-files.css`, `effects.css`, …),
all registered in `includes/assets.php`; an App Framework window's sheet is
`apps/<dir>/<name>.css`, registered by the framework on the window's first open.

```
assets/css/
├── variables.css    — Design tokens (the OpenStation palette), scoped to body.os-active.
├── desktop.css      — Shell layout; hides classic chrome via body.os-active.
├── windows.css      — Window chrome, animations, states (with the window-chrome.css,
│                      window-states.css, and window-overview.css companions).
├── dock.css         — Dock rail; keyed by data-os-dock-placement
│                      (left / right / bottom). Placement derives from the desktop
│                      layout chosen in OpenStation Preferences (default "unified" =
│                      bottom dock). dock-peek.css covers auto-hide peeking.
└── chromeless.css   — Loaded INSIDE iframes; scoped to body.os-chromeless.
```

Never edit Core's `common.css` or color scheme files. Everything we need is exposed as a CSS Custom Property in `variables.css`.

## What's shipped vs. what comes next

**Shipped** — Station Home native Dashboard, unified dock with left / right / bottom placement (derived from the desktop layout chosen in OpenStation Preferences; the default "unified" layout uses a single bottom dock, while the "classic" layout pairs a left side dock with a bottom dock), multi-window orchestration + session restore, virtual desktops / Spaces, wallpaper registry, widget registry, overview + arrange + snap, native windows and tabs, AI assistant + slash commands + palette registry, cross-window drag & drop into Gutenberg (Media Library attachments and My WordPress tiles become blocks), OpenStation Preferences native window, accent + custom-gradient editor, toast notifications, iframe observability (`iframe-ready` / `iframe-error` / `iframe-network-completed`), letter-badge icon fallback, batch `closeAll()` with protection filter, primary-desktop filter, iframe command-palette bridge (harvests `@wordpress/commands` from the focused window into the shell palette; see "Command palette bridge" above).

**Pinned notes** — the notes surface. Notes are `wpd_note` posts (non-public CPT: not queryable, excluded from search, absent from core REST; `includes/notes/cpt.php`) with position (`_wpd_note_x`/`_wpd_note_y`, normalized 0–1), paper color (`_wpd_note_color`, whitelist via the `openstation_notes_colors` filter), z-order (`_wpd_note_z`), and a creation-time jitter seed (`_wpd_note_seed`, hashed from the initial text and never rewritten — it drives each note's subtle paper tilt) in postmeta — the owner's placement is the canonical placement every viewer sees. A note's text is Markdown, rendered on the paper by the shared `src/markdown.ts` renderer (escape first, then interpret) and edited as plain source; `- [ ]` items render as `<os-checkbox>` boxes whose ticks write back into the text (`src/notes/body.ts`), and "Convert to post" turns the same subset into blocks (`includes/notes/markdown.php`). A note is born `private`; the lock/globe button on its paper flips it to `publish` (visible read-only, with author attribution, on every OpenStation user's wallpaper). A custom REST controller at `/desktop-mode/v1/notes` (`includes/notes/rest.php`) enforces owner-only mutation (admins included) and optimistic concurrency (`updatedAtMs` token → 409 with the server copy); `includes/notes/heartbeat.php` streams cross-user deltas over the Heartbeat bus. Client-side, the **Note Pad widget** (`src/plugins/notes-widget/`, its own bundle) composes drafts that are torn off and dropped on the wallpaper as `'note-draft'` DragManager payloads (a blank sheet pins too, and lands with its editor open); the wallpaper's right-click **New note** entry (`src/notes/wallpaper-menu.ts`) pins an empty one straight where the click landed; the notes layer (`src/notes/`, the presence-gated `notes[.min].js` bundle — see "The shell-bundle diet" below) renders the wall, the pushpin physics, and the trash flow. A note's paper grows with its text until it reaches the bottom of the work area, never capped below 320px (`src/notes/fit.ts`). Trashed notes surface in the Trash via its filter pipeline (`includes/notes/recycle-bin.php`): owner-only view/restore/purge (replacing the bin's default `edit_post` gates, which would both expose private note text to admins and lock out subscriber owners), an owner-scoped badge count, and restore returning the note to its prior private/publish status. The bin's capture list includes every non-builtin `show_ui` post type, so third-party CPT trash appears alongside posts and pages by default. Because the drop-target registry allows one target per element, note payloads route through two seams consulted by the existing targets: `src/desktop-files/canvas-payloads.ts` (wallpaper create/reposition) and `src/desktop-files/recycle-bin-payloads.ts` (drag-to-bin soft-trash with Undo) — still internal; promote via `wp.os.files.*` if third-party bundles need them. The sibling seam for accepting a drop on a *specific desktop icon*, `src/desktop-files/tile-payloads.ts`, **is** public as `wp.os.files.registerTilePayloadHandler( type, handler )` — the supported answer to "my plugin's icon rejects everything dropped on it", since a competing `DropTarget` on the tile element is always displaced by the layer's reject claimant. Handlers may share a payload type; resolution is first-registered whose `appliesTo` matches, so they only compete when claiming the same tile.

**About journal** — OpenStation Preferences → About is an editorial front page for `openstation.blog`, backed by its public RSS feed. Opening the shell never contacts the blog: the tab requests a nonced, authenticated admin-AJAX endpoint only after it first becomes visible. PHP (`includes/about-feed.php`) fetches and reduces RSS to plain text plus sanitized links, caches the current response for 30 minutes, and keeps a last-known-good copy for one week so a temporary blog outage degrades to a marked stale view. The former About-only Pixi scene and lazy bundle are gone; the plugin version and Automattic credit remain in the journal footer.

**Games** — opt-in site-wide, **off by default**: the `games` extended option (OpenStation Preferences → Features → Extended options; filter `openstation_games_enabled`) gates the whole module in `includes/games/bootstrap.php` on `plugins_loaded` — while off, none of the games PHP loads (no schema check, REST routes, Heartbeat channel, window/icon) and `config.gamesEnabled: false` tells the shell to skip the challenges client; the two custom tables and play-time meta persist across disable/re-enable. A game system with a fixed **Games** hub window (Recycle-Bin-pattern native window + gamepad desktop icon; `includes/games/window.php`) laid out Steam-library style: a compact game grid across the top, and — for the selected game — a detail panel with description, **Play** / **Challenge** actions, the game's **unified scoreboard** (columns derived from its `score_columns`), and its challenges. Games register server-side via `openstation_register_game( $id, $args )` (`includes/games/registry.php`) — metadata + a `script` handle + a `config` blob — shipped in the boot/live-refresh payload as the **`serverGames`** key; the shell registers metadata-only stubs and loads the game bundle **lazily on first launch** (`src/games/{registry,server-sync,launch}.ts`, exposed as `wp.os.games`). Two custom tables back persistence (`includes/games/schema.php`): `{$prefix}desktop_mode_game_scores` (`game`, `user_id`, `score` sort key, flexible `meta` JSON, epoch-ms timestamps) and `{$prefix}desktop_mode_game_challenges` (score-to-beat rows with a `pending → accepted|declined`, `accepted → completed` state machine and an `updated_at_ms` Heartbeat high-water mark). REST lives under `/desktop-mode/v1/games/*` (`includes/games/rest.php`): leaderboard GET/POST per game, challenge create/accept/decline/complete, and a games-scoped `/games/users/search` opponent picker gated on `read` (subscribers play too; like `/wp/v2/users` it lists only authors to a caller without `list_users`, and it matches on email only for a `list_users` holder; a challenge's recipient must be a member of the site with `read` there), plus **play-time tracking**: the launcher measures each game window's active time client-side (the clock pauses while minimized) and flushes increments to `POST /games/{game}/playtime`; per-user lifetime totals accumulate in the `desktop_mode_game_playtime` user-meta map, with per-day buckets in `desktop_mode_game_playtime_days` (site-timezone days, rolling window) backing the hub's Steam-style "last two weeks" figure (`includes/games/playtime.php`, `src/games/playtime.ts`), readable via `GET /games/playtime` / `wp.os.games.getPlaytime()`. Challenge delivery rides the Heartbeat bus (`includes/games/heartbeat.php` ↔ `src/games/challenges-client.ts` in the main bundle, so notifications arrive with the hub closed); scores are client-asserted (arcade trust model) with the `openstation_game_score_pre_save` veto filter as the anti-cheat extension point. Playing a game suspends the wallpaper via the refcounted `wp.os.wallpaper.suspend()/resume()` API (`src/wallpapers/layer.ts` — frozen-bitmap overlay + effective-visibility re-emission, so existing wallpapers pause with zero changes). The built-in **Inkfall** typing game (`src/games/inkfall/`, `includes/games/inkfall.php`) is the reference implementation: PixiJS v8 in a native window, and deliberately friendly vocabulary (musical notes, tearing words — no war terms anywhere). **Framework assets**: the 20k-word dictionary is a games-framework asset (`assets/games/words.txt`, regenerated by `bin/build-game-words.mjs`, loader `src/games/dictionary.ts`) whose URL is merged into every game's payload `config` as `wordsUrl` (`includes/games/config.php`, filter `openstation_games_words_url`) — one identical word list for every player. That shared list powers the second built-in game, **Alphabet Soup** (`src/games/alphabet-soup/`, `includes/games/alphabet-soup.php`): a daily word search seeded by the current date (`dd-mm-yyyy`, so the puzzle is the same worldwide), with three board sizes (8×8 / 12×12 / 16×16 — bigger pots hide more words; each (mode, size) pair is its own seeded puzzle), a three-wave Daily mode and a countdown **Time Attack** mode seeded from a different stream of the same date, a played-once-per-day ledger (replays are allowed after an upfront notice but never earn the card — word positions can be memorized), and a game-over **share card** — a generated 1200×630 PNG (canvas 2D, `src/games/share-card.ts`) shared via the native share sheet / clipboard / download, deliberately image-only (no URL: the admin is a private space).

**OpenStation Network** — opt-in site-wide, **off by default**: the `network` extended option (OpenStation Preferences → Features → Extended options; filter `openstation_network_enabled`) gates the whole module in `includes/network/bootstrap.php` on `plugins_loaded` — while off, none of the network PHP loads (no keypair, no routes, no registry, no hop token) and the Network window stays out of the app registry; a multisite keeps the site switcher it has on its own. See [network.md](./network.md).

**Real file storage** — the desktop stops being reference-only: users upload arbitrary files (and whole folder trees, via `webkitGetAsEntry` traversal or the `webkitdirectory` picker) into per-user server storage, download them back unmodified, and download folders as on-demand `.zip`s. Bytes live flat under `uploads/desktop-mode-files/<owner_id>/` (the pre-rebrand segment is a frozen identifier) with extensionless UUID disk names (`.htaccess` + `index.php` protection, PHP-gated serving with forced `attachment` disposition; a documented nginx `deny all` snippet covers the `.htaccess` gap); hierarchy/naming/sharing stay in the existing folders + placements + shares tables, with metadata in the new `{$prefix}desktop_mode_stored_files` table (schema v13, `includes/desktop-files/{stored-files-store,rest-uploads,downloads,file-shares}.php`). The intake is `POST /desktop-mode/v1/files/uploads` (one file per request, `relativePath` folder resolution mkdir-p style, `wp_handle_upload` + scoped `upload_dir` redirect, WP MIME policy + executable denylist, receive/register split kept as the future resumable-upload seam); downloads are `_wpnonce`-in-query GETs streamed through a `rest_pre_serve_request` short-circuit; folder zips build via ZipArchive into a swept temp file (feature-gated on `class_exists`). Uploads are owner-locked (folder write-collaborators cannot move/rename/trash them) and shareable read-only per user through the shares table's `target_type='file'` seam, invites riding the existing heartbeat `shares.pending` channel. Client-side, the OS-file-drop dialog gained a destination selector (Desktop storage default on wallpaper/folder surfaces; Media Library one click away) backed by `src/os-file-drop/{traversal,desktop-upload}.ts` and `src/desktop-files/upload-menu-items.ts`. Deletion is the documented exception to "references, not copies": purging the owner's last placement deletes the bytes, the row, the shares, and every recipient placement; a daily two-direction sweep reconciles disk/DB drift.

**Mio** — an optional desk companion: a PixiJS soft-body blob with a chroma neon outline that drifts over the wallpaper (breathing continuously via three drifting spatial harmonics on the shape springs), is drawn to nearby windows like a magnet rather than falling under gravity — there is no global "down", so it sticks to a window's side or underside as readily as its top — watches the cursor, and can be dragged and thrown anywhere. A window opening on top of it ejects it to the nearest free edge of the whole window *cluster*, so a tiled group doesn't pinball it across the desk. Off by default, toggled from a dock system tile that the user can hide from OpenStation Preferences → Navigation (`mioEnabled` per-user OS setting). It is a **shell layer**, not a widget — `#os-mio` is a sibling of the wallpaper at z-index 190, above every window and below the dock. The split follows the established lazy-bundle pattern: the main bundle carries `src/mio/controller.ts` and its residency/session helpers (layer + preference + loader + opt-in window ownership), while the simulation, renderer, and PixiJS dependency live in `assets/js/mio[.min].js` and are fetched on first activation, so a user who never switches it on downloads nothing. Configuration comes from PHP (`openstation_mio_config()` → `openStationConfig.mio`) and is re-clamped client-side; `wp.os.mio` is the JS surface. Environment awareness reuses `wp.os.getWallpaperSurfaces()` — the same collision set the snow wallpaper piles on. The one new piece of protocol is the opt-in pointer forwarder (`os-pointer-track` / `os-pointer-move`), which lets the shell keep seeing the cursor while it is over a window iframe. See [mio.md](./mio.md).

**Drafts AI writing assistant** — an opt-in per-row assistant inside the Drafts widget (`includes/widgets/widget-drafts.php`, `src/plugins/drafts-widget/`). Two routes back it: `POST /desktop-mode/v1/draft-suggestions` reads the draft and returns `{ titles, excerpt, tags, categories, readiness }` through the Core AI Client (`wp_ai_client_prompt()` + a JSON-schema response, the same call shape the comment scorer uses); `POST /desktop-mode/v1/draft-apply` writes one accepted suggestion onto the post. The split is deliberate — suggesting is read-only and provider-gated, applying is a plain capability-gated edit that keeps working if AI is later switched off, and tag/category writes always *append*. Availability is the baseline `openStationConfig.aiAssistant.providerConfigured` gate (text generation, no function calling), mirrored server-side so the route 503s without a provider; with none configured the 💡 button never renders and the widget behaves exactly as it did before. New categories are only created for users who can `manage_categories`, mirroring Core's Author-can-assign-but-not-create rule. Prompt, schema, content limit and the normalized result are all filterable — see [Hooks Reference](./hooks-reference.md#drafts-widget--ai-writing-assistant-experimental).

**Mobile — the phone layer** — the shell's third experience. `src/mode/` resolves `wp.os.mode` (`desktop | tablet | mobile`) from the viewport (`matchMedia`, so only a crossing costs anything) and the per-user `mobileLayout` preference, stamps it on `<html data-os-mode>` — the one selector every mode-aware sheet keys on — and fires `os.mode.changed` / `os-mode-changed`. A few bytes of inline script PHP prints in `<head>` (`openstation_print_mode_stamp()`, `includes/mobile.php`) write the same attribute from the same rule before the body parses, so a phone's first paint is already the phone layer. When the mode is `mobile`, the main bundle fetches `mobile[.min].js` (`src/mobile/loader.ts`, the window-system pattern) and mounts the layer over the SAME window manager: one `os.window.geometry` filter (`src/mobile/constraints.ts`, main bundle) forces every window `maximized` while keeping the displaced geometry; the window's own title bar hides under a shell-level top bar; "home" is `minimizeAll()` and the layer's state is derived from the manager, never stored; the home grid is `wp.os.getNav()` folded together; the tab bar's pins are the `mobileTabs` setting or the `openstation_mobile_tab_bar` default; the switcher is `manager.getAll()` as swipeable cards plus the *recents*. The session diet is the performance decision: a phone boot restores only the focused session window (one iframe, not a desktop's worth), parks the rest as recents, and a new `os.session.snapshot` filter — run last in `WindowManager.snapshot()` — writes the displaced geometry and the parked windows back, so a desktop reload after a phone visit finds exactly what it left. Wallpapers are suspended and widgets are not hydrated while the layer is up. `tablet` is reported and renders the desktop for now. See [mobile.md](./mobile.md).

**Coming up**

- **Polish** — full accessibility audit (ARIA, focus traps, keyboard navigation).
- **Mobile, next** — pull-to-refresh (needs the chromeless bridge to report overscroll from inside the iframe).
- **Tablet hybrid** — split view, slide-over overlay, optional OpenStation toggle for large tablets — on the `wp.os.mode` primitive the phone layer shipped.
- **Cross-window drag & drop, next** — the Gutenberg drop receiver ships (`src/gutenberg-drop-receiver.ts`, see [bridge-protocol.md](./bridge-protocol.md#receiver-protocol)); still ahead are pluggable mime-type negotiation (`openstation_drag_mime_types` / `openstation_drag_payload` / `openstation_drop_accepts`) and a receiver for the Site Editor.

See [Hooks Reference](./hooks-reference.md) for the filter/action names each phase will introduce.


## Presence persistence

Presence uses `{$wpdb->prefix}openstation_presence`, scoped to the current site.
Each user has `last_seen_ms` and `last_active_ms`; atomic upserts merge maxima
without reading or rewriting another user's record. An internal `inactive_at_ms`
fence preserves the explicit "set away" operation: public reads report activity
as zero until activity newer than that intent arrives. All public timestamps
remain epoch milliseconds and all response/event shapes stay unchanged.

`openstation_presence_storage` is a non-autoloaded per-site migration checkpoint.
The migration runner invokes the presence migrator on `admin_init`; Heartbeat and
presence REST requests also run the bounded bridge. Helpers ensure storage on demand. The checkpoint is written only after creation, import and
verification succeed. It is independent of the general migration version so a
presence failure cannot advance unrelated migrations. Failed setup retains the
legacy option path; established-table write failures are reported, not redirected
to a competing store. Failed setup is attempted once per request, with a nonblocking
lock attempt. A request-local snapshot serves repeated reads and user lists, and
writes and pruning invalidate it. Snapshots still scale with tracked users. Daily pruning conditionally deletes entries
older than 14 days using the indexed heartbeat timestamp.

See [presence migration and rollback](./migration-presence-storage.md).

## Async agent jobs

Chat, Send to and drag invocations use `POST /agents/{id}/invoke` with
`async: true` and a client-generated UUID `requestId`. The route validates the
agent and caller, stores a non-autoloaded job option, schedules WordPress work,
and returns HTTP 202. The synchronous PHP helper and the REST default remain
compatible for integrations that explicitly need them.

`includes/agents/jobs.php` owns storage and execution. A WordPress single event
(`openstation_agent_job_run`) starts the worker outside the browser request.
On FPM, an additional shutdown callback may claim the job **only after**
`fastcgi_finish_request()` has successfully delivered the response. This covers
local installations with blocked loopbacks without making Apache requests run
inline. Non-FPM hosts need working WP-Cron loopbacks or a system cron. Automatic
spawning respects `DISABLE_WP_CRON` and avoids `ALTERNATE_WP_CRON`'s inline path.

Admission permits one outstanding job per human/agent pair. Atomic inserts and
compare-and-delete operations use the options table's unique key; `add_option()`
uses an upsert and cannot provide this concurrency guarantee. A permanent claim
prevents duplicate workers or retries from repeating abilities. The worker
rechecks the enabled flag and the human's permissions, then calls the existing
runner with an explicit `invoker`. Existing execution quotas and tool permission
checks remain in force. Provider calls retain their own bounded timeout.

`GET /agents/{id}/jobs/{jobId}` is an owner-only, no-store snapshot. It reads
stored state and never performs AI work or dispatches a worker. In-tree clients
poll sequentially from roughly 3 seconds up to 10 seconds, at least 15 seconds
in hidden tabs, and back off to 30 seconds after transport errors. Each HTTP
request has a 15-second client timeout. A lost submission is retried with its
original UUID; an accepted job is only polled. Authentication failures stop
polling.

The chat saves the transcript as soon as the server accepts the job (its first
`queued` or `running` status), with the pending row carrying the job's UUID as
`jobId`, and saves it again when the run ends. The conversation sanitizer keeps
`pending` and `jobId` only together, on an `agent` row with a valid UUID. After
a reload, opening that conversation from the chat's sidebar resumes polling
`GET /agents/{id}/jobs/{jobId}`: status reads only, never a new `POST /invoke`.
The row then settles as a live run's would and the conversation is saved. A job
older than a day has been cleaned up, so its status read answers 404 and the
row ends as an error row saying the result is no longer available and that some
work may already have been applied.

While the run works, the worker listens to `openstation_agent_turn_completed`
for its own job only (matched by `jobId` and agent) and, after each tool round,
saves `progress` on the job option: the tool names, arguments and errors so
far, the token usage and model so far, the last round number and an
`updatedAt` time, never the tool outputs.
The terminal save and the interrupted-worker shutdown keep that last
`progress`, and status reads return it for `running` and `failed` jobs, so the
chat lists what a run called before the answer exists and after it fails. It is
for display only: nothing resumes or replays a run from it, and the answer
reaches the transcript only through the client's poll.

The worker also stores an internal `heartbeat`, the Unix time of its last sign
of life: when it starts, before each provider request (through the
`openstation_agent_runner_generate` pre-filter, the transient retry included),
after each tool call that returned (through `openstation_agent_tool_result`)
and after each tool round. Inside a round it writes at most once every 30
seconds. The status route never returns it. A job stored without one falls back
to `progress.updatedAt`, then to its creation time.

The worker ignores browser disconnects and removes PHP's ordinary execution
limit where allowed. Host-enforced process limits can still terminate it;
exceptions and shutdown failures become stored errors, but a process killed from
outside (an FPM `request_terminate_timeout`, an out-of-memory kill) never
reaches the shutdown handler. So a job is reported as interrupted in two cases:
a `queued` or `running` job with no terminal result two hours after it was
created, and a `running` job whose heartbeat is older than the stale bound. The
bound is one provider request, plus one ability call as long as one, plus slack:
`2 × max( openstation_agent_http_timeout, 180 ) + 60` seconds, 420 by default
(about seven minutes), filterable per agent through
[`openstation_agent_job_stale_after`](./hooks-reference.md#openstation_agent_job_stale_after--experimental-filter).
Both cases are decided on read, without a write: the status route reports
`failed` with `openstation_agent_job_interrupted`, and the next submission to
the same agent releases the stale job's admission slot. A worker that was only
slow is not stopped. Its later writes, its answer included, are stored as
before and later reads report them, and its finish releases only its own slot,
never the new job's. Interrupted jobs are never automatically
rerun because an ability might already have changed content. Input, result and
claim are removed by `openstation_agent_job_cleanup` after one day. The job
module remains loaded while Agents is disabled so queued work fails safely and
cleanup still runs. Cron retention depends on the site's scheduler running.

## Performance options

Window preloading and shared admin-asset caching are site-wide Extended
options, enabled by default. `desktop_mode_extended_options` stores
`window_prewarm` and `admin_asset_cache`; missing keys resolve to `true`,
and an explicit `false` survives partial saves. Only administrators can
change them through Preferences or `/desktop-mode/v1/extended-options`.

The settings snapshot retains `windowPrewarmEnabled` and
`adminAssetCacheEnabled` as read-only mirrors. Server reads override old
per-user values, and the client preserves the mirrors during preference
updates and resets. Each shell adopts changes on reload and configures
the worker by message; the shared-cache PHP filter still has the final
say. See [Performance settings migration](./migration-performance-options.md).

### Plugins library views

The Installed Plugins window offers Cards and Table over the same filtered rows, sort order, selection, bulk actions, and details inspector. The table imports its component explicitly, keeps columns fixed and text truncated, and scrolls within its own viewport with a sticky header and plugin identity. Titles render as plain text with full-name tooltips. Clicking a row opens the inspector; the row actions menu also exposes Plugin details for keyboard access. The view switch saves through the capability-gated app action `save_view` with `{ view: 'cards' | 'table' }`; it paints immediately, disables duplicate saves while pending, and returns to the previous view on failure. `mount` restores the choice through the app's user-scoped `installed-view` store key. The loading frame contains no card rows, so a saved Table choice does not flash Cards while waiting for the server. No browser-only persistence is used.

Plugin titles from both installed metadata and WordPress.org are decoded as inert HTML text before being displayed. The curated directory seed includes ODD, AllTerrain Forms, and AllTerrain Photo Editor; metadata and installation continue to use WordPress.org.

Plugin updates keep each Core upgrader call and the following installed-list refresh in the same serial queue slot. Cards, table rows, the update count, and inspector actions repaint from the server result before the next update starts. Failures also reconcile the installed list and clear the busy state, leaving failed updates available to retry.

### MIO window contexts

The per-user `mioEnabled` preference (default `false`, synchronized with its `mioApiEnabled` alias in the existing `desktop_mode_os_settings` user-meta blob) is shared by the dock and Features → MIO API. The independent `mioShowOnWallpaper` preference (default `true`) hides or shows the desktop mascot without disabling window integrations. The shell’s MIO residency coordinator accepts explicit per-window leases, follows focus, and reparents the one canvas through a cancellable scale transition. Resident physics use only the window body boundaries. Idle residents are invisible until chat or a caller-authored control callout needs the mascot. Callout requests, target resolvers and dismissal ids live in the lease and are erased on disposal. Caller-owned dynamic prompts, Markdown documents and private abilities form an in-memory session per lease. A sequential client tool loop calls authenticated `POST desktop-mode/v1/mio/turn`; the server uses the configured AI Client to generate intentions and never dispatches those writes. The client revalidates against the live window allowlist and invokes ordinary app/REST actions. Per-turn validation budgets permit bounded corrections before writes. Effect metadata separates reads from confirmed or uncertain writes; a bounded, memory-only operation ledger can reconcile through an app-owned read-only status endpoint. UTF-8 request budgets are checked before transport, with caller-owned history compaction for large documents. No WordPress Abilities registration, new option, user-meta key, database table or persistent backscroll is introduced. Ask MIO requires the AI opt-in and a compatible connector on both client and server; callouts do not need AI. The chat mounts from the lazy Mio bundle; Preferences bundles its own Markdown help. See [Window-scoped MIO](./mio-window-assistant.md).

MIO response controls are app-owned read/navigation callbacks attached once to settled messages using confirmed operation metadata. A bounded lease-local registry holds executable descriptors; conversations carry only opaque message/action IDs, and provider history strips those references. Chat close aborts work, message eviction releases callbacks, and lease disposal clears the registry. See [the response-button contract](mio-window-assistant.md#assistant-response-buttons). No server transport or persistence layer is added.
