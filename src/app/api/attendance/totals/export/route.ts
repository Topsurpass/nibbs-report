import { buildDutyTotalsXlsxBuffer } from "@/lib/attendance/excel";
import { requireUser } from "@/services/auth/guards";
import { loadRegisterRange, parseRange, parseScope } from "@/services/attendance/service";

export const runtime = "nodejs";

/**
 * Duty totals for `?from=&to=` as a styled `.xlsx`: a per-analyst count of
 * every shift, plus every duty in the range. Reads through the same
 * `loadRegisterRange` as the on-screen table, so the two always match.
 */
export async function GET(request: Request) {
	const auth = await requireUser();
	if ("response" in auth) return auth.response;

	const url = new URL(request.url);
	const range = parseRange(url.searchParams);
	if (!range.ok) return Response.json({ ok: false, error: range.error }, { status: 400 });
	const scope = parseScope(url.searchParams.get("scope"), auth.user.role === "admin");

	try {
		const register = await loadRegisterRange(auth.user, range.from, range.to, scope);
		const { buffer, fileName } = await buildDutyTotalsXlsxBuffer({
			from: range.from,
			to: range.to,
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
		console.error("[attendance] duty totals export failed", err);
		return Response.json({ ok: false, error: "Couldn't build the file." }, { status: 503 });
	}
}
