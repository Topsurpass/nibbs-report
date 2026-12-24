import { SHIFTS, type Shift } from "../attendance/shifts.ts";

/**
 * Who did each shift the most. Pure: takes the per-analyst stats the analytics
 * model already built, so counts here can never disagree with the rest of the
 * page. Ties are kept: every person level with the most is a leader.
 */

/** The fields this needs from PersonStats (kept narrow on purpose). */
export interface LeaderInput {
	id: string;
	name: string;
	isActive: boolean;
	role: "admin" | "analyst";
	counts: Record<Shift, number>;
	minutesByShift: Record<Shift, number>;
	total: number;
	minutes: number;
	weekend: number;
	onTime: number;
	delayMeasured: number;
}

export interface RankRow {
	id: string;
	name: string;
	/** Competition rank on `value`: 1, 1, 3. */
	rank: number;
	value: number;
	/** Share of the whole team's total for this measure (0..1), null if the total is 0. */
	share: number | null;
	/** Signed-out minutes on this shift (shift rankings) or overall. */
	minutes: number;
}

export interface ShiftRanking {
	shift: Shift;
	/** Team total of this shift. */
	total: number;
	/** Everyone who did it at least once, most first. */
	rows: RankRow[];
	/** Everyone tied for the most (empty if nobody did it). */
	leaders: RankRow[];
	/** Active analysts who never did this shift in the range. */
	never: string[];
}

export interface Leaders {
	byShift: ShiftRanking[];
	mostDuties: RankRow[];
	mostHours: RankRow[];
	mostWeekend: RankRow[];
	/** Highest on-time rate among people with at least MIN_SIGN_INS self sign-ins. */
	mostOnTime: { id: string; name: string; rate: number; measured: number }[];
}

/** Fewer self sign-ins than this and an on-time rate says little. */
export const MIN_SIGN_INS = 3;

function rank(
	people: LeaderInput[],
	value: (p: LeaderInput) => number,
	minutes: (p: LeaderInput) => number,
): RankRow[] {
	const total = people.reduce((n, p) => n + value(p), 0);
	const sorted = people
		.filter((p) => value(p) > 0)
		.sort((a, b) => value(b) - value(a) || minutes(b) - minutes(a) || a.name.localeCompare(b.name));
	const rows: RankRow[] = [];
	sorted.forEach((p, i) => {
		const v = value(p);
		const prev = rows[i - 1];
		rows.push({
			id: p.id,
			name: p.name,
			rank: prev && prev.value === v ? prev.rank : i + 1,
			value: v,
			share: total > 0 ? v / total : null,
			minutes: minutes(p),
		});
	});
	return rows;
}

const top = (rows: RankRow[]) => rows.filter((r) => r.rank === 1);

export function buildLeaders(people: LeaderInput[]): Leaders {
	const byShift = SHIFTS.map((shift): ShiftRanking => {
		const rows = rank(people, (p) => p.counts[shift], (p) => p.minutesByShift[shift]);
		return {
			shift,
			total: rows.reduce((n, r) => n + r.value, 0),
			rows,
			leaders: top(rows),
			never: people.filter((p) => p.isActive && p.role === "analyst" && p.counts[shift] === 0).map((p) => p.name),
		};
	});

	const rated = people
		.filter((p) => p.delayMeasured >= MIN_SIGN_INS)
		.map((p) => ({ id: p.id, name: p.name, rate: p.onTime / p.delayMeasured, measured: p.delayMeasured }));
	const best = rated.length ? Math.max(...rated.map((r) => r.rate)) : null;

	return {
		byShift,
		mostDuties: top(rank(people, (p) => p.total, (p) => p.minutes)),
		mostHours: top(rank(people, (p) => p.minutes, (p) => p.minutes)),
		mostWeekend: top(rank(people, (p) => p.weekend, (p) => p.minutes)),
		mostOnTime: best === null ? [] : rated.filter((r) => r.rate === best).sort((a, b) => b.measured - a.measured || a.name.localeCompare(b.name)),
	};
}
