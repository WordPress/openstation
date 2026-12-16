/**
 * The items an administrator hid for the user's role.
 *
 * The list comes from the server (`roleHiddenNav` in the boot config,
 * stored by `includes/role-navigation.php`). Apps and controls are
 * registered in the browser, so the shell is the first place that can
 * take them out.
 */

import type { NavItem } from './types';

/** The id an item is stored under: the server's `sanitize_key()`. */
export const roleNavKey = ( id: string ): string =>
	id.toLowerCase().replace( /[^a-z0-9_-]/g, '' );

/**
 * `items` without the ones the role does not get.
 *
 * Two items stay whatever the list says. A locked one is the way out of
 * the shell. One with a `menu` source was already decided on the server,
 * where a late `openstation_dock_items` callback has the last word.
 */
export function withoutRoleHidden(
	items: readonly NavItem[],
	hidden: readonly string[],
): NavItem[] {
	return items.filter(
		( item ) =>
			item.locked ||
			item.menu ||
			! hidden.includes( roleNavKey( item.id ) ),
	);
}
