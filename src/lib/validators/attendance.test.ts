import { test } from "node:test";
import assert from "node:assert/strict";
import { adminEntrySchema, checkDutyRange, deleteEntrySchema, dutyRangeSchema, rangeDays } from "./attendance.ts";

const base = {
	userId: "7b8e2f4a-1c2d-4e5f-8a9b-0c1d2e3f4a5b",
	signedIn: "08:05",
	signedOut: "14:00",
	note: "",
};
const SAT = "2026-10-17";
const SUN = "2026-10-18";
const WED = "2026-10-21";

test("admin entry: a morning on Saturday or Sunday is accepted", () => {
	for (const nightDate of [SAT, SUN]) {
		const r = adminEntrySchema.safeParse({ ...base, nightDate, shift: "morning" });
		assert.equal(r.success, true, nightDate);
	}
});

test("admin entry: a morning on a weekday is refused on the date field, with a plain reason", () => {
	const r = adminEntrySchema.safeParse({ ...base, nightDate: WED, shift: "morning" });
	assert.equal(r.success, false);
	const issue = r.error?.issues[0];
	assert.deepEqual(issue?.path, ["nightDate"]);
	assert.match(issue?.message ?? "", /Saturdays and Sundays/);
});

test("admin entry: night and afternoon are unaffected on weekdays", () => {
	for (const shift of ["night", "afternoon"]) {
		assert.equal(adminEntrySchema.safeParse({ ...base, nightDate: WED, shift, signedIn: "21:00", signedOut: "" }).success, true, shift);
	}
});

test("admin entry: an unknown shift is refused", () => {
	assert.equal(adminEntrySchema.safeParse({ ...base, nightDate: SAT, shift: "evening" }).success, false);
});

test("delete: morning accepted, omitted shift still means night", () => {
	assert.equal(deleteEntrySchema.parse({ userId: base.userId, nightDate: SAT, shift: "morning" }).shift, "morning");
	assert.equal(deleteEntrySchema.parse({ userId: base.userId, nightDate: SAT }).shift, "night");
});

test("duty range: a month, a single day and a full leap year are accepted", () => {
	for (const [from, to] of [["2026-12-01", "2026-12-31"], ["2026-12-09", "2026-12-09"], ["2024-01-01", "2024-12-31"]]) {
		assert.equal(dutyRangeSchema.safeParse({ from, to }).success, true, `${from}..${to}`);
	}
	assert.equal(rangeDays("2024-01-01", "2024-12-31"), 366);
	assert.equal(rangeDays("2026-12-09", "2026-12-09"), 1);
});

test("duty range: end before start is refused on the end date", () => {
	const r = dutyRangeSchema.safeParse({ from: "2026-12-10", to: "2026-12-09" });
	assert.equal(r.success, false);
	assert.deepEqual(r.error?.issues.map((i) => i.path.join(".")), ["to"]);
	assert.match(r.error?.issues[0].message ?? "", /on or after the start/);
});

test("duty range: more than 366 days is refused", () => {
	const r = dutyRangeSchema.safeParse({ from: "2025-01-01", to: "2026-01-02" });
	assert.equal(r.success, false);
	assert.match(r.error?.issues[0].message ?? "", /at most 366 days/);
});

test("duty range: missing or impossible dates are refused with one message each", () => {
	const r = dutyRangeSchema.safeParse({ from: "2026-02-30", to: "" });
	assert.equal(r.success, false);
	assert.deepEqual(r.error?.issues.map((i) => i.message), ["Pick a real start date.", "Pick a real end date."]);
});

test("checkDutyRange: fixing the start date clears the 'end before start' error (stale RHF error regression)", () => {
	// The user sets To before From: the error sits on `to`.
	const bad = checkDutyRange({ from: "2026-09-26", to: "2025-01-31" });
	assert.equal(bad.range, null);
	assert.equal(bad.error, "The end date must be on or after the start date.");
	assert.deepEqual(bad.invalid, { from: false, to: true });
	// Then fixes From only. The check is stateless, so nothing lingers.
	const fixed = checkDutyRange({ from: "2025-01-01", to: "2025-01-31" });
	assert.deepEqual(fixed, { range: { from: "2025-01-01", to: "2025-01-31" }, error: null, invalid: { from: false, to: false } });
});

test("checkDutyRange: marks the right field", () => {
	assert.deepEqual(checkDutyRange({ from: "", to: "2026-12-01" }).invalid, { from: true, to: false });
	assert.match(checkDutyRange({ from: "2025-01-01", to: "2026-12-24" }).error ?? "", /at most 366 days/);
});
