"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  SUGGEST_DEBOUNCE_MS,
  countSuggestions,
  flatten,
  isSuggestable,
  labelParts,
  nextIndex,
  type Suggestion,
  type SuggestionGroup,
  type Suggestions,
} from "@/lib/search-suggest";

type Props = {
  /** The field's id, so the form's own label can point at it. */
  id: string;
  /** The text in the box. Owned by the form, because the form is what submits it. */
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  /** The form's styling for the field; this component adds none of its own. */
  className: string;
};

/**
 * How long the lookup may take before the dropdown says so.
 *
 * `AbortSignal.timeout` directly rather than `lib/request-timeout.ts`, which is server-side by
 * design — the same split `LocalityCombobox` makes. Without a bound, a wedged request leaves
 * "Searching..." on screen for as long as the visitor stays on the page, with nothing to press.
 */
const SUGGEST_TIMEOUT_MS = 8000;

/**
 * What the search box offers while someone types.
 *
 * <b>The rule that shaped this.</b> Clicking into the box shows an empty field and nothing else.
 * No dropdown, no category list, no "popular searches", no defaults. The box used to carry a
 * `<datalist>` of every category and search term, so a click produced a browser-drawn list of
 * about two hundred words that had nothing to do with anything the visitor wanted — and it could
 * not suggest a single business, which is what people actually search for. Suggestions appear only
 * once two characters have been typed (`MIN_SUGGEST_LENGTH`), and only in answer to typing:
 * focusing the field opens nothing, by design.
 *
 * Three groups, from one request to `/api/suggest`: Businesses, Categories and Localities. Choosing
 * one goes straight to that page. Pressing Enter with nothing marked still runs the full search,
 * which is what the form did before this existed and must keep doing.
 *
 * The parts that can be asserted without a browser — the minimum length, which categories match,
 * which run of text is marked, and where an arrow key moves — are in `lib/search-suggest.ts` and
 * tested in `search-suggest.test.mts`. What is left here is the wiring: debounce, dropping stale
 * answers, and the dropdown's markup.
 */
export function SearchSuggest({ id, value, onChange, placeholder, className }: Props) {
  const router = useRouter();
  const listId = `${id}-suggestions`;
  const statusId = `${id}-suggest-status`;

  /**
   * What was typed, or null when nothing has been.
   *
   * Separate from `value` on purpose, and it is what makes "focus shows nothing" true. `value` can
   * arrive already filled — the search results page puts the current query back in the box — and a
   * lookup driven by `value` would open a dropdown over a page the visitor has only just loaded.
   * Only the input's own `onChange` sets this, so the list can only ever be opened by typing.
   */
  const [typed, setTyped] = useState<string | null>(null);
  const [groups, setGroups] = useState<SuggestionGroup[]>([]);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  // Every lookup gets a number. A slow earlier answer arriving after a newer one is dropped rather
  // than overwriting it, which is what makes fast typing feel correct.
  const latestLookup = useRef(0);
  const box = useRef<HTMLDivElement | null>(null);
  const field = useRef<HTMLInputElement | null>(null);

  /**
   * Where to draw the dropdown, measured from the field itself.
   *
   * <b>Why it is not simply positioned under the field.</b> Both heroes that hold this search box —
   * the homepage's and `PageHero` — are `overflow-hidden`, to contain their decorative gradients.
   * `overflow: hidden` clips an absolutely positioned descendant, and there are only about 170
   * pixels of hero below the search box, so a list of a dozen rows would have been cut off at the
   * hero's edge on the busiest page on the site. A `fixed` box is laid out against the viewport
   * instead, so no ancestor's overflow can clip it (none of them has a transform, which is the one
   * thing that would make the viewport stop being its containing block).
   *
   * The cost is that it has to be measured, and re-measured while it is open: the page can scroll
   * or be resized under it. Null until the first measurement, so it never flashes at the top left.
   */
  const [anchor, setAnchor] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(
    null,
  );

  const items: Suggestion[] = flatten(groups);
  const total = countSuggestions(groups);
  const typedText = typed?.trim() ?? "";
  const ready = isSuggestable(typedText);
  const showList = open && ready;

  useEffect(() => {
    if (typed === null) return; // nothing has been typed: no lookup, and the list stays shut

    const query = typed.trim();
    if (!isSuggestable(query)) {
      /* Back below the minimum. The counter is bumped as well as the state cleared, so an answer
         already in flight for the longer text cannot land and reopen the list. */
      latestLookup.current += 1;
      setGroups([]);
      setOpen(false);
      setHighlighted(-1);
      setLoading(false);
      setFailed(false);
      return;
    }

    const lookup = ++latestLookup.current;
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    setOpen(true);

    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/suggest?q=${encodeURIComponent(query)}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(SUGGEST_TIMEOUT_MS)]),
        });
        if (!response.ok) throw new Error(`suggest lookup failed with status ${response.status}`);
        // Inside the try on purpose: a 200 is not a promise of a readable body, and a parse that
        // throws here becomes the error state rather than an unhandled rejection.
        const body = (await response.json()) as Suggestions;
        if (lookup !== latestLookup.current) return; // a newer lookup has already answered
        setGroups(body.groups ?? []);
        // Nothing is marked to begin with: Enter must run the full search, not open the first row.
        setHighlighted(-1);
        setLoading(false);
        setOpen(true);
      } catch {
        if (controller.signal.aborted || lookup !== latestLookup.current) return;
        setGroups([]);
        setHighlighted(-1);
        setFailed(true);
        setLoading(false);
        setOpen(true);
      }
    }, SUGGEST_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [typed]);

  useEffect(() => {
    if (!showList) {
      setAnchor(null);
      return;
    }

    function measure() {
      const rect = field.current?.getBoundingClientRect();
      if (!rect) return;
      setAnchor({
        left: rect.left,
        top: rect.bottom + 4,
        width: rect.width,
        /* Never taller than the room left under the field, so the last row is always reachable on a
           phone, where the keyboard has already taken half the screen. The floor stops it
           collapsing to nothing when the field is near the bottom; it scrolls instead. */
        maxHeight: Math.max(160, Math.min(window.innerHeight * 0.6, window.innerHeight - rect.bottom - 16)),
      });
    }

    measure();
    window.addEventListener("resize", measure);
    // Capturing, so a scrolling container between here and the window counts too.
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [showList]);

  // A click anywhere else closes the list. Blur alone is not enough: a tap on the page background
  // on a phone does not always move focus.
  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent | TouchEvent) {
      if (!box.current?.contains(event.target as Node | null)) {
        setOpen(false);
        setHighlighted(-1);
      }
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
    };
  }, [open]);

  function choose(suggestion: Suggestion) {
    // Any answer still in flight is dropped, so it cannot reopen the list over the next page.
    latestLookup.current += 1;
    setGroups([]);
    setOpen(false);
    setHighlighted(-1);
    setLoading(false);
    onChange(suggestion.label);
    router.push(suggestion.href);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!ready || total === 0) return; // nothing to walk through; let the caret move as usual
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setHighlighted((current) => nextIndex(current, event.key === "ArrowDown" ? 1 : -1, total));
      return;
    }

    if (event.key === "Enter") {
      /* Only intercepted while a row is marked. With nothing marked, Enter falls through to the
         form and runs the full search — the behaviour this box had before autocomplete existed. */
      const marked = items[highlighted];
      if (showList && marked) {
        event.preventDefault();
        choose(marked);
        return;
      }
      setOpen(false);
      setHighlighted(-1);
      return;
    }

    if (event.key === "Escape") {
      if (showList) {
        // Closes the list and keeps the text: the visitor can press Search with what they typed.
        event.preventDefault();
        setOpen(false);
        setHighlighted(-1);
      }
      return;
    }

    if (event.key === "Tab") {
      setOpen(false);
      setHighlighted(-1);
    }
  }

  /* Each group is drawn under its own heading, but the keyboard walks one flat list: Down from the
     last business reaches the first category. `start` is where each group sits in that list, which
     is the index the option ids and aria-activedescendant use. */
  let cursor = 0;
  const drawn = groups.map((group) => {
    const start = cursor;
    cursor += group.items.length;
    return { group, start };
  });

  const status = failed
    ? "Suggestions could not be loaded."
    : loading
      ? "Searching..."
      : !ready
        ? ""
        : total === 0
          ? "No matches."
          : `${total} suggestion${total === 1 ? "" : "s"}. Use the arrow keys to choose one.`;

  return (
    <div className="relative" ref={box}>
      <input
        id={id}
        ref={field}
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={highlighted >= 0 && showList ? `${listId}-${highlighted}` : undefined}
        aria-describedby={statusId}
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(event) => {
          setTyped(event.target.value);
          onChange(event.target.value);
        }}
        onKeyDown={onKeyDown}
        /* No onFocus. Focusing or clicking the field must show an empty box and no dropdown, so
           there is deliberately nothing here to open one. */
        className={className}
      />

      {showList && anchor ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Search suggestions"
          style={{ left: anchor.left, top: anchor.top, width: anchor.width, maxHeight: anchor.maxHeight }}
          className="fixed z-30 overflow-y-auto overscroll-contain rounded-xl border border-neutral-200 bg-white py-1 text-left shadow-[0_12px_40px_#00161c33]"
        >
          {failed ? (
            <li role="presentation" className="px-3 py-3 text-sm text-red-700">
              We could not load suggestions just now. Press Search to look anyway.
            </li>
          ) : loading && total === 0 ? (
            <li role="presentation" className="px-3 py-3 text-sm text-neutral-600">
              Searching...
            </li>
          ) : total === 0 ? (
            <li role="presentation" className="px-3 py-3 text-sm text-neutral-600">
              Nothing matched &ldquo;{typedText}&rdquo;. Press Search to look at everything.
            </li>
          ) : (
            drawn.map(({ group, start }) => (
              <li key={group.kind} role="presentation">
                <p className="px-3 pt-2 pb-1 text-xs font-black tracking-[0.12em] text-neutral-500 uppercase">
                  {group.heading}
                </p>
                <ul role="group" aria-label={group.heading}>
                  {group.items.map((item, offset) => {
                    const index = start + offset;
                    return (
                      <li
                        key={`${item.kind}-${item.href}`}
                        id={`${listId}-${index}`}
                        role="option"
                        aria-selected={index === highlighted}
                        // Chosen on mousedown so the choice happens before the field loses focus.
                        onMouseDown={(event) => {
                          event.preventDefault();
                          choose(item);
                        }}
                        onMouseEnter={() => setHighlighted(index)}
                        className={`cursor-pointer px-3 py-3 text-base sm:py-2.5 ${
                          index === highlighted ? "bg-brand-100 text-brand-900" : "text-neutral-800"
                        }`}
                      >
                        <span className="block truncate">
                          {labelParts(item.label, typedText).map((part, at) =>
                            part.match ? (
                              <mark key={at} className="bg-transparent font-extrabold text-brand-800">
                                {part.text}
                              </mark>
                            ) : (
                              <span key={at}>{part.text}</span>
                            ),
                          )}
                        </span>
                        {item.detail ? (
                          <span className="block truncate text-sm text-neutral-500">{item.detail}</span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))
          )}
        </ul>
      ) : null}

      {/* One live region for everything a screen reader should hear about this field. */}
      <p id={statusId} aria-live="polite" className="sr-only">
        {status}
      </p>
    </div>
  );
}
