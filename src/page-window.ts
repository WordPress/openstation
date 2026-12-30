/**
 * What the shell reads of the scripts that WordPress puts on the page.
 *
 * These names are not ours. A plugin that takes its types from
 * `src/public-api.ts` compiles the modules behind it too, so declaring
 * them on `Window` there would clash with the plugin's own declarations.
 * Such a module reads them through `window as PageWindow`, a cast that
 * the compiler checks. For every other module, `src/page-globals.ts`
 * declares them.
 */

/** The part of a jQuery collection the shell uses. */
interface JQueryCollection {
	on( events: string, handler: ( ...args: unknown[] ) => void ): JQueryCollection;
	one( events: string, handler: ( ...args: unknown[] ) => void ): JQueryCollection;
	off( events: string, handler?: ( ...args: unknown[] ) => void ): JQueryCollection;
	stop( clearQueue?: boolean, jumpToEnd?: boolean ): JQueryCollection;
}

/** jQuery: Core reports Heartbeat and autosave as its events. */
export type PageJQuery = ( target: Document | Element ) => JQueryCollection;

/** Core's Heartbeat client. */
export interface WpHeartbeat {
	connectNow(): void;
	/**
	 * With no argument, returns the seconds between two ticks. Core
	 * knows `'fast'`, `'long-polling'` and a number of seconds, and
	 * answers any other speed with the interval the page started with.
	 */
	interval( speed?: string | number, ticks?: number ): number;
}

/**
 * `@wordpress/data`. It types no store: a caller casts what `select()`
 * and `dispatch()` return to the few members it uses.
 */
export interface WpData {
	select( store: string ): unknown;
	dispatch( store: string ): unknown;
	subscribe( listener: () => void ): () => void;
	useSelect< T >(
		mapSelect: ( select: ( store: string ) => unknown ) => T,
		deps: unknown[],
	): T;
}

export interface ReactRoot {
	render( element: unknown ): void;
}

/** The part of `@wordpress/element` (React) that the shell uses. */
export interface WpElement {
	createElement( type: unknown, props?: object | null, children?: unknown[] ): unknown;
	createRoot( container: Element ): ReactRoot;
	renderToString( element: unknown ): string;
	useEffect( effect: () => void | ( () => void ), deps: unknown[] ): void;
	useMemo< T >( factory: () => T, deps: unknown[] ): T;
	useRef( initial: unknown ): unknown;
	Fragment?: unknown;
}

/** `window`, with what those scripts add to it. */
export type PageWindow = Window & {
	jQuery?: PageJQuery;
	wp?: WpGlobal & { data?: WpData; element?: WpElement; heartbeat?: WpHeartbeat };
};
