# Agents security model

Agents are the only part of OpenStation that **acts with capability on
a user's behalf**. Everything else in the framework renders, routes, or
stores. An agent creates posts, edits media, and changes site state,
driven by a language model reading text it did not write.

This document is the trust model. Read it before you register an
ability agents can call, add a trigger intake, or widen any of the
gates in [hooks-reference.md](./hooks-reference.md#ai-agents).

## The one-sentence version

**An agent must never do on your behalf what you could not do
yourself**, and anything an agent *reads* is untrusted input.

## The four boundaries

### 1. Agents cannot authenticate

An agent is a real `wp_users` row, so capability checks, edit locks,
comment attribution, and the audit trail work without a parallel ACL.
The row is synthetic only in that no credential may ever resolve to it.

`includes/agents/guard.php` blocks two distinct halves of WordPress:

| Path | Block |
|---|---|
| wp-login.php, XML-RPC, application passwords | `authenticate` @ 30 |
| Auth cookies, JWT / SSO / magic-link plugins | `determine_current_user` @ `PHP_INT_MAX` |
| Password reset | `allow_password_reset` |
| Application password creation | `wp_is_application_passwords_available_for_user` |
| `/?author=N` enumeration | `pre_get_posts` → 404 on the front end |

The `determine_current_user` guard is the one that matters, and it is
easy to leave out. **The `authenticate` chain never runs for cookie
validation** — a third-party plugin calling
`wp_set_auth_cookie( $agent_id )` (social login, passwordless login, a
"log in as user" admin tool) would hand out a live agent session with
no credential involved at all. The session guard is the catch-all
because every authenticated request funnels through it.

It does not interfere with the runner: `wp_set_current_user()` sets the
global directly and never re-runs the filter.

**guard.php loads unconditionally**, ahead of the `agents` feature
flag. Turning the feature off does not delete the agent rows, and rows
whose blocks unloaded with the feature would start accepting
application passwords again. If you move code in this module, keep the
blocks out of the flag.

### 2. A run is ceilinged at the invoker's capabilities

The runner switches the current user to the agent for the whole tool
loop, so each ability's `permission_callback` evaluates against the
agent's role. That is an intentional privilege change, so it is bounded
on both sides: a `user_has_cap` filter installed alongside the switch
turns off every primitive capability the invoker does not hold.

Without it the module is a textbook confused deputy:

- invoking is gated on `edit_posts` (contributor level),
- agents may hold `administrator`,
- so a contributor could ask an editor-role agent to publish, and the
  agent's own `permission_callback` would happily allow it.

Intersecting **primitive** caps is the correct level: `user_has_cap`
fires after `map_meta_cap()` has resolved `edit_post` into the
primitive that specific post actually needs, so object-level ownership
still resolves per-user and the intersection only removes reach the
invoker never had. It can never grant anything — an admin invoking a
contributor-role agent still gets contributor reach.

The ceiling is skipped only when there is no invoker (`$invoker_id` 0 —
a hook or cron-driven run), because intersecting with the logged-out
cap set would leave the agent unable to act at all. **A system-context
run therefore executes with the agent's full role.** If you add a
trigger intake that runs without a human, that is the decision you are
making; `openstation_agent_restrict_to_invoker` is where you change
it.

New trigger intakes must pass `$context['invoker']` when a human is
behind the run. It defaults to `get_current_user_id()`, which is
correct for a REST request and wrong for a deferred job.

### 3. Tool output is untrusted input

The AI Copilot solves prompt injection structurally: it only ever
offers the model read-only abilities, so a poisoned tool result can at
worst mislead an answer. **Agents deliberately hold mutating
abilities**, so that structural defence is unavailable here.

A tool result can carry text authored by someone far less privileged
than the invoker — a comment body, a contributor's draft, an uploaded
file's metadata. The runner therefore wraps every result in an
`<untrusted-tool-output>` fence (with any occurrence of the delimiter
inside the payload neutralized first, so content cannot close the fence
early) and the system prompt instructs the model to treat everything
inside as data.

**Treat this as mitigation, not a guarantee.** It is the third layer,
behind the invoker cap ceiling and each ability's own
`permission_callback`. Do not let it be the reason a mutating ability
is considered safe. When an ability returns fields the model has no
business seeing, strip them in
[`openstation_agent_tool_result`](./hooks-reference.md#openstation_agent_tool_result--experimental-filter).

### 4. Granting a role is granting capability

An agent acts with its role's capabilities, so minting one is a
promotion and is gated like one: `promote_users`, plus a genuine
administrator (super admin on multisite) for the `administrator` role.

`get_editable_roles()` is **not** sufficient on its own, despite the
name. Core implements it as a bare
`apply_filters( 'editable_roles', wp_roles()->roles )` with no
reference to the current user, so on a stock install it excludes
nothing. It is a useful constraint because plugins like WooCommerce
filter it, but the real gate is
`openstation_agent_actor_can_assign_role()`. The scenario it closes:
a role plugin hands `edit_users` to a shop-manager-shaped role, which
mints an administrator agent, which then acts with capabilities its
creator never had.

## An agent belongs to one site

On a network, users are global but agents are not: an agent is a user
of the site it was created on, and every path that takes an agent id
from a client (`GET`/`POST`/`DELETE /agents/{id}`, `/agents/{id}/invoke`,
`POST /agents/conversations`, WP Explorer's `agent-update` and
`agent-delete` app actions) and the runner itself resolve it through
`openstation_agent_get_site_agent()`, which asks
`is_user_member_of_blog()` after the marker meta. Without that question
the marker alone let an `edit_posts` holder on one site read another
site's agent definitions (instructions, abilities, triggers, model),
rewrite them, delete them, and run them. A non-member answers the same
`404` as a missing id, never a `403`, so the route does not confirm that
the id exists somewhere on the network. `agentsRest.php` pins it on the
multisite run.

## Identity is not a new privilege boundary

An agent carries a **voice** (`vibes`), one short line of character that
is appended to its instructions before a run. It reaches a language
model, so it is worth being explicit about what that does and does not
change.

**It adds no reach.** Writing `vibes` requires `edit_users`, the same
capability that already lets you write `instructions` — the entire
system prompt. A 120-character tone line is strictly less than that, so
it deliberately sits behind the same gate. Do not "harden" it onto a
different capability later: that buys nothing and creates a confusing
split where the smaller field is the harder one to set.

Two structural guards it does have, both cheap and both load-bearing:

- **No line breaks.** `openstation_agent_sanitize_vibes()` routes
  through `sanitize_text_field()`, which strips them. The composed
  prompt marks operator turns, so a multi-line voice line could
  otherwise fake a turn boundary. `agentsIdentity2.php` pins this;
  swapping in `sanitize_textarea_field()` would quietly remove the
  guard.
- **It goes after the instructions, never before.** A voice and a
  workflow can disagree, and when they do the workflow should win.
  Position is the whole mechanism: `openstation_agent_apply_vibes()`
  appends, and a test asserts the ordering.

**The face is data, not text.** An agent's portrait is a Mio look:
numbers and a silhouette name, clamped to their ranges by
`openstation_mio_clamp_look()` before anything draws with them. The
generated SVG contains no text nodes and no caller-supplied string at
all — every value in it is a number the renderer computed. That rule is
what makes it safe to write those files into uploads and serve them;
`Tests_OpenStation_MioPortrait` asserts it in both languages.

The face directory is hardened **exec-off, not deny-all**: portraits
have to stay servable or every agent avatar on the site breaks. PHP
cannot execute there.

That hardening is `.htaccess`, so it is **defence in depth and Apache
only**: the `php_flag` and `<FilesMatch>` rules are inert on nginx,
the same limitation WordPress's own `uploads/.htaccess` has. The
control that actually holds is the one above it: the renderer cannot
be made to emit anything but inert SVG, because it never interpolates
a caller-supplied string. Read in that order if you are adding to this
directory later. A **different** file type dropped in beside the
portraits would not inherit the renderer's guarantee, and the
`.htaccess` is not enough on its own to cover it.

**The one thing to be careful with is a roster digest.** Telling agent A
about agent B — so it can hand work over by name — would put text one
`edit_users` holder wrote into another's system prompt. On a
single-admin site that is nothing; on a multi-editor site it is a
lateral channel. Nothing ships that today. If it is added, it needs the
same fencing the runner already applies to tool output, a hard cap on
how many rows it carries, and `vibes` left out of it entirely: a
hand-off needs a name and a job, not a personality.

## Rate limits

Two independent buckets, both hourly:

- **Per agent** (`openstation_agent_default_rate_limit`, default 60,
  overridable per agent) — bounds one agent.
- **Per invoker** (`openstation_agent_invoker_rate_limit`, default
  120) — bounds one person across every agent on the site.

The second exists because the first does not stop a single `edit_posts`
user walking every agent in turn and spending the AI budget N times
over.

## Checklist for new work

**What went wrong once.** Six read paths showed content to any
logged-in Subscriber, and each had taken a status column for a
permission: `post_status = 'publish'` for "anyone may read this body",
`comment_approved = '1'` for "anyone may see this discussion".
`desktop-mode/get-post` returned the body of a password-protected post,
and the comment tools returned WooCommerce order notes. Three of the six
were read-only abilities, and a fourth was the Copilot's own search
endpoint. The rule is in `AGENTS.md`, "A status is not a permission".

Registering an ability agents can call:

- [ ] Does its `permission_callback` check a capability for the
      **specific object**, not just a blanket `edit_posts`?
- [ ] If it sets a post **status**, does it ask what Core's REST posts
      controller asks? `publish` and `private` both need the post
      type's `cap->publish_posts` (`publish_pages` for a page, whatever
      a custom type mapped), not the generic `publish_posts`:
      `handle_status_param()` treats making a post private as
      publishing it. `desktop-mode/update-post` is the worked example.
- [ ] If it returns a post body, does it gate the **post password**
      separately from `read_post`? WordPress splits the two on purpose:
      `read_post` decides visibility (published / private / draft),
      `post_password_required()` decides whether the body may be shown.
      A read ability that returns raw `post_content` has no empty
      rendered field to fall back to, so it must refuse a sealed post
      unless the caller can `edit_post` it — the escape hatch Core's
      `WP_REST_Posts_Controller::check_password_required()` grants.
      `desktop-mode/get-post` is the worked example.
- [ ] If it returns a **child** object, does it gate the **parent** too?
      A comment record carries its post's title and permalink, so
      approval alone does not make it public: an approved comment
      outlives its post being switched to private or back to draft, and
      returning it hands out exactly what the post's own gate withholds.
      Gate the parent by the same rule as the post itself. Note the
      trade: per-caller readability cannot be expressed as query vars —
      an Administrator reads private posts, a reader who entered a post
      password reads that post — so the filter runs per row and `total`
      counts rows the batch withholds. Gate in the query only where the
      rule is the same for every caller, as `search_posts` does with
      `has_password => false`.
- [ ] If it returns a **thread**, does every member stay inside the
      post you authorized? `comment_post_ID` and `comment_parent` are
      independent columns, so a readable comment can name a parent, or
      be named by a reply, that is stored against a post the caller
      cannot read. Scope the thread to that post, and test each
      member's own status too: a member reached by id never passed a
      status-filtered query. The thread code in
      `includes/my-wordpress/comment-stats.php` is the worked example. For
      a list, it is `apps/comments/parts/conversations.php`: Core lists
      people their own comments on any post, so what is around one asks
      for the post again.
- [ ] Does it ask the **post type** whether it has a readable front
      end? `map_meta_cap()` resolves `read_post` on a *published* post
      to the type's `read` cap — plain `read` on any type registered
      with `map_meta_cap`, which every logged-in user holds. So a
      published row of a plugin's internal CPT (an order, a submission
      log, a queue entry) reads like a public post until
      `is_post_type_viewable()` is asked separately. Fall back to
      `edit_post` for a non-viewable type. `desktop-mode/get-post`
      asks `read_post` and then `openstation_ai_can_read_post()`, which
      covers the password and the post type in one call.
- [ ] If it returns an **attachment**, does it gate the attachment's
      parent? An attached file's title, caption and parent id describe
      the post it hangs off. Core's attachment reads inherit
      `WP_REST_Posts_Controller::check_read_permission()`, which defers
      an `inherit` attachment to its parent's readability, and
      `desktop-mode/get-media` follows that shape on top of
      `upload_files`: `read_post` on the parent, `edit_post` when the
      parent's type is not viewable. That is stricter than Core on a
      non-viewable parent (Core admits any `publish` parent of a
      REST-enabled type). Core's `show_in_rest` requirement on the
      parent's type is not copied, because it would refuse media on a
      non-REST type for every caller. The parent's password is not asked,
      as in Core: the attachment's own fields are not the parent's
      body. An unattached file, or one whose parent row is gone, is
      judged on `upload_files` alone, as Core treats it as published.
- [ ] Do the **counts** cover the same set as the items? `found_posts`,
      `total` and a per-status breakdown answer "does the hidden thing
      match?" — an oracle for exactly what the item list withheld.
      Filter both over one set, or say on the surface that `total`
      over-counts (which is what a per-row gate forces, and what Core's
      comments controller also does).
- [ ] Does it guard a **zero id** before fetching? `get_post( 0 )` and
      `get_comment( 0 )` fall back to `$GLOBALS['post']` /
      `$GLOBALS['comment']`, so an orphaned comment — or a `\d+` route
      parameter that matched a zero — is otherwise authorized against
      whatever another plugin left in the global.
- [ ] If an id reaches it from **model output**, does it re-check
      readability itself? `/ai/search`'s `entity_id` comes out of the
      model's answer and the user's query steers it, so it is
      attacker-controlled: a turn can be driven by comment or post text
      someone else wrote. Never treat "the search tools only return
      readable rows" as proof of where an id came from.
- [ ] Would a contributor invoking it through an admin-role agent get
      more than they should? (If the ceiling is doing all the work,
      say so in the ability's description.)
- [ ] Does it return fields that should be stripped in
      `openstation_agent_tool_result`?
- [ ] Is `meta.annotations.readonly` set honestly? The Copilot's
      server-dispatched tool loop uses it as a security boundary.
      It limits what a call can change, and it is not an access gate:
      Core serves a `readonly` + `show_in_rest` ability over plain
      `GET`, with only the ability's `permission_callback` in front.
      Gate there. Every dispatch path (the REST `run` route, the agent
      runner, the Copilot tool loop) goes through
      `WP_Ability::execute()`, so that one callback covers them all.
- [ ] Does the `description` state every fact the model needs to use
      the result safely? It is the ONLY place such a fact reaches every
      caller: abilities are offered as native function declarations, so
      the description is in context whether or not any agent's prompt
      mentions the tool. `desktop-mode/get-post` saying its `content` is
      raw stored markup is the worked example — an agent told only by
      its own instructions leaves every other agent guessing, and a
      cautious one stops rather than risk writing rendered HTML back.

Adding a REST route or an app action that READS content:

The same checklist applies — an ability is only one dispatch shape, and
the leaks that were plain REST routes were leaks for the same reasons.
Five additions specific to a route:

- [ ] Is the `permission_callback` the **module's own gate**, not
      `is_user_logged_in()`? A window gated at `edit_posts` whose route
      admits any logged-in user has no gate. Route through the
      filterable helper — `openstation_my_wordpress_user_can_use()` is
      the pattern — so a site that narrows the window narrows the data
      with it.
- [ ] Do the **object-level** checks live in the callback rather than
      the permission callback, where an in-process caller that invokes
      the callback directly still hits them?
- [ ] Does the aggregate it returns stay scoped to the caller? A
      per-status count, a "recent" list or a top-authors roll-up is
      about the objects *inside* the container, and the container being
      public says nothing about them. A viewer-dependent payload must
      never be cached under a container-only key.
- [ ] Does a **person** named by a client-supplied id (a route
      parameter, an app's `item` or open-time param) go through
      `openstation_get_readable_user()` before any of their fields is
      read? `get_userdata()` resolves every account on a network, and
      the module's gate says nothing about whom the caller may look
      up. The helper is Core's single-user read: a member of the
      current site, and someone with a published post unless the
      caller is the subject or holds `list_users` or `edit_user` on
      them. The user dossier routes and WP Explorer's user panes are
      the worked examples.
- [ ] Is the route's real gate written into the table in
      [`includes/rest/README.md`](../includes/rest/README.md)?

Rendering text someone else wrote as HTML (a note, a chat message, a
model answer), see [below](#rendering-untrusted-text-as-html):

- [ ] Does it go through `renderMarkdown()` (`src/markdown.ts`), or set
      `textContent`, rather than a renderer of its own?
- [ ] If it sets spans aside behind a placeholder, does it strip the
      placeholder character from the input first, and restore in one
      pass rather than recursively?
- [ ] Is every href checked where it is written (http(s), no quote,
      angle bracket or placeholder), and does the output still pass
      `sanitizeMarkdownHtml()`?
- [ ] Does a new token get a case in `tests/vitest/markdown.test.ts`
      that tries to break out of it?

Adding a trigger intake:

- [ ] Call `openstation_agent_user_can_invoke_agent()` before
      `openstation_agent_invoke()`. It requires every capability
      declared on **any** of the agent's triggers, not only the one
      matching the intake's source: the invoke route takes `source` as
      a request parameter, so a source names how a request says it
      arrived, never what it may reach. Do not add a gate that selects
      capabilities by source; if an intake needs a narrower rule, it
      belongs in the intake's own permission check, in addition to this
      one.
- [ ] Pass `$context['invoker']` when a human is behind the run.
- [ ] If it runs without a human, confirm the agent's full role is an
      acceptable ceiling for a message you do not control.

Touching guard.php:

- [ ] Keep it out of the `agents` feature flag.
- [ ] Keep both the `authenticate` and `determine_current_user` halves.
      They cover different things and neither is redundant.

## Rendering untrusted text as HTML

Pinned notes, the AI assistant, the Agent chat window and Mio all show
text that someone other than the viewer wrote, and all of them set it
as `innerHTML`. One renderer, `renderMarkdown()` in `src/markdown.ts`,
produces that HTML, and the PHP "Convert to post" path mirrors it in
`includes/notes/markdown.php`. A public note lands on every other
desktop, administrators' included, with no click, so a hole in that
renderer is a stored XSS against the whole site.

**What went wrong once.** The renderer set links and code spans aside
behind `U+E000` placeholders (`\uE000<n>\uE000`) so emphasis would not
run inside them, and restored them recursively at the end. `U+E000` is
a character anyone can paste. A link URL that named another link's
placeholder got that link's whole markup pasted into its `href`, and
the inner link's `"` ended the attribute, leaving `autofocus onfocus=…`
on the element. Escaping the input first did not help: the markup that
broke out was the renderer's own.

**The guarantees the renderer keeps**, each of which closes part of that
path:

1. **Escape first.** User and model text is HTML-escaped before any
   token is interpreted.
2. **An internal marker is user text.** Every sentinel the renderer uses
   is stripped from the input before anything else, and notes are
   stored without it (`openstation_notes_sanitize_text()`). A
   private-use code point is not a secret.
3. **Restore in one pass.** Every set-aside fragment is stored complete
   (a link's label gets its code spans back before the link is kept),
   so restored markup is never scanned again as a placeholder.
4. **Check a value where it lands.** An `href` is written only when it
   is http(s) and holds no quote, angle bracket or sentinel
   (`SAFE_HREF`), even though its source was escaped.
5. **Allowlist the output.** `sanitizeMarkdownHtml()` reduces the result
   to the elements and attributes in `ALLOWED_MARKUP` and drops any
   non-http(s) `href`, so a slip in the token layer cannot put a handler
   on the page. A new element or attribute gets its own line there,
   nothing wider.

A second renderer starts without any of this, which is why there is
one. The guard is the "typed placeholder" case in
`tests/vitest/markdown.test.ts`, which renders the original payload.

## Tests

`tests/phpunit/tests/agentsSecurity.php` asserts each boundary above as
a property rather than as behavior. If you change anything in this
document, that suite should change with it.

The read-path checklist above has its own guards, each pinning a
Subscriber against a restricted object rather than pinning a return
shape: `aiNativeSearch.php` (search tools and entity hydration),
`agentsAbilities.php` (get-post's password and post-type gates,
get-media's parent gate),
`myWordpressCommentStats.php` (route gate, parent-post readability,
thread scoping, zero ids) and `myWordpressTermStats.php` (readable
statuses, count oracle, hidden taxonomies). A new read path gets a test
in that shape: give a low-capability user a restricted object and assert
on what does **not** come back, counters included.

`securityReadGates.php` is the net under all of them. It creates one of
each thing WordPress hides, then asks every GET route, read-only ability
and app for it as a visitor, a Subscriber and a Contributor. A new one
is covered without a change to the test. Two things need a line there: a
new kind of private object (in `hide_everything()`), and a route or
ability the test cannot fill in (in `NOT_ASKED`, with the reason).

## See also

- [Hooks reference — AI Agents](./hooks-reference.md#ai-agents)
- [Architecture](./architecture.md)
- [Event-driven framework](./event-driven-framework.md)

## Async job ownership

Async REST submissions store the authenticated human id, never an invoker
supplied in JSON. The background worker rechecks the human's existence,
feature flag, invocation gate and trigger gate, and passes that id explicitly
to the runner's capability intersection. Cron does not turn a human request
into a system invocation. Status reads require the original owner even when
another caller is an administrator; inputs and history never appear in status
responses. Completed results retain the same sensitivity as chat transcripts.
A running or failed job's `progress` exposes the tool names the run called, the
arguments the model chose for them, their error messages, the token counts
(`usage`) and the model's id and name, to the job's owner only, under the same
404 rule; tool outputs never appear in it. The
`openstation_agent_turn_completed` action that feeds it hands every in-process
listener the round's tool **outputs**, while the agent is still the current
user: a listener that stores or forwards them must keep them scoped to the run's
owner, as the job writer does by dropping them.

An atomic claim prevents duplicate execution. A failed or interrupted worker
is never automatically replayed: tools may already have applied changes. A
`running` job whose worker has been silent past the
[stale bound](./hooks-reference.md#openstation_agent_job_stale_after--experimental-filter)
frees the one-per-human-and-agent admission slot, so a second run can start
beside a slow first one that is still alive. The stale job keeps its claim and
is never run again; its late finish releases only its own slot. Jobs
and claims expire through cron after one day; see
[storage and scheduling](./architecture.md#async-agent-jobs).
