# Navigation and mobile

[Help index](index.md) · [Appearance](appearance.md) · [Features](features.md)

## Put launchers where you want them

Navigation lists the same live launcher registry the shell uses. Each placeable item can appear on its **rail**, on the **desktop**, on **both**, or be **hidden**. MIO's `set_navigation_placement` takes a returned item `id` and `placement` (`rail`, `desktop`, `both`, `hidden`). It merges just that item into existing preferences, preserving all others.

In Split, a core menu's rail is the sidebar; other items use the dock. In Unified everything uses the one dock. The API value remains `rail`, so saved placement survives layout changes.

Locked or transient launchers cannot be moved by MIO. Some system tiles are deliberately not placeable; they do not appear in its catalog. Hiding a launcher does not deactivate its plugin or delete its contents. The Mio tile can be hidden independently of whether the companion is enabled.

## Navigation by role

Administrators get one more section at the end of Navigation. Pick a role, then switch off the admin menus, apps and OpenStation controls that role should not see. The list is the one above it, in the same order. The change is saved at once, applies to everyone in the role, and shows the next time they load OpenStation: the item leaves their dock, sidebar, desktop, phone home screen and their own Navigation page. A menu also leaves their command palette; commands for apps and controls stay there.

It hides the item and does not block what it opens. A page still opens from a link or a typed address, and an app still opens from a command. To keep people out of a page, change what the role is allowed to do. While the window of a hidden app is open, it has a tile on the dock like any other window. A page opened from a hidden menu has no tabs for the menu's other pages, and a role with “Dashboard” switched off still starts on the Dashboard.

- Switching off “System” takes away that role's dock route to Preferences and Log out. “Exit OpenStation” is not in the list and always stays.
- An app icon that someone moved into a desktop folder stays in that folder and still opens.
- A workspace that lists a hidden item does not open it for that role.
- An item that is switched back on returns to the dock, sidebar or desktop, wherever each person had it. If they reordered the dock or sidebar in the meantime, it can come back in a different position.
- Anyone who can manage the site's options always sees everything, so roles that can are not in the list.
- Someone with several roles loses an item only when every one of their roles hides it.
- People who cannot list users have “Profile” where an administrator has “Users”. It is the same menu to WordPress, so switching off “Users” for their role hides their “Profile”.

This is a site setting, not a personal one. MIO has no action for it, and “Reset to defaults” leaves it alone.

## Phone layout

`set_mobile_layout` accepts `auto`, `desktop`, `mobile`, or `classic`. Automatic follows the viewport. Desktop forces the desktop experience, including on a phone. Mobile forces the phone interface, including on a large screen for previewing. Classic keeps plain wp-admin on a phone (judged from the browser's user agent) and follows the viewport everywhere else; set from a phone, the shell leaves for classic admin as soon as the setting is saved. Changing modes may alter or hide the current desktop conversation surface; completed settings writes remain in effect.

## Phone tab bar pins

The phone tab bar reserves slots for Home and the app switcher. Up to three additional launchers can be pinned in order. `list_options` returns `phonePins`; `set_mobile_tabs` accepts a unique list of up to three of those ids. Empty means “use the server defaults,” not “remove every pin.” Unknown or unavailable ids are rejected by the MIO action.

To change a single pin while retaining others, read current settings and construct the desired complete list. Never replace the user's other pins unless requested. The phone's pin list is distinct from desktop Navigation placement.

## Examples

- “Put Media on the desktop and keep it in the dock”: look up its id and set placement `both`.
- “Hide the MIO dock icon”: choose the Mio item's placement `hidden`; this does not disable MIO.
- “Keep Posts, Pages and Media in the phone tabs”: look up their current ids, then set the three-item list in the requested order.
