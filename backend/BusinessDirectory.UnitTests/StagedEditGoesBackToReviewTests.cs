using BusinessDirectory.Api.Listings;
using Microsoft.AspNetCore.Http;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// Every kind of edit to a listing that is on the site goes back to a moderator.
///
/// <para>
/// Whole-listing staging (S0034) made that true of the details form and of nothing else. A staged
/// copy is created as a <c>draft</c>, and the status rule read "draft" as "no reviewer has passed
/// this, so nothing is at stake" — which is the opposite of the truth for a copy whose entire
/// purpose is to replace a listing that is public right now. Two faults came out of that one
/// mistake, and this file pins both of them shut.
/// </para>
/// <list type="number">
/// <item><b>An edit never reached the queue.</b> An owner who opened a pending change, corrected
/// their category or their opening hours and pressed Save left a staged copy no queue selects. The
/// edit was saved, never reviewed, and never published; nothing on any screen said so.</item>
/// <item><b>A staged copy could be saved incomplete.</b> The incomplete-save refusal is skipped for
/// a listing that was never public, so a blanked description was allowed on a staged copy — and
/// approving that copy would have blanked the live listing's description.</item>
/// </list>
/// <para>
/// The thirteen section handlers (photos, hours, questions, About, offerings, languages, Good to
/// know, links) never wrote to <c>dbo.listings</c> at all, so for those the rule lives in the
/// filter instead: <see cref="StagedWrites.QueueSql"/>, asserted below and exercised against a real
/// database by <c>database/sqlserver/checks/staged_edit_requeue.sql</c>.
/// </para>
/// </summary>
public class StagedEditGoesBackToReviewTests
{
    [Theory]
    [InlineData("draft")]
    [InlineData("rejected")]
    public void Saving_a_staged_copy_sends_it_back_to_review(string status)
    {
        /* The fault, stated as a test. Before this, both of these answered with `status` itself,
           and the owner's change sat where no moderator would ever see it. */
        Assert.Equal(
            "pending_review",
            ListingReadiness.StatusAfterOwnerSave(status, submitForReview: false, isStagedCopy: true));
    }

    [Theory]
    [InlineData("draft")]
    [InlineData("rejected")]
    public void A_staged_copy_is_never_treated_as_having_no_public_version(string status)
    {
        // What the incomplete-save refusal in the update handler turns on.
        Assert.False(ListingReadiness.NeverPublic(status, isStagedCopy: true));

        // And the behaviour for an ordinary draft is deliberately unchanged.
        Assert.True(ListingReadiness.NeverPublic(status));
    }

    [Fact]
    public void A_new_listing_being_built_still_waits_for_its_owner()
    {
        /* The case that must NOT change. An owner building a first listing over several sittings
           has no public version to protect, so a save is only a save. If this ever starts
           returning pending_review, every half-written draft in the directory lands in the
           moderation queue. */
        Assert.Equal("draft", ListingReadiness.StatusAfterOwnerSave("draft", submitForReview: false));
        Assert.Equal("rejected", ListingReadiness.StatusAfterOwnerSave("rejected", submitForReview: false));
    }

    // ---------------------------------------------------------------- the statement the filter runs

    [Fact]
    public void The_requeue_statement_only_touches_a_staged_copy()
    {
        var sql = StagedWrites.QueueSql;

        Assert.Contains("staged_for_listing_id IS NOT NULL", sql);
        Assert.Contains("status IN ('draft', 'rejected')", sql);
        Assert.Contains("status = 'pending_review'", sql);

        /* The rejection note goes with the version that was rejected: the owner has just changed
           the listing, so the old reason is no longer about anything. The details-form path does
           the same thing, and the two must agree. */
        Assert.Contains("review_note = NULL", sql);
    }

    [Fact]
    public void The_requeue_statement_cannot_queue_something_unreviewable()
    {
        /* The API refuses an unreviewable submission on every other path. A statement that queued
           a staged copy with no address would put a listing in front of a moderator that the rest
           of the system says is not ready -- and the readiness rule has to be the same rule, not a
           second copy of it, which is why the length arrives as a parameter. */
        Assert.Contains("address_line IS NOT NULL", StagedWrites.QueueSql);
        Assert.Contains("@minimumDescription", StagedWrites.QueueSql);

        /* The length itself must not appear as the comparison. Checked as ">= <n>" rather than as
           the bare number, because the statement legitimately contains "varchar(20)" and the
           minimum is 20 -- a plain substring search passes today and would fail for the wrong
           reason the moment either number changed. */
        Assert.DoesNotContain(
            $">= {ListingReadiness.MinimumDescriptionLength}",
            StagedWrites.QueueSql);
    }

    [Fact]
    public void The_requeue_statement_cannot_break_the_placeholder_constraint()
    {
        /* `listings_placeholder_is_a_draft` (S0034) says a placeholder row must still be a draft.
           Writing pending_review onto one is an UPDATE the database refuses, which is a 500 for
           somebody -- the same hazard that made the save path a 500 in December 2026. A staged copy
           cannot be a placeholder, so this condition never excludes a real row; it is here so the
           statement is provably unable to violate the constraint. */
        Assert.Contains("is_placeholder = 0", StagedWrites.QueueSql);
    }

    [Fact]
    public void The_requeue_statement_reads_the_previous_status_in_the_same_round_trip()
    {
        /* Two things come back from one statement: whether anything changed, and whether it was a
           rejection being corrected -- which is what the owner's email says. An extra SELECT would
           be another round trip to a database that is a long way from the API.

           OUTPUT ... INTO rather than a bare OUTPUT, because `dbo.listings` carries the
           `listings_trigrams` trigger and SQL Server refuses a bare OUTPUT on a triggered table.
           StagedListings.CreateAsync already failed this way once. */
        Assert.Contains("OUTPUT DELETED.status INTO @prior", StagedWrites.QueueSql);
        Assert.DoesNotContain("OUTPUT DELETED.status WHERE", StagedWrites.QueueSql);
    }

    [Fact]
    public void The_identifier_is_a_parameter()
    {
        // Decision D6: raw SQL, always parameterised.
        Assert.Contains("id = @id", StagedWrites.QueueSql);
    }

    // ---------------------------------------------------------------- what counts as success

    [Fact]
    public void Only_a_successful_handler_sends_an_edit_back_to_review()
    {
        /* Asserted against the real results the handlers return, not against a guess about them.
           Queueing after a refusal would show a moderator a change nobody made. */
        Assert.True(StagedWrites.Succeeded(Results.Ok()));
        Assert.True(StagedWrites.Succeeded(Results.Ok(new { id = 1 })));
        Assert.True(StagedWrites.Succeeded(Results.NoContent()));
        Assert.True(StagedWrites.Succeeded(Results.Created("/x", new { id = 1 })));

        Assert.False(StagedWrites.Succeeded(Results.NotFound()));
        Assert.False(StagedWrites.Succeeded(Results.Unauthorized()));
        Assert.False(StagedWrites.Succeeded(
            Results.Problem("no", statusCode: StatusCodes.Status409Conflict)));
        Assert.False(StagedWrites.Succeeded(
            Results.ValidationProblem(new Dictionary<string, string[]> { ["label"] = ["Enter something."] })));

        // The refusal this very filter returns for a published listing must not queue anything.
        Assert.False(StagedWrites.Succeeded(
            Results.Problem(StagedWrites.Refusal, statusCode: StatusCodes.Status409Conflict)));
    }

    [Fact]
    public void Anything_whose_status_cannot_be_read_is_treated_as_a_failure()
    {
        // Strict on purpose: see StagedWrites.Succeeded.
        Assert.False(StagedWrites.Succeeded(null));
        Assert.False(StagedWrites.Succeeded("a string is not a result"));
        Assert.False(StagedWrites.Succeeded(new object()));
    }
}
