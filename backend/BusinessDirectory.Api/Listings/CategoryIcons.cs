namespace BusinessDirectory.Api.Listings;

/// <summary>
/// The icons a category may be given, by name (S0042).
///
/// <para>
/// A stored icon is a <i>name</i> -- <c>graduation-cap</c>, <c>utensils</c> -- and never a file, a
/// URL or an upload. That is the decision this file records. An uploaded image would need media
/// storage, and in QA storage is deliberately unconfigured and answers 503, so an icon picker built
/// on uploads could not be used or tested at all; a name needs nothing but a row.
/// </para>
///
/// <para>
/// This list is the authority, because the API is where authority belongs: a key arriving from the
/// staff panel is refused unless it is here, whatever the panel's own dropdown happens to offer.
/// The database CHECK added by S0042 is narrower on purpose -- it constrains the shape of the value
/// (lowercase, digits, hyphens, 64 characters) and not the set, so adding a drawing never means
/// altering a constraint on a shared table.
/// </para>
///
/// <para>
/// The shapes themselves live in <c>packages/category-icons</c>, which both websites import, and
/// <c>scripts/check-category-icons.test.mjs</c> fails if that file and this one disagree. Two lists
/// is one more than ideal; the alternative is the API reading a JavaScript module to validate a
/// form field, which is worse. Keys carry their Lucide names where one exists, so the stored rows
/// survive a later move to that package untouched.
/// </para>
/// </summary>
public static class CategoryIcons
{
    /// <summary>Longest key, matching `categories.icon_key`.</summary>
    public const int MaxKeyLength = 64;

    /// <summary>Every icon that exists. Ordinal comparison: these are identifiers, not words.</summary>
    public static readonly IReadOnlySet<string> Keys = new HashSet<string>(StringComparer.Ordinal)
    {
        // The seventeen the public homepage already drew, now named.
        "wrench", "utensils", "circle-plus", "scissors", "graduation-cap", "car", "home", "ruler",
        "rings", "shopping-bag", "briefcase", "laptop", "send", "paw-print", "clipboard",
        "dumbbell", "truck",
        // Added so that choosing is a real choice.
        "building", "store", "camera", "music", "book-open", "heart", "droplet", "plug",
        "paintbrush", "sofa", "key", "landmark", "scale", "shirt", "gift", "cake", "coffee",
        "smartphone", "shield", "leaf", "sparkles", "star", "sun",
    };

    /// <summary>
    /// Reads what the staff panel sent into what may be stored.
    /// </summary>
    /// <returns>
    /// <c>Clear</c> when the field arrived empty, which means "take the icon off and let the site
    /// fall back"; <c>Key</c> when it names a real icon; neither when it names something else, and
    /// then <c>Error</c> says so. A missing field is the caller's business, not this method's: the
    /// endpoints read "absent" as "leave it alone", and only a present-but-blank value clears.
    /// </returns>
    public static (string? Key, bool Clear, string? Error) Read(string? sent)
    {
        var trimmed = sent?.Trim();
        if (string.IsNullOrEmpty(trimmed))
        {
            return (null, true, null);
        }

        if (trimmed.Length > MaxKeyLength)
        {
            return (null, false, $"An icon name cannot be longer than {MaxKeyLength} characters.");
        }

        // Lower-cased before the lookup so a key pasted with a capital is accepted rather than
        // refused for a reason nobody can see on screen.
        var key = trimmed.ToLowerInvariant();
        return Keys.Contains(key)
            ? (key, false, null)
            : (null, false, "That is not an icon this site has. Choose one from the list.");
    }
}
