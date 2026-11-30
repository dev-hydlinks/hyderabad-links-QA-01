/**
 * Answers one question, in a way a script can act on: is `ConnectionStrings:Default` pointing at a
 * local QA database, or at something real?
 *
 * **Why this exists.** The destructive work in this project (`db:reset`, `db:migrate`, `db:seed-dev`,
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
 *   node scripts/check-db-target.mjs --expect hyderab3_qa2_hl_db
 *   node scripts/check-db-target.mjs --quiet       # verdict only, for use in a condition
 *   node scripts/check-db-target.mjs --local-only  # refuse an approved remote QA server too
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

/* The known-production hosts. This list is now the only copy. */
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

/*
 * Approved REMOTE QA servers, by exact hostname.
 *
 * **Why this exists.** There is no local SQL Server on this machine: SQL Server has no native macOS
 * build and this project has no Docker. The QA database is therefore remote, and a guard that only
 * admits `localhost` admits nothing at all -- which is the state that gets a guard switched off for
 * being useless. This list is how a real QA database is named, once, in a committed file, where it
 * can be reviewed.
 *
 * **Empty is the safe default, and it is the default.** With nothing here the guard behaves exactly
 * as it did before: local only. Adding an entry is a deliberate act and needs the owner's approval.
 *
 * **Three things an entry does NOT relax.**
 *
 *   1. `--expect <catalogue>` becomes **mandatory** for a remote target. CLAUDE.md says DEV and QA
 *      may share one SQL Server host, so on a shared host the hostname proves nothing and the
 *      catalogue name is the only thing that separates the two databases. A remote target with no
 *      `--expect` is refused even when its host is on this list.
 *   2. `--local-only` refuses every remote target regardless. The destructive verbs
 *      (`db:reset`, `db:seed-dev`, `db:repair`) pass it, so they stay local-only as they always
 *      were.
 *   3. An entry must be the **whole** hostname. The production list below is matched as a substring,
 *      deliberately, so that any `*.database.windows.net` is caught; this list is matched by
 *      equality, so an entry can never widen into a pattern.
 *
 * **An entry here overrides the production list, and that is the point of the exactness.** An Azure
 * SQL QA database lives on `database.windows.net`, which the production list refuses by pattern. A
 * full hostname is a narrower and more specific statement than that pattern, so it wins -- but
 * adding one means stating, in writing, that this exact server is QA. Never put a DEV or production
 * server here. If you are not certain which a server is, it does not go in this list.
 *
 * Nothing but hostnames goes between the brackets below: a test reads the array and asserts its
 * exact contents, which is what keeps this list honest rather than merely intended -- and that test
 * caught an example hostname left in a comment inside the brackets, where it counted as a real
 * approved entry.
 *
 * ---------------------------------------------------------------------------------------------
 * **The one approved entry, and what it costs. Read this before touching it.**
 *
 * `198.38.93.235` is the QA SQL Server, verified by the owner on 2026-11-30. It is **also the host
 * of the production database** `hyderab3_workingmodel` (docs/PROJECT_STATUS.md, docs/REPAIR_STATUS.md):
 * one SQL Server 2022 Express instance holding QA, production and an unrelated application in
 * separate catalogues. That is why the address is in PRODUCTION_HOSTS below *as well*, and it stays
 * there.
 *
 * So approving it moves the protection rather than removing it:
 *
 *   before   the address was refused outright, so no db: command could reach that server at all
 *   after    the address is reachable, and the CATALOGUE is what separates QA from production
 *
 * Three things make that trade safe, and none of them may be weakened:
 *
 *   1. `--expect` is mandatory for a remote target, and every `db:` script in package.json passes
 *      `--expect hyderab3_qa2_hl_db`. A connection string naming `hyderab3_workingmodel` is
 *      refused on the catalogue, on this very server, with the right host. There is a test for it.
 *   2. The destructive verbs (`db:reset`, `db:seed-dev`, `db:repair`) pass `--local-only`, so they
 *      refuse this server outright. Nothing can reset or re-seed anything on the shared host.
 *   3. The entry is an exact address. It cannot widen into a pattern.
 *
 * If the QA database ever moves to its own server, delete this entry rather than adding to it.
 */
const APPROVED_QA_SERVERS = ["198.38.93.235"];

const argv = process.argv.slice(2);
const quiet = argv.includes("--quiet");
const localOnly = argv.includes("--local-only");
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

const local = LOCAL_SERVERS.includes(host);
/* Equality, not `includes`: see APPROVED_QA_SERVERS. An approved host is checked before the
   production list, because naming one exact server is a narrower statement than a pattern. */
const approvedRemote = !local && APPROVED_QA_SERVERS.includes(host);

if (!local && !approvedRemote) {
  if (PRODUCTION_HOSTS.some((bad) => host.includes(bad))) {
    /* Which entry matched is deliberately not printed. Naming the pattern looks harmless until you
       notice the list holds a bare IP address, in which case the pattern *is* the host -- the guard's
       own test caught that. The verdict plus the list in this file is enough to act on. */
    say("db target: REFUSED - production");
    say("  The server is on the known-production list in this script.");
    say("  Take a copy and point at that instead.");
    process.exit(1);
  }

  say("db target: REFUSED - not local");
  say(`  The server is not this machine, and it is not an approved QA server (from ${found.source}).`);
  say("  Add it to APPROVED_QA_SERVERS in this script only if it is certainly the QA server.");
  process.exit(1);
}

if (approvedRemote && localOnly) {
  /* The destructive verbs. An approved remote QA database is still not somewhere to run a reset. */
  say("db target: REFUSED - this command is local-only");
  say("  The server is an approved QA server, but this command drops or rewrites whole tables and");
  say("  is restricted to a local database. Run it against a local copy instead.");
  process.exit(1);
}

if (approvedRemote && !expected) {
  /* The host alone is not enough: DEV and QA may share one server (CLAUDE.md), so the catalogue is
     the only thing separating them. Refusing here is what stops an approved host being a blank
     cheque over every database on it. */
  say("db target: REFUSED - remote target needs an expected catalogue");
  say("  The server is approved, but no --expect was given, and one QA server may hold more than");
  say("  one database. Name the catalogue the command is for.");
  process.exit(1);
}

if (expected && catalog.toLowerCase() !== expected.toLowerCase()) {
  say("db target: REFUSED - wrong catalogue");
  say(`  The server is allowed, but the catalogue is "${catalog || "(none named)"}" and --expect asked for "${expected}".`);
  process.exit(1);
}

say(approvedRemote ? "db target: approved QA server" : "db target: local");
say(`  catalogue: ${catalog || "(none named -- the connection string sets no database)"}`);
say(`  resolved from: ${found.source}`);
process.exit(0);
