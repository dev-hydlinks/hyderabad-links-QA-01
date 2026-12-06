using BusinessDirectory.Api.Data;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// Which database errors mean "ask again shortly", and which must not be dressed up as that.
///
/// <para><b>The fault these pin.</b> On 2026-12-06 at 06:12 UTC the deployed QA API logged three
/// <c>Execution Timeout Expired</c> errors (SQL number -2) within seconds, from
/// <c>PageEligibilityReader</c> and <c>PublicResolveEndpoints.ReadSnapshotAsync</c> — the two reads
/// every public page render needs — and <c>UseExceptionHandler()</c> turned each into a 500. The QA
/// database is one SQL Server Express instance shared with the production catalogue and an unrelated
/// application, so that is a busy host and not a broken request. A 500 is the wrong statement about
/// it, and an expensive one: a 500 from <c>/page-eligibility</c> had already left every city-first
/// page serving <c>noindex</c> while rendering perfectly.</para>
///
/// <para><b>Why the number and not the exception.</b> <c>SqlException</c> has no public constructor,
/// so no test can build one. The rule is therefore written over the error number, which is the part
/// that decides, and that is what these exercise. What they cannot reach is the walk through
/// <c>InnerException</c> and <c>AggregateException</c> in the handler — that needs a real
/// <c>SqlException</c>, so it is covered by reading it rather than running it.</para>
/// </summary>
public class TransientSqlFaultTests
{
    [Theory]
    [InlineData(-2)]      // Execution Timeout Expired -- the one that bit QA
    [InlineData(1205)]    // deadlock victim
    [InlineData(1222)]    // lock request timed out
    [InlineData(10053)]   // transport-level connection aborted
    [InlineData(10054)]   // connection reset by peer
    [InlineData(10060)]   // connection attempt timed out
    [InlineData(10061)]   // connection refused
    [InlineData(10929)]   // the server is busy
    [InlineData(40501)]   // the service is busy
    [InlineData(40613)]   // the database is currently unavailable
    [InlineData(4060)]    // cannot open the database right now
    public void A_contention_or_transport_fault_is_worth_asking_again_about(int number) =>
        Assert.True(SqlErrors.IsTransient(number), $"SQL error {number} should be transient");

    [Theory]
    [InlineData(18456)]   // login failed: the credential is wrong and will stay wrong
    [InlineData(926)]     // the database is marked suspect; retrying cannot mend it
    [InlineData(208)]     // invalid object name: the query is wrong
    [InlineData(2627)]    // unique constraint: the data is the problem
    [InlineData(2601)]    // unique index, likewise
    [InlineData(547)]     // a foreign key or check constraint
    [InlineData(8134)]    // divide by zero
    [InlineData(0)]
    public void A_fault_that_would_fail_identically_again_is_not(int number) =>
        Assert.False(SqlErrors.IsTransient(number), $"SQL error {number} must not be retried");

    [Fact]
    public void The_timeout_number_is_the_one_SqlClient_actually_reports()
    {
        /* -2, not a positive number. SqlClient reports a client-side command timeout with this
           sentinel rather than a server error number, which is why it is easy to leave out of a
           list of "transient SQL errors" assembled from the server's documentation -- and it is the
           only one of them QA has actually produced. */
        Assert.Equal(-2, SqlErrors.ExecutionTimeout);
        Assert.True(SqlErrors.IsTransient(SqlErrors.ExecutionTimeout));
    }

    [Fact]
    public void A_unique_violation_is_not_quietly_reclassified_as_transient()
    {
        /* These two live side by side and answer different questions. A unique violation means the
           caller sent something that already exists -- a 409, decided by the handler that knows
           what was being written. If it ever started reading as transient it would become a 503
           and the caller would be told to try again, which would never work. */
        Assert.False(SqlErrors.IsTransient(SqlErrors.UniqueConstraint));
        Assert.False(SqlErrors.IsTransient(SqlErrors.UniqueIndex));
    }

    [Fact]
    public void The_request_command_timeout_fails_inside_the_platforms_own_limit()
    {
        /* The number matters in both directions, so both are asserted rather than the constant
           being restated.

           Not too long: SqlClient's default is 30 seconds, which is longer than the websites'
           hosting platform will wait, so the visitor would get the platform's error page instead of
           anything this codebase chose to say.

           Not too short: the slowest public read measured about 0.6s of server time on the deployed
           QA API, so this must stay comfortably above that or it would fire on a healthy query. */
        Assert.True(
            SqlDatabase.RequestCommandTimeoutSeconds < 30,
            "a request-path statement must fail before SqlClient's 30-second default");
        Assert.True(
            SqlDatabase.RequestCommandTimeoutSeconds >= 5,
            "the slowest measured public read costs ~0.6s of server time; this must not fire on it");
    }
}
