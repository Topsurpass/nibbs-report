import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCodeColumnOptions, describeColumn, sampleCodes } from "./codeColumnOptions.ts";
import { detectColumns, measureColumn } from "./detectColumns.ts";
import { mergeDirectory } from "./nipDirectory.ts";
import type { Row } from "./types.ts";

const DIR = mergeDirectory();

/** fraud_escalation.xls shape: two code columns that both resolve. */
const HEADERS = [
	"initiator_issuer_code",
	"beneficiary_issuer_code",
	"reciever",
	"narration",
	"Amount",
	"response_code",
];

function rows(): Row[] {
	return [
		{ initiator_issuer_code: "058", beneficiary_issuer_code: "C39", reciever: "0113064018987", narration: "transfer", Amount: "1,000.00", response_code: "00" },
		{ initiator_issuer_code: "058", beneficiary_issuer_code: "044", reciever: "C038105655588", narration: "transfer", Amount: "2,000.00", response_code: "00" },
		{ initiator_issuer_code: "033", beneficiary_issuer_code: "011", reciever: "0447012003623", narration: "", Amount: "3,000.00", response_code: "57" },
	];
}

function options() {
	const r = rows();
	return buildCodeColumnOptions(r, HEADERS, detectColumns(r, HEADERS, DIR), DIR);
}

test("the detected column comes first and is the only default", () => {
	const opts = options();
	assert.equal(opts[0].column, "beneficiary_issuer_code");
	assert.equal(opts[0].isDefault, true);
	assert.equal(opts.filter((o) => o.isDefault).length, 1);
});

test("every header appears exactly once", () => {
	const cols = options().map((o) => o.column);
	assert.deepEqual([...cols].sort(), [...HEADERS].sort());
});

test("the sender-side column is offered but flagged", () => {
	const init = options().find((o) => o.column === "initiator_issuer_code");
	assert.ok(init);
	assert.equal(init.senderSide, true);
	assert.equal(init.suggested, true);
	assert.equal(init.isDefault, false);
});

test("a column detection rejected is still offered with its real numbers", () => {
	const narration = options().find((o) => o.column === "narration");
	assert.ok(narration);
	assert.equal(narration.suggested, false);
	assert.equal(narration.matchRate, 0);
	assert.equal(narration.sampled, 2);
});

test("reserved columns (amount, response code) are listed last", () => {
	const cols = options().map((o) => o.column);
	assert.deepEqual(cols.slice(-2).sort(), ["Amount", "response_code"]);
	assert.ok(options().filter((o) => o.reserved).length === 2);
});

test("no default when detection found none, but every header is still an option", () => {
	const r: Row[] = [{ a: "x", b: "y" }];
	const opts = buildCodeColumnOptions(r, ["a", "b"], detectColumns(r, ["a", "b"], DIR), DIR);
	assert.equal(opts.length, 2);
	assert.ok(opts.every((o) => !o.isDefault));
});

test("describeColumn reads 13-char values as prefix and 3-char values as direct", () => {
	assert.equal(describeColumn(rows(), "reciever", DIR).mode, "prefix");
	assert.equal(describeColumn(rows(), "beneficiary_issuer_code", DIR).mode, "direct");
	assert.equal(describeColumn(rows(), "reciever", DIR).matchRate, 1);
});

test("measureColumn agrees with detection on a passing column", () => {
	const r = rows();
	const detected = detectColumns(r, HEADERS, DIR).code;
	assert.ok(detected);
	const m = measureColumn(r, detected.column, detected.mode, DIR);
	assert.equal(m.matchRate, detected.matchRate);
	assert.equal(m.sampled, detected.sampled);
});

test("sampleCodes resolves bank names and shows unreadable cells", () => {
	const s = sampleCodes(rows(), "reciever", "prefix", DIR);
	assert.equal(s.length, 3);
	assert.equal(s[0].code, "011");
	assert.equal(s[0].bank, DIR["011"]);
	const bad = sampleCodes(rows(), "narration", "direct", DIR);
	assert.deepEqual(bad[0], { raw: "transfer", code: "", bank: "" });
});
