"use client";

import { AlarmClock, CalendarCheck2, Clock3, ShieldCheck, TimerOff, UserCheck, Users, UserCog } from "lucide-react";
import type { DutyAnalytics } from "@/lib/analytics/dutyAnalytics";
import { SHIFTS } from "@/lib/attendance/shifts";
import StatTile from "@/app/components/layout/StatTile";
import ChartCard from "./ChartCard";
import { LeaderTiles } from "./ShiftLeaders";
import { DataTable, Donut, ShiftStackedBar, ValueBar } from "./charts";
import { hm, pct, SHIFT_CHART, SHIFT_LABEL, toHours } from "./format";

/** Headline numbers, duty volume over time, shift mix and coverage by shift. */
export default function OverviewTab({ data }: { data: DutyAnalytics }) {
	const k = data.kpis;
	const perDay = data.volume.bucket === "day";
	const coverageRows = data.shifts.map((s) => ({
		shift: SHIFT_LABEL[s.shift],
		key: s.shift,
		coverage: s.coverage === null ? 0 : Math.round(s.coverage * 100),
	}));
	const coverageConfig = { ...SHIFT_CHART, coverage: { label: "Coverage %", color: "var(--primary)" } };

	return (
		<div className="space-y-6">
			<div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
				<StatTile icon={CalendarCheck2} label="Duties" value={k.duties.toLocaleString()} hint={`${k.signedOut} signed out`} />
				<StatTile icon={Clock3} label="Hours worked" value={hm(k.minutes)} hint={`avg ${hm(k.avgMinutes)} per duty`} />
				<StatTile
					icon={ShieldCheck}
					label="Coverage"
					value={pct(k.coverage)}
					hint={`${k.uncovered} of ${k.slots} shifts uncovered`}
					tone={k.coverage !== null && k.coverage < 0.9 ? "warning" : "success"}
				/>
				<StatTile icon={Users} label="Analysts on duty" value={`${k.activeAnalysts} of ${k.team}`} hint={`fair share ${data.fairness.mean} duties each`} />
				<StatTile
					icon={AlarmClock}
					label="On-time sign-ins"
					value={pct(k.onTimeRate)}
					hint={k.medianDelay === null ? "no self sign-ins" : `median ${k.medianDelay >= 0 ? "+" : ""}${k.medianDelay} min after opening`}
				/>
				<StatTile
					icon={TimerOff}
					label="Never signed out"
					value={k.neverSignedOut}
					hint={k.inProgress ? `${k.inProgress} still in progress` : "hours unknown for these"}
					tone={k.neverSignedOut > 0 ? "warning" : "default"}
				/>
				<StatTile icon={UserCog} label="Added by admin" value={k.adminRecorded} hint={`${pct(k.adminShare)} of duties`} />
				<StatTile icon={UserCheck} label="Doubled shifts" value={k.doubled} hint="two or more people on one shift" />
			</div>

			<LeaderTiles leaders={data.leaders} />

			<ChartCard
				title={perDay ? "Duties per day" : "Duties per week"}
				description="Stacked by shift. Weeks start on Monday."
				empty={k.duties === 0 ? "No duties in this period." : null}
				table={
					<DataTable
						rows={data.volume.points}
						rowKey={(p) => p.key}
						columns={[
							{ label: perDay ? "Day" : "Week of", cell: (p) => p.label },
							...SHIFTS.map((s) => ({ label: SHIFT_LABEL[s], cell: (p: (typeof data.volume.points)[number]) => p[s], align: "right" as const })),
							{ label: "Total", cell: (p) => p.total, align: "right" },
						]}
					/>
				}
			>
				<ShiftStackedBar data={data.volume.points as never} xKey="label" />
			</ChartCard>

			<div className="grid gap-6 lg:grid-cols-2">
				<ChartCard title="Shift mix" description="Share of all duties by shift." empty={k.duties === 0 ? "No duties in this period." : null}>
					<Donut data={data.shifts.map((s) => ({ key: s.shift, value: s.duties }))} config={SHIFT_CHART} centerLabel="duties" />
				</ChartCard>
				<ChartCard
					title="Coverage by shift"
					description="Share of shifts that happened with at least one person signed in."
					empty={k.slots === 0 ? "No shifts have happened in this period yet." : null}
					table={
						<DataTable
							rows={data.shifts}
							rowKey={(s) => s.shift}
							columns={[
								{ label: "Shift", cell: (s) => SHIFT_LABEL[s.shift] },
								{ label: "Covered", cell: (s) => `${s.covered} of ${s.slots}`, align: "right" },
								{ label: "Coverage", cell: (s) => pct(s.coverage), align: "right" },
								{ label: "Doubled", cell: (s) => s.doubled, align: "right" },
								{ label: "Hours", cell: (s) => toHours(s.minutes), align: "right" },
							]}
						/>
					}
				>
					<ValueBar data={coverageRows} xKey="shift" yKey="coverage" config={coverageConfig} unit="%" colorKey="key" />
				</ChartCard>
			</div>
		</div>
	);
}
