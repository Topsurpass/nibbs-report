// Weekly schedule eval: a seeded random register for 12 analysts over 26 weeks.
//
// Proves the week view can never disagree with Duty totals: every duty lands in
// exactly one day cell of exactly one week, each week's counts equal
// summarizeDuties over that Monday-to-Sunday range, the weeks add up to the
// whole span, mornings only appear at weekends, and the Excel totals row equals
// the on-screen totals.
//
//   npm run eval:weekly-schedule            (seed 7)
//   npm run eval:weekly-schedule -- 42      (another seed)
//
// Pure: no DB, no server.

const { summarizeWeek, weekStart, buildWeeklyExport, buildWeeklyImage } = await import(
	"../src/lib/attendance/weeklySchedule.ts"
);
const { summarizeDuties } = await import("../src/lib/attendance/dutyTotals.ts");
const { addDays } = await import("../src/lib/attendance/nightWindow.ts");
const { shiftRunsOn, isWeekendDate, SHIFTS } = await import("../src/lib/attendance/shifts.ts");

const seed = Number(process.argv[2] ?? 7);
let state = seed >>> 0 || 1;
const rand = () => {
	// mulberry32
	state = (state + 0x6d2b79f5) >>> 0;
	let t = state;
	t = Math.imul(t ^ (t >>> 15), t | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const people = Array.from({ length: 12 }, (_, i) => ({
	id: `u${i + 1}`,
	firstName: ["Ada", "Bode", "Chi", "Dayo", "Efe", "Femi", "Gbenga", "Halima", "Ife", "Jide", "Kemi", "Lola"][i],
	lastName: "Test",
	email: `u${i + 1}@example.com`,
}));
const START = { morning: "07:00", afternoon: "11:00", night: "19:00" };

const FIRST = "2026-06-29"; // a Monday
const WEEKS = 26;
const LAST = addDays(FIRST, WEEKS * 7 - 1);
const entries = [];
// Start a few days early and end a few late so out-of-span rows must be ignored.
for (let d = addDays(FIRST, -3); d <= addDays(LAST, 3); d = addDays(d, 1)) {
	for (const shift of SHIFTS) {
		if (!shiftRunsOn(shift, d)) continue;
		for (const p of people) {
			if (rand() > 0.12) continue;
			const inAt = new Date(`${d}T${START[shift]}:00.000Z`);
			const open = rand() < 0.08;
			entries.push({
				id: `${p.id}-${shift}-${d}`,
				userId: p.id,
				shift,
				nightDate: d,
				signedInAt: inAt.toISOString(),
				signedOutAt: open ? null : new Date(inAt.getTime() + (4 + Math.floor(rand() * 8)) * 3_600_000).toISOString(),
				source: "self",
				note: null,
				recordedBy: null,
			});
		}
	}
}
const inSpan = entries.filter((e) => e.nightDate >= FIRST && e.nightDate <= LAST);

let failures = 0;
const check = (ok, good, bad) => {
	if (ok) console.log(`  ✓ ${good}`);
	else {
		failures++;
		console.error(`  ✗ ${bad}`);
	}
};
const key = (r) => JSON.stringify([r.person.id, r.counts, r.total, r.open, r.totalMinutes]);

console.log(`=== weekly schedule · seed ${seed} · ${people.length} analysts · ${WEEKS} weeks · ${inSpan.length} duties in span ===`);

const cellHits = new Map();
const sumCounts = new Map(people.map((p) => [p.id, { total: 0, minutes: 0 }]));
let weekMismatch = 0;
let morningOnWeekday = 0;
let rosterMismatch = 0;
let excelMismatch = 0;
let imageMismatch = 0;
let mondayBad = 0;

for (let w = 0; w < WEEKS; w++) {
	const monday = addDays(FIRST, w * 7);
	// Any day of the week opens the same week.
	for (let i = 0; i < 7; i++) if (weekStart(addDays(monday, i)) !== monday) mondayBad++;

	const s = summarizeWeek(people, entries, addDays(monday, Math.floor(rand() * 7)));
	for (const r of s.rows) {
		for (const d of s.days) {
			for (const shift of r.byDay[d]) {
				const k = `${r.person.id}-${shift}-${d}`;
				cellHits.set(k, (cellHits.get(k) ?? 0) + 1);
				if (shift === "morning" && !isWeekendDate(d)) morningOnWeekday++;
			}
		}
		const acc = sumCounts.get(r.person.id);
		acc.total += r.total;
		acc.minutes += r.totalMinutes;
	}

	// 2. Same as Duty totals over the same seven days.
	const range = entries.filter((e) => e.nightDate >= s.monday && e.nightDate <= s.sunday);
	const duties = summarizeDuties(people, range).filter((r) => r.total > 0);
	if (s.rows.map(key).join() !== duties.map(key).join()) weekMismatch++;

	// 5. Rows + idle = roster, no one twice.
	const ids = [...s.rows.map((r) => r.person.id), ...s.idle.map((p) => p.id)];
	if (ids.length !== people.length || new Set(ids).size !== people.length) rosterMismatch++;

	// 6. Excel totals row = on-screen totals; image totals agree too.
	const x = buildWeeklyExport({ week: monday, people, entries, scope: "all", generatedAt: new Date() });
	const t = x.schedule.aoa[x.schedule.totalsRow - 1];
	const expected = ["TOTAL", ...s.perDay, ...SHIFTS.map((sh) => s.totals.counts[sh]), s.totals.total];
	if (JSON.stringify(t.slice(0, -1)) !== JSON.stringify(expected)) excelMismatch++;
	const img = buildWeeklyImage({ week: monday, summary: s, scope: "all", generatedAt: new Date() });
	if (JSON.stringify(img.totals) !== JSON.stringify(expected.map(String)) || img.rows.length !== s.rows.length) imageMismatch++;
}

// 1. Every in-span duty in exactly one cell, nothing else.
const missing = inSpan.filter((e) => cellHits.get(`${e.userId}-${e.shift}-${e.nightDate}`) !== 1).length;
const extra = cellHits.size - inSpan.length;
check(missing === 0 && extra === 0, `every one of ${inSpan.length} duties sits in exactly one day cell`, `${missing} duties missing or doubled, ${extra} extra cells`);
check(mondayBad === 0, "every day of every week opens on that week's Monday", `${mondayBad} days snapped to the wrong Monday`);
check(weekMismatch === 0, `all ${WEEKS} weeks match summarizeDuties for the same Mon to Sun`, `${weekMismatch} weeks disagree with Duty totals`);

// 3. Weeks add up to the whole span.
const whole = summarizeDuties(people, inSpan);
const sumBad = whole.filter((r) => {
	const acc = sumCounts.get(r.person.id);
	return acc.total !== r.total || acc.minutes !== r.totalMinutes;
}).length;
check(sumBad === 0, `the ${WEEKS} weeks add up to Duty totals over the whole span (${whole.reduce((n, r) => n + r.total, 0)} duties)`, `${sumBad} analysts' weekly sums differ from the span total`);

check(morningOnWeekday === 0, "weekend-morning chips appear only on Saturdays and Sundays", `${morningOnWeekday} morning chips on a weekday`);
check(rosterMismatch === 0, "listed analysts plus 'no duty' names equal the roster every week", `${rosterMismatch} weeks lose or repeat an analyst`);
check(excelMismatch === 0, "Excel totals row equals the on-screen totals every week", `${excelMismatch} weeks where the Excel totals differ`);
check(imageMismatch === 0, "image totals and rows equal the on-screen table every week", `${imageMismatch} weeks where the image differs`);

if (failures) {
	console.error(`\n✗ ${failures} invariant(s) failed`);
	process.exit(1);
}
console.log("\n✓ all invariants hold");
