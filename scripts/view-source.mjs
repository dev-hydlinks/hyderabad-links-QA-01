/**
 * Fetches a page and prints its HTML formatted, one element per line.
 *
 * **Why this exists.** A deployed page's source is a single line — 143,545 characters of it on the
 * QA homepage. That is not minification and cannot be turned off: React's server renderer emits no
 * whitespace between elements, because whitespace between elements is content, and HTML the browser
 * hydrates has to match what the server sent exactly. So the page is not going to become readable;
 * something has to make it readable on the way past, which is this.
 *
 * It is deliberately dependency-free. Adding a formatter to the project to read its own output
 * would be the wrong trade (CLAUDE.md: nothing new without a real use today), and `npx prettier`
 * already works for anyone who wants it.
 *
 *   npm run view-source -- https://hyderabad-links-qa-01-main-website.vercel.app
 *   npm run view-source -- <url> --head        # just <head>, which is where SEO lives
 *   npm run view-source -- <url> --meta        # only <title> and <meta>, one per line
 *   npm run view-source -- <url> -o page.html  # write to a file instead of the terminal
 */

const argv = process.argv.slice(2);
const url = argv.find((a) => a.startsWith("http"));
const outIndex = argv.findIndex((a) => a === "-o" || a === "--out");
const outFile = outIndex > -1 ? argv[outIndex + 1] : null;
const headOnly = argv.includes("--head");
const metaOnly = argv.includes("--meta");

if (!url) {
  console.error("usage: npm run view-source -- <url> [--head] [--meta] [-o file.html]");
  process.exit(2);
}

/** Elements whose inner whitespace is significant and must be left exactly as it is. */
const VERBATIM = new Set(["pre", "textarea", "script", "style"]);
/** Elements that never have a closing tag, so they must not change the indent. */
const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

/**
 * Splits HTML into tags and text, then prints one per line with the nesting indented.
 *
 * A real parser is not needed and would be worse: this never has to *understand* the document, only
 * to put each tag on its own line. Content inside <script> and <pre> is passed through untouched,
 * because reformatting it would change what it means.
 */
function format(html) {
  const out = [];
  let depth = 0;
  let verbatim = null;

  for (const token of html.split(/(<[^>]+>)/).filter((t) => t !== "")) {
    const isTag = token.startsWith("<");

    if (verbatim) {
      out[out.length - 1] += token;
      if (isTag && token.toLowerCase().startsWith(`</${verbatim}`)) verbatim = null;
      continue;
    }

    if (!isTag) {
      const text = token.trim();
      if (text !== "") out.push("  ".repeat(depth) + text);
      continue;
    }

    const name = (/^<\/?\s*([a-zA-Z0-9-]+)/.exec(token)?.[1] ?? "").toLowerCase();
    const closing = token.startsWith("</");
    const selfClosing = token.endsWith("/>") || VOID.has(name);

    if (closing) depth = Math.max(0, depth - 1);
    out.push("  ".repeat(depth) + token);
    if (!closing && !selfClosing && !token.startsWith("<!")) {
      if (VERBATIM.has(name)) verbatim = name;
      else depth += 1;
    }
  }

  return out.join("\n");
}

const response = await fetch(url, { headers: { Accept: "text/html" } });
const html = await response.text();

let result;
if (metaOnly) {
  result = (html.match(/<title>[\s\S]*?<\/title>|<meta\s[^>]*>|<link\s[^>]*rel="canonical"[^>]*>/gi) ?? []).join("\n");
} else if (headOnly) {
  result = format(/<head[\s\S]*?<\/head>/i.exec(html)?.[0] ?? html);
} else {
  result = format(html);
}

if (outFile) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(outFile, result + "\n");
  console.error(`${url}\n  ${response.status}  ${html.length} bytes in -> ${result.split("\n").length} lines out\n  written to ${outFile}`);
} else {
  console.log(result);
}
