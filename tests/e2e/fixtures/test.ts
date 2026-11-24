/**
 * The `test` every suite imports, instead of Playwright's own.
 *
 * It adds the things a QA run needs on every single test, so no test has to remember them:
 *
 *   - **`pageFaults`** collects browser console errors, uncaught exceptions and failed requests
 *     while the test runs. `expectNoPageFaults()` turns them into one readable failure. A page that
 *     renders but throws in the console is a bug the eye does not catch. A request the browser
 *     *cancelled* is not one of those, and the note beside `requestfailed` says why.
 *   - **`visit`** goes to a path, keeps the HTTP status, and fails on a 5xx straight away rather
 *     than letting the assertions below it report something confusing.
 *   - **the mock API is reset** before each test in mock mode, so a test that writes cannot change
 *     what the next one reads.
 *
 * Console noise that is not a fault is filtered by support/helpers/console-noise.ts, which the
 * exploratory crawl reads too, so the two cannot disagree about what counts as a fault.
 */

import { test as base, expect, type Page, type Response } from "@playwright/test";
import { API_URL, MODE } from "../support/env";
import { isIgnoredConsoleMessage } from "../support/helpers/console-noise";

export type PageFault = {
  kind: "console" | "exception" | "request";
  text: string;
  url?: string;
};


type Fixtures = {
  pageFaults: PageFault[];
  visit: (path: string) => Promise<Response | null>;
  expectNoPageFaults: () => void;
};

export const test = base.extend<Fixtures>({
  pageFaults: async ({ page }, use, testInfo) => {
    const faults: PageFault[] = [];

    page.on("console", (message) => {
      if (message.type() !== "error") return;
      const text = message.text();
      if (!isIgnoredConsoleMessage(text)) faults.push({ kind: "console", text, url: page.url() });
    });

    page.on("pageerror", (error) => {
      faults.push({ kind: "exception", text: `${error.name}: ${error.message}`, url: page.url() });
    });

    page.on("requestfailed", (request) => {
      const failure = request.failure()?.errorText ?? "unknown";

      /*
       * `net::ERR_ABORTED` is a cancelled request, and a cancelled request is never evidence that
       * a page is broken.
       *
       * It is what Chromium reports when the renderer drops a request it no longer wants: the App
       * Router prefetches the links on a page, and a test that moves on as fast as this one does
       * leaves those prefetches in flight. A page that is genuinely broken does not abort -- it
       * answers 404 or 500, which `visit` checks, or it fails to connect, which has an error text
       * of its own and is still reported here.
       *
       * The rest of this harness already says so: support/helpers/audit.ts retries a navigation
       * that dies this way, with a note that treating these as broken links turned eighteen
       * working pages into failures in the first crawl. This is the same fault arriving through
       * the other door -- as a prefetch under a page the test is already on -- and it made
       * thirty-two public pages fail in a full run while every one of them passed on its own.
       */
      if (failure === "net::ERR_ABORTED") return;

      const text = `${request.method()} ${request.url()} failed: ${failure}`;
      if (!isIgnoredConsoleMessage(text)) faults.push({ kind: "request", text, url: page.url() });
    });

    await use(faults);

    // Attached even on a pass: a reviewer reading the report should see what the page said.
    if (faults.length > 0) {
      await testInfo.attach("page-faults.json", {
        body: JSON.stringify(faults, null, 2),
        contentType: "application/json",
      });
    }
  },

  visit: async ({ page }, use) => {
    await use(async (path: string) => {
      const response = await page.goto(path, { waitUntil: "domcontentloaded" });
      const status = response?.status() ?? 0;
      expect(status, `GET ${path} should not answer a server error`).toBeLessThan(500);
      return response;
    });
  },

  expectNoPageFaults: async ({ pageFaults }, use) => {
    await use(() => {
      const described = pageFaults.map((fault) => `  [${fault.kind}] ${fault.text}`).join("\n");
      expect(pageFaults, `The browser reported faults on this page:\n${described}`).toHaveLength(0);
    });
  },
});

/**
 * Puts the mock API's data back between tests. A no-op in live mode, where a real database is the
 * state and resetting it is not this file's business.
 */
test.beforeEach(async ({ request }) => {
  if (MODE !== "mock") return;
  await request.post(`${API_URL}/__mock/reset`).catch(() => undefined);
});

export { expect };
export type { Page };
