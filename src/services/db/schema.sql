-- NIBBS Settlement Auditor schema (Postgres, hosted on Supabase).
-- All tables are prefixed `nibbs_`. Apply with:  npm run db:push
--
-- Idempotent: every statement is `if not exists` / `on conflict do nothing`, so
-- re-running is safe. gen_random_uuid() is built into Postgres 13+.

-- Analyst / admin accounts.
create table if not exists nibbs_users (
  id                    uuid primary key default gen_random_uuid(),
  first_name            text not null,
  last_name             text not null,
  email                 text not null unique,        -- stored lower-cased
  password_hash         text not null,
  role                  text not null default 'analyst'
                        check (role in ('admin', 'analyst')),
  must_change_password  boolean not null default true,
  is_active             boolean not null default true,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

-- Migration for databases created before `is_active` existed. Revoking access
-- (an analyst who left, but whose attendance/report history should stay
-- attributed to them) sets this false rather than deleting the row — deleting
-- would cascade-delete their night_attendance history via the FK below.
alter table nibbs_users add column if not exists is_active boolean not null default true;

-- Server-side sessions. The cookie carries a raw random token; only its
-- SHA-256 is stored here, so a DB leak cannot be replayed as a live session.
create table if not exists nibbs_sessions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references nibbs_users(id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

create index if not exists nibbs_sessions_token_idx on nibbs_sessions (token_hash);
create index if not exists nibbs_sessions_expiry_idx on nibbs_sessions (expires_at);

-- Single-use, time-limited password-reset tokens (forgot-password flow). The
-- emailed link carries a raw token; only its SHA-256 is stored here.
create table if not exists nibbs_password_resets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references nibbs_users(id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists nibbs_password_resets_token_idx on nibbs_password_resets (token_hash);

-- Master bank list + posted collateral (the reference data the uploaded
-- HTML/TXT files do not carry). `code` is the 10-digit NIBBS settlement code.
create table if not exists nibbs_banks (
  code        text primary key,
  name        text not null,
  collateral  bigint not null default 0,
  updated_at  timestamptz not null default now()
);

-- Seed the 24 defaults so a fresh database matches the app's built-in list.
-- `on conflict do nothing` keeps any operator edits intact on re-run.
insert into nibbs_banks (code, name, collateral) values
  ('4000470158', 'Access Bank plc', 11950000000),
  ('4000460155', 'ECOBANK', 1000000000),
  ('4010160155', 'Fidelity Bank', 1200000000),
  ('4010100137', 'First City Monument Bank Plc', 1220000000),
  ('4000070135', 'FIRSTBANK', 2000000000),
  ('4000015103', 'GLOBUS BANK LIMITED', 0),
  ('4000560185', 'Guaranty Trust Bank PLC', 0),
  ('4000015301', 'Jaiz Bank', 600000000),
  ('4010270188', 'Keystone Bank', 0),
  ('4000015804', 'MoMo PSB', 1000000000),
  ('4000015104', 'Parallex Bank Limited', 0),
  ('4010350115', 'POLARIS BANK LIMITED', 5001000000),
  ('4000015105', 'Premium Trust Bank Ltd', 0),
  ('4000015101', 'PROVIDUS Bank', 1500000000),
  ('4000008106', 'Signature Bank Limited', 0),
  ('4010250182', 'STANBIC IBTC Bank', 94000000),
  ('4010030116', 'Sterling Bank', 0),
  ('4000015100', 'SUNTRUST BANK NIGERIA LIMITED', 0),
  ('4000008302', 'TAJ BANK LIMITED', 0),
  ('4000090141', 'Union Bank of Nigeria', 0),
  ('4000120150', 'United Bank for Africa', 1000000000),
  ('4000410140', 'Unity Bank PLC', 3000000000),
  ('4000020120', 'WEMA', 25000000),
  ('4000540179', 'Zenith Bank Plc.', 50000000)
on conflict (code) do nothing;

-- Daily Schedule (shift-handover) reports. The full document is stored as JSONB;
-- the top-level columns exist so the list view sorts/filters without parsing it.
create table if not exists nibbs_schedule_reports (
  id                 uuid primary key default gen_random_uuid(),
  report_date        date not null,
  handover_type      text not null,
  outgoing_officers  text not null default '',
  incoming_officers  text not null default '',
  data               jsonb not null,
  created_by         uuid references nibbs_users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists nibbs_schedule_reports_date_idx
  on nibbs_schedule_reports (report_date desc, created_at desc);

-- Operator additions/corrections to the bundled NIP institution directory used
-- by the fraud-escalation splitter. `code` is the 3-character NIP institution
-- code (e.g. C62 / NOMBA FS) — a DIFFERENT code space from the 10-digit
-- settlement codes in `nibbs_banks`. These rows are merged OVER the generated
-- snapshot in src/lib/escalation/nipBankCodes.ts at read time, so an analyst can
-- name a code NIBSS added after that snapshot without waiting for a deploy.
create table if not exists nibbs_nip_bank_codes (
  code        text primary key,
  name        text not null,
  created_by  uuid references nibbs_users(id) on delete set null,
  updated_at  timestamptz not null default now()
);

-- Duty attendance register (night, afternoon and weekend-morning shifts). One row per analyst
-- per shift per day worked. The table keeps its original name; `shift`
-- distinguishes the two (existing rows are nights).
--
-- `night_date` is the Africa/Lagos date the shift STARTED, not the date of the
-- timestamp: the window runs 20:00 → 08:00, so a 02:00 sign-in belongs to the
-- previous evening. src/lib/attendance/nightWindow.ts owns that mapping and is
-- the only place it is computed.
--
-- The unique constraint is the real guard against double sign-in — two taps
-- racing each other cannot both win, regardless of what the route handler does.
create table if not exists nibbs_night_attendance (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references nibbs_users(id) on delete cascade,
  night_date     date not null,
  signed_in_at   timestamptz not null,
  signed_out_at  timestamptz,                 -- null while the shift is open
  source         text not null default 'self'
                 check (source in ('self', 'admin')),
  note           text,                        -- why an admin added or changed it
  recorded_by    uuid references nibbs_users(id) on delete set null,
  shift          text not null default 'night'
                 check (shift in ('night', 'afternoon', 'morning')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- Afternoon duty (expand step, safe for code that predates it). Existing
-- databases gain the column with every current row as a night; the per-shift
-- unique index is created BEFORE the legacy (user_id, night_date) constraint
-- is dropped, so the table is never without a uniqueness guard. Dropping that
-- legacy constraint is the separate contract step in
-- scripts/db-drop-legacy-night-unique.mjs, run only once code that writes
-- `on conflict (user_id, night_date, shift)` is deployed.
alter table nibbs_night_attendance
  add column if not exists shift text not null default 'night'
  check (shift in ('night', 'afternoon', 'morning'));

create unique index if not exists nibbs_night_attendance_user_date_shift_key
  on nibbs_night_attendance (user_id, night_date, shift);

create index if not exists nibbs_night_attendance_night_idx
  on nibbs_night_attendance (night_date desc);

create index if not exists nibbs_night_attendance_user_idx
  on nibbs_night_attendance (user_id, night_date desc);

-- Web push (src/services/push). One row per browser/device a user turned
-- notifications on in; a user may have several. The endpoint is the push
-- service URL for that device and is unique. Dead endpoints (404/410 from the
-- push service) are deleted by the sender.
create table if not exists nibbs_push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references nibbs_users(id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz
);

create index if not exists nibbs_push_subscriptions_user_idx
  on nibbs_push_subscriptions (user_id);

-- Every push sent: the trace (what went out, to whom, did it land) and, for
-- reminders, the once-only guard. A reminder's dedup_key is claimed by insert
-- before sending, so two overlapping cron runs can't both send it.
create table if not exists nibbs_push_log (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references nibbs_users(id) on delete cascade,
  kind        text not null,                 -- team-sign-in, sign-in, sign-out-urgent, test, ...
  dedup_key   text unique,                   -- null for team alerts and tests
  status      text not null default 'pending'
              check (status in ('pending', 'sent', 'failed', 'no-device')),
  devices     int not null default 0,        -- devices it was delivered to
  error       text,
  created_at  timestamptz not null default now()
);

create index if not exists nibbs_push_log_created_idx
  on nibbs_push_log (created_at desc);

-- "Not on duty today" from a reminder (or the in-app pop-up): silences that
-- shift date's sign-in reminders for that user, on every device.
create table if not exists nibbs_shift_dismissals (
  user_id     uuid not null references nibbs_users(id) on delete cascade,
  shift       text not null check (shift in ('night', 'afternoon', 'morning')),
  night_date  date not null,
  created_at  timestamptz not null default now(),
  primary key (user_id, shift, night_date)
);

-- Weekend morning duty (08:00 → 14:00 Sat/Sun, src/lib/attendance/shifts.ts).
-- Databases created before it only allow night/afternoon in the two `shift`
-- checks above (`create table if not exists` never updates them), so redefine
-- both. Widening is safe for code that predates mornings: it never writes one.
-- Idempotent; Postgres runs this whole file in one transaction via db:push.
alter table nibbs_night_attendance drop constraint if exists nibbs_night_attendance_shift_check;
alter table nibbs_night_attendance add constraint nibbs_night_attendance_shift_check
  check (shift in ('night', 'afternoon', 'morning'));
alter table nibbs_shift_dismissals drop constraint if exists nibbs_shift_dismissals_shift_check;
alter table nibbs_shift_dismissals add constraint nibbs_shift_dismissals_shift_check
  check (shift in ('night', 'afternoon', 'morning'));

-- Supabase exposes every table in `public` through its Data API (PostgREST),
-- reachable with the project's public anon key. This app never uses that API;
-- it connects as the table owner, which bypasses RLS. Enabling RLS with no
-- policies therefore closes the public API to these tables without changing
-- anything for the app. Idempotent. Add new tables to this list.
alter table nibbs_users               enable row level security;
alter table nibbs_sessions            enable row level security;
alter table nibbs_password_resets     enable row level security;
alter table nibbs_banks               enable row level security;
alter table nibbs_schedule_reports    enable row level security;
alter table nibbs_nip_bank_codes      enable row level security;
alter table nibbs_night_attendance    enable row level security;
alter table nibbs_push_subscriptions  enable row level security;
alter table nibbs_push_log            enable row level security;
alter table nibbs_shift_dismissals    enable row level security;
