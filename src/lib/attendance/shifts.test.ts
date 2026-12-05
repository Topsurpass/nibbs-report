import { test } from "node:test";
import assert from "node:assert/strict";
import {
	SHIFTS,
	SHIFT_META,
	activeDutyDate,
	canSignOutDuty,
	defaultShift,
	describeNextOpen,
	shiftDateOnOrBefore,
	shiftEndClock,
	shiftHoursSummary,
	shiftRunsOn,
	shiftStartClock,
	dutyDateFor,
	instantForDuty,
	isWeekendDate,
	isWithinDuty,
	nextShiftOpenAfter,
	parseShift,
	shiftHours,
	shiftOpensAt,
	shiftSignOutDeadline,
	signOutDutyFor,
} from "./shifts.ts";

/** An instant from a Lagos wall-clock reading (UTC+01:00, no DST). */
const lagos = (date: string, time: string) => new Date(`${date}T${time}:00+01:00`);

const FRI = "2026-10-16";
const SAT = "2026-10-17";
const SUN = "2026-10-18";

test("weekend detection uses the calendar date, not the host timezone", () => {
	assert.equal(isWeekendDate(FRI), false);
	assert.equal(isWeekendDate(SAT), true);
	assert.equal(isWeekendDate(SUN), true);
	assert.equal(isWeekendDate("2026-10-19"), false);
});

test("weekday afternoon: sign-in open 12:00 up to (not including) 20:00", () => {
	assert.equal(dutyDateFor("afternoon", lagos(FRI, "11:59")), null);
	assert.equal(dutyDateFor("afternoon", lagos(FRI, "12:00")), FRI);
	assert.equal(dutyDateFor("afternoon", lagos(FRI, "15:30")), FRI);
	assert.equal(dutyDateFor("afternoon", lagos(FRI, "19:59")), FRI);
	assert.equal(dutyDateFor("afternoon", lagos(FRI, "20:00")), null);
});

test("weekend afternoon opens at 14:00, not 12:00", () => {
	assert.equal(dutyDateFor("afternoon", lagos(SAT, "12:00")), null);
	assert.equal(dutyDateFor("afternoon", lagos(SAT, "13:59")), null);
	assert.equal(dutyDateFor("afternoon", lagos(SAT, "14:00")), SAT);
	assert.equal(dutyDateFor("afternoon", lagos(SUN, "19:30")), SUN);
	assert.equal(shiftHours("afternoon", SAT), "14:00–20:00");
	assert.equal(shiftHours("afternoon", FRI), "12:00–20:00");
});

test("afternoon sign-out allowed through a 30-minute grace, then shut", () => {
	assert.equal(signOutDutyFor("afternoon", lagos(FRI, "20:15")), FRI);
	assert.equal(signOutDutyFor("afternoon", lagos(FRI, "20:30")), FRI);
	assert.equal(signOutDutyFor("afternoon", lagos(FRI, "20:31")), null);
	assert.equal(signOutDutyFor("afternoon", lagos(FRI, "11:30")), null);
	assert.equal(shiftSignOutDeadline("afternoon", FRI).toISOString(), lagos(FRI, "20:30").toISOString());
	assert.equal(canSignOutDuty("afternoon", FRI, lagos(FRI, "11:59")), false);
});

test("night rules are unchanged by the shift layer", () => {
	assert.equal(dutyDateFor("night", lagos(FRI, "20:00")), FRI);
	assert.equal(dutyDateFor("night", lagos(SAT, "01:30")), FRI);
	assert.equal(dutyDateFor("night", lagos(SAT, "11:30")), null);
	assert.equal(signOutDutyFor("night", lagos(SAT, "08:20")), FRI);
	assert.equal(shiftHours("night", FRI), "20:00–08:00");
});

test("next opening: later today, or the next day at that day's hours", () => {
	assert.equal(nextShiftOpenAfter("afternoon", lagos(FRI, "08:30")).toISOString(), lagos(FRI, "12:00").toISOString());
	// Friday evening → Saturday opens at the weekend time.
	assert.equal(nextShiftOpenAfter("afternoon", lagos(FRI, "20:30")).toISOString(), lagos(SAT, "14:00").toISOString());
	assert.equal(nextShiftOpenAfter("afternoon", lagos(SUN, "20:30")).toISOString(), lagos("2026-10-19", "12:00").toISOString());
	assert.equal(shiftOpensAt("afternoon", SUN).toISOString(), lagos(SUN, "14:00").toISOString());
});

test("an afternoon time maps onto its own date; a night time may roll over", () => {
	assert.equal(instantForDuty("afternoon", FRI, 13 * 60).toISOString(), lagos(FRI, "13:00").toISOString());
	assert.equal(instantForDuty("night", FRI, 8 * 60).toISOString(), lagos(SAT, "08:00").toISOString());
	assert.equal(isWithinDuty("afternoon", FRI, lagos(FRI, "08:00")), false);
	assert.equal(isWithinDuty("afternoon", FRI, lagos(FRI, "13:00")), true);
	assert.equal(isWithinDuty("afternoon", SAT, lagos(SAT, "13:00")), false);
});

test("the register opens on the afternoon while it is running, else the night", () => {
	assert.equal(defaultShift(lagos(FRI, "12:30")), "afternoon");
	assert.equal(defaultShift(lagos(FRI, "09:30")), "night");
	assert.equal(defaultShift(lagos(FRI, "20:15")), "night");
	assert.equal(defaultShift(lagos(FRI, "20:15"), { afternoon: true }), "afternoon");
	// Weekend 12:30 used to fall in a gap (night); it is now the morning shift.
	assert.equal(defaultShift(lagos(SAT, "12:30")), "morning");
	assert.equal(activeDutyDate("afternoon", lagos(FRI, "20:20")), FRI);
	assert.equal(activeDutyDate("afternoon", lagos(FRI, "21:30")), null);
});

test("parseShift falls back to night for anything unknown", () => {
	assert.equal(parseShift("afternoon"), "afternoon");
	assert.equal(parseShift("AFTERNOON"), "night");
	assert.equal(parseShift(null), "night");
});

// ---- Weekend morning duty: Sat/Sun 08:00 → 14:00 -------------------------------

const MON = "2026-10-19";
const WED = "2026-10-21";
const NEXT_SAT = "2026-10-24";

test("morning runs on Saturday and Sunday only", () => {
	assert.equal(shiftRunsOn("morning", SAT), true);
	assert.equal(shiftRunsOn("morning", SUN), true);
	for (const day of [FRI, MON, WED]) assert.equal(shiftRunsOn("morning", day), false, day);
	// The other shifts run every day.
	for (const day of [FRI, SAT, MON]) {
		assert.equal(shiftRunsOn("night", day), true);
		assert.equal(shiftRunsOn("afternoon", day), true);
	}
});

for (const day of [SAT, SUN]) {
	test(`morning sign-in on ${day}: open 08:00 up to (not including) 14:00`, () => {
		assert.equal(dutyDateFor("morning", lagos(day, "07:59")), null);
		assert.equal(dutyDateFor("morning", lagos(day, "08:00")), day);
		assert.equal(dutyDateFor("morning", lagos(day, "11:00")), day);
		assert.equal(dutyDateFor("morning", lagos(day, "13:59")), day);
		assert.equal(dutyDateFor("morning", lagos(day, "14:00")), null);
	});

	test(`morning sign-out on ${day}: from 08:00 through the 30-minute grace (14:30)`, () => {
		assert.equal(canSignOutDuty("morning", day, lagos(day, "07:59")), false);
		assert.equal(canSignOutDuty("morning", day, lagos(day, "08:00")), true);
		assert.equal(canSignOutDuty("morning", day, lagos(day, "14:15")), true);
		assert.equal(canSignOutDuty("morning", day, lagos(day, "14:30")), true);
		assert.equal(canSignOutDuty("morning", day, lagos(day, "14:31")), false);
		assert.equal(signOutDutyFor("morning", lagos(day, "14:20")), day);
		assert.equal(signOutDutyFor("morning", lagos(day, "14:31")), null);
		assert.equal(shiftSignOutDeadline("morning", day).toISOString(), lagos(day, "14:30").toISOString());
	});
}

test("morning never opens on a weekday, and a weekday morning can't be signed out of", () => {
	for (const time of ["08:00", "10:00", "13:59"]) {
		assert.equal(dutyDateFor("morning", lagos(WED, time)), null, time);
		assert.equal(activeDutyDate("morning", lagos(WED, time)), null, time);
	}
	assert.equal(canSignOutDuty("morning", WED, lagos(WED, "10:00")), false);
	assert.equal(signOutDutyFor("morning", lagos(WED, "14:10")), null);
	assert.equal(isWithinDuty("morning", WED, lagos(WED, "09:00")), false);
});

test("weekend shifts tile the day: night → morning → afternoon → night, no gap, no overlap", () => {
	const open = (at: Date) => SHIFTS.filter((s) => dutyDateFor(s, at) !== null);
	assert.deepEqual(open(lagos(SAT, "07:59")), ["night"]);
	assert.deepEqual(open(lagos(SAT, "08:00")), ["morning"]);
	assert.deepEqual(open(lagos(SAT, "13:59")), ["morning"]);
	assert.deepEqual(open(lagos(SAT, "14:00")), ["afternoon"]);
	assert.deepEqual(open(lagos(SAT, "19:59")), ["afternoon"]);
	assert.deepEqual(open(lagos(SAT, "20:00")), ["night"]);
	// Every minute of a weekend day has exactly one shift open for sign-in.
	for (let m = 0; m < 24 * 60; m += 1) {
		const at = new Date(lagos(SUN, "00:00").getTime() + m * 60_000);
		assert.equal(open(at).length, 1, at.toISOString());
	}
});

test("next morning opening skips weekdays", () => {
	const next = (date: string, time: string) => nextShiftOpenAfter("morning", lagos(date, time)).toISOString();
	assert.equal(next(WED, "10:00"), lagos(NEXT_SAT, "08:00").toISOString());
	assert.equal(next(FRI, "23:00"), lagos(SAT, "08:00").toISOString());
	assert.equal(next(SAT, "07:00"), lagos(SAT, "08:00").toISOString());
	assert.equal(next(SAT, "15:00"), lagos(SUN, "08:00").toISOString());
	assert.equal(next(SUN, "15:00"), lagos(NEXT_SAT, "08:00").toISOString());
});

test("describeNextOpen names the day when sign-in is more than a day away", () => {
	assert.equal(describeNextOpen("morning", lagos(WED, "10:00")), "on Sat 24 Oct at 08:00");
	assert.equal(describeNextOpen("morning", lagos(SAT, "07:00")), "at 08:00, in 1h 00m");
	assert.equal(describeNextOpen("morning", lagos(SAT, "07:00"), { countdown: false }), "at 08:00");
	assert.equal(describeNextOpen("afternoon", lagos(FRI, "09:00")), "at 12:00, in 3h 00m");
});

test("morning hours and labels", () => {
	assert.equal(shiftHours("morning", SAT), "08:00–14:00");
	assert.equal(shiftStartClock("morning", SAT), "08:00");
	assert.equal(shiftEndClock("morning"), "14:00");
	assert.equal(shiftHoursSummary("morning"), "08:00 → 14:00 on Saturdays and Sundays");
	assert.equal(shiftOpensAt("morning", SUN).toISOString(), lagos(SUN, "08:00").toISOString());
	assert.equal(instantForDuty("morning", SAT, 9 * 60).toISOString(), lagos(SAT, "09:00").toISOString());
	assert.deepEqual(
		SHIFTS.map((s) => `${SHIFT_META[s].article} ${SHIFT_META[s].noun}`),
		["a morning", "an afternoon", "a night"],
	);
	assert.equal(parseShift("morning"), "morning");
});

test("shiftDateOnOrBefore steps back to the last weekend day for mornings", () => {
	assert.equal(shiftDateOnOrBefore("morning", WED), SUN);
	assert.equal(shiftDateOnOrBefore("morning", SAT), SAT);
	assert.equal(shiftDateOnOrBefore("morning", MON), SUN);
	assert.equal(shiftDateOnOrBefore("afternoon", WED), WED);
});

test("register default: an open shift you still owe a sign-out beats the newly open one", () => {
	// Saturday 08:10: whoever worked the night lands on the night tab to sign out.
	assert.equal(defaultShift(lagos(SAT, "08:10"), { night: true }), "night");
	assert.equal(defaultShift(lagos(SAT, "08:10")), "morning");
	// Saturday 14:10: whoever is still in the morning lands on it; others on the afternoon.
	assert.equal(defaultShift(lagos(SAT, "14:10"), { morning: true }), "morning");
	assert.equal(defaultShift(lagos(SAT, "14:10")), "afternoon");
	// Past the morning grace, an unclosed morning no longer pulls the default.
	assert.equal(defaultShift(lagos(SAT, "14:40"), { morning: true }), "afternoon");
	// Weekdays never default to morning.
	assert.equal(defaultShift(lagos(MON, "10:00")), "night");
	assert.equal(defaultShift(lagos(MON, "10:00"), { morning: true }), "night");
});
