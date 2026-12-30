---
name: live-refresh
description: How the OpenStation shell updates without F5 when plugins or settings change. Read before touching the menu payload, any openstation_register_* API, a src/*/server-sync.ts module, AI Copilot tool registration, or a setting that gates a server-side registration, and when something does not update live.
---

# Live-refresh on plugin install/activate — how it actually works

**Follow this path for anything that has to appear without a reload:**

1. The chromeless bridge (`includes/render/chromeless-bridge.php`) runs in an admin page inside an iframe. On the screens that change plugins or themes, and in the hidden iframe that `wp.os.refreshMenu()` opens, it posts `os-plugins-changed` to the shell. The payload comes from `openstation_build_menu_payload()` (`includes/core/payload.php`).
2. `src/boot/menu-refresh.ts` receives it and calls the `applyPayload` that `createApplyPayload()` (`src/menu-refresh-apply.ts`) returns. The keys it reads are in the `MenuRefreshPayload` type there.
3. Each list goes to its sync module, which compares it with its registry, then adds and removes the difference. The registry's subscribers repaint.

**Never build the payload in a REST request from the shell.** A plugin that gates `admin_menu` on `is_admin()` at load time registers only in a real admin page, and a REST request can't replicate that.

## Extend this pattern when something does not update live

**Don't invent a different mechanism.** A new registry needs four pieces:

1. A server-side registration API, `openstation_register_*`.
2. A `server*` list in the payload, with a `scriptUrl` on each entry.
3. A `src/*/server-sync.ts` module, modeled on the wallpaper one.
4. A call to that module from `createApplyPayload()`. A module that only `src/desktop.ts` calls runs at boot and never again.

## Never read `scriptDeps` straight off the wire

**Run a new sync module after `hydrateScriptDeps()`** (`src/script-dep-payloads.ts`). On the wire, an entry's `scriptDeps` is a list of handles. Each handle's payload (URL, l10n, before/after) travels once, in `scriptDepPayloads`, for native windows too. Hydration puts the payloads back, and the applier merges the map into `config.scriptDepPayloads`.

`openstation_compact_script_deps()` does the server's half for every `server*` list, at entry depth only. A list nested inside an entry is not compacted.

## What each registry does with its list

**Declare in PHP what the shell shows, and load the script as late as the registry allows.**

| Registry | PHP API | Sync module | Its script loads | The script provides |
|---|---|---|---|---|
| Widgets | `openstation_register_widget()` | `src/widgets/server-sync.ts` | when the widget first mounts | the mount callback, on `window.openStationWidgets[ id ]` |
| Wallpapers | `openstation_register_wallpaper()` | `src/wallpapers/server-sync.ts` | when it is applied, or the picker opens | the full def, on `window.openStationWallpapers[ id ]` |
| Games | `openstation_register_game()` | `src/games/server-sync.ts` | on first play, from `launchGame()` | the full def, on `window.openStationGames[ id ]` |
| Commands | `openstation_register_command_script()` | `src/commands/server-sync.ts` | on sync | a `registerCommand()` call |
| Preferences tabs | `openstation_register_settings_tab_script()` | `src/settings/server-sync.ts` | on sync | a `registerSettingsTab()` call |
| Dock rails, title-bar buttons, window actions, unfocus effects, window links | `openstation_register_*_script()` | the `server-sync.ts` of each | on sync | a `register*()` call |
| Window themes, controls, slots and chromes | `openstation_register_window_*_script()` | `src/window-chrome/server-sync.ts`, through a small module per surface | on sync | a `registerWindow*()` call |
| Window themes declared in PHP | `openstation_register_window_theme()` | `src/window-chrome/themes/server-sync.ts` | never, unless it names a `script` | nothing |
| Desktop themes | `openstation_register_desktop_theme()` | `src/desktop-themes/server-sync.ts` | never: a theme has no script | nothing |

`openstation_register_command()` and `openstation_register_settings_tab()` add metadata on the server. They are optional.

**Never load a game before somebody plays it.** It brings PixiJS and a dictionary, and the launcher and the scoreboards need only the metadata.

## Let a deactivated plugin take its commands and tabs with it

**Name the script that owns each command or Preferences tab**, in one of two ways:

- pass `script` to `openstation_register_command()` or `openstation_register_settings_tab()`;
- set `owner` in the JavaScript registration.

With neither, they stay until a reload, which is a graceful fallback for older plugins and not something to rely on.

Window themes, controls, slots and chromes follow the same two rules, with `openstation_register_window_theme()` and its siblings.

## Expect a script to run once per page

**When a plugin is activated again in the same session, its script does not run a second time**, because `loadVendorScript()` skips a file that the document already has. An entry that only the script can register comes back if the sync module kept it. `src/window-chrome/server-sync.ts` does. Commands, Preferences tabs, title-bar buttons, window actions, unfocus effects, window links and dock rails don't, so theirs return with the next reload.

## Never save when the active theme disappears

**When the active desktop theme is missing from the payload, turn it off locally and leave the setting alone.** The server already treats an orphaned selection as the system default, and saving would lose the user's choice if the theme is only away for a while.

## Keep the settings store in the shell bundle

**Edit settings from the Preferences app through `wp.os.getOsSettings()` and `updateOsSettings()`.** The store itself (`src/settings/index.ts`, `state.ts`) applies before the first paint, so it can't move into the app's bundle.

`pageRows()` in `apps/os-settings/parts/pages.ts` puts the built-in pages and the registered tabs in one list by `order`, with About pinned last. The window repaints it on `subscribeSettingsTabs`.

## Offer the Copilot read-only abilities, and nothing else

**Never hand the model an ability that could change the site.** Text that someone else wrote (a comment, a post) can end up in a tool result and drive a search turn. Read-only is a security boundary, not an oversight.

To add a tool, register an ability with `wp_register_ability()` on `wp_abilities_api_init`, in the `openstation` category, and set `meta.annotations.readonly`. There is no other opt-in: the loop offers every read-only ability on the site, except the ones `openstation_ai_search_ability_names()` withholds. It runs the chosen one through `wp_get_ability()->execute()`, which checks `permission_callback` and the input schema.

**Keep a tool's name stable.** The system prompt, the answer schema and the progress labels use the name the model sees: the ability's name without its namespace, with underscores (`desktop-mode/search-posts` is `search_posts`).

For a tool that runs in the browser, register a command with `aiCallable: true`. The server only answers with a slug and arguments, and the client calls the command's `run()`.

None of this is in the refresh payload: `/ai/search` (`includes/ai-copilot/search.php`) wires it per request. See its [tools](../../../docs/hooks-reference.md#extending-the-copilots-tools), its [filters and actions](../../../docs/hooks-reference.md#ai-copilot-extensibility--aisearch-experimental) and [`wp.os.ai.ask()`](../../../docs/javascript-reference.md#wposaiask-query-opts---experimental) (`src/ai/ask.ts`).

## What still needs a reload

**Don't promise a live update for these.** Close the gap with the pattern above when one is needed:

- **Palettes** (`registerPalette`) and **window reveals** register in JavaScript only, so the server can't announce them. Palettes would need a PHP function like `openstation_register_command_script()`, a payload key, and a copy of the commands' sync module.
- **Workspace templates** reach the shell at boot only, in `config.workspacePresets`.

## A setting that gates a server-side registration must spend a menu refresh when it saves

**Ask of every new toggle: does the server register anything differently because of it?** If it does, refresh the menu payload after the save, and pin that with a test:

- from an app action, with `$os->refresh_menu()`, as the Extended Options action in `apps/os-settings/os-settings.os.php` does;
- from the client, with `spendMenuRefresh()` (`src/settings/spend-menu-refresh.ts`, or the app's `parts/store.ts`) once the save has persisted, as the developer-mode toggle does.

**Make the refresh its own request.** The request that writes the setting can't report the change. The `games` option, for example, is read on `plugins_loaded`, so that request had already decided that games were off. Without the refresh, the setting saves and nothing shows until a reload.
