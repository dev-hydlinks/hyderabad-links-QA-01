using System.Reflection;
using System.Threading.RateLimiting;
using BusinessDirectory.Api;
using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Endpoints;
using BusinessDirectory.Api.Media;
using BusinessDirectory.Api.Notifications;
using BusinessDirectory.Api.Payments;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Data.SqlClient;

var builder = WebApplication.CreateBuilder(args);

/* Kestrel announces itself in a `Server: Kestrel` header on every response. It tells an attacker
   which server to look up known issues for and tells a legitimate caller nothing at all, so it is
   turned off — the same reason `poweredByHeader: false` is set on the websites. */
builder.WebHost.ConfigureKestrel(options => options.AddServerHeader = false);

// `dotnet run --project backend/BusinessDirectory.Api -- migrate` applies migrations and seeds, then exits.
// `-- migrate --what-if` lists what it would apply and changes nothing.
if (args.Contains("migrate"))
{
    Environment.Exit(MigrationRunner.Run(builder.Configuration, builder.Environment.ContentRootPath, args.Contains("--what-if")));
}

// `-- db-verify` reads dbo.SchemaVersions and answers one question: does this database hold every
// migration this build declares it needs (SchemaContract.MinimumSchemaVersion)? It is verification,
// not execution -- it applies nothing, and a migration step that was skipped, or that ran and
// declined a destructive script, is not evidence that the schema is there. Read-only, and it fails
// closed: 0 satisfied, 1 a required migration is missing, 2 could not tell.
if (args.Contains("db-verify"))
{
    Environment.Exit(SchemaVerification.Run(builder.Configuration, builder.Environment.ContentRootPath));
}

// `-- seed-dev` loads clearly labelled sample data. It refuses to run outside the Development
// environment, and -- see LocalOnlyCommands -- without the flag saying the database target has been
// checked. `npm run db:seed-dev` checks it and passes the flag.
if (args.Contains("seed-dev"))
{
    Environment.Exit(
        LocalOnlyCommands.Refuse(args, "seed-dev")
        ?? MigrationRunner.SeedDev(builder.Configuration, builder.Environment.ContentRootPath, builder.Environment.IsDevelopment()));
}

// `-- db-export [--out <folder>]` writes the live schema and every row to local files, using only
// SELECT. BACKUP DATABASE needs permissions a shared-hosting login usually lacks; this does not.
if (args.Contains("db-export"))
{
    Environment.Exit(DatabaseExport.Run(builder.Configuration, builder.Environment.ContentRootPath, args));
}

// `-- db-baseline [--apply]` adopts a database whose schema was created outside DbUp, by recording
// the scripts whose tables are already present. Reports only, unless --apply is given.
if (args.Contains("db-baseline"))
{
    Environment.Exit(DatabaseBaseline.Run(builder.Configuration, builder.Environment.ContentRootPath, args));
}

// `-- db-repair [--apply]` runs the additive one-off scripts in database/sqlserver/repair, which
// complete a partly-applied migration so db-baseline can then adopt the database. Refuses any
// script that is not purely additive.
// It needs the checked-target flag too (LocalOnlyCommands): it was written to complete a partly
// applied migration on the shared host, which is exactly the target this project no longer lets a
// QA command reach by accident.
if (args.Contains("db-repair"))
{
    Environment.Exit(
        LocalOnlyCommands.Refuse(args, "db-repair")
        ?? DatabaseRepair.Run(builder.Configuration, builder.Environment.ContentRootPath, args));
}

// `-- db-reset [--apply]` drops *this project's* tables in a database shared with another
// application, so migrate can rebuild them. Scope comes from the migration scripts, never from a
// pattern, and it refuses on unexpected rows or on anything outside the scope depending on it.
// The most destructive verb here, so it needs the checked-target flag as well (LocalOnlyCommands).
if (args.Contains("db-reset"))
{
    Environment.Exit(
        LocalOnlyCommands.Refuse(args, "db-reset")
        ?? DatabaseReset.Run(builder.Configuration, builder.Environment.ContentRootPath, args));
}

// `-- db-check [name]` runs the transactional checks in database/sqlserver/checks. They insert,
// assert and roll back, so they leave no data behind.
if (args.Contains("db-check"))
{
    Environment.Exit(DatabaseChecks.Run(builder.Configuration, builder.Environment.ContentRootPath, args));
}

/* `-- slug-collisions` reports every slug two things would claim in one scope, and `-- url-map`
   prints the old and new address of every active listing, locality and taxonomy row.

   Both are SELECT only, and neither takes the checked-target flag the destructive verbs do: there
   is nothing to protect a database from. They exist for S0038 -- the first answers "can the slug
   registry be built?" before the migration is attempted, and the second answers "does every old
   address still lead to the right place?" after it. */
/* `-- media-reconcile [--apply] [--delete-orphans]` checks the storage ledger against the bucket
   itself and, with --apply, corrects it. Report-only without a flag.

   It is the answer to "how do you know the accounting is right?", which a running total can never
   answer by itself: the bucket is what Cloudflare charges for, so the bucket is authoritative and
   this is what asks it. See MediaReconcile for the four ways the ledger drifts. */
if (args.Contains("media-reconcile"))
{
    Environment.Exit(MediaReconcile.Run(builder.Configuration, args));
}

if (args.Contains("slug-collisions"))
{
    Environment.Exit(UrlReports.SlugCollisions(builder.Configuration));
}

if (args.Contains("url-map"))
{
    Environment.Exit(UrlReports.UrlMap(builder.Configuration));
}

/* `-- reslug [--apply]` lists every active listing whose slug is not the slug its business name
   produces, and with --apply rewrites them -- recording each old slug in dbo.slug_history first, so
   the existing address keeps working as a one-hop 308.

   It takes the checked-target flag, because with --apply it writes. Report mode is SELECT only but
   shares the guard rather than branching on an argument: a command that is harmless depending on a
   flag is a command somebody runs without the flag by mistake. */
if (args.Contains("reslug"))
{
    Environment.Exit(
        LocalOnlyCommands.Refuse(args, "reslug")
        ?? SlugRepair.Run(builder.Configuration, args));
}

/* `-- finalise-deletions` carries out the account deletions whose seven days have run out.
   Run on a schedule; see .github/workflows/finalise-account-deletions.yml.

   A command rather than a timer inside the web app, for the same reason every other database verb
   here is one: a timer would run once per instance, so two instances would race on the same
   accounts, and it would stop running whenever the app was idle. It is idempotent -- a second run
   finds nothing, because a finalised account no longer holds the status the search looks for --
   and each account is finalised in its own transaction, so one failure neither undoes the accounts
   already done nor leaves a half-finished one.

   Exit code 1 when any account failed, so a scheduled run that silently stopped working is visible
   as a red tick rather than as nothing at all. */
if (args.Contains("finalise-deletions"))
{
    var deletionConnection = builder.Configuration.GetConnectionString("Default");
    if (string.IsNullOrWhiteSpace(deletionConnection))
    {
        Console.Error.WriteLine("No ConnectionStrings:Default, so there is no database to finalise against.");
        Environment.Exit(2);
    }

    /* Before anything destructive. The caller has to name the database it believes it is talking
       to, and be right; no flag, unreadable string, or mismatch all refuse. */
    var refusal = DeletionTargetGuard.Refuse(args, deletionConnection);
    if (refusal is not null)
    {
        Environment.Exit(refusal.Value);
    }

    var deletionDb = new SqlDatabase(deletionConnection);
    var outcome = await AccountDeletionFinaliser.RunAsync(deletionDb, CancellationToken.None);
    Console.WriteLine(
        $"Account deletions: {outcome.Finalised} finalised, {outcome.Skipped} no longer due, {outcome.Failed} failed.");
    Environment.Exit(outcome.Failed > 0 ? 1 : 0);
}

// `-- sms-test --phone +91XXXXXXXXXX` sends one real login code through the configured SMS provider
// and reports what that provider said. It answers "are the credentials and the DLT template right?"
// without deploying and asking a real person to try signing in. It costs money, and it never prints
// the code.
if (args.Contains("sms-test"))
{
    Environment.Exit(SmsTest.Run(builder.Configuration, args));
}

// `-- create-admin --email ... --name ... [--role admin|super_admin]` creates the first admin account.
// There is deliberately no HTTP endpoint for this (docs/security.md).
if (args.Contains("create-admin"))
{
    Environment.Exit(AdminBootstrap.Run(builder.Configuration, args));
}

// ---- Configuration -------------------------------------------------------------------
// Everything deployment-specific (origins, limits, later: connection strings) comes from
// configuration / environment variables. Nothing environment-specific is hardcoded here.
var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
var globalPermitPerMinute = builder.Configuration.GetValue("RateLimiting:GlobalPermitPerMinute", 300);

/* Upload attempts one address may make in a minute, however they end. Twenty is generous for a
   person adding a gallery and mean enough to make a scripted run pointless. */
var mediaUploadPermitPerMinute = builder.Configuration.GetValue("RateLimiting:MediaUploadPermitPerMinute", 20);

// Fail fast on an unsafe production setup instead of silently running with it.
if (!builder.Environment.IsDevelopment() && allowedOrigins.Any(o => o.Trim() == "*"))
{
    throw new InvalidOperationException("Cors:AllowedOrigins must not contain '*' outside Development.");
}

// ---- Services ------------------------------------------------------------------------
builder.Services.AddProblemDetails();

/* A database that is briefly unreachable answers 503 with a Retry-After, rather than the generic
   500 every other unhandled exception gets. Registered before `UseExceptionHandler()` runs it, and
   it declines anything that is not a transient SQL fault, so nothing else changes. See
   Data/TransientSqlExceptionHandler.cs for what this cost QA before it existed. */
builder.Services.AddExceptionHandler<TransientSqlExceptionHandler>();

// Missing or unparseable request parameters must answer 400 in every environment.
// (Development otherwise throws, and the global error handler would turn that into a 500.)
builder.Services.Configure<RouteHandlerOptions>(options => options.ThrowOnBadRequest = false);

// Database: registered only when a connection string exists. Raw SQL through Microsoft.Data.SqlClient,
// no ORM (decisions D6 and D41).
var connectionString = builder.Configuration.GetConnectionString("Default");
if (!string.IsNullOrWhiteSpace(connectionString))
{
    builder.Services.AddSingleton(new SqlDatabase(connectionString));
}
builder.Services.AddHealthChecks()
    .AddCheck<DatabaseHealthCheck>("database", tags: ["ready"]);

/* The OpenAPI document. See ApiDescription.cs for what it adds and why it is not published
   everywhere -- the registration here is only the two transformers and the document name. */
builder.Services.AddOpenApi("v1", options =>
{
    options.AddDocumentTransformer<ApiDescription.Describe>();
    options.AddOperationTransformer<ApiDescription.AudienceTags>();
});

/* HSTS: one year, subdomains included -- the same as both websites send.
 *
 * `UseHsts()` on its own sends ASP.NET Core's default of **30 days**, which is what this API was
 * sending while `hyderabadlinks.com` and the staff site sent `max-age=31536000`. The weaker header
 * is the one that decides: a browser that has only ever been promised 30 days by this host will
 * stop enforcing HTTPS for it a month after its last visit, and the first request after that can
 * be downgraded. Matching the websites costs nothing and removes the odd one out.
 *
 * `Preload` is deliberately not set. Submitting a host to the browsers' preload list is close to
 * irreversible -- removal takes months to propagate -- and it commits every subdomain, so it is a
 * decision to take on purpose and not inside a security pass.
 */
builder.Services.AddHsts(options =>
{
    options.MaxAge = TimeSpan.FromDays(365);
    options.IncludeSubDomains = true;
});

// Deny-by-default CORS: with no configured origins, no cross-origin browser access is granted.
// (Browsers talk to their own Next.js server, which calls this API server-to-server.)
builder.Services.AddCors(options =>
{
    options.AddPolicy("ConfiguredOrigins", policy =>
    {
        if (allowedOrigins.Length > 0)
        {
            policy.WithOrigins(allowedOrigins)
                  .WithMethods("GET", "POST", "PUT", "PATCH", "DELETE")
                  .WithHeaders("Content-Type", "Authorization");
        }
    });
});

// ---- Owner authentication (phone OTP + short-lived JWT + rotating refresh token) --------
// Keys come from configuration (Auth:JwtSigningKey, Auth:OtpHmacKey). See AuthSettings for the rules.
var authSettings = AuthSettings.Load(builder.Configuration, builder.Environment.IsDevelopment());
builder.Services.AddSingleton(authSettings);
builder.Services.AddSingleton<TokenService>();
builder.Services.AddSingleton(new TotpSecrets(authSettings.TotpKey));

/* ---- Which provider sends the login code ---------------------------------------------
   Configured under `Sms:Provider`, the same shape as Email, Payments and Media. Before this
   switch existed one gateway was registered unconditionally outside Development -- with or without
   its credentials -- and `UnconfiguredSmsSender` was registered nowhere, so the one class written
   to say "there is no SMS provider" could never say it.

   An unset `Sms:Provider` sends nothing outside Development. There is deliberately no "use
   whichever credentials happen to be present": a deployment sends through the gateway it names, or
   it does not send. See SmsSettings.Resolve. */
var smsSettings = SmsSettings.Load(builder.Configuration);
builder.Services.AddSingleton(smsSettings);

/* A misspelt provider is not guessed at: it resolves to Unconfigured, and is announced here.
   Announced and not thrown -- search, categories, locality lookup and every listing page work
   without SMS, so refusing to start would take the whole public directory down over a typo in one
   setting. */
if (!SmsSettings.IsRecognised(smsSettings.Provider))
{
    Console.Error.WriteLine(
        $"WARNING: Sms:Provider is '{smsSettings.Provider}', which this build does not recognise. "
        + $"Known values: {string.Join(", ", SmsSettings.KnownProviders)}. No SMS will be sent, and "
        + "every sign-in attempt will fail until it is corrected.");
}

switch (SmsSettings.Resolve(smsSettings.Provider, builder.Environment.IsDevelopment()))
{
    case SmsProvider.Console:
        // Local development: print the OTP to the API console. Nothing leaves the machine.
        builder.Services.AddSingleton<ISmsSender, ConsoleSmsSender>();
        break;

    case SmsProvider.Hyonweb:
        /* RemoveAllLoggers is not optional here. HYONWEB's API is a GET, so the login code travels
           in the query string, and HttpClientFactory's own logging writes the request URI -- which
           would put every live OTP, and the number it went to, into the application log. That is
           the one thing CLAUDE.md's rule about OTPs in logs forbids outright. The sender does its
           own logging instead, with the code never in it and the number masked.
           HyonwebSmsSenderTests asserts it. */
        builder.Services.AddHttpClient<ISmsSender, HyonwebSmsSender>(client =>
                /* 20 seconds, not HttpClient's default 100. This call happens inside a sign-in
                   request, so the default meant a hung gateway held somebody's "send me a code"
                   for a minute and forty seconds before OtpFlow could answer 503 and delete the
                   challenge. A timeout surfaces as TaskCanceledException, which OtpFlow already
                   treats as a failed send. sms-test uses the same 20 seconds, so a timeout there
                   means a timeout here. */
                client.Timeout = TimeSpan.FromSeconds(20))
            .RemoveAllLoggers();

        /* The sender reads its credentials when it sends, not when it is constructed, so without
           them the API starts perfectly and then throws on the first person who tries to sign in.
           That is the worst moment to find out, and nothing in a deployment log says it is coming. */
        /* All four, not two. The warning used to check ApiKey and TemplateId only, so a deployment
           missing Username or SenderId started silently -- and those are the two whose absence is
           hardest to diagnose later: a wrong or missing DLT header is accepted by the gateway,
           answered with a campaign id, and dropped by the operator. The sender refuses to send
           without any of the four (HyonwebSmsSender), so this is the announcement, not the
           control. */
        var hyonwebMissing = new[]
        {
            string.IsNullOrWhiteSpace(builder.Configuration["Hyonweb:Username"]) ? "Hyonweb:Username" : null,
            string.IsNullOrWhiteSpace(builder.Configuration["Hyonweb:ApiKey"]) ? "Hyonweb:ApiKey" : null,
            string.IsNullOrWhiteSpace(builder.Configuration["Hyonweb:SenderId"]) ? "Hyonweb:SenderId" : null,
            string.IsNullOrWhiteSpace(builder.Configuration["Hyonweb:TemplateId"]) ? "Hyonweb:TemplateId" : null,
        }.Where(name => name is not null).ToArray();

        if (hyonwebMissing.Length > 0)
        {
            Console.Error.WriteLine(
                $"WARNING: Sms:Provider is 'hyonweb' but {string.Join(", ", hyonwebMissing)} "
                + (hyonwebMissing.Length == 1 ? "is" : "are") + " not configured. The public API will "
                + "work, but owner and customer sign-in will fail on every attempt until all four are set.");
        }

        /* Not an error, and worth saying out loud anyway: the message text has to match the
           DLT-approved template exactly or the operator drops it after the gateway has accepted it.
           Unset means the approved wording compiled into the sender is used, which is correct for
           the account it was registered for and wrong for any other. */
        if (string.IsNullOrWhiteSpace(builder.Configuration["Hyonweb:MessageTemplate"]))
        {
            Console.Error.WriteLine(
                "NOTE: Hyonweb:MessageTemplate is unset, so the DLT template compiled into "
                + "HyonwebSmsSender is used. If this account's approved template differs by even a "
                + "character, the gateway will accept every send and the operator will deliver none.");
        }
        break;

    default:
        /* No provider. Sending throws, OtpFlow records the failure, answers 503 and deletes the
           challenge, so a caller's five-codes-an-hour allowance is not spent on codes that were
           never going to arrive. */
        builder.Services.AddSingleton<ISmsSender, UnconfiguredSmsSender>();

        if (!builder.Environment.IsDevelopment())
        {
            Console.Error.WriteLine(
                "WARNING: no SMS provider is configured (Sms:Provider). The public API will work, "
                + "but owner and customer sign-in will fail on every attempt.");
        }
        break;
}

/* Dummy OTP: a temporary testing switch that replaces the random login code with a fixed one and
   sends no SMS, so owner sign-in can be exercised before real delivery is proven. Off unless
   `Auth:DummyOtpEnabled` says otherwise.

   Announced rather than refused outside Development, because this project has no staging
   environment -- the deployed API runs as Production -- so refusing it there would make the switch
   useless in the one place it is needed. The trade is that it has to be loud: this is an
   authentication bypass, and the only way it must never fail is quietly. */
if (authSettings.DummyOtpEnabled)
{
    Console.Error.WriteLine(new string('!', 78));
    Console.Error.WriteLine(
        $"WARNING: Auth:DummyOtpEnabled is ON in the {builder.Environment.EnvironmentName} environment.");
    /* "Both", not "owner". The switch lives in OtpFlow, which serves the customer sign-in as well,
       so it has always applied to both phone logins -- the banner just described one of them. An
       authentication bypass that announces half its reach is worse than one that announces none,
       because the half it leaves out is the half nobody thinks to turn off. */
    Console.Error.WriteLine(
        "BOTH phone sign-ins -- customer and business owner -- accept one fixed code for every");
    Console.Error.WriteLine(
        "phone number, and send no SMS at all. Anyone who can reach this API can sign in as any");
    Console.Error.WriteLine(
        "customer or any owner. Before this site goes live:");
    Console.Error.WriteLine(
        "  set Auth:DummyOtpEnabled to false (or remove the setting), then restart the API.");
    Console.Error.WriteLine(new string('!', 78));
}

// ---- Notifications (email) -------------------------------------------------------------
/* Configured under `Email:` only, with `Resend:ApiKey` and `Resend:FromEmail` accepted as aliases
   for the two Resend-specific values -- see EmailSettings.Load for why. In Development the message
   is written to this console; everywhere else, with no provider chosen, sending throws and the
   Notifier records a failed notification instead of losing it (see V0010).

   Choosing `resend` is what turns real email on, and nothing else does: a key appearing in
   configuration must never be the thing that starts emailing real people. */
var emailSettings = EmailSettings.Load(builder.Configuration);
builder.Services.AddSingleton(emailSettings);
builder.Services.AddSingleton<Notifier>();
if (builder.Environment.IsDevelopment() && !string.Equals(emailSettings.Provider, "resend", StringComparison.OrdinalIgnoreCase))
{
    // Development, unless it deliberately asks for the real provider: prints the whole message in
    // the API console so templates can be checked without an email leaving the machine.
    builder.Services.AddSingleton<IEmailSender, ConsoleEmailSender>();
}
else if (string.Equals(emailSettings.Provider, "resend", StringComparison.OrdinalIgnoreCase))
{
    builder.Services.AddSingleton(ResendRetryPolicy.Default);

    /* A timeout, because the default HttpClient timeout is 100 seconds and this call happens while
       somebody is waiting for an enquiry to be accepted or a listing to be saved. Fifteen seconds is
       long enough for a slow provider and short enough that a dead one is a failed notification
       rather than a hung request. The retry above covers the case where the timeout was the fault. */
    builder.Services.AddHttpClient<ResendEmailSender>(client => client.Timeout = TimeSpan.FromSeconds(15));

    /* The provider is registered behind the allow-list, never in front of it, so there is no way to
       resolve an IEmailSender that skips the check. Singleton to match Notifier, which holds the one
       it is given for the life of the process either way. */
    builder.Services.AddSingleton<IEmailSender>(services => new AllowListedEmailSender(
        services.GetRequiredService<ResendEmailSender>(),
        emailSettings,
        services.GetRequiredService<ILogger<AllowListedEmailSender>>()));

    /* The same late-failure problem the SMS sender had: with Email:Provider set to resend but no key, every
       notification would fail one at a time with nothing said at deploy time. A warning, not a
       throw -- an email that does not send is recorded as a failed notification and loses nothing,
       so it is not worth refusing to start the API over. */
    if (string.IsNullOrWhiteSpace(emailSettings.ApiKey) || string.IsNullOrWhiteSpace(emailSettings.FromAddress))
    {
        Console.Error.WriteLine(
            "WARNING: Email:Provider is 'resend' but Email:ApiKey and/or Email:FromAddress are not "
            + "configured (either Email:ApiKey or Resend:ApiKey, and Email:FromAddress or "
            + "Resend:FromEmail). Every notification will be recorded as failed until both are set.");
    }

    /* Which addresses this deployment may actually write to, announced at start-up rather than
       discovered one failed notification at a time. All three states are worth saying out loud,
       because the difference between them is the difference between a safe environment and a live one. */
    if (emailSettings.UnrestrictedSendApproved)
    {
        Console.Error.WriteLine(
            "WARNING: Email:UnrestrictedSendApproved is true, so email may be sent to ANY address in "
            + "the database. This is the live setting.");
    }
    else if (emailSettings.AllowedRecipientSet.Count == 0)
    {
        Console.Error.WriteLine(
            "NOTE: Email:Provider is 'resend' but Email:AllowedRecipients is empty, so NO email will "
            + "be delivered -- every attempt is recorded as a failed notification saying why. Set it "
            + "to the address verified with the provider.");
    }
    else
    {
        Console.Error.WriteLine(
            $"NOTE: email delivery is restricted to {emailSettings.AllowedRecipientSet.Count} allow-listed "
            + "recipient(s); anything else is refused before a request leaves this process.");
    }
}
else
{
    // No provider chosen. Sending throws and the Notifier records a failed notification, which is
    // honest: nothing reports that an owner was told something when nobody was.
    builder.Services.AddSingleton<IEmailSender, UnconfiguredEmailSender>();
}

// ---- Payments (the Verified plan) -----------------------------------------------------
// Configured under `Payments:` only. With no provider set there is no checkout at all: the
// subscription endpoints answer 503 and write nothing, rather than opening a payment that could not
// then be verified. Cashfree is the only adapter written, and nothing in this project has taken a
// real payment yet.
var paymentSettings = PaymentSettings.Load(builder.Configuration);
builder.Services.AddSingleton(paymentSettings);

if (paymentSettings.ProviderSelected)
{
    builder.Services.AddHttpClient<IPaymentGateway, CashfreeGateway>();

    /* Half a configuration is the one case worth warning about loudly: credentials with no callback
       base URL opens a checkout whose result nothing can verify, which ends with a customer charged
       and no subscription. PaymentSettings.IsConfigured already refuses that at request time --
       these lines are so it is visible at deploy time instead of to the first paying customer. */
    if (paymentSettings.LiveModeBlocked)
    {
        /* Live, with no approval. Refused rather than used: `Payments:Environment=production` is
           what selects api.cashfree.com and a real card, so it is the one setting that can take
           real money by accident. Payments stay off until Payments:LiveModeApproved is set. */
        Console.Error.WriteLine(
            "WARNING: Payments:Environment is 'production' but Payments:LiveModeApproved is not "
            + "true. Payments are refused. Use Payments:Environment=sandbox with Cashfree sandbox "
            + "credentials, or set Payments:LiveModeApproved=true to take real money.");
    }
    else if (!paymentSettings.IsConfigured)
    {
        Console.Error.WriteLine(
            "WARNING: Payments:Provider is 'cashfree' but Payments:ClientId, "
            + "Payments:ClientSecret, Payments:CallbackBaseUrl and/or Payments:ReturnBaseUrl are "
            + "not configured. The Verified plan cannot be bought until all four are set.");
    }
}
else
{
    builder.Services.AddSingleton<IPaymentGateway, UnconfiguredPaymentGateway>();
}

// ---- Media storage (Cloudflare R2, or Azure Blob Storage) -----------------------------
// Media:Provider chooses, and is inferred from whichever credentials are present when unset. With
// nothing configured, or a provider missing a setting, uploads are refused rather than accepted and
// silently dropped (see UnconfiguredMediaStorage) — and the reason is logged once, below, because a
// deploy where photos quietly fail is worse than one that says why on boot.
var mediaSettings = MediaSettings.Load(builder.Configuration);

/* The cost controls, separate from the credentials: the total-size cap, the per-owner upload rate
   limit and the kill switch. Registered whatever the provider is, because the endpoints read
   `UploadsDisabled` from it before they look at storage at all, and its defaults are safe with no
   configuration present -- a deployment that sets no cap gets 8 GiB, not an unlimited one. */
var mediaStorageSettings = MediaStorageSettings.Load(builder.Configuration);
builder.Services.AddSingleton(mediaStorageSettings);
builder.Services.AddSingleton(mediaSettings);
if (mediaSettings.IsUsable && mediaSettings.Provider == MediaProvider.R2)
{
    builder.Services.AddSingleton<R2MediaStorage>();
    builder.Services.AddSingleton<IMediaStorage>(services => services.GetRequiredService<R2MediaStorage>());
}
else if (mediaSettings.IsUsable && mediaSettings.Provider == MediaProvider.Azure)
{
    builder.Services.AddSingleton<BlobMediaStorage>();
    builder.Services.AddSingleton<IMediaStorage>(services => services.GetRequiredService<BlobMediaStorage>());
}
else
{
    builder.Services.AddSingleton<IMediaStorage, UnconfiguredMediaStorage>();
}

// Two bearer schemes, one per realm: both check the same signature, but each accepts only its own
// audience. Pinning the scheme to the policy is what stops an owner token working on an admin route.
var tokenService = new TokenService(authSettings);
builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.MapInboundClaims = false;
        options.TokenValidationParameters = tokenService.ValidationParameters;
    })
    // Customers are a realm of their own, in their own table. Without this scheme an owner token
    // would satisfy a customer route, and the identity split would be a naming convention.
    .AddJwtBearer(CustomerAccess.Scheme, options =>
    {
        options.MapInboundClaims = false;
        options.TokenValidationParameters = tokenService.CustomerValidationParameters;
    })
    .AddJwtBearer(AdminAccess.Scheme, options =>
    {
        options.MapInboundClaims = false;
        options.TokenValidationParameters = tokenService.AdminValidationParameters;
    })
    .AddJwtBearer(AdminAccess.SuperScheme, options =>
    {
        options.MapInboundClaims = false;
        options.TokenValidationParameters = tokenService.SuperAdminValidationParameters;
    })
    // The two halfway states of an admin sign-in get schemes of their own, so a token issued after
    // the password but before the authenticator code cannot satisfy the admin policy at all.
    .AddJwtBearer(AdminAccess.MfaScheme, options =>
    {
        options.MapInboundClaims = false;
        options.TokenValidationParameters = tokenService.AdminMfaValidationParameters;
    })
    .AddJwtBearer(AdminAccess.EnrollScheme, options =>
    {
        options.MapInboundClaims = false;
        options.TokenValidationParameters = tokenService.AdminEnrollValidationParameters;
    });
builder.Services.AddAuthorization(options =>
{
    // Separate audiences keep customer, owner, admin and super-admin tokens from being accepted by
    // each other's endpoints.
    options.AddPolicy("Owner", policy => policy
        .AddAuthenticationSchemes(JwtBearerDefaults.AuthenticationScheme)
        .RequireAuthenticatedUser());
    options.AddPolicy(CustomerAccess.Policy, policy => policy
        .AddAuthenticationSchemes(CustomerAccess.Scheme)
        .RequireAuthenticatedUser());
    options.AddPolicy(AdminAccess.Policy, policy => policy
        .AddAuthenticationSchemes(AdminAccess.Scheme)
        .RequireAuthenticatedUser());
    options.AddPolicy(AdminAccess.SuperPolicy, policy => policy
        .AddAuthenticationSchemes(AdminAccess.SuperScheme)
        .RequireAuthenticatedUser());
    options.AddPolicy(AdminAccess.MfaPolicy, policy => policy
        .AddAuthenticationSchemes(AdminAccess.MfaScheme)
        .RequireAuthenticatedUser());
    options.AddPolicy(AdminAccess.EnrollPolicy, policy => policy
        .AddAuthenticationSchemes(AdminAccess.EnrollScheme)
        .RequireAuthenticatedUser());
});

/* ---- The caller's real IP address ------------------------------------------------------
   Everything below that partitions or counts by IP -- the rate limiter here, the OTP allowance in
   OtpFlow, the enquiry and abuse-report limits -- reads Connection.RemoteIpAddress, which behind
   App Service is the front end rather than the caller. ClientIpForwarding explains the options and
   why reading exactly one hop is what keeps them safe. */
var trustForwardedHeaders = ClientIpForwarding.ShouldTrust(builder.Configuration, builder.Environment.IsDevelopment());
var hostAlreadyForwards = ClientIpForwarding.HostAlreadyForwards(builder.Configuration);
builder.Services.Configure<ForwardedHeadersOptions>(ClientIpForwarding.Configure);

if (!trustForwardedHeaders && !builder.Environment.IsDevelopment())
{
    // Deliberately loud: with this off behind a proxy, every per-IP limit in the application is
    // measuring one address and protecting nobody.
    Console.Error.WriteLine(
        $"WARNING: {ClientIpForwarding.TrustSetting} is false outside Development. Rate limiting and "
        + "the per-IP OTP, enquiry and report limits will all see the proxy's address, not the caller's.");
}

// Baseline per-IP limit. Stricter, database-backed OTP limits are in OwnerAuthEndpoints.
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    /* A tighter per-IP limit for the two upload routes, on top of the global one.
    
       Why both. `MediaBudget` rate limits per owner by counting reservation rows, which is the
       right unit for "this owner is uploading a lot" -- but an attempt that is refused *before* a
       reservation is taken leaves no row, and the cheap refusals are deliberately first: a file
       that is too big, the wrong format or a broken container never reaches the budget. So a script
       posting ten thousand invalid files a minute would be invisible to the per-owner counter.
       Nothing is stored and no Class A operation is spent either way, but the request still costs a
       multipart body to be buffered and read, and that is worth bounding.

       Per IP rather than per user, because this has to apply before the token is looked at. */
    options.AddPolicy(MediaRateLimitPolicy.Upload, context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = mediaUploadPermitPerMinute,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0,
        }));

    options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(context =>
    {
        if (context.Request.Path.StartsWithSegments("/health"))
        {
            return RateLimitPartition.GetNoLimiter("health");
        }

        return RateLimitPartition.GetFixedWindowLimiter(
            context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = globalPermitPerMinute,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
            });
    });
});

var app = builder.Build();

// Storage is checked once at startup, so a wrong key or a missing bucket shows up in the boot log
// rather than in an owner's error the first time they add a photo. None of it is fatal: the site
// serves listings perfectly well while uploads are down, and uploads say so for themselves.
if (mediaSettings.ConfigurationError is { } mediaConfigurationError)
{
    // A provider was chosen but cannot be built. Loud, because the deploy otherwise looks healthy.
    app.Logger.LogError("Media storage is not usable: {Reason} Uploads will be refused.", mediaConfigurationError);
}
else if (mediaSettings.Provider == MediaProvider.None)
{
    app.Logger.LogWarning("No media storage is configured, so uploads will be refused. Set the Media: settings.");
}

if (app.Services.GetService<R2MediaStorage>() is { } r2Storage)
{
    try
    {
        await r2Storage.VerifyBucketAsync(CancellationToken.None);
    }
    catch (Exception ex)
    {
        // Usually a wrong account id, a revoked R2 API token, or a bucket that has not been created
        // yet. R2MediaStorage.VerifyBucketAsync says why it does not create one.
        app.Logger.LogError(ex, "Cloudflare R2 could not be reached. Uploads will fail until it can be.");
    }
}

// Azure creates its container if it is missing; see EnsureContainerAsync for why R2 does not.
if (app.Services.GetService<BlobMediaStorage>() is { } blobStorage)
{
    try
    {
        await blobStorage.EnsureContainerAsync(CancellationToken.None);
    }
    catch (Exception ex)
    {
        app.Logger.LogError(ex, "Media storage container could not be prepared. Uploads will fail until it is reachable.");
    }
}

// ---- Pipeline ------------------------------------------------------------------------
/* First, before anything that reads the caller's address or logs it: behind Azure App Service the
   real client IP arrives in X-Forwarded-For, and the rate limiter further down partitions on it.

   Skipped when the host has already added this middleware from ASPNETCORE_FORWARDEDHEADERS_ENABLED
   -- two passes would read one entry too far to the left, which is the entry a caller can write
   for themselves. Either route gives the same behaviour; this one does not depend on an environment
   variable being remembered. */
if (trustForwardedHeaders && !hostAlreadyForwards)
{
    app.UseForwardedHeaders();
}

/* A generic problem response, never a stack trace -- except that a database which is merely busy
   gets a 503 and a Retry-After instead of a 500, which is a different statement about a different
   thing. TransientSqlExceptionHandler is the whole rule and everything it does not recognise falls
   through to the generic 500 below exactly as before. */
app.UseExceptionHandler();
if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
}

app.Use(async (context, next) =>
{
    var headers = context.Response.Headers;
    headers["X-Content-Type-Options"] = "nosniff";
    headers["X-Frame-Options"] = "DENY";
    headers["Referrer-Policy"] = "no-referrer";
    if (context.Request.Path.StartsWithSegments("/api"))
    {
        headers["Cache-Control"] = "no-store";   // API responses must not be cached by default
    }
    await next();
});

app.UseRateLimiter();
app.UseCors("ConfiguredOrigins");
app.UseAuthentication();
app.UseAuthorization();

// ---- Endpoints -----------------------------------------------------------------------
/* /openapi/v1.json. Served in Development, and elsewhere only when OpenApi:Enabled says so:
   a generated client is built from it, so CI and staging want it, while production has no reason
   to hand out a map of the staff API. ApiDescription.ShouldPublish is the whole rule. */
if (ApiDescription.ShouldPublish(app.Configuration, app.Environment.IsDevelopment()))
{
    app.MapOpenApi();
}

// live = the process is up (runs no checks, so a database outage never restarts the app).
// ready = the process can reach its database.
app.MapHealthChecks("/health/live", new HealthCheckOptions { Predicate = _ => false });
app.MapHealthChecks("/health/ready", new HealthCheckOptions { Predicate = check => check.Tags.Contains("ready") });

// Route groups follow the audience split: /public, /me (owners), /admin, /super-admin.
var publicApi = app.MapGroup("/api/v1/public");
publicApi.MapGet("/meta", () => Results.Ok(new
{
    service = "BusinessDirectory.Api",
    version = Assembly.GetExecutingAssembly().GetName().Version?.ToString() ?? "unknown",
}));
publicApi.MapPublicDirectoryEndpoints();
publicApi.MapPublicSearchEndpoints();
publicApi.MapPublicHighlightsEndpoints();  // the homepage's Featured and Trending shelves
publicApi.MapPublicEnquiryEndpoints();   // customers contacting a business through its listing
publicApi.MapPublicReviewEndpoints();     // approved reviews and the rating average
publicApi.MapPublicSitemapEndpoints();    // every page the public site should list for search engines
publicApi.MapPublicReportEndpoints();     // anyone reporting a listing or a review
publicApi.MapPublicBlogEndpoints();       // published posts; drafts answer 404 like anything else
publicApi.MapPublicSearchTuningEndpoints();  // the search box placeholder, as data
publicApi.MapPublicPageMetaEndpoints();   // staff-written titles and descriptions, as overrides
publicApi.MapPublicPageEligibilityEndpoints();  // one indexing decision, read by sitemap and robots alike
publicApi.MapPublicResolveEndpoints();    // what a public path means: a page, a 308, or nothing
publicApi.MapPublicPlanEndpoints();       // what a listing costs, for the pricing page
publicApi.MapPublicHomepageEndpoints();   // staff-curated popular categories and the scrolling strip

app.MapCashfreePaymentEndpoints(); // Cashfree browser return and webhook
app.MapOwnerAuthEndpoints();   // /api/v1/auth/owner: request code, verify code, refresh, logout
app.MapMeEndpoints();          // /api/v1/me: signed-in owner

app.MapCustomerAuthEndpoints();  // /api/v1/auth/customer: the other public sign-in, into `customers`
app.MapCustomerEndpoints();      // /api/v1/customer: saved businesses, reviews, the customer's own details

app.MapAdminAuthEndpoints()   // /api/v1/auth/admin: email + password, then the mandatory second step
   .MapAdminMfaEndpoints();   // /mfa/verify and /mfa/enroll/*: where an admin session is actually created
app.MapAdminEndpoints();       // /api/v1/admin: signed-in administrator, listing moderation
app.MapSuperAdminEndpoints();  // /api/v1/super-admin: platform administration, its own token audience

app.Run();

// Makes the entry point visible to the integration test project.
public partial class Program;
