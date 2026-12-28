# Component kit: rules for `src/ui/`

The repo-wide rules are in the root [`AGENTS.md`](../../AGENTS.md).

## The holographic layer lives in `src/ui/holo.ts`

**"Holographic" is a moment, not a skin, and there is exactly one module that decides what it means.**

The brand ships five mesh gradients with one instruction attached — *"meshes reserved for hero surfaces"* — and `src/ui/holo.ts` is how a control gets to be one. It exports six `css` fragments (`holoTokens`, `holoFill`, `holoSheen`, `holoEdge`, `holoField`, `holoCheck`, `holoDrift`, plus the `holo` barrel) that components interpolate into their own styles. The meshes themselves are transcribed stop-for-stop from the brand SVGs into `--os-mesh-*` in `variables.css`; they are gradient stacks rather than `url()`s because `background-position` can slide a gradient, and that slide *is* the effect.

Three rules, all with tests:

1. **Form controls wear the flat accent when they are on; the mesh is reserved for hero moments.** Checkboxes, radios, switches and the slider's elapsed track all resolve through `--os-ui-accent`, which the accent picker writes so the whole family follows the colour the user chose. The segmented thumb mixes from it by `--os-ui-segmented-selected-accent`, which the OpenStation palette sets to `0%`: a mid-grey key on a Void track that does not follow the picker. The mesh appears where a single surface speaks for the brand: `<os-button variant="holo">`, and nothing else by default. A panel where every surface is iridescent has no identity moments left to spend; `primary` deliberately did *not* become the mesh either, because it is three-to-a-row in OpenStation Preferences and a mesh three-to-a-row is wallpaper.
2. **`holoTokens` is a prerequisite for every other fragment** — it declares the private `--_holo-*` aliases they read. Include it once per component. Never declare a `--os-ui-*` name on the bare `:host` (see the next rule).
3. **Reduced motion stops the tilt, never the fill.** A control that lost its mesh under `prefers-reduced-motion` would lose its *state*, not just its animation.

Three things that will bite you:

- **Comments inside a `` css`` `` template cannot contain backticks.** It is a JS template literal; a backtick in a CSS comment terminates it and the file stops parsing with a bare "expected a semicolon" pointing at prose. Write `--_drag` and `::before` unquoted in those comments. `tests/vitest/css-template-hygiene.test.ts` is the guard, and its message says what to do — it exists because this mistake is easy, frequent, and completely opaque the first few times.
- **`holoField` uses bare `input` / `select` / `textarea` selectors** — safe inside a shadow root, and one careless `:not()` away from outranking every component's own `aria-invalid` ring. The type exclusions are wrapped in `:where()` to hold the selector at (0,1,1). Don't unwrap them.
- **The pseudo-element budget is spent.** `holoSheen` owns `::before` and `holoEdge` owns `::after`; a control wearing both has none left. That is why `holoGlint` and `holoRing` are element-based (`<span class="os-holo-glint">`) and driven from the parent's state through the **child** combinator — `:active` matches every ancestor of the pressed element, so `:active .os-holo-ring` fires every ring on the page. New motion fragments should follow the same shape rather than competing for a pseudo.

**How loud the station is** is one token: `--os-ui-accent-dim`, Pulse one step back. Every ambient use of the accent — glows, washes, focus blooms — resolves through it, so "tone it down" is one edit rather than an audit. `--os-ui-accent` itself stays `#f252fc`; that one is the brand's, not ours, and `brand-palette.test.ts` pins it. The focus **ring** deliberately does not dim — only the bloom behind it does.

`tests/vitest/holo-layer.test.ts` pins the mesh transcriptions against the brand's hexes, the alias privacy, the `:where()` specificity, the dim routing, and reduced-motion coverage on every fragment. Public surface: [`docs/components-reference.md`](../../docs/components-reference.md#the-holographic-layer) and the token tables in [`docs/desktop-themes.md`](../../docs/desktop-themes.md).

## Never declare a themeable token on a component's `:host`

**In a `<os-*>` component, a default belongs in a `var()` fallback, never in a `--os-ui-*` declaration on the bare `:host` block.**

A custom property declared on `:host` matches the host *element*, and a declaration matching the element always beats a value that element would otherwise *inherit*. The palette declares on `body.os-active`; a desktop theme declares on `body.os-desktop-theme-<slug>`. Both are ancestors. So this:

```css
:host { --os-ui-table-bg: var( --os-ui-surface, #fff ); }
```

does not read as "default to the surface colour". It reads as *"`--os-ui-table-bg` can never be set from outside this element again"* — the theme's declaration of that name is dead, and so is the palette's. `<os-table>`, `<os-modal>`, `<os-progress-bar>` and `<os-spinner>` between them pinned 22 names this way; every one is in the Legacy snapshot and none of them reached its component.

Read the public token **into a private alias** instead:

```css
:host { --_bg: var( --os-ui-table-bg, var( --os-ui-surface, #fff ) ); }
/* …then every use site reads var( --_bg ). */
```

With no declaration on the host to find, the `var()` resolves the inherited value — theme first, palette next, the pre-brand literal last. `<os-rating-summary>` is the reference implementation.

Two things this does **not** apply to:

- **State modifiers** (`:host( [ compact ] )`, `:host( [ tone='danger' ] )`, `:host( [ preset='inline' ] )`) keep declaring the *public* token. The alias reads it off the host, so the state still overrides the default, and a document-tree rule still outranks the state the way it always did.
- **A component that deliberately opts out of a palette value** — `<os-modal>`'s dialog surface is dark whatever the admin colour scheme says, so following `--os-ui-fg` would put near-black text on a near-black dialog. It still re-points `--os-ui-fg` on `:host`, but through `--os-ui-modal-text`, a name the palette owns. Opting out of the *value* is fine; opting out of *reachability* is not.

`tests/vitest/component-token-reachability.test.ts` is the guard, with the opt-outs named in one allowlist.
