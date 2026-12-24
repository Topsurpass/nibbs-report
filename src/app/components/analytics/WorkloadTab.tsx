"use client";

import { Scale, TrendingDown, TrendingUp, Users } from "lucide-react";
import type { DutyAnalytics } from "@/lib/analytics/dutyAnalytics";
import { SHIFTS } from "@/lib/attendance/shifts";
import StatTile from "@/app/components/layout/StatTile";
import ChartCard from "./ChartCard";
import { DataTable, Donut, ShiftStackedBar, ValueBar } from "./charts";
import { hm, pct, SHIFT_LABEL, toHours } from "./format";
import { LeaderTiles, MoreLeaders, ShiftRankings } from "./ShiftLeaders";

/** Who carries the load: who did each shift most, duties and hours per analyst, share vs equal share, fairness. */
export default function WorkloadTab({ data }: { data: DutyAnalytics }) {
	const f = data.fairness;
	const rows = data.people.map((p) => ({ name: p.name, ...p.counts }));
	const hours = data.people.map((p) => ({ name: p.name, hours: toHours(p.minutes) }));
	const share = data.people.map((p) => ({
		name: p.name,
		share: Math.round((p.share ?? 0) * 1000) / 10,
		fair: data.people.length ? Math.round((1000 / data.people.length)) / 10 : 0,
	}));
	const tall = Math.max(220, data.people.length * 34 + 60);
	const none = data.kpis.duties === 0 ? "No duties in this period." : null;
	const cvWord = f.cv <= 0.25 ? "evenly spread" : f.cv <= 0.5 ? "somewhat uneven" : "uneven";

	return (
		<div className="space-y-6">
			<section className="space-y-4" aria-labelledby="leaders-heading">
				<div>
					<h2 id="leaders-heading" className="text-base font-semibold text-foreground">Who did each shift most</h2>
					<p className="text-sm text-muted-foreground">Ranked by number of shifts. Each row: count · share of that shift · hours.</p>
				</div>
				<LeaderTiles leaders={data.leaders} />
				<ShiftRankings leaders={data.leaders} />
				<MoreLeaders leaders={data.leaders} />
			</section>

			<div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
				<StatTile icon={Users} label="Equal share" value={`${f.mean} duties`} hint={`across ${data.kpis.team} analysts`} />
				<StatTile icon={Scale} label="Spread" value={`${f.spread} duties`} hint={`variation ${Math.round(f.cv * 100)}%: ${cvWord}`} tone={f.cv > 0.5 ? "warning" : "default"} />
				<StatTile icon={TrendingUp} label="Busiest" value={f.busiest ? f.busiest.total : "—"} hint={f.busiest?.name ?? "nobody yet"} />
				<StatTile icon={TrendingDown} label="Lightest" value={f.lightest ? f.lightest.total : "—"} hint={f.lightest?.name ?? "nobody yet"} />
			</div>

			<div className="grid gap-6 xl:grid-cols-2">
				<ChartCard
					title="Duties per analyst"
					description="Stacked by shift, busiest first."
					empty={none}
					table={
						<DataTable
							rows={data.people}
							rowKey={(p) => p.id}
							columns={[
								{ label: "Analyst", cell: (p) => p.name },
								...SHIFTS.map((s) => ({ label: SHIFT_LABEL[s], cell: (p: (typeof data.people)[number]) => p.counts[s], align: "right" as const })),
								{ label: "Total", cell: (p) => p.total, align: "right" },
							]}
						/>
					}
				>
					<ShiftStackedBar data={rows} xKey="name" horizontal height={tall} />
				</ChartCard>
				<ChartCard title="Hours per analyst" description="Signed-out hours in the period." empty={none}>
					<ValueBar data={hours} xKey="name" yKey="hours" config={{ hours: { label: "Hours", color: "var(--primary)" } }} unit="h" horizontal decimals height={tall} />
				</ChartCard>
			</div>

			<div className="grid gap-6 xl:grid-cols-2">
				<ChartCard title="Share of all duties" description="Each analyst's share against an equal share." empty={none}>
					<ValueBar
						data={share}
						xKey="name"
						yKey="share"
						config={{ share: { label: "Share %", color: "var(--brand-teal)" } }}
						unit="%"
						horizontal
						decimals
						height={tall}
						reference={share.length ? { value: share[0].fair, label: `equal ${share[0].fair}%` } : undefined}
					/>
				</ChartCard>
				<ChartCard title="Weekend vs weekday" description="All duties by the day they started." empty={none}>
					<Donut
						data={[
							{ key: "weekday", value: data.mix.weekday },
							{ key: "weekend", value: data.mix.weekend },
						]}
						config={{ weekday: { label: "Weekday", color: "var(--primary)" }, weekend: { label: "Weekend", color: "var(--warning)" } }}
						centerLabel="duties"
					/>
				</ChartCard>
			</div>

			<ChartCard title="Workload detail" empty={data.people.length ? null : "No analysts on the roster."}>
				<div className="max-h-[28rem] overflow-auto">
					<DataTable
						rows={data.people}
						rowKey={(p) => p.id}
						columns={[
							{ label: "Analyst", cell: (p) => p.name, className: "font-medium text-foreground" },
							{ label: "Duties", cell: (p) => p.total, align: "right" },
							{ label: "Share", cell: (p) => pct(p.share), align: "right" },
							{ label: "Hours", cell: (p) => hm(p.minutes), align: "right" },
							{ label: "Weekday", cell: (p) => p.weekday, align: "right" },
							{ label: "Weekend", cell: (p) => p.weekend, align: "right" },
							{ label: "Nights share", cell: (p) => pct(p.nightsShare), align: "right" },
							{ label: "Never signed out", cell: (p) => p.neverSignedOut, align: "right" },
						]}
					/>
				</div>
			</ChartCard>
		</div>
	);
}
