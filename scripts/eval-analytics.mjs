// Analytics eval: a seeded register for 15 analysts over 180 days, with gaps,
// late sign-ins, early sign-outs, open duties and admin entries.
//
// Proves every view on /analytics tells the same story: KPI totals equal the
// sums of every chart series, coverage recounts independently, per-analyst
// numbers equal Duty totals, hours per week/month/analyst/duty all add up, no
// future slot is counted, nothing is NaN, and additive metrics over two halves
// equal the whole.
//
//   npm run eval:analytics            (seed 3)
//   npm run eval:analytics -- 99      (another seed)
//
// Pure: no DB, no server.

const { buildDutyAnalytics } = await import("../src/lib/analytics/dutyAnalytics.ts");
const { summarizeDuties } = await import("../src/lib/attendance/dutyTotals.ts");
const { addDays } = await import("../src/lib/attendance/nightWindow.ts");
const { shiftRunsOn, shiftOpensAt, shiftClosesAt, SHIFTS } = await import("../src/lib/attendance/shifts.ts");

const seed = Number(process.argv[2] ?? 3);
let state = seed >>> 0 || 1;
const rand = () => {
	state = (state + 0x6d2b79f5) >>> 0;
	let t = state;
	t = Math.imul(t ^ (t >>> 15), t | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const people = Array.from({ length: 15 }, (_, i) => ({
	id: `u${i + 1}`,
	firstName: `Analyst${i + 1}`,
	lastName: "Test",
	email: `u${i + 1}@example.com`,
	role: i === 0 ? "admin" : "analyst",
	isActive: i !== 14,
	mustChangePassword: i % 6 === 0,
	createdAt: new Date(Date.UTC(2026, i % 6, 3)).toISOString(),
}));

const FROM = "2026-06-01";
const TO = addDays(FROM, 179);
// "now" sits 20 days before the range ends, so the tail must not count as uncovered.
const NOW = new Date(shiftOpensAt("afternoon", addDays(TO, -20)).getTime() + 30 * 60_000).toISOString();

const entries = [];
const weight = people.map(() => 0.3 + rand() * 1.4); // uneven workloads
for (let d = FROM; d <= addDays(TO, -21); d = addDays(d, 1)) {
	for (const shift of SHIFTS) {
		if (!shiftRunsOn(shift, d)) continue;
		if (rand() < 0.12) continue; // uncovered slot
		const n = rand() < 0.15 ? 2 : 1;
		const used = new Set();
		for (let k = 0; k < n; k++) {
			let p;
			do p = people[Math.floor(rand() * people.length)];
			while (used.has(p.id) || rand() > weight[Number(p.id.slice(1)) - 1] / 1.7);
			used.add(p.id);
			const open = shiftOpensAt(shift, d).getTime();
			const close = shiftClosesAt(shift, d).getTime();
			const inAt = open + Math.round((rand() < 0.75 ? rand() * 14 : rand() * 120) - 3) * 60_000;
			const r = rand();
			const outAt = r < 0.07 ? null : r < 0.2 ? close - Math.round(rand() * 120) * 60_000 : close + Math.round(rand() * 25) * 60_000;
			const admin = rand() < 0.06;
			entries.push({
				id: `${p.id}-${shift}-${d}`,
				userId: p.id,
				shift,
				nightDate: d,
				signedInAt: new Date(inAt).toISOString(),
				signedOutAt: outAt === null ? null : new Date(outAt).toISOString(),
				source: admin ? "admin" : "self",
				note: admin ? "added later" : null,
				recordedBy: admin ? "u1" : null,
			});
		}
	}
}
const activity = people.slice(0, 12).map((p, i) => ({
	userId: p.id,
	lastSignInAt: new Date(Date.parse(NOW) - i * 86_400_000).toISOString(),
	activeSessions: i % 3,
	signInsByWeek: { "2026-06-01": 2 + (i % 3), "2026-07-06": 1 },
}));

let failures = 0;
const check = (ok, good, bad) => {
	if (ok) console.log(`  ✓ ${good}`);
	else {
		failures++;
		console.error(`  ✗ ${bad}`);
	}
};
const sum = (xs, f = (x) => x) => xs.reduce((n, x) => n + f(x), 0);

const a = buildDutyAnalytics({ from: FROM, to: TO, now: NOW, people, entries, activity });
const k = a.kpis;
console.log(`=== analytics · seed ${seed} · ${people.length} users · ${a.range.days} days · ${entries.length} duties ===`);

// 1. Duty counts agree everywhere.
const dowTotal = sum(a.dayOfWeek, (r) => sum(SHIFTS, (s) => r.counts[s]));
const counts = [k.duties, sum(a.volume.points, (p) => p.total), sum(a.people, (p) => p.total), sum(a.shifts, (s) => s.duties), dowTotal, a.duties.length, a.mix.weekday + a.mix.weekend];
check(new Set(counts).size === 1 && k.duties === entries.length, `duty count agrees across KPI, volume, analysts, shift mix, heatmap, table, weekday/weekend (${k.duties})`, `duty counts disagree: ${counts.join(", ")}`);

// 2. Coverage recount.
let slots = 0;
let covered = 0;
const keyed = new Set(entries.map((e) => `${e.nightDate}|${e.shift}`));
for (let d = FROM; d <= TO; d = addDays(d, 1)) {
	for (const s of SHIFTS) {
		if (!shiftRunsOn(s, d) || shiftOpensAt(s, d).getTime() > Date.parse(NOW)) continue;
		slots++;
		if (keyed.has(`${d}|${s}`)) covered++;
	}
}
check(k.slots === slots && k.covered === covered && k.covered + k.uncovered === k.slots, `coverage recount matches: ${covered} of ${slots} shifts (${Math.round((covered / slots) * 100)}%)`, `coverage ${k.covered}/${k.slots} vs recount ${covered}/${slots}`);
check(sum(a.coverage.weeks, (w) => w.slots) === k.slots && sum(a.shifts, (s) => s.slots) === k.slots, "weekly and per-shift slots add up to the total", "weekly or per-shift slots don't add up");

// 3. Per-analyst = Duty totals.
const ref = summarizeDuties(people, entries).filter((r) => r.total > 0);
const bad = ref.filter((r) => {
	const p = a.people.find((x) => x.id === r.person.id);
	return !p || p.total !== r.total || p.minutes !== r.totalMinutes || JSON.stringify(p.counts) !== JSON.stringify(r.counts);
}).length;
check(bad === 0, `all ${ref.length} analysts' counts and hours equal Duty totals`, `${bad} analysts differ from Duty totals`);

// 4. Histograms.
const histBad = a.shifts.filter((s) => sum(s.duration, (b) => b.count) !== s.signedOut || sum(s.delay, (b) => b.count) !== s.delayMeasured).length;
check(histBad === 0, "duration and sign-in histograms add up to their duties", `${histBad} shift histograms don't add up`);

// 5. Hours agree everywhere.
const refMinutes = sum(ref, (r) => r.totalMinutes);
const hours = [k.minutes, refMinutes, sum(a.hoursByWeek, (p) => p.total), sum(a.hoursByMonth, (p) => p.total), sum(a.people, (p) => p.minutes), sum(a.duties, (d) => d.minutes ?? 0), sum(a.shifts, (s) => s.minutes), sum(a.people, (p) => sum(Object.values(p.minutesByWeek))), sum(a.people, (p) => sum(Object.values(p.minutesByMonth)))];
check(new Set(hours).size === 1, `hours agree across KPI, Duty totals, per week, per month, per analyst, per duty, per shift (${Math.round(k.minutes / 60)}h)`, `hours disagree: ${hours.join(", ")}`);

// 6. No future slots, no NaN.
const json = JSON.stringify(a);
check(a.coverage.slots.every((s) => shiftOpensAt(s.shift, s.date).getTime() <= Date.parse(NOW)), "no shift after 'now' is counted", "a future shift was counted");
check(!/NaN|Infinity/.test(json) && !json.includes("null,null,null,null"), "no NaN or Infinity anywhere in the output", "NaN or Infinity in the output");

// 7. Two halves add up to the whole (additive metrics).
const mid = addDays(FROM, 89);
const h1 = buildDutyAnalytics({ from: FROM, to: mid, now: NOW, people, entries: entries.filter((e) => e.nightDate <= mid), activity });
const h2 = buildDutyAnalytics({ from: addDays(mid, 1), to: TO, now: NOW, people, entries: entries.filter((e) => e.nightDate > mid), activity });
const additive = ["duties", "minutes", "slots", "covered", "uncovered", "neverSignedOut", "adminRecorded"];
const split = additive.filter((m) => h1.kpis[m] + h2.kpis[m] !== k[m]);
check(split.length === 0, `two halves add up to the whole for ${additive.join(", ")}`, `halves don't add up for: ${split.join(", ")}`);

// 8. Per-shift rankings add up to the shift totals and leaders hold the max.
const rankBad = a.leaders.byShift.filter((r) => {
	const st = a.shifts.find((s) => s.shift === r.shift);
	const max = Math.max(0, ...a.people.map((p) => p.counts[r.shift]));
	return sum(r.rows, (x) => x.value) !== st.duties || r.leaders.some((l) => l.value !== max) || a.people.filter((p) => p.counts[r.shift] === max && max > 0).length !== r.leaders.length;
}).length;
check(rankBad === 0, `per-shift rankings add up to shift totals; every tied leader is listed (${a.leaders.byShift.map((r) => r.shift + ":" + r.leaders.map((l) => l.name).join("/")).join(", ")})`, `${rankBad} shift rankings are wrong`);

// Sanity on the workload signal the seed builds in.
check(a.fairness.cv > 0 && a.fairness.spread > 0, `uneven seeded workload is detected (variation ${Math.round(a.fairness.cv * 100)}%, spread ${a.fairness.spread})`, "fairness metrics missed an uneven workload");
check(a.people.some((p) => p.inactive), `the 20-day tail flags inactive analysts (${a.people.filter((p) => p.inactive).length})`, "no one flagged after 20 days without duties");

if (failures) {
	console.error(`\n✗ ${failures} invariant(s) failed`);
	process.exit(1);
}
console.log("\n✓ all invariants hold");
