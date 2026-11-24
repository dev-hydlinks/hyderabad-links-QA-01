/**
 * The checks worth making on every page, in one place.
 *
 * The point of a page audit is that it is the same audit everywhere: a new page gets a line in a
 * list and inherits the whole thing. What it looks for is what a person would notice first —
 * nothing rendered, an error panel, an empty title, no heading, an image that did not load — and
 * nothing more clever than that, because a check nobody understands gets deleted the first time it
 * is wrong.
 */

import { expect, type Page } from "@playwright/test";

/** Wording the websites use when something went wrong. A page showing one of these is not healthy. */
const ERROR_WORDING = [
  "Application error",
  "Internal Server Error",
  "Unhandled Runtime Error",
  "This page could not be loaded",
  "The mock API has no fixture",
];

export type PageAudit = {
  /** Expected substring of the document title. Skipped when absent. */
  title?: string | RegExp;
  /** Expected substring of the first <h1>. Skipped when absent. */
  heading?: string | RegExp;
  /** A page that is allowed to answer 404, such as a deliberately unknown slug. */
  expectStatus?: number;
};

/** Fails when the page is showing one of the application's error screens. */
export async function expectNoErrorScreen(page: Page): Promise<void> {
  const body = (await page.locator("body").innerText()).slice(0, 4000);
  for (const wording of ERROR_WORDING) {
    expect(body, `The page is showing an error screen ("${wording}") at ${page.url()}`).not.toContain(wording);
  }
}

/**
 * Runs `fn` in the page, and survives the page navigating again while it does.
 *
 * Several screens redirect after their first render — a server `redirect()` on a refused API call,
 * or the session middleware sending someone to sign in — and an `evaluate` caught in the middle of
 * that throws "Execution context was destroyed". That is the page moving, not a fault, so it is
 * waited out and tried once more.
 */
export async function evaluateSettled<T>(page: Page, fn: () => T): Promise<T> {
  try {
    return await page.evaluate(fn);
  } catch (error) {
    if (!/Execution context was destroyed|Target closed/.test(String(error))) throw error;
    await page.waitForLoadState("domcontentloaded");
    return page.evaluate(fn);
  }
}

/**
 * How many main landmarks the page has. One is right; none and two are both bugs.
 *
 * Counted rather than asserted present, because the fix for a missing landmark is a wrapper added
 * in a layout and the mistake that comes with it is a second one in the page inside. `[role=main]`
 * counts too: it is the same landmark to a screen reader.
 */
export async function mainLandmarkCount(page: Page): Promise<number> {
  return evaluateSettled(page, () => document.querySelectorAll("main, [role=main]").length);
}

/** Every <img> that the browser loaded with no pixels in it: a broken image the visitor can see. */
export async function brokenImages(page: Page): Promise<string[]> {
  return evaluateSettled(page, () =>
    Array.from(document.images)
      .filter((image) => image.currentSrc !== "" && image.complete && image.naturalWidth === 0)
      .map((image) => image.currentSrc),
  );
}

/**
 * Navigation failures that are a collision, not a fault.
 *
 * Chromium says `ERR_ABORTED` or "interrupted by another navigation" when a `goto` lands while the
 * App Router is doing a client-side navigation or an RSC prefetch of its own — which, in a test
 * that moves from page to page as fast as it can, is common. Reported as broken links, these made
 * eighteen working pages look broken in the first crawl.
 */
const RETRYABLE_NAVIGATION = /ERR_ABORTED|interrupted by another navigation|ERR_NETWORK_CHANGED/;

/** Goes to a path, and tries once more when the failure was a collision rather than a fault. */
export async function gotoSettled(page: Page, path: string) {
  try {
    return await page.goto(path, { waitUntil: "domcontentloaded" });
  } catch (error) {
    if (!RETRYABLE_NAVIGATION.test(String(error))) throw error;
    await page.goto("about:blank").catch(() => undefined);
    return page.goto(path, { waitUntil: "domcontentloaded" });
  }
}

/** The whole audit: run it after navigating. */
export async function auditPage(page: Page, audit: PageAudit = {}): Promise<void> {
  await expectNoErrorScreen(page);

  /*
   * Waited for, not read once. Next.js streams a page's metadata, and when `generateMetadata`
   * resolves after the shell has flushed the <title> arrives in a later chunk — so a single read at
   * DOMContentLoaded sees an empty title depending on how warm the caches are. It reported "no
   * document title" on a homepage that has one, and only when the test ran after another.
   */
  await expect
    .poll(async () => (await page.title()).trim(), {
      message: `${page.url()} has no document title`,
      timeout: 10_000,
    })
    .not.toBe("");

  const title = await page.title();
  if (audit.title) expect(title).toMatch(toRegExp(audit.title));

  const h1 = page.locator("h1").first();
  if (await h1.count()) {
    const text = (await h1.innerText()).trim();
    expect(text, `${page.url()} has an empty <h1>`).not.toBe("");
    if (audit.heading) expect(text).toMatch(toRegExp(audit.heading));
  } else if (audit.heading) {
    expect(await h1.count(), `${page.url()} has no <h1> at all`).toBeGreaterThan(0);
  }

  const broken = await brokenImages(page);
  expect(broken, `Images on ${page.url()} failed to load:\n${broken.join("\n")}`).toHaveLength(0);
}

function toRegExp(value: string | RegExp): RegExp {
  return typeof value === "string" ? new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : value;
}

/**
 * The accessibility checks that catch the mistakes this codebase could actually make, without
 * pulling in an audit engine: a main landmark, labelled form fields, and no empty links or buttons.
 *
 * It is deliberately not a substitute for axe. When the first full audit happens, adding
 * @axe-core/playwright and calling it from here is the obvious next step; this is what runs today.
 */
export async function auditAccessibilityBasics(page: Page): Promise<string[]> {
  return evaluateSettled(page, () => {
    const problems: string[] = [];
    const describe = (element: Element) =>
      `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}` +
      `${element.className && typeof element.className === "string" ? `.${element.className.split(" ")[0]}` : ""}`;

    if (!document.querySelector("main, [role=main]")) problems.push("The page has no <main> landmark.");
    if (document.querySelectorAll("h1").length > 1) problems.push("The page has more than one <h1>.");
    if (!document.documentElement.lang) problems.push("<html> has no lang attribute.");

    for (const control of Array.from(document.querySelectorAll("input, select, textarea"))) {
      const element = control as HTMLInputElement;
      if (element.type === "hidden") continue;
      const labelled =
        element.labels?.length ||
        element.getAttribute("aria-label") ||
        element.getAttribute("aria-labelledby") ||
        element.getAttribute("title");
      if (!labelled) problems.push(`Form control with no label: ${describe(element)}`);
    }

    for (const element of Array.from(document.querySelectorAll("a, button"))) {
      const text = (element.textContent ?? "").trim();
      const labelled = text || element.getAttribute("aria-label") || element.querySelector("img[alt]:not([alt=''])");
      if (!labelled) problems.push(`Control with no accessible name: ${describe(element)}`);
    }

    for (const image of Array.from(document.images)) {
      if (!image.hasAttribute("alt")) problems.push(`Image with no alt attribute: ${image.currentSrc}`);
    }

    return problems;
  });
}
