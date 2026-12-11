"use client";

import { useMemo, useState, type FormEvent } from "react";
import { evaluateRequest, label, type LeaveType } from "@/lib/pto";
import type { Balance, SubmitInput } from "@/lib/types";

interface Props {
  balances: Balance[];
  holidays: string[];
  hoursPerDay: number;
  today: string;
  onSubmit: (input: SubmitInput) => Promise<void>;
}

const EMPTY = { leaveType: "VACATION" as LeaveType, startDate: "", endDate: "", reason: "" };

export function RequestForm({ balances, holidays, hoursPerDay, today, onSubmit }: Props) {
  const [form, setForm] = useState(EMPTY);
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const holidaySet = useMemo(() => new Set(holidays), [holidays]);
  const available = balances.find((b) => b.leaveType === form.leaveType)?.available ?? 0;

  // Same rules the API enforces, so the preview always matches what the server will accept.
  const evaluation = useMemo(
    () => evaluateRequest(form, { today, holidays: holidaySet, hoursPerDay, available }),
    [form, today, holidaySet, hoursPerDay, available],
  );
  const hasDates = Boolean(form.startDate && form.endDate);
  const showErrors = touched && evaluation.errors.length > 0;

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => {
      const next = { ...f, [key]: value };
      // Picking a start date after the current end date moves the end date along with it.
      if (key === "startDate" && (!f.endDate || f.endDate < (value as string))) next.endDate = value as string;
      return next;
    });
    setTouched(true);
    setServerError(null);
    setSuccess(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (evaluation.errors.length) return;
    setSubmitting(true);
    setServerError(null);
    try {
      await onSubmit({ leaveType: form.leaveType, startDate: form.startDate, endDate: form.endDate, reason: form.reason.trim() || undefined });
      setSuccess(`Request submitted: ${evaluation.hours}h of ${label(form.leaveType)}, pending approval.`);
      setForm(EMPTY);
      setTouched(false);
    } catch (err) {
      setServerError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3" aria-label="Request time off" noValidate>
      <fieldset>
        <legend className="field-label">Plan</legend>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {(["VACATION", "SICK"] as const).map((t) => (
            <label key={t} className={`choice ${form.leaveType === t ? "choice-on" : ""}`}>
              <input type="radio" name="leaveType" value={t} checked={form.leaveType === t} onChange={() => update("leaveType", t)} className="sr-only" />
              {t === "VACATION" ? "Vacation" : "Sick leave"}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="field-label">First day off</span>
          <input type="date" className="input" min={today} value={form.startDate} onChange={(e) => update("startDate", e.target.value)} />
        </label>
        <label className="block">
          <span className="field-label">Last day off</span>
          <input type="date" className="input" min={form.startDate || today} value={form.endDate} onChange={(e) => update("endDate", e.target.value)} />
        </label>
      </div>

      <label className="block">
        <span className="field-label">Comment for your manager (optional)</span>
        <input type="text" className="input" maxLength={500} value={form.reason} onChange={(e) => update("reason", e.target.value)} />
      </label>

      {hasDates && evaluation.days.length > 0 && (
        <div className="border-l-[3px] border-brand bg-[#f1f6fb] px-3 py-2 text-[13px] text-ink" data-testid="preview" aria-live="polite">
          <strong>{evaluation.days.length} business {evaluation.days.length === 1 ? "day" : "days"}</strong> · {evaluation.hours}h ·{" "}
          {evaluation.remainingAfter >= 0 ? `${evaluation.remainingAfter}h left after this` : `${Math.abs(evaluation.remainingAfter)}h short`}
          <span className="block text-xs text-muted">Weekends and company holidays are excluded.</span>
        </div>
      )}

      {showErrors && (
        <ul role="alert" className="space-y-1 text-[13px] font-bold text-[#b3261e]">
          {evaluation.errors.map((msg) => (
            <li key={msg}>{msg}</li>
          ))}
        </ul>
      )}
      {serverError && <p role="alert" className="text-[13px] font-bold text-[#b3261e]">{serverError}</p>}
      {success && <p role="status" className="text-[13px] font-bold text-[#1c7a3e]">{success}</p>}

      <button type="submit" className="btn-primary w-full" disabled={submitting || !hasDates || evaluation.errors.length > 0}>
        {submitting ? "Submitting…" : "Submit request"}
      </button>
    </form>
  );
}
