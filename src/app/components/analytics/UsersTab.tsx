"use client";

import { KeyRound, LogIn, UserCheck, UserX } from "lucide-react";
import type { DutyAnalytics } from "@/lib/analytics/dutyAnalytics";
import { Badge } from "@/components/ui/badge";
import StatTile from "@/app/components/layout/StatTile";
import ChartCard from "./ChartCard";
import { DataTable, Donut, TrendLine, ValueBar } from "./charts";
import { hm, lagosStamp } from "./format";

/** Account health: status, roles, growth, sign-in activity and every user. */
export default function UsersTab({ data }: { data: DutyAnalytics }) {
	const a = data.accounts;
	const caveat = "Sign-ins come from sessions still on file; logging out or changing a password removes old ones.";

	return (
		<div className="space-y-6">
			<div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
				<StatTile icon={UserCheck} label="Active accounts" value={a.active} hint={`${a.admins} admin${a.admins === 1 ? "" : "s"} · ${a.analysts} analysts`} />
				<StatTile icon={UserX} label="Access revoked" value={a.revoked} hint="history kept" />
				<StatTile icon={KeyRound} label="Pending password change" value={a.pendingPassword} tone={a.pendingPassword ? "warning" : "default"} hint="active accounts" />
				<StatTile icon={LogIn} label="Never signed in" value={a.neverSignedIn} tone={a.neverSignedIn ? "warning" : "default"} hint="no session on file" />
			</div>

			<div className="grid gap-6 lg:grid-cols-3">
				<ChartCard title="Account status">
					<Donut
						data={[
							{ key: "active", value: a.active },
							{ key: "revoked", value: a.revoked },
						]}
						config={{ active: { label: "Active", color: "var(--success)" }, revoked: { label: "Revoked", color: "var(--muted-foreground)" } }}
						centerLabel="accounts"
					/>
				</ChartCard>
				<ChartCard title="Roles">
					<Donut
						data={[
							{ key: "analyst", value: a.analysts },
							{ key: "admin", value: a.admins },
						]}
						config={{ analyst: { label: "Analysts", color: "var(--brand-teal)" }, admin: { label: "Admins", color: "var(--primary)" } }}
						centerLabel="users"
					/>
				</ChartCard>
				<ChartCard title="Accounts created per month" description="All time.">
					<ValueBar data={a.createdByMonth} xKey="label" yKey="count" config={{ count: { label: "Accounts", color: "var(--primary)" } }} height={220} />
				</ChartCard>
			</div>

			<ChartCard title="Sign-ins per week" description={caveat} empty={a.signInsByWeek.every((w) => w.count === 0) ? "No sign-ins on file in this period." : null}>
				<TrendLine data={a.signInsByWeek} xKey="label" config={{ count: { label: "Sign-ins", color: "var(--brand-teal)" } }} />
			</ChartCard>

			<ChartCard title={`Users (${a.total})`} description={caveat}>
				<div className="max-h-[32rem] overflow-auto">
					<DataTable
						rows={a.users}
						rowKey={(u) => u.id}
						columns={[
							{ label: "Name", cell: (u) => <span className="font-medium text-foreground">{u.name}</span> },
							{ label: "Email", cell: (u) => <span className="text-muted-foreground">{u.email}</span> },
							{ label: "Role", cell: (u) => (u.role === "admin" ? "Admin" : "Analyst") },
							{
								label: "Status",
								cell: (u) =>
									u.isActive ? (
										u.mustChangePassword ? <Badge variant="outline" className="border-warning/40 text-warning">Password change due</Badge> : <Badge variant="secondary">Active</Badge>
									) : (
										<Badge variant="outline">Revoked</Badge>
									),
							},
							{ label: "Last sign-in", cell: (u) => lagosStamp(u.lastSignInAt) },
							{ label: "Sign-ins", cell: (u) => u.signInsInRange, align: "right" },
							{ label: "Duties", cell: (u) => u.dutiesInRange, align: "right" },
							{ label: "Hours", cell: (u) => hm(u.minutesInRange), align: "right" },
							{ label: "Joined", cell: (u) => lagosStamp(u.createdAt).split(",")[0] },
						]}
					/>
				</div>
			</ChartCard>
		</div>
	);
}
