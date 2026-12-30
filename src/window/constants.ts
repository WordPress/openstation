/**
 * OpenStation — Window constants.
 *
 * Shared between the `Window` class and its sibling helper modules
 * (drag, resize, tabs, menus, iframe-bridge).
 */

/**
 * Minimum distance from viewport edges when dragging.
 *
 * Set to 0 so a dragged window can travel flush with the desktop-area
 * edges — needed for edge-snap (the snap preview rectangle starts at
 * x=0, so the window visually aligns with it on commit) and to match
 * the feel of native OS windows. A small positive value (8px) used
 * to keep a gap for legibility, but on modern macOS / Windows you
 * can drag a window to the very edge — and snap gestures expect it.
 */
export const EDGE_MARGIN = 0;

/**
 * Minimum visible area (in pixels) of the title bar that must remain
 * on-screen when dragging or reflowing windows. Prevents the window
 * from becoming completely unreachable.
 */
export const GRAB_MARGIN = 40;

/**
 * Minimum cursor travel (in pixels) before a pointerdown counts as a
 * drag rather than a click. Applied as squared distance so the check
 * is cheap (no sqrt) inside the pointermove loop. 5 px matches the
 * feel of native OS drag-to-tear gestures — tight enough to feel
 * responsive, loose enough to forgive a jittery pointer on a touchpad.
 */
export const DRAG_THRESHOLD_PX = 5;
export const DRAG_THRESHOLD_SQUARED = DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX;

/**
 * How long an external sub-tab's iframe gets to receive its page
 * before we assume the request failed and fall back to opening the
 * URL in a real browser tab.
 */
export const EXTERNAL_IFRAME_READY_TIMEOUT_MS = 3000;

/**
 * How long the pre-navigation unsaved-changes query waits for the
 * iframe bridge to answer before assuming nothing is holding on to
 * the page.
 *
 * Deliberately far shorter than the 500 ms the pre-CLOSE query
 * allows: this one sits in front of every submenu-tab click and
 * every in-place navigation, so it is latency the user feels on the
 * happy path. The answer is a same-origin `postMessage` round trip
 * — two task hops — and a frame slow enough to miss this window is
 * a frame that would not have answered a longer one either. Timing
 * out resolves "no guard", which reinstates the pre-guard behaviour
 * exactly.
 */
export const UNSAVED_GUARD_QUERY_TIMEOUT_MS = 250;

/**
 * How long a withheld navigation keeps waiting for the iframe to
 * report that it really left.
 *
 * The native "Leave site?" prompt is modal and blocks the whole
 * agent's event loop, so this clock does not start ticking until the
 * user has answered it — 15 s of *running* time after that is a
 * generous allowance for a WordPress admin response, and anything
 * past it is a navigation that never happened. Expiring matters
 * because the alternative is a callback that survives a "Stay" and
 * fires on some unrelated navigation minutes later.
 */
export const UNSAVED_GUARD_COMMIT_WINDOW_MS = 15000;

/**
 * Duration of the loading overlay's fade-out before the element is
 * removed from the DOM. `createWindowElement()` hands it to the
 * stylesheet as `--_overlay-fade-out` on the window's body, so
 * `.os-window__loading` in `assets/css/window-chrome.css` fades for
 * exactly this long.
 *
 * Also the delay the window-reveal surface waits before it starts
 * receding, so the spinner's exit and the reveal read as one sequence
 * instead of a cross-fade.
 */
export const LOADING_OVERLAY_FADE_OUT_MS = 250;

/**
 * How long to wait before the loading overlay may fade in. A load that
 * finishes inside this window never paints a spinner at all.
 *
 * Owned by JS, not a CSS `transition-delay`: the overlay is appended
 * into a body that already carries `os-window__body--loading`, so its
 * first computed style is the visible one and the transition never
 * runs.
 */
export const LOADING_OVERLAY_SHOW_DELAY_MS = 120;

/**
 * How long the content takes to fade in after the overlay has faded
 * out. The stylesheet gets it as `--_content-fade-in`. The `transition`
 * on `.os-window__body--loading-out` in `assets/css/window-chrome.css`
 * holds both halves of the hand-off: its duration is this constant, its
 * delay is {@link LOADING_OVERLAY_FADE_OUT_MS}.
 *
 * The two fades run back to back, never together, so the spinner and
 * the content are never both on screen.
 */
export const LOADING_CONTENT_FADE_IN_MS = 250;

/** The loading overlay element's own class. */
export const LOADING_OVERLAY_CLASS = 'os-window__loading';

/**
 * Marks a spinner as on screen. This is the single answer to "did the
 * spinner paint?": both the loaded edge in `src/window/loading.ts` and
 * the reveal surface in `src/reveals/surface.ts` read it, so they
 * cannot disagree. Do not re-derive it from a clock.
 */
export const LOADING_OVERLAY_VISIBLE_CLASS = 'os-window__loading--visible';

/**
 * The `<os-spinner>` preset and size every window-sized load paints:
 * the window overlay (`src/window/dom.ts`) and an admin page embedded
 * in a native window's panel (`embedAdminPage()` in
 * `src/native-windows.ts`). Shared so the two cannot drift — when they
 * did, a tab switch in a native app swapped the large WordPress mark
 * for a 48px default-sized one, which read as the loader shrinking.
 */
export const LOADING_SPINNER_PRESET = 'classic';
export const LOADING_SPINNER_SIZE = 'clamp(96px, 14vw, 192px)';
