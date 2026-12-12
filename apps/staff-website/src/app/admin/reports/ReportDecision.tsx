"use client";

import { useActionState } from "react";
import { decideReportAction } from "./actions";
import { initialReportDecisionState } from "./decision-state";
import type { StaffSurface } from "@/lib/staff-surface";

/**
 * Closes one report. The note is for other moderators, not for the reporter — a reporter is never
 * told what was decided, since that would turn the queue into a way of probing the site.
 *
 * On the theme's form classes; the behaviour is unchanged.
 */
export function ReportDecision({ surface, reportId }: { surface: StaffSurface; reportId: number }) {
  const [state, formAction, pending] = useActionState(
    decideReportAction.bind(null, surface, reportId),
    initialReportDecisionState,
  );

  return (
    <form action={formAction} className="border-top mt-4 pt-3">
      <label htmlFor={`report-note-${reportId}`} className="form-label">
        Note for the team (optional)
      </label>
      <textarea
        id={`report-note-${reportId}`}
        name="note"
        rows={3}
        defaultValue={state.note}
        maxLength={1000}
        placeholder="What did you find, and what did you do about it?"
        className="form-control"
      />

      {/* Trailing edge, and the dismissive option first, so the primary button is the one nearest
          the thumb — the same order as the review queue's. */}
      <div className="d-flex flex-wrap justify-content-end gap-2 mt-3">
        <button type="submit" name="intent" value="dismiss" disabled={pending} className="btn btn-outline-secondary">
          Nothing wrong
        </button>
        <button type="submit" name="intent" value="action" disabled={pending} className="btn btn-primary">
          {pending ? "Saving..." : "I dealt with it"}
        </button>
      </div>

      {state.error ? (
        <div role="alert" className="alert alert-danger py-2 px-3 mt-3 mb-0 font-size-13">
          {state.error}
        </div>
      ) : null}
    </form>
  );
}
