import { addDays, formatDuration, type NightDate } from "./nightWindow.ts";
import { formatLagosStamp, type Cell, type ImageModel, type SheetModel } from "./exportAttendance.ts";
import {
	buildEveryDutySheet,
	dutyColumnLabel,
	dutyTotalsOf,
	formatRangeDate,
	slug,
	type DutyRow,
	type DutyTotals,
} from "./dutyTotals.ts";
import { entryMinutes, personName } from "./summary.ts";
import { SHIFTS, type Shift } from "./shifts.ts";
import type { AttendanceEntry, AttendancePerson } from "./types.ts";

/**
 * Weekly schedule: who covered a Monday-to-Sunday week, and with which shift on
 * which day.
 *
 * Pure content model, same split as `dutyTotals.ts`: this decides what the week
 * says, `excel.ts` and `paintSummary.ts` only paint it. A `WeekRow` is a
 * `DutyRow` plus the day grid, so the week's totals come from `dutyTotalsOf`
 * and can never count differently from Duty totals over the same seven days.
 */

/** Short day names, Monday first. */
export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** One-letter tag per shift, for day cells. */
export const SHIFT_TAG: Record<Shift, string> = { morning: "M", afternoon: "A", night: "N" };

export const WEEK_LEGEND = "M = weekend morning (08:00 to 14:00) · A = afternoon · N = night";

export interface WeekRow extends DutyRow {
	/** Every day of the week (all seven keys present), shifts in `SHIFTS` order. */
	byDay: Record<NightDate, Shift[]>;
}

export interface WeekSummary {
	monday: NightDate;
	sunday: NightDate;
	days: NightDate[];
	/** People with at least one duty this week, busiest first. */
	rows: WeekRow[];
	/** People on the roster with no duty this week, by name. */
	idle: AttendancePerson[];
	/** Over `rows`; `people` counts the whole roster (rows + idle). */
	totals: DutyTotals;
	/** Duties per day, same order as `days`. */
	perDay: number[];
}

function utcDay(date: NightDate): number {
	const [y, m, d] = date.split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** The Monday on or before `date`. Pure date-string math: no timezone can move it. */
export function weekStart(date: NightDate): NightDate {
	const back = (utcDay(date) + 6) % 7; // Mon=0 … Sun=6
	return addDays(date, -back);
}

export function weekDays(monday: NightDate): NightDate[] {
	return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** `"21 to 27 Dec 2026"`, `"28 Dec 2026 to 3 Jan 2027"`. */
export function formatWeek(monday: NightDate): string {
	const sunday = addDays(monday, 6);
	const [y1, m1] = monday.split("-");
	const [y2, m2] = sunday.split("-");
	const end = formatRangeDate(sunday);
	if (y1 === y2 && m1 === m2) return `${Number(monday.slice(8))} to ${end}`;
	if (y1 === y2) return `${formatRangeDate(monday).replace(` ${y1}`, "")} to ${end}`;
	return `${formatRangeDate(monday)} to ${end}`;
}

/** `"Mon 21"`, for column headings. */
export function dayHeading(date: NightDate, index: number): string {
	return `${WEEKDAY_SHORT[index]} ${Number(date.slice(8))}`;
}

/** `"M · A"`, or `""` for no duty. `compact` drops the spaces (`"M·A"`) for the narrow image cells. */
export function dayCellText(shifts: Shift[], compact = false): string {
	return shifts.map((s) => SHIFT_TAG[s]).join(compact ? "·" : " · ");
}

/** Image canvas width: 12 columns need more room than the painter's 940px default. */
export const WEEKLY_IMAGE_WIDTH = 1200;

export function summarizeWeek(
	people: AttendancePerson[],
	entries: AttendanceEntry[],
	anyDayInWeek: NightDate,
): WeekSummary {
	const monday = weekStart(anyDayInWeek);
	const days = weekDays(monday);
	const sunday = days[6];
	const dayIndex = new Map(days.map((d, i) => [d, i]));

	const emptyDays = () => Object.fromEntries(days.map((d) => [d, [] as Shift[]])) as Record<NightDate, Shift[]>;
	const byUser = new Map<string, WeekRow>(
		people.map((person) => [
			person.id,
			{
				person,
				byDay: emptyDays(),
				counts: Object.fromEntries(SHIFTS.map((s) => [s, 0])) as Record<Shift, number>,
				total: 0,
				open: 0,
				totalMinutes: 0,
			},
		]),
	);
	const perDay = days.map(() => 0);

	for (const entry of entries) {
		const i = dayIndex.get(entry.nightDate);
		if (i === undefined) continue; // outside this week
		const row = byUser.get(entry.userId);
		if (!row) continue; // no longer on the roster
		row.byDay[entry.nightDate].push(entry.shift);
		row.counts[entry.shift] += 1;
		row.total += 1;
		perDay[i] += 1;
		const minutes = entryMinutes(entry);
		if (minutes === null) row.open += 1;
		else row.totalMinutes += minutes;
	}

	const order = (a: Shift, b: Shift) => SHIFTS.indexOf(a) - SHIFTS.indexOf(b);
	for (const row of byUser.values()) for (const d of days) row.byDay[d].sort(order);

	const byName = (a: AttendancePerson, b: AttendancePerson) => personName(a).localeCompare(personName(b));
	const all = [...byUser.values()];
	const rows = all
		.filter((r) => r.total > 0)
		.sort((a, b) => b.total - a.total || byName(a.person, b.person));
	const idle = all
		.filter((r) => r.total === 0)
		.map((r) => r.person)
		.sort(byName);

	// Totals over every roster row, so `people`/`active` read "5 of 12".
	const totals = dutyTotalsOf(all);
	return { monday, sunday, days, rows, idle, totals, perDay };
}

/** `"No duty this week: Ada, Bola"`, or `null` when everyone worked. */
export function idleLine(idle: AttendancePerson[]): string | null {
	return idle.length ? `No duty this week: ${idle.map(personName).join(", ")}` : null;
}

function fileStem(monday: NightDate, scope: "me" | "all", who: string): string {
	return `weekly-schedule-${monday}-${scope === "all" ? "all-analysts" : slug(who)}`;
}

function whoOf(scope: "me" | "all", people: AttendancePerson[]): string {
	return scope === "all" ? "All analysts" : people[0] ? personName(people[0]) : "Unknown analyst";
}

export function weekTitle(monday: NightDate): string {
	return `Weekly Schedule: ${formatWeek(monday)}`;
}

function dutiesPhrase(n: number): string {
	return `${n} ${n === 1 ? "duty" : "duties"}`;
}

export interface WeeklyInput {
	/** Any date in the week. */
	week: NightDate;
	people: AttendancePerson[];
	/** Entries for (at least) that week; others are ignored. */
	entries: AttendanceEntry[];
	scope: "me" | "all";
	generatedAt: Date;
}

export interface WeeklyExport {
	title: string;
	schedule: SheetModel;
	duties: SheetModel;
	fileName: string;
}

export function buildWeeklyExport(input: WeeklyInput): WeeklyExport {
	const { week, people, entries, scope, generatedAt } = input;
	const w = summarizeWeek(people, entries, week);
	const title = weekTitle(w.monday);
	const who = whoOf(scope, people);

	const aoa: Cell[][] = [
		[title],
		[`Register: ${who}`],
		[`Generated: ${formatLagosStamp(generatedAt.toISOString())} (Africa/Lagos)`],
		[WEEK_LEGEND],
		[],
		["Analyst", ...w.days.map(dayHeading), ...SHIFTS.map(dutyColumnLabel), "Total", "Hours"],
	];
	const headerRow = aoa.length;
	for (const r of w.rows) {
		aoa.push([
			personName(r.person),
			...w.days.map((d) => dayCellText(r.byDay[d])),
			...SHIFTS.map((s) => r.counts[s]),
			r.total,
			formatDuration(r.totalMinutes),
		]);
	}
	if (w.rows.length === 0) aoa.push(["Nobody signed in for a duty this week.", ...w.days.map(() => ""), ...SHIFTS.map(() => ""), "", ""]);
	aoa.push([
		"TOTAL",
		...w.perDay,
		...SHIFTS.map((s) => w.totals.counts[s]),
		w.totals.total,
		formatDuration(w.totals.totalMinutes),
	]);
	const totalsRow = aoa.length;
	const idle = idleLine(w.idle);
	if (idle) aoa.push([], [idle]);

	const weekEntries = entries.filter((e) => e.nightDate >= w.monday && e.nightDate <= w.sunday);
	return {
		title,
		schedule: {
			name: "Weekly schedule",
			widths: [28, ...w.days.map(() => 10), ...SHIFTS.map(() => 16), 9, 11],
			headerRow,
			totalsRow,
			aoa,
		},
		duties: buildEveryDutySheet(title, people, weekEntries, w.monday, w.sunday),
		fileName: `${fileStem(w.monday, scope, who)}.xlsx`,
	};
}

export interface WeeklyImageInput {
	week: NightDate;
	/** `summarizeWeek` output: what the table on screen shows. */
	summary: Pick<WeekSummary, "monday" | "days" | "rows" | "idle" | "totals" | "perDay">;
	scope: "me" | "all";
	generatedAt: Date;
}

/** The week as a picture for a chat: day grid, shift counts, total. Hours stay in the workbook. */
export function buildWeeklyImage(input: WeeklyImageInput): ImageModel {
	const { summary: w, scope, generatedAt } = input;
	const who = scope === "all" ? "All analysts" : w.rows[0] ? personName(w.rows[0].person) : w.idle[0] ? personName(w.idle[0]) : "Unknown analyst";
	const idle = idleLine(w.idle);
	const base =
		scope === "all"
			? `${dutiesPhrase(w.totals.total)} by ${w.totals.active} of ${w.totals.people} analysts`
			: `${who} · ${dutiesPhrase(w.totals.total)}`;
	const subtitle = idle && scope === "all" ? `${base} · ${idle}` : base;
	return {
		title: weekTitle(w.monday),
		subtitle,
		emptyNote: w.rows.length === 0 ? "Nobody signed in for a duty this week." : undefined,
		footer: [WEEK_LEGEND, `Generated ${formatLagosStamp(generatedAt.toISOString())} Africa/Lagos · Audit Toolkit`]
			.filter(Boolean)
			.join(" · "),
		width: WEEKLY_IMAGE_WIDTH,
		// Weights sized for WEEKLY_IMAGE_WIDTH so every heading prints in full.
		columns: [
			{ label: "Analyst", weight: 1.7, align: "left" },
			...w.days.map((d, i) => ({ label: dayHeading(d, i), weight: 0.72, align: "left" as const })),
			...SHIFTS.map((s) => ({
				label: dutyColumnLabel(s),
				weight: s === "morning" ? 1.6 : s === "afternoon" ? 1.05 : 0.75,
				align: "right" as const,
			})),
			{ label: "Total", weight: 0.62, align: "right" },
		],
		rows: w.rows.map((r) => [
			personName(r.person),
			...w.days.map((d) => dayCellText(r.byDay[d], true)),
			...SHIFTS.map((s) => String(r.counts[s])),
			String(r.total),
		]),
		totals: ["TOTAL", ...w.perDay.map(String), ...SHIFTS.map((s) => String(w.totals.counts[s])), String(w.totals.total)],
		fileName: `${fileStem(w.monday, scope, who)}.jpg`,
	};
}
