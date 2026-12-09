=== OpenStation – Admin Dashboard Notes, Custom Dashboard, AI Assistant & PWA ===
Contributors: automattic, allterraindeveloper, epeicher, mmtr86, nickhamze, nuriapena
Tags: admin dashboard, notes, sticky notes, dashboard notes, custom dashboard
Requires at least: 6.0
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 1.1.23
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

A productivity desktop and custom dashboard for wp-admin: windows, dark mode, dashboard notes, an AI assistant, and a progressive web app (PWA).

== Description ==

**wp-admin forgets. OpenStation doesn't.**

You know the moment. You're deep in a post and you need one image from the Media Library. You click over, find it, click back, and everything you had going is gone. Your scroll position, your half-typed thought, the three other things you had queued up in your head.

That's not a bug you hit. That's the design. wp-admin shows you one screen at a time, and every navigation throws the last one away. It has worked this way since 2003, like a fridge that empties itself every time you close the door.

WordPress has rebuilt almost everything else. The editor, the site editor, the patterns, the styles. The admin's one-screen-at-a-time model is the layer nobody touched.

OpenStation touches it.

https://www.youtube.com/watch?v=g5MLB3WMlCc

Install it and admin screens become draggable, resizable windows. Edit a post while the Media Library sits open next to it. Drag an image from one window straight into the other. Keep comments open in the corner. Reload the browser and your window layout — open pages, positions, sizes, and window states — comes back where you left it.

OpenStation itself is free, GPL, and opt-in per user. One click in the admin bar turns it on for you. One click turns it off. Nobody else on your site sees anything change, and deactivating the plugin restores the classic admin exactly. Prefer the classic admin look while you keep the windows? Switch on the Legacy theme. No Core patches and no lock-in. Optional AI providers may charge for their service.

Built and maintained by [Automattic](https://automattic.com), the company behind WordPress.com, Jetpack, WooCommerce, and Tumblr.

= Work on more than one thing at once =

Admin pages open as windows, including pages added by most other plugins. Drag them, resize them, snap them, tile them, minimize them to a taskbar. The admin menu becomes a dock of icons. Two editors open at once is one click away.

= Never lose your place =

Moving between open windows leaves each page in place. Across reloads, OpenStation remembers your open pages, window positions, sizes and states, virtual desktops, and focus. Closing a window with unsaved changes warns you first.

= A desk you can actually put things on =

Drop posts, media, and links right onto the wallpaper. Sort them into folders. Trash them to a Trash that actually holds things. The stuff you're working on this week can just sit out where you can see it.

= One desktop per job =

Virtual desktops, the way your operating system does them. One for writing. One for the store. One for comment triage. One for that redesign you keep poking at. Switch between them without closing anything.

= Find anything with Cmd+K =

The full WordPress command palette, plus slash commands from your plugins, all under one keystroke. Turn on the optional AI assistant and you can ask it things like "which post had the comment asking for the recipe?" and it searches your own content to answer. (Requires an AI provider configured in Settings → Connectors on WordPress 7.0+. Details under "External services" below.)

= See how your site fits together, orphan pages included =

The Corkboard is an interactive, zoomable map of how your posts, pages, and products link to each other. Pan around it. Find orphan pages that nothing links to, and link them in. Find the hubs.

= Running a store? =

Orders, Products, Coupons, and Customers become browsable folders with stock and sale ribbons. Open a customer to see their lifetime spend and what they buy most. Follow a product to its buyers, or a coupon to who redeemed it.

= Make it yours =

Build the custom dashboard you actually want. Dark mode by default, with a light theme one click away. Wallpapers, from color presets to animated scenes to your own photo. Live dashboard widgets pinned to the desktop: drafts, stats, recent comments, a focus timer. Write dashboard notes in the Note Pad widget, or straight on the wallpaper, and pin them to the desktop. Uploadable desktop themes, including a built-in Legacy theme that brings the classic admin look and the old WordPress blue back in one click. And Mio, a soft-body desk companion that drifts across your wallpaper and gets bumped around by your windows. Off by default. You'll turn it on.

= Sticky notes on the admin dashboard =

Write notes in the Note Pad widget or straight on the wallpaper and pin them to the admin dashboard like sticky notes. Keep a note private or, from Contributor up, share it with everyone who uses OpenStation, and turn a note into a draft post when it grows up.

= A multisite dashboard =

On a multisite network, OpenStation works in the network admin too, keeps a separate desktop for each site, and lists every site in one switcher, so the multisite dashboard is one click from anywhere.

= Works on your phone =

On a phone, OpenStation becomes a mobile admin: full-screen apps, an app switcher, and a tab bar. Add it to your home screen and it runs as an installed progressive web app (PWA) that updates itself.

= For developers =

Extend OpenStation through documented PHP and JavaScript APIs. Register windows, icons, wallpapers, widgets, commands, and settings tabs through stable `openstation_register_*` PHP APIs and a typed JavaScript API; customize dock items through documented hooks; add AI tools with the WordPress Abilities API. Copy-paste examples live in the [developer docs on GitHub](https://github.com/WordPress/openstation/tree/trunk/docs).

= External services =

No external service is required for OpenStation's desktop interface. The optional AI Assistant, two user-initiated enrichment features, the journal on the About tab, an optional feedback form on deactivation and an optional one-time feedback form for active users make the external requests described below.

**AI Assistant**

The optional AI Assistant sends data to the **AI provider you configure in WordPress's Settings → Connectors** (for example OpenAI, Anthropic, or Google). Generation is routed through WordPress 7.0's built-in AI Client, which supplies the credentials stored in Connectors. The plugin never handles an API key itself. With no provider configured in Connectors, no external AI requests are made.

When the AI Assistant is enabled and a user invokes it (via Cmd+K or the slash-command palette):

* **What is sent:** the user's prompt, the conversation history for the active session, and tool-call metadata. The plugin's built-in tools (`search_posts`, `search_pages`, `search_comments`) run WordPress's native keyword search and may include excerpts of the matching posts/pages/comments in tool results, which are then sent back to the provider as part of the agentic loop.
* **When it is sent:** on user-initiated AI requests only. Nothing is sent automatically — posts, pages, comments and taxonomy terms are never analyzed in the background.
* **Why it is sent:** to obtain model completions and tool-call decisions that drive the AI Assistant.
* **Who provides the service:** whichever provider you configured in Settings → Connectors. Which provider (and endpoint) receives the data depends entirely on that configuration. Review the chosen provider's own terms and privacy policy (e.g. OpenAI, Anthropic, or Google).

**URL shortcut favicons**

When an authorized user creates a desktop shortcut to an external URL, OpenStation asks that URL for its page HTML and favicon so the shortcut can display the site's icon. The request is made from your WordPress server and sends the requested URL, the server's IP address, an OpenStation user-agent string, and normal HTTP request metadata to the operator of that site. This happens only when a user creates the shortcut. The destination site's terms and privacy policy apply.

**OpenStation journal (About tab)**

When a user opens the About page in OpenStation Preferences, OpenStation shows the latest posts from the OpenStation journal.

* **What is sent:** a request for the public RSS feed at `https://openstation.blog/feed/`. It is made from your WordPress server with WordPress's default user-agent string, which includes your WordPress version and your site's URL, along with the server's IP address and normal HTTP request metadata. Nothing about the user who opened the page is sent.
* **When it is sent:** only when someone opens the About page, and at most once every 30 minutes; in between, the cached copy is shown. Nothing is fetched when nobody visits About.
* **Why it is sent:** to show the project's latest news next to the version you are running.
* **Who provides the service:** [openstation.blog](https://openstation.blog/), the plugin's own site, operated by Automattic. Review the [WordPress.com Terms of Service](https://wordpress.com/tos/) and the [Automattic Privacy Policy](https://automattic.com/privacy/).

**Deactivation feedback**

When an administrator deactivates OpenStation, a dialog asks one optional question about why. Nothing is sent unless you click **Send and deactivate**; **Skip and deactivate** sends nothing, and both deactivate the plugin.

* **What is sent:** the reasons you ticked, the optional details you typed, the OpenStation, WordPress and PHP versions, your site language, whether the site is a network, how long OpenStation was installed, whether anyone on the site had turned it on (how many people, and how many days after install the first one did), whether the person deactivating had it on, the number of active plugins, and where the dialog was shown. Nothing that identifies you or your site: no URL, no site id, no email, no user name, no plugin names, and no IP address is stored. Each submission carries a random id used only to ignore an accidental retry.
* **When it is sent:** only when you click Send in the dialog shown on deactivation. There is no background ping.
* **Why it is sent:** to learn what did not work so it can be fixed.
* **Who provides the service:** the request goes from your server to [openstation.blog](https://openstation.blog/), the plugin's own site, operated by Automattic. Review the [WordPress.com Terms of Service](https://wordpress.com/tos/) and the [Automattic Privacy Policy](https://automattic.com/privacy/). Site owners can turn the dialog off with the `openstation_deactivation_feedback_enabled` filter.

**Usage feedback**

After you have had OpenStation on for a week, a small card asks once whether you have two minutes to say how it is going. Answering **No thanks** sends nothing, and it never comes back. Saying yes opens a short form with three optional questions and an optional email field. Nothing is sent unless you click **Send**; **Cancel**, Escape and the close button send nothing.

* **What is sent:** the answers you typed, the email address if you chose to type one (the field starts empty and is never filled in for you), your language, the OpenStation and WordPress versions, and how many days you have had OpenStation on. Nothing that identifies your site: no URL, no site id, no user name, and no IP address is stored. Without an email the submission is anonymous. Each submission carries a random id used only to ignore an accidental retry.
* **When it is sent:** only when you click Send in the form. There is no background ping.
* **Why it is sent:** to learn what works and what gets in the way. An email address, when given, is used only to follow up on the feedback.
* **Who provides the service:** the request goes from your server to [openstation.blog](https://openstation.blog/), the plugin's own site, operated by Automattic. Review the [WordPress.com Terms of Service](https://wordpress.com/tos/) and the [Automattic Privacy Policy](https://automattic.com/privacy/). Site owners can turn the prompt off with the `openstation_usage_feedback_enabled` filter.

**WordPress.org plugin information**

When an authorized user opens or refreshes parts of OpenStation's Plugins window, OpenStation may request public plugin details, update metadata, and review excerpts from WordPress.org. These requests send plugin slugs, the site's locale, and normal HTTP request metadata to WordPress.org. This information is used only to display and manage plugins. Review the [WordPress.org Privacy Policy](https://wordpress.org/about/privacy/).

OpenStation's OAuth relay does not contact a service by itself. Third-party plugins that configure the relay may contact their own providers and are responsible for disclosing those services.

== Installation ==

1. Install via **Plugins → Add New** (search for "OpenStation"), or upload the plugin folder to `/wp-content/plugins/`.
2. Activate the plugin through the **Plugins** screen.
3. Click the **desktop** icon in the admin bar's top-right corner. The admin reloads inside the desktop shell.
4. Click the same icon again at any time to return to the classic admin.

= Optional: enable the AI Assistant =

1. In **Settings → Connectors**, set up an AI provider (OpenAI, Anthropic, or Google). Requires WordPress 7.0+.
2. In OpenStation, open **OpenStation Preferences → Features** and turn on **AI assistant** (it's off by default).
3. Press **Cmd+K** (or **Ctrl+K**) anywhere in OpenStation to open the AI assistant.

== Frequently Asked Questions ==

= Isn't this just a gimmick? =

The desktop look is the visible part, so it's a fair question. But the look is a consequence, and the mechanism underneath is the point: windows hold their state, so switching tasks stops costing you your place. wp-admin is a single-document interface where every navigation destroys the last screen. OpenStation replaces that with the same concurrency model your operating system has used for decades. The research behind it goes back to Henderson and Card's "Rooms" paper at Xerox PARC in 1986. The wallpaper is just what that model looks like when you build it.

= Will this slow down my site? =

OpenStation's desktop interface and browser assets are loaded only inside wp-admin, and only for users who have turned it on. Its PHP integration still participates in normal WordPress request handling where needed, including tracking content changes, but visitors never receive the desktop UI.

= Does this change anything for users who don't opt in? =

No. The classic admin is untouched until a user toggles OpenStation on for themselves. Deactivating the plugin restores vanilla Core exactly.

= Does it work with my other plugins? =

Most plugin admin pages open as windows without special integration. Plugins that depend on running in the top-level browser context or use unusual navigation may need compatibility work. Plugins can also register their own native windows, widgets, and commands for a deeper integration.

= Does the plugin require an external service to function? =

No. The desktop shell, windowing, dock, taskbar, virtual desktops, widgets, wallpapers, and extension APIs work without an external service. The optional AI Assistant requires a configured AI provider. OpenStation also makes limited, user-initiated requests to resolve URL-shortcut favicons and display WordPress.org plugin information, fetches the OpenStation journal when you open the About page, offers an optional, one-click feedback form when you deactivate, and once asks active users whether they want to share feedback. See "External services" in the description.

= Does it patch WordPress core? =

No. Every feature is wired through public WordPress actions and filters.

= How do I turn OpenStation off for my user? =

Click the desktop icon in the admin bar a second time. The plugin can also be deactivated globally from the Plugins screen.

= Where do I get help? =

Ask on the [OpenStation support forum](https://wordpress.org/support/plugin/desktop-mode/) here on WordPress.org. From inside OpenStation, open Report a bug from the System dock tile, choose Question, and it takes you there with your question ready to paste. Bug reports and feature requests are welcome on [GitHub](https://github.com/WordPress/openstation/issues).

= Where is the developer documentation? =

In `docs/` inside the plugin, and on [GitHub](https://github.com/WordPress/openstation/tree/trunk/docs). The hook reference, JavaScript reference, bridge protocol, and copy-paste examples all live there.

== Screenshots ==

1. Real multitasking: your posts, your preferences, and the Trash open side by side as windows.
2. Make it yours: accent colours, wallpaper presets and animated scenes, and a dock on whichever edge you like.
3. Find anything with Cmd+K: the Site Assistant opens admin pages, runs commands, and answers questions about your content.
4. Give an AI agent its own instructions and tools, then set it to work on your posts, media, and comments.
5. Live widgets on the wallpaper: post stats, recent comments, drafts, a notepad, and more from your plugins.
6. Mio, your desk companion, tuned to whatever shape, colour, and mood suits you.
7. One desktop per job: keep writing, the store, and moderation on separate Spaces.
8. Games built into the desktop, with a scoreboard shared across everyone on your site.
9. Corkboard: a zoomable map of how your posts and pages link together.

== Credits ==

OpenStation is brought to you by [Automattic](https://automattic.com). The plugin is open source under GPLv2-or-later; contributions are welcome on [GitHub](https://github.com/WordPress/openstation).

= Third-party libraries =

The plugin bundles the following third-party JavaScript library, loaded on demand only when a feature that needs it is in use:

* **[PixiJS](https://pixijs.com/)** (MIT License) — used by the **Corkboard** window, built-in canvas wallpapers (e.g. the animated WordPress logo), the **Mio** desk companion, and the **Inkfall** typing game. PixiJS is loaded from the plugin's own `assets/vendor/` directory; no CDN requests are made.

= Data files =

The **Inkfall** game's word list (`assets/games/inkfall/words.txt`) is generated from the following sources (attribution also ships in the file's header):

* **[FrequencyWords](https://github.com/hermitdave/FrequencyWords)** by Hermit Dave (CC-BY-SA 4.0) — English word-frequency ranking derived from the OpenSubtitles corpus.
* **[english-words](https://github.com/dwyl/english-words)** by dwyl (Unlicense) — used as a validity filter.
* **[LDNOOBW English list](https://github.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words)** (CC-BY 4.0) — used as an exclusion filter.

== Changelog ==

= 1.1.23 =
* Compatibility: Tested with WordPress 7.2.
* Posts, Pages and Users: The windows now reopen on the layout you last picked, cards or the Details table.
* Desktop files: Creating folders, moving, trashing, restoring and downloading no longer fail with an invalid-nonce error after the desktop has been open for a long time.

= 1.1.22 =
* Security: Fix a stored cross-site scripting issue in pinned notes: a logged-in user could pin a public note whose Markdown ran script on other users' desktops. Sharing a note with everyone now takes the Contributor role or higher. See [GHSA-pf2p-cw9p-37rj](https://github.com/WordPress/openstation/security/advisories/GHSA-pf2p-cw9p-37rj). Update now.
* Security: Fix account linking across an OpenStation Network: a link to another install could plant an account-link offer that let a user of a peer install log in as the victim. Only sites with the OpenStation Network option on are affected. See [GHSA-q7wm-pg45-vwvg](https://github.com/WordPress/openstation/security/advisories/GHSA-q7wm-pg45-vwvg). Update now.
* Security: Fix authorization and file-handling gaps found in a security review: download paths, theme package file types, user and content read paths, folder sharing and games. See [GHSA-6675-4v72-vqrj](https://github.com/WordPress/openstation/security/advisories/GHSA-6675-4v72-vqrj).

= 1.1.21 =
* Prevent layout overflow in narrow windows. 
* Pages and Posts: Shift+click a checkbox to select a range of rows or cards
* Shell: Leave the arrow keys to a focused control that uses them
* Pages: Quick edit a page's title, slug, status, parent, order, template and comments
* Corkboard: Open a large site without freezing the browser
* Agents: Show an async job's tool calls while it runs and after it fails
* Users: Send a custom email to one user from the Users window
* Pages: Switch the selected pages to draft from the bulk bar
* Corkboard: Fit a large board in the window and draw it as dots when zoomed far out
* Pages and Posts: Add a row actions menu with the links plugins add to a row
* Agents: Report a dead background worker after minutes, not two hours
* Agents: Report the token usage so far on a failed or running async job
* Agents: Resume a pending chat job after a page reload
* Pages and Posts: Show the labels plugins add next to a row's title
* Factory: Build labeled issues and review contributor PRs end to end, run several jobs in parallel, hand decisions to maintainers on GitHub and Slack, and approve only on green CI

= 1.1.20 =
* Windows: Drag a window to the top edge to maximize it
* Fix off-site links being blocked in iframe sub-tabs
* Plugins: Keep plugin details links in their Thickbox modal
* Recycle Bin: Return every page of the REST list
* Mobile: Refresh tile badges when the app resumes
* AI Copilot: Stop re-running a tool call the model already made

= 1.1.19 =
* Mobile: Let a user keep classic wp-admin on their phone
* Route WooCommerce order row clicks to separate windows.
* App Framework: Serve bundled app assets when the plugin is symlinked
* Tooling: Add a software factory that builds factory-labeled issues into PRs
* Factory: Reproduce a bug before fixing it, and keep a job moving past a tooling gate failure
* Factory: Skip forked-subagent transcripts when computing a job's cost
* Pages: Fill the window with the Add Page editor
* Tooling: Add the pr-writer skill to the project skill library
* Readme: Record the security fixes of 1.1.17 and 1.1.18 in the changelog

= 1.1.18 =
* Security: Fix four authorization gaps found after 1.1.17: agent conversations were readable and writable by Editors through the generic post abilities, agents of another site were readable and runnable on multisite, the placement PATCH response and the recycle-bin listing returned the title of content the viewer could not read (the rest of CVE-2026-109592), and the WooCommerce stock field answered any `edit_posts` holder. See [GHSA-2chh-6p94-3c3r](https://github.com/WordPress/openstation/security/advisories/GHSA-2chh-6p94-3c3r). Update now.
* Tell apart script URLs that differ only in their query
* Release: Commit new translation JSONs in the bump commit
* I18n: Load the WooCommerce window's translations from the plugin
* MIO: Let response buttons write, for a choice after a conflict
* Resolve esbuild CSS syntax warnings in drafts widget notices
* Render inspector fact cards and chips using os-icon inside shadow DOM
* Users: Show the profile sections other plugins add in the native profile
* Extensions: Remove the Code Editor and Cron Manager extensions

= 1.1.17 =
* Security: Fix multiple authorization bypasses reachable by logged-in users, and one anonymous one: the phpMyAdmin extension answered unauthenticated requests on `local` environments (the extension is removed), the WP Explorer, dossier, window-link and heartbeat read paths let a Contributor or Subscriber read posts, comments and files they could not read in wp-admin, folder shares cascaded through a folder the sharer did not own, uploaded desktop themes could load external XML entities, and the OAuth relay failed open without a cookie. This also fixes the orphaned-placement half of CVE-2026-109592. See [GHSA-m4m2-2fjq-w8g9](https://github.com/WordPress/openstation/security/advisories/GHSA-m4m2-2fjq-w8g9). Update now.
* Enforce Core parity for spam and trash row actions.
* Prevent z-index occlusion during minimize/restore flights
* Drop menu entries plugins remove on admin_head
* Dock: Make it easier to find where to customize the menus
* Show plugins' own row links in the native Plugins window
* Add a security policy
* Notes: Render Markdown and checklists on pinned notes
* Notifications: Show notifications when the admin bar is hidden
* Extensions: Fix the base library's migration note
* Bring the README up to date with the code
* Add AI agent prompts and an openstation-extension skill

= 1.1.16 =
* Add stack-on-phone attribute to os-table
* Readme: Refresh the description and point questions to the support forum
* Trash: Show progress while posts move to the trash
* Switch to list tab on embedded editor back navigation

= 1.1.15 =
* Plugin: Point the Plugin URI at openstation.me
* Desktop files: Cascade-trash comment shortcuts when a comment is trashed
* Posts: Show "View" link for published posts
* Components: route properties assigned before upgrade through the class
* Native windows: load the kit tags a multi-tab window's wrap is made of
* Center empty state description when rail panel is widened
* Preferences: accent ink and links keep contrast with the picked accent
* Widgets: let a floating card grow to fit its content (opt-in)
* Widgets: End the drag that drags a card out of the column
* Remove plan-tracking labels from code comments
* Widgets: Fit a card dragged out of the column inside the work area
* Make repeater row button names unique

= 1.1.14 =
* Posts: hand the bulk-actions and columns filters the window mode
* Posts: add bulk restore action for trashed posts and pages
* Preserve table selection across search queries
* WP Explorer: Keep the details pane open and make it narrower
* Agents: carry token usage and the resolved model out of the runner
* Os-segmented: one tab stop with arrow-key roving
* Dock: Light the menu tile of every window under that menu
* Notes: Fix stray copies and lost text when converting a note
* Shell tour: Keep the open-window card on its dock tile
* Html: decide attribute omission on the value, not the composed text
* One handle-keyed script map for native windows and every other list
* Widgets: reflow floating cards when the desktop resizes
* Site assistant: Find unused media and where an item is used
* REST: Send PUT, PATCH and DELETE as POST with a method override
* Repair focus trap for shadow-DOM slotted components
* Windows: Relay embedded pages' error and network reports
* Editor: Let Cmd+K open Add Link in a block
* Windows: Follow off-site redirects in the tab, not the window
* Wallpapers: Add the Pulse Monitor wallpaper and widget
* WP Explorer: Render comment body in preview pane
* Windows: Reload a saved new post, not an empty draft
* Pulse Monitor: Cost page views nothing unless visitor counting is on
* Station Home: Add a tribute to Eric Binnion

= 1.1.13 =
* Agents: Save conversations as sent for every role
* Readme: Disclose the About journal feed and link the terms of service
* Preferences: Say that "Reset what's-new dialogs" replays the tour
* Switch active desktop when focusing cross-desktop window
* Files: Make folder and file sharing work again
* Windows: Keep sub-page tabs in step with the dock after a menu refresh
* Site assistant: Title "Go to" windows with the menu's name
* Windows: Stop opening slow front-end pages twice
* Windows: Refresh classic list windows when their content changes
* Deactivation feedback: Ask what broke when "too buggy" is ticked
* Editor preview: Refresh without going black or jumping to the top
* WP Explorer: Fix the Woo folder on WordPress.com, product drops and folder zips
* Site assistant: Speed up Ask AI, name commenters and show plugin icons
* Revisions: Keep the Revisions window from becoming a second editor
* Elementor: Fix the Plugins window, dock tiles and classic tabs
* Workspaces: Keep the wallpaper picked on a workspace desk
* WP Explorer: Fix the weekday labels on the activity calendar
* Welcome dialog: Show it only to the user who activated the plugin
* Drafts widget: Refresh as soon as a post is saved
* Widgets: Mark only the desk's own widgets as added in the picker
* Widgets: Keep the Add widget picker inside the work area
* Site Views: Read Jetpack Stats through the server
* Fix request tracking, media drag setup, and session-save loop
* Plugins: Keep the upload dialog readable on the station palette
* Preferences: choose how newly opened windows appear
* Folder sharing: Keep agents out of the share picker
* Desktop icons: Seat a newly installed app's icon in the first free cell
* Windows: Keep snapped and tiled windows at their minimum width
* Shell: Show loading states while the palette and wizard load
* Shell tour: Point with the tail and let Mío peek
* Editor preview: Show the eye for drafts in the Posts app and after a first autosave
* Desktop themes: Fix wallpapers, effects, file icons and widget text
* Desktop themes: Add the extension points a theme needs to redraw the shell
* Fixes: notes, Ask AI, window styling, categories and prewarm
* Taskbar: Keep task buttons in the order the windows opened
* Desktop themes: Let a theme draw tabs as keys
* Windows: Add Copy link to the window actions menu
* Widgets: Stop the column clipping the cards' shadow
* Windows: Copy link in native windows, and stop loading pages from raising their window

= 1.1.12 =
* AI: repair the tl;dr and SEO Medic prompts, and drop dated prompting patterns
* Agents: give Comment Concierge its thread tool back, clean up faces on a Core user delete, and fix AI docs drift
* Agents: align get-post, get-media and the per-agent invoke gate with Core's read rules
* WP Explorer: Drag photos and posts into an editor window again
* Workspaces: Give each launch entry its own window back
* Workspaces: Open the Publishing desk with the draft as the main window
* Agents: show the copied prompt in Describe, and let the trail jump to any step
* AI: default the output-token ceiling, fail truncated turns, and stop stuck tool loops
* Site assistant: Open from the dock and always offer Ask AI
* Agents: keep the brief's focus ring inside the wizard pane
* Windows: Decode HTML entities in titles, names and user names across the shell, and fix the Orders list columns
* Add WooCommerce order details to window titles
* WP Explorer: List every attached image under Attached media
* Windows: Rename 'Open in browser tab' to 'Open in classic wp-admin' and explain the ⋯ menu
* Agents: Decode HTML entities in agent names
* WP Explorer: Show who is editing a locked post
* Windows: Keep a lone less-than sign in titles, names, Trash and comment excerpts
* Feedback: Ask active users how OpenStation is going, once
* First run: New users get a short guided tour of the desktop
* First run: After installing, the Plugins screen and the Dashboard now show how to turn OpenStation on

= 1.1.11 =
* Overview: Replace the dock tile icon with the brand widgets glyph
* Workspaces: Only offer a template when its plugin is active
* Admin bar: Remove the OpenStation actions, keep only the way in
* Workspaces: Rename Overview to Workspaces
* Agents: Keep the chat on the latest message across status repaints
* Workspaces: Land on the new blank desk before the wizard opens
* Workspaces: Rename a desk by double-clicking its name
* Chromeless: Fit the boot SPA screens edge to edge again
* WP Explorer: Show revision titles as text, not an avatar tag
* Fix: Let Jetpack route its own Stats and Blaze links
* User Edit: Add a View activity footprint button to the profile sidebar
* Fix: Jetpack Stats v2 not loading properly
* Drafts widget: Say why suggestions failed instead of "Could not get suggestions."
* Desktop: Make the desk readable on light wallpapers
* Session: Restore window titles in the current admin language
* Fix mixed-field forms for OpenStation Studio apps
* Recycle Bin: Fix 404 error on requests
* Prevent bottom dock scroll item clipping
* Os-button: forward a host aria-label onto the inner button so an icon-only button has a name
* Make corner close button visible on touch devices.
* Workspaces: Let the wizard's step trail jump to any step
* App runtime: open_url honours native-window URL remaps before opening an iframe
* Os-table: a slot-shaped cell value renders a named slot the light DOM fills
* Resolve toggle visibility and spacing on tablet screens.
* Notes: Say why converting a note to a post failed and keep the draft reachable
* Say why a request failed, everywhere: shared REST error, failure mapper, toast tone
* Workspaces: Repaint the desk you land on after deleting a workspace
* Menus: Open a window per pick, and make a window's tabs its menu
* Agents: store an answerless run as an error row so it is never replayed as the agent's turn
* Performance: Serialize each script dependency's payload once, not once per entry
* Developers: Let plugins track the desktop's network requests
* Kit: <os-facts> + <os-fact>, and the three apps that hand-rolled it

= 1.1.10 =
* Fix: drop a plugin zip into Core's upload box, not the Media Library dialog
* Multisite: Open sites without OpenStation in a browser tab
* Preferences: Open from the network admin shell
* Network app: Open from a desktop icon instead of a dock tile
* Highlight the best matching control in Preferences search
* Fix: External apps work on activation without needing to refresh
* Multisite: Drop Site Spaces from the Network Admin tile comments
* Multisite: Route My Sites and network Sites links out of the window
* Remove AI comment scoring from the shell
* Add responsive grid, app frame, and resizable split layouts
* Default theme: toning down accent
* Separate hidden columns for posts and pages
* Fix: keep metabox screens two-column down to 796px
* Overview: Merge the two edit controls on desktop tiles
* Plugins: Add AllTerrain MAIA to the Featured tab
* Ask one optional question when OpenStation is deactivated
* Plugins: Add a Plugin File Editor tab to the native Plugins window

= 1.1.9 =
* Add saved Plugins table view and fix preserved table rendering
* OS Settings: let a registered settings tab name its sidebar glyph
* Fix timeout stalled plugin updates
* Fix dock overlap on maximized and snapped windows
* Posts: paint plugin columns on the writing-desk cards
* My WordPress: gate the user dossier aggregates on the viewer
* Add window-scoped MIO assistance and private Settings actions

= 1.1.8 =
* Files: add uploaded files to the Media Library, and start a post or page from an image
* Add minimize and restore dock animations.
* Fix native app windows restoring the wrong saved instance
* Fix Native Users tables action icons visibility
* Add optimistic Trash updates and Explorer previews
* Redesign native Plugins, Posts, Pages, and Users workspaces
* Multisite: an OpenStation network of separate installs, with one switcher on every one
* Add the data-model page and unbreak the wiki sync
* Network: log in on arrival, mark external sites, and keep the switcher live
* Harden stored-file cleanup and make presence updates atomic
* Network: opt-in through an extended option, off by default
* Fix agent request timeouts and stale Recycle Bin contents
* Make preloading and shared cache opt-out Extended options
* Post Stats: draw the chart chrome in tokens instead of hardcoded black
* Preserve preferences on theme switch
* Os-text-field: add hide-label so a compact field can have a name without a visible label
* Widgets: raise the frame's chrome buttons to the 24px target-size floor
* AI Copilot: keep password-protected posts out of the search abilities
* Agents: seal password-protected posts in the get-post ability
* AI Copilot: gate comment search on parent-post readability
* My WordPress: scope the term-stats endpoint to posts the caller may read
* AI Copilot: authorize the model-named entity id before building the entity card
* My WordPress: gate the comment dossier on the window capability and parent-post readability

= 1.1.7 =
* Files: paint a dropped folder's tile as soon as it exists
* Shell: keep third-party scripts out of os-* fields and fixed panels out of the dynamic bar
* Files: drop the marching-ants frame from the wallpaper drop highlight
* WP Explorer: hover card off, preview pane only when open; Note Pad: drop the Public checkbox and Pin button
* Admin bar: keep items the bar's height; shell starts below the bar's measured edge

= 1.1.6 =
* Fix: Script loading: read the concat blob's handle list, so a lazily-loaded package stops replacing wp.hooks
* Fix: Shell boot: a target is one-shot and must be a real page, so a reload stops opening an empty window
* Add close all windows keybinds.
* Multisite: support the network admin, and scope desktops per site
* App Framework — a window in one PHP file (.osx.php + optional .os.ts), Code Blue & WP Explorer rebuilt on it
* App Framework DX: warn on the silent footguns, trace dispatches, open client views to third parties
* Trash: the Recycle Bin rebuilt on the App Framework — 659 lines against 1,869, the frozen id claimed, the legacy window deleted whole
* Station Home: the native Dashboard rebuilt on the App Framework — 931 lines against 1,323, no client script, the legacy window deleted whole
* WP Explorer: a list view — ids, slugs, dates and counts in sortable columns, remembered per user
* OpenStation Preferences: the settings window rebuilt on the App Framework — 4,858 lines against 7,136, the panel bundle deleted whole
* WooCommerce orders open on new window
* Multisite: drop deleted sites' tables, Core parity for site admins, per-site PWA, and a multisite CI job
* [Proposal] Workspaces — desktops that know what they're for
* Fix portal redirect: leave sub-resource fetches alone, so Jetpack's admin-bar sparkline renders
* Multisite: Site Spaces — another admin opens on its own desktop
* App Framework: find an app's client bundle without its TypeScript source, so packaged installs open client-view apps
* Code Blue: read the error without resizing, and a read-only skill that investigates it
* Drafts: name a draft's window after the draft, not the whole row
* Mobile: the phone layer — wp.os.mode, full-screen apps, switcher, tab bar
* Mobile: one desk on a phone — fold every desktop, switch workspaces off
* Mobile: fit the installed app to a phone — display stamp, no zoom, anchored tab bar
* Mobile: the native apps on a phone — one tap, one pane, pinch, and a self-updating PWA
* PWA: the shell never reloads itself — a waiting worker, a build stamp, and a Reload the user takes
* Chromeless: fix in-page title actions a plugin has grouped
* Drafts: fix the row's interaction states and name its actions
* App icons: full-bleed tiles, three purposes, and an apple-touch-icon
* Mobile: the list windows as cards, a bin that looks full, Explorer's item as a page
* Apps: Posts, Pages, Users, User Edit, Plugins and Comments become App Framework apps
* Mio: the inner line the artwork always had
* Preserve rapid extended options saves
* Multisite: every site is its own OpenStation, with a site switcher in overview

= 1.1.5 =
* Add OpenStation Beta: install builds from PR branches, trunk, or stable
* Pin every action to a commit SHA, prune closed PRs' zips from ci-artifacts
* Shell screen: boot the desktop from its own admin page instead of riding on the Dashboard
* Register --wp-admin-theme-color so chromeless documents never compute it to transparent
* Sync active Post/Page tab when navigating to Add Post from the Dock
* Attribute columns save to active window id
* Hotfix: a dock flyout holds a rail out, it never summons a parked one
* Revisions: open the revision browser in its own window
* Two low-contrast fixes in native windows: the shell document leaves quirks mode, and a neutral crumb stops pinning its paint inline
* Window channels: one set of books, so a window can leave its loading overlay
* Command palette: a harvested command that throws says so, instead of nothing at all
* Widgets: declare the card's token contract, so a widget's muted text stops landing at 3.81:1
* In-window navigation: ask before painting, so a cancelled "Leave site?" stops stranding the window

= 1.1.4 =
* Tooling: a deterministic boot-cost measurement for the shell document
* Native-window script data ships once per handle, not once per window (boot document −8.9%)
* The boot config ships references, not copies (boot document −12.8%)
* The shell-bundle diet — five features leave desktop.min.js (−21% vs the v1.1.3 release)
* Tooling: mirror docs/ into the GitHub wiki on every trunk push
* Purge pre-1.0 history and reconcile every page with the code
* Agents: give the cast faces, and rebuild create as a guided flow
* Shared admin-asset cache + hover window prewarming (opt-in)
* The shell asks the service worker for a screen before you click it
* Fix: Sub-pages within main page are not shown in dock menu
* Fix: Tile icons in the wallpaper can't display correctly some characters
* Windows stop paying for a command palette they never show
* The command palette stops costing every window and every boot
* Sync layout and status on settings rollback
* Decode HTML entities in Corkboard titles.
* A window stops building the admin bar it never draws
* Perf regression sweep: every finding, fixed
* Show a loader in place for every lazy-loaded surface
* Corkboard: keep a sparse board centred and explained
* The shell stops bouncing /wp-admin/ through the portal
* Trash: Hide the list chrome while the bin is empty
* Status ring: report classic form saves, and stop reporting reads
* Dynamic dock: auto-hide behavior setting, and one shared work area so windows, widgets, icons and graphs stay clear of the dock
* Adding Nuria as a contributor

= 1.1.3 =
* Refresh file associations when openers change
* Add Code Blue, the error-log reader app
* Station Home: stop claiming Dashboard subpages
* Add MailPoet compatiblity
* Station Home: make it opt-in via OS Settings → Features
* Components: the missing-import demo shows the code it talks about
* Desktop icons: one reading order per canvas, and a bounded scan
* Trash: localize config before the lazy payload harvest
* Corkboard: disc nodes by default, pins one row away
* Unfocus effects: split view is not "behind"
* Menu-refresh probe: attach script data before the payload harvest
* Windows: companion stylesheets, and the Woo CSS stops riding every page
* Plugin icons still missing
* Defer every window stylesheet to first open; fix shared-bundle configs; real theming tokens in Users/Profile
* Virtual desktops: rename in place, and four overview fixes
* Defer the command palette's Gutenberg runtime to first ⌘K

= 1.1.2 =
* Window: the open-animation deadline must not outlive its window
* Update notice: show the vinyl card when the release post lands late
* Add native Station Home dashboard
* Explorer: better third party apps integration
* Icons: adopt @wordpress/icons and draw the shell from one set
* Files: a drag out of the Media Library lands on the desktop
* Preserve and forward select host aria-label
* Navigation: one model decides where every menu, app and control lives
* Take the shell off the editor's typing path
* Widgets: reveal the add button on hover and snap floating widgets to a grid
* Appearance → Editor: the window's tab strip goes dark once the site editor loads
* Replace About scene with RSS-powered journal
* Tests: End the About CSS slice at the next section, not a named one
* Dock: keep off-site admin menus out, and put the wp-admin originals back

= 1.1.1 =
* My WordPress: let the entity hover card follow the desktop theme
* Expose and sync status ribbons setting
* Load window, wallpaper and widget bundles on demand
* Components: add <os-field-row>, <os-token-field> and <os-repeater>
* Windows: guard focus(), unstick the opening class, add child windows
* Files: make the conflict toast's "View folder" actually open the folder
* Notch: place it behind the windows
* Update the wp.org screenshots for the current shell
* Windows: make Reload a common action for native windows too
* Themes: answer every palette literal in the Legacy snapshot
* Settings: open the Custom accent's colour wheel on its own swatch
* Components: a dark dialog owns its surfaces, not just its text
* Redesign the WordPress Themes workspace
* Hide iridescence slider when effect is off
* Hide wobble sliders when effect is off

= 1.1.0 =
* Consolidate navigation into a single dock
* Notes: Merge the sticky-notes into pinned notes
* Confirm dialog: route Enter to the focused button, trap and restore focus
* Posts window: Pluralize the bulk-action confirm text
* Windows: Fix the accessibility semantics of controls, tabs and loading
* Make the active window tab a frosted plate that slides
* A11y: keep actionable toasts alive while attended, trap focus in first-run dialogs
* Add the missing Domain Path header
* AI: Internationalize the assistant overlay
* Dashboard: Stop the welcome panel dismiss opening a stray window
* Shell: exit OpenStation when the plugin stops being active
* AI: Drop the SSE transport and answer over a single request
* Activity indicator: settle on the response, not on the promise
* Native windows: Remove the first-open intro modals
* Woo relations: a refund is not a purchase; user tiles: carry their key
* Settings: Redesign of this panel and regrouping
* Refresh folder share action on settings save
* Fixes: silent settings loss, folder-sharing visibility, and wallpaper shortcuts
* Dock: Move the admin bar's jobs into the dock and a notch
* Trash: Drop the desktop icon, and let a placeable tile choose its rail

= 1.0.1 =
* AI: the assistant answers over a single request again; live progress streaming is gone
* Tile contrast, comments-window styling, Overview clicks, and preview refreshes
* Always show the Agents section in WP Explorer
* Windows: Preserve fullscreen state after leaving Overview
* Decode HTML entities in plugin install toast
* Settle a pending Overview exit before re-entering
* AI: surface an empty final answer as an error instead of a silent success
* Experimental: Set OpenStation windows free into real OS windows (Electron adapter)

= 1.0.0 =
* Desktop Mode is now OpenStation — new name, new look, same plugin. Settings, files, sessions and desktop layouts carry over untouched.
* The site folder is now WP Explorer, and OS Settings is now OpenStation Preferences.
* A new palette and typography, with four wallpapers: Galaxy (the new default), Space, Holomesh and Pulsemesh.
* Desktop Mode (Legacy) — a built-in desktop theme that puts the previous look back in one click, WordPress blue included.
* Mio — a soft-body desk companion that drifts across the wallpaper and gets pushed around by your windows. Off by default; turn it on from the dock.
* Holographic controls, a new Switch component, and a searchable Components tab in OpenStation Preferences.
* Multi-select everywhere: click, Ctrl-click, Shift-click, marquee and Cmd+A, with WordPress's own bulk actions and multi-item drag.
* Custom post types now appear in WP Explorer, grouped by the plugin or theme that registered them.
* Post tiles show their featured image instead of a generic icon.
* WooCommerce — Orders, Products, Coupons and Customers as browsable folders, with stock and sale ribbons, customer lifetime spend, and coupon redemption views.
* The editor's preview companion follows your typing in the classic editor too, and opens straight away instead of waiting on a save.
* Many fixes: Media Library uploads, context menus near the screen edge, Quick Edit after list refreshes, revisions opening in-window, window state across refreshes.
* The portal URL moved from `/desktop-mode/` to `/openstation/`. Reinstall the app if you added OpenStation to your home screen.
* For plugin authors: `wp.desktop` is now `wp.os`, `<wpd-*>` components are `<os-*>`, PHP functions and hooks use the `openstation_` prefix, and activity channels moved to `os/<event>`. Stored data — options, meta, custom tables, REST namespaces and the WordPress.org slug — is unchanged.

= 0.9.8 =
* Desktop Themes — uploadable ZIP theme system
* Drafts widget with an AI writing assistant, window corner-radius setting, live split-view editor preview
* AI Agents framework: agents as WordPress users, abilities runner, chat with persisted conversations
* Redesigned two-pane Comments window, Aero Peek dock previews, window reveal animations
* Security: closed privilege-escalation and session-bypass paths; strict structured-output schemas at the provider boundary
* Many smaller fixes and polish

Earlier releases are on the [GitHub releases page](https://github.com/WordPress/openstation/releases).

== Upgrade Notice ==

= 1.1.22 =
Security release. Fixes a stored cross-site scripting issue in pinned notes, an account-linking issue in the OpenStation Network, and several authorization gaps. See GHSA-pf2p-cw9p-37rj, GHSA-q7wm-pg45-vwvg and GHSA-6675-4v72-vqrj. Update now.

= 1.1.18 =
Security release. Fixes four authorization gaps for logged-in users (agent conversations, cross-site agents on multisite, placement responses, WooCommerce stock field). See GHSA-2chh-6p94-3c3r. Update now.

= 1.1.17 =
Security release. Fixes multiple authorization bypasses, one reachable anonymously through the phpMyAdmin extension, which is removed. See GHSA-m4m2-2fjq-w8g9. Update now.

= 1.0.0 =
Desktop Mode is now OpenStation. Everything carries over: settings, files, sessions, desktop layouts. Plugin authors: `wp.desktop` is now `wp.os`; see the changelog for the rename map.
