"use client";

import { useState, type ReactNode } from "react";
import { Table2, BarChart3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface Props {
	title: string;
	description?: ReactNode;
	/** Same numbers as a table, shown by the "Table" toggle. */
	table?: ReactNode;
	/** Replaces the body when there is nothing to plot. */
	empty?: string | null;
	className?: string;
	children: ReactNode;
}

/** One chart in a card, with an accessible title and an optional table view. */
export default function ChartCard({ title, description, table, empty, className, children }: Props) {
	const [asTable, setAsTable] = useState(false);
	return (
		<Card className={cn("gap-3", className)} role="figure" aria-label={title}>
			<CardHeader>
				<CardTitle className="text-base">{title}</CardTitle>
				{description && <CardDescription>{description}</CardDescription>}
				{table && !empty && (
					<CardAction>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setAsTable((v) => !v)}
							aria-pressed={asTable}
						>
							{asTable ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}
							{asTable ? "Chart" : "Table"}
						</Button>
					</CardAction>
				)}
			</CardHeader>
			<CardContent>
				{empty ? (
					<p className="py-10 text-center text-sm text-muted-foreground">{empty}</p>
				) : asTable && table ? (
					<div className="max-h-80 overflow-auto">{table}</div>
				) : (
					children
				)}
			</CardContent>
		</Card>
	);
}
