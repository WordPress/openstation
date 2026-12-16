---
name: verify-read-gates
description: Exhaustively check OpenStation's shared read-gate helpers (openstation_ai_can_read_post, openstation_ai_can_read_comment_parent, openstation_my_wordpress_can_read_comment_post) against Core's own REST API, across every caller role, status, password state and post type. Use before committing any change to those helpers or the files that hold them, after a WordPress version bump, when a new read path starts relying on them, or when asked to "verify the read gates", "prove a Subscriber can't read X", or "check for a disclosure leak".
---

# Verify the read gates

## What it proves

**Property:** for every combination in the domain below, a read-gate helper says "readable" only when Core's REST API returns this caller the post's body (in `view` or `edit` context), and, for a post type with no readable front end, only when the caller can also edit the post.

**Harm when it breaks:** a logged-in Subscriber, or an anonymous visitor on the paths that admit one, reads a private, draft or password-protected post, or a plugin's internal records (orders, submission logs, queue entries), through the AI Copilot, the agent abilities, My WordPress, the Comments app or the content graph. Six leaks of this shape shipped before these helpers existed (AGENTS.md, "A status is not a permission").

Core is the oracle, not a copy of the rule: the check asks `rest_get_server()->dispatch()` for the post as the same user and looks for the body. Only the viewability gate, which the repo adds on purpose because Core's REST API lets any reader see a published row of a `show_in_rest` internal type, is stated directly.

## The check

`tests/phpunit/tests/readGateVerification.php`, in the PHPUnit groups `openstation` (so the default suite, and CI on every pull request, single site and multisite, run it) and `read-gate-verification` (so you can run it alone in about 1.5 s). Keep both groups: dropping `openstation` takes it out of CI.

| Test | Property |
|---|---|
| `test_helpers_never_grant_more_than_core_and_the_viewability_gate` | The property above, for all three helpers, over 676 combinations. Also asserts it checked exactly 676, so a loop that stops covering the domain fails instead of passing quietly. |
| `test_an_id_of_zero_never_borrows_the_global_post` | `openstation_ai_can_read_post( 0 )` and an orphaned comment (`comment_post_ID` 0) are unreadable even when `$GLOBALS['post']` holds a readable post. |

**Domain (all of it, not a sample):**

- Callers: anonymous, a user with no role on the site, subscriber, contributor, author, editor, administrator.
- Authorship: the caller wrote the post, or someone else did (anonymous: someone else only).
- Status: `publish`, `private`, `draft`, `pending`, `future`.
- Password: none, set and not entered, set and entered (the `wp-postpass_<COOKIEHASH>` cookie, hashed exactly as `wp-login.php?action=postpass` does). Private posts have no password rows: `wp_insert_post()` strips it.
- Type: `post`, `page`, a public CPT, an internal CPT (`public => false`, `publicly_queryable => false`, `show_in_rest => true`, `map_meta_cap => true`).

## Run it

From the checkout you are changing (a worktree needs `composer install` first):

```bash
npm run env:start:tests
npm run test:php -- --group read-gate-verification
npx wp-env run --config=.wp-env.tests.json cli sh -c 'cd wp-content/plugins/desktop-mode && WP_MULTISITE=1 vendor/bin/phpunit --configuration tests/phpunit/phpunit.xml.dist --group read-gate-verification'
npm run env:stop:tests
```

Each run takes about 1.5 s once the stack is up. Run both: single site and multisite give administrators different capabilities. Do not use `npm run test:php:multisite -- --group …`: that script wraps PHPUnit in `sh -c` and drops the extra arguments, so it runs the whole suite. In a worktree while another checkout's tests stack holds port 8891, put `{ "port": 8897 }` (any free port) in the git-ignored `.wp-env.tests.override.json` first. Stop the stack before you report.

## When to run it

Run it when a change touches any of these:

| Covered code | Where |
|---|---|
| `openstation_ai_can_read_post()`, `openstation_ai_can_read_comment_parent()` | `includes/ai-copilot/search.php` |
| `openstation_my_wordpress_can_read_comment_post()` | `includes/my-wordpress/comment-stats.php` |
| The WordPress version the tests stack runs (the oracle is Core) | `.wp-env.tests.json` (`core`), and any bump of the tested-up-to version |

Also run it after adding a read path that calls one of these helpers, so you know what the helper you are trusting actually promises.

**Sync commit:** `d2f7965a013bdd023b6ee91190dfa1179be569e9` (trunk, 2026-12-09, WordPress 7.2). The check was last confirmed to describe the covered code at this commit. To see whether the covered code moved since:

```bash
git diff d2f7965a013bdd023b6ee91190dfa1179be569e9 -- includes/ai-copilot/search.php includes/my-wordpress/comment-stats.php .wp-env.tests.json
```

Move the sync commit forward only after you have read that diff, confirmed the domain and the oracle still describe the helpers, and seen the check pass at the new commit.

## Reading a failure

Each counterexample is one sentence:

> Subscriber caller, who wrote it, reading a draft os_vf_internal with no password: openstation_my_wordpress_can_read_comment_post() says readable; the type has no front end and the caller cannot edit the post.

Read it as a request. Log in as that role, create that post, call that helper: it grants what the end of the sentence says it should not. Then decide which of these it is:

1. **A real leak.** The helper's change lets this caller past a gate. This is the bug the check exists for. Fix the helper. Do not narrow the domain, drop a helper from the `$verdicts` list, or loosen `$allowed` to make it pass. If the user wants the leak documented rather than fixed, report it and leave the check failing.
2. **A modeling error.** The oracle is asking Core the wrong question, so Core and the helper disagree on a case where the helper is right. Example: the first version only asked Core in `view` context, and every editor reading a password-protected post showed up as a leak, because Core returns that body only in `edit` context (`WP_REST_Posts_Controller::can_access_password_content()`). Before calling something a modeling error, find the Core code that grants the access and cite it in a comment in the test. If you cannot find it, it is a leak.
3. **An intended change of policy.** The repo decided a gate should open (a new documented exception like `desktop-mode/get-media` skipping the parent password). Change `$allowed` to state the new rule, with a comment naming the decision and the doc that records it (`docs/agents-security.md`). That is a security decision: get the user's explicit agreement first.

`The check skipped part of its domain` means the number of checked combinations changed. Something in `create_posts()` or the loop filters stopped producing combinations (that is how the private-post password strip was found). Find out which ones went missing before you touch the expected count.

## What it does not cover

- **Callers.** It proves what the helpers promise, not that every read path asks them. A route that reads `post_status` itself, or gates on `is_user_logged_in()`, is outside this check: review it against `docs/agents-security.md`.
- **Over-blocking.** It checks that helpers grant no more than Core plus the viewability gate, not that they grant everything Core does. `openstation_my_wordpress_can_read_comment_post()` keeps `read_post` as its floor, so it refuses published posts to anonymous and role-less callers that Core's REST API serves. That is documented in its docblock, and it is not a leak.
- **Statuses** `trash`, `inherit`, `auto-draft` and custom statuses. **Types** with `show_in_rest => false` (Core has no route to ask) and attachments (`desktop-mode/get-media` deliberately skips the parent password).
- **Comment state.** Only approved comments. Whether an unapproved comment is visible is `openstation_my_wordpress_comment_is_visible()`, not checked here.
- **Filters.** Third-party filters on `map_meta_cap`, `user_has_cap` or `post_password_required` change both sides and are not modeled.
- **Per-row counts.** Leaks through `total` and `found_posts` (AGENTS.md follow-on 4) are about the callers, not the helpers.

## Proving the check still bites

After changing the test, break the real code and confirm it fails, then restore it with `git checkout -- includes/`:

- Delete the `post_password_required()` block in `openstation_ai_can_read_post()`: anonymous callers read published posts with a password.
- Delete the `is_post_type_viewable()` block in `openstation_my_wordpress_can_read_comment_post()`: a Subscriber reads internal-type rows.
- Make `openstation_ai_can_read_post()` end in `return true;` instead of `read_post`: anonymous callers read private posts.
- Delete the `(int) $post <= 0` guard: the id-zero test fails.

All four failed as described at the sync commit.
