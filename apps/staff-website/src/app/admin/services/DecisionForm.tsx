"use client";

import { useActionState } from "react";
import type { StaffSurface } from "@/lib/staff-surface";
import type { ServiceRequest } from "@/lib/admin-api";
import { decideAction, type DecisionState } from "./actions";

const EMPTY: DecisionState = {};

/**
 * Answering one request.
 *
 * The note says out loud that the owner reads it, above the box rather than below it: a warning
 * underneath a field people have already typed into is a warning nobody saw.
 */
export function DecisionForm({ surface, request }: { surface: StaffSurface; request: ServiceRequest }) {
  const [state, formAction, pending] = useActionState(decideAction.bind(null, surface, request.id), EMPTY);

  return (
    <form action={formAction} className="row g-2 align-items-end">
      <div className="col-sm-3">
        <label className="form-label font-size-13" htmlFor={`status-${request.id}`}>
          Answer
        </label>
        <select
          id={`status-${request.id}`}
          name="status"
          defaultValue={request.status === "new" ? "in_review" : request.status}
          className="form-select form-select-sm"
        >
          <option value="in_review">Looking at it</option>
          <option value="accepted">We can help</option>
          <option value="declined">Not this time</option>
        </select>
      </div>
      <div className="col-sm-7">
        <label className="form-label font-size-13" htmlFor={`note-${request.id}`}>
          What to tell them <span className="text-danger">— the owner reads this</span>
        </label>
        <input
          id={`note-${request.id}`}
          name="adminNote"
          defaultValue={request.adminNote ?? ""}
          maxLength={1000}
          placeholder="What happens next, or why not"
          className="form-control form-control-sm"
        />
      </div>
      <div className="col-sm-2">
        <button type="submit" disabled={pending} className="btn btn-sm btn-primary w-100">
          {pending ? "Saving..." : "Send"}
        </button>
      </div>
      {state.error ? (
        <div className="col-12">
          <div role="alert" className="alert alert-danger py-2 px-3 mt-2 mb-0 font-size-13">
            {state.error}
          </div>
        </div>
      ) : null}
      {state.done ? (
        <div className="col-12">
          <div role="status" className="alert alert-success py-2 px-3 mt-2 mb-0 font-size-13">
            {state.done}
          </div>
        </div>
      ) : null}
    </form>
  );
}
