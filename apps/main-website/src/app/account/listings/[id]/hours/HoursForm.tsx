"use client";

import { useActionState } from "react";
import type { OpeningInterval } from "@/lib/owner-api";
import { saveHoursAction, type HoursState } from "./actions";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const INPUT =
  "rounded-lg border border-line px-3 py-2 text-sm outline-none focus:border-brand-700 focus:ring-2 focus:ring-brand-100";

/**
 * The week: one switch and two times for each day.
 *
 * <b>The switch.</b> There was none. A day was closed by leaving its boxes empty, which reads as
 * tidy and is not: "I have not filled this in yet" and "we do not open on Sunday" are different
 * things, and the form could not tell them apart, so neither could the owner looking at it. Now the
 * day says which it is.
 *
 * The times stay editable while a day is switched off, rather than being greyed out, because
 * disabling them would need client-side state for no gain: the server reads the switch first and
 * ignores the times of a closed day entirely, so a Sunday left showing 10:00-18:00 with its switch
 * off stores nothing. It also means switching a day back on finds last week's times still there.
 *
 * <b>Two fields, not four.</b> Each day had a second pair for a split shift. The owner asked for
 * two: opening and closing. The *table* still holds one row per interval (S0019), so a listing that
 * already has a lunch break has not lost it -- see the note on `extras` below. Only the editor is
 * simpler.
 *
 * <b>`<input type="time">` rather than a custom picker.</b> It is native, so it is already keyboard
 * and screen-reader accessible, it accepts a time typed straight in, its arrow keys and spinner
 * step the value up and down, and on a phone it opens the system time wheel. `step` is left at its
 * default of one minute on purpose: a coarser step would make a time already stored as 09:05
 * invalid, and the editor's job is not to reject what the business actually does.
 */
export function HoursForm({ listingId, initial }: { listingId: number; initial: OpeningInterval[] }) {
  const [state, formAction, pending] = useActionState<HoursState, FormData>(
    saveHoursAction.bind(null, listingId),
    {},
  );

  /**
   * A day's intervals, earliest first: the one the two fields edit, and any others.
   *
   * `extras` is almost always empty. It is not dropped, because the editor losing a field must
   * never mean the database losing a row: a business that genuinely closes for lunch would have
   * had its afternoon deleted by the first save after this change, silently, and the owner would
   * have had no way to know until a customer turned up at four o'clock. Each extra is shown, is
   * carried back on save through hidden fields, and goes only when the owner ticks it off.
   */
  const slotsFor = (day: number) => {
    const forDay = initial
      .filter((i) => i.dayOfWeek === day)
      .slice()
      .sort((x, y) => x.opens.localeCompare(y.opens));
    return { first: forDay[0], extras: forDay.slice(1) };
  };

  return (
    <form action={formAction} className="rounded-xl border border-line bg-white p-5 shadow-[0_8px_22px_#002a340b]">
      <p className="text-sm text-muted">
        Switch off any day you are closed. Times that run past midnight are fine &mdash; put{" "}
        <strong>18:00</strong> to <strong>02:00</strong>.
      </p>

      <div className="mt-5 grid gap-3">
        {DAYS.map((name, day) => {
          const { first, extras } = slotsFor(day);
          const open = first !== undefined;
          return (
            <div key={name} className="grid gap-2 border-b border-line pb-3 sm:grid-cols-[170px_1fr] sm:items-center">
              {/* The switch carries the day's name, so the label a screen reader announces is
                  "Monday" rather than "open" seven times over. */}
              <label className="flex items-center gap-2.5 text-sm font-black text-ink">
                <input
                  type="checkbox"
                  name={`open-${day}`}
                  defaultChecked={open}
                  className="size-4 rounded border-line text-brand-700 focus:ring-2 focus:ring-brand-100"
                />
                {name}
              </label>

              <div className="grid gap-2 min-[560px]:flex min-[560px]:flex-wrap min-[560px]:items-center">
                <div className="flex items-center gap-2">
                  <input
                    type="time"
                    name={`opens-${day}`}
                    defaultValue={first?.opens ?? ""}
                    aria-label={`${name} opening time`}
                    className={INPUT}
                  />
                  <span aria-hidden="true" className="text-muted">
                    &ndash;
                  </span>
                  <input
                    type="time"
                    name={`closes-${day}`}
                    defaultValue={first?.closes ?? ""}
                    aria-label={`${name} closing time`}
                    className={INPUT}
                  />
                </div>

                {/* Only ever drawn for a listing that already had a split shift. */}
                {extras.map((extra, index) => (
                  <div
                    key={`${extra.opens}-${extra.closes}`}
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
                  >
                    <input type="hidden" name={`extra-opens-${day}-${index}`} value={extra.opens} />
                    <input type="hidden" name={`extra-closes-${day}-${index}`} value={extra.closes} />
                    <span>
                      You also open <strong>{extra.opens}</strong>&ndash;<strong>{extra.closes}</strong>
                    </span>
                    <label className="flex items-center gap-1.5 font-bold">
                      <input
                        type="checkbox"
                        name={`drop-extra-${day}-${index}`}
                        className="size-4 rounded border-amber-400 text-amber-700"
                      />
                      Remove
                    </label>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="rounded-full bg-brand-700 px-6 py-2.5 text-sm font-black text-white hover:bg-brand-800 disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save hours"}
        </button>
        {state.saved ? (
          <p role="status" className="text-sm font-bold text-green-700">
            Saved. Your listing now shows whether you are open.
          </p>
        ) : null}
      </div>

      {state.error ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
