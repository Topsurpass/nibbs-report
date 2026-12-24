"use client";

import type { DutyAnalytics } from "@/lib/analytics/dutyAnalytics";
import { SHIFTS } from "@/lib/attendance/shifts";
import { cn } from "@/lib/utils";
import ChartCard from "./ChartCard";
import { DataTable, TrendLine } from "./charts";
import { dayLabel, pct, SHIFT_LABEL } from "./format";

/** Weekly coverage trend, a day x shift grid, and every uncovered shift. */
export default function CoverageTab({ data }: { data: DutyAnalytics }) {
	const weeks = data.coverage.weeks.map((w) => ({ label: w.label, coverage: w.coverage === null ? null : Math.round(w.coverage * 100) }));
	const byDate = new Map<string, Map<string, number>>();
	for (const s of data.coverage.slots) {
		const m = byDate.get(s.date) ?? new Map<string, number>();
		m.set(s.shift, s.count);
		byDate.set(s.date, m);
	}
	const dates = [...byDate.keys()].sort();
	const none = data.kpis.slots === 0 ? "No shifts have happened in this period yet." : null;

	return (
		<div className="space-y-6">
			<ChartCard
				title="Coverage per week"
				description="Covered shifts as a share of shifts that happened that week."
				empty={none}
				table={
					<DataTable
						rows={data.coverage.weeks}
						rowKey={(w) => w.key}
						columns={[
							{ label: "Week", cell: (w) => w.label },
							{ label: "Covered", cell: (w) => `${w.covered} of ${w.slots}`, align: "right" },
							{ label: "Coverage", cell: (w) => pct(w.coverage), align: "right" },
						]}
					/>
				}
			>
				<TrendLine data={weeks} xKey="label" config={{ coverage: { label: "Coverage %", color: "var(--primary)" } }} unit="%" domain={[0, 100]} />
			</ChartCard>

			<ChartCard
				title="Every shift, day by day"
				description="Each block is one shift. Morning only runs at weekends."
				empty={none}
			>
				<div className="overflow-x-auto">
					<div
						className="grid w-full gap-1"
						style={{ gridTemplateColumns: `7rem repeat(${dates.length}, minmax(0.7rem, 1fr))`, minWidth: `${7 + dates.length * 0.95}rem` }}
					>
						<span />
						{dates.map((d, i) => (
							<span key={d} className="text-center text-[9px] text-muted-foreground">
								{i % 7 === 0 || dates.length <= 14 ? Number(d.slice(8)) : ""}
							</span>
						))}
						{SHIFTS.map((shift) => (
							<div key={shift} className="contents">
								<span className="pr-2 text-xs text-muted-foreground">{SHIFT_LABEL[shift]}</span>
								{dates.map((d) => {
									const count = byDate.get(d)?.get(shift);
									const label = count === undefined ? "no shift" : count === 0 ? "uncovered" : count === 1 ? "covered" : `${count} people`;
									return (
										<span
											key={d}
											title={`${dayLabel(d)} · ${SHIFT_LABEL[shift]}: ${label}`}
											aria-label={`${dayLabel(d)} ${SHIFT_LABEL[shift]} ${label}`}
											className={cn(
												"h-5 w-full rounded-[3px]",
												count === undefined && "bg-transparent",
												count === 0 && "bg-destructive/70",
												count === 1 && "bg-success/70",
												count !== undefined && count > 1 && "bg-primary/80",
											)}
										/>
									);
								})}
							</div>
						))}
					</div>
				</div>
				<div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
					<span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-[3px] bg-success/70" />Covered</span>
					<span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-[3px] bg-primary/80" />Two or more</span>
					<span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-[3px] bg-destructive/70" />Uncovered</span>
				</div>
			</ChartCard>

			<ChartCard title={`Uncovered shifts (${data.coverage.uncovered.length})`} description="Shifts that happened with nobody signed in." empty={none}>
				<div className="max-h-96 overflow-auto">
					<DataTable
						rows={[...data.coverage.uncovered].reverse()}
						rowKey={(s) => `${s.date}-${s.shift}`}
						empty="Every shift was covered."
						columns={[
							{ label: "Date", cell: (s) => dayLabel(s.date) },
							{ label: "Shift", cell: (s) => SHIFT_LABEL[s.shift] },
						]}
					/>
				</div>
			</ChartCard>
		</div>
	);
}
