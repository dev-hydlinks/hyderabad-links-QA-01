using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Data;

/// <summary>
/// A database that is briefly unreachable answers <b>503</b>, not 500.
///
/// <para>
/// <b>What this fixes.</b> `UseExceptionHandler()` turns every unhandled exception into the same
/// generic 500. That is right for a bug and wrong for a database blip, and on QA the difference was
/// not academic. The deployed API logged `Execution Timeout Expired` from
/// <c>PageEligibilityReader</c> and <c>PublicResolveEndpoints.ReadSnapshotAsync</c> — the two reads
/// every public page render needs — and each surfaced as a 500. Those two 500s are the reported
/// "server timeout after successful OTP verification": the OTP SMS went out fine (the log shows
/// HYONWEB returning HTTP 200), and the pages the browser loaded next failed on a database the
/// request never got an answer from.
/// </para>
/// <para>
/// <b>Why the status code is the fix and not a detail.</b> A 500 says "this request is broken";
/// a 503 says "the server cannot do this right now, ask again". Crawlers act on that difference,
/// and this project has already paid for getting it wrong once: a 500 from
/// <c>/api/v1/public/page-eligibility</c> left every city-first page serving <c>noindex, follow</c>
/// while rendering perfectly. `Retry-After` makes the invitation explicit.
/// </para>
/// <para>
/// <b>What it does not do.</b> It does not retry. The QA database is one SQL Server Express instance
/// shared with the production catalogue and an unrelated application, so when it is starved it tends
/// to stay starved for longer than a web request can wait — a retry inside the request would spend
/// the caller's remaining budget to usually fail anyway, and the caller is better placed to decide.
/// It also does not widen what counts as transient: <see cref="SqlErrors.IsTransient(SqlException)"/>
/// is the whole rule, and anything it does not recognise falls through to the generic 500 exactly as
/// before.
/// </para>
/// <para>
/// The response body carries no exception detail — no message, no server name, no connection string.
/// The diagnosis goes to the application log, where the error number is the useful part.
/// </para>
/// </summary>
public sealed class TransientSqlExceptionHandler(ILogger<TransientSqlExceptionHandler> logger)
    : IExceptionHandler
{
    /// <summary>
    /// How long a caller is asked to wait. Seconds, as the header requires.
    ///
    /// Short on purpose: these faults are contention rather than an outage, so the next request
    /// often succeeds. It is a hint and nothing enforces it.
    /// </summary>
    private const int RetryAfterSeconds = 2;

    public async ValueTask<bool> TryHandleAsync(
        HttpContext context,
        Exception exception,
        CancellationToken cancellationToken)
    {
        /* The SqlException is not always the exception that reached here: an await chain can wrap
           it, and `ExecuteReaderAsync` surfaces one from inside a TaskFactory continuation. Walking
           the inner exceptions is what makes this catch the real QA case rather than only the
           tidy one. */
        var sql = Find(exception);
        if (sql is null || !SqlErrors.IsTransient(sql))
        {
            return false;   // not ours: fall through to the generic 500
        }

        /* Warning, not Error. The request failed, but nothing is wrong with this build and nobody
           needs to go looking for a bug -- the database was busy. Logged every time rather than
           sampled, because the rate of these is the only signal that the shared instance is
           struggling. */
        logger.LogWarning(
            exception,
            "A transient database fault (SQL error {Number}) answered {Method} {Path} with 503.",
            sql.Number,
            context.Request.Method,
            context.Request.Path.Value);

        context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
        context.Response.Headers.RetryAfter = RetryAfterSeconds.ToString(
            System.Globalization.CultureInfo.InvariantCulture);

        await context.Response.WriteAsJsonAsync(
            new ProblemDetails
            {
                Status = StatusCodes.Status503ServiceUnavailable,
                Title = "The database is busy.",
                Detail = "The request could not be completed in time. Please try again shortly.",
            },
            cancellationToken);

        return true;
    }

    /// <summary>The first <see cref="SqlException"/> in the chain, or null if there is none.</summary>
    private static SqlException? Find(Exception? exception)
    {
        for (var current = exception; current is not null; current = current.InnerException)
        {
            if (current is SqlException sql)
            {
                return sql;
            }

            /* Several reads run under one Promise.all on the website, and the API's own batched
               reads can surface more than one failure at once. An AggregateException hides the
               SqlException one level sideways rather than down. */
            if (current is AggregateException aggregate)
            {
                foreach (var inner in aggregate.InnerExceptions)
                {
                    if (Find(inner) is { } found)
                    {
                        return found;
                    }
                }
            }
        }

        return null;
    }
}
