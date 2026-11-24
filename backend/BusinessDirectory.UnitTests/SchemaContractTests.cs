using BusinessDirectory.Api.Data;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// Keeps <see cref="SchemaContract"/> honest about the migrations folder beside it.
///
/// <para>
/// The declaration is a human claim and these cannot check that it is true -- nothing here proves
/// the API really does work against schema version 34. What they do prove is that the claim has
/// been <i>made</i>: a migration cannot appear in this repository without someone either raising
/// the minimum or writing down why the API does not need it. The failure mode being designed out
/// is a declaration that silently goes stale while migrations pile up above it, which would make
/// the whole contract worthless precisely when it matters.
/// </para>
///
/// <para>
/// These read the real migrations folder rather than a fixture, on purpose: a fixture would pass
/// while the actual folder had drifted. No database is involved.
/// </para>
/// </summary>
public class SchemaContractTests
{
    /// <summary>
    /// The repository's migrations folder, found by walking up from the test assembly as
    /// <c>migrate</c> itself does.
    /// </summary>
    private static string[] MigrationFileNames()
    {
        var folder = MigrationRunner.FindDirectory(AppContext.BaseDirectory, "database", "sqlserver", "migrations")
            ?? throw new InvalidOperationException(
                "database/sqlserver/migrations was not found above the test assembly. These tests compare the "
                + "declared schema contract against the real folder, so there is nothing to compare it with.");

        return Directory.GetFiles(folder, "*.sql")
            .Select(Path.GetFileName)
            .OfType<string>()
            .OrderBy(name => name, StringComparer.Ordinal)
            .ToArray();
    }

    private static int VersionOf(string fileName)
    {
        var match = SchemaVerification.MigrationFileName.Match(fileName);
        Assert.True(match.Success, $"{fileName} is not named S####__name.sql");
        return int.Parse(match.Groups[1].Value);
    }

    [Fact]
    public void Every_migration_is_either_required_or_explicitly_tolerated()
    {
        var unaccounted = MigrationFileNames()
            .Where(name => VersionOf(name) > SchemaContract.MinimumSchemaVersion)
            .Where(name => !SchemaContract.ToleratedAbove.ContainsKey(VersionOf(name)))
            .ToArray();

        Assert.True(
            unaccounted.Length == 0,
            $"These migrations are numbered above the declared minimum ({SchemaContract.MinimumSchemaVersion}) and "
            + "are not listed in SchemaContract.ToleratedAbove: "
            + string.Join(", ", unaccounted)
            + ". Either this build needs them -- raise MinimumSchemaVersion -- or it does not, in which case say so "
            + "in ToleratedAbove with the reason. Leaving it undecided is what this test exists to prevent.");
    }

    [Fact]
    public void No_tolerated_version_refers_to_a_migration_that_does_not_exist()
    {
        /* A stale exemption is worse than none: it reads as a considered decision about a migration
           that was renamed or never landed. */
        var present = MigrationFileNames().Select(VersionOf).ToHashSet();
        var phantom = SchemaContract.ToleratedAbove.Keys.Where(version => !present.Contains(version)).ToArray();

        Assert.True(
            phantom.Length == 0,
            "SchemaContract.ToleratedAbove names version(s) with no migration in the folder: "
            + string.Join(", ", phantom.Select(v => $"S{v:D4}")));
    }

    [Fact]
    public void No_tolerated_version_is_at_or_below_the_minimum()
    {
        /* Contradictory: at or below the minimum it is required, so claiming it is tolerated would
           make two parts of the same file disagree about the same migration. */
        var contradictory = SchemaContract.ToleratedAbove.Keys
            .Where(version => version <= SchemaContract.MinimumSchemaVersion)
            .ToArray();

        Assert.True(
            contradictory.Length == 0,
            $"These versions are at or below MinimumSchemaVersion ({SchemaContract.MinimumSchemaVersion}), so they "
            + "are required and cannot also be tolerated: "
            + string.Join(", ", contradictory.Select(v => $"S{v:D4}")));
    }

    [Fact]
    public void Every_tolerated_version_carries_a_reason()
    {
        var unexplained = SchemaContract.ToleratedAbove
            .Where(entry => string.IsNullOrWhiteSpace(entry.Value))
            .Select(entry => $"S{entry.Key:D4}")
            .ToArray();

        Assert.True(
            unexplained.Length == 0,
            "A tolerated migration needs the reason the API does not require it: " + string.Join(", ", unexplained));
    }

    [Fact]
    public void The_declared_minimum_names_a_migration_that_exists()
    {
        var versions = MigrationFileNames().Select(VersionOf).ToHashSet();

        Assert.True(
            versions.Contains(SchemaContract.MinimumSchemaVersion),
            $"MinimumSchemaVersion is {SchemaContract.MinimumSchemaVersion}, but no migration carries that number. "
            + "The contract would then require a schema version that can never be reached.");
    }

    /*
     * There was a sixth test here, asserting that the minimum equalled the highest migration
     * present while ToleratedAbove was empty. It was removed as redundant: with nothing tolerated,
     * Every_migration_is_either_required_or_explicitly_tolerated already forces the minimum to be at
     * least the highest, and The_declared_minimum_names_a_migration_that_exists forces it to be at
     * most the highest, so the equality was implied by the two of them. It also disabled itself the
     * moment ToleratedAbove gained an entry -- a test that still ran, still passed, and no longer
     * asserted anything -- and it produced a second, less helpful failure for the same cause as the
     * first test above. The reasoning it carried lives on SchemaContract.MinimumSchemaVersion.
     */
}
