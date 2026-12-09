"use client";

import { useEffect, useState } from "react";
import type { DutyRow, DutyTotals } from "@/lib/attendance/dutyTotals";

export interface DutyTotalsData {
	rows: DutyRow[];
	totals: DutyTotals;
}

interface Loaded {
	key: string;
	data: DutyTotalsData | null;
	error: string | null;
}

/**
 * Duty totals for a range and scope, from `/api/attendance/totals`.
 *
 * The result is stored with the request it answers and `loading` is derived
 * from the two disagreeing (same pattern as the register in DutyRegister): every
 * `setState` stays inside an async callback, and a stale range can never be
 * shown under a new one's dates. Pass `null` for an invalid range to skip the
 * request.
 */
export function useDutyTotals(
	range: { from: string; to: string } | null,
	scope: "me" | "all",
	refreshKey = 0,
): { data: DutyTotalsData | null; loading: boolean; error: string | null } {
	const key = range ? `${range.from}|${range.to}|${scope}|${refreshKey}` : "";
	const [loaded, setLoaded] = useState<Loaded>({ key: "", data: null, error: null });
	const loading = key !== "" && loaded.key !== key;

	useEffect(() => {
		if (!range || !loading) return;
		let cancelled = false;
		const controller = new AbortController();
		const qs = new URLSearchParams({ from: range.from, to: range.to, scope });

		fetch(`/api/attendance/totals?${qs}`, { signal: controller.signal })
			.then((res) => res.json())
			.then((body: { ok: boolean; error?: string; rows?: DutyRow[]; totals?: DutyTotals }) => {
				if (cancelled) return;
				if (!body.ok || !body.rows || !body.totals) {
					setLoaded({ key, data: null, error: body.error ?? "Couldn't load the duty totals." });
					return;
				}
				setLoaded({ key, data: { rows: body.rows, totals: body.totals }, error: null });
			})
			.catch((err: unknown) => {
				if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
				setLoaded({ key, data: null, error: "Couldn't reach the server. Check your connection." });
			});

		return () => {
			cancelled = true;
			controller.abort();
		};
		// `key` encodes range + scope + refreshKey; `range` itself is a fresh object each render.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, loading]);

	const current = loaded.key === key;
	return {
		data: current ? loaded.data : null,
		loading,
		error: current ? loaded.error : null,
	};
}
