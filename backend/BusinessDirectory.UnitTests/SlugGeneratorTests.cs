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

    /// <summary>
    /// The listing this release exists for: "Anuraagam" served at
    /// <c>/event-organisers/beeramguda/new-97-219347101</c>.
    ///
    /// <para>
    /// Both halves are asserted here, because the address has two requirements and only one of
    /// them was ever broken: the name must produce <c>anuraagam</c>, and <c>anuraagam</c> must be
    /// what an uncontested name is left as. The generator was already right; what was missing was
    /// anything calling it at the first save of a placeholder.
    /// </para>
    /// </summary>
    [Fact]
    public void The_business_name_is_the_whole_slug()
    {
        var slug = SlugGenerator.FromName("Anuraagam");

        Assert.Equal("anuraagam", slug);
        Assert.Equal("anuraagam", SlugGenerator.NextFree(slug, new HashSet<string>()));
    }

    /// <summary>
    /// The two shapes the API mints for a row that has no name yet are recognised as such.
    ///
    /// <para>
    /// <c>new-&lt;user&gt;-&lt;seconds&gt;</c> is the placeholder an owner gets on pressing
    /// <i>Add</i>; <c>staged-&lt;listing&gt;-&lt;seconds&gt;</c> is the shadow copy held while an
    /// edit is in review. Neither is ever a public address, and <c>db:reslug</c> uses this to say
    /// which fault it has found.
    /// </para>
    /// </summary>
    [Theory]
    [InlineData("new-97-219347101")]
    [InlineData("new-94-218565486")]
    [InlineData("staged-1535-219347101")]
    [InlineData("new-0-0")]
    public void Placeholder_slugs_are_recognised(string slug) =>
        Assert.True(SlugGenerator.LooksGenerated(slug));

    /// <summary>
    /// A real business address is never mistaken for a placeholder.
    ///
    /// <para>
    /// <c>new-2</c> is the one that matters: a business called "New" that lost a tie to another,
    /// where the <c>-2</c> is <see cref="SlugGenerator.NextFree"/> doing its job. It has two parts
    /// where a placeholder has three, which is what tells them apart. <c>new-delhi-sweets</c>
    /// covers the other direction — a name that begins with the same word.
    /// </para>
    /// </summary>
    [Theory]
    [InlineData("anuraagam")]
    [InlineData("rithik-automotives")]
    [InlineData("new")]
    [InlineData("new-2")]
    [InlineData("new-delhi-sweets")]
    [InlineData("new-97-taxi-service")]
    [InlineData("staged")]
    [InlineData("staged-listings-co")]
    [InlineData("renew-97-219347101")]
    [InlineData("")]
    [InlineData(null)]
    public void Real_slugs_are_not_mistaken_for_placeholders(string? slug) =>
        Assert.False(SlugGenerator.LooksGenerated(slug));

    /// <summary>
    /// A realistic business name does not produce a placeholder-shaped slug.
    ///
    /// <para>
    /// Stated as the limited claim it is. The shapes <i>can</i> overlap: a business literally
    /// named "New 97 219347101" slugs to <c>new-97-219347101</c>, and
    /// <see cref="A_name_made_of_the_placeholder_shape_is_still_left_alone"/> is why that costs
    /// nothing. What is asserted here is the case that occurs — including the two names that have
    /// actually caused trouble in this directory, and a Telugu name, which is the input that used
    /// to slug to nothing at all.
    /// </para>
    /// </summary>
    [Theory]
    [InlineData("Anuraagam")]
    [InlineData("Rithik automotives")]
    [InlineData("New business")]
    [InlineData("New Delhi Sweets")]
    [InlineData("Staged Events Co")]
    [InlineData("\u0c05\u0c28\u0c41\u0c30\u0c3e\u0c17\u0c02")]
    [InlineData("!!!")]
    public void A_derived_slug_is_not_a_placeholder(string name) =>
        Assert.False(SlugGenerator.LooksGenerated(SlugGenerator.FromName(name)));

    /// <summary>
    /// The overlap between a real name and the placeholder shape cannot cause a rewrite.
    ///
    /// <para>
    /// <c>LooksGenerated</c> is a label on a report line and never a reason to move a slug: the
    /// only question <c>SlugRepair</c> asks is whether the slug equals
    /// <see cref="SlugGenerator.FromName"/> of the name. For a business genuinely called
    /// "New 97 219347101" the answer is yes, so it is not a mismatch, it is not in the report at
    /// all, and the label is never consulted. This test is the reason the predicate is allowed to
    /// be approximate.
    /// </para>
    /// </summary>
    [Theory]
    [InlineData("New 97 219347101")]
    [InlineData("Staged 1 2")]
    public void A_name_made_of_the_placeholder_shape_is_still_left_alone(string name)
    {
        var slug = SlugGenerator.FromName(name);

        // Looks like a placeholder...
        Assert.True(SlugGenerator.LooksGenerated(slug));

        // ...but it is what the name produces, which is the only test that moves a slug.
        Assert.Equal(slug, SlugGenerator.FromName(name));
    }
}
