import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLeaders, MIN_SIGN_INS, type LeaderInput } from "./shiftLeaders.ts";

const p = (id: string, name: string, c: [number, number, number], extra: Partial<LeaderInput> = {}): LeaderInput => ({
	id,
	name,
	isActive: true,
	role: "analyst",
	counts: { morning: c[0], afternoon: c[1], night: c[2] },
	minutesByShift: { morning: c[0] * 360, afternoon: c[1] * 480, night: c[2] * 720 },
	total: c[0] + c[1] + c[2],
	minutes: c[0] * 360 + c[1] * 480 + c[2] * 720,
	weekend: c[0],
	onTime: 0,
	delayMeasured: 0,
	...extra,
});

const team = [
	p("a", "Ada", [2, 1, 5], { onTime: 4, delayMeasured: 5 }),
	p("b", "Bode", [0, 6, 5], { onTime: 9, delayMeasured: 10 }),
	p("c", "Chi", [1, 3, 0], { onTime: 2, delayMeasured: 2 }), // too few sign-ins to rank
	p("d", "Dee", [0, 0, 0], { role: "admin" }),
	p("e", "Eve", [0, 0, 0], { isActive: false }),
];

test("ranks each shift, most first, and keeps ties as joint leaders", () => {
	const L = buildLeaders(team);
	const night = L.byShift.find((s) => s.shift === "night")!;
	assert.deepEqual(night.rows.map((r) => [r.name, r.value, r.rank]), [["Ada", 5, 1], ["Bode", 5, 1]]);
	assert.deepEqual(night.leaders.map((r) => r.name), ["Ada", "Bode"]);
	assert.equal(night.total, 10);
	assert.equal(night.rows[0].share, 0.5);
	const aft = L.byShift.find((s) => s.shift === "afternoon")!;
	assert.deepEqual(aft.rows.map((r) => [r.name, r.rank]), [["Bode", 1], ["Chi", 2], ["Ada", 3]]);
	assert.deepEqual(aft.leaders.map((r) => r.name), ["Bode"]);
	assert.equal(aft.rows[0].minutes, 6 * 480);
});

test("competition ranking skips after a tie (1, 1, 3)", () => {
	const L = buildLeaders([p("x", "X", [0, 0, 3]), p("y", "Y", [0, 0, 3]), p("z", "Z", [0, 0, 1])]);
	assert.deepEqual(L.byShift[2].rows.map((r) => r.rank), [1, 1, 3]);
});

test("'never did it' lists active analysts only", () => {
	const L = buildLeaders(team);
	assert.deepEqual(L.byShift.find((s) => s.shift === "morning")!.never, ["Bode"]);
	assert.deepEqual(L.byShift.find((s) => s.shift === "night")!.never, ["Chi"]);
});

test("overall leaders: duties, hours, weekend, on-time with a minimum sample", () => {
	const L = buildLeaders(team);
	assert.deepEqual(L.mostDuties.map((r) => r.name), ["Bode"]); // 11 vs 8
	assert.deepEqual(L.mostHours.map((r) => r.name), ["Bode"]);
	assert.deepEqual(L.mostWeekend.map((r) => r.name), ["Ada"]);
	// Chi is 2 of 2 (100%) but under MIN_SIGN_INS; Bode 90% wins.
	assert.ok(MIN_SIGN_INS > 2);
	assert.deepEqual(L.mostOnTime.map((r) => [r.name, r.rate]), [["Bode", 0.9]]);
});

test("nobody on a shift: empty rows and leaders, share never NaN", () => {
	const L = buildLeaders([p("a", "Ada", [0, 0, 0])]);
	for (const s of L.byShift) {
		assert.deepEqual(s.rows, []);
		assert.deepEqual(s.leaders, []);
		assert.equal(s.total, 0);
	}
	assert.deepEqual(L.mostOnTime, []);
	assert.ok(!/NaN|Infinity/.test(JSON.stringify(L)));
});
