# Component kit: rules for `src/ui/`

The repo-wide rules are in the root [`AGENTS.md`](../../AGENTS.md).

## The holographic layer lives in `src/ui/holo.ts`

**Take the mesh, its sheen and its motion from `src/ui/holo.ts`; never write your own in a component.** "Holographic" is a moment, not a skin, and this one module decides what it means. It exports one `css` fragment per effect, plus the `holo` barrel, and a component interpolates the ones it needs into its own styles.

**Read `--os-ui-holo-fill`, never a `--os-mesh-*` token directly.** A theme can switch the meshes off by setting them to `none`, as Legacy does, and a surface that reads one then paints nothing.

**Never turn a mesh into a `url()`.** The meshes in `variables.css` are copied stop for stop from the brand's SVGs, as gradients, because `background-position` can slide a gradient. That slide is the effect.

`tests/vitest/holo-layer.test.ts` holds the kit to this and to most of the rules below. The fragments and the public tokens are in [`docs/components-reference.md`](../../docs/components-reference.md#the-holographic-layer) and in the tables of [`docs/desktop-themes.md`](../../docs/desktop-themes.md).

### Keep the mesh for hero moments

**A form control that is on wears the flat accent, never the mesh.** Checkboxes, radios, switches and the slider's elapsed track read `--os-ui-accent`, which the accent picker writes, so the whole family follows the colour the user chose. The segmented thumb mixes it in by `--os-ui-segmented-selected-accent`. The OpenStation palette sets that to `0%`: a mid-grey key that does not follow the picker.

**Don't give a new surface the mesh by default.** The brand reserves it for hero surfaces, where one surface speaks for the brand:

- `<os-button variant="holo">` is the only button with it. `primary` is not, because OpenStation Preferences shows three in a row, and a mesh three in a row is wallpaper.
- The few others are small, bounded fills, like a progress bar or a step's chip.

A panel where every surface is iridescent has no identity moments left to spend.

### Include `holoTokens` once, before the other fragments

**Every other fragment needs it.** It declares the private `--_holo-*` aliases they read. Never declare a `--os-ui-*` name on the bare `:host` instead: see [the rule](#never-declare-a-themeable-token-on-a-components-host).

### Reduced motion stops the tilt, never the fill

**Under `prefers-reduced-motion`, stop the movement and keep the mesh.** A control that lost its mesh would lose its state, not only its animation.

### Never put a backtick in a comment inside a `css` template

**Write names like --_drag and ::before bare in those comments.** The template is a JS literal, so a backtick ends it, and the file stops parsing with an "expected a semicolon" that points at prose. `tests/vitest/css-template-hygiene.test.ts` catches it.

### Keep the `:where()` in `holoField`

**Don't unwrap the type exclusions in its `input` / `select` / `textarea` selectors.** `:where()` holds those selectors at (0,1,1). One plain `:not()` would outrank every component's own `aria-invalid` ring.

### Build a new motion on an element, not on a pseudo-element

**Follow `holoGlint` and `holoRing`:** an element (`<span class="os-holo-glint">`) that reads the parent's state. The pseudo-elements are taken, `::before` by `holoSheen` and `::after` by `holoEdge`.

**Reach that element with the child combinator.** `:active` matches every ancestor of the pressed element, so `:active .os-holo-ring` fires every ring on the page.

### Dim every ambient use of the accent through one token

**Route every glow, wash and focus halo through `--os-ui-accent-dim`, never straight from `--os-ui-accent`.** Turning the station down is then one edit instead of an audit.

`--os-ui-accent` stays `#f252fc`. It is the brand's colour, not ours, and `brand-palette.test.ts` pins it. The focus ring reads it undimmed on purpose: only the halo around a form field dims.

## Never declare a themeable token on a component's `:host`

**In a `<os-*>` component, put a default in a `var()` fallback, never in a `--os-ui-*` declaration on the bare `:host` block.** A declaration on `:host` matches the element itself, so it beats any value the element would inherit. The palette (`body.os-active`) and a desktop theme (`body.os-desktop-theme-<slug>`) both declare on ancestors. So this kills their declarations of that name, and nothing outside the element can set it again:

```css
:host { --os-ui-table-bg: var( --os-ui-surface, #fff ); }
```

Read the public token **into a private alias** instead, and use the alias everywhere:

```css
:host { --_bg: var( --os-ui-table-bg, var( --os-ui-surface, #fff ) ); }
```

The theme's value now wins, then the palette's, then the literal. `<os-rating-summary>` is the reference implementation, and `tests/vitest/component-token-reachability.test.ts` is the guard.

### The two exceptions to the `:host` rule

- **A state modifier declares the public token**: `:host( [ compact ] )`, `:host( [ tone='danger' ] )`, `:host( [ preset='inline' ] )`. The alias reads it off the host, so the state overrides the default, and a rule in the document still outranks the state.
- **A component may opt out of a palette value, but not out of being themed.** `<os-modal>` is dark whatever the admin colour scheme says, and `--os-ui-fg` could put near-black text on it. So it points `--os-ui-fg` at `--os-ui-modal-text`, a name the palette owns. Each opt-out needs its line in the guard's `OPT_OUT` list.
