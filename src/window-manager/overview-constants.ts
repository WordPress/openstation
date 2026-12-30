/**
 * OpenStation — Overview layout constants.
 *
 * Pulled into a dedicated module so `desktops.ts` and `overview.ts`
 * can both import it without forming an import cycle through either
 * side's function exports.
 */

/** Height of a thumbnail's label. `createOverviewLabel()` sets it on the element. */
export const OVERVIEW_LABEL_HEIGHT = 28;

/**
 * What a label takes above its thumbnail: its height and a 6 px gap.
 *
 * The layout keeps this free at the top of every cell. The gap between
 * two rows is only 24 px, so without it the labels from the second row
 * on would land on the thumbnails above them.
 */
export const OVERVIEW_LABEL_RESERVE = OVERVIEW_LABEL_HEIGHT + 6;

/**
 * Vertical space reserved at the top of the desktop area for the
 * overview top bar. Used by `enterOverview` and the close-desktop
 * relayout path to push the thumbnail grid downward so tiles aren't
 * covered by the bar.
 */
export const OVERVIEW_TOP_BAR_RESERVE = 120;

/**
 * The extra reserve when the bar carries a header row above its tiles
 * — the site switcher on a network (`installOverviewHeader()`). A
 * constant rather than a measurement: the row is a kit component
 * whose shadow content may not have rendered on the frame the layout
 * runs, and a number that is right every time beats one that is
 * exact most of the time.
 */
export const OVERVIEW_TOP_BAR_HEADER_RESERVE = 56;

/**
 * The reserve for the bar as built: the base, plus the header row's
 * share when the bar has one.
 *
 * @param bar The mounted top bar, or null before / without one.
 */
export function overviewTopBarReserve( bar: HTMLElement | null ): number {
	return (
		OVERVIEW_TOP_BAR_RESERVE +
		( bar?.querySelector( '.os-overview-top-bar__header' )
			? OVERVIEW_TOP_BAR_HEADER_RESERVE
			: 0 )
	);
}
