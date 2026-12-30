---
name: app-framework
description: Traps when working on OpenStation App Framework windows. Read before editing apps/ (.os.php, .os.ts), includes/framework/ or src/app-runtime/ for the direct-access guard shape Plugin Check accepts, state, escaping, morphing and request cost.
---

# The App Framework — `.os.php` windows have no JavaScript, on purpose

**Read [`docs/app-framework.md`](../../../docs/app-framework.md) before touching either side of an app.** This page has the traps, one per heading.

An app is a whole window declared in PHP, in `apps/<dir>/<name>.os.php` or in a directory added through `openstation_apps_directories`. `App::define( $id )` takes the title, size, chrome, `state()` and `action()`s. The body is one of two things:

- a server `view()`, rendered again in PHP on every interaction and morphed into the live window by ONE shared bundle, `src/app-runtime/`;
- a `data()` plus a client view in `<name>.os.ts` beside it: `defineApp()` from `@openstation/app`, with `local` actions and a `view( { state, data } )` rendered with the kit's `html` tag.

Copy from Code Blue (`apps/code-blue/`), the reference app.

## Don't add free-form JavaScript to an app

**Give an app one script at most: its `.os.ts`, with its modules under `parts/`.** Put generic behaviour in the runtime or in the component kit instead. That is how `<os-histogram>` came to exist. `codeBlue.php`, `myWordPressApp.php` and `osSettingsApp.php` in `tests/phpunit/tests/` fail on a stray script in their app.

**Use kit components directly; an app can reach all of them.** `os-on` accepts every event a component emits, and `os-prop-<name>='json'` feeds a property (`<os-table os-prop-columns os-prop-data>`). When a component emits a new event, add it to `COMPONENT_EVENTS` in `src/app-runtime/bindings.ts`: `tests/vitest/app-runtime-props-and-events.test.ts` fails until you do.

## Call no WordPress function in the framework's core

**Get every host fact through the `$os` contracts** (`Auth`, `Settings`, `Hooks`, `Cache`, `Env`, `Store`). `includes/framework/`, minus `wordpress.php` and `app/wordpress/`, has to run on a bare PHP host too (`define( 'OPENSTATION_STANDALONE', true )`). An app that only talks to `$os` runs there as well, so reach for it first.

**For a new host fact, add it to a contract and implement it in BOTH `app/wordpress/` and `app/standalone/`.** `Env::format_datetime()` is the template.

## Never reword or move the direct-access guard

**Write it exactly like this in every `.os.php` file and in the framework's core:**

```php
// Direct access, unless a standalone host is booting on bare PHP.
if ( ! defined( 'ABSPATH' ) ) {
	defined( 'OPENSTATION_STANDALONE' ) || exit;
}
```

The usual `defined( 'ABSPATH' ) || exit;` would stop those files on a standalone host. It is only for files that need WordPress, like `app/wordpress/`.

Plugin Check recognises only a few spellings. It reads `if ( ! defined( 'ABSPATH' ) && ! defined( 'OPENSTATION_STANDALONE' ) )` as no guard at all, and the `plugin-check` CI job fails.

**Keep it inside the first 50 lines of the file.** In a file with a `namespace`, Plugin Check finds the guard only with a regular expression that reads those 50 raw lines. Lower down, it reports `missing_direct_file_access_protection` although the guard is there. The guard can't move above the file's docblock, because `namespace` must be the first statement, so keep that docblock short.

## Declare what the client remembers in `state()`

**If you want the client to remember something the server didn't declare, declare it.** `App::state( $defaults )` holds every key and its type. `App\State` drops undeclared keys that the client sends and coerces the rest, so an action can trust `$state->get( 'range' )`.

**Never put derived data in the state** (parsed rows, counts). Compute it in the view.

## Escape with the framework's own helpers

**In a view, use `OpenStation\App\Html\esc()`, `attr()`, `json()` and `tag()`, not `esc_html()`**, so it stays host-agnostic. `phpcs.xml.dist` registers them as escaping functions.

**Give a `throw` that prints an escaped value its own `phpcs:ignore`.** Plugin Check runs PHPCS under its own ruleset, not `phpcs.xml.dist`, so it doesn't know `esc()` and reports `EscapeOutput.ExceptionNotEscaped`. Copy the scoped comment and its reason from one of the four in `class-app.php`.

**Write `<?php echo … ?>`, not a short echo tag.** PHPCBF rewrites the short one.

The `.os.php` suffix is exempt from the file-name sniff, so leave it as it is.

## Help the morph keep the right nodes

**Put `os-key` on list items and `os-preserve` on anything a client script owns.** The morph keeps nodes, and those two tell it which.

**Never rely on a re-render to reset a control the user is focused in.** The morph deliberately leaves the `value` of the focused control alone.

**Don't use a native `<details>`.** Setting `open` fires `toggle`, which would dispatch again. Use a button and a conditional panel, as Code Blue does.

## Don't spend a request on rows the browser already has

**Filter, sort and group in the client view.** Put the rows in `data()`, the slicing in `local` actions and the body in `<name>.os.ts`. `os-bind` writes and `local` actions never leave the tab.

Everything else is a WordPress request: about 235 ms on the local Docker, about 5 ms of it the app's. That is fine for forms, settings and lists with actions, and wrong for a filter. A cache in the app is never the answer. Code Blue makes one request to read the log and none to filter it.
