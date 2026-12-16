/**
 * Keep the keyboard where it was while a control saves.
 *
 * A control that disables itself for the length of a request loses the
 * focus, and the browser hands it to the page body: a keyboard user
 * starts over from the top.
 */

/** The focusable part of a kit component, which is inside its shadow root. */
const focusTarget = ( el: Element | null | undefined ): HTMLElement | null =>
	el?.shadowRoot?.querySelector< HTMLElement >( 'button' ) ?? ( el as HTMLElement | null );

/**
 * Remember the focused control, before it is disabled.
 *
 * @param scope    The view the control is in.
 * @param fallback Selector, inside `scope`, for where to go when that
 *                 control is gone afterwards, like a "Clear" button once
 *                 there is nothing to clear.
 * @return Call it once the controls are back. Does nothing when the focus
 *         has moved to something else meanwhile.
 */
export function holdFocus( scope: HTMLElement, fallback: string ): () => void {
	const doc = scope.ownerDocument;
	const held = doc.activeElement;
	return () => {
		// A component updates its shadow root in a microtask, so its
		// button is still disabled right after the repaint.
		queueMicrotask( () => {
			if ( held && held !== doc.body && doc.activeElement === doc.body ) {
				focusTarget( held.isConnected ? held : scope.querySelector( fallback ) )?.focus();
			}
		} );
	};
}
