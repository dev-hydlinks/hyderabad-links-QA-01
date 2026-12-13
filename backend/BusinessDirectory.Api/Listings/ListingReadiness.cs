namespace BusinessDirectory.Api.Listings;

/// <summary>
/// What a listing needs before a reviewer should see it.
///
/// This used to live inside the owner's "submit for review" handler, as the gate on a button the
/// owner had to find and press. Listings now go to review on save instead, so the same rule is
/// needed in three places — creating, editing, and the submit endpoint that still serves older
/// drafts — and all three must agree. A listing that reached the queue by one path and would have
/// been refused by another is a bug nobody notices until a moderator is staring at a blank address.
/// </summary>
public static class ListingReadiness
{
    /// <summary>Long enough to say what the business actually does, short enough not to be a chore.</summary>
    public const int MinimumDescriptionLength = 20;

    /// <summary>
    /// Empty when the listing is ready for a reviewer. Otherwise the fields that are missing, keyed
    /// the way the form names them, so the message lands on the right input.
    /// </summary>
    public static Dictionary<string, string[]> MissingForReview(string? addressLine, string? description)
    {
        var missing = new Dictionary<string, string[]>();

        if (string.IsNullOrWhiteSpace(addressLine))
        {
            missing["addressLine"] = ["Add the business address before this can be reviewed."];
        }

        if (description is null || description.Trim().Length < MinimumDescriptionLength)
        {
            missing["description"] = [
                $"Add a short description (at least {MinimumDescriptionLength} characters) before this can be reviewed."
            ];
        }

        return missing;
    }

    /// <summary>True when nothing is missing, for the common "which status does this get?" question.</summary>
    public static bool IsReadyForReview(string? addressLine, string? description) =>
        MissingForReview(addressLine, description).Count == 0;

    /// <summary>
    /// The status a listing is left in when its owner saves or submits it.
    /// </summary>
    /// <remarks>
    /// Here rather than in the handler so the three cases can be asserted without a database, the
    /// same reason <see cref="MissingForReview"/> lives here.
    ///
    /// <list type="bullet">
    /// <item>Submit always queues it, whatever it was.</item>
    /// <item>Save leaves a listing no reviewer has passed yet exactly where it is -- a draft stays
    /// a draft, a rejection stays a rejection -- which is what lets an owner build a listing over
    /// several sittings.</item>
    /// <item>Save on a listing that is already public queues it anyway. The alternative is an
    /// approved listing whose text can be rewritten afterwards without a reviewer seeing it, which
    /// is the one thing the queue exists to prevent.</item>
    /// <item>Save on a <b>staged copy</b> queues it too, for exactly that reason: a staged copy
    /// *is* the proposed next version of a public listing, so see <see cref="NeverPublic"/>.</item>
    /// </list>
    /// </remarks>
    public static string StatusAfterOwnerSave(
        string currentStatus, bool submitForReview, bool isStagedCopy = false) =>
        submitForReview || !NeverPublic(currentStatus, isStagedCopy) ? "pending_review" : currentStatus;

    /// <summary>
    /// True for a listing no reviewer has passed: a draft, or one that came back rejected. Both are
    /// invisible to the public, so saving one in any state costs nothing.
    /// </summary>
    /// <param name="isStagedCopy">
    /// Whether this row is a staged copy of a published listing (S0034), which makes the answer
    /// <b>false</b> whatever its own status says.
    ///
    /// <para>
    /// A staged copy is created as a <c>draft</c>, and reading that status on its own said "no
    /// reviewer has passed this, so nothing is at stake" -- which is the opposite of the truth. It
    /// is the proposed next version of a listing that is on the site right now, and it exists only
    /// to be reviewed. Two things went wrong because of it, and both are the same mistake:
    /// </para>
    ///
    /// <list type="number">
    /// <item>An owner's edit <b>never reached the queue</b>. `StatusAfterOwnerSave("draft", false)`
    /// returned "draft", so an owner who changed their category, address or hours and pressed Save
    /// left a staged copy nobody would ever look at. Their change simply never happened, and
    /// nothing said so. Only finding the separate *Submit for review* button worked.</item>
    /// <item>An owner could <b>save a staged copy into an incomplete state</b>. The incomplete-save
    /// refusal in the update handler is skipped for a listing that was never public, so a blanked
    /// description was allowed here -- and approving that copy would have blanked the live
    /// listing's description.</item>
    /// </list>
    ///
    /// Both follow from treating "its status is draft" as "it has no public version to protect".
    /// It has one; that is what it is for.
    /// </param>
    public static bool NeverPublic(string currentStatus, bool isStagedCopy = false) =>
        !isStagedCopy && currentStatus is "draft" or "rejected";
}
