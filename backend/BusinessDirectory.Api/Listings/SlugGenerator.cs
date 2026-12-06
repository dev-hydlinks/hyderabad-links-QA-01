using System.Text;

namespace BusinessDirectory.Api.Listings;

/// <summary>
/// Builds URL slugs for listings: lowercase letters, digits and single hyphens.
///
/// <para>
/// <b>The slug is the business name and nothing else.</b> A listing's address is the last thing a
/// visitor reads in a search result, so <c>/hyderabad/nacharam/car-repair-and-service/rithik-automotives</c>
/// is worth having and <c>.../new-94-218565486</c> is not. Two things used to produce the second
/// kind and both are fixed here: a name in Telugu or Devanagari slugged to nothing and fell
/// through to the literal word <c>business</c> (see <see cref="Transliteration"/>), and a long
/// name was cut at the sixtieth character wherever that happened to land.
/// </para>
///
/// <para>
/// <b>A number is only ever added to break a genuine tie.</b> <see cref="NextFree"/> appends
/// <c>-2</c>, <c>-3</c> and so on, and only when another listing in the directory already holds
/// the plain slug. Nothing here adds an id, a timestamp or a random suffix to a name that does not
/// need one.
/// </para>
/// </summary>
public static class SlugGenerator
{
    /// <summary>
    /// The most characters a slug may have, before a disambiguating suffix.
    ///
    /// <para>
    /// Sixty is comfortably inside every practical limit and long enough for the real names in
    /// this directory -- "Sri Lakshmi Venkateswara Automobile Works" is 43. It is a budget for
    /// whole words rather than a hard cut; see <see cref="TrimToWholeWords"/>.
    /// </para>
    /// </summary>
    public const int MaxLength = 60;

    /// <summary>
    /// The slug for a business name: transliterated, lowercased, hyphenated, and cut at a word
    /// boundary.
    ///
    /// <para>
    /// Deterministic, which is the property that matters most: a slug derived differently on a
    /// second call would move a URL somebody has already shared.
    /// </para>
    ///
    /// <para>
    /// Returns <c>business</c> for a name with nothing slugable in it at all -- a name written
    /// only in a script <see cref="Transliteration"/> does not handle, or only in punctuation.
    /// That is a placeholder and it is meant to be visible as one: <c>npm run db:reslug</c> lists
    /// every listing whose slug does not match its name so staff can rename it properly.
    /// </para>
    /// </summary>
    public static string FromName(string name)
    {
        var latin = Transliteration.ToAscii(name ?? string.Empty);

        var builder = new StringBuilder(latin.Length);
        var lastWasHyphen = true;   // suppresses a leading hyphen
        foreach (var ch in latin.ToLowerInvariant())
        {
            if (ch is >= 'a' and <= 'z' or >= '0' and <= '9')
            {
                builder.Append(ch);
                lastWasHyphen = false;
            }
            else if (!lastWasHyphen)
            {
                builder.Append('-');
                lastWasHyphen = true;
            }
        }

        var slug = TrimToWholeWords(builder.ToString().Trim('-'));
        return slug.Length == 0 ? "business" : slug;
    }

    /// <summary>
    /// A slug no longer than <see cref="MaxLength"/>, cut between words rather than through one.
    ///
    /// <para>
    /// <b>Why the boundary matters.</b> The old code took <c>slug[..60]</c> and trimmed a trailing
    /// hyphen, so "Sri Venkateswara Swamy Automobile Spare Parts and Service Centre" ended
    /// <c>...spare-parts-and-servi</c>. Half a word reads as a typo and is the kind of address
    /// somebody retypes wrongly.
    /// </para>
    ///
    /// <para>
    /// One deliberate exception: a single word longer than the budget is cut anyway, because there
    /// is no boundary to find and an over-long slug is worse than a shortened one.
    /// </para>
    /// </summary>
    private static string TrimToWholeWords(string slug)
    {
        if (slug.Length <= MaxLength)
        {
            return slug;
        }

        var cut = slug[..MaxLength];
        var lastHyphen = cut.LastIndexOf('-');

        // No hyphen at all means one very long word: keep the hard cut.
        return lastHyphen <= 0 ? cut : cut[..lastHyphen];
    }

    /// <summary>
    /// Returns the base slug if free, otherwise base-2, base-3 ...
    ///
    /// <para>
    /// <b>The suffix is disambiguation, not decoration.</b> It appears only when
    /// <paramref name="taken"/> already holds the plain slug, which means another business in the
    /// directory genuinely has this name -- slugs are unique across the whole directory since
    /// S0015, not per area, because a public listing URL carries the locality but is looked up by
    /// slug alone.
    /// </para>
    ///
    /// <para>
    /// <paramref name="taken"/> includes retired slugs (<c>ListingWriter.TakenSlugsAsync</c> unions
    /// <c>slug_history</c>), so a slug that once belonged to a different business is never handed
    /// to a new one. That is what stops an old link quietly arriving at somebody else's page.
    /// </para>
    /// </summary>
    public static string NextFree(string baseSlug, ISet<string> taken)
    {
        if (!taken.Contains(baseSlug))
        {
            return baseSlug;
        }

        for (var n = 2; ; n++)
        {
            var candidate = $"{baseSlug}-{n}";
            if (!taken.Contains(candidate))
            {
                return candidate;
            }
        }
    }
}
