# The work area: details

The rule itself is in the root [`AGENTS.md`](../../AGENTS.md), "The work area".

## Place by default with `workAreaRectOf( parent )`

**Use it wherever you would read `parent.clientWidth` / `clientHeight` to place something.** It reads the element's live size and only adds the insets. So it is right even when it runs straight after a layout change, and a test document with no layout gets the element's own size.

Window open (a registered size is fitted to it), session restore, cascade, tile, child placement, widgets, sticky notes, embed-window restore and the icon grid all go through it.

**Use `workAreaInsetsOf( host )` for content framed inside its own box**, as the Corkboard, the categories mind map and the tags cloud do.

**Maximize and snap use the work area too**, and reflow on `subscribeWorkArea` changes, so a Static dock never covers their bottom actions. Fullscreen uses the whole desktop area. A window dragged by hand may go under a dock, but not under a band that was reserved with `reserveWorkArea()`.

## A dynamic rail claims nothing

**Call `refreshWorkArea()` right after you re-stamp `data-os-dock-behavior`.** `measureWorkArea` skips every rail that says `dynamic`, so a new value changes the rectangle.

**Keep that attribute on each rail, not on the body.** Split's two rails answer independently: Preferences → Appearance → Desktop layout has a Dock behavior and a Sidebar behavior. PHP stamps `#os-dock` for the first paint. The apply pass and `src/dock-behavior.ts` stamp it live, the second because the Split sidebar is a fresh element on every rebuild.

**Let only `src/dock-behavior.ts` decide between parked and `os-dock--revealed`** (edge zone, the rail's own box, its flyouts, keyboard focus). Never add a `:hover` rule for it: the flip runs through the View Transitions API, and a state that CSS flips would jump instead of morphing. A parked rail is the same element, folded into a thin indicator line at its edge (`dock.css`, the `os-dock-indicator-*` tokens).

**Never transform the rail.** Its tooltip is `position: fixed`, and a transformed ancestor would pin it to the rail.

## Don't special-case the admin bar or the side docks

**Measure the area's viewport rect: both are already in it.** `.os-shell` starts below the admin bar when the user keeps it, and a left or right dock is a flex sibling of the area. Only what covers the area claims an inset: a dock that floats over it, or a reserved band.

**Hang anything new below the bar with the whole chain**, never with Core's token alone:

```css
top: var( --os-admin-bar-height, var( --wp-admin--admin-bar--height, 32px ) );
```

`src/admin-bar-height.ts` publishes the bar's measured bottom edge on `<html>`. Core's token is a promise about Core's bar, and a host can make the bar taller or push it down, as WordPress.com's staff debug chrome does.

## Agree on a new inset before you claim one

**Don't let a new floating affordance claim a band without a conversation.** A work area is only useful while few things carve it.
