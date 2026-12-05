/**
 * Duty shifts: morning, afternoon and night.
 *
 * `nightWindow.ts` stays the single owner of the night rules; this module adds
 * the day shifts beside it and gives every caller one shift-aware API, so the
 * browser and the routes keep running the identical rule for all of them.
 *
 *   Morning     Sat-Sun 08:00 → 14:00 only                     (Lagos)
 *   Afternoon   Mon-Fri 12:00 → 20:00   Sat-Sun 14:00 → 20:00
 *   Night       every day 20:00 → 08:00 next morning
 *
 * On a weekend the three shifts tile the day with no gap and no overlap. The
 * morning shift does not run Monday to Friday (`shiftRunsOn`); public holidays
 * on a weekday use weekday hours. Every shift allows the same 30-minute
 * sign-out grace after it closes.
 *
 * Like nights, a day shift is keyed by its Lagos date (`DutyDate`, stored in
 * the `night_date` column). Day shifts never cross midnight, so the key is
 * simply the day it happened.
 */

import {
	SIGN_OUT_GRACE_MINUTES,
	WINDOW_CLOSE_MINUTE,
	WINDOW_OPEN_MINUTE,
	addDays,
	canSignOutAt as nightCanSignOutAt,
	formatCountdown,
	formatLagosTime,
	formatNightLabel,
	instantForNight,
	lagosInstant,
	nextOpenAfter as nightNextOpenAfter,
	nightDateFor,
	signOutDeadline as nightSignOutDeadline,
	signOutNightFor,
	toLagos,
	windowClosesAt as nightClosesAt,
	windowOpensAt as nightOpensAt,
	type NightDate,
} from "./nightWindow.ts";

export type Shift = "morning" | "afternoon" | "night";

/** Same key format as a night: the Lagos date the shift started. */
export type DutyDate = NightDate;

/** In the order they happen through a day: also the register's tab order. */
export const SHIFTS: readonly Shift[] = ["morning", "afternoon", "night"];

export interface ShiftMeta {
	/** "Night" / "Afternoon" */
	label: string;
	/** "night" / "afternoon", for sentences. */
	noun: string;
	/** "Nights" / "Afternoons", for column headers and counts. */
	plural: string;
	/** "tonight" / "this afternoon" / "this morning" */
	current: string;
	/** "a" / "an", for "Add an afternoon". */
	article: "a" | "an";
}

export const SHIFT_META: Record<Shift, ShiftMeta> = {
	morning: { label: "Morning", noun: "morning", plural: "Mornings", current: "this morning", article: "a" },
	afternoon: { label: "Afternoon", noun: "afternoon", plural: "Afternoons", current: "this afternoon", article: "an" },
	night: { label: "Night", noun: "night", plural: "Nights", current: "tonight", article: "a" },
};

/** 12:00 Lagos on Monday-Friday. */
export const AFTERNOON_WEEKDAY_OPEN_MINUTE = 12 * 60;
/** 14:00 Lagos on Saturday and Sunday. */
export const AFTERNOON_WEEKEND_OPEN_MINUTE = 14 * 60;
/** Afternoon duty ends at 20:00 every day, as the night shift begins. */
export const AFTERNOON_CLOSE_MINUTE = 20 * 60;
/** 08:00 Lagos on Saturday and Sunday, as the night shift ends. */
export const MORNING_OPEN_MINUTE = 8 * 60;
/** 14:00 Lagos, as the weekend afternoon begins. */
export const MORNING_CLOSE_MINUTE = 14 * 60;

const MS_PER_MINUTE = 60_000;

export function isShift(raw: unknown): raw is Shift {
	return raw === "night" || raw === "afternoon" || raw === "morning";
}

/** Anything that isn't a known shift reads as night, the original register. */
export function parseShift(raw: unknown): Shift {
	return isShift(raw) ? raw : "night";
}

/** Saturday or Sunday, for a `YYYY-MM-DD` key. */
export function isWeekendDate(date: DutyDate): boolean {
	const [y, m, d] = date.split("-").map(Number);
	const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
	return day === 0 || day === 6;
}

function afternoonOpenMinute(date: DutyDate): number {
	return isWeekendDate(date) ? AFTERNOON_WEEKEND_OPEN_MINUTE : AFTERNOON_WEEKDAY_OPEN_MINUTE;
}

/**
 * Whether a shift exists at all on a date. The morning shift is weekend-only;
 * every other shift runs daily. Every window function below answers "closed"
 * for a shift on a day it does not run.
 */
export function shiftRunsOn(shift: Shift, date: DutyDate): boolean {
	return shift === "morning" ? isWeekendDate(date) : true;
}

/**
 * When sign-in opens for a shift on a date. For a morning on a weekday this is
 * still 08:00 that day (so the value is always defined), but `shiftRunsOn` is
 * false and no window function treats it as open.
 */
export function shiftOpensAt(shift: Shift, date: DutyDate): Date {
	if (shift === "night") return nightOpensAt(date);
	if (shift === "morning") return lagosInstant(date, MORNING_OPEN_MINUTE);
	return lagosInstant(date, afternoonOpenMinute(date));
}

/** When the shift (and its sign-in window) ends. */
export function shiftClosesAt(shift: Shift, date: DutyDate): Date {
	if (shift === "night") return nightClosesAt(date);
	if (shift === "morning") return lagosInstant(date, MORNING_CLOSE_MINUTE);
	return lagosInstant(date, AFTERNOON_CLOSE_MINUTE);
}

/** Last instant a sign-out is accepted. */
export function shiftSignOutDeadline(shift: Shift, date: DutyDate): Date {
	return shift === "night"
		? nightSignOutDeadline(date)
		: new Date(shiftClosesAt(shift, date).getTime() + SIGN_OUT_GRACE_MINUTES * MS_PER_MINUTE);
}

/** The shift date currently open for sign-in, or null when the window is shut. */
export function dutyDateFor(shift: Shift, at: Date): DutyDate | null {
	if (shift === "night") return nightDateFor(at);
	const { date } = toLagos(at);
	if (!shiftRunsOn(shift, date)) return null;
	const t = at.getTime();
	return t >= shiftOpensAt(shift, date).getTime() && t < shiftClosesAt(shift, date).getTime() ? date : null;
}

/** Sign-out is accepted from the moment the shift opens until its grace ends. */
export function canSignOutDuty(shift: Shift, date: DutyDate, at: Date): boolean {
	if (shift === "night") return nightCanSignOutAt(date, at);
	if (!shiftRunsOn(shift, date)) return false;
	const t = at.getTime();
	return t >= shiftOpensAt(shift, date).getTime() && t <= shiftSignOutDeadline(shift, date).getTime();
}

/** Which shift date a sign-out at this instant applies to, grace included. */
export function signOutDutyFor(shift: Shift, at: Date): DutyDate | null {
	if (shift === "night") return signOutNightFor(at);
	const { date } = toLagos(at);
	return canSignOutDuty(shift, date, at) ? date : null;
}

/**
 * The latest date on or before `date` that the shift runs: the date itself for
 * night/afternoon, the most recent Saturday or Sunday for morning.
 */
export function shiftDateOnOrBefore(shift: Shift, date: DutyDate): DutyDate {
	let day = date;
	while (!shiftRunsOn(shift, day)) day = addDays(day, -1);
	return day;
}

/** The next time sign-in opens, from an instant outside the window. */
export function nextShiftOpenAfter(shift: Shift, at: Date): Date {
	if (shift === "night") return nightNextOpenAfter(at);
	const { date } = toLagos(at);
	// Walk forward to the first day the shift runs whose open is still ahead.
	// At most a week for the weekend-only morning shift.
	for (let i = 0; i <= 7; i++) {
		const day = addDays(date, i);
		if (!shiftRunsOn(shift, day)) continue;
		const opens = shiftOpensAt(shift, day);
		if (opens.getTime() > at.getTime()) return opens;
	}
	throw new Error(`No ${shift} shift within a week of ${at.toISOString()}`);
}

/**
 * When sign-in next opens, in words: `"at 12:00, in 3h 05m"` when that's within
 * a day, `"on Sat 6 Dec at 08:00"` when it isn't (a weekend morning seen from a
 * Tuesday, where "in 92h 00m" would be noise).
 */
export function describeNextOpen(shift: Shift, at: Date, { countdown = true } = {}): string {
	const opensAt = nextShiftOpenAfter(shift, at);
	const wait = opensAt.getTime() - at.getTime();
	if (wait >= 24 * 60 * MS_PER_MINUTE) return `on ${formatNightLabel(toLagos(opensAt).date)} at ${formatLagosTime(opensAt)}`;
	return countdown ? `at ${formatLagosTime(opensAt)}, in ${formatCountdown(wait)}` : `at ${formatLagosTime(opensAt)}`;
}

/**
 * The instant a Lagos wall-clock time falls on within a shift. Nights span two
 * dates (see `instantForNight`); an afternoon is always its own date.
 */
export function instantForDuty(shift: Shift, date: DutyDate, minuteOfDay: number): Date {
	return shift === "night" ? instantForNight(date, minuteOfDay) : lagosInstant(date, minuteOfDay);
}

/** True when an instant falls inside a shift, grace included. */
export function isWithinDuty(shift: Shift, date: DutyDate, at: Date): boolean {
	return canSignOutDuty(shift, date, at);
}

const clock = (minute: number) =>
	`${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** `"08:00"` / `"12:00"` / `"14:00"` / `"20:00"`: the standard start time on a date. */
export function shiftStartClock(shift: Shift, date: DutyDate): string {
	if (shift === "night") return clock(WINDOW_OPEN_MINUTE);
	if (shift === "morning") return clock(MORNING_OPEN_MINUTE);
	return clock(afternoonOpenMinute(date));
}

/** `"14:00"` / `"20:00"` / `"08:00"`: the standard end time. */
export function shiftEndClock(shift: Shift): string {
	if (shift === "night") return clock(WINDOW_CLOSE_MINUTE);
	if (shift === "morning") return clock(MORNING_CLOSE_MINUTE);
	return clock(AFTERNOON_CLOSE_MINUTE);
}

/** `"12:00–20:00"` for a date, as shown in hints and errors. */
export function shiftHours(shift: Shift, date: DutyDate): string {
	return `${shiftStartClock(shift, date)}–${shiftEndClock(shift)}`;
}

/** Plain-language hours for both day types, for help text. */
export function shiftHoursSummary(shift: Shift): string {
	if (shift === "night") return `${clock(WINDOW_OPEN_MINUTE)} → ${clock(WINDOW_CLOSE_MINUTE)} every day`;
	if (shift === "morning")
		return `${clock(MORNING_OPEN_MINUTE)} → ${clock(MORNING_CLOSE_MINUTE)} on Saturdays and Sundays`;
	return `${clock(AFTERNOON_WEEKDAY_OPEN_MINUTE)} → ${clock(AFTERNOON_CLOSE_MINUTE)} on weekdays, ${clock(AFTERNOON_WEEKEND_OPEN_MINUTE)} → ${clock(AFTERNOON_CLOSE_MINUTE)} on weekends`;
}

/** Which of the viewer's shifts are signed in and not yet signed out. */
export type OpenShifts = Partial<Record<Shift, boolean>>;

/**
 * Which shift the register should open on:
 *   1. a shift the viewer is still signed in to and can still sign out of
 *      (Saturday 08:10 opens on the night for whoever worked it, not the
 *      morning that just opened);
 *   2. otherwise the day shift whose sign-in is open;
 *   3. otherwise the night.
 */
export function defaultShift(at: Date, open: OpenShifts = {}): Shift {
	for (const shift of SHIFTS) {
		if (open[shift] && signOutDutyFor(shift, at)) return shift;
	}
	for (const shift of ["morning", "afternoon"] as const) {
		if (dutyDateFor(shift, at)) return shift;
	}
	return "night";
}

/** The date the card is about: open for sign-in, or still in sign-out grace. */
export function activeDutyDate(shift: Shift, at: Date): DutyDate | null {
	return dutyDateFor(shift, at) ?? signOutDutyFor(shift, at);
}
