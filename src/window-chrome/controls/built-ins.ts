/**
 * Built-in window controls — minimize, maximize, fullscreen,
 * close.
 *
 * `core/detach` (Open in classic wp-admin) and `core/reload` used to live
 * here but moved into the title-bar three-dots menu — those
 * actions are infrequent enough that they didn't earn permanent real
 * estate alongside minimize / maximize / close. The wiring lives in
 * `src/window/dom.ts` (menu-item construction) and
 * `src/window/index.ts` (click → `win.detach()` / `win.reload()`).
 *
 * Each built-in registers as a `WindowControlDef` with a stable
 * `core/*` id, the same icon + label the hardcoded title bar used,
 * and an `onClick` that calls the corresponding `Window` method.
 * Plugins can reorder, hide, or replace any of them through the
 * `WindowControlsConfig` per-window appearance, or globally via
 * `unregisterWindowControl( 'core/close' )`.
 *
 * Built-ins do NOT carry an `owner`, so a plugin that is deactivated
 * can't take the close button with it. One that had replaced a built-in
 * under its own id gives it back: see `restoreBuiltInControl()`.
 */

import { __ } from '../../i18n';
import { registerWindowControl, type WindowControlDef } from './registry';

/** The four built-in title-bar controls. */
function builtInControls(): WindowControlDef[] {
	return [
		{
			id: 'core/minimize',
			label: __( 'Minimize' ),
			icon: 'minimize',
			placement: 'controls',
			order: 10,
			core: true,
			match: () => true,
			onClick: ( win ) => {
				win.minimize();
			},
		},
		{
			id: 'core/maximize',
			label: __( 'Maximize' ),
			icon: 'maximize',
			placement: 'controls',
			order: 20,
			core: true,
			match: () => true,
			onClick: ( win ) => {
				win.toggleMaximize();
			},
		},
		{
			id: 'core/focus-tab',
			label: __( 'Enter fullscreen' ),
			icon: 'fullscreen',
			placement: 'controls',
			order: 30,
			core: true,
			match: () => true,
			onClick: ( win ) => {
				win.toggleFullscreen();
			},
		},
		{
			id: 'core/close',
			label: __( 'Close' ),
			icon: 'close',
			placement: 'controls',
			order: 50,
			core: true,
			match: () => true,
			onClick: ( win ) => {
				win.close();
			},
		},
	];
}

/**
 * Register the four built-in title-bar controls. Idempotent — calling
 * it twice replaces the entries with identical definitions.
 *
 * Called once by the shell during boot. Plugins should NOT call this;
 * the `core/*` ids are reserved.
 */
export function registerBuiltInControls(): void {
	builtInControls().forEach( registerWindowControl );
}

/**
 * Put one built-in back after a plugin that had replaced it left. Does
 * nothing for any other id.
 */
export function restoreBuiltInControl( id: string ): void {
	builtInControls()
		.filter( ( def ) => def.id === id )
		.forEach( registerWindowControl );
}
