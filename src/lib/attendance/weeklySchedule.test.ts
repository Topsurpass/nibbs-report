import { test } from "node:test";
import assert from "node:assert/strict";
import {
	buildWeeklyExport,
	buildWeeklyImage,
	dayCellText,
	dayHeading,
	formatWeek,
	idleLine,
	summarizeWeek,
	weekDays,
	weekStart,
} from "./weeklySchedule.ts";
import { summarizeDuties } from "./dutyTotals.ts";
import { weekQuerySchema } from "../validators/attendance.ts";
import type { Shift } from "./shifts.ts";
import type { AttendanceEntry, AttendancePerson } from "./types.ts";

const ada: AttendancePerson = { id: "u1", firstName: "Ada", lastName: "Obi", email: "ada@example.com" };
const bode: AttendancePerson = { id: "u2", firstName: "Bode", lastName: "Ayo", email: "bode@example.com" };
const chi: AttendancePerson = { id: "u3", firstName: "Chi", lastName: "Eze", email: "chi@example.com" };
const GENERATED = new Date("2026-12-24T09:00:00Z");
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

// Week of Mon 21 to Sun 27 Dec 2026.
// Ada: Tue night + Tue afternoon, Sat morning, Sun night (open). Bode: Wed night.
// Chi: nothing this week (a duty the week before, which must be ignored).
const entries = [
	duty("u1", "night", "2026-12-22", 12),
	duty("u1", "afternoon", "2026-12-22", 8),
	duty("u1", "morning", "2026-12-26", 6),
	duty("u1", "night", "2026-12-27", null),
	duty("u2", "night", "2026-12-23", 12),
	duty("u3", "night", "2026-12-20", 12),
	duty("u3", "afternoon", "2026-12-28", 8),
];
const people = [ada, bode, chi];

test("weekStart snaps to the Monday on or before", () => {
	assert.equal(weekStart("2026-12-21"), "2026-12-21"); // Monday
	assert.equal(weekStart("2026-12-27"), "2026-12-21"); // Sunday
	assert.equal(weekStart("2026-12-24"), "2026-12-21");
	assert.equal(weekStart("2026-12-31"), "2026-12-28"); // across year end
	assert.equal(weekStart("2027-01-03"), "2026-12-28");
	assert.equal(weekStart("2024-03-03"), "2024-02-26"); // leap year
});

test("weekDays and headings run Monday to Sunday", () => {
	const days = weekDays("2026-12-28");
	assert.deepEqual(days, ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
	assert.equal(dayHeading(days[0], 0), "Mon 28");
	assert.equal(dayHeading(days[6], 6), "Sun 3");
});

test("formatWeek reads naturally within and across months and years", () => {
	assert.equal(formatWeek("2026-12-21"), "21 to 27 Dec 2026");
	assert.equal(formatWeek("2026-11-30"), "30 Nov to 6 Dec 2026");
	assert.equal(formatWeek("2026-12-28"), "28 Dec 2026 to 3 Jan 2027");
});

test("only people who worked get rows; the rest are idle", () => {
	const w = summarizeWeek(people, entries, "2026-12-24");
	assert.equal(w.monday, "2026-12-21");
	assert.equal(w.sunday, "2026-12-27");
	assert.deepEqual(w.rows.map((r) => r.person.id), ["u1", "u2"]);
	assert.deepEqual(w.idle.map((p) => p.id), ["u3"]);
	assert.equal(idleLine(w.idle), "No duty this week: Chi Eze");
	assert.equal(idleLine([]), null);
});

test("day grid holds each day's shifts in SHIFTS order", () => {
	const a = summarizeWeek(people, entries, "2026-12-21").rows[0];
	assert.deepEqual(a.byDay["2026-12-22"], ["afternoon", "night"]);
	assert.deepEqual(a.byDay["2026-12-26"], ["morning"]);
	assert.deepEqual(a.byDay["2026-12-21"], []);
	assert.equal(Object.keys(a.byDay).length, 7);
	assert.equal(dayCellText(a.byDay["2026-12-22"]), "A · N");
	assert.equal(dayCellText([]), "");
	assert.equal(dayCellText(["morning", "afternoon", "night"], true), "M·A·N");
});

test("counts, totals, open duties and per-day totals", () => {
	const w = summarizeWeek(people, entries, "2026-12-21");
	const a = w.rows[0];
	assert.deepEqual(a.counts, { morning: 1, afternoon: 1, night: 2 });
	assert.equal(a.total, 4);
	assert.equal(a.open, 1);
	assert.equal(a.totalMinutes, (12 + 8 + 6) * 60);
	assert.equal(w.totals.total, 5);
	assert.equal(w.totals.active, 2);
	assert.equal(w.totals.people, 3);
	assert.deepEqual(w.perDay, [0, 2, 1, 0, 0, 1, 1]);
});

test("week counts equal summarizeDuties over the same seven days", () => {
	const w = summarizeWeek(people, entries, "2026-12-21");
	const inWeek = entries.filter((e) => e.nightDate >= w.monday && e.nightDate <= w.sunday);
	const duties = summarizeDuties(people, inWeek).filter((r) => r.total > 0);
	assert.deepEqual(
		w.rows.map((r) => [r.person.id, r.counts, r.total, r.totalMinutes]),
		duties.map((r) => [r.person.id, r.counts, r.total, r.totalMinutes]),
	);
});

test("Excel sheet: header, rows, totals and the idle line", () => {
	const x = buildWeeklyExport({ week: "2026-12-25", people, entries, scope: "all", generatedAt: GENERATED });
	assert.equal(x.title, "Weekly Schedule: 21 to 27 Dec 2026");
	assert.equal(x.fileName, "weekly-schedule-2026-12-21-all-analysts.xlsx");
	const s = x.schedule;
	assert.deepEqual(s.aoa[s.headerRow - 1], [
		"Analyst", "Mon 21", "Tue 22", "Wed 23", "Thu 24", "Fri 25", "Sat 26", "Sun 27",
		"Weekend mornings", "Afternoons", "Nights", "Total", "Hours",
	]);
	assert.deepEqual(s.aoa[s.headerRow], ["Ada Obi", "", "A · N", "", "", "", "M", "N", 1, 1, 2, 4, "26h 00m"]);
	assert.deepEqual(s.aoa[s.totalsRow! - 1], ["TOTAL", 0, 2, 1, 0, 0, 1, 1, 1, 1, 3, 5, "38h 00m"]);
	assert.deepEqual(s.aoa.at(-1), ["No duty this week: Chi Eze"]);
	assert.equal(s.widths.length, 13);
});

test("Every duty sheet lists only that week", () => {
	const x = buildWeeklyExport({ week: "2026-12-21", people, entries, scope: "all", generatedAt: GENERATED });
	const body = x.duties.aoa.slice(x.duties.headerRow);
	assert.equal(body.length, 5);
	assert.ok(body.every((r) => String(r[0]) >= "2026-12-21" && String(r[0]) < "2026-12-28"));
});

test("an empty week says so", () => {
	const x = buildWeeklyExport({ week: "2027-02-01", people, entries, scope: "all", generatedAt: GENERATED });
	assert.equal(x.schedule.aoa[x.schedule.headerRow][0], "Nobody signed in for a duty this week.");
	assert.equal(x.schedule.aoa.at(-1)?.[0], "No duty this week: Ada Obi, Bode Ayo, Chi Eze");
});

test("own register: file named after the analyst", () => {
	const x = buildWeeklyExport({ week: "2026-12-21", people: [ada], entries, scope: "me", generatedAt: GENERATED });
	assert.equal(x.fileName, "weekly-schedule-2026-12-21-ada-obi.xlsx");
});

test("image rows match the table rows", () => {
	const summary = summarizeWeek(people, entries, "2026-12-21");
	const img = buildWeeklyImage({ week: "2026-12-21", summary, scope: "all", generatedAt: GENERATED });
	assert.equal(img.title, "Weekly Schedule: 21 to 27 Dec 2026");
	assert.equal(img.subtitle, "5 duties by 2 of 3 analysts · No duty this week: Chi Eze");
	assert.equal(img.columns.length, 12);
	assert.deepEqual(img.rows[0], ["Ada Obi", "", "A·N", "", "", "", "M", "N", "1", "1", "2", "4"]);
	assert.equal(img.width, 1200);
	assert.deepEqual(img.totals, ["TOTAL", "0", "2", "1", "0", "0", "1", "1", "1", "1", "3", "5"]);
	assert.equal(img.fileName, "weekly-schedule-2026-12-21-all-analysts.jpg");
	assert.ok(img.rows.every((r) => r.length === img.columns.length));
});

test("weekQuerySchema accepts real dates and rejects bad ones", () => {
	assert.ok(weekQuerySchema.safeParse({ week: "2026-12-21" }).success);
	assert.ok(!weekQuerySchema.safeParse({ week: "2026-02-30" }).success);
	assert.ok(!weekQuerySchema.safeParse({ week: "next week" }).success);
	assert.ok(!weekQuerySchema.safeParse({ week: "" }).success);
});
