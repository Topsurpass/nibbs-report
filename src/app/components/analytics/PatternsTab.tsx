"use client";

import { AlertTriangle } from "lucide-react";
import { INACTIVE_DAYS, type DutyAnalytics } from "@/lib/analytics/dutyAnalytics";
import { SHIFTS } from "@/lib/attendance/shifts";
import { Badge } from "@/components/ui/badge";
import ChartCard from "./ChartCard";
import { DataTable } from "./charts";
import { dayLabel, SHIFT_LABEL } from "./format";

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** Day-of-week x shift heatmap, recency per analyst, and records quality. */
export default function PatternsTab({ data }: { data: DutyAnalytics }) {
	const max = Math.max(1, ...data.dayOfWeek.flatMap((r) => SHIFTS.map((s) => r.avg[s] ?? 0)));
	const flagged = data.people.filter((p) => p.inactive);

	return (
		<div className="space-y-6">
			<ChartCard
				title="Busiest days and shifts"
				description="Average people per shift on each weekday (1.0 = always exactly one person)."
				empty={data.kpis.slots === 0 ? "No shifts have happened in this period yet." : null}
			>
				<div className="overflow-x-auto">
					<table className="w-full min-w-[520px] border-separate border-spacing-1 text-sm">
						<thead>
							<tr>
								<th className="w-36" />
								{data.dayOfWeek.map((r) => (
									<th key={r.day} className="text-center text-xs font-medium text-muted-foreground">
										{r.day}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{SHIFTS.map((s) => (
								<tr key={s}>
									<th className="pr-2 text-left text-xs font-medium text-muted-foreground">{SHIFT_LABEL[s]}</th>
									{data.dayOfWeek.map((r) => {
										const v = r.avg[s];
										return (
											<td
												key={r.day}
												title={v === null ? "Does not run" : `${r.counts[s]} duties over ${r.slots[s]} shifts`}
												className="h-11 rounded-md text-center text-xs font-semibold tnum"
												style={
													v === null
														? undefined
														: {
																backgroundColor: `color-mix(in oklab, var(--primary) ${Math.round((v / max) * 70) + 6}%, transparent)`,
															}
												}
											>
												{v === null ? <span className="text-muted-foreground/50">·</span> : <span className={v / max > 0.55 ? "text-primary-foreground" : "text-foreground"}>{v.toFixed(2)}</span>}
											</td>
										);
									})}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</ChartCard>

			<ChartCard
				title="Recency"
				description={`Last duty in this period, days since, longest gap without a duty, and current run of consecutive days. Flagged: active analysts with no duty in ${INACTIVE_DAYS}+ days.`}
				empty={data.people.length ? null : "No analysts on the roster."}
			>
				{flagged.length > 0 && (
					<p className="mb-3 flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs font-medium text-warning">
						<AlertTriangle className="mt-px size-3.5 shrink-0" />
						No duty in {INACTIVE_DAYS}+ days: {flagged.map((p) => p.name).join(", ")}
					</p>
				)}
				<div className="max-h-[28rem] overflow-auto">
					<DataTable
						rows={[...data.people].sort((a, b) => (b.daysSince ?? 9999) - (a.daysSince ?? 9999))}
						rowKey={(p) => p.id}
						columns={[
							{
								label: "Analyst",
								cell: (p) => (
									<span className="inline-flex items-center gap-2 font-medium text-foreground">
										{p.name}
										{p.inactive && <Badge variant="outline" className="border-warning/40 text-[10px] text-warning">inactive</Badge>}
									</span>
								),
							},
							{ label: "Last duty", cell: (p) => (p.lastDuty ? dayLabel(p.lastDuty) : "none in period") },
							{ label: "Days since", cell: (p) => p.daysSince ?? "—", align: "right" },
							{ label: "Longest gap", cell: (p) => days(p.longestGap), align: "right" },
							{ label: "Current run", cell: (p) => (p.streak ? days(p.streak) : "—"), align: "right" },
						]}
					/>
				</div>
			</ChartCard>

			<ChartCard title="Records quality" description="Duties added or corrected by an admin, and duties with a note.">
				<div className="grid gap-6 md:grid-cols-2">
					<div className="space-y-1 text-sm">
						<p className="flex justify-between"><span className="text-muted-foreground">Added by an admin</span><span className="tnum font-semibold">{data.kpis.adminRecorded}</span></p>
						<p className="flex justify-between"><span className="text-muted-foreground">With a note</span><span className="tnum font-semibold">{data.quality.withNotes}</span></p>
						<p className="flex justify-between"><span className="text-muted-foreground">Never signed out</span><span className="tnum font-semibold">{data.kpis.neverSignedOut}</span></p>
					</div>
					<DataTable
						rows={data.quality.byRecorder}
						rowKey={(r) => r.id}
						empty="No admin-recorded duties."
						columns={[
							{ label: "Recorded by", cell: (r) => r.name },
							{ label: "Duties", cell: (r) => r.count, align: "right" },
						]}
					/>
				</div>
			</ChartCard>
		</div>
	);
}
