var openStationElectronAdapter = (function(exports) {
	"use strict";
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	// src/agent-bridge.ts
	/** How often to ask the agent what is still open, while anything is. */
	var POLL_MS = 2e3;
	/** How long to wait on the reachability probe before giving up. */
	var PROBE_TIMEOUT_MS = 1500;
	/**
	* Ask the site for the pairing it currently holds.
	*
	* A page bakes the pairing in once, at load, and the app's port is
	* ephemeral — start the app after the page loaded, or restart it, and
	* the baked value points at a port nothing is listening on. The server
	* always has the current one, because the app handshakes on launch.
	*
	* This one is a **site** request, so it goes through `wp.os.fetch` and
	* feeds the activity bus like any other. `silent: true` because the
	* user did not ask for it — it is a background re-read triggered by a
	* probe that failed, and spinning a window's loading indicator for it
	* would report activity nobody initiated.
	*
	* @param restUrl The adapter's `/host` REST URL.
	* @param nonce   The shell's REST nonce.
	* @return The current pairing, or null when the request fails.
	*/
	async function fetchPairing(restUrl, nonce) {
		if (!restUrl) return null;
		try {
			const send = window.wp?.os?.fetch;
			const init = {
				credentials: "same-origin",
				headers: { "X-WP-Nonce": nonce }
			};
			const response = send ? await send(restUrl, init, {
				silent: true,
				source: "openstation-electron/pairing"
			}) : await fetch(restUrl, init);
			if (!response.ok) return null;
			return (await response.json()).agent ?? null;
		} catch {
			return null;
		}
	}
	/**
	* Probe the local agent and, if it answers, return a bridge onto it.
	*
	* Returns null for every failure — no agent configured, app not
	* running, wrong token, connection refused. A browser with no app is
	* the common case, not an error, so nothing is logged for it.
	*
	* @param config The `agent` block from the adapter's PHP config.
	* @return A bridge, or null when the app is not reachable.
	*/
	async function connectToAgent(config) {
		if (!config?.hasAgent || !config.url || !config.token) return null;
		const base = config.url.replace(/\/+$/, "");
		const headers = { Authorization: `Bearer ${config.token}` };
		/**
		* @param path Route below the agent root.
		* @param init Fetch options.
		* @return Parsed JSON.
		*/
		const call = async (path, init = {}) => {
			const response = await fetch(`${base}${path}`, {
				...init,
				headers: {
					...headers,
					...init.body ? { "Content-Type": "application/json" } : {}
				}
			});
			if (!response.ok) throw new Error(`agent HTTP ${response.status}`);
			return await response.json();
		};
		let info;
		try {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
			const ping = await fetch(`${base}/ping`, {
				headers,
				signal: controller.signal
			});
			clearTimeout(timer);
			if (!ping.ok) return null;
			const data = await ping.json();
			info = {
				isDesktopHost: true,
				protocol: Number(data.protocol) || 1,
				platform: String(data.platform || config.platform || ""),
				osLabel: String(data.osLabel || config.osLabel || ""),
				appVersion: String(data.appVersion || ""),
				hostId: String(data.hostId || ""),
				freedWindows: Array.isArray(data.freedWindows) ? data.freedWindows : []
			};
		} catch {
			return null;
		}
		const dockedListeners = [];
		const freedListeners = [];
		let known = new Set(info.freedWindows);
		let timer = null;
		const stopPolling = () => {
			if (timer) {
				clearInterval(timer);
				timer = null;
			}
		};
		const poll = async () => {
			let current;
			try {
				const data = await call("/windows");
				current = new Set(Array.isArray(data.windowIds) ? data.windowIds : []);
			} catch {
				for (const id of known) dockedListeners.forEach((cb) => cb({ windowId: id }));
				known = /* @__PURE__ */ new Set();
				stopPolling();
				return;
			}
			for (const id of known) if (!current.has(id)) dockedListeners.forEach((cb) => cb({ windowId: id }));
			for (const id of current) if (!known.has(id)) freedListeners.forEach((cb) => cb({ windowId: id }));
			known = current;
			if (!known.size) stopPolling();
		};
		const startPolling = () => {
			if (!timer) timer = setInterval(() => void poll(), POLL_MS);
		};
		if (known.size) startPolling();
		const idle = { state: "idle" };
		return {
			isDesktopHost: true,
			protocol: info.protocol,
			platform: info.platform,
			osLabel: info.osLabel,
			appVersion: info.appVersion,
			getInfo: async () => {
				const data = await call("/ping");
				const freed = Array.isArray(data.freedWindows) ? data.freedWindows : [];
				known = new Set(freed);
				if (known.size) startPolling();
				return {
					...info,
					freedWindows: freed
				};
			},
			freeWindow: async (req) => {
				const result = await call("/free", {
					method: "POST",
					body: JSON.stringify(req)
				});
				if (result?.ok) {
					known.add(req.windowId);
					startPolling();
				}
				return result;
			},
			dockWindow: async (windowId) => {
				return { ok: !!(await call("/dock", {
					method: "POST",
					body: JSON.stringify({ windowId })
				})).ok };
			},
			focusWindow: async (windowId) => {
				return { ok: !!(await call("/focus", {
					method: "POST",
					body: JSON.stringify({ windowId })
				})).ok };
			},
			listFreedWindows: async () => {
				const data = await call("/windows");
				return { windowIds: Array.isArray(data.windowIds) ? data.windowIds : [] };
			},
			handshake: () => Promise.resolve(idle),
			getConnection: () => Promise.resolve(idle),
			disconnect: () => Promise.resolve({ ok: false }),
			onWindowDocked: (cb) => {
				dockedListeners.push(cb);
				return () => {
					const i = dockedListeners.indexOf(cb);
					if (i >= 0) dockedListeners.splice(i, 1);
				};
			},
			onWindowFreed: (cb) => {
				freedListeners.push(cb);
				return () => {
					const i = freedListeners.indexOf(cb);
					if (i >= 0) freedListeners.splice(i, 1);
				};
			},
			onConnectionChange: () => () => {}
		};
	}
	// src/freed-windows.ts
	var FreedWindows = class {
		/**
		* @param deps Injected collaborators.
		*/
		constructor(deps) {
			this.deps = deps;
			this.ids = /* @__PURE__ */ new Set();
		}
		/** @return Ids currently out on the real desktop. */
		list() {
			return Array.from(this.ids);
		}
		/**
		* @param windowId Window id.
		* @return Whether it is out on the desktop.
		*/
		has(windowId) {
			return this.ids.has(windowId);
		}
		/**
		* Adopt ids the host already had open — a shell reload does not
		* close native windows, so boot is not a clean slate.
		*
		* Silent by design: nothing *changed*, the adapter is only
		* catching up with what was already true, and firing "freed" for
		* each would tell subscribers about transitions that never
		* happened.
		*
		* @param windowIds Ids reported by the host.
		*/
		adoptExisting(windowIds) {
			for (const id of windowIds) if (id) this.ids.add(id);
		}
		/**
		* Mark a window as out on the desktop and get it off the desk.
		*
		* @param windowId Window id.
		*/
		adopt(windowId) {
			if (!windowId || this.ids.has(windowId)) return;
			this.ids.add(windowId);
			const win = this.deps.manager.getById(windowId);
			if (win) {
				win.element.classList.add("os-window--freed");
				win.element.setAttribute("data-os-freed", "1");
				if ("minimized" !== win.state) win.minimize();
			}
			this.deps.onFreed?.(windowId);
		}
		/**
		* Restore a window that is no longer out on the desktop.
		*
		* @param windowId Window id.
		*/
		release(windowId) {
			if (!this.ids.delete(windowId)) return;
			const win = this.deps.manager.getById(windowId);
			if (win) {
				win.element.classList.remove("os-window--freed");
				win.element.removeAttribute("data-os-freed");
				if ("minimized" === win.state) win.restore();
				this.deps.manager.focus(win);
			}
			this.deps.onDocked?.(windowId);
		}
		/**
		* Anything that would surface a freed window inside the shell
		* raises the native window instead.
		*
		* @param windowId Window id.
		*/
		redirect(windowId) {
			if (!this.ids.has(windowId)) return;
			const win = this.deps.manager.getById(windowId);
			if (win && "minimized" !== win.state) win.minimize();
			this.deps.focusNative(windowId);
		}
		/**
		* A window the user closed for real is no longer anyone's problem —
		* take its native counterpart down with it.
		*
		* @param windowId Window id.
		*/
		forget(windowId) {
			if (this.ids.delete(windowId)) this.deps.closeNative(windowId);
		}
	};
	/**
	* The host bridge, or null.
	*
	* @param scope Window-like object to probe. Defaults to `window`.
	* @return The bridge when one is present, understood, and complete
	*         enough to call; null in a browser.
	*/
	function getHostBridge(scope = typeof window === "undefined" ? void 0 : window) {
		if (!scope) return null;
		const candidate = scope.openStationDesktopHost;
		if (!candidate || true !== candidate.isDesktopHost) return null;
		const protocol = Number(candidate.protocol);
		if (!Number.isFinite(protocol) || protocol > 1) return null;
		if ("function" !== typeof candidate.freeWindow) return null;
		return candidate;
	}
	/**
	* The freed-window bridge, or null.
	*
	* @param scope Window-like object to probe. Defaults to `window`.
	* @return The bridge when this page IS a freed window; null otherwise.
	*/
	function getFrameBridge(scope = typeof window === "undefined" ? void 0 : window) {
		if (!scope) return null;
		const candidate = scope.openStationDesktopFrame;
		if (!candidate || true !== candidate.isFreedWindow) return null;
		return candidate;
	}
	/**
	* The ⋯-menu label for setting a window free, adapted to the host OS.
	*
	* The host reports its own name ("Mac", "Windows PC", "Linux desktop")
	* rather than the adapter deriving one from the user agent: the app
	* knows what it is running on, and a new platform should only need the
	* app updated.
	*
	* @param osLabel   Host-reported OS name.
	* @param translate Optional translator, so the caller supplies wp.i18n.
	* @return Menu row text, e.g. "Send to your Mac".
	*/
	function sendLabel(osLabel, translate = (text) => text) {
		const label = String(osLabel || "").trim();
		if (!label) return translate("Send to your desktop");
		return translate("Send to your %s").replace("%s", label);
	}
	/**
	* Build the URL a freed native window should load.
	*
	* This is the one piece of knowledge the host app must not have. Two
	* shapes, and the difference matters:
	*
	*   - **Iframe windows** already have an admin URL, and it is already
	*     chromeless — literally the `src` the in-shell iframe was
	*     showing. Reusing it means the freed window is not a re-render of
	*     the page but the same page, at the same point in the same
	*     session, with every plugin's admin JS running as it was.
	*   - **Native windows** have no URL at all; they are painted into the
	*     shell's DOM by a registered render callback. So point the native
	*     window at the shell itself in solo mode, which boots the whole
	*     framework and paints that one window. Heavier, and unavoidable:
	*     a native window without its framework is not a window, it is an
	*     unrendered callback.
	*
	* @param win            The OpenStation window.
	* @param opts           URL context.
	* @param opts.adminUrl  Admin base URL from the shell config.
	* @param opts.soloParam Query var that triggers solo mode.
	* @param opts.origin    Base for resolving a relative current URL.
	* @return An absolute http(s) URL, or '' when one cannot be built.
	*/
	function freedWindowUrl(win, opts) {
		const isNative = !!win.config?.native;
		const current = win.getCurrentUrl ? win.getCurrentUrl() : "";
		if (!isNative && current) try {
			const url = new URL(current, opts.origin || void 0);
			if (!/^https?:$/.test(url.protocol)) return "";
			url.searchParams.set("openstation_chromeless", "1");
			return url.toString();
		} catch {
			return "";
		}
		if (!opts.adminUrl || !win.id) return "";
		try {
			const solo = new URL("index.php", opts.adminUrl);
			solo.searchParams.set(opts.soloParam || "openstation_solo", win.id);
			return solo.toString();
		} catch {
			return "";
		}
	}
	// src/solo-forwarder.ts
	/**
	* Electron Adapter — new windows opened inside a freed window.
	*
	* A freed window runs the shell in **solo mode**: one window painted,
	* no dock, no taskbar, no desk. That is exactly right for the window
	* the user set free, and exactly wrong for a second one.
	*
	* Anything that opens another window there — launching a game from a
	* freed Games hub, opening a post from a freed list, a plugin calling
	* `wp.os.openWindow()` — lands in a surface with nowhere to put it.
	* Solo's CSS stretches every `.os-window` to fill the viewport, so the
	* newcomer covers the window the user was using, and with no dock and
	* no window controls there is no way back to either. That is the bug
	* this module exists to prevent, and it is silent: two windows in the
	* DOM, one visible, no error anywhere.
	*
	* So the answer is not to suppress the second window but to **put it
	* where it belongs**: on the real desktop, as its own native window.
	* Under a desktop host, "open a new window" should mean a new window of
	* the desktop.
	*
	* The result is a sibling, not a child. Freed windows are peers;
	* closing one says nothing about the others.
	*/
	/**
	* Whether two URLs address the same window.
	*
	* Compares path and query with the flags that describe *how* a page is
	* rendered removed, so a URL and its chromeless twin compare equal —
	* forwarding one to the other is a loop.
	*
	* `openstation_solo` is deliberately NOT removed. It looks like a
	* rendering flag and is the opposite: it names *which window* the
	* shell paints, so it is the identity of a solo URL rather than its
	* chrome. Strip it and every solo URL collapses onto every other, the
	* guard matches everything, and a freed Games window silently refuses
	* to hand its game to the desktop.
	*
	* @param a First URL.
	* @param b Second URL.
	* @return True when both address the same window.
	*/
	function sameDocument(a, b) {
		const strip = (raw) => {
			try {
				const url = new URL(raw, window.location.origin);
				for (const flag of [
					"openstation_chromeless",
					"desktop_mode_portal",
					"desktop_mode_portal_intent"
				]) url.searchParams.delete(flag);
				url.searchParams.sort();
				return `${url.origin}${url.pathname}?${url.searchParams.toString()}`;
			} catch {
				return raw;
			}
		};
		return strip(a) === strip(b);
	}
	/**
	* Forward every window opened beyond the solo one to the host.
	*
	* @param frame  The freed-window bridge.
	* @param os     The shell API.
	* @param config The adapter's PHP config.
	*/
	function installSoloForwarder(frame, os, config) {
		if ("function" !== typeof frame.openWindow) return;
		const soloId = String(os.config.soloWindow || "");
		os.hooks.addAction(os.HOOKS.WINDOW_OPENED, "openstation-electron/solo-forwarder", (payload) => {
			const windowId = payload?.windowId;
			if (!windowId || windowId === soloId) return;
			const win = os.windowManager.getById(windowId);
			if (!win) return;
			const url = freedWindowUrl({
				id: win.id,
				config: win.config,
				getCurrentUrl: () => (win.getCurrentUrl ? win.getCurrentUrl() : "") || win.config.url || ""
			}, {
				adminUrl: os.config.adminUrl,
				soloParam: config.soloParam,
				origin: window.location.origin
			});
			if (!url) return;
			if (sameDocument(url, window.location.href)) return;
			const rect = win.element?.getBoundingClientRect();
			frame.openWindow({
				windowId,
				url,
				title: win.config.title,
				width: rect ? Math.round(rect.width) : void 0,
				height: rect ? Math.round(rect.height) : void 0,
				native: !!win.config.native
			}).then((result) => {
				if (!result?.ok) {
					console.error("[openstation-electron] host refused to open a window:", result?.error);
					return;
				}
				win.close?.();
			}).catch((err) => {
				console.error("[openstation-electron] could not forward a window to the host:", err);
			});
		});
	}
	// src/index.ts
	/**
	* OpenStation — Electron Adapter (shell side).
	*
	* The only browser-side code in the project that knows Electron exists.
	* It uses nothing but OpenStation's public API —
	* `wp.os.registerWindowAction`, `wp.os.windowManager`, `wp.os.hooks`,
	* `wp.os.config` — with no core patch behind it and no privileged
	* access. A third-party plugin could have written this file.
	*
	* ## Detection is one global
	*
	* The desktop app injects `window.openStationDesktopHost` through an
	* Electron `contextBridge` preload. **Presence of that object is the
	* whole probe** — synchronous, no network, cannot go stale. Absent, as
	* it is in every browser, this module registers nothing and returns.
	* That is what keeps OpenStation's browser experience untouched.
	*
	* ## Where the logic lives
	*
	* Here: wiring. In `host.ts`: detection and URL rules. In
	* `freed-windows.ts`: the here-or-there state machine. Both of those
	* are Electron-free and DOM-free so the tests can drive every
	* transition directly.
	*/
	/**
	* Shortest gap between two handshakes triggered by a stale nonce. The
	* shell refreshes its nonce on its own schedule; retrying faster would
	* spin against a value that has not moved yet.
	*/
	var NONCE_RETRY_MS = 6e4;
	/** CustomEvent fired on `document` when a window is freed. */
	var EVENT_FREED = "os-desktop-host-freed";
	/** CustomEvent fired on `document` when a freed window comes back. */
	var EVENT_DOCKED = "os-desktop-host-docked";
	/** CustomEvent fired on `document` when the connection changes phase. */
	var EVENT_CONNECTION = "os-desktop-host-connection";
	/** Text domain the adapter's strings are registered under. */
	var TEXT_DOMAIN = "openstation-electron-adapter";
	/**
	* @param text Untranslated string.
	* @return Translated string, or the original when wp.i18n is absent.
	*/
	function __(text) {
		const i18n = window.wp?.i18n;
		return i18n?.__ ? i18n.__(text, TEXT_DOMAIN) : text;
	}
	/**
	* @param name   Event name.
	* @param detail Payload.
	*/
	function emit(name, detail) {
		document.dispatchEvent(new CustomEvent(name, { detail }));
	}
	/**
	* Mark solo mode as running inside a real OS window.
	*
	* Core's `solo.css` keeps OpenStation's title bar, because a generic
	* embedder has no other chrome to offer. Here the OS frame *is* the
	* chrome, so the body gets marked and the adapter's own stylesheet
	* stands our title bar down.
	*
	* Done from JS because the server cannot know a solo request is being
	* rendered inside the app — only the page can see the injected global.
	*/
	function markSoloHost() {
		const frame = getFrameBridge();
		if (!frame) return;
		document.body.classList.add("os-solo--host");
		if ("darwin" === frame.platform) document.body.classList.add("os-solo--darwin");
	}
	/**
	* Wire the adapter up. Called once, after `wp.os` is assembled.
	*
	* @param bridge The host bridge.
	* @param os     The public shell API.
	* @param config The adapter's PHP-supplied config.
	* @return The adapter's public surface.
	*/
	function boot(bridge, os, config) {
		let info = null;
		let connection = { state: "idle" };
		let lastNonceRetry = 0;
		const freed = new FreedWindows({
			manager: os.windowManager,
			focusNative: (id) => {
				bridge.focusWindow(id);
			},
			closeNative: (id) => {
				bridge.dockWindow(id);
			},
			onFreed: (windowId) => emit(EVENT_FREED, { windowId }),
			onDocked: (windowId) => emit(EVENT_DOCKED, { windowId })
		});
		/**
		* Hand the host the coordinates it needs to introduce itself and
		* start its liveness pulse. Called at boot, and again whenever the
		* host reports its credentials went stale.
		*/
		function handshake() {
			if (!config.enabled || !config.restRoot) return;
			bridge.handshake({
				restUrl: config.restRoot,
				nonce: os.config.restNonce,
				siteUrl: window.location.origin
			}).then((state) => {
				connection = state;
				emit(EVENT_CONNECTION, state);
			}).catch((err) => {
				console.error("[openstation-electron] handshake failed:", err);
			});
		}
		/**
		* Set a window free onto the real desktop.
		*
		* @param windowId Window id.
		* @return Whether the host took it.
		*/
		async function free(windowId) {
			const win = os.windowManager.getById(windowId);
			if (!win) return false;
			if (freed.has(windowId)) {
				await bridge.focusWindow(windowId);
				return true;
			}
			const url = freedWindowUrl(win, {
				adminUrl: os.config.adminUrl,
				soloParam: config.soloParam,
				origin: window.location.origin
			});
			if (!url) return false;
			const rect = win.element.getBoundingClientRect();
			const result = await bridge.freeWindow({
				windowId,
				url,
				title: win.config.title,
				width: Math.round(rect.width),
				height: Math.round(rect.height),
				native: !!win.config.native
			});
			if (!result?.ok) {
				console.error("[openstation-electron] host refused to free the window:", result?.error);
				return false;
			}
			freed.adopt(windowId);
			return true;
		}
		/**
		* Bring a freed window back into the shell.
		*
		* The host answers `onWindowDocked` on close, which is what
		* actually restores it — both this path and the user closing the
		* native window land there, so there is exactly one dock-back code
		* path.
		*
		* @param windowId Window id.
		* @return Whether a native window was found and closed.
		*/
		async function dock(windowId) {
			if (!freed.has(windowId)) return false;
			return !!(await bridge.dockWindow(windowId))?.ok;
		}
		bridge.onWindowDocked(({ windowId }) => freed.release(windowId));
		bridge.onWindowFreed(({ windowId }) => {
			freed.adopt(windowId);
		});
		bridge.onConnectionChange((state) => {
			connection = state;
			emit(EVENT_CONNECTION, state);
			if ("nonce-stale" === state.state) {
				const now = Date.now();
				if (now - lastNonceRetry >= NONCE_RETRY_MS) {
					lastNonceRetry = now;
					handshake();
				}
			}
		});
		os.hooks.addAction(os.HOOKS.WINDOW_RESTORED, "openstation-electron/redirect", (payload) => payload?.windowId && freed.redirect(payload.windowId));
		os.hooks.addAction(os.HOOKS.WINDOW_FOCUSED, "openstation-electron/redirect", (payload) => payload?.windowId && freed.redirect(payload.windowId));
		os.hooks.addAction(os.HOOKS.WINDOW_CLOSED, "openstation-electron/cleanup", (payload) => payload?.windowId && freed.forget(payload.windowId));
		os.registerWindowAction({
			id: "openstation-electron/send-to-desktop",
			order: 60,
			icon: (win) => freed.has(win.id) ? "dashicons-editor-contract" : "dashicons-desktop",
			label: (win) => freed.has(win.id) ? __("Bring back into OpenStation") : sendLabel(bridge.osLabel, __),
			onSelect: (win) => {
				if (freed.has(win.id)) dock(win.id);
				else free(win.id);
			},
			owner: "openstation-electron-adapter"
		});
		const api = {
			isAvailable: () => true,
			getInfo: () => info,
			getSendLabel: () => sendLabel(bridge.osLabel, __),
			getDockLabel: () => __("Bring back into OpenStation"),
			isFreedWindow: () => null !== getFrameBridge(),
			free,
			dock,
			listFreed: () => freed.list(),
			isFreed: (windowId) => freed.has(windowId),
			getConnection: () => connection
		};
		/**
		* The adapter's own public surface, namespaced under
		* `wp.os.electron` rather than baked into core's API: a capability
		* that arrives with a plugin should be reachable the way a
		* plugin's capabilities are.
		*
		* Published through `registerNamespace()` rather than by assigning
		* the property. This file claims to use nothing but OpenStation's
		* public API, and `registerNamespace` *is* that API — assignment
		* skipped its reserved-key check, so a future core key called
		* `electron` would have been silently overwritten, and a second
		* plugin claiming the same name would silently win.
		*/
		os.registerNamespace("electron", api);
		bridge.getInfo().then((result) => {
			info = result;
			freed.adoptExisting(result?.freedWindows ?? []);
		}).catch(() => {}).then(handshake);
		return api;
	}
	/** How long to keep waiting for `wp.os` before giving up. */
	var SHELL_WAIT_MS = 15e3;
	/** Gap between polls while waiting. */
	var SHELL_POLL_MS = 50;
	/**
	* Shortest gap between two attempts to reach the local agent.
	*
	* The retry triggers are user actions — a tab focus, a menu open — and
	* both can arrive in bursts. One loopback request per gesture is fine;
	* ten is not.
	*/
	var RETRY_MS = 1500;
	/**
	* Resolve once the shell's API object exists, or null on timeout.
	*
	* A declared script dependency orders the *tags*, not the *execution*:
	* the shell bundle is deferred, so a classic script runs before it even
	* though it depends on it. Registering this bundle with a matching
	* `defer` strategy is the actual fix (see `includes/assets.php`), and
	* this is the belt to that pair of braces — because the failure mode
	* was invisible. The adapter simply did nothing, the app connected, the
	* desktop loaded, and the only evidence was one console line.
	*
	* So: never give up on the first look. Waiting costs nothing when the
	* shell is already there, and a future change to how either script is
	* enqueued cannot silently switch the feature off again.
	*
	* @return The shell API, or null if it never appeared.
	*/
	function waitForShell() {
		const ready = () => {
			const os = window.wp?.os;
			return os?.ready ? os : null;
		};
		const now = ready();
		if (now) return Promise.resolve(now);
		return new Promise((resolve) => {
			const deadline = Date.now() + SHELL_WAIT_MS;
			const timer = setInterval(() => {
				const os = ready();
				if (os) {
					clearInterval(timer);
					resolve(os);
					return;
				}
				if (Date.now() > deadline) {
					clearInterval(timer);
					console.error("[openstation-electron] wp.os never appeared — the adapter bundle loaded outside OpenStation.");
					resolve(null);
				}
			}, SHELL_POLL_MS);
		});
	}
	/** Entry point. Runs at parse time, possibly before the shell's boot. */
	function start() {
		if (document.body) markSoloHost();
		else document.addEventListener("DOMContentLoaded", markSoloHost);
		const config = window.openStationElectronConfig;
		if (!config) {
			console.error("[openstation-electron] openStationElectronConfig is missing — the bundle was enqueued without its config.");
			return;
		}
		const frame = getFrameBridge();
		if (frame) {
			waitForShell().then((os) => {
				if (os) os.ready(() => installSoloForwarder(frame, os, config));
			});
			return;
		}
		(async () => {
			const os = await waitForShell();
			if (!os) return;
			const preload = getHostBridge();
			if (preload) {
				os.ready(() => boot(preload, os, config));
				return;
			}
			let connecting = false;
			let booted = false;
			let lastTry = 0;
			let pairing = config.agent;
			const tryConnect = async () => {
				if (booted || connecting || Date.now() - lastTry < RETRY_MS) return;
				connecting = true;
				lastTry = Date.now();
				try {
					let bridge = await connectToAgent(pairing);
					if (!bridge) {
						const fresh = await fetchPairing(config.restUrl, os.config.restNonce);
						if (fresh?.hasAgent && fresh.url !== pairing?.url) {
							pairing = fresh;
							bridge = await connectToAgent(fresh);
						}
					}
					if (bridge && !booted) {
						booted = true;
						boot(bridge, os, config);
					}
				} finally {
					connecting = false;
				}
			};
			os.ready(() => {
				tryConnect();
				os.hooks.addAction(os.HOOKS.WINDOW_MENU_OPENED, "openstation-electron/probe", () => void tryConnect());
				window.addEventListener("focus", () => void tryConnect());
			});
		})();
	}
	start();
	exports.EVENT_CONNECTION = EVENT_CONNECTION;
	exports.EVENT_DOCKED = EVENT_DOCKED;
	exports.EVENT_FREED = EVENT_FREED;
	exports.boot = boot;
	exports.start = start;
	return exports;
})({});
