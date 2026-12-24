import { addDays, toLagos, type NightDate } from "../attendance/nightWindow.ts";
import {
	isWeekendDate,
	shiftClosesAt,
	shiftOpensAt,
	shiftRunsOn,
	shiftSignOutDeadline,
	SHIFTS,
	type Shift,
} from "../attendance/shifts.ts";
import { entryMinutes, personName } from "../attendance/summary.ts";
import { formatRangeDate } from "../attendance/dutyTotals.ts";
import { formatWeek, weekStart } from "../attendance/weeklySchedule.ts";
import { buildLeaders, type Leaders } from "./shiftLeaders.ts";
import type { AttendanceEntry, AttendancePerson } from "../attendance/types.ts";

/**
 * Admin analytics for the duty register and user accounts.
 *
 * One pure function turns users + duties + session activity into every number
 * and series the /analytics page shows. Charts read these arrays directly, so a
 * chart can never disagree with its table or KPI. Definitions live in README.md.
 *
 * Rules that matter:
 * - A duty belongs to the date its shift STARTED (`nightDate`), as everywhere.
 * - Hours count signed-out duties only. An open duty is "hours unknown", never 0.
 * - A coverage slot is a (date, shift) that runs that day and has already
 *   opened by `now`. Future slots are never counted as uncovered.
 * - Punctuality (sign-in delay, on time, early sign-out) uses self-recorded
 *   duties only: an admin-entered time is a typed estimate, not a measurement.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AnalyticsPerson extends AttendancePerson {
	role: "admin" | "analyst";
	isActive: boolean;
	mustChangePassword: boolean;
	createdAt: string;
}

export interface UserActivity {
	userId: string;
	/** Latest session still on file. Sessions are deleted on logout/password change. */
	lastSignInAt: string | null;
	activeSessions: number;
	/** Monday (Lagos) -> sign-ins that week, within the range. */
	signInsByWeek: Record<NightDate, number>;
}

export interface AnalyticsInput {
	from: NightDate;
	to: NightDate;
	/** The instant "now" (ISO). Decides which slots have happened and what is overdue. */
	now: string;
	people: AnalyticsPerson[];
	/** Duties in [from, to]; anything outside is ignored. */
	entries: AttendanceEntry[];
	activity: UserActivity[];
}

export type ShiftCounts = Record<Shift, number>;

export interface Bucket {
	label: string;
	count: number;
}

export interface ShiftStats {
	shift: Shift;
	duties: number;
	minutes: number;
	signedOut: number;
	/** Past the sign-out deadline with no sign-out. */
	neverSignedOut: number;
	/** Still inside the sign-out window. */
	inProgress: number;
	slots: number;
	covered: number;
	doubled: number;
	coverage: number | null;
	avgMinutes: number | null;
	medianMinutes: number | null;
	minMinutes: number | null;
	maxMinutes: number | null;
	/** Scheduled length range for this shift (afternoon is 8h weekdays, 6h weekends). */
	scheduledMinutes: { min: number; max: number };
	/** Average worked / scheduled, over signed-out duties. */
	avgOfScheduled: number | null;
	duration: Bucket[];
	delay: Bucket[];
	onTime: number;
	delayMeasured: number;
	earlySignOuts: number;
}

export interface SeriesPoint extends ShiftCounts {
	key: string;
	label: string;
	total: number;
}

export interface HoursPoint extends ShiftCounts {
	key: string;
	label: string;
	/** The part of this week/month that falls inside the range. */
	start: NightDate;
	end: NightDate;
	partial: boolean;
	/** All shifts, minutes. Shift keys hold minutes too. */
	total: number;
}

export interface PersonStats {
	id: string;
	name: string;
	email: string;
	role: "admin" | "analyst";
	isActive: boolean;
	counts: ShiftCounts;
	total: number;
	/** Signed-out minutes. */
	minutes: number;
	minutesByShift: ShiftCounts;
	avgMinutesByShift: Record<Shift, number | null>;
	neverSignedOut: number;
	share: number | null;
	weekend: number;
	weekday: number;
	nightsShare: number | null;
	onTime: number;
	delayMeasured: number;
	onTimeRate: number | null;
	medianDelay: number | null;
	earlySignOuts: number;
	lastDuty: NightDate | null;
	daysSince: number | null;
	longestGap: number;
	streak: number;
	/** Active analyst with no duty in the last 14 days of the range. */
	inactive: boolean;
	minutesByWeek: Record<string, number>;
	minutesByMonth: Record<string, number>;
}

export interface CoverageSlot {
	date: NightDate;
	shift: Shift;
	count: number;
}

export interface CoverageWeek {
	key: NightDate;
	label: string;
	slots: number;
	covered: number;
	coverage: number | null;
}

export interface DayOfWeekRow {
	day: string;
	counts: ShiftCounts;
	slots: ShiftCounts;
	avg: Record<Shift, number | null>;
}

export interface DutyRecord {
	id: string;
	date: NightDate;
	shift: Shift;
	userId: string;
	name: string;
	signedInAt: string;
	signedOutAt: string | null;
	minutes: number | null;
	/** Minutes after the shift opened (negative = early); self-recorded only. */
	delay: number | null;
	status: "signed-out" | "in-progress" | "never-signed-out";
	source: "self" | "admin";
	recordedBy: string | null;
	note: string | null;
}

export interface AccountUser {
	id: string;
	name: string;
	email: string;
	role: "admin" | "analyst";
	isActive: boolean;
	mustChangePassword: boolean;
	createdAt: string;
	lastSignInAt: string | null;
	activeSessions: number;
	signInsInRange: number;
	dutiesInRange: number;
	minutesInRange: number;
}

export interface DutyAnalytics {
	range: { from: NightDate; to: NightDate; today: NightDate; days: number; lastCountedDay: NightDate };
	kpis: {
		duties: number;
		minutes: number;
		signedOut: number;
		avgMinutes: number | null;
		slots: number;
		covered: number;
		uncovered: number;
		doubled: number;
		coverage: number | null;
		team: number;
		activeAnalysts: number;
		onTimeRate: number | null;
		medianDelay: number | null;
		neverSignedOut: number;
		inProgress: number;
		adminRecorded: number;
		adminShare: number | null;
	};
	shifts: ShiftStats[];
	volume: { bucket: "day" | "week"; points: SeriesPoint[] };
	hoursByWeek: HoursPoint[];
	hoursByMonth: HoursPoint[];
	people: PersonStats[];
	/** Who did each shift (and most duties, hours, weekends, on-time) the most. */
	leaders: Leaders;
	fairness: {
		mean: number;
		spread: number;
		cv: number;
		busiest: { name: string; total: number } | null;
		lightest: { name: string; total: number } | null;
	};
	coverage: { slots: CoverageSlot[]; weeks: CoverageWeek[]; uncovered: CoverageSlot[] };
	dayOfWeek: DayOfWeekRow[];
	mix: { weekend: number; weekday: number };
	quality: {
		byRecorder: { id: string; name: string; count: number }[];
		withNotes: number;
		overdue: DutyRecord[];
	};
	duties: DutyRecord[];
	accounts: {
		total: number;
		active: number;
		revoked: number;
		admins: number;
		analysts: number;
		pendingPassword: number;
		neverSignedIn: number;
		createdByMonth: { key: string; label: string; count: number }[];
		signInsByWeek: { key: NightDate; label: string; count: number }[];
		users: AccountUser[];
	};
}

// ---------------------------------------------------------------------------
// Constants and small helpers
// ---------------------------------------------------------------------------

/** A sign-in within this many minutes of the shift opening is on time. */
export const ON_TIME_MINUTES = 15;
/** An active analyst with no duty for this many days is flagged. */
export const INACTIVE_DAYS = 14;
/** Ranges up to this many days chart per day; longer ranges chart per week. */
export const DAILY_BUCKET_MAX_DAYS = 31;

export const DELAY_BUCKETS = ["Early", "0–15 min", "15–30 min", "30–60 min", "60+ min"] as const;
export const DURATION_BUCKETS = ["< 2h", "2–4h", "4–6h", "6–8h", "8–10h", "10–12h", "12h +"] as const;
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const zero = (): ShiftCounts => ({ morning: 0, afternoon: 0, night: 0 });

function delayBucket(minutes: number): number {
	if (minutes < 0) return 0;
	if (minutes < 15) return 1;
	if (minutes < 30) return 2;
	if (minutes < 60) return 3;
	return 4;
}

function durationBucket(minutes: number): number {
	const h = minutes / 60;
	if (h < 2) return 0;
	if (h < 4) return 1;
	if (h < 6) return 2;
	if (h < 8) return 3;
	if (h < 10) return 4;
	if (h < 12) return 5;
	return 6;
}

export function median(values: number[]): number | null {
	if (values.length === 0) return null;
	const s = [...values].sort((a, b) => a - b);
	const mid = Math.floor(s.length / 2);
	return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function ratio(n: number, d: number): number | null {
	return d > 0 ? n / d : null;
}

/** Whole days from `a` to `b` (b - a), by date string. */
export function daysBetween(a: NightDate, b: NightDate): number {
	const ms = (d: string) => {
		const [y, m, day] = d.split("-").map(Number);
		return Date.UTC(y, m - 1, day);
	};
	return Math.round((ms(b) - ms(a)) / 86_400_000);
}

function weekdayIndex(date: NightDate): number {
	const [y, m, d] = date.split("-").map(Number);
	return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Mon=0
}

function monthKey(date: NightDate): string {
	return date.slice(0, 7);
}

export function monthLabel(key: string): string {
	const [y, m] = key.split("-").map(Number);
	return `${MONTHS[m - 1]} ${y}`;
}

function shortDay(date: NightDate): string {
	const [, m, d] = date.split("-").map(Number);
	return `${d} ${MONTHS[m - 1]}`;
}

function datesBetween(from: NightDate, to: NightDate): NightDate[] {
	const out: NightDate[] = [];
	for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
	return out;
}

/** Scheduled minutes for a shift on a date. */
function scheduled(shift: Shift, date: NightDate): number {
	return Math.round((shiftClosesAt(shift, date).getTime() - shiftOpensAt(shift, date).getTime()) / 60_000);
}

/** Reference week (any Mon-Sun) for the scheduled-length range of each shift. */
const REF_DAYS = datesBetween("2026-12-21", "2026-12-27");
function scheduledRange(shift: Shift): { min: number; max: number } {
	const lens = REF_DAYS.filter((d) => shiftRunsOn(shift, d)).map((d) => scheduled(shift, d));
	return { min: Math.min(...lens), max: Math.max(...lens) };
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

export function buildDutyAnalytics(input: AnalyticsInput): DutyAnalytics {
	const { from, to, people, activity } = input;
	const now = new Date(input.now);
	const today = toLagos(now).date;
	const lastCountedDay = to < today ? to : today;
	const allDates = datesBetween(from, to);
	const pastDates = from <= lastCountedDay ? datesBetween(from, lastCountedDay) : [];
	const nameById = new Map(people.map((p) => [p.id, personName(p)]));
	const entries = input.entries.filter((e) => e.nightDate >= from && e.nightDate <= to);

	// ---- Duty records: one place decides minutes, delay and status.
	const duties: DutyRecord[] = entries
		.map((e) => {
			const minutes = entryMinutes(e);
			const overdue = shiftSignOutDeadline(e.shift, e.nightDate).getTime() < now.getTime();
			const status: DutyRecord["status"] = e.signedOutAt ? "signed-out" : overdue ? "never-signed-out" : "in-progress";
			const delay =
				e.source === "self"
					? Math.round((new Date(e.signedInAt).getTime() - shiftOpensAt(e.shift, e.nightDate).getTime()) / 60_000)
					: null;
			return {
				id: e.id,
				date: e.nightDate,
				shift: e.shift,
				userId: e.userId,
				name: nameById.get(e.userId) ?? "Unknown analyst",
				signedInAt: e.signedInAt,
				signedOutAt: e.signedOutAt,
				minutes,
				delay,
				status,
				source: e.source,
				recordedBy: e.recordedBy,
				note: e.note,
			};
		})
		.sort((a, b) => b.date.localeCompare(a.date) || SHIFTS.indexOf(a.shift) - SHIFTS.indexOf(b.shift) || a.name.localeCompare(b.name));

	// ---- Coverage slots (past only).
	const slotCount = new Map<string, number>();
	for (const d of entries) slotCount.set(`${d.nightDate}|${d.shift}`, (slotCount.get(`${d.nightDate}|${d.shift}`) ?? 0) + 1);
	const slots: CoverageSlot[] = [];
	for (const date of pastDates) {
		for (const shift of SHIFTS) {
			if (!shiftRunsOn(shift, date)) continue;
			if (shiftOpensAt(shift, date).getTime() > now.getTime()) continue;
			slots.push({ date, shift, count: slotCount.get(`${date}|${shift}`) ?? 0 });
		}
	}
	const uncovered = slots.filter((s) => s.count === 0);

	const weekMap = new Map<NightDate, CoverageWeek>();
	for (const s of slots) {
		const key = weekStart(s.date);
		const w = weekMap.get(key) ?? { key, label: formatWeek(key), slots: 0, covered: 0, coverage: null };
		w.slots += 1;
		if (s.count > 0) w.covered += 1;
		weekMap.set(key, w);
	}
	const coverageWeeks = [...weekMap.values()]
		.sort((a, b) => a.key.localeCompare(b.key))
		.map((w) => ({ ...w, coverage: ratio(w.covered, w.slots) }));

	// ---- Per shift.
	const shifts: ShiftStats[] = SHIFTS.map((shift) => {
		const mine = duties.filter((d) => d.shift === shift);
		const worked = mine.filter((d) => d.minutes !== null).map((d) => d.minutes as number);
		const myslots = slots.filter((s) => s.shift === shift);
		const sched = mine.filter((d) => d.minutes !== null).map((d) => scheduled(shift, d.date));
		const duration = DURATION_BUCKETS.map((label) => ({ label, count: 0 }));
		for (const m of worked) duration[durationBucket(m)].count += 1;
		const delay = DELAY_BUCKETS.map((label) => ({ label, count: 0 }));
		const delays = mine.filter((d) => d.delay !== null).map((d) => d.delay as number);
		for (const m of delays) delay[delayBucket(m)].count += 1;
		const early = mine.filter(
			(d) => d.source === "self" && d.signedOutAt && new Date(d.signedOutAt).getTime() < shiftClosesAt(shift, d.date).getTime(),
		).length;
		const minutes = worked.reduce((n, m) => n + m, 0);
		const schedTotal = sched.reduce((n, m) => n + m, 0);
		return {
			shift,
			duties: mine.length,
			minutes,
			signedOut: worked.length,
			neverSignedOut: mine.filter((d) => d.status === "never-signed-out").length,
			inProgress: mine.filter((d) => d.status === "in-progress").length,
			slots: myslots.length,
			covered: myslots.filter((s) => s.count > 0).length,
			doubled: myslots.filter((s) => s.count > 1).length,
			coverage: ratio(myslots.filter((s) => s.count > 0).length, myslots.length),
			avgMinutes: worked.length ? Math.round(minutes / worked.length) : null,
			medianMinutes: median(worked),
			minMinutes: worked.length ? Math.min(...worked) : null,
			maxMinutes: worked.length ? Math.max(...worked) : null,
			scheduledMinutes: scheduledRange(shift),
			avgOfScheduled: ratio(minutes, schedTotal),
			duration,
			delay,
			onTime: delays.filter((m) => m <= ON_TIME_MINUTES).length,
			delayMeasured: delays.length,
			earlySignOuts: early,
		};
	});

	// ---- Volume series.
	const bucket: "day" | "week" = allDates.length <= DAILY_BUCKET_MAX_DAYS ? "day" : "week";
	const keyOf = (date: NightDate) => (bucket === "day" ? date : weekStart(date));
	const volumeMap = new Map<string, SeriesPoint>();
	for (const date of allDates) {
		const key = keyOf(date);
		if (!volumeMap.has(key)) {
			const label = bucket === "day" ? `${WEEKDAYS[weekdayIndex(date)]} ${shortDay(date)}` : shortDay(key < from ? from : key);
			volumeMap.set(key, { key, label, ...zero(), total: 0 });
		}
	}
	for (const d of duties) {
		const p = volumeMap.get(keyOf(d.date));
		if (!p) continue;
		p[d.shift] += 1;
		p.total += 1;
	}

	// ---- Hours per week and per month (clipped to the range).
	const hoursSeries = (keyFn: (d: NightDate) => string, labelFn: (key: string, start: NightDate, end: NightDate) => string, fullLen: (key: string) => number) => {
		const map = new Map<string, HoursPoint>();
		for (const date of allDates) {
			const key = keyFn(date);
			const p = map.get(key);
			if (p) p.end = date;
			else map.set(key, { key, label: "", start: date, end: date, partial: false, ...zero(), total: 0 });
		}
		for (const d of duties) {
			if (d.minutes === null) continue;
			const p = map.get(keyFn(d.date));
			if (!p) continue;
			p[d.shift] += d.minutes;
			p.total += d.minutes;
		}
		return [...map.values()].map((p) => {
			const days = daysBetween(p.start, p.end) + 1;
			return { ...p, partial: days < fullLen(p.key), label: labelFn(p.key, p.start, p.end) };
		});
	};
	const hoursByWeek = hoursSeries(
		weekStart,
		(_k, start, end) => (start === end ? shortDay(start) : `${shortDay(start)} to ${shortDay(end)}`),
		() => 7,
	);
	const hoursByMonth = hoursSeries(
		monthKey,
		(key) => monthLabel(key),
		(key) => {
			const [y, m] = key.split("-").map(Number);
			return new Date(Date.UTC(y, m, 0)).getUTCDate();
		},
	);

	// ---- Per person.
	const byUser = new Map<string, DutyRecord[]>();
	for (const d of duties) {
		const list = byUser.get(d.userId) ?? [];
		list.push(d);
		byUser.set(d.userId, list);
	}
	const totalDuties = duties.length;
	const teamIds = new Set(people.filter((p) => (p.isActive && p.role === "analyst") || byUser.has(p.id)).map((p) => p.id));

	const personStats: PersonStats[] = people
		.filter((p) => teamIds.has(p.id))
		.map((p) => {
			const mine = byUser.get(p.id) ?? [];
			const counts = zero();
			const minutesByShift = zero();
			const signedOutByShift = zero();
			const minutesByWeek: Record<string, number> = {};
			const minutesByMonth: Record<string, number> = {};
			let weekend = 0;
			for (const d of mine) {
				counts[d.shift] += 1;
				if (isWeekendDate(d.date)) weekend += 1;
				if (d.minutes !== null) {
					minutesByShift[d.shift] += d.minutes;
					signedOutByShift[d.shift] += 1;
					const wk = weekStart(d.date);
					const mo = monthKey(d.date);
					minutesByWeek[wk] = (minutesByWeek[wk] ?? 0) + d.minutes;
					minutesByMonth[mo] = (minutesByMonth[mo] ?? 0) + d.minutes;
				}
			}
			const total = mine.length;
			const minutes = SHIFTS.reduce((n, s) => n + minutesByShift[s], 0);
			const delays = mine.filter((d) => d.delay !== null).map((d) => d.delay as number);
			const onTime = delays.filter((m) => m <= ON_TIME_MINUTES).length;
			const early = mine.filter(
				(d) => d.source === "self" && d.signedOutAt && new Date(d.signedOutAt).getTime() < shiftClosesAt(d.shift, d.date).getTime(),
			).length;

			// Recency over [from, lastCountedDay].
			const dutyDays = [...new Set(mine.map((d) => d.date))].filter((d) => d <= lastCountedDay).sort();
			const lastDuty = dutyDays.at(-1) ?? null;
			const daysSince = lastDuty ? daysBetween(lastDuty, lastCountedDay) : null;
			let longestGap = 0;
			if (pastDates.length) {
				let prev = addDays(from, -1);
				for (const d of [...dutyDays, addDays(lastCountedDay, 1)]) {
					longestGap = Math.max(longestGap, daysBetween(prev, d) - 1);
					prev = d;
				}
			}
			let streak = 0;
			if (lastDuty && daysSince !== null && daysSince <= 1) {
				const set = new Set(dutyDays);
				for (let d = lastDuty; set.has(d); d = addDays(d, -1)) streak += 1;
			}
			const window = Math.min(INACTIVE_DAYS, pastDates.length);
			const inactive =
				p.isActive && p.role === "analyst" && pastDates.length >= INACTIVE_DAYS && (daysSince === null || daysSince >= window);

			return {
				id: p.id,
				name: personName(p),
				email: p.email,
				role: p.role,
				isActive: p.isActive,
				counts,
				total,
				minutes,
				minutesByShift,
				avgMinutesByShift: Object.fromEntries(
					SHIFTS.map((s) => [s, signedOutByShift[s] ? Math.round(minutesByShift[s] / signedOutByShift[s]) : null]),
				) as Record<Shift, number | null>,
				neverSignedOut: mine.filter((d) => d.status === "never-signed-out").length,
				share: ratio(total, totalDuties),
				weekend,
				weekday: total - weekend,
				nightsShare: ratio(counts.night, total),
				onTime,
				delayMeasured: delays.length,
				onTimeRate: ratio(onTime, delays.length),
				medianDelay: median(delays),
				earlySignOuts: early,
				lastDuty,
				daysSince,
				longestGap,
				streak,
				inactive,
				minutesByWeek,
				minutesByMonth,
			};
		})
		.sort((a, b) => b.total - a.total || b.minutes - a.minutes || a.name.localeCompare(b.name));

	// ---- Fairness over the team.
	const totals = personStats.map((p) => p.total);
	const mean = totals.length ? totals.reduce((n, t) => n + t, 0) / totals.length : 0;
	const variance = totals.length ? totals.reduce((n, t) => n + (t - mean) ** 2, 0) / totals.length : 0;
	const busiest = personStats[0] ?? null;
	const lightest = personStats.at(-1) ?? null;

	// ---- Day of week x shift.
	const dayOfWeek: DayOfWeekRow[] = WEEKDAYS.map((day) => ({ day, counts: zero(), slots: zero(), avg: { morning: null, afternoon: null, night: null } }));
	for (const s of slots) dayOfWeek[weekdayIndex(s.date)].slots[s.shift] += 1;
	for (const d of duties) dayOfWeek[weekdayIndex(d.date)].counts[d.shift] += 1;
	for (const row of dayOfWeek) {
		for (const s of SHIFTS) {
			const v = ratio(row.counts[s], row.slots[s]);
			row.avg[s] = v === null ? null : Math.round(v * 100) / 100;
		}
	}

	// ---- Quality.
	const recorderCount = new Map<string, number>();
	for (const d of duties) {
		if (d.source !== "admin") continue;
		const k = d.recordedBy ?? "unknown";
		recorderCount.set(k, (recorderCount.get(k) ?? 0) + 1);
	}
	const byRecorder = [...recorderCount.entries()]
		.map(([id, count]) => ({ id, name: id === "unknown" ? "Unknown admin" : (nameById.get(id) ?? "Removed user"), count }))
		.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

	// ---- Accounts.
	const activityById = new Map(activity.map((a) => [a.userId, a]));
	const created = new Map<string, number>();
	for (const p of people) {
		const k = toLagos(new Date(p.createdAt)).date.slice(0, 7);
		created.set(k, (created.get(k) ?? 0) + 1);
	}
	const createdByMonth = [...created.entries()]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([key, count]) => ({ key, label: monthLabel(key), count }));
	const signInWeeks = new Map<NightDate, number>();
	for (const date of allDates) signInWeeks.set(weekStart(date), 0);
	for (const a of activity) {
		for (const [wk, n] of Object.entries(a.signInsByWeek)) {
			if (signInWeeks.has(wk)) signInWeeks.set(wk, (signInWeeks.get(wk) ?? 0) + n);
		}
	}
	const users: AccountUser[] = people
		.map((p) => {
			const a = activityById.get(p.id);
			const mine = byUser.get(p.id) ?? [];
			return {
				id: p.id,
				name: personName(p),
				email: p.email,
				role: p.role,
				isActive: p.isActive,
				mustChangePassword: p.mustChangePassword,
				createdAt: p.createdAt,
				lastSignInAt: a?.lastSignInAt ?? null,
				activeSessions: a?.activeSessions ?? 0,
				signInsInRange: a ? Object.values(a.signInsByWeek).reduce((n, v) => n + v, 0) : 0,
				dutiesInRange: mine.length,
				minutesInRange: mine.reduce((n, d) => n + (d.minutes ?? 0), 0),
			};
		})
		.sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name));

	// ---- KPIs.
	const signedOut = duties.filter((d) => d.minutes !== null);
	const minutesTotal = signedOut.reduce((n, d) => n + (d.minutes as number), 0);
	const allDelays = duties.filter((d) => d.delay !== null).map((d) => d.delay as number);
	const adminRecorded = duties.filter((d) => d.source === "admin").length;

	return {
		range: { from, to, today, days: allDates.length, lastCountedDay },
		kpis: {
			duties: totalDuties,
			minutes: minutesTotal,
			signedOut: signedOut.length,
			avgMinutes: signedOut.length ? Math.round(minutesTotal / signedOut.length) : null,
			slots: slots.length,
			covered: slots.length - uncovered.length,
			uncovered: uncovered.length,
			doubled: slots.filter((s) => s.count > 1).length,
			coverage: ratio(slots.length - uncovered.length, slots.length),
			team: personStats.length,
			activeAnalysts: personStats.filter((p) => p.total > 0).length,
			onTimeRate: ratio(allDelays.filter((m) => m <= ON_TIME_MINUTES).length, allDelays.length),
			medianDelay: median(allDelays),
			neverSignedOut: duties.filter((d) => d.status === "never-signed-out").length,
			inProgress: duties.filter((d) => d.status === "in-progress").length,
			adminRecorded,
			adminShare: ratio(adminRecorded, totalDuties),
		},
		shifts,
		volume: { bucket, points: [...volumeMap.values()] },
		hoursByWeek,
		hoursByMonth,
		people: personStats,
		leaders: buildLeaders(personStats),
		fairness: {
			mean: Math.round(mean * 100) / 100,
			spread: totals.length ? Math.max(...totals) - Math.min(...totals) : 0,
			cv: mean > 0 ? Math.round((Math.sqrt(variance) / mean) * 1000) / 1000 : 0,
			busiest: busiest ? { name: busiest.name, total: busiest.total } : null,
			lightest: lightest ? { name: lightest.name, total: lightest.total } : null,
		},
		coverage: { slots, weeks: coverageWeeks, uncovered },
		dayOfWeek,
		mix: { weekend: duties.filter((d) => isWeekendDate(d.date)).length, weekday: duties.filter((d) => !isWeekendDate(d.date)).length },
		quality: {
			byRecorder,
			withNotes: duties.filter((d) => d.note && d.note.trim()).length,
			overdue: duties.filter((d) => d.status === "never-signed-out"),
		},
		duties,
		accounts: {
			total: people.length,
			active: people.filter((p) => p.isActive).length,
			revoked: people.filter((p) => !p.isActive).length,
			admins: people.filter((p) => p.role === "admin").length,
			analysts: people.filter((p) => p.role === "analyst").length,
			pendingPassword: people.filter((p) => p.isActive && p.mustChangePassword).length,
			neverSignedIn: users.filter((u) => u.isActive && !u.lastSignInAt).length,
			createdByMonth,
			signInsByWeek: [...signInWeeks.entries()]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([key, count]) => ({ key, label: shortDay(key < from ? from : key), count })),
			users,
		},
	};
}

/** `"21 Dec 2026"`, re-exported for the page header. */
export { formatRangeDate };
