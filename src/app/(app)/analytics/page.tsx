import { redirect } from "next/navigation";
import AnalyticsDashboard from "@/app/components/analytics/AnalyticsDashboard";
import { getSessionUser } from "@/services/auth/sessions";

export const dynamic = "force-dynamic";

// Analytics ("/analytics"): admins only. Analysts are bounced to the audit.
export default async function AnalyticsPage() {
	const user = await getSessionUser();
	if (!user) redirect("/login");
	if (user.role !== "admin") redirect("/");

	return <AnalyticsDashboard />;
}
