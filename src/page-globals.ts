/**
 * What WordPress, its libraries and the browser put on the page, for
 * the bundles that read it.
 *
 * Every member is optional: this code runs in the shell, in admin
 * iframes and in tests, and none of those has all of them.
 *
 * No module that `src/public-api.ts` reaches may import this file. A
 * plugin that takes its types from there compiles those modules too, and
 * these names would clash with the plugin's own declarations of them.
 * Such a module reads them through `PageWindow` in `src/page-window.ts`.
 */

import type { Application, DestroyOptions } from 'pixi.js';
import type { PageJQuery, WpData, WpElement, WpHeartbeat } from './page-window';

/** One TinyMCE editor. */
export interface TinyMceEditor {
	on( events: string, callback: () => void ): unknown;
	off( events: string, callback?: () => void ): unknown;
	getContent(): string;
	isHidden(): boolean;
}

type TinyMceListener = ( event: { editor?: TinyMceEditor } ) => void;

/**
 * PixiJS's `Application`, except that `destroy( true )` does not compile.
 * That call also releases the pools that every other canvas on the page
 * uses.
 */
export interface PixiApp extends Application {
	destroy( renderer?: { removeView?: boolean }, options?: DestroyOptions ): void;
}

/** PixiJS as `window.PIXI` has it. */
export type PixiNamespace = Omit< typeof import( 'pixi.js' ), 'Application' > & {
	Application: new () => PixiApp;
};

declare global {
	interface Window {
		/** Core prints it on every admin page. */
		ajaxurl?: string;
		jQuery?: PageJQuery;
		/** Core prints it before the `wp-api-request` script. */
		wpApiSettings?: { root: string; nonce: string };
		/** The classic editor's TinyMCE. */
		tinymce?: {
			editors: TinyMceEditor[];
			get( id: string ): TinyMceEditor | null | undefined;
			on( name: string, callback: TinyMceListener ): unknown;
			off( name: string, callback?: TinyMceListener ): unknown;
		};
		/** PixiJS, loaded on demand through `wp.os.loadModules( [ 'pixijs' ] )`. */
		PIXI?: PixiNamespace;
		/** Safari's name for `AudioContext`. */
		webkitAudioContext?: typeof AudioContext;
	}
	interface WpGlobal {
		/** The classic editor's autosave. */
		autosave?: { server: { triggerSave(): void } };
		/** `@wordpress/blocks`. */
		blocks?: {
			createBlock( name: string, attributes?: Record< string, unknown > ): unknown;
		};
		data?: WpData;
		element?: WpElement;
		heartbeat?: WpHeartbeat;
	}
}
