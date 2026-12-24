import { z } from "zod";
import { isNightDate, parseClock } from "../attendance/nightWindow.ts";
import { SHIFTS, shiftRunsOn, type Shift } from "../attendance/shifts.ts";

const shiftEnum = z.enum(SHIFTS as [Shift, ...Shift[]]);
/** Omitted means night, so requests from before afternoon duty keep working. */
const shift = shiftEnum.default("night");

/**
 * Payload for an admin adding or correcting a night.
 *
 * Times arrive as Lagos wall-clock `HH:MM` rather than instants: an admin types
 * "signed in at 21:00", and letting the browser build a timestamp would drag its
 * own timezone into a register that is defined in Lagos time.
 */

const clock = z.string().refine((v) => parseClock(v) !== null, "Use a 24-hour time like 21:00.");

export const adminEntrySchema = z
	.object({
		userId: z.string().uuid("Pick an analyst."),
		nightDate: z.string().refine(isNightDate, "Pick a real date."),
		/** Required here so the dialog's form types stay exact; the route fills in "night" for old clients. */
		shift: shiftEnum,
		signedIn: clock,
		/** Empty means the night stays open — hours unknown rather than assumed. */
		signedOut: z.union([clock, z.literal("")]).optional(),
		note: z.string().trim().max(300, "Keep the note under 300 characters.").optional(),
	})
	// The morning shift only exists on weekends: an admin can't record one on a
	// Wednesday. Same rule the sign-in route enforces through `dutyDateFor`.
	.refine((v) => !isNightDate(v.nightDate) || shiftRunsOn(v.shift, v.nightDate), {
		path: ["nightDate"],
		message: "Morning duty only runs on Saturdays and Sundays. Pick a weekend date.",
	});

export type AdminEntryInput = z.infer<typeof adminEntrySchema>;

export const deleteEntrySchema = z.object({
	userId: z.string().uuid("Pick an analyst."),
	nightDate: z.string().refine(isNightDate, "Pick a real date."),
	shift,
});

/** Longest range the duty totals accept: a year, leap day included. */
export const DUTY_RANGE_MAX_DAYS = 366;

/** Days from `from` to `to`, both counted (1 Dec to 1 Dec is 1 day). */
export function rangeDays(from: string, to: string): number {
	return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/**
 * The From/To range for duty totals. Shared by the form and both routes, so the
 * message under the date field is the same rule the server applies. The cap
 * keeps a mistyped year from pulling the whole register in one request.
 */
export const dutyRangeSchema = z
	.object({
		from: z.string().refine(isNightDate, "Pick a real start date."),
		to: z.string().refine(isNightDate, "Pick a real end date."),
	})
	.refine((v) => !isNightDate(v.from) || !isNightDate(v.to) || v.from <= v.to, {
		path: ["to"],
		message: "The end date must be on or after the start date.",
	})
	.refine(
		(v) => !isNightDate(v.from) || !isNightDate(v.to) || v.from > v.to || rangeDays(v.from, v.to) <= DUTY_RANGE_MAX_DAYS,
		{ path: ["to"], message: `Pick a range of at most ${DUTY_RANGE_MAX_DAYS} days.` },
	);

export type DutyRangeInput = z.infer<typeof dutyRangeSchema>;

export interface DutyRangeCheck {
	/** The valid range, or null while the inputs are invalid. */
	range: DutyRangeInput | null;
	/** First message to show, or null. */
	error: string | null;
	/** Which inputs to mark aria-invalid. */
	invalid: { from: boolean; to: boolean };
}

/**
 * Check both dates of a range picker together. Pickers call this on every render
 * instead of reading React Hook Form's per-field errors: RHF only re-validates
 * the field being edited, so a cross-field error ("end before start", stored on
 * `to`) would stay on screen after the user fixes `from`.
 */
export function checkDutyRange(value: { from: string; to: string }): DutyRangeCheck {
	const parsed = dutyRangeSchema.safeParse(value);
	if (parsed.success) return { range: parsed.data, error: null, invalid: { from: false, to: false } };
	const issues = parsed.error.issues;
	return {
		range: null,
		error: issues[0]?.message ?? "Pick a valid range.",
		invalid: { from: issues.some((i) => i.path[0] === "from"), to: issues.some((i) => i.path[0] === "to") },
	};
}

/** `?week=` for the weekly schedule: any date; the server snaps it to its Monday. */
export const weekQuerySchema = z.object({
	week: z.string().refine(isNightDate, "Pick a real date for the week."),
});

export type WeekQueryInput = z.infer<typeof weekQuerySchema>;
