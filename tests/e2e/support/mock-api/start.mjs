/**
 * Starts the mock API. Playwright runs this as a `webServer` in mock mode; you can also run it by
 * hand to open the websites against fixtures in your own browser:
 *
 *   node tests/e2e/support/mock-api/start.mjs --port 5099
 *   API_BASE_URL=http://127.0.0.1:5099 npm run dev:main
 */

import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createMockApi } from "./server.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../../..");

const argPort = process.argv.indexOf("--port");
const port = Number(argPort > -1 ? process.argv[argPort + 1] : process.env.MOCK_API_PORT ?? 5099);
const quiet = !process.argv.includes("--verbose");

const api = createMockApi({
  missLogPath: resolve(repoRoot, "tests/e2e/reports/mock-api-misses.jsonl"),
  quiet,
});

const address = await api.listen(port);
console.log(`mock API listening on http://127.0.0.1:${address.port} (${quiet ? "quiet" : "verbose"})`);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    await api.close();
    process.exit(0);
  });
}
