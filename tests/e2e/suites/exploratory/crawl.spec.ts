/**
 * The exploratory pass: follow every internal link from the homepage and report what breaks.
 *
 * This is the part of the system meant to find what nobody wrote a test for. It does not know what
 * the pages are supposed to say — it only knows that a link on the site should not lead to a 404,
 * a 500, an error screen or a page that throws in the console.
 *
 * It is bounded on purpose (`MAX_PAGES`), because an unbounded crawl of a directory site never
 * finishes: a listing links to an area, which links to a category, which links to more listings.
 * Raise it with HL_CRAWL_MAX when auditing.
 */

import { test, expect } from "../../fixtures/test";
import { evaluateSettled, expectNoErrorScreen, gotoSettled } from "../../support/helpers/audit";
import { isIgnoredConsoleMessage } from "../../support/helpers/console-noise";

const MAX_PAGES = Number(process.env.HL_CRAWL_MAX ?? 40);

/** Paths the crawl stays away from, and why. */
const AVOID = [
  /^\/login/, // starts a sign-in the crawl cannot finish
  /^\/account/, // behind sign-in; the owner suite covers it
  /^\/my/, // behind sign-in; the customer suite covers it
  /^\/api\//, // not a page
  /\.(xml|txt|json|ico|png|jpg|svg|webp)$/i,
];

type Visit = { path: string; status: number; from: string; problem?: string };

/** The first line of an error, which is the part worth putting in a report. */
const firstLine = (error: unknown) => String((error as Error).message ?? error).split("\n")[0] ?? "";

test("every link reachable from the homepage leads somewhere that works", async ({ page }, testInfo) => {
  test.setTimeout(10 * 60_000);

  const queue: { path: string; from: string }[] = [{ path: "/", from: "(start)" }];
  const seen = new Set<string>();
  const visits: Visit[] = [];
  const faults: Visit[] = [];

  while (queue.length > 0 && seen.size < MAX_PAGES) {
    const next = queue.shift()!;
    if (seen.has(next.path)) continue;
    seen.add(next.path);

    const consoleErrors: string[] = [];
    const onConsole = (message: { type: () => string; text: () => string }) => {
      if (message.type() !== "error") return;
      const text = message.text();
      if (!isIgnoredConsoleMessage(text)) consoleErrors.push(text);
    };
    page.on("console", onConsole);

    let status = 0;
    let problem: string | undefined;
    try {
      const response = await gotoSettled(page, next.path);
      status = response?.status() ?? 0;
      if (status >= 400) problem = `answered ${status}`;
      else {
        try {
          await expectNoErrorScreen(page);
        } catch (error) {
          problem = (error as Error).message.split("\n")[0];
        }
        const firstError = consoleErrors[0];
        if (!problem && firstError) problem = `console error: ${firstError.slice(0, 200)}`;
      }
    } catch (error) {
      problem = `navigation failed: ${firstLine(error)}`;
      /* A failed navigation leaves the browser part-way through one, and every later goto then
         reports "interrupted by another navigation" — one broken link turning into a page of
         noise. Parking on about:blank puts it back to a known state. */
      await page.goto("about:blank").catch(() => undefined);
    } finally {
      page.off("console", onConsole);
    }

    const visit: Visit = { path: next.path, status, from: next.from, problem };
    visits.push(visit);
    if (problem) faults.push(visit);

    /* A console error is worth reporting and is no reason to stop exploring; a page that did not
       load has no links to read. Keeping those two apart is what lets one noisy page not hide the
       rest of the site. */
    if (status === 0 || status >= 400) continue;

    /* Reading the links can race with the page navigating again (a redirect that arrives after the
       first render). That is not a fault in the page, so it is retried and then given up on for
       this page rather than ending the crawl. */
    let hrefs: string[] = [];
    try {
      hrefs = await evaluateSettled(page, () =>
        Array.from(document.querySelectorAll("a[href]"))
          .map((anchor) => anchor.getAttribute("href") ?? "")
          .filter((href) => href.startsWith("/")),
      );
    } catch (error) {
      visits[visits.length - 1] = { ...visit, problem: `could not read the links: ${firstLine(error)}` };
      continue;
    }

    for (const href of hrefs) {
      const path = href.split("#")[0];
      if (!path || seen.has(path)) continue;

      /* `//host/path` is a protocol-relative URL: it looks like an internal path and is not one.
         It is recorded as a fault and not followed — following one is what turned a single broken
         link into a page of redirect errors the first time this ran. */
      if (path.startsWith("//")) {
        seen.add(path);
        const fault: Visit = {
          path,
          status: 0,
          from: next.path,
          problem: "links to a protocol-relative URL, which leaves this site",
        };
        visits.push(fault);
        faults.push(fault);
        continue;
      }

      if (AVOID.some((pattern) => pattern.test(path))) continue;
      queue.push({ path, from: next.path });
    }
  }

  await testInfo.attach("crawl.json", {
    body: JSON.stringify({ visited: visits.length, faults, visits }, null, 2),
    contentType: "application/json",
  });

  const described = faults.map((fault) => `  ${fault.path} (linked from ${fault.from}): ${fault.problem}`).join("\n");
  expect(faults, `${faults.length} of ${visits.length} crawled pages have a problem:\n${described}`).toHaveLength(0);
});
