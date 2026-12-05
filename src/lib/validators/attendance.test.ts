import { test } from "node:test";
import assert from "node:assert/strict";
import { adminEntrySchema, deleteEntrySchema } from "./attendance.ts";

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
