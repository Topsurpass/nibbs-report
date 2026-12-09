import { test } from "node:test";
import assert from "node:assert/strict";
import {
	buildDutyTotalsExport,
	buildDutyTotalsImage,
	dutyColumnLabel,
	dutyTotalsOf,
	formatRange,
	summarizeDuties,
} from "./dutyTotals.ts";
import type { Shift } from "./shifts.ts";
import type { AttendanceEntry, AttendancePerson } from "./types.ts";

const ada: AttendancePerson = { id: "u1", firstName: "Ada", lastName: "Obi", email: "ada@example.com" };
const bode: AttendancePerson = { id: "u2", firstName: "Bode", lastName: "Ayo", email: "bode@example.com" };
const chi: AttendancePerson = { id: "u3", firstName: "Chi", lastName: "Eze", email: "chi@example.com" };
const GENERATED = new Date("2026-12-09T09:00:00Z");

const START: Record<Shift, string> = { morning: "07:00", afternoon: "11:00", night: "19:00" };

function duty(userId: string, shift: Shift, date: string, hours: number | null): AttendanceEntry {
	const inAt = new Date(`${date}T${START[shift]}:00.000Z`);
	return {
		id: `${userId}-${shift}-${date}`,
		userId,
		shift,
		nightDate: date,
		signedInAt: inAt.toISOString(),
		signedOutAt: hours === null ? null : new Date(inAt.getTime() + hours * 3_600_000).toISOString(),
		source: "self",
		note: null,
		recordedBy: null,
	};
}

// Ada: 1 weekend morning, 2 afternoons, 1 night (open). Bode: 1 night. Chi: nothing.
const entries = [
	duty("u1", "morning", "2026-12-05", 6),
	duty("u1", "afternoon", "2026-12-07", 8),
	duty("u1", "afternoon", "2026-12-08", 8),
	duty("u1", "night", "2026-12-08", null),
	duty("u2", "night", "2026-12-01", 12),
];

const build = (scope: "me" | "all", people = [ada, bode, chi], rows = entries) =>
	buildDutyTotalsExport({ from: "2026-12-01", to: "2026-12-31", people, entries: rows, scope, generatedAt: GENERATED });

test("summarizeDuties counts every shift per analyst", () => {
	const [first, second] = summarizeDuties([ada, bode, chi], entries);
	assert.equal(first.person.id, "u1");
	assert.deepEqual(first.counts, { morning: 1, afternoon: 2, night: 1 });
	assert.equal(first.total, 4);
	assert.equal(second.person.id, "u2");
	assert.deepEqual(second.counts, { morning: 0, afternoon: 0, night: 1 });
});

test("an open duty counts as a duty but adds no hours", () => {
	const ada1 = summarizeDuties([ada], entries)[0];
	assert.equal(ada1.open, 1);
	assert.equal(ada1.totalMinutes, (6 + 8 + 8) * 60);
});

test("zero-duty analysts stay on the list, busiest first, then by name", () => {
	const rows = summarizeDuties([chi, bode, ada], entries);
	assert.deepEqual(rows.map((r) => r.person.firstName), ["Ada", "Bode", "Chi"]);
	assert.equal(rows[2].total, 0);
	// Ties break by name.
	const tied = summarizeDuties([chi, bode], []);
	assert.deepEqual(tied.map((r) => r.person.firstName), ["Bode", "Chi"]);
});

test("entries for someone off the roster are ignored, not crashed on", () => {
	const rows = summarizeDuties([ada], [...entries, duty("gone", "night", "2026-12-02", 12)]);
	assert.equal(rows.length, 1);
	assert.equal(dutyTotalsOf(rows).total, 4);
});

test("dutyTotalsOf sums the columns and counts who did a duty", () => {
	const t = dutyTotalsOf(summarizeDuties([ada, bode, chi], entries));
	assert.deepEqual(t.counts, { morning: 1, afternoon: 2, night: 2 });
	assert.equal(t.total, 5);
	assert.equal(t.open, 1);
	assert.equal(t.people, 3);
	assert.equal(t.active, 2);
	assert.equal(t.totalMinutes, (6 + 8 + 8 + 12) * 60);
});

test("morning is labelled as a weekend shift", () => {
	assert.equal(dutyColumnLabel("morning"), "Weekend mornings");
	assert.equal(dutyColumnLabel("afternoon"), "Afternoons");
	assert.equal(dutyColumnLabel("night"), "Nights");
});

test("formatRange reads naturally and does not drift a day", () => {
	assert.equal(formatRange("2026-12-01", "2026-12-31"), "1 Dec 2026 to 31 Dec 2026");
	assert.equal(formatRange("2026-01-01", "2026-01-01"), "1 Jan 2026");
});

test("totals sheet: header, one row per analyst, TOTAL row", () => {
	const { totals, title } = build("all");
	assert.equal(title, "Duty Totals — 1 Dec 2026 to 31 Dec 2026");
	assert.deepEqual(totals.aoa[totals.headerRow - 1], [
		"Analyst", "Email", "Weekend mornings", "Afternoons", "Nights", "Total duties", "Still open", "Total hours",
	]);
	const body = totals.aoa.slice(totals.headerRow, -1);
	assert.deepEqual(body[0], ["Ada Obi", "ada@example.com", 1, 2, 1, 4, 1, "22h 00m"]);
	assert.deepEqual(body[2], ["Chi Eze", "chi@example.com", 0, 0, 0, 0, 0, "0h 00m"]);
	assert.equal(totals.totalsRow, totals.aoa.length);
	assert.deepEqual(totals.aoa.at(-1), ["TOTAL", "2 of 3 did a duty", 1, 2, 2, 5, 1, "34h 00m"]);
	assert.equal(totals.widths.length, 8);
});

test("every-duty sheet lists all shifts, newest first, with the shift named", () => {
	const { duties } = build("all");
	const body = duties.aoa.slice(duties.headerRow);
	assert.equal(body.length, 5);
	assert.equal(body[0][0], "2026-12-08 (Tue 8 Dec)");
	assert.deepEqual(new Set(body.map((r) => r[1])), new Set(["Morning", "Afternoon", "Night"]));
	assert.equal(body.at(-1)?.[2], "Bode Ayo");
});

test("empty range still produces a readable file", () => {
	const { totals, duties } = build("all", [ada], []);
	assert.deepEqual(totals.aoa.at(-1), ["TOTAL", "0 of 1 did a duty", 0, 0, 0, 0, 0, "0h 00m"]);
	assert.deepEqual(duties.aoa.at(-1), ["No duties recorded from 1 Dec 2026 to 31 Dec 2026."]);
});

test("file names carry the range and whose register it is", () => {
	assert.equal(build("all").fileName, "duty-totals-2026-12-01-to-2026-12-31-all-analysts.xlsx");
	assert.equal(build("me", [ada]).fileName, "duty-totals-2026-12-01-to-2026-12-31-ada-obi.xlsx");
});

test("the workbook paints both sheets with the model's cells", async () => {
	const ExcelJS = (await import("exceljs")).default;
	const { buildDutyTotalsXlsxBuffer } = await import("./excel.ts");
	const input = { from: "2026-12-01", to: "2026-12-31", people: [ada, bode, chi], entries, scope: "all" as const, generatedAt: GENERATED };
	const { buffer, fileName } = await buildDutyTotalsXlsxBuffer(input);
	assert.equal(fileName, build("all").fileName);
	const wb = new ExcelJS.Workbook();
	await wb.xlsx.load(buffer);
	assert.deepEqual(wb.worksheets.map((w) => w.name), ["Duty totals", "Every duty"]);
	const model = build("all").totals;
	const last = wb.getWorksheet("Duty totals")!.getRow(model.aoa.length).values as unknown[];
	assert.deepEqual(last.slice(1), model.aoa.at(-1));
});

const image = (scope: "me" | "all", people = [ada, bode, chi], rows = entries) =>
	buildDutyTotalsImage({
		from: "2026-12-01", to: "2026-12-31", rows: summarizeDuties(people, rows), scope, generatedAt: GENERATED,
	});

test("image: one column per shift, then totals and hours", () => {
	const img = image("all");
	assert.deepEqual(img.columns.map((c) => c.label), [
		"Analyst", "Weekend mornings", "Afternoons", "Nights", "Total duties", "Total hours",
	]);
	assert.equal(img.columns[0].align, "left");
	assert.ok(img.columns.slice(1).every((c) => c.align === "right"));
	assert.ok(img.rows.every((r) => r.length === img.columns.length));
	assert.equal(img.totals.length, img.columns.length);
});

test("image: rows and totals match the workbook, zero-duty analysts included", () => {
	const img = image("all");
	assert.deepEqual(img.rows[0], ["Ada Obi", "1", "2", "1", "4", "22h 00m"]);
	assert.deepEqual(img.rows[2], ["Chi Eze", "0", "0", "0", "0", "0h 00m"]);
	const xl = build("all").totals;
	const xlTotal = xl.aoa.at(-1)!;
	assert.deepEqual(img.totals, ["TOTAL", ...[2, 3, 4, 5].map((i) => String(xlTotal[i])), xlTotal[7]]);
	assert.equal(img.rows.length, xl.aoa.length - xl.headerRow - 1);
});

test("image: title, subtitle and file name", () => {
	const img = image("all");
	assert.equal(img.title, "Duty Totals — 1 Dec 2026 to 31 Dec 2026");
	assert.equal(img.subtitle, "5 duties by 2 of 3 analysts");
	assert.equal(img.fileName, "duty-totals-2026-12-01-to-2026-12-31-all-analysts.jpg");
	assert.equal(img.emptyNote, undefined);
	const mine = image("me", [ada]);
	assert.equal(mine.subtitle, "Ada Obi · 4 duties");
	assert.equal(mine.fileName, "duty-totals-2026-12-01-to-2026-12-31-ada-obi.jpg");
	assert.equal(image("me", [bode], [duty("u2", "night", "2026-12-01", 12)]).subtitle, "Bode Ayo · 1 duty");
});

test("image: nobody to list still draws a note", () => {
	const img = image("all", [], []);
	assert.equal(img.emptyNote, "No analysts to show.");
	assert.deepEqual(img.totals, ["TOTAL", "0", "0", "0", "0", "0h 00m"]);
});
