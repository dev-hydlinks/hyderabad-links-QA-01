using BusinessDirectory.Api.Listings;

namespace BusinessDirectory.UnitTests;

public class SlugGeneratorTests
{
    [Theory]
    [InlineData("Sri Sai Plumbers", "sri-sai-plumbers")]
    [InlineData("  A & B   Repairs!! ", "a-b-repairs")]
    [InlineData("Ravi's 24/7 Taxi", "ravi-s-24-7-taxi")]
    [InlineData("CAFE   Nizam", "cafe-nizam")]
    public void Names_become_clean_slugs(string name, string expected) =>
        Assert.Equal(expected, SlugGenerator.FromName(name));

    [Theory]
    [InlineData("")]
    [InlineData("!!!")]
    [InlineData("\u0645\u06A9\u0627\u0646")]   // Urdu: no short vowels, so deliberately not transliterated
    public void Names_without_usable_characters_fall_back_to_business(string name) =>
        Assert.Equal("business", SlugGenerator.FromName(name));

    /// <summary>
    /// A name in an Indian script becomes a readable slug rather than the word "business".
    ///
    /// <para>
    /// <c>తెలుగు</c> used to be a case in the test above, asserting the old behaviour: every name
    /// written in Telugu produced an empty slug, fell through to the fallback, and the first such
    /// listing took <c>/.../business</c> while the second took <c>business-2</c>. In a Hyderabad
    /// directory that is a common name, not an edge case.
    /// </para>
    /// </summary>
    [Theory]
    [InlineData("\u0C24\u0C46\u0C32\u0C41\u0C17\u0C41", "telugu")]
    [InlineData("\u0C36\u0C4D\u0C30\u0C40 \u0C15\u0C43\u0C37\u0C4D\u0C23", "shree-krushna")]
    [InlineData("\u0915\u093E\u0930 \u0930\u093F\u092A\u0947\u092F\u0930", "kaar-ripeyar")]
    public void Indian_language_names_are_transliterated(string name, string expected) =>
        Assert.Equal(expected, SlugGenerator.FromName(name));

    /// <summary>An accent is folded away, which is what makes "Cafés" and "Cafes" one slug.</summary>
    [Theory]
    [InlineData("Caf\u00e9 Nizam", "cafe-nizam")]
    [InlineData("Caf\u0065\u0301 Nizam", "cafe-nizam")]   // the same word, decomposed
    public void Accents_are_folded(string name, string expected) =>
        Assert.Equal(expected, SlugGenerator.FromName(name));

    [Fact]
    public void Long_names_are_cut_without_a_trailing_hyphen()
    {
        var slug = SlugGenerator.FromName(string.Join(' ', Enumerable.Repeat("plumbers", 20)));
        Assert.True(slug.Length <= SlugGenerator.MaxLength);
        Assert.False(slug.EndsWith('-'));
    }

    /// <summary>
    /// A long name is cut between words, never through one.
    ///
    /// <para>
    /// The old code took the first sixty characters and trimmed a trailing hyphen, so this name
    /// ended <c>...spare-parts-and-servi</c>. Half a word reads as a typo in a search result and is
    /// the kind of address somebody retypes wrongly.
    /// </para>
    /// </summary>
    [Fact]
    public void Long_names_are_cut_at_a_word_boundary()
    {
        var slug = SlugGenerator.FromName(
            "Sri Venkateswara Swamy Automobile Spare Parts and Service Centre");

        Assert.True(slug.Length <= SlugGenerator.MaxLength);
        Assert.Equal("sri-venkateswara-swamy-automobile-spare-parts-and-service", slug);
    }

    /// <summary>One word longer than the budget has no boundary to find, so it is cut.</summary>
    [Fact]
    public void A_single_over_long_word_is_still_shortened()
    {
        var slug = SlugGenerator.FromName(new string('a', 100));

        Assert.Equal(SlugGenerator.MaxLength, slug.Length);
    }

    /// <summary>
    /// A number is only ever added to break a genuine tie.
    ///
    /// <para>
    /// The slug of a listing nobody clashes with is the business name and nothing else: no id, no
    /// timestamp, no random suffix. <c>new-94-218565486</c> was a real address in this directory
    /// and this is the property that says it should not have been.
    /// </para>
    /// </summary>
    [Fact]
    public void An_ordinary_name_gets_no_suffix()
    {
        var slug = SlugGenerator.FromName("Rithik automotives");

        Assert.Equal("rithik-automotives", slug);
        Assert.Equal(slug, SlugGenerator.NextFree(slug, new HashSet<string>()));
    }

    [Fact]
    public void Generated_slugs_satisfy_the_database_format()
    {
        var pattern = new System.Text.RegularExpressions.Regex("^[a-z0-9]+(-[a-z0-9]+)*$");
        foreach (var name in new[] { "Sri Sai Plumbers", "A & B", "!!!", "24x7 Taxi", "--x--" })
        {
            Assert.Matches(pattern, SlugGenerator.FromName(name));
        }
    }

    [Fact]
    public void NextFree_returns_the_base_slug_when_free_and_numbers_otherwise()
    {
        Assert.Equal("sri-sai", SlugGenerator.NextFree("sri-sai", new HashSet<string>()));
        Assert.Equal("sri-sai-2", SlugGenerator.NextFree("sri-sai", new HashSet<string> { "sri-sai" }));
        Assert.Equal("sri-sai-3", SlugGenerator.NextFree("sri-sai", new HashSet<string> { "sri-sai", "sri-sai-2" }));
    }
}
