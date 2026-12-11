-- 001_init: employees, holidays, time-off requests, balance ledger, job queue, notifications

-- btree_gist lets an exclusion constraint mix "=" on an integer with "&&" on a date range.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE leave_type AS ENUM ('VACATION', 'SICK');
CREATE TYPE request_status AS ENUM ('PENDING', 'APPROVED', 'DENIED', 'CANCELLED');

CREATE TABLE employees (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  title         TEXT,
  manager_id    INT REFERENCES employees(id),
  hours_per_day NUMERIC(4,2) NOT NULL DEFAULT 8 CHECK (hours_per_day > 0),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX employees_manager_idx ON employees(manager_id);

-- Company holidays never count against a balance.
CREATE TABLE holidays (
  day  DATE PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE time_off_requests (
  id            SERIAL PRIMARY KEY,
  employee_id   INT NOT NULL REFERENCES employees(id),
  leave_type    leave_type NOT NULL,
  start_date    DATE NOT NULL,
  end_date      DATE NOT NULL,
  hours         NUMERIC(6,2) NOT NULL CHECK (hours > 0),
  reason        TEXT,
  status        request_status NOT NULL DEFAULT 'PENDING',
  decided_by    INT REFERENCES employees(id),
  decided_at    TIMESTAMPTZ,
  decision_note TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT end_after_start CHECK (end_date >= start_date),
  -- The database itself refuses two live requests for the same person on overlapping days,
  -- so a race between two browser tabs can't slip past the application check.
  CONSTRAINT no_overlapping_requests EXCLUDE USING gist (
    employee_id WITH =,
    daterange(start_date, end_date, '[]') WITH &&
  ) WHERE (status IN ('PENDING', 'APPROVED'))
);
CREATE INDEX time_off_requests_employee_status_idx ON time_off_requests(employee_id, status);

-- Balances are never stored as a single number that gets overwritten.
-- Every change is an append-only ledger line (credit or debit), like payroll systems do,
-- so a balance is always explainable and auditable: SUM(hours).
CREATE TABLE pto_ledger (
  id          BIGSERIAL PRIMARY KEY,
  employee_id INT NOT NULL REFERENCES employees(id),
  leave_type  leave_type NOT NULL,
  hours       NUMERIC(6,2) NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('OPENING', 'ACCRUAL', 'USAGE', 'REVERSAL')),
  request_id  INT REFERENCES time_off_requests(id),
  period      TEXT,
  memo        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX pto_ledger_employee_idx ON pto_ledger(employee_id, leave_type);
-- Idempotency guards: an accrual posts once per person, type and month; a request is debited once.
CREATE UNIQUE INDEX pto_ledger_accrual_once ON pto_ledger(employee_id, leave_type, period) WHERE kind = 'ACCRUAL';
CREATE UNIQUE INDEX pto_ledger_usage_once ON pto_ledger(request_id) WHERE kind = 'USAGE';
CREATE UNIQUE INDEX pto_ledger_reversal_once ON pto_ledger(request_id) WHERE kind = 'REVERSAL';

-- A small Postgres-backed job queue. Jobs are inserted in the same transaction as the
-- business change that caused them (transactional outbox), and workers claim them with
-- FOR UPDATE SKIP LOCKED so any number of workers can run without double-processing.
CREATE TABLE jobs (
  id           BIGSERIAL PRIMARY KEY,
  type         TEXT NOT NULL,
  payload      JSONB NOT NULL DEFAULT '{}'::jsonb,
  status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'done', 'failed')),
  attempts     INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5,
  run_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ
);
CREATE INDEX jobs_ready_idx ON jobs(run_at, id) WHERE status = 'queued';

-- In-app inbox. In production the worker would also send email; here the inbox is the "email".
CREATE TABLE notifications (
  id          BIGSERIAL PRIMARY KEY,
  employee_id INT NOT NULL REFERENCES employees(id),
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  job_id      BIGINT REFERENCES jobs(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_employee_idx ON notifications(employee_id, created_at DESC);
CREATE UNIQUE INDEX notifications_once_per_job ON notifications(job_id, employee_id);
