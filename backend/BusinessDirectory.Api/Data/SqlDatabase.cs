using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Data;

/// <summary>
/// The database, as every endpoint sees it: somewhere to get a command or a connection from.
///
/// It exists because Npgsql had a data-source type and Microsoft.Data.SqlClient has no
/// equivalent — SqlClient pools connections behind the connection string instead. Rather than spread
/// <c>new SqlConnection(connectionString)</c> through forty handlers, the two calls they actually
/// made (<c>CreateCommand</c> and <c>OpenConnectionAsync</c>) live here with the same names, so the
/// handlers read as they did.
///
/// Registered as a singleton. It holds a connection string, not a connection: every call opens one
/// from the pool and the caller disposes it.
/// </summary>
public sealed class SqlDatabase(string connectionString)
{
    public string ConnectionString { get; } = connectionString;

    /// <summary>
    /// How long a single request-serving statement may run, in seconds.
    ///
    /// <para>
    /// <b>Why this is set at all.</b> SqlClient's default is 30 seconds, and 30 seconds is longer
    /// than anything upstream is willing to wait: the websites' hosting platform ends the function
    /// first, so the visitor gets the platform's generic error page and nothing in this codebase
    /// gets to say a word about what happened. `apps/main-website/src/lib/api.ts` says so in as many
    /// words about its shared read — it deliberately carries no client-side timeout, because
    /// attaching one to a cached Next.js fetch breaks request memoisation and has historically
    /// poisoned background revalidation, and it records that "the bound for this path belongs
    /// upstream (a server-side limit in the API)". This is that bound.
    /// </para>
    /// <para>
    /// <b>Why eight.</b> Measured against the deployed QA API on 2026-12-06, warm: the most
    /// expensive public read, <c>/api/v1/public/page-eligibility</c>, costs about 0.6s of server
    /// time, and <c>/resolve</c> about 0.26s. Eight seconds is more than a tenfold allowance over
    /// the slowest of them, so it cannot fire on a query that is merely doing its job, while still
    /// failing well inside the platform's own limit. A read on the request path that genuinely needs
    /// longer than this does not need a bigger number — it needs an index or a smaller question.
    /// </para>
    /// <para>
    /// This applies only to <see cref="CreateCommand"/>, which is the single-statement request path.
    /// The CLI and maintenance paths build their commands directly and set their own, much longer,
    /// timeouts: a migration, an export or a database check is allowed to take minutes.
    /// </para>
    /// </summary>
    public const int RequestCommandTimeoutSeconds = 8;

    /// <summary>
    /// A command with its own connection, opened when the command runs and closed when it is
    /// disposed. For a single statement — anything needing a transaction opens a connection instead.
    /// </summary>
    public SqlCommand CreateCommand(string sql)
    {
        // The connection is owned by the command here, which is what lets a handler write
        // `await using var command = db.CreateCommand(...)` and nothing else.
        var connection = new SqlConnection(ConnectionString);

        /* Opened here, synchronously. Npgsql's data source opened the connection on first use, so
           the forty call sites never did it themselves; SqlClient does not, and a command with a
           closed connection fails at execution rather than here.
           Synchronous Open on a pooled connection hands back an idle one without a round trip, so in
           the normal case this does not block. It can block when the pool is empty and a new
           connection has to be made -- a handler that wants to avoid that entirely uses
           OpenConnectionAsync below, which every transactional path already does. */
        connection.Open();

        var command = new SqlCommand(sql, connection)
        {
            CommandTimeout = RequestCommandTimeoutSeconds,
        };
        command.Disposed += (_, _) => connection.Dispose();
        return command;
    }

    /// <summary>An open connection from the pool, for a transaction or for several statements.</summary>
    public async Task<SqlConnection> OpenConnectionAsync(CancellationToken cancellationToken)
    {
        var connection = new SqlConnection(ConnectionString);
        try
        {
            await connection.OpenAsync(cancellationToken);
            return connection;
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }
}

/// <summary>
/// The SQL Server error numbers the API reacts to by name rather than by number in a condition.
///
/// PostgreSQL had a distinct SQLSTATE for each kind of violation. SQL Server does not: a unique
/// constraint and a unique index report different numbers, and a foreign key and a check constraint
/// report the *same* one, so a handler cannot tell those two apart from the error alone. Only the
/// unique case is acted on, which is the one it can tell.
/// </summary>
public static class SqlErrors
{
    /// <summary>A UNIQUE or PRIMARY KEY constraint.</summary>
    public const int UniqueConstraint = 2627;

    /// <summary>A unique index, which reports separately from a unique constraint.</summary>
    public const int UniqueIndex = 2601;

    /// <summary>True when this exception is "that row already exists", whichever form it took.</summary>
    public static bool IsUniqueViolation(SqlException exception) =>
        exception.Number is UniqueConstraint or UniqueIndex;

    /// <summary>
    /// Execution Timeout Expired: the command ran longer than its <c>CommandTimeout</c>.
    ///
    /// Worth a name because it is the one that actually bit QA. On 2026-12-06 at 06:12 UTC the
    /// deployed API logged three of these within seconds of each other, from
    /// <c>PageEligibilityReader</c> and <c>PublicResolveEndpoints.ReadSnapshotAsync</c> — the two
    /// reads every public page render needs — and each became an unhandled 500. The QA database is
    /// one SQL Server Express instance shared with the production catalogue and an unrelated
    /// application, so a neighbour's workload can starve it; the same queries answer in well under a
    /// second when it is free. The fault is the host's, and it is temporary, which is exactly what
    /// makes a 500 the wrong thing to say about it.
    /// </summary>
    public const int ExecutionTimeout = -2;

    /// <summary>
    /// The error numbers that mean "ask again shortly", rather than "this request is wrong".
    ///
    /// <para>
    /// Only the <i>transport and contention</i> failures are here: a timeout, a deadlock victim, a
    /// lock that could not be taken, a connection that dropped, and the throttling and failover
    /// numbers Azure SQL reports. Deliberately absent are the ones that will fail again in exactly
    /// the same way no matter how often they are retried — a login failure (18456), a database
    /// marked suspect (926), a missing object, a constraint violation. Retrying those turns a clear
    /// error into a slow one.
    /// </para>
    /// <para>
    /// This is a classification, not a retry policy. Nothing here retries: the API answers
    /// <b>503</b> with a <c>Retry-After</c> and lets the caller decide, which is the honest answer
    /// when the database is briefly unreachable and the right signal for a crawler — a 503 means
    /// "come back", a 500 means "this page is broken". That distinction had already cost this
    /// project once: a 500 from <c>/page-eligibility</c> made every city-first page serve
    /// <c>noindex</c> while rendering perfectly.
    /// </para>
    /// </summary>
    private static readonly int[] TransientNumbers =
    [
        ExecutionTimeout,
        20,     // the instance could not be reached at the transport layer
        64,     // the connection failed during or just after login
        121,    // semaphore timeout: the network gave up waiting
        232,    // the pipe closed before it could be written to
        233,    // no process on the other end of the pipe
        1205,   // chosen as the deadlock victim; the work itself was fine
        1222,   // lock request timed out
        4060,   // cannot open the database right now (seen during a failover)
        4221,   // login to a read-only replica that is still catching up
        10053,  // the transport-level connection was aborted
        10054,  // the connection was reset by the peer
        10060,  // the connection attempt timed out
        10061,  // the connection was refused
        10928,  // resource id limit reached
        10929,  // the server is busy: too little guaranteed throughput
        40197,  // the service encountered an error processing the request
        40501,  // the service is busy
        40613,  // the database is currently unavailable
        49918,  // not enough resources to process the request
        49919,  // too many create or update operations in progress
        49920,  // too many operations in progress for this subscription
    ];

    /// <summary>
    /// True when this error number is one worth asking again about.
    ///
    /// Takes the number rather than the exception so it can be tested: <c>SqlException</c> has no
    /// public constructor, so a test cannot build one, and a rule nothing can exercise is a rule
    /// nobody can trust. <c>TransientSqlFaultTests</c> covers it.
    /// </summary>
    public static bool IsTransient(int number) => Array.IndexOf(TransientNumbers, number) >= 0;

    /// <summary>
    /// True when this exception is a transient database fault.
    ///
    /// Every error the server reported is considered, not just <c>Number</c>. SqlClient surfaces the
    /// <i>first</i> error as <c>Number</c>, and for a batch that failed partway the interesting one
    /// is not always first — a timeout can arrive behind a warning.
    /// </summary>
    public static bool IsTransient(SqlException exception)
    {
        if (IsTransient(exception.Number))
        {
            return true;
        }

        foreach (SqlError error in exception.Errors)
        {
            if (IsTransient(error.Number))
            {
                return true;
            }
        }

        return false;
    }
}

/// <summary>Small gaps between what Npgsql returned and what SqlClient returns.</summary>
public static class SqlConnectionExtensions
{
    /// <summary>
    /// Starts a transaction, typed as <see cref="SqlTransaction"/>.
    ///
    /// <c>SqlConnection.BeginTransactionAsync</c> returns the base <c>DbTransaction</c>, while
    /// Npgsql's returned its own type, and every <c>new SqlCommand(sql, conn, tx)</c> wants the
    /// concrete one. The cast is always safe — the connection is a SqlConnection — so it is done
    /// once here instead of at thirty call sites.
    /// </summary>
    public static async Task<SqlTransaction> BeginSqlTransactionAsync(
        this SqlConnection connection, CancellationToken cancellationToken) =>
        (SqlTransaction)await connection.BeginTransactionAsync(cancellationToken);
}
