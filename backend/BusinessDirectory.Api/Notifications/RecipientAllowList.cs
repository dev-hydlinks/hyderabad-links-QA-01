namespace BusinessDirectory.Api.Notifications;

/// <summary>
/// Reads <c>Email:AllowedRecipients</c> into the set of addresses delivery is allowed to reach.
///
/// <para>
/// One setting, written the way a person writes a list — <c>"a@b.com, c@d.com"</c> — because it is
/// typed into an App Service settings box, where an array is awkward and a typo is invisible. Commas,
/// semicolons, spaces and newlines all separate, so none of the plausible ways of typing it is wrong.
/// </para>
///
/// <para>
/// Every entry goes through <see cref="EmailAddress.TryNormalize"/>, so the set holds trimmed,
/// lowercased addresses and nothing else. An entry that is not an address it would send to is
/// dropped rather than kept as an unmatchable string: an allow-list with a typo in it should let
/// <i>fewer</i> messages out, never more.
/// </para>
/// </summary>
public static class RecipientAllowList
{
    private static readonly char[] Separators = [',', ';', ' ', '\t', '\r', '\n'];

    /// <summary>The configured addresses, normalised. Empty for null, blank, or all-rubbish input.</summary>
    public static IReadOnlySet<string> Parse(string? configured)
    {
        if (string.IsNullOrWhiteSpace(configured))
        {
            return new HashSet<string>(StringComparer.Ordinal);
        }

        var allowed = new HashSet<string>(StringComparer.Ordinal);
        foreach (var piece in configured.Split(Separators, StringSplitOptions.RemoveEmptyEntries))
        {
            // Already lowercased by TryNormalize, which is why the set compares ordinally: the
            // normalisation is done once here rather than relied on at every lookup.
            if (EmailAddress.TryNormalize(piece, out var address))
            {
                allowed.Add(address);
            }
        }

        return allowed;
    }

    /// <summary>
    /// Whether this address may be written to, given the configuration. <paramref name="recipient"/>
    /// must already be normalised — <see cref="AllowListedEmailSender"/> normalises before asking.
    /// </summary>
    public static bool Permits(IReadOnlySet<string> allowed, bool unrestrictedApproved, string recipient) =>
        unrestrictedApproved || allowed.Contains(recipient);
}
