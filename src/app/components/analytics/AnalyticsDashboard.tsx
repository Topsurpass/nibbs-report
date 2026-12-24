"use client";

import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { BarChart3 } from "lucide-react";
import { addDays, addMonths, currentMonth, monthBounds, toLagos } from "@/lib/attendance/nightWindow";
import { formatRange } from "@/lib/attendance/dutyTotals";
import { checkDutyRange, dutyRangeSchema, type DutyRangeInput } from "@/lib/validators/attendance";
import { useAnalytics } from "@/hooks/useAnalytics";
import PageHeader from "@/app/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import OverviewTab from "./OverviewTab";
import CoverageTab from "./CoverageTab";
import HoursTab from "./HoursTab";
import WorkloadTab from "./WorkloadTab";
import PunctualityTab from "./PunctualityTab";
import PatternsTab from "./PatternsTab";
import UsersTab from "./UsersTab";

/**
 * /analytics: admin-only metrics on users and their duty schedules. One range
 * drives every tab; every number comes from `buildDutyAnalytics` on the server.
 */

function presets(): { label: string; from: string; to: string }[] {
	const today = toLagos(new Date()).date;
	const thisMonth = monthBounds(currentMonth(new Date()));
	const lastMonth = monthBounds(addMonths(currentMonth(new Date()), -1));
	return [
		{ label: "Last 30 days", from: addDays(today, -29), to: today },
		{ label: "This month", from: thisMonth.first, to: thisMonth.last },
		{ label: "Last month", from: lastMonth.first, to: lastMonth.last },
		{ label: "Last 90 days", from: addDays(today, -89), to: today },
		{ label: "This year", from: `${today.slice(0, 4)}-01-01`, to: today },
	];
}

const TABS = [
	["overview", "Overview"],
	["coverage", "Coverage"],
	["hours", "Hours"],
	["workload", "Workload"],
	["punctuality", "Punctuality"],
	["patterns", "Patterns"],
	["users", "Users"],
] as const;

export default function AnalyticsDashboard() {
	const [initial] = presets();
	const { register, control, setValue } = useForm<DutyRangeInput>({
		resolver: zodResolver(dutyRangeSchema),
		mode: "onChange",
		defaultValues: { from: initial.from, to: initial.to },
	});
	const from = useWatch({ control, name: "from" });
	const to = useWatch({ control, name: "to" });
	const { range, error: rangeError, invalid } = checkDutyRange({ from, to });
	const { data, loading, error } = useAnalytics(range);

	const pick = (p: { from: string; to: string }) => {
		setValue("from", p.from);
		setValue("to", p.to);
	};

	return (
		<div className="space-y-6 p-4 md:p-6">
			<PageHeader
				icon={BarChart3}
				eyebrow="Admin"
				title="Analytics"
				description="Duty coverage, hours, workload, punctuality and account health for the whole team. Visible to admins only."
			/>

			<form className="flex flex-wrap items-end gap-3" onSubmit={(e) => e.preventDefault()} aria-label="Analytics date range">
				<div className="space-y-1.5">
					<Label htmlFor="an-from">From</Label>
					<Input id="an-from" type="date" className="w-40" aria-invalid={invalid.from} {...register("from")} />
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="an-to">To</Label>
					<Input id="an-to" type="date" className="w-40" aria-invalid={invalid.to} {...register("to")} />
				</div>
				<div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick ranges">
					{presets().map((p) => (
						<Button key={p.label} type="button" size="sm" variant={from === p.from && to === p.to ? "secondary" : "ghost"} onClick={() => pick(p)}>
							{p.label}
						</Button>
					))}
				</div>
			</form>

			{rangeError && (
				<p role="alert" className="text-sm text-destructive">
					{rangeError}
				</p>
			)}

			{range && (
				<p className="text-xs text-muted-foreground">
					{formatRange(range.from, range.to)}. Hours count signed-out duties only. Coverage counts shifts that have already started.
				</p>
			)}

			{error && (
				<Alert variant="destructive" role="alert">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
			)}

			{range && !error && (
				<Tabs defaultValue="overview" className="gap-5">
					<TabsList className="h-auto w-fit max-w-full justify-start overflow-x-auto">
						{TABS.map(([value, label]) => (
							<TabsTrigger key={value} value={value}>
								{label}
							</TabsTrigger>
						))}
					</TabsList>
					{loading || !data ? (
						<div className="space-y-4" aria-busy="true" aria-label="Loading analytics">
							<div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
								{Array.from({ length: 8 }, (_, i) => (
									<Skeleton key={i} className="h-24 rounded-xl" />
								))}
							</div>
							<Skeleton className="h-72 rounded-xl" />
							<div className="grid gap-4 lg:grid-cols-2">
								<Skeleton className="h-64 rounded-xl" />
								<Skeleton className="h-64 rounded-xl" />
							</div>
						</div>
					) : (
						<>
							<TabsContent value="overview"><OverviewTab data={data} /></TabsContent>
							<TabsContent value="coverage"><CoverageTab data={data} /></TabsContent>
							<TabsContent value="hours"><HoursTab data={data} /></TabsContent>
							<TabsContent value="workload"><WorkloadTab data={data} /></TabsContent>
							<TabsContent value="punctuality"><PunctualityTab data={data} /></TabsContent>
							<TabsContent value="patterns"><PatternsTab data={data} /></TabsContent>
							<TabsContent value="users"><UsersTab data={data} /></TabsContent>
						</>
					)}
				</Tabs>
			)}
		</div>
	);
}
