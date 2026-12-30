/**
 * App Framework — the `.os.ts` half of an app.
 *
 * An `.os.php` file owns the window, the state schema, the server
 * actions and the DATA. When an app also needs instant, in-browser
 * interaction — a filter that must not wait for a WordPress request
 * — it adds a `.os.ts` beside it:
 *
 *   // apps/hello/hello.os.ts
 *   import { defineApp, html } from '@openstation/app';
 *
 *   export default defineApp< State, Data >( 'hello', {
 *       local: {
 *           // Runs in the browser, re-renders instantly, no request.
 *           range: ( state, args ) => ( { ...state, range: String( args.value ) } ),
 *       },
 *       view: ( { state, data } ) => html`
 *           <os-segmented os-action="range" value=${ state.range }>…</os-segmented>
 *           <ul>${ data.rows.filter( … ).map( ( r ) => html`<li>${ r.label }</li>` ) }</ul>
 *       `,
 *   } );
 *
 * The contract with the server stays exactly the same: `state` is the
 * typed bag the PHP side declared, `data` is what `App::data()`
 * returned on the last server round trip, and any `os-action` that is
 * NOT in `local` is a normal dispatch — the server runs it, returns
 * fresh `state` + `data`, and the client view re-renders. `os-bind`
 * writes are local when a client view exists. Effects, polling,
 * confirmations, title-bar buttons and ⋯ rows are unchanged.
 *
 * The view is a function of `( state, data )`, rendered with the same
 * tagged template the component kit uses — the framework diffs it in
 * place, so nodes survive re-renders. Triggers keep the attribute
 * vocabulary (`os-action`, `os-bind`, `os-arg-*`, …); `@click=${ fn }`
 * bindings also work for anything purely local.
 *
 * Built by `npm run build:apps` into `assets/js/apps/<name>[.min].js`
 * (every `apps/*\/*.os.ts` is discovered) and loaded by the shell with
 * the window, before the runtime mounts it.
 *
 * @public
 */

import { __, _n, _x, sprintf } from '../i18n';
import { html, render, type TemplateResult } from '../ui/core/html';
import type { ConfirmSpec, RuntimeHost } from './types';

export { html, __, _n, _x, sprintf };
export type { TemplateResult };
export { formatBytes, formatDate, type DateStyle } from './format';
export { createPagedList, type PagedList, type PageEnvelope } from './paged-list';
export { applySelection, createMarquee } from './selection';
export { copyText } from './clipboard';
export {
	statusControl,
	pager,
	mountMenuCheckboxes,
	type StatusSegment,
	type StatusControlOptions,
	type PagerOptions,
	type MenuCheckboxesOptions,
	type MenuCheckboxes,
} from './list-ui';
export {
	createListTableSync,
	type ListTableLike,
	type ListTableSync,
	type ListTableSyncOptions,
	type ListTableSyncResult,
} from './list-table';
export type { ConfirmSpec, RuntimeHost } from './types';

/** A reducer run in the browser. Return the next state, or mutate and return nothing. */
export type LocalAction< S, D > = (
	state: S,
	args: Record< string, unknown >,
	data: D,
) => S | void;

/**
 * What the view (and lifecycle hooks) receive.
 *
 * `state` and `data` are LIVE: reading them always answers with the
 * current values, never a snapshot — so a listener installed in
 * `mounted()` can safely read `ctx.state` months of renders later.
 */
/**
 * One tab of a window that declared a menu — the shape `menuTabs`
 * carries in the config extra. The dock's submenu row for it has the
 * same label, in the same order.
 */
export interface MenuTab {
	id: string;
	label: string;
}

export interface ViewContext< S, D > {
	readonly state: S;
	readonly data: D;
	/**
	 * Run a server action (a round trip). `options.confirm` asks the
	 * shell's confirm dialog first — the same dialog the declarative
	 * `os-confirm` attribute uses, so an action reached imperatively
	 * (a context-menu row) confirms exactly like its button twin.
	 */
	dispatch: (
		action: string,
		args?: Record< string, unknown >,
		options?: { confirm?: ConfirmSpec | null },
	) => Promise< boolean >;
	/** Run a local action (no request). */
	local: ( action: string, args?: Record< string, unknown > ) => void;
	/** The mount root — for a ResizeObserver, a canvas, a focus() call. */
	root: HTMLElement;
	/**
	 * The window this view is mounted in — the app id for a singleton,
	 * an instance id for a duplicate. What `wp.os.relations`,
	 * `wp.os.onWindow()` and `updateOsSettings( …, { windowId } )` key on.
	 */
	readonly windowId: string;
	/**
	 * What the app declared with `App::config()` — static values that
	 * ship once with the window config instead of riding `data` on
	 * every response (asset URLs, feature flags, the Trash app's
	 * empty/full icon pair).
	 *
	 * A window that declared a menu (`App::menu()`) also finds its
	 * tabs here as `menuTabs`: render the strip from that list and it
	 * cannot drift from the dock's submenu, which is built from the
	 * same declaration.
	 */
	readonly extra: Record< string, unknown >;
	/**
	 * Client-only state that must never travel to the server — an open
	 * menu, a fetch cache, an IntersectionObserver. One bag per mounted
	 * view, created by `factory` on first call and returned as-is after
	 * that; two windows of the same app never share it.
	 */
	ui: < T >( factory: () => T ) => T;
	/** Re-render the view from the current state + data, no action, no request. */
	repaint: () => void;
	/**
	 * REST fetch, the framework way: a path is resolved against the
	 * site's REST root, the nonce and JSON Accept header ride along,
	 * and the request is attributed to the window (its spinner shows).
	 */
	fetch: ( path: string, init?: RequestInit, options?: { silent?: boolean } ) => Promise< Response >;
	/** The shell surface the runtime itself runs on — toast, confirm, menu, open. */
	host: RuntimeHost;
	/**
	 * `true` while `data` is the app's own `placeholder` — the frame
	 * painted the moment the window opened, before the first server
	 * answer. `false` from the first response on (and always false for
	 * data that came prefetched with the window config). What a view
	 * reads to show a skeleton instead of "nothing found".
	 */
	readonly loading: boolean;
}

export interface ClientAppDef< S, D > {
	/** Actions that run in the browser. Anything else dispatches to PHP. */
	local?: Record< string, LocalAction< S, D > >;
	/**
	 * The `data` to paint from BEFORE `mount` has answered — an empty
	 * list, zero counts — so the window's frame (its toolbar, tabs,
	 * pager, the table's skeleton) is on screen the moment it opens
	 * instead of behind the shell's overlay for a whole WordPress
	 * request. `mount` then replaces it with the real `data()`;
	 * `ctx.loading` is `true` in between. The client-side counterpart
	 * of `App::prefetch()`, for a `data()` that runs queries and must
	 * not be computed on every boot. A window opened with params (a
	 * deep link) still waits for `mount`, since its state is the
	 * server's to derive.
	 */
	placeholder?: ( state: S ) => D;
	/** The body, as a function of state + data. */
	view: ( ctx: ViewContext< S, D > ) => TemplateResult;
	/** After the first render. Return a teardown for close. */
	mounted?: ( ctx: ViewContext< S, D > ) => void | ( () => void );
	/** After every re-render (a chart to repaint, a scroll to keep). */
	updated?: ( ctx: ViewContext< S, D > ) => void;
}

/** The runtime-facing shape `defineApp()` publishes. */
export interface ClientApp {
	id: string;
	hasLocal: ( action: string ) => boolean;
	runLocal: (
		action: string,
		state: Record< string, unknown >,
		args: Record< string, unknown >,
		data: unknown,
	) => Record< string, unknown >;
	render: ( ctx: ViewContext< Record< string, unknown >, unknown > ) => void;
	mounted: ( ctx: ViewContext< Record< string, unknown >, unknown > ) => void | ( () => void );
	/** The `data` to paint from before `mount` answers, when the app declared one. */
	placeholder?: ( state: Record< string, unknown > ) => unknown;
}

declare global {
	interface Window {
		/** Client views by app id, published by {@link defineApp}. */
		openStationApps?: Record< string, ClientApp | undefined >;
	}
}

/**
 * Declare the client half of an app and publish it for the runtime.
 * `id` must match the `App::define( $id )` on the PHP side.
 */
export function defineApp< S extends Record< string, unknown >, D >(
	id: string,
	def: ClientAppDef< S, D >,
): ClientApp;
// `S` and `D` are the app's own claim about what PHP sends. The runtime
// cannot know them, so the body works with the types it does know.
export function defineApp(
	id: string,
	def: ClientAppDef< Record< string, unknown >, unknown >,
): ClientApp {
	const local = def.local ?? {};
	const app: ClientApp = {
		id,
		hasLocal: ( action ) => Object.prototype.hasOwnProperty.call( local, action ),
		runLocal: ( action, state, args, data ) => {
			const reducer = local[ action ];
			if ( ! reducer ) {
				return state;
			}
			const draft = { ...state };
			const next = reducer( draft, args, data );
			return next === undefined ? draft : next;
		},
		render: ( ctx ) => {
			render( def.view( ctx ), ctx.root );
			def.updated?.( ctx );
		},
		mounted: ( ctx ) => def.mounted?.( ctx ),
	};
	const { placeholder } = def;
	if ( placeholder ) {
		app.placeholder = ( state ) => placeholder( state );
	}
	const globals = window;
	( globals.openStationApps ??= {} )[ id ] = app;
	return app;
}

/** The client half of an app, if its bundle has loaded. */
export function clientAppFor( id: string ): ClientApp | undefined {
	return window.openStationApps?.[ id ];
}
