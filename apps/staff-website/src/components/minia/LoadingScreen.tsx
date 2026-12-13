/**
 * The placeholder a staff screen shows while the server is fetching its rows.
 *
 * <b>Why this exists at all.</b> Every screen under /admin and /super-admin is
 * `dynamic = "force-dynamic"` and renders on the server, so navigating to one meant the browser
 * sat on the *previous* screen — fully interactive, showing the wrong data — until the new one
 * arrived. On the QA host a staff list costs the API two round trips to a database in another
 * datacentre, so that pause is long enough to click something in the old screen by mistake.
 * Next.js shows this file automatically for the duration, and it is one file per surface rather
 * than one per screen because `loading.tsx` applies to every nested route.
 *
 * <b>Why it mirrors the real layout.</b> `page-title-box`, then a `card` of rows, is what every
 * Minia screen is. Matching it means the content does not jump when it arrives, which is the
 * difference between a skeleton and a spinner that is replaced by something a different size.
 *
 * <b>Accessibility.</b> One `role="status"` with a sentence a screen reader reads, and the grey
 * bars marked `aria-hidden` — they are decoration, and announcing twelve empty bars would be
 * worse than announcing nothing.
 *
 * A reader who has asked for less movement gets static bars rather than no feedback -- but not
 * for the reason this comment used to give. It said `animate-pulse` respects
 * `prefers-reduced-motion` "through Tailwind's own media query", and it does not: Tailwind gates
 * motion behind the `motion-safe:` variant, and a bare `animate-pulse` animates regardless. It
 * was measured doing exactly that. What makes the sentence true now is the blanket rule in
 * app/globals.css, which reaches this utility along with the theme's own transitions.
 */
export function LoadingScreen({ title, rows = 8 }: { title: string; rows?: number }) {
  return (
    <>
      <div className="row">
        <div className="col-12">
          <div className="page-title-box d-sm-flex align-items-center justify-content-between">
            <div
              aria-hidden="true"
              className="h-5 w-48 max-w-full animate-pulse rounded-full bg-slate-200"
            />
            <div
              aria-hidden="true"
              className="mt-2 h-4 w-32 max-w-full animate-pulse rounded-full bg-slate-200 mt-sm-0"
            />
          </div>
        </div>
      </div>

      <div className="row">
        <div className="col-12">
          <div className="card">
            <div className="card-body">
              <div role="status">
                <span className="sr-only">Loading {title}…</span>
              </div>

              {/* A header bar, then one bar per row, each a little different so it reads as a
                  table rather than a block. */}
              <div
                aria-hidden="true"
                className="mb-4 h-4 w-full animate-pulse rounded bg-slate-200"
              />
              {Array.from({ length: rows }, (_, index) => (
                <div key={index} className="mb-3 flex items-center gap-3">
                  <div className="h-9 w-9 shrink-0 animate-pulse rounded-full bg-slate-100" />
                  <div
                    className="h-3 animate-pulse rounded-full bg-slate-100"
                    style={{ width: `${55 + ((index * 7) % 35)}%` }}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
