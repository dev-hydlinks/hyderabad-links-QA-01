/**
 * Answers one question, in a way a script can act on: is `ConnectionStrings:Default` pointing at a
 * local QA database, or at something real?
 *
 * **Why this exists.** `tests/e2e/support/guard.ts` already refuses to aim the browser suites at a
 * production host, and it says plainly what it cannot see: it checks the website and API URLs, and
 * the database connection string is not one of them. So a local API happily serving
 * `http://127.0.0.1:5080` passes that guard while connected to a shared server — and the
 * destructive work in this project (`db:reset`, `db:migrate`, `db:seed-dev`, the transactional
 * checks) goes through the connection string, not through a URL. This is the missing half.
 *
 * The production host list is the same one the browser guard keeps, deliberately duplicated rather
 * than imported: that file is TypeScript compiled by Playwright, and this has to run under plain
 * `node` before anything is installed or built. A host added there belongs here too.
 *
 * **It never prints the connection string, a host, a user or a password.** It prints a verdict and,
 * when the target is local, the catalogue name — which is the one detail you actually need to read
 * before letting a reset loose, and the one this project's own instructions say to check first.
 *
 *   node scripts/check-db-target.mjs            # exit 0 when local, 1 otherwise
 *   node scripts/check-db-target.mjs --expect HyderabadLinks_QA
 *   node scripts/check-db-target.mjs --quiet    # verdict only, for use in a condition
 *
 * Exit codes: 0 safe, 1 refused, 2 could not tell (no connection string found).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

/**
 * Reads JSON that may carry a UTF-8 byte-order mark.
 *
 * `dotnet user-secrets` and anything written by PowerShell's redirection operators leave a BOM on
 * the file, and `JSON.parse` treats it as a syntax error. The .NET configuration reader does not
 * care, so the API happily used a secrets file this script had decided did not exist -- it reported
 * "NOT FOUND" against a perfectly good connection string. Fail-safe, but wrong, and wrong in the
 * direction that gets a guard switched off for being unreliable.
 */
function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
}

/* Keep in step with PRODUCTION_HOSTS in tests/e2e/support/guard.ts. */
const PRODUCTION_HOSTS = [
  "hyderabadlinks.com",
  "vercel.app",
  "azurewebsites.net",
  "database.windows.net",
  "198.38.93.235",
];

/* SQL Server spells "this machine" several ways, and a named instance or port hangs off the end of
   any of them: `localhost\SQLEXPRESS`, `.,1433`, `(local)`. Only the server part is compared. */
const LOCAL_SERVERS = ["localhost", "127.0.0.1", "::1", "(local)", ".", "(localdb)"];

const argv = process.argv.slice(2);
const quiet = argv.includes("--quiet");
const expectIndex = argv.indexOf("--expect");
const expected = expectIndex > -1 ? argv[expectIndex + 1] : undefined;

const say = (line) => {
  if (!quiet) console.log(line);
};

// ---------------------------------------------------------------- find the connection string
/**
 * Looks where the API looks, in the order the API resolves them (Program.cs builds configuration
 * from appsettings, then appsettings.Development.json, then user-secrets, then environment
 * variables -- so the environment wins, and this reads it first).
 */
function findConnectionString() {
  const fromEnv = process.env.ConnectionStrings__Default ?? process.env["ConnectionStrings:Default"];
  if (fromEnv) return { value: fromEnv, source: "environment variable" };

  const csproj = "backend/BusinessDirectory.Api/BusinessDirectory.Api.csproj";
  let secretsId = null;
  try {
    secretsId = /<UserSecretsId>([^<]+)<\/UserSecretsId>/.exec(readFileSync(csproj, "utf8"))?.[1]?.trim() ?? null;
  } catch {
    /* no csproj here; fall through to the Development file */
  }

  if (secretsId) {
    /* The same path dotnet user-secrets uses: %APPDATA% on Windows, ~/.microsoft on everything
       else. Read for one key and not logged. */
    const candidates = [
      process.env.APPDATA ? join(process.env.APPDATA, "Microsoft", "UserSecrets", secretsId, "secrets.json") : null,
      join(homedir(), ".microsoft", "usersecrets", secretsId, "secrets.json"),
    ].filter(Boolean);

    for (const path of candidates) {
      try {
        const json = readJson(path);
        const value = json["ConnectionStrings:Default"] ?? json.ConnectionStrings?.Default;
        if (value) return { value, source: "user-secrets" };
      } catch {
        /* not there, or not readable: try the next */
      }
    }
  }

  try {
    const json = readJson("backend/BusinessDirectory.Api/appsettings.Development.json");
    const value = json.ConnectionStrings?.Default;
    if (value) return { value, source: "appsettings.Development.json" };
  } catch {
    /* fall through */
  }

  return null;
}

// ---------------------------------------------------------------- read it without echoing it
/** Pulls out only the two parts this needs. Everything else in the string is ignored. */
function parse(connectionString) {
  const parts = new Map();
  for (const pair of connectionString.split(";")) {
    const at = pair.indexOf("=");
    if (at < 1) continue;
    parts.set(pair.slice(0, at).trim().toLowerCase().replace(/\s+/g, " "), pair.slice(at + 1).trim());
  }
  const server = parts.get("server") ?? parts.get("data source") ?? parts.get("addr") ?? parts.get("address") ?? "";
  const catalog = parts.get("database") ?? parts.get("initial catalog") ?? "";
  return { server, catalog };
}

/** The server part with any instance name, port or protocol prefix taken off. */
function serverHost(server) {
  let host = server.trim().toLowerCase();
  host = host.replace(/^(tcp|np|lpc):/, "");
  /* `(localdb)\MSSQLLocalDB` and `(local)` both start with a bracketed token, so those are matched
     whole before anything is split off the end. */
  if (host.startsWith("(local)")) return "(local)";
  if (host.startsWith("(localdb)")) return "(localdb)";
  host = host.split("\\")[0];
  host = host.split(",")[0];
  return host.trim();
}

// ---------------------------------------------------------------- verdict
const found = findConnectionString();

if (!found) {
  say("db target: NOT FOUND");
  say("  No ConnectionStrings:Default in the environment, user-secrets or appsettings.Development.json.");
  say("  Nothing was checked, so nothing is safe to assume. Set it before running a database command.");
  process.exit(2);
}

const { server, catalog } = parse(found.value);
const host = serverHost(server);

if (host === "") {
  say("db target: REFUSED");
  say(`  The connection string from ${found.source} has no server in it that this can read.`);
  process.exit(1);
}

if (PRODUCTION_HOSTS.some((bad) => host.includes(bad))) {
  /* Which entry matched is deliberately not printed. Naming the pattern looks harmless until you
     notice the list holds a bare IP address, in which case the pattern *is* the host -- the guard's
     own test caught that. The verdict plus the list in this file is enough to act on. */
  say("db target: REFUSED - production");
  say("  The server is on the known-production list in this script. No flag turns this off.");
  say("  Take a copy and point at that instead.");
  process.exit(1);
}

const local = LOCAL_SERVERS.includes(host);
if (!local) {
  say("db target: REFUSED - not local");
  say(`  The server is not this machine, and it is not on the production list either (from ${found.source}).`);
  say("  Destructive database commands in this project are for a local QA database only.");
  process.exit(1);
}

if (expected && catalog.toLowerCase() !== expected.toLowerCase()) {
  say("db target: REFUSED - wrong catalogue");
  say(`  Local, but the catalogue is "${catalog || "(none named)"}" and --expect asked for "${expected}".`);
  process.exit(1);
}

say("db target: local");
say(`  catalogue: ${catalog || "(none named -- the connection string sets no database)"}`);
say(`  resolved from: ${found.source}`);
process.exit(0);
