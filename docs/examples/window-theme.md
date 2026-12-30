# Window themes

A **theme** is a named bag of CSS custom properties applied per-window. Two windows can carry different themes simultaneously — variables are written inline on each window's outer element, never to a global stylesheet, so they don't leak across windows.

Themes are part of the four-layer window-chrome customization framework:

| Layer | Surface | Status |
|-------|---------|--------|
| 1 | Themes (this doc) | Stable |
| 2 | Controls — `registerWindowControl` | Stable |
| 3 | Slots — `registerWindowSlot` | Stable |
| 4 | Custom chrome render — `registerWindowChrome` | Experimental |

This doc covers Layer 1 only.

---

## Recipe 1 — A stylesheet-only theme (no JS)

Designers can ship a theme with PHP alone. Register the theme with `openstation_register_window_theme()` and the shell applies the tokens to every window without further plumbing.

**my-theme.php**

```php
<?php
/** Plugin Name: Midnight theme */
defined( 'ABSPATH' ) || exit;

add_action( 'init', function () {
    openstation_register_window_theme( array(
        'id'       => 'my-theme/midnight',
        'label'    => __( 'Midnight', 'my-theme' ),
        'tokens'   => array(
            '--os-window-bg'             => '#11131b',
            '--os-window-border'         => '#2d3142',
            '--os-window-radius'         => '14px',
            '--os-titlebar-bg'           => '#1a1a2e',
            '--os-titlebar-bg-focused'   => '#252540',
            '--os-titlebar-color'        => '#a0a0b0',
            '--os-titlebar-color-focused' => '#fafafa',
            '--os-ui-btn-color'                    => '#fafafa',
            '--os-ui-btn-bg-hover'                 => 'rgba(255,255,255,0.08)',
        ),
        'priority' => 50,
    ) );
} );
```

That's the entire plugin. The theme applies to every window, no JS round-trip needed.

---

## Recipe 2 — Per-window theme via JS predicate

When a theme should apply only to specific windows (the post editor, a single plugin's window, …), register it from JS with a `match` predicate.

**my-theme.php**

```php
<?php
/** Plugin Name: Gutenberg neon */
defined( 'ABSPATH' ) || exit;

add_action( 'admin_enqueue_scripts', function () {
    if ( ! function_exists( 'openstation_register_window_theme_script' ) ) {
        return; // OpenStation is not active.
    }
    wp_register_script(
        'gutenberg-neon-theme',
        plugins_url( 'theme.js', __FILE__ ),
        array( 'openstation' ),
        '1.0.0',
        true
    );
    wp_enqueue_script( 'gutenberg-neon-theme' );
    openstation_register_window_theme_script( 'gutenberg-neon-theme' );
}, 5 ); // Before the shell harvests the payload at priority 10.
```

**theme.js**

```js
wp.os.whenReady( () => {
    wp.os.registerWindowTheme( {
        id:    'gutenberg-neon/post-editor',
        label: 'Neon Post Editor',
        tokens: {
            '--os-titlebar-bg-focused': '#ff00aa',
            '--os-titlebar-color-focused': '#ffffff',
        },
        match: ( win ) => win.config.url?.includes( 'post.php' ) ?? false,
        owner: 'gutenberg-neon-theme', // for live unregister on deactivation
    } );
} );
```

The `owner` field is the WP script handle. When the plugin is deactivated, the shell drops this theme without a page reload.

---

## Recipe 3 — Per-window theme at registration time

When the window registrant owns the theme, declare it inline via `WindowConfig.appearance.theme` instead of registering globally:

```js
wp.os.registerWindow( {
    id:     'my-plugin/dashboard',
    title:  'Dashboard',
    icon:   'dashicons-dashboard',
    width:  640,
    height: 480,
    minWidth: 320,
    minHeight: 200,
    appearance: {
        theme: {
            tokens: {
                '--os-titlebar-bg-focused': '#0066cc',
                '--os-titlebar-color-focused': '#ffffff',
            },
        },
    },
    render: ( body ) => { body.textContent = 'Hello'; },
} );
```

Or pin a registered theme by id:

```js
appearance: { theme: { themeId: 'my-theme/midnight' } }
```

---

## Recipe 4 — Runtime theme swap

`wp.os.applyWindowTheme()` re-themes a live window. Useful for theme pickers, dark-mode toggles, or onboarding tours that flash a window highlight.

```js
wp.os.applyWindowTheme( 'edit-post', {
    tokens: { '--os-titlebar-bg-focused': '#ff8800' },
} );

// Or pin a registered theme by id:
wp.os.applyWindowTheme( 'edit-post', 'my-theme/midnight' );

// Or clear the override and fall back to the registry:
wp.os.applyWindowTheme( 'edit-post', null );
```

The override is also written into the window's `config.appearance.theme` so subsequent registry-driven re-applies preserve the runtime choice.

---

## Hooks

### PHP

| Hook | Type | Signature | Purpose |
|------|------|-----------|---------|
| `openstation_window_theme_script_registered` | action | `( string $handle )` | Fires after `openstation_register_window_theme_script()` succeeds. |
| `openstation_window_theme_registered` | action | `( string $id, array $entry )` | Fires after `openstation_register_window_theme()` stores metadata. |

### JavaScript

| Hook | Type | Signature | Purpose |
|------|------|-----------|---------|
| `os.window.chrome.theme` | filter | `( tokens, { windowId, themeId, config } ) => tokens` | Mutate the resolved CSS-variable map for any window before it's written to the element. Stable. |
| `os.window.chrome.theme-changed` | action | `( { windowId, themeId, tokens } )` | Fires after each successful apply. Stable. |

### Token reference

CSS-variable contract that themes can override: see `assets/css/window-chrome.css` for the canonical list. The most commonly themed:

- `--os-window-bg`, `--os-window-border`, `--os-window-radius`, `--os-window-shadow`, `--os-window-shadow-focused`
- `--os-titlebar-bg`, `--os-titlebar-bg-focused`, `--os-titlebar-color`, `--os-titlebar-color-focused`, `--os-titlebar-height`
- `--os-ui-btn-color`, `--os-ui-btn-bg-hover`, `--os-ui-btn-outline`, `--os-ui-btn-danger-hover`

A non-CSS-variable key (one that doesn't start with `--`) is rejected at registration time with a `RegistrationError` — the framework refuses to write anything to the element that isn't a custom property.

---

## Live activation and deactivation

Activating or deactivating the plugin updates every window without a page reload, the ones that are already open included:

- **A theme declared with `openstation_register_window_theme()`** comes and goes with the plugin. When its label, tokens or priority change in PHP, the windows pick that up with the next live refresh.
- **A script named with `openstation_register_window_theme_script()`**, or as the `script` of a declared theme, loads when the plugin is activated. On deactivation the shell drops the themes that carry `owner: '<script-handle>'`, and those whose `id` PHP declares with that `script`.
- **A theme that a script registers with neither** survives until the next page reload.

The page runs your script once. When the plugin is activated again in the same session, the shell brings back the themes it had dropped, and the script does not run a second time.

Controls, slots and custom chromes work the same way, with their own `openstation_register_window_*()` functions.
