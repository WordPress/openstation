/**
 * The chromeless bridge in the block editor: its save-watcher, run
 * against a stubbed `core/editor` store, and the commands it lends to
 * the shell's palette, run against a stubbed `core/commands` store.
 *
 * After a block-editor save the watcher refetches the server-computed
 * content identity and re-announces it to the shell. Real saves always
 * refetch; autosaves only do when the post was new — that autosave is
 * the one that turns the auto-draft into a draft, and without the
 * refetch the window never learns the post exists (the Preview eye
 * stayed disabled until the window was reopened).
 *
 * @vitest-environment-options { "url": "http://localhost/wp-admin/post-new.php?openstation_chromeless=1" }
 */
import { describe, expect, test, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve( __dirname, '../..' );

/** Messages the bridge posted to the (stubbed) parent shell. */
let posted: Array< Record< string, unknown > > = [];

/** Mutable editor state the stubbed selectors read. */
const editorState = {
	saving: false,
	autosaving: false,
	isNew: true,
	succeeded: true,
	postId: 42,
};

/** What `core/commands` holds. A loader is a React hook that returns commands. */
interface Command {
	name: string;
	label?: string;
	icon?: unknown;
	disabled?: boolean;
	callback?: ( args: { close: () => void } ) => void;
}
let commands: Command[] = [];
let loaders: Array< { name: string; hook: ( args: object ) => { commands: Command[] } } > = [];
const commandStore = {
	getCommands: () => commands,
	getCommandLoaders: () => loaders,
};

const listeners: Array< () => void > = [];
const apiFetch = vi.fn();

/** Push the store into a state and notify subscribers, like a dispatch. */
function setEditorState( next: Partial< typeof editorState > ): void {
	Object.assign( editorState, next );
	listeners.forEach( ( fn ) => fn() );
}

/** Run one save from start to finish. */
async function runSave( {
	autosave,
	isNew,
}: {
	autosave: boolean;
	isNew: boolean;
} ): Promise< void > {
	setEditorState( { isNew, saving: true, autosaving: autosave } );
	// Saving the post is what makes it stop being new.
	setEditorState( { isNew: false, saving: false, autosaving: false } );
	// Let the apiFetch promise chain settle.
	await new Promise( ( r ) => setTimeout( r, 0 ) );
}

function identityMessages(): Array< Record< string, unknown > > {
	return posted.filter( ( m ) => m.type === 'os-content-identity' );
}

function broadcastMessages(): Array< Record< string, unknown > > {
	return posted.filter( ( m ) => m.type === 'os-broadcast' );
}

beforeAll( () => {
	// jsdom's `window.parent` IS `window`; the bridge bails out of a
	// top-level page, so stand in a parent shell.
	Object.defineProperty( window, 'parent', {
		value: {
			postMessage: ( data: Record< string, unknown > ) => {
				posted.push( data );
			},
		},
		configurable: true,
	} );

	(
		window as unknown as { __osChromelessData: Record< string, unknown > }
	).__osChromelessData = {
		_menuPayload: null,
		_menuSig: null,
		_identity: null,
		_softReload: [],
	};
	(
		window as unknown as { __openStationScreenMetaInstalled: boolean }
	).__openStationScreenMetaInstalled = true;

	const editor = {
		isSavingPost: () => editorState.saving,
		isAutosavingPost: () => editorState.autosaving,
		isEditedPostNew: () => editorState.isNew,
		didPostSaveRequestSucceed: () => editorState.succeeded,
		getCurrentPostId: () => editorState.postId,
		getCurrentPostType: () => 'post',
	};
	( window as unknown as { wp: unknown } ).wp = {
		data: {
			select: ( store: string ) =>
				new Map< string, object >( [
					[ 'core/editor', editor ],
					[ 'core/commands', commandStore ],
				] ).get( store ) ?? null,
			subscribe: ( fn: () => void ) => {
				listeners.push( fn );
				return () => undefined;
			},
		},
		apiFetch,
	};

	// eslint-disable-next-line no-eval -- exercise the emitted source.
	( 0, eval )(
		readFileSync( resolve( ROOT, 'src/chromeless-bridge.js' ), 'utf8' )
	);
	// The watcher wires itself on `load`.
	window.dispatchEvent( new Event( 'load' ) );
} );

beforeEach( () => {
	posted = [];
	apiFetch.mockReset();
	apiFetch.mockResolvedValue( {
		identity: {
			type: 'post',
			id: 42,
			previewUrl: 'http://localhost/?p=42&preview=true',
		},
	} );
	Object.assign( editorState, {
		saving: false,
		autosaving: false,
		isNew: true,
		succeeded: true,
		postId: 42,
	} );
} );

describe( 'editor save-watcher', () => {
	test( 'an autosave of a NEW post re-announces the identity', async () => {
		await runSave( { autosave: true, isNew: true } );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/desktop-mode/v1/content-identity?post=42',
		} );
		expect( identityMessages() ).toEqual( [
			expect.objectContaining( {
				identity: expect.objectContaining( {
					id: 42,
					previewUrl: expect.any( String ),
				} ),
			} ),
		] );
		expect( broadcastMessages()[ 0 ] ).toMatchObject( {
			topic: 'os.post.changed',
			payload: { action: 'created', ids: [ 42 ] },
		} );
	} );

	test( 'an autosave of an existing post is ignored', async () => {
		await runSave( { autosave: true, isNew: false } );

		expect( apiFetch ).not.toHaveBeenCalled();
		expect( identityMessages() ).toHaveLength( 0 );
		expect( broadcastMessages() ).toHaveLength( 0 );
	} );

	test( 'a manual save re-announces the identity', async () => {
		await runSave( { autosave: false, isNew: false } );

		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( identityMessages() ).toHaveLength( 1 );
		expect( broadcastMessages()[ 0 ] ).toMatchObject( {
			payload: { action: 'updated' },
		} );
	} );

	test( 'a failed save announces nothing', async () => {
		editorState.succeeded = false;
		await runSave( { autosave: true, isNew: true } );

		expect( apiFetch ).not.toHaveBeenCalled();
		expect( posted ).toHaveLength( 0 );
	} );
} );

/**
 * As much of React as the bridge uses, because React is no dependency of this
 * repository. A component is remembered by its key; an effect runs after the
 * render when its deps changed. `update()` is a store that changed: everything
 * renders again.
 */
function tinyReact() {
	interface Node { type: unknown; props: { key?: string } | null; children?: Node[] }
	interface Cell { deps?: unknown[]; value?: unknown; cleanUp?: unknown }
	const memory = new Map< string, Cell[] >();
	let app: Node | null = null;
	let cells: Cell[] = [];
	let cursor = 0;
	const effects: Array< () => void > = [];

	/** Calls back when the deps of the next hook are not the ones of the last render. */
	const whenChanged = ( deps: unknown[], run: ( cell: Cell ) => void ): Cell => {
		const cell = ( cells[ cursor++ ] ??= {} );
		if ( ! cell.deps || deps.some( ( dep, i ) => dep !== cell.deps![ i ] ) ) {
			run( cell );
		}
		cell.deps = deps;
		return cell;
	};
	const cleanUp = ( cell: Cell ) => typeof cell.cleanUp === 'function' && cell.cleanUp();
	const update = () => {
		const painted = new Set< string >();
		const paint = ( node: Node | null ): void => {
			if ( typeof node?.type !== 'function' ) {
				node?.children?.forEach( paint );
				return;
			}
			const key = node.props?.key ?? 'app';
			painted.add( key );
			cells = memory.get( key ) ?? [];
			memory.set( key, cells );
			cursor = 0;
			paint( node.type( node.props ) );
		};
		paint( app );
		memory.forEach( ( left, key ) => {
			if ( ! painted.has( key ) ) {
				memory.delete( key );
				left.forEach( cleanUp );
			}
		} );
		effects.splice( 0 ).forEach( ( run ) => run() );
	};
	const show = ( node: Node | null ) => {
		app = node;
		update();
	};
	return {
		update,
		element: {
			Fragment: 'Fragment',
			createElement: ( type: unknown, props: Node[ 'props' ], children?: Node[] ): Node =>
				( { type, props, children } ),
			useRef: () => ( {} ),
			useMemo: ( make: () => unknown, deps: unknown[] ) =>
				whenChanged( deps, ( cell ) => ( cell.value = make() ) ).value,
			useEffect: ( run: () => unknown, deps: unknown[] ) => {
				whenChanged( deps, ( cell ) => effects.push( () => {
					cleanUp( cell );
					cell.cleanUp = run();
				} ) );
			},
			createRoot: () => ( { render: show, unmount: () => show( null ) } ),
			renderToString: ( icon: { svg: string } ) => icon.svg,
		},
	};
}

describe( 'the commands of the editor, in the palette of the shell', () => {
	let react: ReturnType< typeof tinyReact >;
	const lists = () => posted
		.filter( ( m ) => m.type === 'os-commands-list' )
		.map( ( m ) => m.commands as Array< Record< string, unknown > > );
	const names = () => lists().map( ( list ) => list.map( ( command ) => command.name ) );
	/** The shell posts a message, and the pause before an answer goes by. */
	const say = ( data: object, wait = 100 ) => {
		window.dispatchEvent( new MessageEvent( 'message', { origin: window.location.origin, data } ) );
		vi.advanceTimersByTime( wait );
	};
	/** The store changes, and the page renders again. */
	const change = () => {
		react.update();
		vi.advanceTimersByTime( 100 );
	};
	const loader = ( name: string, ...list: Command[] ) => ( { name, hook: () => ( { commands: list } ) } );

	beforeEach( () => {
		vi.useFakeTimers();
		react = tinyReact();
		const { wp } = window as unknown as { wp: { element: unknown; data: Record< string, unknown > } };
		wp.element = react.element;
		wp.data.useSelect = ( read: ( select: unknown ) => unknown ) => read( wp.data.select );
		commands = [];
		loaders = [];
	} );

	afterEach( () => {
		say( { type: 'os-commands-unsubscribe' } );
		vi.useRealTimers();
	} );

	test( 'come with the ones for the selected block first, each once and only if it can run', () => {
		const callback = () => {};
		commands = [
			{ name: 'core/preferences', label: 'Preferences', callback },
			{ name: 'block/copy', label: 'Copy, again', callback },
			{ name: 'core/off', label: 'Off', disabled: true, callback },
			{ name: 'core/no-label', callback },
		];
		loaders = [
			loader( 'blocks', { name: 'block/copy', label: 'Copy', callback }, { name: 'block/remove', label: 'Remove', callback } ),
			// One that fails takes no other with it.
			{ name: 'broken', hook: () => {
				throw new Error( 'no block' );
			} },
		];
		expect( lists() ).toHaveLength( 0 );
		say( { type: 'os-commands-subscribe' } );
		expect( names() ).toEqual( [ [ 'block/copy', 'block/remove', 'core/preferences' ] ] );
		expect( lists()[ 0 ][ 0 ] ).toMatchObject( { label: 'Copy', kind: 'action' } );
	} );

	test( 'that only go to a page say which one, so that it opens in a window', () => {
		const target = 'site-editor.php';
		const run = vi.fn();
		const location = { assign: run, replace: run };
		commands = [
			{ name: 'go/href', label: 'A', callback: () => {
				document.location.href = 'post-new.php?post_type=page';
			} },
			{ name: 'go/assign', label: 'B', callback: () => location.assign( '/wp-admin/plugins.php' ) },
			// Only the callback knows where this one goes.
			{ name: 'go/computed', label: 'C', callback: () => location.assign( target ) },
		];
		say( { type: 'os-commands-subscribe' } );
		expect( lists()[ 0 ].map( ( { kind, url } ) => [ kind, url ] ) ).toEqual( [
			[ 'navigate', 'http://localhost/wp-admin/post-new.php?post_type=page' ],
			[ 'navigate', 'http://localhost/wp-admin/plugins.php' ],
			[ 'action', undefined ],
		] );
		// Asking never runs them.
		expect( run ).not.toHaveBeenCalled();
	} );

	test( 'bring their icon as markup', () => {
		commands = [
			{ name: 'icon/drawn', label: 'A', icon: { svg: '<svg viewBox="0 0 24 24"></svg>' } },
			{ name: 'icon/named', label: 'B', icon: 'dashicons-admin-post' },
			{ name: 'icon/other', label: 'C', icon: { svg: '<div onclick="x()"></div>' } },
		];
		commands.forEach( ( command ) => ( command.callback = () => {} ) );
		say( { type: 'os-commands-subscribe' } );
		expect( lists()[ 0 ].map( ( { icon, iconSvg } ) => [ icon, iconSvg ] ) ).toEqual( [
			[ undefined, '<svg viewBox="0 0 24 24"></svg>' ],
			[ 'dashicons-admin-post', undefined ],
			[ undefined, '' ],
		] );
	} );

	test( 'follow the editor, and are sent only when they change', () => {
		const callback = () => {};
		loaders = [ loader( 'blocks', { name: 'block/copy', label: 'Copy', callback } ) ];
		say( { type: 'os-commands-subscribe' } );
		change();
		// Another plugin comes with a loader that has nothing to offer here.
		loaders = [ ...loaders, loader( 'patterns' ) ];
		change();
		expect( names() ).toEqual( [ [ 'block/copy' ] ] );
		loaders = [ loader( 'blocks', { name: 'image/crop', label: 'Crop', callback } ) ];
		change();
		loaders = [];
		commands = [ { name: 'core/preferences', label: 'Preferences', callback } ];
		change();
		expect( names() ).toEqual( [ [ 'block/copy' ], [ 'image/crop' ], [ 'core/preferences' ] ] );
	} );

	test( 'run in the editor when they are chosen, for the block selected when the palette opened', () => {
		const ran: string[] = [];
		const duplicate = ( block: string ) => loader( 'blocks', {
			name: 'block/duplicate',
			label: 'Duplicate',
			callback: ( { close } ) => {
				close();
				ran.push( block );
			},
		} );
		loaders = [ duplicate( 'heading' ) ];
		say( { type: 'os-commands-subscribe' } );
		say( { type: 'os-commands-unsubscribe' } );
		loaders = [ duplicate( 'image' ) ];
		say( { type: 'os-commands-subscribe' } );
		say( { type: 'os-commands-invoke', name: 'block/duplicate' } );
		expect( ran ).toEqual( [ 'image' ] );

		// Registered since the last list, unknown, and broken.
		commands = [
			{ name: 'late', callback: () => ran.push( 'late' ) },
			{ name: 'broken', callback: () => {
				throw new Error( 'x' );
			} },
		];
		say( { type: 'os-commands-invoke', name: 'broken' } );
		say( { type: 'os-commands-invoke', name: 'nobody' } );
		say( { type: 'os-commands-invoke', name: 'late' } );
		expect( ran ).toEqual( [ 'image', 'late' ] );
	} );

	test( 'cost the editor nothing once the palette is closed, and all come back with it', () => {
		const hook = vi.fn( () => ( { commands: [ { name: 'block/copy', label: 'Copy', callback: () => {} } ] } ) );
		loaders = [ { name: 'blocks', hook } ];
		const elements = document.body.childElementCount;
		say( { type: 'os-commands-subscribe' } );
		// The palette of a window that got the focus back asks again.
		say( { type: 'os-commands-subscribe' } );
		expect( names() ).toEqual( [ [ 'block/copy' ], [ 'block/copy' ] ] );
		say( { type: 'os-commands-unsubscribe' } );
		expect( document.body.childElementCount ).toBe( elements );
		hook.mockClear();
		change();
		expect( hook ).not.toHaveBeenCalled();
		expect( lists() ).toHaveLength( 2 );
		say( { type: 'os-commands-subscribe' } );
		expect( names() ).toHaveLength( 3 );
	} );

	test( 'wait for the scripts of WordPress, which may load after the bridge', () => {
		const { wp } = window as unknown as { wp: { data?: unknown } };
		const { data } = wp;
		commands = [ { name: 'core/preferences', label: 'Preferences', callback: () => {} } ];
		delete wp.data;
		say( { type: 'os-commands-subscribe' }, 400 );
		expect( lists() ).toHaveLength( 0 );
		wp.data = data;
		vi.advanceTimersByTime( 300 );
		expect( names() ).toEqual( [ [ 'core/preferences' ] ] );
	} );
} );
