import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAllTransactionsGrid } from "./allTransactions.ts";
import { buildSheetGrid } from "./projectColumns.ts";
import type { BankGroup } from "./types.ts";

const HEADERS = ["id", "amount", "beneficiary_name", "beneficiary_issuer_code"];
const row = (id: string, amount: string, code: string) => ({
	id, amount, beneficiary_name: `Name ${id}`, beneficiary_issuer_code: code,
});

const zenith: BankGroup = {
	code: "057", name: "Zenith Bank", unmapped: false,
	rows: [row("1", "5,000.00", "057"), row("2", "2,500.50", "057")], total: 7500.5,
};
const access: BankGroup = {
	code: "044", name: "Access Bank", unmapped: false,
	rows: [row("3", "1,000.00", "044")], total: 1000,
};
const unknown: BankGroup = {
	code: "Z99", name: "", unmapped: true,
	rows: [row("4", "300.00", "Z99")], total: 300,
};
// groupByBank's order: biggest exposure first, unmapped last.
const GROUPS = [zenith, access, unknown];
const ALL_COLS = { columns: [], includeBankName: true };

test("every grouped row appears once, in group order, with its bank resolved", () => {
	const grid = buildAllTransactionsGrid(GROUPS, HEADERS, ALL_COLS, "amount");
	assert.deepEqual(grid.header, ["Beneficiary Bank", ...HEADERS]);
	assert.equal(grid.rows.length, 4);
	assert.deepEqual(grid.rows.map((r) => [r[0], r[1]]), [
		["Zenith Bank", "1"],
		["Zenith Bank", "2"],
		["Access Bank", "3"],
		["UNMAPPED-Z99", "4"],
	]);
});

test("each row is exactly the row that bank's own file carries", () => {
	const grid = buildAllTransactionsGrid(GROUPS, HEADERS, ALL_COLS, "amount");
	const own = GROUPS.flatMap((g) => buildSheetGrid(g, HEADERS, ALL_COLS, "amount").rows);
	assert.deepEqual(grid.rows, own);
});

test("amounts are numbers and the totals row sums them", () => {
	const grid = buildAllTransactionsGrid(GROUPS, HEADERS, ALL_COLS, "amount");
	assert.equal(grid.amountIndex, 3);
	assert.equal(grid.rows[1][2], 2500.5);
	assert.deepEqual(grid.totals, ["TOTAL (4)", "", 8800.5, "", ""]);
});

test("columns follow the picker, in the file's order", () => {
	const grid = buildAllTransactionsGrid(
		GROUPS, HEADERS, { columns: ["beneficiary_name", "id"], includeBankName: true }, "amount",
	);
	assert.deepEqual(grid.header, ["Beneficiary Bank", "id", "beneficiary_name"]);
	assert.deepEqual(grid.rows[0], ["Zenith Bank", "1", "Name 1"]);
	// No amount column selected: nothing to total.
	assert.equal(grid.totals, null);
	assert.equal(grid.amountIndex, 0);
});

test("the bank name column can be switched off", () => {
	const grid = buildAllTransactionsGrid(GROUPS, HEADERS, { columns: ["id"], includeBankName: false }, "amount");
	assert.deepEqual(grid.header, ["id"]);
	assert.deepEqual(grid.rows, [["1"], ["2"], ["3"], ["4"]]);
});

test("only ticked banks are included, and the total follows them", () => {
	const grid = buildAllTransactionsGrid(GROUPS, HEADERS, ALL_COLS, "amount", new Set(["044", "Z99"]));
	assert.deepEqual(grid.rows.map((r) => r[0]), ["Access Bank", "UNMAPPED-Z99"]);
	assert.deepEqual(grid.totals?.slice(0, 3), ["TOTAL (2)", "", 1300]);
});

test("nothing ticked gives an empty grid with a zero total", () => {
	const grid = buildAllTransactionsGrid(GROUPS, HEADERS, ALL_COLS, "amount", new Set());
	assert.equal(grid.rows.length, 0);
	assert.deepEqual(grid.totals?.slice(0, 3), ["TOTAL (0)", "", 0]);
});

test("no amount column in the file: rows still build, no totals row", () => {
	const grid = buildAllTransactionsGrid(GROUPS, HEADERS, ALL_COLS, null);
	assert.equal(grid.rows.length, 4);
	assert.equal(grid.rows[0][2], "5,000.00");
	assert.equal(grid.totals, null);
});
