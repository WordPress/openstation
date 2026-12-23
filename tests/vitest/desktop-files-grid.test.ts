/**
 * Tests for the desktop-files grid snap helpers.
 */
import { describe, expect, test } from 'vitest';
import {
	buildOccupiedSet,
	cellKey,
	cellToPos,
	GRID_CELL_H,
	GRID_CELL_W,
	GRID_PADDING,
	pointToCell,
	snapToEmptyCell,
	TILE_H,
} from '../../src/desktop-files/grid';

describe( 'grid', () => {
	test( 'pointToCell rounds to the nearest cell', () => {
		expect( pointToCell( GRID_PADDING, GRID_PADDING ) ).toMatchObject( { col: 0, row: 0 } );
		expect( pointToCell( GRID_PADDING + GRID_CELL_W, GRID_PADDING + GRID_CELL_H ) ).toMatchObject( { col: 1, row: 1 } );
		// Halfway between two cells rounds to the nearer one.
		expect( pointToCell( GRID_PADDING + GRID_CELL_W * 1.49, GRID_PADDING ) ).toMatchObject( { col: 1, row: 0 } );
		expect( pointToCell( GRID_PADDING + GRID_CELL_W * 1.51, GRID_PADDING ) ).toMatchObject( { col: 2, row: 0 } );
	} );

	test( 'cellToPos is the inverse for in-grid points', () => {
		const a = cellToPos( 3, 2 );
		expect( pointToCell( a.x, a.y ) ).toMatchObject( { col: 3, row: 2 } );
	} );

	test( 'snapToEmptyCell uses the target when the cell is free', () => {
		const occupied = new Set< string >();
		const out = snapToEmptyCell( GRID_PADDING + GRID_CELL_W, GRID_PADDING + GRID_CELL_H, occupied );
		expect( out ).toMatchObject( { col: 1, row: 1 } );
	} );

	test( 'snapToEmptyCell finds the next column-major slot when target is occupied', () => {
		const occupied = new Set( [ cellKey( 0, 0 ), cellKey( 0, 1 ) ] );
		const out = snapToEmptyCell( GRID_PADDING, GRID_PADDING, occupied );
		expect( out ).toMatchObject( { col: 0, row: 2 } );
	} );

	test( 'snapToEmptyCell wraps to the next column when host height limits rows', () => {
		const occupied = new Set( [ cellKey( 0, 0 ), cellKey( 0, 1 ) ] );
		const host = document.createElement( 'div' );
		// Height tight enough to allow only 2 rows.
		Object.defineProperty( host, 'clientHeight', {
			value: GRID_PADDING + 2 * GRID_CELL_H,
			configurable: true,
		} );
		const out = snapToEmptyCell( GRID_PADDING, GRID_PADDING, occupied, host );
		expect( out.col ).toBe( 1 );
		expect( out.row ).toBe( 0 );
	} );

	test( 'snapToEmptyCell keeps a drop past the canvas edge in the last cell that fits', () => {
		// Three full rows and four full columns, plus a strip too short
		// for another tile: the band the dock covers on the desktop.
		const canvas = {
			width: GRID_PADDING + 4 * GRID_CELL_W + 40,
			height: GRID_PADDING + 3 * GRID_CELL_H + 40,
		};
		const bottom = GRID_PADDING + 3 * GRID_CELL_H;
		const right = GRID_PADDING + 4 * GRID_CELL_W;
		expect(
			snapToEmptyCell( GRID_PADDING, bottom, new Set(), canvas ),
		).toMatchObject( { col: 0, row: 2 } );
		expect(
			snapToEmptyCell( right, GRID_PADDING, new Set(), canvas ),
		).toMatchObject( { col: 3, row: 0 } );
		// The last row is taken: the next free cell, never the hidden row.
		expect(
			snapToEmptyCell( GRID_PADDING, bottom, new Set( [ cellKey( 0, 2 ) ] ), canvas ),
		).toMatchObject( { col: 0, row: 0 } );
	} );

	test( 'snapToEmptyCell accepts a last row whose tile fits without its gap', () => {
		// reflow() measures the tile box, so this row is in view.
		const canvas = {
			width: GRID_PADDING + 4 * GRID_CELL_W,
			height: GRID_PADDING + 3 * GRID_CELL_H + TILE_H,
		};
		expect(
			snapToEmptyCell( GRID_PADDING, GRID_PADDING + 3 * GRID_CELL_H, new Set(), canvas ),
		).toMatchObject( { col: 0, row: 3 } );
	} );

	test( 'buildOccupiedSet excludes the moving placement', () => {
		const placements = [
			{ id: 1, x: GRID_PADDING, y: GRID_PADDING },
			{ id: 2, x: GRID_PADDING + GRID_CELL_W, y: GRID_PADDING },
		];
		const set = buildOccupiedSet( placements, 1 );
		expect( set.has( cellKey( 0, 0 ) ) ).toBe( false );
		expect( set.has( cellKey( 1, 0 ) ) ).toBe( true );
	} );
} );
