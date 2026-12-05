import { redirect } from "next/navigation";
import DutyRegister, { type CurrentShift } from "@/app/components/attendance/DutyRegister";
import { currentMonth } from "@/lib/attendance/nightWindow";
import { SHIFTS, activeDutyDate, defaultShift, isShift, type OpenShifts, type Shift } from "@/lib/attendance/shifts";
import type { AttendanceEntry } from "@/lib/attendance/types";
import { getSessionUser } from "@/services/auth/sessions";
import { getEntry } from "@/services/attendance/repository";
import { loadRegister } from "@/services/attendance/service";

export const dynamic = "force-dynamic";

/**
 * Duty register (morning, afternoon and night shifts).
 *
 * Renders the current month and each shift's current row server-side so the
 * sign-in card is correct on first paint rather than after a round trip. Shift
 * dates are computed from the server clock — a device with a wrong clock must
 * not be able to open a window early.
 *
 * `activeDutyDate` includes each shift's sign-out grace (08:00-08:30 for a
 * night, 14:00-14:30 for a morning, 20:00-20:30 for an afternoon), matching the precedence SignInCard
 * uses client-side, so the sign-out button is there exactly when needed.
 */
export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ shift?: string }> }) {
	const user = await getSessionUser();
	if (!user) redirect("/login");

	const now = new Date();
	const month = currentMonth(now);

	let people = [{ id: user.id, firstName: user.firstName, lastName: user.lastName, email: user.email }];
	let entries: AttendanceEntry[] = [];
	const current = Object.fromEntries(
		SHIFTS.map((shift) => [shift, { date: activeDutyDate(shift, now), entry: null }]),
	) as Record<Shift, CurrentShift>;

	try {
		const [register, ...rows] = await Promise.all([
			loadRegister(user, month, "me"),
			...SHIFTS.map((shift) => {
				const date = current[shift].date;
				return date ? getEntry(user.id, date, shift) : Promise.resolve(null);
			}),
		]);
		people = register.people;
		entries = register.entries;
		SHIFTS.forEach((shift, i) => {
			current[shift].entry = rows[i];
		});
	} catch (err) {
		// A database hiccup must not blank the page: the card still renders and the
		// sign-in POST reports its own failure clearly.
		console.error("[attendance] could not load the register", err);
	}

	const requested = (await searchParams).shift;
	// Shifts the viewer is still signed in to: the register opens on one of those
	// first, so Saturday 08:10 lands on the night they need to sign out of.
	const open: OpenShifts = Object.fromEntries(
		SHIFTS.map((shift) => [shift, Boolean(current[shift].entry && !current[shift].entry.signedOutAt)]),
	);

	return (
		<DutyRegister
			user={user}
			// `?shift=` comes from a notification click: open on the shift it was about.
			initialShift={isShift(requested) ? requested : defaultShift(now, open)}
			initialMonth={month}
			initialPeople={people}
			initialEntries={entries}
			initialCurrent={current}
		/>
	);
}
