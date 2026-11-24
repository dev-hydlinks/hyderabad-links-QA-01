/**
 * Which browser console messages are noise, in one place.
 *
 * It is one place because two readers of the console — the `pageFaults` fixture and the exploratory
 * crawl — have to agree. When they did not, the crawl reported a development-mode warning as a
 * fault on every page while the page audits passed, which is the kind of disagreement that makes
 * people stop trusting a suite.
 *
 * Each entry needs a reason, and "it was failing the test" is not a reason. Keep the list short:
 * everything in it is something a real user could be seeing.
 */

export const IGNORED_MESSAGES: { pattern: RegExp; because: string }[] = [
  {
    pattern: /favicon\.ico/i,
    because: "A missing favicon is a 404 on a decorative file; the SEO suite checks the icons instead.",
  },
  {
    pattern: /Download the React DevTools/i,
    because: "React's own development advice, printed by every development build.",
  },
  {
    pattern: /\[Fast Refresh\]|webpack-hmr|hot-update|_next\/hmr/i,
    because: "next dev's hot reload chatter. Absent from a production build.",
  },
  {
    pattern: /eval\(\) is not supported in this environment/i,
    because:
      "React's development build uses eval() for its debugging features, and this site's CSP does " +
      "not allow it (apps/main-website/next.config.ts). Production React never calls eval, so this " +
      "is only ever seen under `next dev`. The README says how to audit a production build instead.",
  },
  {
    pattern: /fonts\.googleapis\.com/i,
    because:
      "The staff site's vendor stylesheet (app.min.css) keeps the original's @import of IBM Plex " +
      "Sans from Google, and the staff CSP refuses it. That is deliberate and documented: the font " +
      "is self-hosted instead (apps/staff-website/src/components/minia/minia-fonts.css), so the " +
      "typography is right and the refused import changes nothing a person can see. Every staff " +
      "screen reports it, which would drown out any real console error.",
  },
];

export function isIgnoredConsoleMessage(text: string): boolean {
  return IGNORED_MESSAGES.some((entry) => entry.pattern.test(text));
}
