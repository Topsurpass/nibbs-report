"use client";

import type { ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, XAxis, YAxis } from "recharts";
import {
	ChartContainer,
	ChartLegend,
	ChartLegendContent,
	ChartTooltip,
	ChartTooltipContent,
	type ChartConfig,
} from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SHIFTS } from "@/lib/attendance/shifts";
import { cn } from "@/lib/utils";
import { SHIFT_CHART } from "./format";

/**
 * The few chart shapes the analytics page uses, built on the shadcn chart
 * wrapper (Recharts). Colours come from CSS variables, so light and dark both
 * work, and every chart takes plain rows from the analytics model.
 */

type Row = Record<string, string | number | null>;

const axis = { tickLine: false, axisLine: false, tickMargin: 8 } as const;

/** Bars stacked by shift (morning / afternoon / night), vertical or horizontal. */
export function ShiftStackedBar({
	data,
	xKey,
	horizontal = false,
	unit = "",
	height = 260,
	className,
}: {
	data: Row[];
	xKey: string;
	horizontal?: boolean;
	unit?: string;
	height?: number;
	className?: string;
}) {
	const fmt = (v: unknown) => `${v}${unit}`;
	return (
		<ChartContainer config={SHIFT_CHART} className={cn("aspect-auto w-full", className)} style={{ height }}>
			<BarChart data={data} layout={horizontal ? "vertical" : "horizontal"} margin={{ left: horizontal ? 8 : 0, right: 12 }}>
				<CartesianGrid vertical={horizontal} horizontal={!horizontal} />
				{horizontal ? (
					<>
						<XAxis type="number" {...axis} tickFormatter={fmt} allowDecimals={false} />
						<YAxis type="category" dataKey={xKey} {...axis} width={130} interval={0} />
					</>
				) : (
					<>
						<XAxis dataKey={xKey} {...axis} minTickGap={12} />
						<YAxis {...axis} width={40} tickFormatter={fmt} allowDecimals={unit !== ""} />
					</>
				)}
				<ChartTooltip cursor={{ fillOpacity: 0.4 }} content={<ChartTooltipContent />} />
				<ChartLegend itemSorter={null} content={<ChartLegendContent />} />
				{SHIFTS.map((s, i) => (
					<Bar
						key={s}
						dataKey={s}
						stackId="shift"
						fill={`var(--color-${s})`}
						radius={i === SHIFTS.length - 1 ? (horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]) : 0}
						maxBarSize={horizontal ? 22 : 48}
					/>
				))}
			</BarChart>
		</ChartContainer>
	);
}

/** One series of bars. `colorKey` picks a per-row colour key from `config`. */
export function ValueBar({
	data,
	xKey,
	yKey,
	config,
	unit = "",
	horizontal = false,
	colorKey,
	height = 240,
	decimals = false,
	reference,
}: {
	data: Row[];
	xKey: string;
	yKey: string;
	config: ChartConfig;
	unit?: string;
	horizontal?: boolean;
	colorKey?: string;
	height?: number;
	decimals?: boolean;
	/** A dashed marker line, e.g. an equal share. */
	reference?: { value: number; label: string };
}) {
	const fmt = (v: unknown) => `${v}${unit}`;
	return (
		<ChartContainer config={config} className="aspect-auto w-full" style={{ height }}>
			<BarChart data={data} layout={horizontal ? "vertical" : "horizontal"} margin={{ left: horizontal ? 8 : 0, right: 16, top: reference ? 20 : 5 }}>
				<CartesianGrid vertical={horizontal} horizontal={!horizontal} />
				{horizontal ? (
					<>
						<XAxis type="number" {...axis} tickFormatter={fmt} allowDecimals={decimals} />
						<YAxis type="category" dataKey={xKey} {...axis} width={130} interval={0} />
					</>
				) : (
					<>
						<XAxis dataKey={xKey} {...axis} minTickGap={8} />
						<YAxis {...axis} width={44} tickFormatter={fmt} allowDecimals={decimals} />
					</>
				)}
				<ChartTooltip cursor={{ fillOpacity: 0.4 }} content={<ChartTooltipContent />} />
				{reference && (
					<ReferenceLine
						{...(horizontal ? { x: reference.value } : { y: reference.value })}
						stroke="var(--foreground)"
						strokeOpacity={0.55}
						strokeDasharray="4 4"
						label={{ value: reference.label, position: horizontal ? "top" : "right", fill: "var(--muted-foreground)", fontSize: 11 }}
						ifOverflow="extendDomain"
					/>
				)}
				<Bar dataKey={yKey} fill={`var(--color-${yKey})`} radius={horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={horizontal ? 22 : 48}>
					{colorKey && data.map((row, i) => <Cell key={i} fill={`var(--color-${String(row[colorKey])})`} />)}
				</Bar>
			</BarChart>
		</ChartContainer>
	);
}

/** Lines over time, one per key in `config`. */
export function TrendLine({
	data,
	xKey,
	config,
	unit = "",
	height = 240,
	domain,
}: {
	data: Row[];
	xKey: string;
	config: ChartConfig;
	unit?: string;
	height?: number;
	domain?: [number, number];
}) {
	const keys = Object.keys(config);
	const fmt = (v: unknown) => `${v}${unit}`;
	return (
		<ChartContainer config={config} className="aspect-auto w-full" style={{ height }}>
			<LineChart data={data} margin={{ left: 0, right: 12, top: 8 }}>
				<CartesianGrid vertical={false} />
				<XAxis dataKey={xKey} {...axis} minTickGap={12} />
				<YAxis {...axis} width={44} tickFormatter={fmt} domain={domain} />
				<ChartTooltip content={<ChartTooltipContent />} />
				{keys.length > 1 && <ChartLegend itemSorter={null} content={<ChartLegendContent />} />}
				{keys.map((k) => (
					<Line key={k} dataKey={k} type="monotone" stroke={`var(--color-${k})`} strokeWidth={2} dot={data.length <= 16} connectNulls />
				))}
			</LineChart>
		</ChartContainer>
	);
}

/** Donut with the total in the middle. Rows: { key, value }. */
export function Donut({
	data,
	config,
	centerLabel,
	height = 220,
}: {
	data: { key: string; value: number }[];
	config: ChartConfig;
	centerLabel: string;
	height?: number;
}) {
	const total = data.reduce((n, d) => n + d.value, 0);
	return (
		<div className="relative">
			<ChartContainer config={config} className="mx-auto aspect-auto w-full" style={{ height }}>
				<PieChart>
					<ChartTooltip content={<ChartTooltipContent nameKey="key" hideLabel />} />
					<Pie data={data} dataKey="value" nameKey="key" innerRadius="58%" outerRadius="85%" strokeWidth={2} paddingAngle={data.length > 1 ? 2 : 0}>
						{data.map((d) => (
							<Cell key={d.key} fill={`var(--color-${d.key})`} />
						))}
					</Pie>
					<ChartLegend itemSorter={null} content={<ChartLegendContent nameKey="key" />} />
				</PieChart>
			</ChartContainer>
			<div className="pointer-events-none absolute inset-x-0 top-[38%] text-center">
				<p className="tnum text-2xl font-bold text-foreground">{total.toLocaleString()}</p>
				<p className="text-[11px] text-muted-foreground">{centerLabel}</p>
			</div>
		</div>
	);
}

export interface Column<T> {
	label: string;
	cell: (row: T) => ReactNode;
	align?: "left" | "right" | "center";
	className?: string;
}

/** Compact table for a chart's "Table" view and the detail tables. */
export function DataTable<T>({
	rows,
	columns,
	rowKey,
	footer,
	empty = "Nothing to show.",
	className,
}: {
	rows: T[];
	columns: Column<T>[];
	rowKey: (row: T, i: number) => string;
	footer?: ReactNode[];
	empty?: string;
	className?: string;
}) {
	const align = (a?: string) => (a === "right" ? "text-right tnum" : a === "center" ? "text-center" : "");
	return (
		<Table className={className}>
			<TableHeader className="sticky top-0 z-10 bg-card">
				<TableRow className="hover:bg-transparent">
					{columns.map((c) => (
						<TableHead key={c.label} className={cn("whitespace-nowrap text-[11px] uppercase tracking-wide", align(c.align))}>
							{c.label}
						</TableHead>
					))}
				</TableRow>
			</TableHeader>
			<TableBody>
				{rows.length === 0 && (
					<TableRow className="hover:bg-transparent">
						<TableCell colSpan={columns.length} className="py-6 text-center text-muted-foreground">
							{empty}
						</TableCell>
					</TableRow>
				)}
				{rows.map((r, i) => (
					<TableRow key={rowKey(r, i)}>
						{columns.map((c) => (
							<TableCell key={c.label} className={cn("whitespace-nowrap", align(c.align), c.className)}>
								{c.cell(r)}
							</TableCell>
						))}
					</TableRow>
				))}
			</TableBody>
			{footer && rows.length > 0 && (
				<TableFooter className="bg-primary/5">
					<TableRow className="hover:bg-transparent">
						{footer.map((f, i) => (
							<TableCell key={i} className={cn("whitespace-nowrap font-bold", align(columns[i]?.align))}>
								{f}
							</TableCell>
						))}
					</TableRow>
				</TableFooter>
			)}
		</Table>
	);
}
