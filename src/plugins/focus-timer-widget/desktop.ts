/**
 * Focus Timer — a thin, typed accessor over the slice of OpenStation's
 * public runtime API this widget uses: the window manager, to list open
 * windows for the "link a window" picker, look up the currently focused
 * window, and shake the target window when time is up.
 *
 * A widget bundle talks to the shell through the `window.wp.os`
 * runtime global rather than importing the shell's singletons directly,
 * so it stays decoupled from build-time internals.
 */

/** A live open window, as exposed by the window manager. */
export interface DesktopWindow {
	readonly id: string;
	readonly config: { title?: string; icon?: string; url?: string };
	readonly element: HTMLElement;
	/** Public attention nudge — a short horizontal shake. */
	shake?(): void;
}

interface WindowManager {
	getAll(): DesktopWindow[];
	getById( id: string ): DesktopWindow | undefined;
	getFocused?(): DesktopWindow | undefined;
	isActive( id: string ): boolean;
}

interface DesktopApi {
	windowManager?: WindowManager;
}

function desktopApi(): DesktopApi | undefined {
	return ( window as unknown as { wp?: { os?: DesktopApi } } ).wp
		?.os;
}

/** All open windows, in the window manager's own order. */
export function listWindows(): DesktopWindow[] {
	try {
		return desktopApi()?.windowManager?.getAll() ?? [];
	} catch {
		return [];
	}
}

export function getWindow( id: string ): DesktopWindow | undefined {
	try {
		return desktopApi()?.windowManager?.getById( id );
	} catch {
		return undefined;
	}
}

/** Currently focused and active window, or undefined if it is not visible. */
export function getFocusedWindow(): DesktopWindow | undefined {
	try {
		const manager = desktopApi()?.windowManager;
		const focused = manager?.getFocused?.();
		return manager && focused && manager.isActive( focused.id )
			? focused
			: undefined;
	} catch {
		return undefined;
	}
}

/**
 * Shake a window by id. Returns true if the window existed and a shake
 * was requested. Silently no-ops when the window is gone (the user
 * closed the linked window) or the runtime predates `Window.shake()`.
 */
export function shakeWindow( id: string ): boolean {
	const win = getWindow( id );
	if ( ! win || typeof win.shake !== 'function' ) {
		return false;
	}
	win.shake();
	return true;
}

