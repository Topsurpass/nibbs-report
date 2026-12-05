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
