"use client";

import { useId, useState } from "react";

/**
 * A time, set with arrows: hour, minute and am/pm, each with its own up and down button.
 *
 * <b>Why this exists at all.</b> It replaces `<input type="time">`, which was chosen for good
 * reasons -- native, keyboard-accessible, a system wheel on a phone -- and which the owner asked to
 * be replaced because of what it looks like on a desktop browser: a 24-hour box whose spinner
 * appears only on hover, in a form where every other control is a plain field. The complaint was
 * about the control being hard to find and hard to use, not about the format, so this keeps the
 * three things that made the native one worth having:
 *
 *   * <b>It is still keyboard-reachable.</b> Every arrow is a real `<button>`, so Tab reaches it
 *     and Space or Enter presses it, and each one carries an `aria-label` saying what it changes.
 *   * <b>It still reports the current value to a screen reader.</b> The number between the arrows
 *     is in an `aria-live` region described by the field's own label, so pressing up announces the
 *     new hour rather than nothing.
 *   * <b>It still posts "HH:mm".</b> The hidden input is the only thing the form sends, in the
 *     same 24-hour format the API and the database already use, so nothing downstream changed.
 *
 * <b>Twelve-hour in, twenty-four-hour out.</b> Shops in Hyderabad are open "9:30 to 8", not "09:30
 * to 20:00", so the three columns read the way the sign in the window does. The conversion is here
 * and nowhere else; `value` and the posted field are always `HH:mm`.
 *
 * <b>Each column wraps on its own.</b> Pressing up on 12 gives 1, not 1pm; pressing up on 55
 * minutes gives 00, not the next hour. That is how a picker wheel behaves, and it means an owner
 * correcting the minutes can never discover afterwards that they moved the hour as well.
 *
 * Minutes step by five. A business that already has 09:05 stored keeps it -- the arrows move from
 * wherever it is, and the value is only ever changed by a press -- so this is a convenience, not a
 * rule the editor enforces against existing data.
 */
export function TimeSpinner({
  name,
  value,
  label,
  disabled = false,
}: {
  name: string;
  /** "HH:mm", or "" when the day has never had a time set. */
  value: string;
  /** What this time is, for the screen reader: "Monday opening time". */
  label: string;
  disabled?: boolean;
}) {
  const [time, setTime] = useState(() => parse(value));
  const liveId = useId();

  const hour12 = time.hour % 12 === 0 ? 12 : time.hour % 12;
  const pm = time.hour >= 12;

  const set = (hour: number, minute: number) => setTime({ hour, minute });

  const stepHour = (by: number) => {
    // 1..12 within the half-day the am/pm column is on, so this button never flips morning to night.
    const next = ((hour12 - 1 + by + 12) % 12) + 1;
    set((next % 12) + (pm ? 12 : 0), time.minute);
  };

  const stepMinute = (by: number) => {
    set(time.hour, (time.minute + by * 5 + 60) % 60);
  };

  const toggleMeridiem = () => {
    set((time.hour + 12) % 24, time.minute);
  };

  return (
    <div
      className={`inline-flex items-stretch gap-1 rounded-lg border border-line bg-white p-1 ${
        disabled ? "opacity-50" : ""
      }`}
      role="group"
      aria-label={label}
    >
      {/* The one thing the form actually posts. */}
      <input type="hidden" name={name} value={format(time)} />

      <Column
        label={`${label}: hour`}
        text={String(hour12)}
        liveId={`${liveId}-h`}
        disabled={disabled}
        onUp={() => stepHour(1)}
        onDown={() => stepHour(-1)}
      />
      <span aria-hidden="true" className="self-center text-sm font-black text-muted">
        :
      </span>
      <Column
        label={`${label}: minutes`}
        text={String(time.minute).padStart(2, "0")}
        liveId={`${liveId}-m`}
        disabled={disabled}
        onUp={() => stepMinute(1)}
        onDown={() => stepMinute(-1)}
      />
      <Column
        label={`${label}: am or pm`}
        text={pm ? "PM" : "AM"}
        liveId={`${liveId}-p`}
        disabled={disabled}
        onUp={toggleMeridiem}
        onDown={toggleMeridiem}
      />
    </div>
  );
}

/** One stack: an up arrow, the value, a down arrow. */
function Column({
  label,
  text,
  liveId,
  disabled,
  onUp,
  onDown,
}: {
  label: string;
  text: string;
  liveId: string;
  disabled: boolean;
  onUp: () => void;
  onDown: () => void;
}) {
  return (
    <div className="flex w-11 flex-col items-center">
      <Arrow direction="up" label={`${label}, up`} disabled={disabled} onPress={onUp} />
      <span
        id={liveId}
        aria-live="polite"
        aria-label={`${label}, ${text}`}
        className="py-0.5 text-sm font-black tabular-nums text-ink"
      >
        {text}
      </span>
      <Arrow direction="down" label={`${label}, down`} disabled={disabled} onPress={onDown} />
    </div>
  );
}

function Arrow({
  direction,
  label,
  disabled,
  onPress,
}: {
  direction: "up" | "down";
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <button
      // Never "submit": these sit inside the hours form, and the browser's default would save the week.
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onPress}
      className="flex w-full cursor-pointer justify-center rounded text-brand-700 hover:bg-brand-50 disabled:cursor-default disabled:text-muted disabled:hover:bg-transparent"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        {direction === "up" ? <path d="m6 15 6-6 6 6" /> : <path d="m6 9 6 6 6-6" />}
      </svg>
    </button>
  );
}

/**
 * "HH:mm" to hours and minutes, defaulting to 09:00 for a day that has never had a time.
 *
 * A default is needed because there is no empty state to show: three arrow columns cannot display
 * "nothing". 09:00 is harmless -- the day's own switch is what decides whether any of this is
 * saved, and a day switched off sends no time at all.
 */
function parse(value: string): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return { hour: 9, minute: 0 };

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return { hour: 9, minute: 0 };
  return { hour, minute };
}

const format = ({ hour, minute }: { hour: number; minute: number }): string =>
  `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
