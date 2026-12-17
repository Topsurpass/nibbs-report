"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { CodeColumnOption, CodeSample } from "@/lib/escalation/codeColumnOptions";
import type { CodeMode } from "@/lib/escalation/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectSeparator,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

/**
 * Which column the split groups by. The analyst sees the default, can pick any
 * column in the file, and must confirm before anything is copied or downloaded:
 * the wrong column escalates every transaction to the wrong bank.
 */

export type ConfirmState = "pending" | "confirmed" | "remembered";

interface Props {
	options: CodeColumnOption[];
	column: string;
	mode: CodeMode;
	/** Match rate of the current column under the current mode, 0..1. */
	matchRate: number;
	samples: CodeSample[];
	confirm: ConfirmState;
	onColumnChange: (column: string) => void;
	onModeChange: (mode: CodeMode) => void;
	onConfirm: () => void;
	onUnconfirm: () => void;
	successfulOnly: boolean;
	onToggleSuccessfulOnly: () => void;
	filteredOut: number;
	noCode: number;
}

const MODE_LABEL: Record<CodeMode, string> = { direct: "code", prefix: "13-char prefix" };

function pct(rate: number): string {
	return `${Math.round(rate * 100)}%`;
}

function OptionLine({ o }: { o: CodeColumnOption }) {
	return (
		<span className="flex min-w-0 items-center gap-2">
			<span className="truncate">{o.column}</span>
			<span className="shrink-0 text-xs text-muted-foreground">
				{MODE_LABEL[o.mode]}, {pct(o.matchRate)} matched
			</span>
			{o.isDefault && (
				<Badge variant="secondary" className="shrink-0 text-[10px]">
					Default
				</Badge>
			)}
			{o.senderSide && (
				<Badge variant="outline" className="shrink-0 border-warning/40 text-[10px] text-warning">
					Sender side
				</Badge>
			)}
		</span>
	);
}

export default function CodeColumnPicker({
	options,
	column,
	mode,
	matchRate,
	samples,
	confirm,
	onColumnChange,
	onModeChange,
	onConfirm,
	onUnconfirm,
	successfulOnly,
	onToggleSuccessfulOnly,
	filteredOut,
	noCode,
}: Props) {
	const fallback = options.find((o) => o.isDefault) ?? null;
	const current = options.find((o) => o.column === column) ?? null;
	const suggested = options.filter((o) => o.suggested);
	const others = options.filter((o) => !o.suggested);
	const confirmed = confirm !== "pending";
	const lowMatch = column !== "" && matchRate < 0.5;

	return (
		<Card className="xl:col-start-1">
			<CardHeader>
				<CardTitle>Beneficiary bank code</CardTitle>
				<CardDescription>
					Banks are grouped by this column. Confirm it is the{" "}
					<strong className="text-foreground">beneficiary</strong> column, not the sender.
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<p className="text-sm text-muted-foreground">
					{fallback ? (
						<>
							Default:{" "}
							<code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">{fallback.column}</code>{" "}
							({MODE_LABEL[fallback.mode]}, {pct(fallback.matchRate)} matched)
						</>
					) : (
						"No default: no column looked like a beneficiary bank code. Pick one below."
					)}
				</p>

				<div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
					<div className="min-w-0 space-y-1.5">
						<label htmlFor="code-column" className="text-xs font-medium text-muted-foreground">
							Column used for grouping
						</label>
						<Select
							value={column || null}
							onValueChange={(value) => {
								if (typeof value === "string" && value) onColumnChange(value);
							}}
						>
							<SelectTrigger id="code-column" aria-label="Beneficiary bank-code column" className="w-full">
								<SelectValue placeholder="Pick a column">
									{current ? <OptionLine o={current} /> : column || undefined}
								</SelectValue>
							</SelectTrigger>
							<SelectContent>
								{suggested.length > 0 && (
									<SelectGroup>
										<SelectLabel>Suggested</SelectLabel>
										{suggested.map((o) => (
											<SelectItem key={o.column} value={o.column}>
												<OptionLine o={o} />
											</SelectItem>
										))}
									</SelectGroup>
								)}
								{suggested.length > 0 && others.length > 0 && <SelectSeparator />}
								{others.length > 0 && (
									<SelectGroup>
										<SelectLabel>Other columns</SelectLabel>
										{others.map((o) => (
											<SelectItem key={o.column} value={o.column}>
												<OptionLine o={o} />
											</SelectItem>
										))}
									</SelectGroup>
								)}
							</SelectContent>
						</Select>
					</div>

					<div className="space-y-1.5">
						<p className="text-xs font-medium text-muted-foreground">Cell holds</p>
						<RadioGroup
							value={mode}
							onValueChange={(value) => {
								if (value === "direct" || value === "prefix") onModeChange(value);
							}}
							className="flex h-9 items-center gap-4"
							aria-label="How the column holds the bank code"
						>
							<label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
								<RadioGroupItem value="direct" />
								Code (3 chars)
							</label>
							<label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
								<RadioGroupItem value="prefix" />
								First 3 of 13 chars
							</label>
						</RadioGroup>
					</div>
				</div>

				{samples.length > 0 && (
					<div className="space-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2">
						<p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
							First rows read as
						</p>
						<ul className="space-y-0.5 text-sm">
							{samples.map((s, i) => (
								<li key={`${s.raw}-${i}`} className="flex min-w-0 items-center gap-2">
									<span className="truncate font-mono text-xs text-muted-foreground">{s.raw}</span>
									<span className="text-muted-foreground">→</span>
									{s.code ? (
										<>
											<span className="font-mono text-xs text-foreground">{s.code}</span>
											<span className={cn("truncate", s.bank ? "text-foreground" : "text-warning")}>
												{s.bank || "unknown code"}
											</span>
										</>
									) : (
										<span className="text-warning">no bank code</span>
									)}
								</li>
							))}
						</ul>
					</div>
				)}

				{current?.senderSide && (
					<p className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs font-medium text-warning">
						<AlertTriangle className="mt-px size-3.5 shrink-0" />
						This looks like the sender&rsquo;s bank. Grouping by it sends every escalation to the sending bank.
					</p>
				)}
				{lowMatch && !current?.senderSide && (
					<p className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs font-medium text-warning">
						<AlertTriangle className="mt-px size-3.5 shrink-0" />
						Only {pct(matchRate)} of this column reads as a known bank code. Check the column and the &ldquo;Cell
						holds&rdquo; setting.
					</p>
				)}

				<div className="flex flex-wrap items-center justify-between gap-3">
					{confirmed ? (
						<div className="flex items-center gap-3">
							<p className="flex items-center gap-1.5 text-sm font-medium text-success">
								<CheckCircle2 className="size-4" />
								{confirm === "remembered" ? "Confirmed last time for this file layout" : "Confirmed"}
							</p>
							<Button type="button" variant="ghost" size="sm" onClick={onUnconfirm}>
								Change
							</Button>
						</div>
					) : (
						<div className="flex flex-wrap items-center gap-3">
							<Button type="button" onClick={onConfirm} disabled={!column}>
								<CheckCircle2 className="size-4" />
								Use this column
							</Button>
							<span className="text-xs text-muted-foreground">Downloads and copy unlock once you confirm.</span>
						</div>
					)}
					<label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
						<Checkbox checked={successfulOnly} onCheckedChange={onToggleSuccessfulOnly} />
						Successful only
						{filteredOut > 0 && (
							<span className="text-xs text-muted-foreground">({filteredOut.toLocaleString()} hidden)</span>
						)}
					</label>
				</div>

				{noCode > 0 && (
					<p className="rounded-lg bg-warning/10 px-3 py-2 text-xs font-medium text-warning">
						{noCode.toLocaleString()} row{noCode === 1 ? " has" : "s have"} no readable bank code and{" "}
						{noCode === 1 ? "is" : "are"} not in any file. Check the column above.
					</p>
				)}
			</CardContent>
		</Card>
	);
}
