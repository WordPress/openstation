/**
 * `<os-repeater>` — add, remove and reorder a list of rows.
 *
 * Choices on a question, conditional-logic rules, notification
 * recipients, post-submit actions: the same three affordances,
 * rebuilt per feature with its own add button and its own trash
 * icon, drifting apart as they go.
 *
 * The rows are **your markup**. This owns the chrome around them —
 * the move handles, the remove button, the add button, the empty
 * state, and the keyboard model — and nothing else.
 *
 * ```js
 * const rep = document.querySelector( 'os-repeater' );
 * rep.keys = [ 'a', 'b' ];   // one per row, stable, any string
 *
 * rep.addEventListener( 'os-repeater-add', () => {
 *     const key = crypto.randomUUID();
 *     rep.append( buildRow( key ) );   // child carries slot="row-<key>"
 *     rep.keys = [ ...rep.keys, key ];
 * } );
 * rep.addEventListener( 'os-repeater-remove', ( e ) => {
 *     rep.querySelector( `[slot="row-${ e.detail.key }"]` )?.remove();
 *     rep.keys = rep.keys.filter( ( k ) => k !== e.detail.key );
 * } );
 * rep.addEventListener( 'os-repeater-move', ( e ) => {
 *     rep.keys = e.detail.keys;   // already-reordered copy
 * } );
 * ```
 *
 * **Why keys rather than a count.** Per-row chrome needs one slot
 * per row, and a slot needs a name. Indices would work right up
 * until the first remove or move, when every row after the change
 * has to be renumbered and the browser tears down and rebuilds DOM
 * that did not move — losing focus, selection and any un-committed
 * input in it. A stable key per row survives both operations: a
 * remove drops one name, a move reorders the list, and every row
 * keeps its element.
 *
 * The component never mutates `keys` itself. It reports the intent
 * and lets the consumer — who owns the data the rows are a view of —
 * apply it. That is the same contract `<os-tag-input>` uses.
 *
 * @public
 */

import { Component, defineComponent, html } from '../../core';
import { styles } from './os-repeater.styles';
import '../os-button/os-button';
import '../os-icon/os-icon';
import { __, sprintf } from '../../../i18n';

/**
 * Light-DOM changes that can change a row's accessible name: a row
 * added or removed, a `data-label` / `aria-label` written from code,
 * a labelling field renamed, or its text edited. A value typed into a
 * field arrives as an `input` event instead, which a property write
 * from code does not fire.
 */
const LABEL_ATTRIBUTES = [ 'slot', 'data-label', 'aria-label', 'name', 'data-field', 'id', 'value' ];

export class OsRepeater extends Component {
	static props = [
		'add-label',
		'empty-text',
		'disabled',
		'reorderable',
		'min',
		'max',
		'row-label',
		'row-label-from',
	] as const;
	declare 'add-label': string | null;
	declare 'empty-text': string | null;
	declare 'row-label': string | null;
	declare 'row-label-from': string | null;

	static styles = [ styles ];

	static help = {
		title: 'Repeater',
		summary:
			'Add / remove / reorder a list of rows whose content you supply. Owns the chrome and the keyboard model; the consumer owns the data and applies every change. Keyed by stable strings so a remove or a move never rebuilds the rows that did not change.',
		status: 'stable',
		props: [
			{
				name: 'keys',
				type: 'string[] (JS property)',
				description:
					'One stable key per row, in display order. Each row element carries `slot="row-<key>"`.',
			},
			{
				name: 'add-label',
				type: 'string',
				default: 'Add row',
				description: 'Label on the add button.',
			},
			{
				name: 'empty-text',
				type: 'string',
				description: 'Shown in place of the rows when there are none.',
			},
			{
				name: 'row-label',
				type: 'string',
				default: 'Row',
				description:
					'Singular noun used to build the accessible names of the per-row buttons ("Remove choice 1 of 3", "Move choice 1 up").',
			},
			{
				name: 'row-label-from',
				type: 'string',
				description:
					'Name, id, or data-field of a child input in each row whose value labels the row buttons ("Remove Drafting (1 of 3)"). Typing updates the names; a value set from code should dispatch an `input` event to do the same.',
			},
			{
				name: 'reorderable',
				type: 'boolean',
				default: 'false',
				description: 'Show the move up / move down buttons.',
			},
			{
				name: 'min',
				type: 'number',
				description:
					'Remove is disabled at this many rows. A list that must keep one row sets `min="1"`.',
			},
			{
				name: 'max',
				type: 'number',
				description: 'Add is disabled at this many rows.',
			},
			{
				name: 'disabled',
				type: 'boolean',
				default: 'false',
				description: 'Disables every control.',
			},
		],
		slots: [
			{
				name: 'row-<key>',
				description:
					'One per entry in `keys` — the row content. May carry `data-label="..."` or `aria-label="..."` to label the row controls.',
			},
			{
				name: 'empty',
				description:
					'Rich replacement for `empty-text` when there are no rows.',
			},
			{
				name: 'footer',
				description: 'Content beside the add button.',
			},
		],
		events: [
			{
				name: 'os-repeater-add',
				description:
					'Add button pressed. Detail: `{ keys }` — the current list, unchanged.',
			},
			{
				name: 'os-repeater-remove',
				description:
					'Remove pressed on a row. Detail: `{ key, index, keys }`, where `keys` is a copy with the row already dropped.',
			},
			{
				name: 'os-repeater-move',
				description:
					'Row moved. Detail: `{ key, from, to, keys }`, where `keys` is a copy in the new order.',
			},
		],
		cssProps: [
			{ name: '--os-ui-repeater-gap' },
			{ name: '--os-ui-repeater-row-bg' },
			{ name: '--os-ui-surface', description: 'Row background falls through to this.' },
			{ name: '--os-ui-border', description: 'Row hairline.' },
		],
		example: html`
			<os-repeater add-label="Add choice" row-label="choice" reorderable>
			</os-repeater>
		`,
	} as const;

	private _keys: string[] = [];

	/** One stable key per row, in display order. */
	public get keys(): string[] {
		return this._keys;
	}
	public set keys( next: readonly string[] ) {
		this._keys = Array.isArray( next ) ? [ ...next ] : [];
		this.requestUpdate();
	}

	private get isDisabled(): boolean {
		return this.hasAttribute( 'disabled' );
	}

	private numeric( name: 'min' | 'max' ): number | null {
		const raw = this.getAttribute( name );
		if ( raw === null || raw.trim() === '' ) {
			return null;
		}
		const value = Number( raw );
		return Number.isFinite( value ) ? value : null;
	}

	private onAdd = (): void => {
		if ( this.isDisabled ) {
			return;
		}
		this.emit( 'os-repeater-add', { keys: [ ...this._keys ] } );
	};

	private onRemove( key: string ): void {
		if ( this.isDisabled ) {
			return;
		}
		const index = this._keys.indexOf( key );
		this.emit( 'os-repeater-remove', {
			key,
			index,
			keys: this._keys.filter( ( k ) => k !== key ),
		} );
	}

	private onMove( key: string, delta: -1 | 1 ): void {
		if ( this.isDisabled ) {
			return;
		}
		const from = this._keys.indexOf( key );
		const to = from + delta;
		if ( from < 0 || to < 0 || to >= this._keys.length ) {
			return;
		}
		const keys = [ ...this._keys ];
		keys.splice( to, 0, ...keys.splice( from, 1 ) );
		this.emit( 'os-repeater-move', { key, from, to, keys } );
	}

	/**
	 * Alt+Arrow moves the row the focus is inside.
	 *
	 * Alt is the modifier because the row's own content is very
	 * often a text field, where a bare ArrowUp belongs to the
	 * caret. Reordering from the keyboard without it would fight
	 * every consumer that puts an input in a row — which is most of
	 * them.
	 */
	private onKeydown = ( e: KeyboardEvent ): void => {
		if ( ! e.altKey || ! this.hasAttribute( 'reorderable' ) ) {
			return;
		}
		let delta = 0;
		if ( e.key === 'ArrowUp' ) {
			delta = -1;
		} else if ( e.key === 'ArrowDown' ) {
			delta = 1;
		}
		if ( delta === 0 ) {
			return;
		}
		const host = ( e.target as HTMLElement | null )?.closest?.(
			'[slot^="row-"]',
		);
		const key = host?.getAttribute( 'slot' )?.slice( 'row-'.length );
		if ( ! key ) {
			return;
		}
		e.preventDefault();
		this.onMove( key, delta as -1 | 1 );
	};

	private labelObserver: MutationObserver | null = null;

	override connectedCallback(): void {
		super.connectedCallback();
		this.addEventListener( 'input', this.onRowInput );
		this.addEventListener( 'change', this.onRowInput );
		// Names are read off the rows at render time, so a row label
		// changed from code would otherwise keep its old name until
		// something else re-rendered the repeater.
		if ( typeof MutationObserver === 'function' ) {
			this.labelObserver ??= new MutationObserver( () => this.requestUpdate() );
			this.labelObserver.observe( this, {
				childList: true,
				subtree: true,
				characterData: true,
				attributes: true,
				attributeFilter: LABEL_ATTRIBUTES,
			} );
		}
	}

	disconnectedCallback(): void {
		this.removeEventListener( 'input', this.onRowInput );
		this.removeEventListener( 'change', this.onRowInput );
		this.labelObserver?.disconnect();
	}

	private onRowInput = (): void => {
		if ( this.hasAttribute( 'row-label-from' ) ) {
			this.requestUpdate();
		}
	};

	private getRowLabels(
		key: string,
		pos: number,
		total: number,
		rowLabel: string,
		rowLabelFrom: string,
	): { remove: string; moveUp: string; moveDown: string } {
		let label = '';
		// Matched by attribute value, not a selector: keys and field
		// names are arbitrary strings (`items[0][title]`, `1st`), and
		// only direct children are this repeater's rows.
		const rowSlot = Array.from( this.children ).find(
			( child ) => child.getAttribute( 'slot' ) === `row-${ key }`,
		);
		if ( rowSlot ) {
			const explicit =
				rowSlot.getAttribute( 'data-label' ) ||
				rowSlot.getAttribute( 'aria-label' );
			if ( explicit && explicit.trim() ) {
				label = explicit.replace( /\s+/g, ' ' ).trim();
			} else if ( rowLabelFrom ) {
				const field = Array.from(
					rowSlot.querySelectorAll( '[name], [data-field], [id]' ),
				).find(
					( el ) =>
						el.getAttribute( 'name' ) === rowLabelFrom ||
						el.getAttribute( 'data-field' ) === rowLabelFrom ||
						el.id === rowLabelFrom,
				);
				if ( field ) {
					const val =
						'value' in field &&
						typeof ( field as HTMLInputElement ).value === 'string'
							? ( field as HTMLInputElement ).value
							: field.textContent;
					if ( val && val.trim() ) {
						label = val.replace( /\s+/g, ' ' ).trim();
					}
				}
			}
		}

		if ( label ) {
			if ( label.length > 50 ) {
				label = label.slice( 0, 47 ) + '…';
			}
			return {
				remove: sprintf(
					/* translators: 1: row label, 2: row position, 3: total rows. */
					__( 'Remove %1$s (%2$d of %3$d)' ),
					label,
					pos,
					total,
				),
				moveUp: sprintf(
					/* translators: 1: row label, 2: row position, 3: total rows. */
					__( 'Move %1$s (%2$d of %3$d) up' ),
					label,
					pos,
					total,
				),
				moveDown: sprintf(
					/* translators: 1: row label, 2: row position, 3: total rows. */
					__( 'Move %1$s (%2$d of %3$d) down' ),
					label,
					pos,
					total,
				),
			};
		}

		return {
			remove: sprintf(
				/* translators: 1: row label, 2: row position, 3: total rows. */
				__( 'Remove %1$s %2$d of %3$d' ),
				rowLabel,
				pos,
				total,
			),
			moveUp: sprintf(
				/* translators: 1: row label, 2: row position. */
				__( 'Move %1$s %2$d up' ),
				rowLabel,
				pos,
			),
			moveDown: sprintf(
				/* translators: 1: row label, 2: row position. */
				__( 'Move %1$s %2$d down' ),
				rowLabel,
				pos,
			),
		};
	}

	protected render() {
		const keys = this._keys;
		const disabled = this.isDisabled;
		const reorderable = this.hasAttribute( 'reorderable' );
		// Kebab props are exposed under their literal name — the base
		// class defines the accessor from the `static props` string
		// and only kebab-cases the ATTRIBUTE. `this.rowLabel` would
		// be undefined and silently fall back to the default.
		const attrs = this as Pick<
			OsRepeater,
			'row-label' | 'row-label-from' | 'add-label' | 'empty-text'
		>;
		const rowLabel = attrs[ 'row-label' ] || 'row';
		const rowLabelFrom = attrs[ 'row-label-from' ] || '';
		const addLabel = attrs[ 'add-label' ] || 'Add row';
		const emptyText = attrs[ 'empty-text' ] || '';
		const min = this.numeric( 'min' );
		const max = this.numeric( 'max' );
		const canRemove = min === null || keys.length > min;
		const canAdd = max === null || keys.length < max;

		return html`
			<div class="os-repeater__rows" @keydown=${ this.onKeydown }>
				${ keys.length === 0
		? html`<div class="os-repeater__empty">
							<slot name="empty">${ emptyText }</slot>
					  </div>`
		: keys.map(
			( key, index ) => {
				const pos = index + 1;
				const rowLabels = this.getRowLabels(
					key,
					pos,
					keys.length,
					rowLabel,
					rowLabelFrom,
				);
				return html`
					<div class="os-repeater__row" data-key=${ key }>
						${ reorderable
							? html`<div class="os-repeater__handles">
								<button
									type="button"
									class="os-repeater__handle"
									?disabled=${ disabled || index === 0 }
									aria-label=${ rowLabels.moveUp }
									@click=${ () => this.onMove( key, -1 ) }
								>
									<os-icon name="arrow-up-alt2" size="14"></os-icon>
								</button>
								<button
									type="button"
									class="os-repeater__handle"
									?disabled=${ disabled ||
								index === keys.length - 1 }
									aria-label=${ rowLabels.moveDown }
									@click=${ () => this.onMove( key, 1 ) }
								>
									<os-icon name="arrow-down-alt2" size="14"></os-icon>
								</button>
							  </div>`
							: null }
						<div class="os-repeater__content">
							<slot name="row-${ key }"></slot>
						</div>
						<button
							type="button"
							class="os-repeater__remove"
							?disabled=${ disabled || ! canRemove }
							aria-label=${ rowLabels.remove }
							@click=${ () => this.onRemove( key ) }
						>
							<os-icon name="trash" size="14"></os-icon>
						</button>
					</div>
				`;
			},
		) }
			</div>
			<div class="os-repeater__footer">
				<os-button
					variant="secondary"
					size="small"
					?disabled=${ disabled || ! canAdd }
					@click=${ this.onAdd }
					>${ addLabel }</os-button
				>
				<slot name="footer"></slot>
			</div>
		`;
	}
}
defineComponent( 'os-repeater', OsRepeater );
