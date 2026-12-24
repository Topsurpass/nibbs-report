"use client";

import { useMemo, useState } from "react";
import { ArrowDownUp } from "lucide-react";
import type { DutyAnalytics, DutyRecord, HoursPoint } from "@/lib/analytics/dutyAnalytics";
import { SHIFTS, type Shift } from "@/lib/attendance/shifts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import ChartCard from "./ChartCard";
import { DataTable, ShiftStackedBar, ValueBar } from "./charts";
import { dayLabel, delayLabel, hm, hShort, lagosStamp, pct, SHIFT_CHART, SHIFT_LABEL, toHours } from "./format";

/**
 * Hours worked per week and per month (team stacked by shift, or one analyst),
 * every analyst's week x hours and month x hours, hours per duty by shift, and
 * every duty with its hours. Hours count signed-out duties only.
 */

const TEAM = "__team__";
type Period = "week" | "month";

function toChartRows(points: HoursPoint[]) {
	return points.map((p) => ({
		label: p.partial ? `${p.label}*` : p.label,
		morning: toHours(p.morning),
		afternoon: toHours(p.afternoon),
		night: toHours(p.night),
		total: toHours(p.total),
	}));
}

type SortKey = "date" | "name" | "minutes" | "delay";

export default function HoursTab({ data }: { data: DutyAnalytics }) {
	const [period, setPeriod] = useState<Period>("week");
	const [who, setWho] = useState<string>(TEAM);
	const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "date", desc: true });

	const points = period === "week" ? data.hoursByWeek : data.hoursByMonth;
	const person = who === TEAM ? null : data.people.find((p) => p.id === who) ?? null;
	const anyPartial = points.some((p) => p.partial);

	const personRows = person
		? points.map((p) => ({
				label: p.partial ? `${p.label}*` : p.label,
				hours: toHours((period === "week" ? person.minutesByWeek : person.minutesByMonth)[p.key] ?? 0),
			}))
		: [];

	const sortedDuties = useMemo(() => {
		const rows = [...data.duties];
		const dir = sort.desc ? -1 : 1;
		const val = (d: DutyRecord): string | number => {
			if (sort.key === "date") return `${d.date}|${SHIFTS.indexOf(d.shift)}`;
			if (sort.key === "name") return d.name;
			if (sort.key === "minutes") return d.minutes ?? -1;
			return d.delay ?? -9999;
		};
		return rows.sort((a, b) => {
			const x = val(a);
			const y = val(b);
			return (x < y ? -1 : x > y ? 1 : 0) * dir;
		});
	}, [data.duties, sort]);

	const sortBtn = (key: SortKey, label: string) => (
		<Button
			type="button"
			variant={sort.key === key ? "secondary" : "ghost"}
			size="sm"
			onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "name" }))}
		>
			<ArrowDownUp className="size-3" />
			{label}
		</Button>
	);

	const none = data.kpis.signedOut === 0 ? "No signed-out duties in this period." : null;

	return (
		<div className="space-y-6">
			<ChartCard
				title={`Hours worked per ${period}`}
				description={
					<>
						{person ? `${person.name}, signed-out duties only.` : "Whole team, stacked by shift. Signed-out duties only."}
						{anyPartial && " * = only part of this period is in the range."}
					</>
				}
				empty={none}
				table={
					<DataTable
						rows={points}
						rowKey={(p) => p.key}
						columns={[
							{ label: period === "week" ? "Week" : "Month", cell: (p) => (p.partial ? `${p.label}*` : p.label) },
							...SHIFTS.map((s) => ({ label: SHIFT_LABEL[s], cell: (p: HoursPoint) => hm(p[s]), align: "right" as const })),
							{ label: "Total", cell: (p) => hm(p.total), align: "right" },
						]}
						footer={["Total", ...SHIFTS.map((s) => hm(points.reduce((n, p) => n + p[s], 0))), hm(points.reduce((n, p) => n + p.total, 0))]}
					/>
				}
			>
				<div className="mb-4 flex flex-wrap items-center gap-2">
					<div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Group hours by">
						{(["week", "month"] as const).map((p) => (
							<Button key={p} type="button" size="sm" variant={period === p ? "secondary" : "ghost"} onClick={() => setPeriod(p)}>
								Per {p}
							</Button>
						))}
					</div>
					<Select value={who} onValueChange={(v) => typeof v === "string" && setWho(v)}>
						<SelectTrigger className="w-56" aria-label="Whose hours">
							<SelectValue>{person ? person.name : "Whole team"}</SelectValue>
						</SelectTrigger>
						<SelectContent>
							<SelectItem value={TEAM}>Whole team</SelectItem>
							{data.people.map((p) => (
								<SelectItem key={p.id} value={p.id}>
									{p.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				{person ? (
					<ValueBar data={personRows} xKey="label" yKey="hours" config={{ hours: { label: "Hours", color: "var(--primary)" } }} unit="h" decimals height={280} />
				) : (
					<ShiftStackedBar data={toChartRows(points)} xKey="label" unit="h" height={280} />
				)}
			</ChartCard>

			<ChartCard
				title={`Hours per analyst, per ${period}`}
				description="Each analyst's signed-out hours in every week or month of the range."
				empty={none}
			>
				<div className="max-h-[28rem] overflow-auto">
					<DataTable
						rows={data.people}
						rowKey={(p) => p.id}
						columns={[
							{ label: "Analyst", cell: (p) => p.name, className: "font-medium text-foreground" },
							...points.map((pt) => ({
								label: pt.partial ? `${pt.label}*` : pt.label,
								cell: (p: (typeof data.people)[number]) => {
									const m = (period === "week" ? p.minutesByWeek : p.minutesByMonth)[pt.key] ?? 0;
									return <span className={cn(m === 0 && "text-muted-foreground")}>{m ? hm(m) : "·"}</span>;
								},
								align: "right" as const,
							})),
							{ label: "Total", cell: (p) => hm(p.minutes), align: "right", className: "font-semibold" },
						]}
						footer={["Team", ...points.map((pt) => hm(pt.total)), hm(data.kpis.minutes)]}
					/>
				</div>
			</ChartCard>

			<div className="grid gap-4 md:grid-cols-3">
				{data.shifts.map((s) => {
					const sched = s.scheduledMinutes.min === s.scheduledMinutes.max ? hShort(s.scheduledMinutes.min) : `${hShort(s.scheduledMinutes.min)} to ${hShort(s.scheduledMinutes.max)}`;
					return (
						<Card key={s.shift} className="gap-3 p-4">
							<div className="flex items-center justify-between">
								<p className="text-sm font-semibold text-foreground">{SHIFT_LABEL[s.shift]}: hours per duty</p>
								<Badge variant="secondary">{s.signedOut} signed out</Badge>
							</div>
							<dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
								{[
									["Average", hm(s.avgMinutes)],
									["Median", hm(s.medianMinutes)],
									["Shortest", hm(s.minMinutes)],
									["Longest", hm(s.maxMinutes)],
									["Scheduled", sched],
									["Of scheduled", pct(s.avgOfScheduled)],
								].map(([k, v]) => (
									<div key={k} className="flex justify-between gap-2">
										<dt className="text-muted-foreground">{k}</dt>
										<dd className="tnum font-medium text-foreground">{v}</dd>
									</div>
								))}
							</dl>
							<ValueBar
								data={s.duration.map((b) => ({ label: b.label, duties: b.count }))}
								xKey="label"
								yKey="duties"
								config={{ duties: { label: "Duties", color: SHIFT_CHART[s.shift].color } }}
								height={150}
							/>
						</Card>
					);
				})}
			</div>

			<ChartCard title="Average hours per duty, by analyst" description="Signed-out duties only, per shift." empty={none}>
				<DataTable
					rows={data.people.filter((p) => p.total > 0)}
					rowKey={(p) => p.id}
					columns={[
						{ label: "Analyst", cell: (p) => p.name, className: "font-medium text-foreground" },
						...SHIFTS.map((s: Shift) => ({ label: SHIFT_LABEL[s], cell: (p: (typeof data.people)[number]) => hm(p.avgMinutesByShift[s]), align: "right" as const })),
						{ label: "Duties", cell: (p) => p.total, align: "right" },
						{ label: "Hours", cell: (p) => hm(p.minutes), align: "right" },
					]}
				/>
			</ChartCard>

			<ChartCard title={`Every duty (${data.duties.length})`} description="Hours spent on each duty. Open duties have no hours yet.">
				<div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Sort duties by">
					{sortBtn("date", "Date")}
					{sortBtn("name", "Analyst")}
					{sortBtn("minutes", "Hours")}
					{sortBtn("delay", "Sign-in delay")}
				</div>
				<div className="max-h-[32rem] overflow-auto">
					<DataTable
						rows={sortedDuties}
						rowKey={(d) => d.id}
						empty="No duties in this period."
						columns={[
							{ label: "Date", cell: (d) => dayLabel(d.date) },
							{ label: "Shift", cell: (d) => SHIFT_LABEL[d.shift] },
							{ label: "Analyst", cell: (d) => d.name, className: "font-medium text-foreground" },
							{ label: "Signed in", cell: (d) => lagosStamp(d.signedInAt) },
							{ label: "Signed out", cell: (d) => lagosStamp(d.signedOutAt) },
							{
								label: "Hours",
								cell: (d) =>
									d.minutes !== null ? hm(d.minutes) : (
										<span className={d.status === "never-signed-out" ? "text-warning" : "text-muted-foreground"}>
											{d.status === "never-signed-out" ? "never signed out" : "in progress"}
										</span>
									),
								align: "right",
							},
							{ label: "Sign-in", cell: (d) => delayLabel(d.delay), align: "right" },
							{ label: "Source", cell: (d) => (d.source === "admin" ? "Admin" : "Self") },
						]}
					/>
				</div>
			</ChartCard>
		</div>
	);
}
