import { dutyTotalsOf, summarizeDuties } from "@/lib/attendance/dutyTotals";
import { requireUser } from "@/services/auth/guards";
import { loadRegisterRange, parseRange, parseScope } from "@/services/attendance/service";

export const runtime = "nodejs";

/**
 * Duty totals: every shift counted per analyst over `?from=&to=` (inclusive).
 * `scope=all` is honoured for admins only, like the register itself. The counts
 * come from `summarizeDuties`, the same roll-up the Excel download paints.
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
		const rows = summarizeDuties(register.people, register.entries);
		return Response.json({
			ok: true,
			from: range.from,
			to: range.to,
			scope,
			rows,
			totals: dutyTotalsOf(rows),
		});
	} catch (err) {
		console.error("[attendance] duty totals failed", err);
		return Response.json({ ok: false, error: "Couldn't load the duty totals right now." }, { status: 503 });
	}
}
