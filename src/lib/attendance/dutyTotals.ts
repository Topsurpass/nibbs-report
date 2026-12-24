import { formatDuration, formatNightLabel, type NightDate } from "./nightWindow.ts";
import { formatLagosStamp, type Cell, type ImageModel, type SheetModel } from "./exportAttendance.ts";
import { entryMinutes, personName, sortEntries } from "./summary.ts";
import { SHIFT_META, SHIFTS, type Shift } from "./shifts.ts";
import type { AttendanceEntry, AttendancePerson } from "./types.ts";

/**
 * Duty totals: every shift counted per analyst over a date range.
 *
 * Pure content model, the same split as `exportAttendance.ts`: this decides what
 * the report says (and is fully unit-tested), `excel.ts` only paints it. The
 * on-screen table and the downloaded workbook both read `summarizeDuties`, so
 * they cannot disagree about who did how many.
 */

export interface DutyRow {
	person: AttendancePerson;
	/** Duties signed in for, per shift. */
	counts: Record<Shift, number>;
	/** All shifts together. */
	total: number;
	/** Signed in but never signed out: a duty, but hours unknown. */
	open: number;
	/** Summed over signed-out duties only, like every other register total. */
	totalMinutes: number;
}

export interface DutyTotals {
	/** Everyone on the roster for this scope. */
	people: number;
	/** People with at least one duty. */
	active: number;
	counts: Record<Shift, number>;
	total: number;
	open: number;
	totalMinutes: number;
}

function zeroCounts(): Record<Shift, number> {
	return Object.fromEntries(SHIFTS.map((s) => [s, 0])) as Record<Shift, number>;
}

/** Column heading for a shift's count. Morning only exists at weekends, so it says so. */
export function dutyColumnLabel(shift: Shift): string {
	return shift === "morning" ? "Weekend mornings" : SHIFT_META[shift].plural;
}

/**
 * One row per person, including people with zero duties: a name with 0 is the
 * answer to "who has not done a duty yet". Busiest first, then by name.
 */
export function summarizeDuties(people: AttendancePerson[], entries: AttendanceEntry[]): DutyRow[] {
	const byUser = new Map<string, DutyRow>(
		people.map((person) => [person.id, { person, counts: zeroCounts(), total: 0, open: 0, totalMinutes: 0 }]),
	);
	for (const entry of entries) {
		const row = byUser.get(entry.userId);
		// An entry for someone no longer on the roster has no row to land on.
		if (!row) continue;
		row.counts[entry.shift] += 1;
		row.total += 1;
		const minutes = entryMinutes(entry);
		if (minutes === null) row.open += 1;
		else row.totalMinutes += minutes;
	}
	return [...byUser.values()].sort(
		(a, b) => b.total - a.total || personName(a.person).localeCompare(personName(b.person)),
	);
}

export function dutyTotalsOf(rows: DutyRow[]): DutyTotals {
	const acc: DutyTotals = { people: 0, active: 0, counts: zeroCounts(), total: 0, open: 0, totalMinutes: 0 };
	for (const r of rows) {
		acc.people += 1;
		if (r.total > 0) acc.active += 1;
		for (const s of SHIFTS) acc.counts[s] += r.counts[s];
		acc.total += r.total;
		acc.open += r.open;
		acc.totalMinutes += r.totalMinutes;
	}
	return acc;
}

/** `"1 Dec 2026"`, built from the date string so no timezone can shift it. */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function formatRangeDate(date: NightDate): string {
	const [y, m, d] = date.split("-").map(Number);
	return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function formatRange(from: NightDate, to: NightDate): string {
	return from === to ? formatRangeDate(from) : `${formatRangeDate(from)} to ${formatRangeDate(to)}`;
}

export function slug(text: string): string {
	return (
		text
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40) || "user"
	);
}

/** `duty-totals-2026-12-01-to-2026-12-31-all-analysts`: shared by the xlsx and the JPEG. */
function fileStem(from: NightDate, to: NightDate, scope: "me" | "all", who: string): string {
	return `duty-totals-${from}-to-${to}-${scope === "all" ? "all-analysts" : slug(who)}`;
}

/**
 * "Every duty" sheet: one line per duty in the range, oldest first. Shared by the
 * duty-totals and weekly-schedule workbooks so both list duties the same way.
 */
export function buildEveryDutySheet(
	title: string,
	people: AttendancePerson[],
	entries: AttendanceEntry[],
	from: NightDate,
	to: NightDate,
): SheetModel {
	const nameById = new Map(people.map((p) => [p.id, personName(p)]));
	const aoa: Cell[][] = [[`${title} — every duty`], [], ["Date", "Shift", "Analyst", "Signed in", "Signed out", "Hours", "Source", "Note"]];
	const headerRow = aoa.length;
	for (const e of sortEntries(entries)) {
		aoa.push([
			`${e.nightDate} (${formatNightLabel(e.nightDate)})`,
			SHIFT_META[e.shift].label,
			nameById.get(e.userId) ?? "Unknown analyst",
			formatLagosStamp(e.signedInAt),
			formatLagosStamp(e.signedOutAt),
			formatDuration(entryMinutes(e)),
			e.source === "admin" ? "Added by admin" : "Self",
			e.note ?? "",
		]);
	}
	if (entries.length === 0) aoa.push([`No duties recorded from ${formatRange(from, to)}.`]);
	return { name: "Every duty", widths: [24, 12, 28, 20, 20, 10, 16, 40], headerRow, aoa };
}

export interface DutyTotalsInput {
	from: NightDate;
	to: NightDate;
	people: AttendancePerson[];
	/** Every shift's entries in the range. */
	entries: AttendanceEntry[];
	scope: "me" | "all";
	generatedAt: Date;
}

export interface DutyTotalsExport {
	title: string;
	totals: SheetModel;
	duties: SheetModel;
	fileName: string;
}

export function buildDutyTotalsExport(input: DutyTotalsInput): DutyTotalsExport {
	const { from, to, people, entries, scope, generatedAt } = input;
	const rows = summarizeDuties(people, entries);
	const totals = dutyTotalsOf(rows);
	const who = scope === "all" ? "All analysts" : people[0] ? personName(people[0]) : "Unknown analyst";
	const title = `Duty Totals — ${formatRange(from, to)}`;
	const shiftCols = SHIFTS.map(dutyColumnLabel);

	// ---- Totals sheet ----
	const totalsAoa: Cell[][] = [
		[title],
		[`Register: ${who}`],
		[`Generated: ${formatLagosStamp(generatedAt.toISOString())} (Africa/Lagos)`],
		[],
		["Analyst", "Email", ...shiftCols, "Total duties", "Still open", "Total hours"],
	];
	const totalsHeaderRow = totalsAoa.length;
	for (const r of rows) {
		totalsAoa.push([
			personName(r.person),
			r.person.email,
			...SHIFTS.map((s) => r.counts[s]),
			r.total,
			r.open,
			formatDuration(r.totalMinutes),
		]);
	}
	if (rows.length === 0) {
		totalsAoa.push(["No analysts to show.", "", ...SHIFTS.map(() => ""), "", "", ""]);
	}
	totalsAoa.push([
		"TOTAL",
		`${totals.active} of ${totals.people} did a duty`,
		...SHIFTS.map((s) => totals.counts[s]),
		totals.total,
		totals.open,
		formatDuration(totals.totalMinutes),
	]);

	const duties = buildEveryDutySheet(title, people, entries, from, to);

	return {
		title,
		totals: {
			name: "Duty totals",
			widths: [28, 32, ...SHIFTS.map(() => 16), 13, 11, 13],
			headerRow: totalsHeaderRow,
			totalsRow: totalsAoa.length,
			aoa: totalsAoa,
		},
		duties,
		fileName: `${fileStem(from, to, scope, who)}.xlsx`,
	};
}

// ---------------------------------------------------------------------------
// JPEG
// ---------------------------------------------------------------------------

export interface DutyTotalsImageInput {
	from: NightDate;
	to: NightDate;
	/** `summarizeDuties` output: the same rows the table and the workbook show. */
	rows: DutyRow[];
	scope: "me" | "all";
	generatedAt: Date;
}

/**
 * The duty totals as a picture for pasting into a chat: name, one count per
 * shift, total duties, total hours. Lists the same people as the workbook
 * (everyone, zeros included) so the two files never disagree about who is on
 * them; the "still open" breakdown and emails stay in the workbook.
 */
export function buildDutyTotalsImage(input: DutyTotalsImageInput): ImageModel {
	const { from, to, rows, scope, generatedAt } = input;
	const totals = dutyTotalsOf(rows);
	const who = scope === "all" ? "All analysts" : rows[0] ? personName(rows[0].person) : "Unknown analyst";
	const duties = `${totals.total} ${totals.total === 1 ? "duty" : "duties"}`;
	return {
		title: `Duty Totals — ${formatRange(from, to)}`,
		subtitle: scope === "all" ? `${duties} by ${totals.active} of ${totals.people} analysts` : `${who} · ${duties}`,
		emptyNote: rows.length === 0 ? "No analysts to show." : undefined,
		footer: `Generated ${formatLagosStamp(generatedAt.toISOString())} Africa/Lagos · Audit Toolkit`,
		columns: [
			{ label: "Analyst", weight: 2.4, align: "left" },
			...SHIFTS.map((s) => ({ label: dutyColumnLabel(s), weight: s === "morning" ? 1.6 : 1.1, align: "right" as const })),
			{ label: "Total duties", weight: 1.2, align: "right" },
			{ label: "Total hours", weight: 1.2, align: "right" },
		],
		rows: rows.map((r) => [
			personName(r.person),
			...SHIFTS.map((s) => String(r.counts[s])),
			String(r.total),
			formatDuration(r.totalMinutes),
		]),
		totals: ["TOTAL", ...SHIFTS.map((s) => String(totals.counts[s])), String(totals.total), formatDuration(totals.totalMinutes)],
		fileName: `${fileStem(from, to, scope, who)}.jpg`,
	};
}
