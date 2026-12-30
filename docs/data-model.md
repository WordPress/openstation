# Data model — where OpenStation keeps its data

Everything the plugin persists, and how the pieces relate: nine
plugin-owned tables, two custom post types, and a set of keys in
WordPress's own meta and options tables — plus the caches, the upload
directories and the cron hooks around them. Read this before adding a
store, renaming a key, or asking "where does X live?".

Two tests compare this page with the code, in both directions:
`tests/phpunit/tests/storedNames.php` and, for the browser,
`tests/vitest/web-storage-keys.test.ts`. They read the first column of the
tables from [Plugin-owned tables](#plugin-owned-tables) on, so a new name
needs a row in the section of its kind, with `{user_id}` for a part that
only a request knows. A name that is here and not in the code any more is
data that live sites still have: put the name back, or move the data in
`includes/migrations.php`.

![Where OpenStation keeps its data](./assets/data-model/storage-overview.svg)

## Which store for which data

| Data | Store | Why there |
|---|---|---|
| Desktop tiles, folders, uploaded files, shares, game scores and challenges | Plugin-owned tables (`{$wpdb->prefix}desktop_mode_*`) | Relational, high-cardinality, queried by owner / parent / state. Serialised blobs in options or meta would not index. |
| Agent conversations, sticky notes | Custom post types in `wp_posts` | They are content: authorship, capabilities and deletion with their author come from Core. Both types are private (no admin UI, no Core REST, no revisions) and are served by their own REST routes; notes go to the trash, conversations are deleted outright. |
| AI agents | Rows in `wp_users` | Authorship and capabilities come from Core; the profile lives in user meta. |
| Per-user preferences, session, opt-in, play time | `wp_usermeta` | Follows the user; `get_user_meta()` is cached per request. |
| Site-wide flags, schema versions, uploaded themes | `wp_options` | One value per site; the hot ones are `autoload = no`. |
| Computed caches (content graph, Woo aggregates, feeds) | Transients | Regenerable; never a source of truth. |
| Uploaded file bytes, theme ZIP contents | Disk under `uploads/` | The database holds names and hierarchy; the disk is a dumb blob store. |

Every stored name that still reads `desktop_mode_*` / `desktop-mode-*` is
the pre-rebrand spelling and is **frozen**: those are tables, options and
meta keys holding rows on live installs. Renaming a constant does not
migrate anything — it points the code at an empty place. A real rename goes
through `includes/migrations.php`. See [AGENTS.md](../AGENTS.md) for the
full list of frozen values.

## Entity–relationship diagrams

Neither diagram shows a MySQL `FOREIGN KEY`, because there are none —
WordPress Core declares none either. Integrity is kept in code: the Files
cascade-cleanup hooks, the tombstones table, and the daily prune cron.

### Files and sharing

Six tables. `file_placements` is the desktop itself: one row per tile, with
its position and a polymorphic reference (`file_type` + `file_ref`) to
whatever the tile stands for. Dotted lines are those polymorphic references;
solid lines are plain id columns.

```mermaid
erDiagram
    wp_users ||--o{ desktop_mode_stored_files : "owner_id"
    wp_users ||--o{ desktop_mode_folders : "owner_id, trashed_by"
    wp_users ||--o{ desktop_mode_file_placements : "owner_id, trashed_by"
    wp_users ||--o{ desktop_mode_folder_shares : "invited_by"
    wp_users ||--o{ desktop_mode_share_user_decisions : "user_id"
    desktop_mode_folders |o--o{ desktop_mode_file_placements : "parent_id (0 = desktop)"
    desktop_mode_folders |o--o{ desktop_mode_file_placements : "trashed_via_folder"
    desktop_mode_file_placements }o..o| desktop_mode_folders : "file_ref when file_type = folder"
    desktop_mode_file_placements }o..o| desktop_mode_stored_files : "file_ref when file_type = upload"
    desktop_mode_file_placements }o..o| wp_posts : "file_ref when file_type = post / attachment"
    desktop_mode_file_placements }o..o| wp_users : "file_ref when file_type = user"
    desktop_mode_folders ||--o{ desktop_mode_folder_shares : "folder_id when target_type = folder"
    desktop_mode_stored_files ||--o{ desktop_mode_folder_shares : "folder_id when target_type = file"
    desktop_mode_folder_shares ||--o{ desktop_mode_share_user_decisions : "share_id"
    wp_posts }o..o| desktop_mode_stored_files : "_openstation_stored_file_id (attachment created from an upload)"

    desktop_mode_stored_files {
        bigint id PK
        bigint owner_id FK
        varchar display_name
        varchar disk_name "UUID, no extension; bytes on disk"
        bigint size_bytes
        varchar mime
        bigint created_at_ms
        bigint updated_at_ms
    }
    desktop_mode_folders {
        bigint id PK
        bigint owner_id FK
        varchar name
        varchar share_mode "diagnostic only"
        longtext share_meta "diagnostic only"
        bigint updated_at_ms
        bigint trashed_at_ms "NULL = active"
        bigint trashed_by FK
        longtext trashed_meta
    }
    desktop_mode_file_placements {
        bigint id PK
        bigint owner_id FK
        bigint parent_id FK "0 = desktop root"
        varchar file_type "folder, upload, post, attachment, user, shortcut"
        varchar file_ref "id of the referenced row"
        int x
        int y
        int sort_order
        longtext meta
        bigint trashed_at_ms "NULL = active"
        bigint trashed_by FK
        bigint trashed_via_folder FK
        longtext trashed_meta
    }
    desktop_mode_file_tombstones {
        bigint id PK
        varchar kind "post, media, user, agent, chat, comment, drag"
        bigint ref_id "id of the deleted row"
        bigint removed_at_ms
    }
    desktop_mode_folder_shares {
        bigint id PK
        varchar target_type "folder or file"
        bigint folder_id FK "folders.id or stored_files.id"
        varchar principal_type "user or role"
        varchar principal_ref "user id or role slug"
        varchar capability "read or write"
        varchar state "pending, accepted, ..."
        bigint invited_by FK
        bigint invited_at_ms
        bigint decided_at_ms
    }
    desktop_mode_share_user_decisions {
        bigint id PK
        bigint share_id FK
        bigint user_id FK
        varchar state
        bigint decided_at_ms
    }
```

`file_tombstones` has no edges on purpose: it records ids of rows deleted
*outside* the plugin (a post, an attachment, a user, an agent, a chat, a
comment) so clients can drop the tiles that pointed at them.

### Core tables, agents and games

The two custom post types, the agent rows in `wp_users`, and the two Games
tables.

```mermaid
erDiagram
    wp_users ||--o{ wp_usermeta : "user_id"
    wp_users ||--o{ wp_posts : "post_author"
    wp_posts ||--o{ wp_postmeta : "post_id"
    wp_posts ||--o{ wp_comments : "comment_post_ID"
    wp_comments ||--o{ wp_commentmeta : "comment_id"
    wp_posts }o..o| wp_users : "_desktop_mode_agent_chat_agent_id (chat to its agent)"
    wp_users ||--o{ desktop_mode_game_scores : "user_id"
    wp_users ||--o{ desktop_mode_game_challenges : "challenger_id"
    wp_users ||--o{ desktop_mode_game_challenges : "recipient_id"

    wp_users {
        bigint ID PK
        varchar user_login
        varchar user_email
        varchar display_name "agents: _desktop_mode_agent = 1 in usermeta"
    }
    wp_posts {
        bigint ID PK
        bigint post_author FK
        varchar post_type "desktop_mode_chat, wpd_note, plus Core types"
        varchar post_status
    }
    desktop_mode_game_scores {
        bigint id PK
        varchar game
        bigint user_id FK
        bigint score
        longtext meta
        bigint created_at_ms
    }
    desktop_mode_game_challenges {
        bigint id PK
        varchar game
        bigint challenger_id FK
        bigint recipient_id FK
        bigint score_to_beat
        longtext score_meta
        varchar state "pending, accepted, declined, completed"
        varchar result
        bigint result_score
        longtext result_meta
        bigint created_at_ms
        bigint decided_at_ms
        bigint completed_at_ms
        bigint updated_at_ms "Heartbeat high-water mark"
    }
```

## Modules and the stores they write

A module per row, a store per column. Read down a column to answer "who
writes to options?"; read along a row to see everything a module touches.
The sections below name the exact tables and keys.

| Module | Own tables | `wp_users` + usermeta | `wp_posts` + postmeta | `wp_commentmeta` | `wp_options` | Transients | Disk |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Files | ● | ● | ● | | ● | | ● |
| Folder sharing | ● | | | | | | |
| Games | ● | ● | | | ● | | |
| Agents | | ● | ● | | ● | ● | ● |
| Notes | | ● | ● | | ● | | |
| Recycle Bin | | | ● | ● | ● | | |
| Presence | ● | | | | ● | | |
| Network | | ● | | | ● | ● | |
| Preferences and session | | ● | | | ● | | |
| First run | | ● | | | ● | | |
| App Framework `Store` | | ● | | | ● | | |
| Desktop themes | | | | | ● | | ● |
| Media Library | | | ● | | ● | | |
| AI Copilot | | | | ● | ● | | |
| OAuth relay | | | | | | ● | |
| PWA | | ● | | | | ● | |
| Content changes feed | | | | | ● | | |
| Pulse Monitor | | | | | ● | | |
| Caches: content graph, Woo, feeds, stats | | | | | ● | ● | |
| Migrations | | | | | ● | | |

## Plugin-owned tables

Six belong to Files (desktop tiles and sharing), two to Games and one to
Presence. The first eight are created on activation and, if missing, lazily
on `init`, `admin_init` and `rest_api_init` whenever the schema-version
option does not match the constant (`includes/desktop-files/schema.php`,
`includes/games/schema.php`). `includes/presence-store.php` creates the last
one when it first needs it. Timestamps are epoch milliseconds in `BIGINT`
columns, not `DATETIME`.

Every per-site table, `openstation_presence` included, is also named on
`$wpdb` (`openstation_register_wpdb_tables()` in `includes/multisite.php`),
as Core names its own: SQL reads `{$wpdb->desktop_mode_file_placements}`,
never a prefix glued on by hand, and `switch_to_blog()` re-prefixes it with
Core's tables. A query on these tables that has no WordPress API carries a
scoped `phpcs:ignore` that says so.

| Table | Module | What it holds | Created by |
|---|---|---|---|
| `desktop_mode_stored_files` | Files | One uploaded file per row. The bytes live at `uploads/desktop-mode-files/{owner_id}/{disk_name}`; the table is the only source of name, size and MIME. | `dbDelta` |
| `desktop_mode_folders` | Files | Desktop folders. `share_mode` and `share_meta` are diagnostic leftovers; visibility is computed from `folder_shares`. | `dbDelta` |
| `desktop_mode_file_placements` | Files | One row per desktop tile: position (`x`, `y`, `sort_order`), parent folder (`0` = desktop root) and what the tile stands for. `file_type` + `file_ref` is polymorphic: `folder`, `upload`, `post`, `attachment`, `user`, `shortcut`. The `trashed_*` columns carry the Recycle Bin. | `dbDelta` |
| `desktop_mode_file_tombstones` | Files | Ids of rows deleted outside the plugin (posts, media, users, agents, chats, comments) so clients drop orphaned tiles. | `dbDelta` |
| `desktop_mode_folder_shares` | Folder sharing | Access grants. `target_type` decides whether `folder_id` names a folder or a stored file; `principal_type` + `principal_ref` is a user id or a role slug. | `CREATE TABLE IF NOT EXISTS` |
| `desktop_mode_share_user_decisions` | Folder sharing | Each user's accept / decline of a grant (unique per share + user). | `CREATE TABLE IF NOT EXISTS` |
| `desktop_mode_game_scores` | Games | One row per finished play: game, user, score, free-form meta. | `dbDelta` |
| `desktop_mode_game_challenges` | Games | A challenge between two users with its state machine and result. | `dbDelta` |
| `openstation_presence` | Presence | One row per user: when they were last seen, last active and last set as away. | `CREATE TABLE IF NOT EXISTS` |

The two sharing tables deliberately bypass `dbDelta`: its `DESCRIBE`-based
detection can miss an existing table on some MySQL / MariaDB setups and
then issue a bare `CREATE TABLE` that fails. Their `ensure_*` helpers check
`INFORMATION_SCHEMA` and use `CREATE TABLE IF NOT EXISTS`; the schema file
explains the history. Multisite gets one set of tables per site through
`$wpdb->prefix`.

## Custom post types (`wp_posts`)

| `post_type` | Module | What it is |
|---|---|---|
| `desktop_mode_chat` | Agents | One conversation with an AI agent. The post belongs to the human; the agent is in meta. Registered with every capability mapped to `do_not_allow`: only the module's own routes read or write it, gated on `post_author`, so the generic post abilities cannot reach another user's transcript. |
| `wpd_note` | Notes | One sticky note on the desktop. |

## User meta (`wp_usermeta`)

Keys with a leading underscore are private (hidden from REST and the
profile screen). AI agents are ordinary `wp_users` rows flagged with
`_desktop_mode_agent`, so their whole profile lives here too.

| `meta_key` | Module | Content |
|---|---|---|
| `desktop_mode_mode` | Core | The user's opt-in: `1` turns the shell on. |
| `openstation_enabled_at` | First run | Epoch seconds of the user's first enable; absent until then. Written by `openstation_record_user_enabled()` from the admin-bar toggle and the portal. |
| `desktop_mode_os_settings` | Preferences | Every OpenStation Preferences value (appearance, windows, navigation, features), including `openWindowsAs` (`default`, `maximized`, `focused`; default `default`). REST-synced through `/wp-json/desktop-mode/v1/os-settings`. |
| `desktop_mode_session`, `desktop_mode_session_{blog_id}`, `desktop_mode_session_network` | Session | Open windows and their geometry for restore. The second is for the other sites of a multisite, the third for its network admin. |
| `desktop_mode_default_window` | Core | The window that opens on arrival. |
| `desktop_mode_file_associations` | Files | Which app opens each file type. |
| `desktop_mode_pwa_state` | PWA | Install / prompt state. |
| `desktop_mode_seen_intros` | Onboarding | Intros already shown, as a list of slugs. The shell tour writes three: `shell-tour` (do not auto-start it again), then `shell-tour-skipped` or `shell-tour-done` for how the run ended. Those two replace each other, so only the latest run counts; skipped is what puts the relaunch icon on the desk. "Reset what's-new dialogs" clears the list. |
| `desktop_mode_rebrand_notice` | Onboarding | Rebrand notice dismissed. |
| `desktop_mode_game_playtime` | Games | Lifetime play time per game. |
| `desktop_mode_game_playtime_days` | Games | Play time per day (rolling window). |
| `openstation_station_home_card_preferences` | Station Home | Which home cards are shown or hidden. |
| `openstation_app_store` | App Framework | The `Store` contract with `user` scope, a key → value map. Plugins stores `desktop-mode-plugins:installed-view` here (`cards` or `table`, default `cards`). The same name with `site` scope is an option. |
| `_desktop_mode_last_login_at` | Users | Last login time. |
| `openstation_network_link` | Network | One row per account on another install linked to this user, `<issuer id>|<source user id>`; a hop token from that account logs this user in. Written only when a link request this user started comes back (see [network.md](./network.md#login-on-arrival)). |
| `openstation_network_link_labels` | Network | The site, name and email of each linked account, keyed like the links, for the Network window. |
| `openstation_network_link_declined` | Network | Issuer ids the user declined to link, so the offer is not asked again. |
| `_desktop_mode_has_notes` | Notes | Cache `{rev}:{0|1}` of whether the user has notes; `rev` comes from the `desktop_mode_notes_rev` option. |
| `_desktop_mode_agent` | Agents | `1` marks this `wp_users` row as an AI agent rather than a person. |
| `_desktop_mode_agent_abilities`, `_desktop_mode_agent_created_by`, `_desktop_mode_agent_description`, `_desktop_mode_agent_face`, `_desktop_mode_agent_face_seed`, `_desktop_mode_agent_instructions`, `_desktop_mode_agent_model`, `_desktop_mode_agent_rate_limit`, `_desktop_mode_agent_runs`, `_desktop_mode_agent_triggers`, `_desktop_mode_agent_vibes` | Agents | The agent's profile and run log, on its own user row. `includes/agents/store.php` owns every key. `_desktop_mode_agent_created_by` is a `wp_users.ID`. |

## Post meta and comment meta

| `meta_key` | On | Content |
|---|---|---|
| `_desktop_mode_trash_user_id` | posts, comments | Who sent the row to the Recycle Bin (→ `wp_users.ID`). |
| `_desktop_mode_trash_time_gmt` | posts, comments | When it was sent there. |
| `_desktop_mode_width`, `_desktop_mode_height` | attachments | Cached image dimensions for the Media Library; a one-time backfill is flagged by the `desktop_mode_media_dims_backfilled` option. |
| `_openstation_stored_file_id` | attachments | The stored file this attachment was created from (→ `desktop_mode_stored_files.id`). |
| `_openstation_stored_file_key` | attachments | Deduplication key of that stored file. |
| `_desktop_mode_ai_analysis` | comments | Verdict written by the on-demand `desktop-mode/analyze-comment` ability. |
| `_desktop_mode_agent_chat_agent_id` | `desktop_mode_chat` | The agent the conversation is with (→ `wp_users.ID`). |
| `_wpd_note_x`, `_wpd_note_y`, `_wpd_note_z`, `_wpd_note_color`, `_wpd_note_seed` | `wpd_note` | Where the note is, its color, and the seed of its tilt. |
| `_wpd_note_converted_post` | `wpd_note` | The post made from the note (→ `wp_posts.ID`). |

## Options (`wp_options`)

| `option_name` | Module | Content |
|---|---|---|
| `desktop_mode_files_schema_version` | Files | Installed schema version; a mismatch triggers the lazy install. |
| `desktop_mode_games_schema_version` | Games | Same, for the two Games tables. |
| `desktop_mode_migration_version` | Migrations | Last data migration applied (`includes/migrations.php`). |
| `desktop_mode_extended_options` | Preferences | Site-wide extended options: Media Library enhancement, Games, AI agents, OpenStation Network, Pulse Monitor visitor counting (`pulse_visitors`, default `false`), plus `window_prewarm` and `admin_asset_cache` (both default `true`; administrator opt-outs apply on shell reload). |
| `openstation_role_navigation` | Preferences | Navigation items hidden by role, whether admin menus, apps or OpenStation controls: role slug → list of navigation item ids (`autoload = no`). A role with nothing hidden has no entry; ids and roles nothing registers right now are kept. Read and written through `includes/role-navigation.php`. |
| `openstation_role_navigation_shell_ids` | Preferences | Which of the ids above are apps or OpenStation controls, as a flat list (`autoload = no`). Only these reach the browser, as `roleHiddenNav`. Written by the same save when such an item is hidden. |
| `desktop_mode_desktop_themes` | Desktop themes | Themes uploaded as ZIPs and the active selection; their files go to `uploads/desktop-mode-themes/`. |
| `desktop_mode_agents_defaults_seeded` | Agents | Flag: default agents already created. |
| `desktop_mode_media_dims_backfilled` | Media | Flag: dimensions backfill done. |
| `desktop_mode_notes_rev` | Notes | Global notes revision; invalidates the per-user cache. |
| `desktop_mode_terms_cache_version` | Content graph | Cache version for terms. |
| `openstation_presence_storage` | Presence | `{ ready, completed_at_ms, legacy_digest }`: whether the table has the data of the option below (`autoload = no`). |
| `_desktop_mode_presence` | Presence | Every user's presence, for a site whose table cannot be created (`autoload = no`). Otherwise kept as it was for a rollback: see [Presence storage migration](./migration-presence-storage.md). |
| `_desktop_mode_content_changes_log` | Content changes | Recent content changes for the feed, capped at 100 entries (`autoload = no`). |
| `openstation_pulse_log` | Pulse Monitor | `{ seq, entries }`: the rolling log of site-wide requests relayed to listening monitors over Heartbeat, at most 200 rows and two minutes old (`autoload = no`). A row is `{ seq, ts, kind, status, error, user }`; no URL, IP or user agent. Written on `shutdown` only while someone listens, at most once a second (comments, publishing and orders excepted); with a persistent object cache the log lives in the cache (group `openstation_pulse`, key `log`) instead. See [Pulse Monitor](pulse-monitor.md). |
| `openstation_pulse_gate` | Pulse Monitor | Unix ms of the last log write (`autoload = yes`, so checking it is free). Spaces the log writes out to one a second when there is no persistent object cache (with one, the gate is a one-second cache key in the same group). |
| `openstation_pulse_listeners` | Pulse Monitor | Listener leases, user id → unix expiry (`autoload = yes`, read on every request's `shutdown`). A Heartbeat tick from a mounted monitor extends its user's lease for three minutes, rewriting it past half-life only. |
| `_desktop_mode_recycle_bin_change_ts` | Recycle Bin | Timestamp of the last bin change, for the badge (`autoload = no`). |
| `openstation_app_store` | App Framework | The `Store` contract with `site` scope. |
| `openstation_installed_at` | First run | `{ at, via }`: when the plugin was activated (`autoload = no`). `via` is `activation` from the activation hook, `backfill` when reconstructed on `admin_init` for an install that predates the stamp; a backfilled age reads as unknown everywhere. |
| `openstation_activated_by` | First run | ID of the user who last activated the plugin, `0` when nobody was logged in (WP-CLI, a Playground Blueprint). Written by `openstation_record_activator()` on every activation; the welcome dialog shows only to this user. |
| `openstation_first_enabled_at` | First run | `{ at, via }`: the first time any user turned OpenStation on (`autoload = no`). Written by `openstation_record_user_enabled()`. On a site that already had users in the shell, `openstation_record_installed()` and migration 10 write `at: 0, via: backfill` instead. Its presence is what stops the activation nudge. |
| `openstation_network_keypair` | Network | The keys this install signs its requests with, made on first use. A network option on a multisite, like the two below. |
| `openstation_network_hub` | Network | The hub this install belongs to, with its public key and its list of sites as last fetched. |
| `openstation_network_members` | Network | On a hub, the installs that joined it, with their public keys. |
| `openstation_hop_{hash}` | Network | One row per login token spent here, so that none works twice. The value is the token's expiry, and the next token sweeps the dead rows. In the main site's table on a multisite. |
| `openstation_agent_job_{uuid}` | Agents | Owner, agent, bounded message/history, source, timestamps, status, result/error, and per-round `progress` (tool names, arguments, errors, token `usage` and `model` so far, last update time; no tool outputs), and an internal `heartbeat` (the worker's last sign of life, not returned by the status route). Retained for one day (`autoload = no`). |
| `openstation_agent_job_claim_{uuid}` | Agents | Atomic execution claim, retained with the job; never recycled for retries (`autoload = no`). |
| `openstation_agent_job_active_{owner}_{agent}` | Agents | Admission slot: the job's UUID and its deadline. Released on completion/failure, expiry or cleanup, or when the job's worker has gone silent past the stale bound (`autoload = no`). |
| `desktop_mode_ai_platform`, `desktop_mode_comments_ai_moderation` | Migrations | Nothing uses these. Migrations delete what an old site still has. |

## Transients

Caches with an expiry. They live in `wp_options` under the `_transient_`
prefix unless a persistent object cache is installed. None is a source of
truth; every one regenerates.

| Name | Module | Content |
|---|---|---|
| `desktop_mode_cg3_{hash}` | Content graph | The computed content graph. |
| `desktop_mode_oauth_state_{state}` | Auth | State of an OAuth flow in progress. |
| `desktop_mode_woo_customer_plan`, `desktop_mode_woo_customer_spend`, `desktop_mode_woo_product_total`, `desktop_mode_woo_product_plan`, `desktop_mode_woo_coupon_plan` | WooCommerce | Customer, product and coupon aggregates read from Woo's `wc_orders`, `woocommerce_order_items` and `woocommerce_order_itemmeta`. |
| `openstation_woo_coupon_given_{coupon_id}` | WooCommerce | What a coupon has taken off the latest paid orders. |
| `dm_user_insights_{id}` | User edit | Computed insights for one user; cleared when the account is edited. |
| `dmtcnt_v{version}_{taxonomy}_{tier}`, `dmwco_v{version}_{taxonomy}_l{limit}_{tier}` | Posts | The `/term-counts` map and the `/tag-cooccurrence` pairs. `version` is `desktop_mode_terms_cache_version`, bumped whenever the post→term graph changes; `tier` hashes the statuses the caller may read, and the caller's id when their own posts count. |
| `desktop_mode_about_feed_v1`, `desktop_mode_about_feed_failure_v1`, `desktop_mode_about_feed_stale_v1` | About | The news feed and its failure / stale states. |
| `desktop_mode_living_tree_snapshot` | Living Tree | Wallpaper snapshot. |
| `desktop_mode_site_views_meta` | Stats | Site views metadata. |
| `desktop_mode_post_stats_all`, `desktop_mode_post_stats_own_{user_id}` | Stats | Posts per month and status, for users who edit others' posts and for each author who does not. |
| `dm_media_usage_{attachment_id}_{bucket}_v1` | WP Explorer | Where a media file is used. `bucket` is `edit` or `read`, by capability; each row is gated again after the read. |
| `openstation_content_buf_{user_id}` | Content changes | Changes made by a request that redirected, until the user's next page announces them. Expires after a minute. |
| `openstation_ai_plugins_{hash}` | AI Copilot | A plugin search on WordPress.org. |
| `openstation_dbg_{hash}` | Developer tools | The debug events of one session and channel. Expires after an hour. |
| `desktop_mode_agent_user_rate_{invoker}_{YmdH}`, `openstation_agent_rate_{agent}_{YmdH}` | Agents | Hourly invocation counters, one per human invoker and one per agent, bucketed by the UTC hour. They expire after an hour. |
| `openstation_shell_build` | PWA | Hash of the shell bundles, used to detect a deploy. |
| `dm_pwsz_map` | Plugins | On-disk size of each plugin. |
| `dm_pwbrowse_{hash}`, `dm_pwinfo_{hash}`, `dm_pwreviews_{hash}`, `dm_pwfeatured_v1` | Plugins | What WordPress.org answered: searches, details, reviews and the featured list. |
| `_dm_{kind}_throttle_{requester}_{target}` | Users | One-per-minute throttle for the Users window's per-user emails; `kind` is `pw_reset`, `welcome` or `custom`. Expires after a minute. |
| `openstation_hop_offer_{user_id}` | Network | The offer to link the user's account on an install a switch just arrived from: that install and its shell. Ten minutes. |
| `openstation_hop_link_{user_id}` | Network | The single-use link request the user started, `{ id, iss }`, until a token carrying it returns. Ten minutes. |
| `openstation_hop_linked_{user_id}` | Network | The install a link was just made with, for the shell to say so once. A minute. |
| `openstation_plugins_handoff_{user_id}` | Windows | The screen a plugin redirected a plugins window to, held for the plugins screen the window went back to, which opens it in a window of its own. Expires after a minute. |

The Plugins app also uses the `desktop-mode-plugins` object-cache group for
in-request caching.

## Upload folders (`wp-content/uploads/`)

| Folder | Module | Content |
|---|---|---|
| `desktop-mode-files` | Files | Bytes of each stored file, as `{owner_id}/{disk_name}`; `disk_name` is an extension-less UUID. |
| `desktop-mode-themes` | Desktop themes | Uploaded desktop themes. |
| `desktop-mode-agent-faces` | Agents | Generated agent face images. |

## Cron hooks

| Hook | When | Use |
|---|---|---|
| `desktop_mode_files_daily_prune` | Daily | Sweeps ZIP temp files and reconciles stored files against the disk. |
| `desktop_mode_presence_daily_prune` | Daily | Prunes the presence table. |
| `openstation_network_refresh_list` | Once, when the list is an hour old | Fetches the hub's list of sites. |
| `openstation_agent_job_run` | Once per job, with its UUID | Executes a queued invocation once. |
| `openstation_agent_job_cleanup` | Once per job, a day later | Deletes job input/result and its claim. |
| `desktop_mode_ai_analyze_comment`, `desktop_mode_ai_analyze_post`, `desktop_mode_ai_analyze_term` | Never | Migrations unschedule what an old site still has. |

## URL parameters

The plugin's own parameters, as the server reads them. Bookmarks, embeds
and links from other installs have them, and a new spelling breaks those.

| Parameter | Module | Use |
|---|---|---|
| `desktop_mode_portal` | Portal | Another address of the desktop. It redirects to the shell screen, with the URL it was in as `target`. |
| `desktop_mode_portal_intent` | Portal | Goes with it when the user asked for that page, so the shell opens it on top of the restored session. |
| `desktop_mode_classic` | Portal | Shows a page as classic wp-admin to a user who has the shell on. The title bar's Detach button uses it. |
| `openstation_solo` | Portal | Starts the shell with only the window it names: see [Desktop host](./desktop-host.md#solo-mode). |
| `openstation_overview` | Portal | Starts the shell in the overview, after a switch from the overview of another site. |
| `openstation_chromeless` | Windows | The page is inside a window: no admin menu, bar or footer. |
| `openstation_menu_refresh` | Windows | Asks `admin.php` for what the shell shows from plugins, to refresh it without a reload. |
| `openstation_profile_sections` | Users | Narrows the profile screen to the sections that plugins add. |
| `openstation_sw` | PWA | The service worker, on a host that does not pass `/openstation/sw.js` on to WordPress. |
| `openstation_hop`, `openstation_hop_from`, `openstation_hop_link`, `openstation_hop_return` | Network | A switch to another install: the login token, the direction of the slide, the link request and the shell to go back to. |

## Ids in saved choices

A choice is saved as the id of what the user picked. Once that id has
another name, the wallpaper falls back to the default, the widget leaves
the desktop, and the file opens in its default app again. The test fails
when an id of this table is gone. It does not ask for a new one, so add it
yourself.

| Id | Kind | Saved in |
|---|---|---|
| `galaxy`, `space`, `holomesh`, `pulsemesh`, `dark`, `aurora`, `sunset`, `forest`, `mono`, `wp-animated-logo`, `wp-snow`, `wp-pulse`, `wp-living-tree` | Wallpaper | `desktop_mode_os_settings` |
| `desktop-mode/heartbeat`, `desktop-mode/recent-comments`, `desktop-mode/post-stats`, `desktop-mode/site-views`, `desktop-mode/jazz-quote`, `desktop-mode/starter`, `desktop-mode/notes`, `desktop-mode/focus-timer`, `desktop-mode/pulse` | Widget | `desktop-mode-widgets`, in the browser |
| `wp-post-editor`, `wp-media-editor`, `wp-user-profile`, `wp-term-editor`, `wp-comment-editor`, `browser-navigate`, `desktop-mode-link-opener`, `desktop-mode-embed-opener` | File opener | `desktop_mode_file_associations` |

## Browser storage

`localStorage`, but for the last row, which is `sessionStorage`. None of it
reaches the database.

| Key | Module | Content |
|---|---|---|
| `desktop-mode-os-settings` | Preferences | The settings as last saved, for when the page does not bring them. |
| `desktop-mode-widgets`, `desktop-mode-widgets-geometry`, `openstation-widgets-geometry-frame`, `desktop-mode-widgets-docked-heights` | Widgets | Which widgets are on, where the floating ones are, the size of the desktop at that moment, and the heights in the column. |
| `os.widget.{widget_id}.{key}` | Widgets | What a widget keeps through `ctx.storage`. |
| `desktop-mode-native-window-geometry` | Windows | The size each native window had, and whether it was maximized. |
| `desktop-mode-snap-to-grid` | Windows | Whether windows snap to the grid. |
| `desktop-mode:root-sort-mode` | Files | How the icons on the desktop are sorted. |
| `desktop-mode-notice-dismissed:{user_id}` | Components | The notices this user closed. |
| `desktop-mode-mio-position` | Mio | Where Mio rests. |
| `desktop-mode/corkboard-node-style` | Content graph | Whether the graph draws discs or icons. |
| `desktop-mode/alphabet-soup-mode`, `desktop-mode/alphabet-soup-size`, `desktop-mode/alphabet-soup-played`, `desktop-mode/alphabet-soup-sound`, `desktop-mode/inkfall-mode`, `desktop-mode/inkfall-sound` | Games | The last choices in each game, and the puzzles played today. |
| `os-tagcloud-positions:{site}`, `os-tagcloud-positions:fallback` | Posts | Where the user dragged the tags of the cloud. The second is for a page whose address cannot be read. |
| `desktop-mode/release-art:v1:{branch}` | Update card | The name and album art of a WordPress release. |
| `openstation-hop-direction` | Network | The side the next shell slides in from. |

## Related

- [Files on the Desktop](./files-on-desktop.md) — the registry and the
  placements model from the plugin author's side.
- [Folder Sharing](./folder-sharing.md) — the ACL model on top of
  `folder_shares` and `share_user_decisions`.
- [Architecture](./architecture.md#preference-persistence) — preference
  and session persistence in detail.
- [Multisite](./multisite.md) — session scoping across a network.
