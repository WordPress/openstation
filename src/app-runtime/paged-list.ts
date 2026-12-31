/**
 * App Framework — the infinitely scrolled, server-paginated list.
 *
 * Every list-shaped window does the same dance: accumulate the
 * server's pages (`Os::page()` envelopes), watch a sentinel with an
 * IntersectionObserver, load ONE page per scroll gesture, show
 * skeletons sized to the incoming page, and never deadlock a list too
 * short to scroll. The first app implemented all of it by hand —
 * ~120 lines the second list would have copied. `createPagedList()`
 * owns the dance; the app owns only what "load the next page" means.
 *
 * Usage, in a client view:
 *
 *   // in the ui bag:            list: createPagedList< Row >(),
 *   // in the view:              const rows = ui.list.accumulate( key, data.list );
 *   // in updated(), each paint: ui.list.sync( {
 *   //     sentinel: ctx.root.querySelector( '[data-my-sentinel]' ),
 *   //     canvas, // the scrolling element
 *   //     load: () => ctx.dispatch( 'more', { page: ui.list.nextPage } ),
 *   //     reload: ( page ) => ctx.dispatch( 'reload', { page } ), // optional
 *   //     repaint: () => ctx.repaint(),
 *   // } );
 *   // in mounted()'s teardown:  ui.list.dispose();
 *
 * The one-page-per-gesture protocol: the sentinel may only fire while
 * armed, firing disarms it, and a scroll on the canvas re-arms —
 * so a window parked at the bottom does NOT chain-load every
 * remaining page. A list shorter than its viewport can never scroll,
 * so while the canvas has no scrollbar the sentinel stays armed and
 * the list fills until it overflows; then gestures take over.
 *
 * A refresh fetches one page again. When it reports another total, or has
 * other rows than before, the rows of the other pages may have moved from
 * one page to the next. With `reload`, the list then asks for those pages
 * again, one after the other.
 *
 * @public
 */

/** The server's page envelope — what `Os::page()` builds. */
export interface PageEnvelope< T > {
	items: T[];
	total: number;
	pages: number;
	page: number;
	perPage: number;
}

export interface PagedList< T > {
	/**
	 * Fold the latest server page into the accumulated set and return
	 * every row, page order, deduped by id. Pages are kept per-number,
	 * so a refresh that re-fetches page N replaces exactly page N; a
	 * new key (section, query, sort — the list's identity) starts
	 * clean; `null` resets.
	 */
	accumulate( key: string, list: PageEnvelope< T > | null ): T[];
	/** Every accumulated row, without folding anything new in. */
	items(): T[];
	/** Total rows the server reports across all pages. */
	readonly total: number;
	/** Pages the server reports. */
	readonly pageCount: number;
	/** The page a load is fetching, 0 when none. */
	readonly loadingPage: number;
	/** The first page that is not loaded: the one to ask the server for. */
	readonly nextPage: number;
	/** Whether the server has a page that is not loaded. */
	hasMore(): boolean;
	/**
	 * How many skeleton placeholders to render for the incoming page —
	 * keyed on the page rather than an in-flight flag, so the paint
	 * that delivers the page never flashes a ghost block for the next.
	 */
	ghosts( perPage: number ): number;
	/**
	 * Re-wire the live DOM after a paint: aim the observer at the
	 * freshly rendered sentinel (the render may have replaced it),
	 * keep a scroll listener on the current canvas (scroll does not
	 * bubble, so delegation cannot hear it), and apply the short-list
	 * deadlock guard. `load` asks the server for `nextPage`, and
	 * `reload` for a loaded page whose rows may have moved.
	 */
	sync( opts: {
		sentinel: Element | null;
		canvas: HTMLElement | null;
		load: () => Promise< unknown >;
		reload?: ( page: number ) => Promise< unknown >;
		repaint: () => void;
	} ): void;
	dispose(): void;
}

export function createPagedList< T extends { id: number } >(): PagedList< T > {
	let cacheKey = '';
	const pages = new Map< number, T[] >();
	// How often rows have come or gone, and how often they had when each page
	// arrived. The rows of a page from before the last change may have moved.
	let changes = 0;
	const loadedAt = new Map< number, number >();
	// The rows from before the change. Until every page is up to date, a
	// row may be on its way from one page to another, and in neither.
	let before: T[] = [];
	let unanswered = false;
	let total = 0;
	let pageCount = 1;
	let loadingPage = 0;
	let loading = false;
	let armed = true;
	let scrollEl: HTMLElement | null = null;
	let observer: IntersectionObserver | undefined;
	let load: () => Promise< unknown > = async () => undefined;
	let reload: ( ( page: number ) => Promise< unknown > ) | undefined;
	let repaint: () => void = () => undefined;

	const items = (): T[] => {
		const out = new Map( before.map( ( item ) => [ item.id, item ] ) );
		const seen = new Set< number >();
		for ( const page of Array.from( pages.keys() ).sort( ( a, b ) => a - b ) ) {
			for ( const item of pages.get( page ) ?? [] ) {
				if ( ! seen.has( item.id ) ) {
					seen.add( item.id );
					out.set( item.id, item );
				}
			}
		}
		return Array.from( out.values() );
	};

	// The first page that is not loaded, not the one after the highest:
	// answers that wait behind each other can leave a page out between two.
	const nextPage = (): number => {
		let next = 1;
		while ( pages.has( next ) ) {
			next++;
		}
		return next;
	};

	const stalePages = (): number[] =>
		Array.from( loadedAt.keys() ).filter( ( page ) => ( loadedAt.get( page ) ?? 0 ) < changes );

	const store = ( list: PageEnvelope< T > ): void => {
		const held = pages.get( list.page );
		if ( held === list.items ) {
			return;
		}
		unanswered = false;
		const since = loadedAt.get( list.page ) ?? changes;
		const startsAsBefore = held?.[ 0 ]?.id === list.items[ 0 ]?.id;
		// Another total is one change: a row came or went. Other rows with
		// the same total are two: one came and one went.
		const otherRows = held && since === changes &&
			held.map( ( row ) => row.id ).join() !== list.items.map( ( row ) => row.id ).join();
		if ( reload && pages.size > 0 && ( list.total !== total || otherRows ) ) {
			before = items();
			changes += list.total !== total ? 1 : 2;
		}
		if ( held && startsAsBefore && changes - since < 2 ) {
			// It starts where it did, so no row is lost between it and the
			// pages in front of it. Without this, trashing old rows one by
			// one at the end of a long list would load every page each time.
			// A row that came and one that went in front of it between two
			// refreshes cancel out and stay unnoticed, as they do whenever
			// the page that is refreshed has not changed. After two changes
			// that were seen, the pages are loaded again to be sure.
			for ( const [ page, at ] of loadedAt ) {
				if ( page < list.page && at >= since ) {
					loadedAt.set( page, changes );
				}
			}
		}
		pages.set( list.page, list.items );
		loadedAt.set( list.page, changes );
		total = list.total;
		pageCount = list.pages;
		for ( const page of stalePages() ) {
			if ( page > pageCount ) {
				pages.delete( page );
				loadedAt.delete( page );
			}
		}
		if ( stalePages().length === 0 ) {
			before = [];
		}
	};

	/** Ask for the last page whose rows may have moved, if there is one. */
	const reloadStale = (): void => {
		const page = Math.max( 0, ...stalePages() );
		if ( ! reload || page === 0 || loading || unanswered ) {
			return;
		}
		loading = true;
		void Promise.resolve( page ).then( reload ).finally( () => {
			loading = false;
			// Without an answer, wait for the next one that arrives instead
			// of asking again and again.
			unanswered = stalePages().includes( page );
			repaint();
		} );
	};

	const hasMore = (): boolean => pages.size > 0 && pageCount >= nextPage();

	const onIntersect = ( entries: IntersectionObserverEntry[] ): void => {
		if ( ! entries.some( ( entry ) => entry.isIntersecting ) || loading || ! armed || ! hasMore() ) {
			return;
		}
		armed = false;
		loading = true;
		loadingPage = nextPage();
		// Repaint now so the skeletons appear while the page loads.
		repaint();
		void load().finally( () => {
			loading = false;
			loadingPage = 0;
			repaint();
		} );
	};

	return {
		accumulate( key, list ) {
			if ( ! list ) {
				cacheKey = '';
				pages.clear();
				loadedAt.clear();
				before = [];
				total = 0;
				pageCount = 1;
				return [];
			}
			if ( cacheKey !== key ) {
				cacheKey = key;
				pages.clear();
				loadedAt.clear();
				before = [];
				// Armed as on the first open. The scroll that re-arms may
				// never come when the first page barely fills the canvas.
				armed = true;
			}
			store( list );
			return items();
		},
		items,
		get total() {
			return total;
		},
		get pageCount() {
			return pageCount;
		},
		get loadingPage() {
			return loadingPage;
		},
		get nextPage() {
			return nextPage();
		},
		hasMore,
		ghosts( perPage ) {
			if ( loadingPage === 0 || pages.has( loadingPage ) || ! hasMore() ) {
				return 0;
			}
			return Math.max( 1, Math.min( perPage, total - items().length ) );
		},
		sync( opts ) {
			load = opts.load;
			reload = opts.reload;
			repaint = opts.repaint;
			if ( ! observer && typeof IntersectionObserver !== 'undefined' ) {
				observer = new IntersectionObserver( onIntersect );
			}
			observer?.disconnect();
			if ( opts.sentinel ) {
				observer?.observe( opts.sentinel );
			}
			if ( opts.canvas !== scrollEl ) {
				scrollEl = opts.canvas;
				scrollEl?.addEventListener(
					'scroll',
					() => {
						armed = true;
					},
					{ passive: true },
				);
			}
			// The deadlock guard: while the canvas has no scrollbar the
			// scroll-gesture re-arm can never fire, so stay armed.
			if ( scrollEl && scrollEl.scrollHeight <= scrollEl.clientHeight + 4 ) {
				armed = true;
			}
			reloadStale();
		},
		dispose() {
			observer?.disconnect();
			observer = undefined;
		},
	};
}
