"use client";

import { useActionState, useState } from "react";
import type { OpeningInterval } from "@/lib/owner-api";
import { TimeSpinner } from "@/components/account/TimeSpinner";
import { ALWAYS_CLOSES, ALWAYS_OPENS, isAlwaysOpen } from "@/lib/always-open";
import { saveHoursAction, type HoursState } from "./actions";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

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
 * <b>Open always.</b> One switch at the top, for a business that never closes -- a 24-hour
 * pharmacy, a petrol pump, a hospital. It saves 00:00 to 23:59 on all seven days, which is what the
 * table already understands, so nothing downstream needed a new idea: the public page reads the
 * same seven rows and says "Open 24 hours" when it recognises them. With it on, the seven-day grid
 * is hidden rather than disabled -- there is nothing to answer, and leaving fourteen greyed fields
 * on screen would suggest otherwise.
 *
 * <b>Arrows rather than `<input type="time">`.</b> The native control was here first and was
 * chosen for good reasons; it was replaced on the owner's instruction because of how it behaves on
 * a desktop browser -- a 24-hour box whose spinner only appears on hover. `TimeSpinner` gives each
 * of hour, minute and am/pm its own pair of arrows, keeps the keyboard and screen-reader
 * behaviour, and still posts "HH:mm". See the note on that component.
 */
export function HoursForm({ listingId, initial }: { listingId: number; initial: OpeningInterval[] }) {
  const [state, formAction, pending] = useActionState<HoursState, FormData>(
    saveHoursAction.bind(null, listingId),
    {},
  );

  /* Whether this business never closes. Seeded from what is stored, so an owner who saved it last
     week opens the form and finds the switch already on rather than a week of 00:00-23:59 rows
     they have to recognise for themselves. */
  const [always, setAlways] = useState(() => isAlwaysOpen(initial));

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
      {/* The one question that makes the other seven unnecessary. */}
      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-brand-200 bg-brand-50 p-4">
        <input
          type="checkbox"
          name="always"
          checked={always}
          onChange={(event) => setAlways(event.target.checked)}
          className="mt-0.5 size-4 rounded border-line text-brand-700 focus:ring-2 focus:ring-brand-100"
        />
        <span className="text-sm">
          <span className="block font-black text-brand-800">Open always</span>
          <span className="mt-0.5 block text-muted">
            Open 24 hours, every day. Tick this and you do not need to fill in any day or time
            below.
          </span>
        </span>
      </label>

      {always ? (
        <p className="mt-4 text-sm text-muted">
          Your listing will say <strong>Open 24 hours</strong> and will always show as open. Untick
          the switch to set the days and times yourself.
        </p>
      ) : null}

      <div hidden={always}>
      <p className="mt-5 text-sm text-muted">
        Switch off any day you are closed. Times that run past midnight are fine &mdash; set{" "}
        <strong>6:00 PM</strong> to <strong>2:00 AM</strong>.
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
                <div className="flex flex-wrap items-center gap-2">
                  <TimeSpinner
                    name={`opens-${day}`}
                    value={first?.opens ?? ""}
                    label={`${name} opening time`}
                  />
                  <span aria-hidden="true" className="text-muted">
                    &ndash;
                  </span>
                  <TimeSpinner
                    name={`closes-${day}`}
                    value={first?.closes ?? ""}
                    label={`${name} closing time`}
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
