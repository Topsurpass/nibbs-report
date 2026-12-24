"use client";

import { DELAY_BUCKETS, ON_TIME_MINUTES, type DutyAnalytics } from "@/lib/analytics/dutyAnalytics";
import { SHIFTS } from "@/lib/attendance/shifts";
import ChartCard from "./ChartCard";
import { DataTable, ValueBar } from "./charts";
import { dayLabel, delayLabel, lagosStamp, pct, SHIFT_CHART, SHIFT_LABEL } from "./format";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";

/**
 * When people sign in against the shift opening, who is on time, early
 * sign-outs, and duties never signed out. Self-recorded duties only: an
 * admin-entered time is an estimate.
 */
export default function PunctualityTab({ data }: { data: DutyAnalytics }) {
	const delayRows = DELAY_BUCKETS.map((label, i) => ({
		label,
		morning: data.shifts.find((s) => s.shift === "morning")!.delay[i].count,
		afternoon: data.shifts.find((s) => s.shift === "afternoon")!.delay[i].count,
		night: data.shifts.find((s) => s.shift === "night")!.delay[i].count,
	}));
	const measured = data.shifts.reduce((n, s) => n + s.delayMeasured, 0);
	const people = data.people.filter((p) => p.delayMeasured > 0).sort((a, b) => (b.onTimeRate ?? 0) - (a.onTimeRate ?? 0));
	const onTime = people.map((p) => ({ name: p.name, onTime: Math.round((p.onTimeRate ?? 0) * 100) }));

	return (
		<div className="space-y-6">
			<ChartCard
				title="Sign-in time after the shift opens"
				description={`Self sign-ins, grouped by minutes after opening. On time = within ${ON_TIME_MINUTES} minutes.`}
				empty={measured === 0 ? "No self sign-ins in this period." : null}
				table={
					<DataTable
						rows={data.shifts}
						rowKey={(s) => s.shift}
						columns={[
							{ label: "Shift", cell: (s) => SHIFT_LABEL[s.shift] },
							...DELAY_BUCKETS.map((b, i) => ({ label: b, cell: (s: (typeof data.shifts)[number]) => s.delay[i].count, align: "right" as const })),
							{ label: "On time", cell: (s) => pct(s.delayMeasured ? s.onTime / s.delayMeasured : null), align: "right" },
						]}
					/>
				}
			>
				<ChartContainer config={SHIFT_CHART} className="aspect-auto w-full" style={{ height: 260 }}>
					<BarChart data={delayRows}>
						<CartesianGrid vertical={false} />
						<XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
						<YAxis tickLine={false} axisLine={false} width={36} allowDecimals={false} />
						<ChartTooltip cursor={{ fillOpacity: 0.4 }} content={<ChartTooltipContent />} />
						<ChartLegend itemSorter={null} content={<ChartLegendContent />} />
						{SHIFTS.map((s) => (
							<Bar key={s} dataKey={s} fill={`var(--color-${s})`} radius={[4, 4, 0, 0]} maxBarSize={28} />
						))}
					</BarChart>
				</ChartContainer>
			</ChartCard>

			<div className="grid gap-6 xl:grid-cols-2">
				<ChartCard title="On-time sign-ins by analyst" description={`Share of self sign-ins within ${ON_TIME_MINUTES} minutes of opening.`} empty={people.length ? null : "No self sign-ins in this period."}>
					<ValueBar
						data={onTime}
						xKey="name"
						yKey="onTime"
						config={{ onTime: { label: "On time %", color: "var(--success)" } }}
						unit="%"
						horizontal
						height={Math.max(200, people.length * 34 + 60)}
					/>
				</ChartCard>
				<ChartCard title="Punctuality detail" empty={people.length ? null : "No self sign-ins in this period."}>
					<div className="max-h-96 overflow-auto">
						<DataTable
							rows={people}
							rowKey={(p) => p.id}
							columns={[
								{ label: "Analyst", cell: (p) => p.name, className: "font-medium text-foreground" },
								{ label: "On time", cell: (p) => `${p.onTime} of ${p.delayMeasured}`, align: "right" },
								{ label: "Rate", cell: (p) => pct(p.onTimeRate), align: "right" },
								{ label: "Median", cell: (p) => delayLabel(p.medianDelay), align: "right" },
								{ label: "Left early", cell: (p) => p.earlySignOuts, align: "right" },
								{ label: "Never out", cell: (p) => p.neverSignedOut, align: "right" },
							]}
						/>
					</div>
				</ChartCard>
			</div>

			<ChartCard title="Early sign-outs by shift" description="Self sign-outs before the shift's closing time.">
				<DataTable
					rows={data.shifts}
					rowKey={(s) => s.shift}
					columns={[
						{ label: "Shift", cell: (s) => SHIFT_LABEL[s.shift] },
						{ label: "Signed out", cell: (s) => s.signedOut, align: "right" },
						{ label: "Left early", cell: (s) => s.earlySignOuts, align: "right" },
						{ label: "Never signed out", cell: (s) => s.neverSignedOut, align: "right" },
						{ label: "In progress", cell: (s) => s.inProgress, align: "right" },
					]}
				/>
			</ChartCard>

			<ChartCard title={`Never signed out (${data.quality.overdue.length})`} description="Past the sign-out deadline with no sign-out: hours unknown. An admin can fix these in the Duty Register.">
				<div className="max-h-96 overflow-auto">
					<DataTable
						rows={data.quality.overdue}
						rowKey={(d) => d.id}
						empty="Everyone signed out."
						columns={[
							{ label: "Date", cell: (d) => dayLabel(d.date) },
							{ label: "Shift", cell: (d) => SHIFT_LABEL[d.shift] },
							{ label: "Analyst", cell: (d) => d.name, className: "font-medium text-foreground" },
							{ label: "Signed in", cell: (d) => lagosStamp(d.signedInAt) },
						]}
					/>
				</div>
			</ChartCard>
		</div>
	);
}
