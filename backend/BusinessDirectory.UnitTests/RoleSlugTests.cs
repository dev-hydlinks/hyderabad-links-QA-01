using BusinessDirectory.Api.Endpoints;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// A custom role's identifier is derived from the name somebody typed, and that identifier is what
/// `admin_user_roles`, the reference seed and every assignment are keyed on. `roles_slug_format`
/// (S0003) allows a value that starts with a letter and holds only lower-case letters, digits and
/// underscores -- so a name that cannot produce one has to be refused with a sentence, not land on
/// the constraint as an error number.
/// </summary>
public class RoleSlugTests
{
    [Theory]
    [InlineData("Listing moderator", "listing_moderator")]
    [InlineData("Moderator", "moderator")]
    [InlineData("SEO & Content", "seo_content")]
    [InlineData("Level 2 support", "level_2_support")]
    [InlineData("  Trailing spaces  ", "trailing_spaces")]
    [InlineData("Dots.and-dashes", "dots_and_dashes")]
    public void A_name_becomes_a_storable_slug(string name, string expected)
    {
        Assert.Equal(expected, SuperAdminRoleEndpoints.SlugFor(name));
    }

    [Fact]
    public void Every_slug_satisfies_the_database_format_rule()
    {
        string[] names =
        [
            "Listing moderator", "SEO & Content", "Level 2 support", "Dots.and-dashes",
            "UPPER CASE", "lots    of    spaces", "trailing___underscores___",
        ];

        foreach (var name in names)
        {
            var slug = SuperAdminRoleEndpoints.SlugFor(name);

            Assert.True(char.IsAsciiLetterLower(slug[0]), $"{name} -> {slug} must start with a letter");
            Assert.True(
                slug.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c == '_'),
                $"{name} -> {slug} holds a character the CHECK refuses");
            Assert.True(slug.Length <= 60, $"{name} -> {slug} is longer than the column");
            Assert.DoesNotContain("__", slug);
        }
    }

    [Theory]
    [InlineData("123")]
    [InlineData("!!!")]
    [InlineData("   ")]
    [InlineData("")]
    public void A_name_that_cannot_make_a_slug_produces_one_the_endpoint_will_refuse(string name)
    {
        /* The endpoint checks exactly this -- empty, or not starting with a lower-case letter -- and
           answers with "Use a name that starts with a letter". What matters here is that such a
           name never silently becomes a slug like `_123`, which the CHECK would then reject with a
           constraint violation the person could not act on. */
        var slug = SuperAdminRoleEndpoints.SlugFor(name);

        Assert.True(slug.Length == 0 || !char.IsAsciiLetterLower(slug[0]));
    }

    [Fact]
    public void A_very_long_name_is_cut_to_the_column_and_not_left_ending_in_an_underscore()
    {
        var slug = SuperAdminRoleEndpoints.SlugFor(new string('a', 58) + " bb");

        Assert.True(slug.Length <= 60);
        Assert.DoesNotMatch("_$", slug);
    }
}
