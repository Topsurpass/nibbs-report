import { summarizeWeek } from "@/lib/attendance/weeklySchedule";
import { requireUser } from "@/services/auth/guards";
import { loadRegisterRange, parseScope, parseWeek } from "@/services/attendance/service";

export const runtime = "nodejs";

/**
 * Weekly schedule for `?week=` (any date; snapped to its Monday-to-Sunday week).
 * `scope=all` is honoured for admins only, like the register. The grid and
 * counts come from `summarizeWeek`, the same model the Excel download paints.
 */
export async function GET(request: Request) {
	const auth = await requireUser();
	if ("response" in auth) return auth.response;

	const url = new URL(request.url);
	const week = parseWeek(url.searchParams);
	if (!week.ok) return Response.json({ ok: false, error: week.error }, { status: 400 });
	const scope = parseScope(url.searchParams.get("scope"), auth.user.role === "admin");

	try {
		const register = await loadRegisterRange(auth.user, week.monday, week.sunday, scope);
		const summary = summarizeWeek(register.people, register.entries, week.monday);
		return Response.json({ ok: true, scope, ...summary });
	} catch (err) {
		console.error("[attendance] weekly schedule failed", err);
		return Response.json({ ok: false, error: "Couldn't load the weekly schedule right now." }, { status: 503 });
	}
}
