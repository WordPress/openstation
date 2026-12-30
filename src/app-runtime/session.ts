/**
 * App Framework runtime — one mounted view.
 *
 * A session owns the client half of a view's state cycle: it keeps
 * the state bag the server last returned, serialises dispatches so
 * two quick clicks can't race each other, morphs each response into
 * the root, assigns `os-prop-*` properties, performs the effects,
 * and keeps `os-poll` timers alive for exactly as long as their
 * elements are rendered. A window with tabs has one session per tab
 * panel; `view` tells the server which one is asking.
 *
 * @public
 */

import { __ } from '../i18n';
import { RestError, restErrorFromResponse } from '../core/api-client';
import { liveRestNonce } from '../rest-nonce';
import { toastRestFailure } from '../core/rest-failure';
import {
	CAPTURED_EVENTS,
	LISTENED_EVENTS,
	applyProps,
	boundValue,
	findTrigger,
	readBinding,
	readPolls,
} from './bindings';
import type { ClientApp } from './client';
import { morphChildren } from './morph';
import { takePrewarm } from './prewarm';
import { joinRestUrl } from '../rest-url';
import {
	appAnnounceSource,
	type AppConfig,
	type Binding,
	type ConfirmSpec,
	type DispatchResponse,
	type Effect,
	type MenuItemDef,
	type RuntimeHost,
} from './types';

export interface SessionDeps {
	root: HTMLElement;
	config: AppConfig;
	windowId: string;
	host: RuntimeHost;
	/** `main` or a tab slug. */
	view?: string;
	/** The window's open-time params, sent with every dispatch. */
	params?: Record< string, string | number | boolean >;
	/** Fires when the window closes; aborts in-flight requests. */
	signal?: AbortSignal;
	/**
	 * The app's `.os.ts` half, when it shipped one. With a client, the
	 * body is rendered in the browser from `( state, data )`, `local`
	 * actions and `os-bind` writes never leave the tab, and a server
	 * response refreshes `data` instead of morphing HTML.
	 */
	client?: ClientApp;
}

export interface DispatchOptions {
	confirm?: ConfirmSpec | null;
	trigger?: Element | null;
}

export interface Session {
	readonly appId: string;
	readonly windowId: string;
	readonly view: string;
	/** State as last confirmed by the server (plus local writes). */
	readonly state: Record< string, unknown >;
	/** What `App::data()` returned on the last server response (client apps). */
	readonly data: unknown;
	/** Run an action. Resolves `true` once its response was applied. */
	dispatch: (
		action: string,
		args?: Record< string, unknown >,
		options?: DispatchOptions,
	) => Promise< boolean >;
	/** Run a client-side action; re-renders without a request. */
	local: ( action: string, args?: Record< string, unknown > ) => void;
	/**
	 * Paint the client view NOW from the declared state and either the
	 * data the config prefetched (`App::prefetch()`) or the client's own
	 * `placeholder`, before `mount` has answered. False when the session
	 * has no client view, or neither — the caller then waits for
	 * `mount` as usual.
	 */
	paintEagerly: () => boolean;
	/** Whether the window is paused (minimized / hidden tab). */
	setPaused: ( paused: boolean ) => void;
	/**
	 * Adopt new open-time params — a singleton reopened on another
	 * subject. Every dispatch after this carries them, so `$os->params`
	 * answers with what the window shows NOW.
	 */
	setParams: ( params: Record< string, string | number | boolean > ) => void;
	dispose: () => void;
}

/**
 * Windows whose sessions log every dispatch to the console —
 * `wp.os.apps.debug( windowId | '*' )` flips them. Module-level so
 * one call covers every session of a window, tabs included.
 */
const debugWindows = new Set< string >();

/** Enable/disable the dispatch trace for one window (or `'*'`). */
export function setSessionDebug( windowId: string, on = true ): void {
	if ( on ) {
		debugWindows.add( windowId );
	} else {
		debugWindows.delete( windowId );
	}
}

/**
 * One warning per (app, subject) per page — a guard that fires on
 * every render would bury the console it is trying to help.
 */
const warnedOnce = new Set< string >();
const NONCE_RETRY_TIMEOUT_MS = 2000;
const NONCE_RETRY_STEP_MS = 100;

/** Ask Heartbeat for a tick now; the nonce refresh rides the response. */
function requestHeartbeatTick(): void {
	try {
		(
			window as unknown as {
				wp?: { heartbeat?: { connectNow?: () => void } };
			}
		).wp?.heartbeat?.connectNow?.();
	} catch {
		/* Heartbeat is unavailable; the regular schedule still applies. */
	}
}

/** True for the server's stale-cookie nonce refusal, not every 403. */
async function isInvalidNonceResponse( response: Response ): Promise< boolean > {
	if ( response.status !== 403 ) {
		return false;
	}
	try {
		const body = ( await response.clone().json() ) as { code?: unknown };
		return body?.code === 'rest_cookie_invalid_nonce';
	} catch {
		return false;
	}
}

function warnOnce( key: string, message: string ): void {
	if ( warnedOnce.has( key ) ) {
		return;
	}
	warnedOnce.add( key );
	console.warn( message );
}

export function createSession( deps: SessionDeps ): Session {
	const { root, config, windowId, host, signal, client } = deps;
	const view = deps.view ?? 'main';
	let params = deps.params ?? {};

	let state: Record< string, unknown > = { ...config.state };
	let data: unknown;
	/** `data` is the client's `placeholder`: painted before any server answer. */
	let loading = false;
	/** `undefined` until the client view first painted; then its teardown or null. */
	let clientTeardown: ( () => void ) | null | undefined;
	let disposed = false;
	let paused = false;
	let inFlight = 0;
	let mountedOnce = false;
	let cancelNonceWait: ( () => void ) | null = null;
	let chain: Promise< unknown > = Promise.resolve();
	let pointer = { x: 0, y: 0 };
	const debounces = new Map< string, number >();
	const polls = new Map< string, number >();
	const propsSeen = new WeakMap< Element, Record< string, string > >();
	const listeners: Array< () => void > = [];

	// ------------------------------------------------------- dev guards

	// The two silent failure modes a new app author hits first: a
	// trigger naming an action nothing implements (a typo no-ops until
	// the click 400s), and a write to a state key the schema does not
	// declare (works locally, vanishes on the next round trip). Both
	// warn once, at the moment the mistake is visible.
	const declaredKeys = new Set( Object.keys( config.state ?? {} ) );
	const declaredActions = new Set( [
		'mount',
		'set',
		'refresh',
		...( config.actions ?? [] ),
		...( config.lifecycle ?? [] ),
	] );
	const debugging = (): boolean => debugWindows.has( '*' ) || debugWindows.has( windowId );

	/** Flag rendered triggers whose action nothing implements. */
	const auditTriggers = (): void => {
		// An older config blob without the action list cannot tell a
		// typo from a legitimate action — stay quiet rather than cry
		// wolf on everything.
		if ( ! config.actions || config.actions.length === 0 ) {
			return;
		}
		for ( const el of Array.from( root.querySelectorAll( '[os-action]' ) ) ) {
			const action = el.getAttribute( 'os-action' ) ?? '';
			if ( '' === action || declaredActions.has( action ) || ( client?.hasLocal( action ) ?? false ) ) {
				continue;
			}
			warnOnce(
				`${ config.id }:action:${ action }`,
				`[openstation] app "${ config.id }": os-action="${ action }" names no server action, no local reducer and no built-in — dispatching it will fail. Declare ->action( '${ action }' ) in the .os.php, or a local reducer in the .os.ts.`,
			);
		}
	};

	/** Flag a write to a key the state schema does not declare. */
	const auditStateKeys = ( wrote: string ): void => {
		for ( const key of Object.keys( state ) ) {
			if ( ! declaredKeys.has( key ) ) {
				warnOnce(
					`${ config.id }:key:${ key }`,
					`[openstation] app "${ config.id }": ${ wrote } wrote state.${ key }, which App::state() does not declare — the next server response silently drops it. Declare it in ->state(), or keep client-only values in ctx.ui().`,
				);
			}
		}
	};

	// ------------------------------------------------------- transport

	/**
	 * Wait for the Heartbeat refresh after a stale-nonce refusal, bounded
	 * to two seconds and cancelled by dispose or the window's abort.
	 */
	const waitForNonceChange = ( stale: string ): Promise< string > =>
		new Promise( ( resolve ) => {
			const deadline = Date.now() + NONCE_RETRY_TIMEOUT_MS;
			let timer = 0;
			const settle = ( value: string ): void => {
				if ( cancelNonceWait === settle ) {
					cancelNonceWait = null;
				}
				if ( timer ) {
					window.clearTimeout( timer );
				}
				signal?.removeEventListener( 'abort', onAbort );
				resolve( value );
			};
			const onAbort = (): void => settle( stale );
			const tick = (): void => {
				if ( disposed || signal?.aborted ) {
					settle( stale );
					return;
				}
				const fromConfig = config.restNonce ?? '';
				const live =
					fromConfig !== stale ? fromConfig : liveRestNonce( stale );
				if ( live !== stale || Date.now() >= deadline ) {
					settle( live );
					return;
				}
				timer = window.setTimeout( tick, NONCE_RETRY_STEP_MS );
			};
			cancelNonceWait = onAbort;
			signal?.addEventListener( 'abort', onAbort, { once: true } );
			tick();
		} );

	const send = async ( action: string, args: Record< string, unknown >, trigger: Element | null ): Promise< boolean > => {
		if ( disposed ) {
			return false;
		}
		// eslint-disable-next-line @wordpress/no-unused-vars-before-return -- the trace must clock the WHOLE dispatch; the guards above return before any work exists to time.
		const startedAt = Date.now();
		inFlight++;
		root.setAttribute( 'aria-busy', 'true' );
		if ( trigger && trigger.tagName.toLowerCase() === 'os-button' ) {
			trigger.setAttribute( 'busy', '' );
		}
		// The snapshot this request carries. `apply()` diffs the live
		// state against it when the response lands: any key written
		// locally while the request was in flight is newer than the
		// echo and must survive it.
		const sentState = state;
		try {
			// A hover on the dock tile may have sent this window's first
			// `mount` already (`wp.os.apps.prewarm`); the answer is taken
			// once, and only when it was warmed with these same params.
			// That includes the params a URL remap puts on a plain dock
			// click (Comments `{ post: 0 }`): requiring NO params threw
			// those warms away and fetched again. A warm that failed
			// falls through to the request it stood in for.
			if ( action === 'mount' && view === 'main' ) {
				const warmed = await takePrewarm( config.id, params as Record< string, string | number | boolean > );
				if ( disposed ) {
					return false;
				}
				if ( warmed ) {
					apply( warmed, sentState );
					mountedOnce = true;
					return true;
				}
			}
			const headers: Record< string, string > = {
				Accept: 'application/json',
				'Content-Type': 'application/json',
			};
			const sentNonce = config.restNonce ?? '';
			if ( sentNonce ) {
				headers[ 'X-WP-Nonce' ] = sentNonce;
			}
			const body = JSON.stringify( {
				action,
				view,
				state: sentState,
				args,
				params,
				client: { width: root.clientWidth, height: root.clientHeight },
			} );
			const sendWithNonce = ( nonce: string ): Promise< Response > => {
				const sendHeaders = { ...headers };
				if ( nonce ) {
					sendHeaders[ 'X-WP-Nonce' ] = nonce;
				}
				return host.fetch(
					config.endpoint,
					{ method: 'POST', headers: sendHeaders, body, signal },
					{ windowId, source: `openstation/app/${ config.id }` },
				);
			};
			let response = await sendWithNonce( sentNonce );
			// A restored tab can reach its first mount before the next
			// Heartbeat tick has refreshed the nonce. The framework fetch
			// has already asked for a tick; wait for it and retry that
			// mount once. Other actions are not replayed.
			if (
				! mountedOnce &&
				action === 'mount' &&
				view === 'main' &&
				( await isInvalidNonceResponse( response ) )
			) {
				requestHeartbeatTick();
				const refreshed = await waitForNonceChange( sentNonce );
				if ( disposed || signal?.aborted ) {
					return false;
				}
				if ( refreshed !== sentNonce ) {
					const superseded = response;
					response = await sendWithNonce( refreshed );
					if ( superseded.body ) {
						void superseded.body.cancel().catch( () => {
							// Nobody reads this reply. Cancelling it only
							// frees the connection sooner.
						} );
					}
				}
			}
			if ( ! response.ok ) {
				throw await restErrorFromResponse( response );
			}
			const payload = ( await response.json() ) as DispatchResponse;
			if ( disposed ) {
				return false;
			}
			if ( ! payload || payload.ok !== true ) {
				// A 200 whose body says no: the runtime's own failure shape
				// (`{ ok: false, error, message, status }`), or something
				// that is not a dispatch response at all. Thrown as the
				// error it is, so the one catch below says why. The shape
				// carries the HTTP status the host should have used; a
				// body with a message but no status is still a refusal, and
				// a body with neither is an unreadable reply.
				const failed = ( payload ?? {} ) as {
					message?: unknown;
					error?: unknown;
					status?: unknown;
				};
				const serverMessage = typeof failed.message === 'string' ? failed.message : '';
				let status = response.status;
				if ( typeof failed.status === 'number' ) {
					status = failed.status;
				} else if ( serverMessage ) {
					status = 500;
				}
				throw new RestError( '', {
					status,
					code: typeof failed.error === 'string' ? failed.error : undefined,
					serverMessage,
				} );
			}
			apply( payload, sentState );
			if ( action === 'mount' && view === 'main' ) {
				mountedOnce = true;
			}
			if ( debugging() ) {
				const changed = Object.keys( state ).filter( ( key ) => state[ key ] !== sentState[ key ] );
				/* eslint-disable no-console -- Only while debugging. */
				console.groupCollapsed(
					`[openstation:${ config.id }] ${ action } · ${ Date.now() - startedAt }ms`,
				);
				console.log( 'args', args );
				console.log( 'state Δ', changed, changed.length > 0 ? Object.fromEntries( changed.map( ( key ) => [ key, state[ key ] ] ) ) : '' );
				console.log( 'effects', payload.effects ?? [] );
				console.groupEnd();
				/* eslint-enable no-console */
			}
			return true;
		} catch ( err ) {
			if ( disposed || signal?.aborted ) {
				return false;
			}
			if ( debugging() ) {
				console.warn(
					`[openstation:${ config.id }] ${ action } FAILED after ${ Date.now() - startedAt }ms:`,
					err,
				);
			}
			toastRestFailure( host.toast, err, {
				lead: __( 'The window could not update' ),
				fallback: __( 'The window could not update.' ),
			} );
			return false;
		} finally {
			inFlight--;
			if ( inFlight === 0 ) {
				root.removeAttribute( 'aria-busy' );
			}
			if ( trigger && trigger.isConnected ) {
				trigger.removeAttribute( 'busy' );
			}
		}
	};

	const dispatch = async (
		action: string,
		args: Record< string, unknown > = {},
		options: DispatchOptions = {},
	): Promise< boolean > => {
		if ( disposed ) {
			return false;
		}
		if ( options.confirm ) {
			if ( ! host.confirm ) {
				return false;
			}
			const ok = await host.confirm( {
				title: options.confirm.title,
				message: options.confirm.message,
				confirmLabel: options.confirm.label,
				danger: !! options.confirm.danger,
			} );
			if ( ! ok || disposed ) {
				return false;
			}
		}
		// Serialise: every dispatch reads `state` at send time, so a
		// bind that landed while another request was in flight is
		// carried by the next one instead of being overwritten.
		const run = chain.then( () => send( action, args, options.trigger ?? null ) );
		chain = run.catch( () => {
			// The caller gets the failure through `run`. The queue only
			// has to move on to the next dispatch.
		} );
		return run;
	};

	// ------------------------------------------------------------ apply

	/**
	 * The one pass that follows EVERY paint, server or local: assign
	 * `os-prop-*` properties, lazy-load any `os-*` component the new
	 * markup uses that is not defined yet, and start/stop `os-poll`
	 * timers to match what is rendered.
	 */
	const finishRender = (): void => {
		applyProps( root, propsSeen );
		void ensureComponents();
		reconcilePolls();
		auditTriggers();
	};

	const apply = ( payload: DispatchResponse, sentState: Record< string, unknown >, placeholder = false ): void => {
		// The response echoes the state AS OF when its request was
		// sent. Anything written locally since — an os-bind keystroke,
		// a `local` reducer — is newer than that echo, and adopting the
		// echo wholesale would visibly revert it (a search box snapping
		// back mid-word during a watch refresh) and then LOSE it, since
		// the next queued dispatch reads state at its own send time.
		// So: adopt the server's answer, but every key whose live value
		// diverged from this request's snapshot keeps the local value —
		// the serialisation chain carries it up on the next dispatch.
		const next = { ...payload.state };
		for ( const key of Object.keys( state ) ) {
			if ( state[ key ] !== sentState[ key ] ) {
				next[ key ] = state[ key ];
			}
		}
		state = next;
		if ( client ) {
			data = payload.data;
			loading = placeholder;
			const first = clientTeardown === undefined;
			client.render( viewContext() );
			finishRender();
			// After finishRender, so a mounted() hook reads a complete
			// DOM: os-prop properties assigned, polls running.
			if ( first ) {
				const teardown = client.mounted( viewContext() );
				clientTeardown = typeof teardown === 'function' ? teardown : null;
			}
		} else {
			morphChildren( root, payload.html );
			finishRender();
		}
		for ( const effect of payload.effects ?? [] ) {
			performEffect( effect );
		}
	};

	// ----------------------------------------------------- client view

	/** The per-view client-only bag `ctx.ui( factory )` serves. */
	let uiBag: unknown;
	const uiOf = < T >( factory: () => T ): T => {
		if ( uiBag === undefined ) {
			uiBag = factory();
		}
		return uiBag as T;
	};

	/** Re-render the client view with no action and no request. */
	const repaint = (): void => {
		if ( ! client || disposed ) {
			return;
		}
		client.render( viewContext() );
		finishRender();
	};

	/**
	 * `ctx.fetch` — a REST request the framework way: the path is
	 * resolved against the site's REST root, the nonce and a JSON
	 * Accept header ride along unless the caller set their own, and
	 * the request is attributed to this window so its spinner shows.
	 */
	const restFetch = ( path: string, init: RequestInit = {}, options: { silent?: boolean } = {} ): Promise< Response > => {
		// `joinRestUrl()`, never concatenation: under Plain permalinks the
		// root is `index.php?rest_route=/`, and appending a path that
		// carries its own `?query` produced a second `?` and a 404 for
		// every app (the Posts app's categories, tags, lists).
		const url = /^https?:\/\//i.test( path )
			? path
			: joinRestUrl( String( config.restRoot ?? '' ), path );
		const headers = new Headers( init.headers );
		if ( ! headers.has( 'Accept' ) ) {
			headers.set( 'Accept', 'application/json' );
		}
		if ( config.restNonce && ! headers.has( 'X-WP-Nonce' ) ) {
			headers.set( 'X-WP-Nonce', config.restNonce );
		}
		return host.fetch(
			url,
			{ credentials: 'same-origin', signal, ...init, headers },
			{ windowId, source: `openstation/app/${ config.id }`, ...options },
		);
	};

	// `state` and `data` are LIVE getters, not snapshots: a `mounted()`
	// hook installs listeners that outlive every render, and a
	// captured context that froze the mount-time state would make
	// them silently blind to everything the user did since (a
	// drag-out reading the selection as it was at mount, an Escape
	// handler reading the mount-time navigation). Reading through the
	// context always answers with the current values.
	const viewContext = () => ( {
		get state() {
			return state;
		},
		get data() {
			return data;
		},
		get loading() {
			return loading;
		},
		root,
		windowId,
		dispatch: (
			action: string,
			args: Record< string, unknown > = {},
			options: { confirm?: ConfirmSpec | null } = {},
		) => dispatch( action, args, { confirm: options.confirm ?? null } ),
		local: ( action: string, args: Record< string, unknown > = {} ) => runLocal( action, args ),
		ui: uiOf,
		repaint,
		fetch: restFetch,
		host,
		extra: ( config.extra ?? {} ) as Record< string, unknown >,
	} );

	/** A client-side action: reduce, re-render, no request. */
	const runLocal = ( action: string, args: Record< string, unknown > ): void => {
		if ( ! client || disposed ) {
			return;
		}
		if ( client.hasLocal( action ) ) {
			state = client.runLocal( action, state, args, data );
			auditStateKeys( `local action "${ action }"` );
			if ( debugging() ) {
				// eslint-disable-next-line no-console -- Only while debugging.
				console.debug( `[openstation:${ config.id }] local ${ action }`, args );
			}
		}
		client.render( viewContext() );
		finishRender();
	};

	/**
	 * Tags this session already asked the shell for. A tag that is
	 * still undefined after a load is not a component (the Components
	 * tab renders two such tags on purpose, for its warner demo), and
	 * asking again on every repaint would log the loader's error on
	 * every repaint.
	 */
	const requestedTags = new Set< string >();

	const ensureComponents = async (): Promise< void > => {
		if ( ! host.loadComponents ) {
			return;
		}
		const missing = new Set< string >();
		for ( const el of Array.from( root.querySelectorAll( '*' ) ) ) {
			const tag = el.tagName.toLowerCase();
			// An `os-preserve` subtree is the app's own, in every sense:
			// the morph never touches it, and neither does this scan (the
			// Components tab renders two deliberately bogus tags there
			// for its warner demo).
			if ( ! tag.startsWith( 'os-' ) || customElements.get( tag ) || el.closest( '[os-preserve]' ) ) {
				continue;
			}
			if ( ! requestedTags.has( tag ) ) {
				missing.add( tag );
				requestedTags.add( tag );
			}
		}
		if ( missing.size > 0 ) {
			await host.loadComponents( Array.from( missing ) );
			// The kit's base class hands values assigned before the
			// upgrade to its accessors; this pass is for a component
			// that reads them only at connect time.
			applyProps( root, new WeakMap() );
		}
	};

	const performEffect = ( effect: Effect ): void => {
		switch ( effect.type ) {
			case 'toast': {
				const { message, toastType } = effect as { message: string; toastType?: unknown };
				host.toast?.(
					typeof toastType === 'string' && toastType
						? { message: String( message ), type: toastType }
						: { message: String( message ) },
				);
				return;
			}
			case 'title':
				host.setTitle?.( windowId, String( ( effect as { title: string } ).title ) );
				return;
			case 'close':
				host.closeWindow?.( windowId );
				return;
			case 'open':
				host.openWindow?.( String( ( effect as { window: string } ).window ) );
				return;
			case 'open_url':
				host.openUrl?.(
					String( ( effect as { url: string } ).url ),
					String( ( effect as { title?: string } ).title ?? '' ),
					String( ( effect as { icon?: string } ).icon ?? '' ),
				);
				return;
			case 'badge':
				host.setBadge?.( config.id, Number( ( effect as { count: number } ).count ) || 0 );
				return;
			case 'icon':
				host.setIcon?.( config.id, String( ( effect as { icon: string } ).icon ) );
				return;
			case 'announce': {
				const e = effect as { contentType: string; action: string; ids: number[] };
				host.announce?.( e.contentType, e.action, e.ids );
				return;
			}
			case 'menu': {
				const items = ( effect as { items: MenuItemDef[] } ).items ?? [];
				host.menu?.( pointer, items, ( item ) => {
					void dispatch( item.action, item.args );
				} );
				return;
			}
			case 'send': {
				const e = effect as { channel: string; payload?: unknown };
				host.send?.( e.channel, e.payload );
				return;
			}
			case 'refresh_menu':
				host.refreshMenu?.();
				return;
			default:
				root.dispatchEvent(
					new CustomEvent( 'os-app-effect', {
						bubbles: true,
						composed: true,
						detail: { appId: config.id, windowId, view, effect },
					} ),
				);
		}
	};

	// ------------------------------------------------------------ polls

	const reconcilePolls = (): void => {
		const wanted = new Map( readPolls( root ).map( ( poll ) => [ poll.key, poll ] ) );
		for ( const [ key, timer ] of polls ) {
			if ( ! wanted.has( key ) ) {
				window.clearInterval( timer );
				polls.delete( key );
			}
		}
		for ( const [ key, poll ] of wanted ) {
			if ( polls.has( key ) ) {
				continue;
			}
			polls.set(
				key,
				window.setInterval( () => {
					if ( paused || document.hidden || inFlight > 0 || disposed ) {
						return;
					}
					void dispatch( poll.action, poll.args );
				}, poll.intervalMs ),
			);
		}
	};

	// ----------------------------------------------------------- events

	const trigger = ( binding: Binding, el: Element ): void => {
		if ( binding.bind ) {
			if ( ! declaredKeys.has( binding.bind ) ) {
				warnOnce(
					`${ config.id }:bind:${ binding.bind }`,
					`[openstation] app "${ config.id }": os-bind="${ binding.bind }" writes a key App::state() does not declare — the server drops it on the next round trip. Declare it in ->state(), or keep client-only values in ctx.ui().`,
				);
			}
			const value = boundValue( binding.args );
			if ( value !== undefined ) {
				state = { ...state, [ binding.bind ]: value };
			}
		}
		// With a client view, a bound write and a `local` action never
		// leave the browser: reduce, re-render, done.
		const isLocal =
			!! client && ( client.hasLocal( binding.action ) || ( binding.action === 'set' && binding.bind !== null ) );
		const fire = (): void => {
			if ( isLocal ) {
				runLocal( binding.action, binding.args );
				return;
			}
			void dispatch( binding.action, binding.args, {
				confirm: binding.confirm,
				trigger: el,
			} );
		};
		if ( binding.debounce <= 0 ) {
			fire();
			return;
		}
		const key = binding.bind ?? binding.action;
		const pending = debounces.get( key );
		if ( pending !== undefined ) {
			window.clearTimeout( pending );
		}
		debounces.set(
			key,
			window.setTimeout( () => {
				debounces.delete( key );
				fire();
			}, binding.debounce ),
		);
	};

	const onEvent = ( ev: Event ): void => {
		if ( disposed ) {
			return;
		}
		if ( ev instanceof MouseEvent ) {
			pointer = { x: ev.clientX, y: ev.clientY };
		}
		const target = ev.target instanceof Element ? ev.target : null;
		const el = findTrigger( target, ev.type, root );
		if ( ! el ) {
			return;
		}
		if ( ( ev.type === 'click' || ev.type === 'dblclick' ) && el.hasAttribute( 'disabled' ) ) {
			return;
		}
		if ( ev.type === 'submit' || ev.type === 'contextmenu' ) {
			ev.preventDefault();
		}
		if ( ev.type === 'keydown' ) {
			const keys = el.getAttribute( 'os-keys' );
			if ( keys && ! keys.split( /\s+/ ).includes( ( ev as KeyboardEvent ).key ) ) {
				return;
			}
			ev.preventDefault();
		}
		trigger( readBinding( el, ev ), el );
	};

	for ( const type of LISTENED_EVENTS ) {
		const capture = CAPTURED_EVENTS.has( type );
		root.addEventListener( type, onEvent, capture );
		listeners.push( () => root.removeEventListener( type, onEvent, capture ) );
	}

	// ------------------------------------------------------------ watch

	/**
	 * `App::watch( ...$types )` — re-render when watched content
	 * changes anywhere on the desktop. A burst of broadcasts coalesces
	 * into one queued refresh; a paused (minimized) window marks
	 * itself stale instead and catches up on restore.
	 */
	let stale = false;
	let refreshQueued = false;
	const refresh = (): void => {
		if ( disposed || refreshQueued ) {
			return;
		}
		if ( paused ) {
			stale = true;
			return;
		}
		refreshQueued = true;
		void dispatch( 'set' ).finally( () => {
			refreshQueued = false;
		} );
	};
	// A broadcast this very window produced — the `announce` effect of
	// its own action, or `ctx.host.announce` from its client view — is
	// an echo: the dispatch that announced it already returned the
	// fresh `data()`, and a second round trip would only repaint what
	// is on screen (and tear down every cell the user just edited).
	const ownSource = appAnnounceSource( windowId );
	const isOwnEcho = ( payload: unknown ): boolean =>
		!! payload && typeof payload === 'object' && ( payload as { source?: unknown } ).source === ownSource;
	if ( host.onBroadcast ) {
		for ( const type of config.watch ?? [] ) {
			if ( type === '*' ) {
				// Any content change: the wildcard subscription hears every
				// broadcast, so filter down to the content-change envelope.
				listeners.push( host.onBroadcast( '*', ( topic, payload ) => {
					if ( /^os\..+\.changed$/.test( topic ) && ! isOwnEcho( payload ) ) {
						refresh();
					}
				} ) );
				continue;
			}
			listeners.push( host.onBroadcast( `os.${ type }.changed`, ( _topic, payload ) => {
				if ( ! isOwnEcho( payload ) ) {
					refresh();
				}
			} ) );
		}
	}

	// ---------------------------------------------------------- session

	const session: Session = {
		appId: config.id,
		windowId,
		view,
		get state() {
			return state;
		},
		get data() {
			return data;
		},
		dispatch,
		local: ( action, args = {} ) => runLocal( action, args ),
		paintEagerly() {
			if ( ! client || disposed || clientTeardown !== undefined ) {
				return false;
			}
			// Prefetched data is the real thing; a placeholder is the
			// app's own stand-in until `mount` answers, and the view is
			// told so through `ctx.loading`.
			const prefetched = config.data !== undefined;
			if ( ! prefetched && ! client.placeholder ) {
				return false;
			}
			const declared = { ...config.state };
			const payload = prefetched ? config.data : client.placeholder?.( declared );
			// The same path a response takes, fed the declared state and
			// that data: `mounted()` runs now, and the `mount` answer that
			// follows refreshes both without a second mount.
			apply( { ok: true, state: declared, html: '', data: payload, effects: [] }, state, ! prefetched );
			return true;
		},
		setPaused( value: boolean ) {
			paused = value;
			if ( ! value && stale ) {
				stale = false;
				refresh();
			}
		},
		setParams( next ) {
			params = { ...next };
		},
		dispose() {
			disposed = true;
			cancelNonceWait?.();
			cancelNonceWait = null;
			if ( typeof clientTeardown === 'function' ) {
				clientTeardown();
			}
			for ( const off of listeners ) {
				off();
			}
			for ( const timer of debounces.values() ) {
				window.clearTimeout( timer );
			}
			debounces.clear();
			for ( const timer of polls.values() ) {
				window.clearInterval( timer );
			}
			polls.clear();
		},
	};
	return session;
}
