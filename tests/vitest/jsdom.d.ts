/** `jsdom` ships without types. These cover what the tests use. */
declare module 'jsdom' {
	export class JSDOM {
		public constructor( html: string, options?: { url?: string; runScripts?: 'outside-only' | 'dangerously' } );
		public readonly window: Window & typeof globalThis;
	}
}
