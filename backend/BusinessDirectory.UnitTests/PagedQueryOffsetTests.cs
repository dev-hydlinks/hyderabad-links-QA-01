using System.Text.RegularExpressions;
using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Listings;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// Every <c>OFFSET @x ROWS</c> in the API is fed by <see cref="Pagination.Offset"/>, and nothing
/// works an offset out for itself.
///
/// <para><b>Why a source scan.</b> The overflow that made a large page answer 500 could not be seen
/// by any test in this suite: the arithmetic is valid C#, the SQL is valid T-SQL, and the failure
/// only appears when SQL Server reads a negative row count -- and this suite runs without a
/// database by design. Eleven call sites wrote the same multiplication out by hand, so fixing the
/// one named in the report would have left ten. Reading the source is what stops the twelfth being
/// written.</para>
///
/// <para><b>What it cannot tell you.</b> It proves where the offset comes from, not that SQL Server
/// accepts it. The widened <c>long</c> is accepted because <c>OFFSET</c>'s row count must be
/// implicitly convertible to <c>bigint</c>, which is documented behaviour rather than something
/// asserted here; a request against a real database is the only thing that would prove it.</para>
/// </summary>
public class PagedQueryOffsetTests
{
    /// <summary>The offset parameter of a paging clause, e.g. "offset" from OFFSET @offset ROWS.</summary>
    private static readonly Regex PagingClause = new(@"OFFSET\s+@(\w+)\s+ROWS", RegexOptions.IgnoreCase);

    /// <summary>
    /// Comments go before the scan, because the fix left the broken expression written out in prose
    /// in several places to say what it replaced. Reading a comment as code is a mistake this
    /// project has made twice before (see `check-staff-chrome.test.mjs`).
    /// </summary>
    private static readonly Regex BlockComment = new(@"/\*[\s\S]*?\*/");
    private static readonly Regex LineComment = new(@"//[^\n]*");

    private static string WithoutComments(string source) =>
        LineComment.Replace(BlockComment.Replace(source, " "), " ");

    private static IEnumerable<(string File, string Source)> ApiSources()
    {
        var api = MigrationRunner.FindDirectory(AppContext.BaseDirectory, "backend", "BusinessDirectory.Api")
            ?? throw new InvalidOperationException("could not find the API project from the test output folder");

        foreach (var path in Directory.EnumerateFiles(api, "*.cs", SearchOption.AllDirectories))
        {
            if (path.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}")
                || path.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}"))
            {
                continue;
            }

            yield return (Path.GetFileName(path), File.ReadAllText(path));
        }
    }

    [Fact]
    public void Every_paging_clause_takes_its_offset_from_the_one_definition()
    {
        var checkedClauses = 0;

        foreach (var (file, source) in ApiSources())
        {
            foreach (var parameter in PagingClause.Matches(source).Select(m => m.Groups[1].Value).Distinct())
            {
                // How that parameter's value is supplied, anywhere in the same file.
                var added = Regex.Matches(source, $@"AddWithValue\(""{Regex.Escape(parameter)}"",\s*([^;]+?)\);");
                Assert.True(
                    added.Count > 0,
                    $"{file}: SQL pages with OFFSET @{parameter} but nothing adds that parameter");

                foreach (var value in added.Select(m => m.Groups[1].Value.Trim()))
                {
                    checkedClauses++;

                    var fromTheOneDefinition =
                        value.Contains("Pagination.Offset(", StringComparison.Ordinal)
                        || value.EndsWith(".Offset", StringComparison.Ordinal);

                    Assert.True(
                        fromTheOneDefinition,
                        $"{file}: @{parameter} is set from `{value}`. A paging offset must come from "
                        + "Pagination.Offset so it cannot overflow to a negative OFFSET.");
                }
            }
        }

        // If this drops to zero the scan has stopped finding anything and is proving nothing.
        Assert.True(checkedClauses >= 10, $"only {checkedClauses} paging offsets were checked");
    }

    [Fact]
    public void No_source_file_works_a_paging_offset_out_for_itself()
    {
        // The fingerprint of the bug: a page number minus one, multiplied by a page size, in int
        // arithmetic. Matched loosely on purpose -- any variable names, any spacing.
        var fingerprint = new Regex(@"\(\s*\w+\s*-\s*1\s*\)\s*\*\s*\w*(?:[Ss]ize|PageSize)\w*");

        foreach (var (file, source) in ApiSources())
        {
            // Pagination.cs is the one place the multiplication is allowed: there it is written
            // `(long)(page - 1) * pageSize`, and its own comments quote the broken form to explain
            // what it replaced. Exempted by name so the exemption cannot spread by accident.
            if (file == "Pagination.cs")
            {
                continue;
            }

            var match = fingerprint.Match(WithoutComments(source));
            Assert.False(
                match.Success,
                $"{file}: `{match.Value}` computes a paging offset inline. Call Pagination.Offset instead: "
                + "the int multiplication overflows for a large page and SQL Server refuses a negative OFFSET.");
        }
    }

    [Fact]
    public void The_query_models_hand_the_sql_a_sixty_four_bit_offset()
    {
        // The parameter's CLR type is what decides the SQL type: AddWithValue on a long gives
        // SqlDbType.BigInt, which is the type OFFSET's row count has anyway. An int here would put
        // the overflow back without changing a line of SQL.
        Assert.Equal(typeof(long), typeof(ListingSearchQuery).GetProperty(nameof(ListingSearchQuery.Offset))!.PropertyType);
        Assert.Equal(typeof(long), typeof(ModerationQueueQuery).GetProperty(nameof(ModerationQueueQuery.Offset))!.PropertyType);
    }
}
