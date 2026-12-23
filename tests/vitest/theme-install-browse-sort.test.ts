/**
 * Regression tests for sanitizing the `browse` sort parameter in
 * `openstation_theme_install_active_tab_script()` before WordPress Core's
 * `wp.themes.view.Installer.prototype.sort()` runs.
 *
 * Inside chromeless iframes, Backbone's `theme-install.php?browse=:sort`
 * route greedy-captures `&openstation_chromeless=1` as part of `:sort`,
 * causing `query-themes` to return zero themes ("No themes found.").
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test, vi } from "vitest";

const ROOT = resolve(__dirname, "../..");
const PHP = readFileSync(resolve(ROOT, "includes/themes-tabs.php"), "utf8");

function extractInlineScript(): string {
	const fnStart = PHP.indexOf("function openstation_theme_install_active_tab_script()");
	if (fnStart === -1) {
		throw new Error("openstation_theme_install_active_tab_script not found");
	}
	const body = PHP.slice(fnStart);
	const jsLines = Array.from(
		body.matchAll(/^\s*\$js\s*\.?=\s*(['"])((?:\\.|(?!\1).)*)\1/gm),
		(match) => match[2].replace(/\\'/g, "'").replace(/\\n/g, "\n").replace(/\\t/g, "\t"),
	);
	if (jsLines.length === 0) {
		throw new Error("Inline JS lines not found in openstation_theme_install_active_tab_script");
	}
	return jsLines.join("");
}

function runWithStub(search: string) {
	const originalSort = vi.fn();
	const wp = {
		themes: {
			view: {
				Installer: {
					prototype: {
						sort: originalSort,
					},
				},
			},
		},
	};
	const fakeWindow = {
		wp,
		location: { search },
	};
	const script = extractInlineScript();
	const fn = new Function("window", "wp", "URLSearchParams", script);
	fn(fakeWindow, wp, URLSearchParams);
	return {
		originalSort,
		wrappedSort: wp.themes.view.Installer.prototype.sort,
	};
}

describe("theme-install browse sort sanitizer", () => {
	test("strips trailing openstation_chromeless=1 from popular", () => {
		const { originalSort, wrappedSort } = runWithStub(
			"?browse=popular&openstation_chromeless=1",
		);
		wrappedSort("popular&openstation_chromeless=1");
		expect(originalSort).toHaveBeenCalledWith("popular");
	});

	test("strips trailing openstation_chromeless=1 from block-themes, favorites, and new", () => {
		for (const tab of ["block-themes", "favorites", "new"]) {
			const { originalSort, wrappedSort } = runWithStub(
				`?browse=${tab}&openstation_chromeless=1`,
			);
			wrappedSort(`${tab}&openstation_chromeless=1`);
			expect(originalSort).toHaveBeenCalledWith(tab);
		}
	});

	test("recovers browse param from URL when sort is empty or undefined", () => {
		const { originalSort, wrappedSort } = runWithStub(
			"?browse=new&openstation_chromeless=1",
		);
		wrappedSort("");
		expect(originalSort).toHaveBeenCalledWith("new");

		originalSort.mockClear();
		wrappedSort(undefined as unknown as string);
		expect(originalSort).toHaveBeenCalledWith("new");
	});

	test("falls back to popular when both sort and browse param are missing", () => {
		const { originalSort, wrappedSort } = runWithStub("?openstation_chromeless=1");
		wrappedSort("");
		expect(originalSort).toHaveBeenCalledWith("popular");
	});

	test("recovers browse param when openstation_chromeless=1 is captured from the root route query string", () => {
		const { originalSort, wrappedSort } = runWithStub(
			"?openstation_chromeless=1&browse=popular",
		);
		wrappedSort("openstation_chromeless=1&browse=popular");
		expect(originalSort).toHaveBeenCalledWith("popular");

		const newTab = runWithStub("?openstation_chromeless=1&browse=new");
		newTab.wrappedSort("openstation_chromeless=1&browse=new");
		expect(newTab.originalSort).toHaveBeenCalledWith("new");

		const bare = runWithStub("?openstation_chromeless=1");
		bare.wrappedSort("openstation_chromeless=1");
		expect(bare.originalSort).toHaveBeenCalledWith("popular");
	});

	test("passes clean sort values through unchanged", () => {
		const { originalSort, wrappedSort } = runWithStub("?browse=popular");
		wrappedSort("popular");
		expect(originalSort).toHaveBeenCalledWith("popular");
	});
});
