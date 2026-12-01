import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Account deletion cannot be reached without an OTP, and cannot be survived by a session.
 *
 * The behaviour that needs rows is asserted in `database/sqlserver/checks/account_deletion.sql`,
 * and the pure parts in `AccountDeletionTests`. What is pinned here is the wiring that holds the
 * two together — the things that are easy to write correctly once and easy to undo later without
 * any test noticing:
 *
 *   - every entry point consumes a code before it changes anything;
 *   - each action uses its own OTP purpose, so a code cannot be spent on a different action;
 *   - the deadline is the database's clock, never a value from the request;
 *   - confirming a request revokes every session, not just the current one;
 *   - the finaliser re-checks the deadline under a lock, so a revocation cannot be raced;
 *   - a pending account is issued no tokens.
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const api = join(root, "backend", "BusinessDirectory.Api");

const deletionEndpoints = readFileSync(join(api, "Endpoints", "OwnerAccountDeletionEndpoints.cs"), "utf8");
const ownerAuth = readFileSync(join(api, "Endpoints", "OwnerAuthEndpoints.cs"), "utf8");
const accountDeletion = readFileSync(join(api, "Auth", "AccountDeletion.cs"), "utf8");
const finaliser = readFileSync(join(api, "Auth", "AccountDeletionFinaliser.cs"), "utf8");

/** Prose describes the old behaviour at length; assertions must not read it. */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*(\/\/|\/\/\/).*$/gm, "");

test("nothing is marked for deletion without a code being consumed", () => {
  const body = stripComments(deletionEndpoints);

  const consume = body.indexOf("ConsumeCode(");
  const mark = body.indexOf("AccountDeletion.RequestAsync(");
  assert.notEqual(consume, -1, "the confirm handler must consume an OTP");
  assert.notEqual(mark, -1, "the confirm handler must mark the account");
  assert.ok(consume < mark, "the code must be verified before the account is marked");
});

test("nothing is revoked without a code being consumed", () => {
  const body = stripComments(deletionEndpoints);
  const revokeHandler = body.slice(body.indexOf("private static async Task<IResult> Revoke("));

  const consume = revokeHandler.indexOf("ConsumeCode(");
  const revoke = revokeHandler.indexOf("AccountDeletion.RevokeAsync(");
  assert.ok(consume !== -1 && revoke !== -1, "the revoke handler must do both");
  assert.ok(consume < revoke, "the code must be verified before the deletion is cancelled");
});

test("each action uses its own OTP purpose", () => {
  const body = stripComments(deletionEndpoints);
  assert.match(body, /ConsumeCode\(\s*AccountDeletion\.RequestPurpose/, "confirming must use the request purpose");
  assert.match(body, /ConsumeCode\(\s*AccountDeletion\.RevokePurpose/, "revoking must use the revoke purpose");
  assert.doesNotMatch(
    body,
    /ConsumeCode\(\s*OtpFlow\.OwnerPurpose/,
    "a sign-in code must not be spendable on deletion",
  );
});

test("a wrong guess still costs an attempt", () => {
  // Rolling back a failed guess would buy unlimited tries.
  const body = stripComments(deletionEndpoints);
  const rejected = [...body.matchAll(/RejectedAfterAttempt/g)].length;
  assert.equal(rejected, 2, "both handlers must commit the attempt counter on a wrong code");
});

test("the deadline comes from the database, not from the request", () => {
  const body = stripComments(accountDeletion);
  assert.match(
    body,
    /DATEADD\(day, @days, SYSUTCDATETIME\(\)\)/,
    "the deadline must be computed by the database in UTC",
  );
  assert.doesNotMatch(
    stripComments(deletionEndpoints),
    /ScheduledFor\s*=|scheduledFor:\s*request/,
    "no handler may accept a deadline from the caller",
  );
});

test("a second request cannot move the deadline", () => {
  assert.match(
    stripComments(accountDeletion),
    /WHERE id = @id AND status = 'active'/,
    "marking must only match an active account, so a repeat request changes nothing",
  );
});

test("confirming a deletion revokes every session", () => {
  assert.match(
    stripComments(deletionEndpoints),
    /DELETE FROM dbo\.user_sessions WHERE user_id = @id/,
    "every session must go, not only the one that asked",
  );
});

test("a pending account is issued no tokens", () => {
  const body = stripComments(ownerAuth);
  const branch = body.slice(
    body.indexOf("AccountDeletion.PendingStatus"),
    body.indexOf('if (userStatus != "active")'),
  );
  assert.ok(branch.length > 0, "the sign-in must have a branch for a pending account");
  assert.doesNotMatch(branch, /CreateAccessToken|SessionStore\.Owner\.Create/, "no session may be issued");
  assert.match(branch, /Status409Conflict/, "the refusal must be distinguishable from a suspension");
});

test("the finaliser re-checks the deadline under a lock", () => {
  const body = stripComments(finaliser);
  assert.match(body, /WITH \(UPDLOCK, HOLDLOCK, ROWLOCK\)/, "the row must be locked before acting");
  assert.match(
    body,
    /deletion_scheduled_for <= COALESCE\(@now, SYSUTCDATETIME\(\)\)/,
    "eligibility must be decided by the database clock, inside the transaction",
  );
});

test("the finaliser leaves shared businesses alone", () => {
  assert.match(
    stripComments(finaliser),
    /NOT EXISTS \(\s*SELECT 1 FROM dbo\.business_members other\s*WHERE other\.business_id = bm\.business_id AND other\.user_id <> @id\)/,
    "only businesses with no other member may be cleared up",
  );
});

test("a listing that has taken money is archived, never deleted", () => {
  const body = stripComments(finaliser);
  assert.match(body, /SET status = 'archived'/, "paid listings must be archived");
  assert.match(
    body,
    /DELETE FROM dbo\.listings WHERE business_id = @business AND status <> 'archived'/,
    "the delete must exclude the rows just archived",
  );
  assert.doesNotMatch(
    body,
    /DELETE FROM dbo\.(subscriptions|subscription_payments)/,
    "financial records must never be deleted by this",
  );
});

test("each account is finalised in its own transaction", () => {
  // One failure must not undo the accounts already done, nor leave a half-finished one.
  const body = stripComments(finaliser);
  assert.match(body, /BeginSqlTransactionAsync/, "finalisation must be transactional");
  assert.match(body, /catch \(SqlException\)/, "one account's failure must not stop the run");
});

// ---------------------------------------------------------------------------------------------
// The lockout.
//
// A pending account keeps the access token it already holds: a signed string cannot be recalled.
// So what stops it acting is the gate on the route group, and the refusal inside the refresh. Both
// are wiring -- correct once, and undoable later without any other test noticing -- which is what
// this file is for. The statement each one turns on is asserted in AccountDeletionTests.

test("every owner route is gated on the account still being active", () => {
  const body = stripComments(readFileSync(join(api, "Endpoints", "MeEndpoints.cs"), "utf8"));

  /* The gate is on the group, not on the handlers, which is what makes it impossible for a new
     endpoint to miss -- including the deletion endpoints themselves. Removing it would leave every
     owner route open to an account that is being deleted, for the life of its token. */
  assert.match(
    body,
    /MapGroup\("\/api\/v1\/me"\)[\s\S]{0,400}?\.RequireActiveAccount\(ActiveAccount\.Owner\)/,
    "the /api/v1/me group must carry RequireActiveAccount(ActiveAccount.Owner)",
  );
});

test("asking for deletion sits inside that gate, and cancelling sits outside it", () => {
  const me = stripComments(readFileSync(join(api, "Endpoints", "MeEndpoints.cs"), "utf8"));
  const program = stripComments(readFileSync(join(api, "Program.cs"), "utf8"));
  const auth = stripComments(ownerAuth);

  // Requesting deletion is a signed-in action: mapped on the gated group.
  assert.match(me, /MapOwnerAccountDeletionEndpoints\(\)/, "requesting must be mapped under /api/v1/me");
  assert.doesNotMatch(
    me,
    /MapOwnerDeletionRevokeEndpoints/,
    "cancelling must not be mapped under /api/v1/me: a pending account is refused there",
  );

  /* Cancelling has to work *because* the account is pending, so it cannot live behind a gate that
     refuses pending accounts. It is mapped on the sign-in routes, where the OTP is the proof. */
  const mapped = /MapOwnerDeletionRevokeEndpoints\(\)/.test(auth) || /MapOwnerDeletionRevokeEndpoints\(\)/.test(program);
  assert.ok(mapped, "cancelling must be mapped on the owner sign-in routes");
});

test("a refresh token cannot be used to outlive the lockout", () => {
  /* The other way back in. Rotate re-reads the identity and refuses anything but an active one, so
     a pending owner is signed out rather than renewed -- the access token's remaining minutes are
     the whole of the exposure, and nothing extends them. */
  const body = stripComments(readFileSync(join(api, "Auth", "SessionStore.cs"), "utf8"));

  assert.match(
    body,
    /SELECT status FROM \{_identities\} WHERE id = @id/,
    "rotation must re-read the identity's status",
  );
  assert.match(body, /!= "active"/, "rotation must refuse any status but active");
});

test("the deletion endpoints do not re-decide whether the caller may act", () => {
  /* They are inside the gate, so a second opinion here could only disagree with it. The one query
     they do run on dbo.users still carries `status = 'active'`, so even called out of order they
     cannot act for an account that is not. */
  const body = stripComments(deletionEndpoints);
  const reads = [...body.matchAll(/FROM dbo\.users[^"]*/g)].map((m) => m[0]);

  assert.ok(reads.length > 0, "the handler reads the owner's number from dbo.users");
  for (const read of reads) {
    assert.match(read, /status = 'active'/, "every read of dbo.users here must require an active account");
  }
});

// ---------------------------------------------------------------------------------------------
// The OTP allowance.

test("the per-phone allowance is counted within the purpose's family", () => {
  /* Sign-in codes and deletion codes are counted apart, so codes spent signing in cannot make the
     code that cancels a deletion unobtainable. Two parameters, matching AllowanceFamily's two
     members -- AccountDeletionTests pins the count, because a third member would be dropped here
     silently and that fails open. */
  const body = stripComments(readFileSync(join(api, "Auth", "OtpFlow.cs"), "utf8"));

  assert.match(
    body,
    /phone_e164 = @phone\s*AND purpose IN \(@familyA, @familyB\)/,
    "the per-phone count must be filtered by the allowance family",
  );
  assert.match(body, /AddWithValue\("familyA"/, "familyA must be bound");
  assert.match(body, /AddWithValue\("familyB"/, "familyB must be bound");
});

test("the per-IP cap and the cooldown stay global", () => {
  /* These are the limits that stop a number or a host being used to send SMS at somebody else's
     expense, so they must hold across every purpose. Filtering either by purpose would multiply
     the ceiling by the number of purposes -- the opposite of what the family split is for. */
  const body = stripComments(readFileSync(join(api, "Auth", "OtpFlow.cs"), "utf8"));
  const at = body.indexOf("requester_ip = @ip");
  assert.notEqual(at, -1, "the per-IP count must exist");
  // Bounded by the end of the SQL literal, so the window cannot run on into the C# below it.
  const perIp = body.slice(at, body.indexOf('"', at));
  assert.doesNotMatch(perIp, /purpose/, "the per-IP count must not be filtered by purpose");

  const since = body.search(/max\(created_at\)/i);
  assert.notEqual(since, -1, "the cooldown must be read from the last code sent");
  const cooldown = body.slice(since, body.indexOf("END AS bit", since));
  assert.doesNotMatch(cooldown, /purpose/, "the cooldown must not be filtered by purpose");
});

test("a code is still only spendable on the purpose it was issued for", () => {
  // Counting is a different question from consuming. The family split must not reach the match.
  const body = stripComments(readFileSync(join(api, "Auth", "OtpFlow.cs"), "utf8"));
  const consume = body.slice(body.indexOf("CodeOutcome> ConsumeCode"));

  assert.match(consume, /purpose = @purpose/, "consumption must match on the exact purpose");
  assert.doesNotMatch(consume, /familyA|AllowanceFamily/, "the allowance family must not widen consumption");
});

// ---------------------------------------------------------------------------------------------
// The finaliser's database target.

test("the finaliser refuses to run against a database nobody named", () => {
  /* It deletes accounts, unattended, with whatever connection string the environment supplies.
     DeletionTargetGuardTests covers the decision; what is pinned here is that Program.cs asks
     before it opens anything. */
  const program = stripComments(readFileSync(join(api, "Program.cs"), "utf8"));
  const command = program.slice(program.indexOf('args.Contains("finalise-deletions")'));
  const block = command.slice(0, command.indexOf("Environment.Exit(outcome.Failed"));

  const guard = block.indexOf("DeletionTargetGuard.Refuse(");
  const open = block.indexOf("new SqlDatabase(");
  assert.notEqual(guard, -1, "the command must consult the guard");
  assert.notEqual(open, -1, "the command must open a database");
  assert.ok(guard < open, "the target must be verified before a connection is opened");
  assert.match(block, /Environment\.Exit\(refusal\.Value\)/, "a refusal must stop the command");
});

test("the scheduled run names the QA database and is off by default", () => {
  const workflow = readFileSync(
    join(root, ".github", "workflows", "finalise-account-deletions.yml"),
    "utf8",
  );

  assert.match(
    workflow,
    /finalise-deletions --expect hyderab3_qa2_hl_db/,
    "the workflow must name the database it is allowed to touch",
  );
  /* A workflow that deletes accounts is not one to switch on by merging it. Every step is gated on
     a repository variable that does not exist until somebody sets it. */
  assert.match(workflow, /vars\.RUN_ACCOUNT_DELETIONS == 'true'/, "the run must be gated on a variable");
  assert.doesNotMatch(workflow, /RUN_ACCOUNT_DELETIONS: 'true'/, "the gate must not be set by the file itself");
});
