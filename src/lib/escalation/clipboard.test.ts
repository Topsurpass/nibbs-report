import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGridClipboard, tsvCell } from "./clipboard.ts";
import type { SheetGrid } from "./projectColumns.ts";

const grid: SheetGrid = {
	header: ["Beneficiary Bank", "id", "amount", "narration"],
	rows: [
		["Zenith Bank", "1", 4990000, "Transfer to <KIRA> & co"],
		["Access Bank", "2", 1000.5, "line one\nline two\ttabbed"],
	],
	totals: ["TOTAL (2)", "", 4991000.5, ""],
	amountIndex: 3,
};

test("tsv: header, rows and totals, one line each, tab-separated", () => {
	const { tsv } = buildGridClipboard(grid);
	const lines = tsv.split("\n");
	assert.equal(lines.length, grid.rows.length + 2);
	assert.equal(lines[0], "Beneficiary Bank\tid\tamount\tnarration");
	assert.ok(lines.every((l) => l.split("\t").length === 4), tsv);
	assert.equal(lines.at(-1), "TOTAL (2)\t\t4991000.5\t");
});

test("tsv: amounts stay plain numbers so Excel can sum them", () => {
	const { tsv } = buildGridClipboard(grid);
	assert.equal(tsv.split("\n")[1].split("\t")[2], "4990000");
});

test("tsv: line breaks and tabs inside a cell cannot split a row or a column", () => {
	assert.equal(tsvCell("line one\nline two\ttabbed"), "line one line two tabbed");
	assert.equal(tsvCell("a\r\n\r\nb"), "a b");
	const { tsv } = buildGridClipboard(grid);
	assert.equal(tsv.split("\n")[2], "Access Bank\t2\t1000.5\tline one line two tabbed");
});

test("html: a real table with header, rows and a totals row", () => {
	const { html } = buildGridClipboard(grid);
	assert.ok(html.startsWith("<table"));
	assert.equal((html.match(/<tr>/g) ?? []).length, 4);
	assert.equal((html.match(/<th /g) ?? []).length, 4);
	assert.match(html, />Beneficiary Bank</);
	assert.match(html, />TOTAL \(2\)</);
});

test("html: amounts are formatted and right-aligned, text left", () => {
	const { html } = buildGridClipboard(grid);
	assert.match(html, /text-align:right;">4,990,000\.00</);
	assert.match(html, /text-align:right;">4,991,000\.50</);
	assert.match(html, /text-align:left;">Zenith Bank</);
});

test("html: cell text is escaped", () => {
	const { html } = buildGridClipboard(grid);
	assert.match(html, />Transfer to &lt;KIRA&gt; &amp; co</);
	assert.doesNotMatch(html, /<KIRA>/);
});

test("no totals row: the payloads simply end after the last row", () => {
	const { html, tsv } = buildGridClipboard({ ...grid, totals: null });
	assert.equal(tsv.split("\n").length, grid.rows.length + 1);
	assert.equal((html.match(/<tr>/g) ?? []).length, 3);
});

test("no amount column: numbers are not reformatted", () => {
	const { html } = buildGridClipboard({ header: ["n"], rows: [[1234]], totals: null, amountIndex: 0 });
	assert.match(html, />1234</);
});
