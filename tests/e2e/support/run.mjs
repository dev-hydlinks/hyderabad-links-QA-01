/**
 * Runs Playwright with HL_MODE set, and forwards whatever else you typed.
 *
 * It exists because `HL_MODE=live npm run test:e2e` is a POSIX idiom and this project is developed
 * on Windows, where npm runs scripts through cmd.exe and that line sets nothing. One small runner
 * is better than a cross-env dependency for a single variable.
 *
 *   npm run test:e2e:live -- --project api
 *   node tests/e2e/support/run.mjs --mode live --project api
 */

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const argv = process.argv.slice(2);
const modeIndex = argv.indexOf("--mode");
const mode = modeIndex > -1 ? argv[modeIndex + 1] : "mock";
const forwarded = modeIndex > -1 ? [...argv.slice(0, modeIndex), ...argv.slice(modeIndex + 2)] : argv;

if (!["mock", "live"].includes(mode)) {
  console.error(`--mode must be "mock" or "live"; got "${mode}".`);
  process.exit(2);
}

const repoRoot = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const config = "tests/e2e/playwright.config.ts";

const child = spawn("npx", ["playwright", "test", "--config", config, ...forwarded], {
  cwd: repoRoot,
  env: { ...process.env, HL_MODE: mode },
  stdio: "inherit",
  shell: process.platform === "win32",
});

child.on("exit", (code) => process.exit(code ?? 1));
