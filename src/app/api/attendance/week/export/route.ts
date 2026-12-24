import { buildWeeklyXlsxBuffer } from "@/lib/attendance/excel";
import { requireUser } from "@/services/auth/guards";
import { loadRegisterRange, parseScope, parseWeek } from "@/services/attendance/service";

export const runtime = "nodejs";

/**
 * The weekly schedule for `?week=` as a styled `.xlsx`: the day grid with shift
 * counts per analyst, plus every duty that week. Reads through the same
 * `loadRegisterRange` as the on-screen table, so the two always match.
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
		const { buffer, fileName } = await buildWeeklyXlsxBuffer({
			week: week.monday,
			scope,
			people: register.people,
			entries: register.entries,
			generatedAt: new Date(),
		});
		return new Response(new Uint8Array(buffer), {
			status: 200,
			headers: {
				"Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
				"Content-Disposition": `attachment; filename="${fileName}"`,
			},
		});
	} catch (err) {
		console.error("[attendance] weekly schedule export failed", err);
		return Response.json({ ok: false, error: "Couldn't build the file." }, { status: 503 });
	}
}
