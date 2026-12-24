import { addDays, isMonthKey, type MonthKey, type NightDate } from "@/lib/attendance/nightWindow";
import { weekStart } from "@/lib/attendance/weeklySchedule";
import type { AttendanceEntry, AttendancePerson } from "@/lib/attendance/types";
import { listUsers, type PublicUser } from "@/services/auth/users-repository";
import { dutyRangeSchema, weekQuerySchema } from "@/lib/validators/attendance";
import { listAttendance, listAttendanceBetween } from "./repository";

/**
 * Reads the register for a scope, applying the one access rule that matters:
 * an analyst sees only their own nights, an admin can ask for everyone's.
 */

export type Scope = "me" | "all";

export function toPerson(user: PublicUser | AttendancePerson): AttendancePerson {
	return {
		id: user.id,
		firstName: user.firstName,
		lastName: user.lastName,
		email: user.email,
	};
}

export function parseScope(raw: string | null, isAdmin: boolean): Scope {
	return raw === "all" && isAdmin ? "all" : "me";
}

export function parseMonth(raw: string | null, fallback: MonthKey): MonthKey {
	return isMonthKey(raw) ? raw : fallback;
}

export interface Register {
	month: MonthKey;
	scope: Scope;
	people: AttendancePerson[];
	entries: AttendanceEntry[];
}

export async function loadRegister(
	viewer: PublicUser,
	month: MonthKey,
	scope: Scope,
): Promise<Register> {
	if (scope === "all") {
		const [users, entries] = await Promise.all([listUsers(), listAttendance({ month })]);
		return { month, scope, people: users.map(toPerson), entries };
	}
	const entries = await listAttendance({ month, userId: viewer.id });
	return { month, scope, people: [toPerson(viewer)], entries };
}

export interface RangeRegister {
	from: NightDate;
	to: NightDate;
	scope: Scope;
	people: AttendancePerson[];
	entries: AttendanceEntry[];
}

/** Every shift in an inclusive date range, under the same scope rule as `loadRegister`. */
export async function loadRegisterRange(
	viewer: PublicUser,
	from: NightDate,
	to: NightDate,
	scope: Scope,
): Promise<RangeRegister> {
	if (scope === "all") {
		const [users, entries] = await Promise.all([listUsers(), listAttendanceBetween({ from, to })]);
		return { from, to, scope, people: users.map(toPerson), entries };
	}
	const entries = await listAttendanceBetween({ from, to, userId: viewer.id });
	return { from, to, scope, people: [toPerson(viewer)], entries };
}

/**
 * Read `?from=&to=` against `dutyRangeSchema`. Either the validated range or the
 * first message to show, so both duty-totals routes refuse with the same words.
 */
export function parseRange(
	params: URLSearchParams,
): { ok: true; from: NightDate; to: NightDate } | { ok: false; error: string } {
	const parsed = dutyRangeSchema.safeParse({ from: params.get("from") ?? "", to: params.get("to") ?? "" });
	if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Pick a valid date range." };
	return { ok: true, from: parsed.data.from, to: parsed.data.to };
}

/**
 * Read `?week=` (any date) and snap it to that week's Monday and Sunday, so both
 * weekly routes load the same seven days and refuse with the same words.
 */
export function parseWeek(
	params: URLSearchParams,
): { ok: true; monday: NightDate; sunday: NightDate } | { ok: false; error: string } {
	const parsed = weekQuerySchema.safeParse({ week: params.get("week") ?? "" });
	if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Pick a real date for the week." };
	const monday = weekStart(parsed.data.week);
	return { ok: true, monday, sunday: addDays(monday, 6) };
}
