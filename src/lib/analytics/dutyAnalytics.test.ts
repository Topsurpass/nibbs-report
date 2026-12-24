import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDutyAnalytics, daysBetween, median, type AnalyticsInput, type AnalyticsPerson } from "./dutyAnalytics.ts";
import { summarizeDuties } from "../attendance/dutyTotals.ts";
import type { Shift } from "../attendance/shifts.ts";
import type { AttendanceEntry } from "../attendance/types.ts";

const person = (id: string, firstName: string, extra: Partial<AnalyticsPerson> = {}): AnalyticsPerson => ({
	id,
	firstName,
	lastName: "Test",
	email: `${id}@example.com`,
	role: "analyst",
	isActive: true,
	mustChangePassword: false,
	createdAt: "2026-10-05T09:00:00.000Z",
	...extra,
});

const ada = person("u1", "Ada");
const bode = person("u2", "Bode");
const chi = person("u3", "Chi", { mustChangePassword: true, createdAt: "2026-12-02T09:00:00.000Z" });
const dee = person("u4", "Dee", { role: "admin" });
const old = person("u5", "Old", { isActive: false });
const people = [ada, bode, chi, dee, old];

/** UTC ISO from a Lagos wall-clock time (Lagos = UTC+1, no DST). */
const lagos = (date: string, hhmm: string) => new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - 3_600_000).toISOString();

function duty(
	userId: string,
	shift: Shift,
	date: string,
	inAt: string,
	out: { date: string; at: string } | null,
	extra: Partial<AttendanceEntry> = {},
): AttendanceEntry {
	return {
		id: `${userId}-${shift}-${date}`,
		userId,
		shift,
		nightDate: date,
		signedInAt: lagos(inAt.includes("T") ? inAt.split("T")[0] : date, inAt.includes("T") ? inAt.split("T")[1] : inAt),
		signedOutAt: out ? lagos(out.date, out.at) : null,
		source: "self",
		note: null,
		recordedBy: null,
		...extra,
	};
}

// Week Mon 14 Dec to Sun 20 Dec 2026.
const entries: AttendanceEntry[] = [
	// Ada: Mon night on time 20:05 -> 08:00 (11h55m); Sat morning 08:20 -> 14:00 (5h40m).
	duty("u1", "night", "2026-12-14", "20:05", { date: "2026-12-15", at: "08:00" }),
	duty("u1", "morning", "2026-12-19", "08:20", { date: "2026-12-19", at: "14:00" }),
	// Bode: Mon night too (doubled slot), signed in 02:00 next morning, left 07:00 (early).
	duty("u2", "night", "2026-12-14", "2026-12-15T02:00", { date: "2026-12-15", at: "07:00" }),
	// Bode: Tue afternoon 12:40 -> 20:00 (7h20m). Wed afternoon never signed out.
	duty("u2", "afternoon", "2026-12-15", "12:40", { date: "2026-12-15", at: "20:00" }),
	duty("u2", "afternoon", "2026-12-16", "12:00", null),
	// Dee (admin) recorded a Sun afternoon for Ada, 14:00 -> 20:00 (6h), with a note.
	duty("u1", "afternoon", "2026-12-20", "14:00", { date: "2026-12-20", at: "20:00" }, {
		source: "admin",
		recordedBy: "u4",
		note: "forgot to sign in",
	}),
];

const NOW = "2026-12-21T11:00:00.000Z"; // Mon 21 Dec, 12:00 Lagos: the whole week has passed.
const input = (over: Partial<AnalyticsInput> = {}): AnalyticsInput => ({
	from: "2026-12-14",
	to: "2026-12-20",
	now: NOW,
	people,
	entries,
	activity: [
		{ userId: "u1", lastSignInAt: "2026-12-20T09:00:00.000Z", activeSessions: 1, signInsByWeek: { "2026-12-14": 3 } },
		{ userId: "u2", lastSignInAt: "2026-12-16T09:00:00.000Z", activeSessions: 0, signInsByWeek: { "2026-12-14": 1 } },
	],
	...over,
});

test("slot count: night + afternoon every day, morning on Sat/Sun only", () => {
	const a = buildDutyAnalytics(input());
	assert.equal(a.kpis.slots, 7 + 7 + 2);
	assert.ok(a.coverage.slots.filter((s) => s.shift === "morning").every((s) => s.date === "2026-12-19" || s.date === "2026-12-20"));
});

test("coverage: covered + uncovered = slots, a doubled slot counts once", () => {
	const a = buildDutyAnalytics(input());
	assert.equal(a.kpis.covered + a.kpis.uncovered, a.kpis.slots);
	assert.equal(a.kpis.covered, 5); // Mon night, Tue/Wed/Sun afternoon, Sat morning
	assert.equal(a.kpis.doubled, 1);
	const night = a.shifts.find((s) => s.shift === "night")!;
	assert.equal(night.covered, 1);
	assert.equal(night.slots, 7);
	assert.equal(a.coverage.weeks.length, 1);
	assert.equal(a.coverage.weeks[0].covered, 5);
});

test("future slots are excluded: today inside the range", () => {
	// Wed 16 Dec 13:00 Lagos: Mon/Tue all, Wed afternoon opened (12:00), Wed night not yet.
	const a = buildDutyAnalytics(input({ now: lagos("2026-12-16", "13:00") }));
	assert.equal(a.kpis.slots, 2 + 2 + 1);
	assert.ok(a.coverage.slots.every((s) => s.date <= "2026-12-16"));
	// Bode's Wed afternoon is still within its window: in progress, not "never signed out".
	assert.equal(a.kpis.inProgress, 1);
	assert.equal(a.kpis.neverSignedOut, 0);
});

test("per-analyst counts and hours equal summarizeDuties", () => {
	const a = buildDutyAnalytics(input());
	const ref = summarizeDuties(people, entries).filter((r) => r.total > 0);
	for (const r of ref) {
		const p = a.people.find((x) => x.id === r.person.id)!;
		assert.deepEqual(p.counts, r.counts);
		assert.equal(p.minutes, r.totalMinutes);
	}
	assert.equal(a.kpis.minutes, ref.reduce((n, r) => n + r.totalMinutes, 0));
});

test("sign-in delay uses the shift opening; a 02:00 night sign-in belongs to the previous date", () => {
	const a = buildDutyAnalytics(input());
	const bodeNight = a.duties.find((d) => d.id === "u2-night-2026-12-14")!;
	assert.equal(bodeNight.delay, 6 * 60); // 20:00 -> 02:00
	const adaNight = a.duties.find((d) => d.id === "u1-night-2026-12-14")!;
	assert.equal(adaNight.delay, 5);
	// Admin-recorded duties are not measured.
	assert.equal(a.duties.find((d) => d.source === "admin")!.delay, null);
	const night = a.shifts.find((s) => s.shift === "night")!;
	assert.deepEqual(night.delay.map((b) => b.count), [0, 1, 0, 0, 1]);
	assert.equal(night.onTime, 1);
	assert.equal(night.earlySignOuts, 1); // Bode left at 07:00
	assert.equal(a.kpis.onTimeRate, 2 / 5); // Ada night 5m, Bode afternoon Wed 0m on time; 20m, 40m, 6h late
});

test("histogram buckets add up to signed-out duties", () => {
	const a = buildDutyAnalytics(input());
	for (const s of a.shifts) {
		assert.equal(s.duration.reduce((n, b) => n + b.count, 0), s.signedOut);
		assert.equal(s.delay.reduce((n, b) => n + b.count, 0), s.delayMeasured);
	}
});

test("hours per duty per shift: avg, median, min, max and the scheduled length", () => {
	const a = buildDutyAnalytics(input());
	const night = a.shifts.find((s) => s.shift === "night")!;
	assert.equal(night.minMinutes, 5 * 60);
	assert.equal(night.maxMinutes, 11 * 60 + 55);
	assert.equal(night.avgMinutes, Math.round((300 + 715) / 2));
	assert.deepEqual(night.scheduledMinutes, { min: 720, max: 720 });
	const aft = a.shifts.find((s) => s.shift === "afternoon")!;
	assert.deepEqual(aft.scheduledMinutes, { min: 360, max: 480 });
	assert.equal(aft.medianMinutes, Math.round((360 + 440) / 2));
	assert.deepEqual(a.shifts.find((s) => s.shift === "morning")!.scheduledMinutes, { min: 360, max: 360 });
	// Ada: night 715, morning 340, afternoon 360.
	const adaRow = a.people.find((p) => p.id === "u1")!;
	assert.deepEqual(adaRow.avgMinutesByShift, { morning: 340, afternoon: 360, night: 715 });
});

test("hours per week and month add up to total hours; partial periods are clipped", () => {
	const a = buildDutyAnalytics(input({ from: "2026-11-28", to: "2026-12-20" }));
	const sum = (xs: { total: number }[]) => xs.reduce((n, p) => n + p.total, 0);
	assert.equal(sum(a.hoursByWeek), a.kpis.minutes);
	assert.equal(sum(a.hoursByMonth), a.kpis.minutes);
	assert.equal(a.hoursByWeek[0].start, "2026-11-28");
	assert.equal(a.hoursByWeek[0].partial, true);
	assert.deepEqual(a.hoursByMonth.map((m) => [m.key, m.partial]), [["2026-11", true], ["2026-12", true]]);
	// Open duties add nothing.
	const open = a.duties.filter((d) => d.minutes === null).length;
	assert.equal(open, 1);
	const perPerson = a.people.reduce((n, p) => n + Object.values(p.minutesByWeek).reduce((x, y) => x + y, 0), 0);
	assert.equal(perPerson, a.kpis.minutes);
});

test("volume: per day up to 31 days, per week beyond", () => {
	assert.equal(buildDutyAnalytics(input()).volume.bucket, "day");
	assert.equal(buildDutyAnalytics(input()).volume.points.length, 7);
	const long = buildDutyAnalytics(input({ from: "2026-11-01", to: "2026-12-20" }));
	assert.equal(long.volume.bucket, "week");
	assert.equal(long.volume.points.reduce((n, p) => n + p.total, 0), entries.length);
});

test("recency and fairness", () => {
	const a = buildDutyAnalytics(input());
	const adaRow = a.people.find((p) => p.id === "u1")!;
	assert.equal(adaRow.lastDuty, "2026-12-20");
	assert.equal(adaRow.daysSince, 0);
	assert.equal(adaRow.streak, 2); // Sat 19 + Sun 20
	assert.equal(adaRow.longestGap, 4); // 15-18 Dec
	const chiRow = a.people.find((p) => p.id === "u3")!;
	assert.equal(chiRow.total, 0);
	assert.equal(chiRow.longestGap, 7);
	assert.equal(chiRow.inactive, false); // range shorter than 14 days
	// Team: active analysts + anyone with a duty. Dee (admin, no duties) and Old (revoked) are out.
	assert.deepEqual(a.people.map((p) => p.id).sort(), ["u1", "u2", "u3"]);
	assert.equal(a.fairness.spread, 3);
	assert.equal(a.fairness.busiest?.total, 3);
	const equal = buildDutyAnalytics(input({ people: [ada, bode], entries: entries.filter((e) => e.shift === "night") }));
	assert.equal(equal.fairness.cv, 0);
});

test("inactive flag over a long range", () => {
	const a = buildDutyAnalytics(input({ from: "2026-11-20", to: "2026-12-20" }));
	assert.equal(a.people.find((p) => p.id === "u3")!.inactive, true);
	assert.equal(a.people.find((p) => p.id === "u2")!.inactive, false);
});

test("records quality: admin-recorded by whom, notes, never signed out", () => {
	const a = buildDutyAnalytics(input());
	assert.deepEqual(a.quality.byRecorder, [{ id: "u4", name: "Dee Test", count: 1 }]);
	assert.equal(a.quality.withNotes, 1);
	assert.equal(a.kpis.neverSignedOut, 1);
	assert.equal(a.quality.overdue[0].id, "u2-afternoon-2026-12-16");
	assert.equal(a.kpis.adminShare, 1 / 6);
});

test("accounts", () => {
	const a = buildDutyAnalytics(input());
	const acc = a.accounts;
	assert.equal(acc.total, 5);
	assert.equal(acc.active, 4);
	assert.equal(acc.revoked, 1);
	assert.equal(acc.admins, 1);
	assert.equal(acc.pendingPassword, 1);
	assert.equal(acc.neverSignedIn, 2); // Chi and Dee (Old is revoked)
	assert.deepEqual(acc.createdByMonth.map((m) => [m.key, m.count]), [["2026-10", 4], ["2026-12", 1]]);
	assert.deepEqual(acc.signInsByWeek, [{ key: "2026-12-14", label: "14 Dec", count: 4 }]);
	assert.equal(acc.users.find((u) => u.id === "u1")!.dutiesInRange, 3);
	assert.equal(acc.users.at(-1)!.id, "u5"); // revoked last
});

test("empty range: zeros and nulls, never NaN", () => {
	const a = buildDutyAnalytics(input({ entries: [], activity: [] }));
	assert.equal(a.kpis.duties, 0);
	assert.equal(a.kpis.coverage, 0);
	assert.equal(a.kpis.avgMinutes, null);
	assert.equal(a.kpis.onTimeRate, null);
	const json = JSON.stringify(a);
	assert.ok(!json.includes("NaN") && !json.includes("Infinity"));
	assert.equal(a.fairness.cv, 0);
});

test("helpers", () => {
	assert.equal(median([3, 1, 2]), 2);
	assert.equal(median([1, 2, 3, 4]), 3);
	assert.equal(median([]), null);
	assert.equal(daysBetween("2026-12-28", "2027-01-03"), 6);
});

test("leaders: per-shift rankings match per-analyst counts", () => {
	const a = buildDutyAnalytics(input());
	const night = a.leaders.byShift.find((s) => s.shift === "night")!;
	assert.deepEqual(night.leaders.map((r) => r.name).sort(), ["Ada Test", "Bode Test"]); // one night each
	assert.equal(night.total, a.shifts.find((s) => s.shift === "night")!.duties);
	const aft = a.leaders.byShift.find((s) => s.shift === "afternoon")!;
	assert.deepEqual(aft.rows.map((r) => [r.name, r.value]), [["Bode Test", 2], ["Ada Test", 1]]);
	assert.deepEqual(a.leaders.byShift.find((s) => s.shift === "morning")!.never.sort(), ["Bode Test", "Chi Test"]);
});
