/**
 * The real stylesheets in a test: a script that waits for an animation
 * is held to the time the stylesheet gives it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Puts a file of `assets/css/` on the page. Call what it returns to take it away. */
export function addStylesheet( file: string ): () => void {
	const style = document.createElement( 'style' );
	style.textContent = readFileSync( resolve( __dirname, '../../../assets/css', file ), 'utf8' );
	document.head.append( style );
	return () => style.remove();
}

/** When the last transition of an element is over, in ms. */
export function transitionEnd( element: Element ): number {
	const times = ( property: string ): number[] =>
		getComputedStyle( element ).getPropertyValue( property ).split( ',' ).map( parseFloat );
	const delays = times( 'transition-delay' );
	const ends = times( 'transition-duration' ).map( ( duration, i ) => duration + delays[ i ] );
	return Math.round( Math.max( ...ends ) * 1000 );
}
