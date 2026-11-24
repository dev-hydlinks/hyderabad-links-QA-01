/**
 * The one thing in this directory that must never be softened: these tests do not touch
 * production.
 *
 * They sign in, submit forms, approve listings and delete things. Pointed at the live site that is
 * not a test run, it is an incident. The guard runs from the Playwright config, before a single
 * browser starts, and throws rather than warns.
 *
 * It refuses two kinds of target:
 *
 *   1. **Anything on the known-production list.** The live domain, the Vercel deployments, the App
 *      Service, and the database host (`198.38.93.235`, which is a shared box holding an unrelated
 *      application as well — see docs/REPAIR_STATUS.md). No environment variable turns this off.
 *      If you need to test against one of them, you do not: you take a copy.
 *   2. **Anything that is not local**, unless `HL_ALLOW_REMOTE_TARGET=1` is set. That covers a
 *      staging host somebody deliberately wants to walk, while still stopping a typo from sending a
 *      destructive suite somewhere real.
 */

/**
 * Hosts these tests will never be pointed at. Substring matched against the hostname, so a
 * preview deployment under the same domain is caught too.
 */
const PRODUCTION_HOSTS = [
  "hyderabadlinks.com",
  "vercel.app",
  "azurewebsites.net",
  "database.windows.net",
  "198.38.93.235",
];

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1", "0.0.0.0", "[::1]"];

export class ProductionTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProductionTargetError";
  }
}

function hostnameOf(target: string): string {
  /* An empty hostname is the case worth spelling out: `new URL("localhost:3000")` parses happily,
     with "localhost:" read as the scheme and no host at all. Treating that as a URL would mean a
     missing "http://" quietly passed every check below. */
  let hostname = "";
  try {
    hostname = new URL(target).hostname.toLowerCase();
  } catch {
    hostname = "";
  }
  if (hostname === "") {
    throw new ProductionTargetError(
      `"${target}" is not a URL. The end-to-end tests need a full origin, for example http://127.0.0.1:3000.`,
    );
  }
  return hostname;
}

/** Throws unless `target` is a safe thing to run a destructive test suite against. */
export function assertSafeTarget(label: string, target: string): void {
  const host = hostnameOf(target);

  const production = PRODUCTION_HOSTS.find((candidate) => host === candidate || host.endsWith(`.${candidate}`) || host.includes(candidate));
  if (production) {
    throw new ProductionTargetError(
      `Refusing to run the end-to-end tests: ${label} is ${target}, which matches the production host "${production}". ` +
        `These tests sign in and write. Point them at a local or disposable environment instead. ` +
        `This check cannot be switched off — see tests/e2e/support/guard.ts.`,
    );
  }

  if (!LOCAL_HOSTS.includes(host) && process.env.HL_ALLOW_REMOTE_TARGET !== "1") {
    throw new ProductionTargetError(
      `Refusing to run the end-to-end tests: ${label} is ${target}, which is not local. ` +
        `If that is a disposable test environment, set HL_ALLOW_REMOTE_TARGET=1 to confirm it. ` +
        `Never set it for anything carrying real listings, accounts or payments.`,
    );
  }
}

/** Checks every target the run will touch. Called once from playwright.config.ts. */
export function assertSafeTargets(targets: Record<string, string>): void {
  for (const [label, target] of Object.entries(targets)) assertSafeTarget(label, target);
}
