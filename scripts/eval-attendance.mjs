// End-to-end check for the duty register (morning, afternoon and night shifts)
// and the duty totals report.
//
// The gate tests in src/lib/attendance/*.test.ts cover the clock maths in
// isolation. This harness closes the gap they cannot: it drives the real HTTP
// routes against the real database with real session cookies, so it catches the
// failures that only exist at the seams — a night key mangled by the `date`
// column round trip, an authorisation rule that is only enforced in the UI, a
// workbook whose totals row disagrees with the rows above it.
//
//   npm run dev              # in another terminal
//   npm run eval:attendance
//
// It seeds a throwaway analyst and admin, exercises every route, then deletes
// both users (which cascades their attendance rows) and reports the table count
// so a leaked row is impossible to miss. Exits non-zero if any check fails.
//
// The sign-in branch it takes depends on the wall clock: inside 20:00-08:00 it
// verifies the accept path, outside it verifies the refusal. Run it once at
// night and once in the day to cover both.

import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { connect } from "./lib/db.mjs";
import XLSX from "xlsx";

for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = /^\s*([A-Z_]+)\s*=\s*(.*)$/.exec(line);
  if (m) process.env[m[1]] ??= m[2].replace(/^["']|["']$/g, "");
}
const raw = connect(process.env.DATABASE_URL);

// A pooled connection occasionally drops or stalls on a cold connect (the same
// blip src/services/db/retry.ts absorbs for the app). Without this the eval reports a
// false failure that has nothing to do with the code under test.
const sql = async (...args) => {
  let lastError;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      return await raw(...args);
    } catch (err) {
      lastError = err;
      await new Promise((r) => setTimeout(r, Math.min(300 * 2 ** (attempt - 1), 2400)));
    }
  }
  throw lastError;
};
const BASE = process.env.EVAL_BASE_URL ?? "http://localhost:3000";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name} ${extra}`); }
};

// ---- seed two sessions -----------------------------------------------------
const who = {};
for (const [key, role, last] of [["analyst","analyst","Analystuser"], ["admin","admin","Adminuser"]]) {
  const email = `zz-attendance-${key}@test.invalid`;
  const [u] = await sql`
    insert into nibbs_users (first_name, last_name, email, password_hash, role, must_change_password)
    values ('Test', ${last}, ${email}, 'x', ${role}, false)
    on conflict (email) do update set role = excluded.role, must_change_password = false
    returning id`;
  const token = randomBytes(32).toString("hex");
  await sql`insert into nibbs_sessions (user_id, token_hash, expires_at)
            values (${u.id}, ${createHash("sha256").update(token).digest("hex")}, now() + interval '2 hours')`;
  who[key] = { id: u.id, token, email };
}
const call = (path, opts = {}, as = "analyst") =>
  fetch(BASE + path, { ...opts, redirect: "manual",
    headers: { ...(opts.headers ?? {}), cookie: `nibbs_session=${who[as].token}` } });

// ---- night maths, mirrored independently of the app ------------------------
const now = new Date();
const lagos = new Date(now.getTime() + 60 * 60000);
const mod = lagos.getUTCHours() * 60 + lagos.getUTCMinutes();
const day = lagos.toISOString().slice(0, 10);
const shift = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const expectedNight = mod >= 1200 ? day : mod < 480 ? shift(day, -1) : null;
const month = (expectedNight ?? day).slice(0, 7);
console.log(`\nLagos now ${String(Math.floor(mod/60)).padStart(2,"0")}:${String(mod%60).padStart(2,"0")} on ${day}`);
console.log(`Window ${expectedNight ? "OPEN → night " + expectedNight : "CLOSED"} · month ${month}\n`);

console.log("A. page + list");
ok("GET /attendance renders for a signed-in analyst", (await call("/attendance")).status === 200);
const list = await (await call(`/api/attendance?month=${month}`)).json();
ok("GET /api/attendance returns the register", list.ok && Array.isArray(list.entries) && list.people.length === 1);
ok("analyst scope is their own only", list.scope === "me");

console.log("\nB. the window is enforced server-side");
const si = await call("/api/attendance/sign-in", { method: "POST" });
const siBody = await si.json();
if (expectedNight) {
  ok("sign-in accepted inside the window", si.status === 200 && siBody.ok, JSON.stringify(siBody));
  ok("it booked the night the shift started on", siBody.entry?.nightDate === expectedNight,
     `got ${siBody.entry?.nightDate} want ${expectedNight}`);
  const again = await (await call("/api/attendance/sign-in", { method: "POST" })).json();
  ok("a second tap is idempotent, not a duplicate", again.ok && again.created === false);
  const so = await (await call("/api/attendance/sign-out", { method: "POST" })).json();
  ok("sign-out closes the night", so.ok && so.entry?.signedOutAt);
  const closedAt = so.entry.signedOutAt;
  const so2res = await call("/api/attendance/sign-out", { method: "POST" });
  const so2 = await so2res.json();
  ok("a second sign-out is refused, not silently ignored", so2res.status === 409 && so2.ok === false,
     `${so2res.status} ${JSON.stringify(so2)}`);
  ok("...and it says the night is locked", so2.locked === true && /admin/i.test(so2.error ?? ""), so2.error);
  ok("...and the original sign-out time is untouched", so2.entry?.signedOutAt === closedAt);

  const si3 = await (await call("/api/attendance/sign-in", { method: "POST" })).json();
  ok("signing in again on a closed night changes nothing", si3.entry?.signedOutAt === closedAt);
  ok("...and it is reported as locked", si3.locked === true, JSON.stringify(si3.message));

  // The lock binds the analyst, not the admin: corrections must still be possible.
  const fix = await call("/api/attendance/entries", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: who.analyst.id, nightDate: expectedNight, signedIn: "20:00", signedOut: "06:00", note: "Left early." }),
  }, "admin");
  const fixBody = await fix.json();
  ok("an admin can still change a locked night", fix.status === 200 && fixBody.ok, JSON.stringify(fixBody));
  ok("...and the change actually took", fixBody.entry?.signedOutAt !== closedAt);
  await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${expectedNight}`, { method: "DELETE" }, "admin");
} else {
  ok("sign-in refused outside the window", si.status === 403 && !siBody.ok, JSON.stringify(siBody));
  ok("...and it says when it opens", /20:00/.test(siBody.error ?? ""), siBody.error);
  const so = await call("/api/attendance/sign-out", { method: "POST" });
  ok("sign-out refused with no open shift", so.status === 403);
}

console.log("\nC. admin corrections");
const night = `${month}-11`;
const add = await call("/api/attendance/entries", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: who.analyst.id, nightDate: night, signedIn: "21:00", signedOut: "07:15", note: "Forgot to sign in." }),
}, "admin");
const addBody = await add.json();
ok("admin can add a night", add.status === 200 && addBody.ok, JSON.stringify(addBody));
ok("it is stamped as an admin entry", addBody.entry?.source === "admin");
ok("21:00 lands on the night's own evening",
   addBody.entry?.signedInAt === `${night}T20:00:00.000Z`, addBody.entry?.signedInAt);
ok("07:15 lands on the MORNING AFTER",
   addBody.entry?.signedOutAt === `${shift(night,1)}T06:15:00.000Z`, addBody.entry?.signedOutAt);

// The dialog prefills exactly this shift, so it must be accepted and must come
// back as a clean twelve hours.
const defaults = await call("/api/attendance/entries", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: who.analyst.id, nightDate: shift(night, 1), signedIn: "20:00", signedOut: "08:00" }),
}, "admin");
const defBody = await defaults.json();
ok("the prefilled 20:00 → 08:00 shift is accepted", defaults.status === 200 && defBody.ok, JSON.stringify(defBody));
ok("...and it spans exactly 12 hours",
   defBody.entry && (Date.parse(defBody.entry.signedOutAt) - Date.parse(defBody.entry.signedInAt)) === 12 * 3600000,
   `${defBody.entry?.signedInAt} → ${defBody.entry?.signedOutAt}`);
await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${shift(night, 1)}`, { method: "DELETE" }, "admin");

const bad = await call("/api/attendance/entries", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: who.analyst.id, nightDate: night, signedIn: "13:00" }),
}, "admin");
ok("a daytime sign-in time is rejected", bad.status === 400, String(bad.status));

const backwards = await call("/api/attendance/entries", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: who.analyst.id, nightDate: night, signedIn: "23:00", signedOut: "22:00" }),
}, "admin");
ok("sign-out before sign-in is rejected", backwards.status === 400, String(backwards.status));

console.log("\nD. authorisation");
const asAnalyst = await call("/api/attendance/entries", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: who.analyst.id, nightDate: night, signedIn: "21:00" }),
});
ok("an analyst cannot write the register", asAnalyst.status === 403);
const del = await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${night}`, { method: "DELETE" });
ok("an analyst cannot delete from it", del.status === 403);
const leak = await (await call(`/api/attendance?month=${month}&scope=all`)).json();
ok("scope=all is silently downgraded for an analyst", leak.scope === "me" && leak.people.length === 1);
const teamView = await (await call(`/api/attendance?month=${month}&scope=all`, {}, "admin")).json();
ok("an admin does get the whole team", teamView.scope === "all" && teamView.people.length > 1);
ok("the added night is visible to the admin",
   teamView.entries.some((e) => e.nightDate === night && e.userId === who.analyst.id));
const anon = await fetch(`${BASE}/api/attendance?month=${month}`, { redirect: "manual" });
ok("no session gets 401", anon.status === 401, String(anon.status));

console.log("\nE. the workbook");
const xl = await call(`/api/attendance/export?month=${month}&scope=all`, {}, "admin");
ok("export returns a spreadsheet",
   xl.headers.get("content-type")?.includes("spreadsheetml"), xl.headers.get("content-type"));
ok("with a scoped file name",
   /night-duty-\d{4}-\d{2}-all-analysts\.xlsx/.test(xl.headers.get("content-disposition") ?? ""),
   xl.headers.get("content-disposition"));
const wb = XLSX.read(Buffer.from(await xl.arrayBuffer()), { type: "buffer" });
ok("it has Summary and Nights sheets", wb.SheetNames.join(",") === "Summary,Nights", wb.SheetNames.join(","));
const summary = XLSX.utils.sheet_to_json(wb.Sheets.Summary, { header: 1 });
const totalRow = summary.find((r) => r[0] === "TOTAL");
const bodyRows = summary.slice(summary.findIndex((r) => r[0] === "Analyst") + 1, summary.indexOf(totalRow));
const summed = bodyRows.reduce((n, r) => n + Number(r[2] ?? 0), 0);
ok("the totals row equals the sum of the rows above it",
   Number(totalRow?.[2]) === summed, `total ${totalRow?.[2]} vs sum ${summed}`);
// The file is the attendance record, not the staff list: everybody on it worked.
const zeroRow = bodyRows.find((r) => Number(r[2] ?? 0) === 0);
ok("no zero-night analyst is listed", zeroRow === undefined, JSON.stringify(zeroRow));
ok("the seeded admin (no nights) is absent",
   !bodyRows.some((r) => String(r[1] ?? "").includes("zz-attendance-admin")),
   JSON.stringify(bodyRows.map((r) => r[1])));
ok("the analyst who worked IS listed",
   bodyRows.some((r) => String(r[1] ?? "") === who.analyst.email),
   JSON.stringify(bodyRows.map((r) => r[1])));
// Everyone stays in the denominator, so a reader can still see who is missing.
ok("the totals row still counts the whole roster",
   /^\d+ of \d+ signed in$/.test(String(totalRow?.[1] ?? "")) &&
     Number(String(totalRow[1]).split(" of ")[1].split(" ")[0]) >= bodyRows.length + 1,
   String(totalRow?.[1]));

const nights = XLSX.utils.sheet_to_json(wb.Sheets.Nights, { header: 1 });
// Real analysts may also have worked this date; match the test analyst's row.
const added = nights.find((r) => String(r[0] ?? "").startsWith(night) && r[1] === "Test Analystuser");
ok("the corrected night appears with its hours and note",
   added?.[4] === "10h 15m" && added?.[5] === "Added by admin" && added?.[6] === "Forgot to sign in.",
   JSON.stringify(added));

console.log("\nF. admin delete");
const del2 = await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${night}`, { method: "DELETE" }, "admin");
const del2Body = await del2.json();
ok("admin can remove a night", del2.status === 200 && del2Body.removed === true);
const after = await (await call(`/api/attendance?month=${month}&scope=all`, {}, "admin")).json();
ok("...and it is gone", !after.entries.some((e) => e.nightDate === night && e.userId === who.analyst.id));
// Two admins clicking Remove on the same row: the second is a no-op, not a 500.
const del3 = await (await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${night}`, { method: "DELETE" }, "admin")).json();
ok("removing it twice reports nothing was removed", del3.ok === true && del3.removed === false, JSON.stringify(del3));

console.log("\nG. the Every-night list pages, and groups a shared night");
// Runs last, on a clean slate: a leftover row from a crashed run would throw the
// page counts off, and the assertions below are exact.
await sql`delete from nibbs_night_attendance where user_id in (${who.analyst.id}, ${who.admin.id})`;
// 12 nights for the analyst, plus a second analyst on one of them.
const seeded = [];
for (let d = 1; d <= 12; d++) {
  const n = `${month}-${String(d).padStart(2, "0")}`;
  seeded.push(n);
  await call("/api/attendance/entries", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: who.analyst.id, nightDate: n, signedIn: "20:00", signedOut: "08:00" }),
  }, "admin");
}
const shared = `${month}-12`;
await call("/api/attendance/entries", {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: who.admin.id, nightDate: shared, signedIn: "21:00", signedOut: "07:00" }),
}, "admin");

// The list lives in a tab that is not server-rendered until opened, so check
// the paging through the exact modules NightList renders with, fed by the API.
const { paginate } = await import("../src/lib/paginate.ts");
const { groupNights } = await import("../src/lib/attendance/summary.ts");
const PER_PAGE = 8; // NIGHTS_PER_PAGE in NightList.tsx
const minePage = await (await call(`/api/attendance?month=${month}`)).json();
const view = paginate(groupNights(minePage.entries), 1, PER_PAGE);
ok("the list is paged, not one long scroll", view.pageCount === 2, `${view.pageCount} pages`);
ok("...and it says which nights are on screen", view.from === 1 && view.to === 8 && view.total === 12,
   `${view.from}–${view.to} of ${view.total}`);
const shown = view.items.map((g) => g.nightDate);
ok("exactly one page of nights is rendered", shown.length === 8, `${shown.length}: ${shown.join(",")}`);
ok("the newest nights come first, oldest pushed to page 2",
   shown[0] === `${month}-12` && !shown.includes(`${month}-01`), shown.join(","));

const team = await (await call(`/api/attendance?month=${month}&scope=all`, {}, "admin")).json();
// Real analysts may share this date too; count only the two test users.
const testIds = new Set([who.analyst.id, who.admin.id]);
const onShared = team.entries.filter((e) => e.nightDate === shared && testIds.has(e.userId));
ok("two analysts share the same night in the data", onShared.length === 2, `${onShared.length}`);
ok("both belong to the same night key, so they group under one heading",
   groupNights(onShared).length === 1);

for (const n of seeded) {
  await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${n}`, { method: "DELETE" }, "admin");
}
await call(`/api/attendance/entries?userId=${who.admin.id}&nightDate=${shared}`, { method: "DELETE" }, "admin");



console.log("\nH. afternoon duty");
// The reminder pop-up reads each shift's current entry from /tonight.
for (const sh of ["night", "afternoon"]) {
  const tn = await (await call(`/api/attendance/tonight?shift=${sh}`)).json();
  ok(`/tonight?shift=${sh} answers for that shift`,
     tn.ok === true && tn.shift === sh && "entry" in tn && (tn.nightDate === null || /^\d{4}-\d{2}-\d{2}$/.test(tn.nightDate)),
     JSON.stringify(tn));
}
// Mirrored independently of src/lib/attendance/shifts.ts: weekdays open 12:00,
// weekends 14:00, both close 20:00, sign-out grace until 20:30.
const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
const pmOpen = dow === 0 || dow === 6 ? 840 : 720;
const pmOpenNow = mod >= pmOpen && mod < 1200;
const pmSi = await call("/api/attendance/sign-in?shift=afternoon", { method: "POST" });
const pmSiBody = await pmSi.json();
if (pmOpenNow) {
  ok("afternoon sign-in accepted inside its window", pmSi.status === 200 && pmSiBody.ok, JSON.stringify(pmSiBody));
  ok("...booked as an afternoon on today's date",
     pmSiBody.entry?.shift === "afternoon" && pmSiBody.entry?.nightDate === day, JSON.stringify(pmSiBody.entry));
  const pmSo = await (await call("/api/attendance/sign-out?shift=afternoon", { method: "POST" })).json();
  ok("afternoon sign-out closes it", pmSo.ok && pmSo.entry?.signedOutAt);
  await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${day}&shift=afternoon`, { method: "DELETE" }, "admin");
} else {
  ok("afternoon sign-in refused outside its window", pmSi.status === 403 && !pmSiBody.ok, JSON.stringify(pmSiBody));
  ok("...and it says when the afternoon opens", /Afternoon sign-in opens at \d\d:\d\d/.test(pmSiBody.error ?? ""), pmSiBody.error);
}

// Known weekday and weekend dates in this month.
const dates = Array.from({ length: 28 }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
const isWknd = (d) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
const weekday = dates.find((d) => !isWknd(d) && d >= `${month}-10`);
const weekend = dates.find((d) => isWknd(d));
const post = (body) => call("/api/attendance/entries", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}, "admin");

const pmAdd = await post({ userId: who.analyst.id, nightDate: weekday, shift: "afternoon", signedIn: "12:00", signedOut: "20:00" });
const pmAddBody = await pmAdd.json();
ok("admin can add a weekday afternoon 12:00 → 20:00", pmAdd.status === 200 && pmAddBody.ok, JSON.stringify(pmAddBody));
ok("...stored as an afternoon on that same date",
   pmAddBody.entry?.shift === "afternoon" && pmAddBody.entry?.signedInAt === `${weekday}T11:00:00.000Z` &&
   pmAddBody.entry?.signedOutAt === `${weekday}T19:00:00.000Z`, JSON.stringify(pmAddBody.entry));

const pmEarlyWknd = await post({ userId: who.analyst.id, nightDate: weekend, shift: "afternoon", signedIn: "12:00", signedOut: "20:00" });
ok("a weekend afternoon starting 12:00 is rejected (weekends open 14:00)", pmEarlyWknd.status === 400,
   `${pmEarlyWknd.status} ${JSON.stringify(await pmEarlyWknd.json())}`);
const pmWknd = await post({ userId: who.analyst.id, nightDate: weekend, shift: "afternoon", signedIn: "14:00", signedOut: "20:00" });
ok("a weekend afternoon 14:00 → 20:00 is accepted", pmWknd.status === 200);
const pmNightTime = await post({ userId: who.analyst.id, nightDate: weekday, shift: "afternoon", signedIn: "22:00" });
ok("a night-time sign-in on the afternoon register is rejected", pmNightTime.status === 400);

const pmList = await (await call(`/api/attendance?month=${month}&scope=all`, {}, "admin")).json();
const mine = pmList.entries.filter((e) => e.userId === who.analyst.id && e.shift === "afternoon");
ok("the register returns both afternoons, tagged by shift", mine.length === 2, JSON.stringify(mine.map((e) => e.nightDate)));
ok("every entry carries a shift", pmList.entries.every((e) => ["morning", "afternoon", "night"].includes(e.shift)));

const pmXl = await call(`/api/attendance/export?month=${month}&scope=all&shift=afternoon`, {}, "admin");
ok("afternoon export is named for the shift",
   /afternoon-duty-\d{4}-\d{2}-all-analysts\.xlsx/.test(pmXl.headers.get("content-disposition") ?? ""),
   pmXl.headers.get("content-disposition"));
const pmWb = XLSX.read(Buffer.from(await pmXl.arrayBuffer()), { type: "buffer" });
ok("it has Summary and Afternoons sheets", pmWb.SheetNames.join(",") === "Summary,Afternoons", pmWb.SheetNames.join(","));
const pmSummary = XLSX.utils.sheet_to_json(pmWb.Sheets.Summary, { header: 1 });
const pmHeader = pmSummary.find((r) => r[0] === "Analyst");
ok("the count column is headed Afternoons", pmHeader?.[2] === "Afternoons", JSON.stringify(pmHeader));
const pmMe = pmSummary.find((r) => r[1] === who.analyst.email);
ok("it counts the analyst's afternoons (2)", Number(pmMe?.[2]) === 2, JSON.stringify(pmMe));
ok("...and their 14 hours", pmMe?.[5] === "14h 00m", JSON.stringify(pmMe));
const nightXl = XLSX.read(Buffer.from(await (await call(`/api/attendance/export?month=${month}&scope=all`, {}, "admin")).arrayBuffer()), { type: "buffer" });
const nightMe = XLSX.utils.sheet_to_json(nightXl.Sheets.Summary, { header: 1 }).find((r) => r[1] === who.analyst.email);
ok("afternoons never leak into the night export", nightMe === undefined, JSON.stringify(nightMe));

// A night and an afternoon on the same date need the contract step
// (npm run db:contract-afternoon) to have dropped the legacy date-only constraint.
const [legacy] = await sql`
  select count(*)::int as n from pg_constraint
  where conname = 'nibbs_night_attendance_user_id_night_date_key'`;
if (legacy.n === 0) {
  const both = await post({ userId: who.analyst.id, nightDate: weekday, shift: "night", signedIn: "20:00", signedOut: "08:00" });
  ok("a night and an afternoon can share a date", both.status === 200, String(both.status));
  await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${weekday}&shift=night`, { method: "DELETE" }, "admin");
} else {
  console.log("  – same-date night + afternoon skipped: run `npm run db:contract-afternoon` after deploy");
}

const pmDel = await (await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${weekday}&shift=afternoon`, { method: "DELETE" }, "admin")).json();
ok("deleting with shift=afternoon removes the afternoon", pmDel.removed === true, JSON.stringify(pmDel));
await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${weekend}&shift=afternoon`, { method: "DELETE" }, "admin");

console.log("\nI. weekend morning duty (Sat/Sun 08:00 → 14:00)");
{
  const tn = await (await call("/api/attendance/tonight?shift=morning")).json();
  ok("/tonight?shift=morning answers for that shift", tn.ok === true && tn.shift === "morning" && "entry" in tn, JSON.stringify(tn));

  // Mirrored independently of shifts.ts: weekends only, 08:00 up to 14:00.
  const amOpenNow = (dow === 0 || dow === 6) && mod >= 480 && mod < 840;
  const amSi = await call("/api/attendance/sign-in?shift=morning", { method: "POST" });
  const amSiBody = await amSi.json();
  if (amOpenNow) {
    ok("morning sign-in accepted inside its window", amSi.status === 200 && amSiBody.entry?.shift === "morning", JSON.stringify(amSiBody));
    await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${day}&shift=morning`, { method: "DELETE" }, "admin");
  } else {
    ok("morning sign-in refused outside its window", amSi.status === 403 && !amSiBody.ok, JSON.stringify(amSiBody));
    ok("...and it says when the morning opens (on a Saturday or Sunday at 08:00)",
       /^Morning sign-in opens (at 08:00|on (Sat|Sun) \d{1,2} \w{3} at 08:00)\.$/.test(amSiBody.error ?? ""), amSiBody.error);
  }

  const amAdd = await post({ userId: who.analyst.id, nightDate: weekend, shift: "morning", signedIn: "08:00", signedOut: "14:00" });
  const amAddBody = await amAdd.json();
  ok("admin can add a weekend morning 08:00 → 14:00", amAdd.status === 200 && amAddBody.ok, JSON.stringify(amAddBody));
  ok("...stored as a morning on that date, 08:00 Lagos",
     amAddBody.entry?.shift === "morning" && amAddBody.entry?.nightDate === weekend && amAddBody.entry?.signedInAt === `${weekend}T07:00:00.000Z`,
     JSON.stringify(amAddBody.entry));

  const amWeekday = await post({ userId: who.analyst.id, nightDate: weekday, shift: "morning", signedIn: "08:00", signedOut: "14:00" });
  const amWeekdayBody = await amWeekday.json();
  ok("a weekday morning is refused", amWeekday.status === 400 && /Saturdays and Sundays/.test(amWeekdayBody.error ?? ""), JSON.stringify(amWeekdayBody));

  const amEarly = await post({ userId: who.analyst.id, nightDate: weekend, shift: "morning", signedIn: "07:30" });
  ok("a weekend morning sign-in before 08:00 is refused", amEarly.status === 400);
  const amGrace = await post({ userId: who.analyst.id, nightDate: weekend, shift: "morning", signedIn: "08:00", signedOut: "14:30" });
  ok("a morning sign-out at 14:30 (end of grace) is accepted", amGrace.status === 200);
  const amLate = await post({ userId: who.analyst.id, nightDate: weekend, shift: "morning", signedIn: "08:00", signedOut: "14:45" });
  ok("a morning sign-out at 14:45 is refused", amLate.status === 400);
  // Put the clean 08:00 → 14:00 back for the export check below.
  await post({ userId: who.analyst.id, nightDate: weekend, shift: "morning", signedIn: "08:00", signedOut: "14:00" });

  // One analyst, one Saturday: morning, afternoon and night are separate rows.
  const pm = await post({ userId: who.analyst.id, nightDate: weekend, shift: "afternoon", signedIn: "14:00", signedOut: "20:00" });
  const nt = await post({ userId: who.analyst.id, nightDate: weekend, shift: "night", signedIn: "20:00", signedOut: "08:00" });
  ok("a morning, an afternoon and a night can share a weekend date", pm.status === 200 && nt.status === 200, `${pm.status} ${nt.status}`);
  const day3 = (await (await call(`/api/attendance?month=${month}&scope=all`, {}, "admin")).json())
    .entries.filter((e) => e.userId === who.analyst.id && e.nightDate === weekend).map((e) => e.shift).sort();
  ok("...three rows, one per shift", JSON.stringify(day3) === JSON.stringify(["afternoon", "morning", "night"]), JSON.stringify(day3));

  const amXl = await call(`/api/attendance/export?month=${month}&scope=all&shift=morning`, {}, "admin");
  ok("morning export is named for the shift",
     /morning-duty-\d{4}-\d{2}-all-analysts\.xlsx/.test(amXl.headers.get("content-disposition") ?? ""),
     amXl.headers.get("content-disposition"));
  const amWb = XLSX.read(Buffer.from(await amXl.arrayBuffer()), { type: "buffer" });
  ok("it has Summary and Mornings sheets", amWb.SheetNames.join(",") === "Summary,Mornings", amWb.SheetNames.join(","));
  const amSummary = XLSX.utils.sheet_to_json(amWb.Sheets.Summary, { header: 1 });
  const amMe = amSummary.find((r) => r[1] === who.analyst.email);
  ok("it counts the analyst's one morning and its 6 hours", Number(amMe?.[2]) === 1 && amMe?.[5] === "6h 00m", JSON.stringify(amMe));

  for (const sh of ["morning", "afternoon", "night"]) {
    await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${weekend}&shift=${sh}`, { method: "DELETE" }, "admin");
  }
  const left = (await (await call(`/api/attendance?month=${month}&scope=all`, {}, "admin")).json())
    .entries.filter((e) => e.userId === who.analyst.id && e.nightDate === weekend);
  ok("deleting by shift removes each of the three", left.length === 0, JSON.stringify(left));
}

console.log("\nJ. duty totals (every shift counted, any date range)");
{
  // A fixed past range nobody real works in: Sat 11 Jan 2020 is a weekend.
  const R = { from: "2020-01-01", to: "2020-01-31" };
  const seed = [
    { nightDate: "2020-01-11", shift: "morning", signedIn: "08:00", signedOut: "14:00" },
    { nightDate: "2020-01-13", shift: "afternoon", signedIn: "12:00", signedOut: "20:00" },
    { nightDate: "2020-01-14", shift: "afternoon", signedIn: "12:00", signedOut: "20:00" },
    { nightDate: "2020-01-14", shift: "night", signedIn: "20:00", signedOut: "" },
  ];
  const statuses = [];
  for (const e of seed) statuses.push((await post({ userId: who.analyst.id, ...e })).status);
  ok("seeded 1 weekend morning, 2 afternoons and 1 open night", statuses.every((s) => s === 200), statuses.join(","));

  const qs = (o) => new URLSearchParams(o).toString();
  const tot = await (await call(`/api/attendance/totals?${qs({ ...R, scope: "all" })}`, {}, "admin")).json();
  const me = tot.rows?.find((r) => r.person.id === who.analyst.id);
  ok("JSON counts the analyst's duties per shift",
     tot.ok && JSON.stringify(me?.counts) === JSON.stringify({ morning: 1, afternoon: 2, night: 1 }) && me.total === 4,
     JSON.stringify(me));
  ok("...the open night is a duty with no hours (6h + 8h + 8h = 22h)", me?.open === 1 && me?.totalMinutes === 22 * 60, JSON.stringify(me));
  ok("...the totals row is the sum of the rows",
     tot.totals?.total === tot.rows?.reduce((n, r) => n + r.total, 0) && tot.totals?.people === tot.rows?.length,
     JSON.stringify(tot.totals));
  const adminRow = tot.rows?.find((r) => r.person.id === who.admin.id);
  ok("...analysts with no duties are still listed with 0", adminRow?.total === 0, JSON.stringify(adminRow));

  const xl = await call(`/api/attendance/totals/export?${qs({ ...R, scope: "all" })}`, {}, "admin");
  ok("Excel download is an xlsx named for the range",
     xl.status === 200 && /spreadsheetml/.test(xl.headers.get("content-type") ?? "") &&
       /duty-totals-2020-01-01-to-2020-01-31-all-analysts\.xlsx/.test(xl.headers.get("content-disposition") ?? ""),
     `${xl.status} ${xl.headers.get("content-disposition")}`);
  const wb = XLSX.read(Buffer.from(await xl.arrayBuffer()), { type: "buffer" });
  ok("it has Duty totals and Every duty sheets", wb.SheetNames.join(",") === "Duty totals,Every duty", wb.SheetNames.join(","));
  const sheet = XLSX.utils.sheet_to_json(wb.Sheets["Duty totals"], { header: 1 });
  const header = sheet.find((r) => r[0] === "Analyst");
  ok("columns: Weekend mornings, Afternoons, Nights, Total duties",
     JSON.stringify(header?.slice(2, 6)) === JSON.stringify(["Weekend mornings", "Afternoons", "Nights", "Total duties"]),
     JSON.stringify(header));
  const xRow = sheet.find((r) => r[1] === who.analyst.email);
  ok("the file's row matches the JSON (1 / 2 / 1 / 4, 22h 00m)",
     JSON.stringify(xRow?.slice(2, 8)) === JSON.stringify([1, 2, 1, 4, 1, "22h 00m"]), JSON.stringify(xRow));
  const xTotal = sheet.find((r) => r[0] === "TOTAL");
  ok("the file's TOTAL row matches the JSON totals", Number(xTotal?.[5]) === tot.totals?.total, JSON.stringify(xTotal));
  const every = XLSX.utils.sheet_to_json(wb.Sheets["Every duty"], { header: 1 })
    .filter((r) => r[2] === "Test Analystuser");
  ok("Every duty lists the analyst's four duties with their shifts",
     every.length === 4 && JSON.stringify(every.map((r) => r[1]).sort()) === JSON.stringify(["Afternoon", "Afternoon", "Morning", "Night"]),
     JSON.stringify(every));

  // The Image button paints buildDutyTotalsImage over the live JSON rows; check that model agrees with the file.
  const { buildDutyTotalsImage } = await import("../src/lib/attendance/dutyTotals.ts");
  const img = buildDutyTotalsImage({ ...R, rows: tot.rows, scope: "all", generatedAt: new Date() });
  ok("image model has the analyst's row as the file does (1 / 2 / 1 / 4, 22h 00m)",
     JSON.stringify(img.rows.find((r) => r[0] === "Test Analystuser")) === JSON.stringify(["Test Analystuser", "1", "2", "1", "4", "22h 00m"]),
     JSON.stringify(img.rows.find((r) => r[0] === "Test Analystuser")));
  ok("...the same people as the workbook, and the same TOTAL",
     img.rows.length === tot.rows.length && img.totals[4] === String(xTotal?.[5]) && img.totals[5] === xTotal?.[7],
     JSON.stringify({ img: img.totals, xl: xTotal }));
  ok("...and a file name for the range", img.fileName === "duty-totals-2020-01-01-to-2020-01-31-all-analysts.jpg", img.fileName);

  const back = await call(`/api/attendance/totals?${qs({ from: "2020-01-31", to: "2020-01-01" })}`, {}, "admin");
  const backBody = await back.json();
  ok("an end date before the start is refused with a reason", back.status === 400 && /on or after the start/.test(backBody.error ?? ""), JSON.stringify(backBody));
  const long = await call(`/api/attendance/totals/export?${qs({ from: "2019-01-01", to: "2020-06-01" })}`, {}, "admin");
  ok("a range over 366 days is refused", long.status === 400);
  const mine = await (await call(`/api/attendance/totals?${qs({ ...R, scope: "all" })}`)).json();
  ok("an analyst asking for everyone gets only their own row",
     mine.ok && mine.scope === "me" && mine.rows.length === 1 && mine.rows[0].person.id === who.analyst.id && mine.rows[0].total === 4,
     JSON.stringify({ scope: mine.scope, n: mine.rows?.length }));
  const anonT = await fetch(`${BASE}/api/attendance/totals?${qs(R)}`, { redirect: "manual" });
  ok("signed out, the totals are refused", anonT.status === 401, String(anonT.status));

  for (const e of seed) {
    await call(`/api/attendance/entries?userId=${who.analyst.id}&nightDate=${e.nightDate}&shift=${e.shift}`, { method: "DELETE" }, "admin");
  }
  const gone = await (await call(`/api/attendance/totals?${qs({ ...R, scope: "all" })}`, {}, "admin")).json();
  ok("...and the seeded duties are removed", gone.rows?.find((r) => r.person.id === who.analyst.id)?.total === 0);
}

// ---- clean up --------------------------------------------------------------
for (const k of Object.keys(who)) {
  await sql`delete from nibbs_users where id = ${who[k].id}`;
}
// Deleting the users cascades their attendance rows. Verify that rather than
// counting the whole table, which also holds real analysts' nights.
const [{ leaked }] = await sql`
  select count(*)::int as leaked from nibbs_users
  where email like 'zz-attendance-%@test.invalid'`;
ok("test users and their rows are cleaned up", leaked === 0, `${leaked} left`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
