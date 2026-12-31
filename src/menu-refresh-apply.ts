/**
 * Live-menu-refresh payload applier.
 *
 * Pure factory extracted from `desktop.ts` so it can be exercised in
 * isolation. Given the parent shell's mutable `config`, the dock
 * instance, and the per-surface sync callbacks, returns a single
 * `applyPayload( payload )` function that mirrors a fresh
 * `os-plugins-changed` payload onto the live shell — adding
 * dock tiles, repainting widgets, registering plugin wallpapers,
 * re-rendering wallpaper-shortcut icons, and so on, all without an F5.
 *
 * Owns the contract that lists EVERY payload key the chromeless bridge
 * may emit. Adding a new key here is a documented breaking change for
 * plugin authors who watch live-refresh behaviour.
 */
import type { DockItem } from './dock';
import { hydrateScriptDeps } from './script-dep-payloads';
import type {
	DesktopCommandScriptServerEntry,
	DesktopCommandServerEntry,
	DesktopConfig,
	DesktopDockRailRendererScriptServerEntry,
	DesktopIconServerEntry,
	DesktopSettingsTabScriptServerEntry,
	DesktopSettingsTabServerEntry,
	DesktopTitleBarButtonScriptServerEntry,
	DesktopWindowActionScriptServerEntry,
	DesktopWindowThemeScriptServerEntry,
	DesktopWindowThemeServerEntry,
	DesktopWindowControlScriptServerEntry,
	DesktopWindowControlServerEntry,
	DesktopWindowSlotScriptServerEntry,
	DesktopWindowSlotServerEntry,
	DesktopWindowChromeScriptServerEntry,
	DesktopWindowChromeServerEntry,
	DesktopGameServerEntry,
	DesktopUnfocusEffectScriptServerEntry,
	DesktopWindowLinkRendererScriptServerEntry,
	DesktopWallpaperServerEntry,
	DesktopWidgetServerEntry,
	DesktopWindowNoticeServerEntry,
	DesktopThemeServerEntry,
	NativeWindowServerEntry,
	NativeWindowWireEntry,
	MultisiteConfig,
} from './types';
import { hydrateServerEntries, windowScriptData } from './native-windows';
import { applyServerWindowNotices } from './window-notices-server-sync';
import { applyAdminBarUpdates } from './admin-bar-updates';

/** Shape of every payload key the bridge may carry. */
export interface MenuRefreshPayload {
	dockItems?: unknown;
	nativeWindows?: unknown;
	nativeWindowScriptData?: unknown;
	serverWidgets?: unknown;
	serverWallpapers?: unknown;
	serverCommandScripts?: unknown;
	serverCommands?: unknown;
	serverSettingsTabScripts?: unknown;
	serverSettingsTabs?: unknown;
	serverDockRailRendererScripts?: unknown;
	serverTitleBarButtonScripts?: unknown;
	serverWindowActionScripts?: unknown;
	serverWindowThemeScripts?: unknown;
	serverWindowThemes?: unknown;
	serverWindowControlScripts?: unknown;
	serverWindowControls?: unknown;
	serverWindowSlotScripts?: unknown;
	serverWindowSlots?: unknown;
	serverWindowChromeScripts?: unknown;
	serverWindowChromes?: unknown;
	serverUnfocusEffectScripts?: unknown;
	serverWindowLinkRendererScripts?: unknown;
	serverWindowNotices?: unknown;
	serverGames?: unknown;
	serverDesktopThemes?: unknown;
	desktopIcons?: unknown;
	/** Handle => payload for every `scriptDeps` list; see `src/script-dep-payloads.ts`. */
	scriptDepPayloads?: unknown;
	updateCounts?: unknown;
	/** The site switcher's rows on a network, null elsewhere; absent in an older payload. */
	multisite?: unknown;
}

/** Dependencies the applier needs from the shell. */
export interface MenuRefreshDeps {
	/**
	 * Push a fresh dock-items list into whichever rails are live for
	 * the current desktop layout. Routes core/plugin partitioning
	 * through the layout dispatcher rather than reaching for a single
	 * `Dock` instance — necessary because Classic uses two docks.
	 *
	 * No-op when the layout dispatcher hasn't been wired (older shell
	 * markup, head-less tests).
	 */
	applyDockItems: ( items: DockItem[] ) => void;
	desktopArea: HTMLElement;
	config: DesktopConfig;
	syncNativeWindows: ( list: NativeWindowServerEntry[] ) => Promise< void >;
	syncServerWidgets: ( list: DesktopWidgetServerEntry[] ) => Promise< void >;
	syncServerWallpapers: (
		list: DesktopWallpaperServerEntry[],
	) => Promise< void >;
	syncServerCommands: (
		scripts: DesktopCommandScriptServerEntry[],
		commands?: DesktopCommandServerEntry[],
	) => Promise< void >;
	syncServerSettingsTabs: (
		scripts: DesktopSettingsTabScriptServerEntry[],
		tabs?: DesktopSettingsTabServerEntry[],
	) => Promise< void >;
	syncServerTitleBarButtons: (
		scripts: DesktopTitleBarButtonScriptServerEntry[],
	) => Promise< void >;
	syncServerWindowActions: (
		scripts: DesktopWindowActionScriptServerEntry[],
	) => Promise< void >;
	syncServerWindowThemes: (
		scripts: DesktopWindowThemeScriptServerEntry[],
		themes?: DesktopWindowThemeServerEntry[],
	) => Promise< void >;
	syncServerWindowControls: (
		scripts: DesktopWindowControlScriptServerEntry[],
		controls?: DesktopWindowControlServerEntry[],
	) => Promise< void >;
	syncServerWindowSlots: (
		scripts: DesktopWindowSlotScriptServerEntry[],
		slots?: DesktopWindowSlotServerEntry[],
	) => Promise< void >;
	syncServerWindowChromes: (
		scripts: DesktopWindowChromeScriptServerEntry[],
		chromes?: DesktopWindowChromeServerEntry[],
	) => Promise< void >;
	syncServerUnfocusEffects: (
		scripts: DesktopUnfocusEffectScriptServerEntry[],
	) => Promise< void >;
	syncServerWindowLinkRenderers: (
		scripts: DesktopWindowLinkRendererScriptServerEntry[],
	) => Promise< void >;
	syncServerDockRailRenderers: (
		scripts: DesktopDockRailRendererScriptServerEntry[],
	) => Promise< void >;
	syncServerGames: ( list: DesktopGameServerEntry[] ) => Promise< void >;
	/**
	 * Take the multisite block a fresh payload carries — the site
	 * switcher's rows — so the row above overview's tiles follows the
	 * network registry. `null` means this shell has no network.
	 */
	applyMultisite?: ( block: MultisiteConfig | null ) => void;
	/**
	 * Reconcile the desktop-theme library against a fresh payload.
	 * Synchronous — themes carry no script to load.
	 *
	 * Optional so callers/tests that predate desktop themes keep
	 * working unchanged.
	 */
	syncServerDesktopThemes?: ( list: DesktopThemeServerEntry[] ) => void;
	renderIcons: ( icons: DesktopIconServerEntry[] | undefined ) => void;
	/**
	 * Replace the layout dispatcher's server-registered desktop-icons
	 * list (`layoutDispatcher.applyDesktopIcons`). `renderIcons` alone
	 * only repaints the legacy `.os-icons` rail — which is
	 * `display: none` whenever a files layer is mounted — so without
	 * this the nav model (and the files-layer shortcut grid that reads
	 * it via `syncShortcuts`) kept serving the boot-time icon list and
	 * a live refresh never surfaced new wallpaper icons. Optional so
	 * callers/tests that predate it keep working unchanged.
	 */
	applyDesktopIcons?: ( icons: DesktopIconServerEntry[] | undefined ) => void;
	/**
	 * Refetch the desktop root's file placements (folder 0) from
	 * REST and write them into the files store. Server-registered
	 * icons surface on files-layer desktops as REAL placement rows
	 * that the server mints/hides at read time (`auto_place_orphans`
	 * + the registry-backed `exists` flag), so a changed icon list
	 * is only fully visible after a round-trip — the nav/shortcut
	 * sync alone deliberately never mints synthetics for icon-backed
	 * items. Called only when the payload's icon id-set actually
	 * differs from the previous one, with the ids that are new in
	 * this payload so the caller can seat their freshly minted
	 * placements on the visible desktop. Optional, like its siblings.
	 */
	refreshRootPlacements?: ( addedIconIds: string[] ) => void;
	/**
	 * Re-run the files-layer shortcut reconciliation
	 * (`syncShortcutsWithVisibility`) against the freshly-applied dock
	 * items. Keeps user-promoted shortcuts current when a plugin
	 * activation or
	 * deactivation changes the core/plugin menu split live, instead of
	 * only refreshing on the next OS Settings change.
	 *
	 * Optional so older callers/tests that don't wire the files layer
	 * keep working unchanged.
	 */
	syncShortcuts?: () => void;
	/**
	 * Re-seed open iframe windows' submenu tabs from the new dock items.
	 * A window builds its tab strip once, at open; without this a theme
	 * switch inside the Appearance window leaves it offering Menus and
	 * Widgets the dock has already dropped.
	 */
	syncWindowSubmenus?: () => void;
}

/**
 * Public CustomEvent name dispatched on `document` when a registry is
 * mutated by the live-refresh applier. Plugin authors subscribe to
 * react to a peer plugin being activated/deactivated mid-session
 * without paying a page reload — the event detail names the registry
 * and the id-based diff against the prior snapshot.
 *
 * Naming: `os-*`, NOT `os-*`. The `wp-` prefix is
 * reserved for WordPress Core per plugin reviewer guidelines; all
 * public surface uses the project-owned prefix.
 */
export const REGISTRY_CHANGED_EVENT = 'os-registry-changed';

/** Shape of the `os-registry-changed` event detail. */
export interface RegistryChangedDetail {
	registry:
		| 'dock-items'
		| 'native-windows'
		| 'desktop-icons';
	added: string[];
	removed: string[];
}

function diffIds(
	prev: ReadonlyArray< { id?: unknown } > | undefined,
	next: ReadonlyArray< { id?: unknown } >,
): { added: string[]; removed: string[] } {
	const prevIds = new Set< string >();
	if ( Array.isArray( prev ) ) {
		for ( const item of prev ) {
			if ( item && typeof item.id === 'string' ) {
				prevIds.add( item.id );
			}
		}
	}
	const nextIds = new Set< string >();
	for ( const item of next ) {
		if ( item && typeof item.id === 'string' ) {
			nextIds.add( item.id );
		}
	}
	const added: string[] = [];
	for ( const id of nextIds ) {
		if ( ! prevIds.has( id ) ) {
			added.push( id );
		}
	}
	const removed: string[] = [];
	for ( const id of prevIds ) {
		if ( ! nextIds.has( id ) ) {
			removed.push( id );
		}
	}
	return { added, removed };
}

function emitRegistryChanged(
	registry: RegistryChangedDetail[ 'registry' ],
	prev: ReadonlyArray< { id?: unknown } > | undefined,
	next: ReadonlyArray< { id?: unknown } >,
): void {
	const { added, removed } = diffIds( prev, next );
	if ( added.length === 0 && removed.length === 0 ) {
		return;
	}
	if ( typeof document === 'undefined' ) {
		return;
	}
	const detail: RegistryChangedDetail = { registry, added, removed };
	document.dispatchEvent(
		new CustomEvent( REGISTRY_CHANGED_EVENT, { detail } ),
	);
}

export function createApplyPayload(
	deps: MenuRefreshDeps,
): ( payload: MenuRefreshPayload ) => void {
	const {
		applyDockItems,
		config,
		syncNativeWindows,
		syncServerWidgets,
		syncServerWallpapers,
		syncServerCommands,
		syncServerSettingsTabs,
		syncServerTitleBarButtons,
		syncServerWindowActions,
		syncServerWindowThemes,
		syncServerWindowControls,
		syncServerWindowSlots,
		syncServerWindowChromes,
		syncServerUnfocusEffects,
		syncServerWindowLinkRenderers,
		syncServerDockRailRenderers,
		syncServerGames,
		syncServerDesktopThemes,
		renderIcons,
		applyDesktopIcons,
		refreshRootPlacements,
		syncShortcuts,
		syncWindowSubmenus,
		applyMultisite,
	} = deps;

	// Icons the bridge read off a window's admin menu (a computed
	// `url( … )`), by dock item URL. The refresh probe renders no menu
	// and sends the gear again, so a plugin activated live would lose
	// its icon to the next probe until a full reload.
	const harvestedIcons = new Map< string, string >();

	/** An icon list's ids, in list order. */
	const iconIds = (
		list: ReadonlyArray< { id?: unknown } > | undefined,
	): string[] => ( list ?? [] ).map( ( icon ) => String( icon?.id ?? '' ) );

	/** Order-insensitive fingerprint of an icon list's ids. */
	const iconIdSet = (
		list: ReadonlyArray< { id?: unknown } > | undefined,
	): string => iconIds( list ).sort().join( '\n' );

	return function applyPayload( payload: MenuRefreshPayload ): void {
		// Entries carry dependency handles; put the payloads back first.
		hydrateScriptDeps( payload );
		// Keep the map beside the entries it decodes: after a plugin
		// activates, `config.server*` and `config.nativeWindows` hold its
		// handles, and anything that re-runs `hydrateScriptDeps( config )`
		// or reads the map (`wp.os.debug.window()` resolves a window's URL
		// through it) must find them. Merged, not replaced; the newer
		// payload wins a handle. `windowScriptData()` also accepts an
		// older server's `nativeWindowScriptData`, so config only ever
		// holds the one map (GH#898).
		const incomingMap = windowScriptData( payload );
		if ( incomingMap ) {
			config.scriptDepPayloads = {
				...config.scriptDepPayloads,
				...( incomingMap as DesktopConfig[ 'scriptDepPayloads' ] ),
			};
		}
		const dockItems = payload.dockItems;
		const nativeWindows = payload.nativeWindows;
		const serverWidgets = payload.serverWidgets;
		const serverWallpapers = payload.serverWallpapers;
		const serverCommandScripts = payload.serverCommandScripts;
		const serverCommands = payload.serverCommands;
		const serverSettingsTabScripts = payload.serverSettingsTabScripts;
		const serverSettingsTabs = payload.serverSettingsTabs;
		const serverDockRailRendererScripts = payload.serverDockRailRendererScripts;
		const serverTitleBarButtonScripts = payload.serverTitleBarButtonScripts;
		const serverWindowActionScripts = payload.serverWindowActionScripts;
		const serverWindowThemeScripts = payload.serverWindowThemeScripts;
		const serverWindowThemes = payload.serverWindowThemes;
		const serverWindowControlScripts = payload.serverWindowControlScripts;
		const serverWindowControls = payload.serverWindowControls;
		const serverWindowSlotScripts = payload.serverWindowSlotScripts;
		const serverWindowSlots = payload.serverWindowSlots;
		const serverWindowChromeScripts = payload.serverWindowChromeScripts;
		const serverWindowChromes = payload.serverWindowChromes;
		const serverUnfocusEffectScripts = payload.serverUnfocusEffectScripts;
		const serverWindowLinkRendererScripts =
			payload.serverWindowLinkRendererScripts;
		const serverWindowNotices = payload.serverWindowNotices;
		const serverGames = payload.serverGames;
		const serverDesktopThemes = payload.serverDesktopThemes;
		const desktopIcons = payload.desktopIcons;

		// Guard: an empty `dockItems` list almost always means the
		// server side failed to build the menu (e.g. the `$menu` global
		// wasn't populated in REST context and our bootstrap didn't
		// kick in), because WordPress Core always ships Dashboard. Skip
		// the swap entirely rather than wipe the user's sidebar. The
		// one legitimate case is a user whose role has every menu
		// hidden (`includes/role-navigation.php`), and the two look the
		// same from here: that user gets the refresh on the next load.
		if ( ! Array.isArray( dockItems ) || dockItems.length === 0 ) {
			return;
		}
		for ( const item of dockItems as Array< { url?: unknown; icon?: unknown } > ) {
			if ( ! item || typeof item.url !== 'string' || typeof item.icon !== 'string' ) {
				continue;
			}
			if ( item.icon.startsWith( 'url(' ) ) {
				harvestedIcons.set( item.url, item.icon );
			} else if ( item.icon === 'dashicons-admin-generic' && harvestedIcons.has( item.url ) ) {
				item.icon = harvestedIcons.get( item.url );
			}
		}
		const prevDockItems = config.dockItems;
		applyDockItems( dockItems as DesktopConfig[ 'dockItems' ] );
		config.dockItems = dockItems as DesktopConfig[ 'dockItems' ];
		emitRegistryChanged(
			'dock-items',
			prevDockItems as ReadonlyArray< { id?: unknown } > | undefined,
			dockItems as ReadonlyArray< { id?: unknown } >,
		);
		// Re-sync files-layer shortcuts against the new dock-item list —
		// covers promoted shortcuts when a plugin activation or
		// deactivation changes which
		// items exist, without waiting for the next OS Settings change.
		syncShortcuts?.();
		syncWindowSubmenus?.();

		// Native-window sync — server registry is the source of
		// truth for plugin-owned native windows. Tiles added
		// server-side (plugin activated via
		// `openstation_register_window`) appear; tiles whose plugin
		// deactivated disappear. All without a shell reload.
		if ( Array.isArray( nativeWindows ) ) {
			const prevNativeWindows = config.nativeWindows;
			// Wire-format entries + handle-keyed script data — join
			// them the same way the boot path does. A payload from an
			// older server carries no map; the hydrator passes its
			// inline entries through untouched.
			void syncNativeWindows(
				hydrateServerEntries(
					nativeWindows as NativeWindowWireEntry[],
					incomingMap,
				),
			);
			config.nativeWindows =
				nativeWindows as DesktopConfig[ 'nativeWindows' ];
			emitRegistryChanged(
				'native-windows',
				prevNativeWindows as ReadonlyArray< { id?: unknown } > | undefined,
				nativeWindows as ReadonlyArray< { id?: unknown } >,
			);
		}

		// Widget-registry sync — same lifecycle story for the
		// right-column widget layer. Plugins declared via
		// `openstation_register_widget()` show up in the picker
		// without a reload; deactivated plugin widgets disappear.
		if ( Array.isArray( serverWidgets ) ) {
			void syncServerWidgets(
				serverWidgets as DesktopWidgetServerEntry[],
			);
			config.serverWidgets =
				serverWidgets as DesktopConfig[ 'serverWidgets' ];
		}

		// Wallpaper-registry sync — same lifecycle, now for the
		// OS Settings wallpaper picker. New plugin wallpapers
		// surface without a reload; deactivated ones disappear and
		// the active selection falls back to a built-in if it was
		// the one leaving.
		if ( Array.isArray( serverWallpapers ) ) {
			void syncServerWallpapers(
				serverWallpapers as DesktopWallpaperServerEntry[],
			);
			config.serverWallpapers =
				serverWallpapers as DesktopConfig[ 'serverWallpapers' ];
		}

		// Games-registry sync — stub registration only (game scripts
		// load lazily on first launch). New plugin games surface in
		// the Games window without a reload; deactivated ones leave
		// the launcher grid + scoreboard tabs.
		if ( Array.isArray( serverGames ) ) {
			void syncServerGames( serverGames as DesktopGameServerEntry[] );
			config.serverGames =
				serverGames as DesktopConfig[ 'serverGames' ];
		}

		// Desktop-theme library sync — a plugin that registers a
		// theme from code makes it appear in OS Settings → Themes on
		// activation, and lose it on deactivation. If the user was
		// WEARING the departing theme, the sync deactivates locally
		// so the shell doesn't sit on a dead stylesheet.
		if ( Array.isArray( serverDesktopThemes ) ) {
			syncServerDesktopThemes?.(
				serverDesktopThemes as DesktopThemeServerEntry[],
			);
			config.serverDesktopThemes =
				serverDesktopThemes as DesktopConfig[ 'serverDesktopThemes' ];
		}

		// Command-palette sync — loads plugin-contributed command
		// scripts on activation and unregisters owner-tagged commands
		// when a handle leaves the payload. `serverCommandScripts`
		// may be absent on older menu REST responses that haven't
		// been redeployed yet; treat missing as "no change."
		if ( Array.isArray( serverCommandScripts ) ) {
			void syncServerCommands(
				serverCommandScripts as DesktopCommandScriptServerEntry[],
				Array.isArray( serverCommands )
					? ( serverCommands as DesktopCommandServerEntry[] )
					: undefined,
			);
			config.serverCommandScripts =
				serverCommandScripts as DesktopConfig[ 'serverCommandScripts' ];
			if ( Array.isArray( serverCommands ) ) {
				config.serverCommands =
					serverCommands as DesktopConfig[ 'serverCommands' ];
			}
		}

		// Settings-tab sync — mirror of the commands block. Loads
		// plugin-contributed settings-tab scripts on activation and
		// unregisters tabs attributable to a handle that just left
		// the payload.
		if ( Array.isArray( serverSettingsTabScripts ) ) {
			void syncServerSettingsTabs(
				serverSettingsTabScripts as DesktopSettingsTabScriptServerEntry[],
				Array.isArray( serverSettingsTabs )
					? ( serverSettingsTabs as DesktopSettingsTabServerEntry[] )
					: undefined,
			);
			config.serverSettingsTabScripts =
				serverSettingsTabScripts as DesktopConfig[ 'serverSettingsTabScripts' ];
			if ( Array.isArray( serverSettingsTabs ) ) {
				config.serverSettingsTabs =
					serverSettingsTabs as DesktopConfig[ 'serverSettingsTabs' ];
			}
		}

		// Title-bar-button sync — same shape as the commands block.
		if ( Array.isArray( serverTitleBarButtonScripts ) ) {
			void syncServerTitleBarButtons(
				serverTitleBarButtonScripts as DesktopTitleBarButtonScriptServerEntry[],
			);
			config.serverTitleBarButtonScripts =
				serverTitleBarButtonScripts as DesktopConfig[ 'serverTitleBarButtonScripts' ];
		}

		// Window-action sync — same shape. Loads plugin scripts on
		// activation so their `registerWindowAction()` row is in the
		// next ⋯ menu that opens; owner-tagged sweep on deactivation.
		if ( Array.isArray( serverWindowActionScripts ) ) {
			void syncServerWindowActions(
				serverWindowActionScripts as DesktopWindowActionScriptServerEntry[],
			);
			config.serverWindowActionScripts =
				serverWindowActionScripts as DesktopConfig[ 'serverWindowActionScripts' ];
		}

		// Window themes, controls, slots and chromes — same shape as the
		// commands block. Open windows repaint through each registry's
		// subscribers, and a list that did not change repaints nothing.
		if ( Array.isArray( serverWindowThemeScripts ) ) {
			void syncServerWindowThemes(
				serverWindowThemeScripts as DesktopWindowThemeScriptServerEntry[],
				Array.isArray( serverWindowThemes )
					? ( serverWindowThemes as DesktopWindowThemeServerEntry[] )
					: undefined,
			);
			config.serverWindowThemeScripts =
				serverWindowThemeScripts as DesktopConfig[ 'serverWindowThemeScripts' ];
			if ( Array.isArray( serverWindowThemes ) ) {
				config.serverWindowThemes =
					serverWindowThemes as DesktopConfig[ 'serverWindowThemes' ];
			}
		}
		if ( Array.isArray( serverWindowControlScripts ) ) {
			void syncServerWindowControls(
				serverWindowControlScripts as DesktopWindowControlScriptServerEntry[],
				Array.isArray( serverWindowControls )
					? ( serverWindowControls as DesktopWindowControlServerEntry[] )
					: undefined,
			);
			config.serverWindowControlScripts =
				serverWindowControlScripts as DesktopConfig[ 'serverWindowControlScripts' ];
			if ( Array.isArray( serverWindowControls ) ) {
				config.serverWindowControls =
					serverWindowControls as DesktopConfig[ 'serverWindowControls' ];
			}
		}
		if ( Array.isArray( serverWindowSlotScripts ) ) {
			void syncServerWindowSlots(
				serverWindowSlotScripts as DesktopWindowSlotScriptServerEntry[],
				Array.isArray( serverWindowSlots )
					? ( serverWindowSlots as DesktopWindowSlotServerEntry[] )
					: undefined,
			);
			config.serverWindowSlotScripts =
				serverWindowSlotScripts as DesktopConfig[ 'serverWindowSlotScripts' ];
			if ( Array.isArray( serverWindowSlots ) ) {
				config.serverWindowSlots =
					serverWindowSlots as DesktopConfig[ 'serverWindowSlots' ];
			}
		}
		if ( Array.isArray( serverWindowChromeScripts ) ) {
			void syncServerWindowChromes(
				serverWindowChromeScripts as DesktopWindowChromeScriptServerEntry[],
				Array.isArray( serverWindowChromes )
					? ( serverWindowChromes as DesktopWindowChromeServerEntry[] )
					: undefined,
			);
			config.serverWindowChromeScripts =
				serverWindowChromeScripts as DesktopConfig[ 'serverWindowChromeScripts' ];
			if ( Array.isArray( serverWindowChromes ) ) {
				config.serverWindowChromes =
					serverWindowChromes as DesktopConfig[ 'serverWindowChromes' ];
			}
		}

		// Unfocus-effect sync — same shape. Loads plugin effect scripts
		// on activation (their `registerUnfocusEffect()` surfaces in
		// OS Settings → Effects and re-runs the engine); owner-tagged
		// sweep on deactivation.
		if ( Array.isArray( serverUnfocusEffectScripts ) ) {
			void syncServerUnfocusEffects(
				serverUnfocusEffectScripts as DesktopUnfocusEffectScriptServerEntry[],
			);
			config.serverUnfocusEffectScripts =
				serverUnfocusEffectScripts as DesktopConfig[ 'serverUnfocusEffectScripts' ];
		}

		// Window-link renderer sync — same shape. Loads plugin renderer
		// scripts on activation (their `registerWindowLinkRenderer()`
		// surfaces in OS Settings → Windows → Window links and the
		// render host remounts if it affects the active pick);
		// owner-tagged sweep on deactivation.
		if ( Array.isArray( serverWindowLinkRendererScripts ) ) {
			void syncServerWindowLinkRenderers(
				serverWindowLinkRendererScripts as DesktopWindowLinkRendererScriptServerEntry[],
			);
			config.serverWindowLinkRendererScripts =
				serverWindowLinkRendererScripts as DesktopConfig[ 'serverWindowLinkRendererScripts' ];
		}

		// Dock rail renderer sync — load plugin renderer scripts on
		// activation, owner-tagged sweep on deactivation. The
		// registry's notify cascade handles repaint of the OS
		// Settings picker AND triggers the layout dispatcher to
		// rebuild rails if the resolved active renderer changed.
		if ( Array.isArray( serverDockRailRendererScripts ) ) {
			void syncServerDockRailRenderers(
				serverDockRailRendererScripts as DesktopDockRailRendererScriptServerEntry[],
			);
			config.serverDockRailRendererScripts =
				serverDockRailRendererScripts as DesktopConfig[ 'serverDockRailRendererScripts' ];
		}

		// Window-notice sync — reconcile declarative notices against
		// the latest server snapshot. Plugin activation adds entries;
		// deactivation removes them (server-owned entries only).
		if ( Array.isArray( serverWindowNotices ) ) {
			applyServerWindowNotices(
				serverWindowNotices as DesktopWindowNoticeServerEntry[],
			);
			config.serverWindowNotices =
				serverWindowNotices as DesktopConfig[ 'serverWindowNotices' ];
		}

		// Desktop-icon sync — re-render the wallpaper shortcut grid
		// on every live menu refresh so a plugin activation adds
		// tiles (and deactivation removes them) without an F5.
		// `renderIcons` clears the prior container before re-rendering,
		// so an empty list legitimately wipes the grid. On files-layer
		// desktops that rail is hidden and the tiles come from the nav
		// model instead, so the dispatcher gets the new list too and
		// the shortcut reconciliation re-reads its answer.
		if ( Array.isArray( desktopIcons ) ) {
			const prevDesktopIcons = config.desktopIcons;
			renderIcons( desktopIcons as DesktopIconServerEntry[] );
			applyDesktopIcons?.( desktopIcons as DesktopIconServerEntry[] );
			syncShortcuts?.();
			// Files-layer desktops paint registered icons from REAL
			// placement rows, which only the server can mint or
			// hide — one root refetch per actual icon-set change
			// brings the wallpaper in line without an F5.
			if (
				iconIdSet(
					prevDesktopIcons as ReadonlyArray< { id?: unknown } >,
				) !==
				iconIdSet( desktopIcons as ReadonlyArray< { id?: unknown } > )
			) {
				const prevIds = new Set(
					iconIds( prevDesktopIcons as ReadonlyArray< { id?: unknown } > ),
				);
				refreshRootPlacements?.(
					iconIds( desktopIcons as ReadonlyArray< { id?: unknown } > ).filter(
						( id ) => id !== '' && ! prevIds.has( id ),
					),
				);
			}
			config.desktopIcons =
				desktopIcons as DesktopConfig[ 'desktopIcons' ];
			emitRegistryChanged(
				'desktop-icons',
				prevDesktopIcons as ReadonlyArray< { id?: unknown } > | undefined,
				desktopIcons as ReadonlyArray< { id?: unknown } >,
			);
		}

		// Admin-bar "updates" notifier — mirror the aggregate pending-
		// update counts onto Core's `#wp-admin-bar-updates` node (label,
		// screen-reader text, hidden at zero). Without this, the count
		// rendered at shell boot survives every in-window update run
		// until a hard refresh (GH#296). Missing key (older payload)
		// means "no change."
		applyAdminBarUpdates( payload.updateCounts );

		// The site switcher's rows. A Network app action (add, remove,
		// join, leave, sync) spends a refresh so the row above overview's
		// desktop tiles follows the registry without a reload. Missing
		// key (older payload) means "no change"; null means no network.
		if ( 'multisite' in payload ) {
			applyMultisite?.( ( payload.multisite ?? null ) as MultisiteConfig | null );
		}
	};
}
