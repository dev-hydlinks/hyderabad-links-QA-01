using BusinessDirectory.Api.Data;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// Tests for the schema verification decision.
///
/// <para>
/// <b>No database is opened anywhere here.</b> The journal is a list of strings and the migration
/// folder is a list of strings, which is the reason <see cref="SchemaVerification.Compare"/> takes
/// them that way: the thing worth testing is the judgement, and a judgement that needs a live
/// server to exercise is a judgement nobody tests. The two refusals that happen before a
/// connection is opened are tested through the <c>Run</c> overload that takes its inputs directly.
/// </para>
///
/// <para>
/// The one line not covered here is the <c>OBJECT_ID</c> query that decides whether the journal
/// exists. Its <i>consequence</i> is covered -- null means CannotTell -- but the query itself needs
/// a server, so it belongs in <c>database/sqlserver/checks</c> rather than in this suite.
/// </para>
/// </summary>
public class SchemaVerificationTests
{
    /// <summary>A migrations folder spanning S0001 to S0034, as the real one does.</summary>
    private static string[] Migrations(int upTo = 34) =>
        Enumerable.Range(1, upTo).Select(NameOf).ToArray();

    private static string NameOf(int version) => $"S{version:D4}__migration_{version}.sql";

    // ----------------------------------------------------------------- 1. the happy case
    [Fact]
    public void All_required_migrations_applied_is_satisfied()
    {
        var result = SchemaVerification.Compare(Migrations(), Migrations(), minimumVersion: 34);

        Assert.Equal(SchemaVerdict.Satisfied, result.Verdict);
        Assert.Empty(result.Missing);
        Assert.Equal(0, result.ExitCode);
    }

    // ----------------------------------------------------------------- 2. a required one missing
    [Fact]
    public void A_required_migration_missing_is_refused_and_named()
    {
        /* The case this whole contract exists for: the journal stops at S0029 while the build reads
           S0034's columns. */
        var applied = Migrations(29);

        var result = SchemaVerification.Compare(applied, Migrations(), minimumVersion: 34);

        Assert.Equal(SchemaVerdict.Missing, result.Verdict);
        Assert.Equal(1, result.ExitCode);
        Assert.Equal(5, result.Missing.Count);
        Assert.Contains(NameOf(34), result.Missing);
        Assert.Contains(NameOf(30), result.Missing);
        Assert.DoesNotContain(NameOf(29), result.Missing);
    }

    // ----------------------------------------------------------------- 3. a gap in the middle
    [Fact]
    public void A_migration_missing_in_the_middle_is_refused()
    {
        /* Partial application, and the reason this is a set difference rather than a comparison of
           highest numbers. The highest applied script is S0034, so "is the newest one in?" would
           pass this; S0031 is absent and the database is not what the build was written against. */
        var applied = Migrations().Where(name => name != NameOf(31)).ToArray();

        var result = SchemaVerification.Compare(applied, Migrations(), minimumVersion: 34);

        Assert.Equal(SchemaVerdict.Missing, result.Verdict);
        Assert.Equal(new[] { NameOf(31) }, result.Missing);
    }

    // ----------------------------------------------------------------- 4. database ahead of the build
    [Fact]
    public void A_database_ahead_of_the_build_is_satisfied()
    {
        /* Forward-only migrations mean old code tolerates a schema that has moved ahead of it, and
           this is also the deploy-first case seen from the other side: a build declaring 28 is
           content with a database carrying S0029 and beyond. */
        var applied = Migrations(40);

        var result = SchemaVerification.Compare(applied, Migrations(40), minimumVersion: 28);

        Assert.Equal(SchemaVerdict.Satisfied, result.Verdict);
        Assert.Empty(result.Missing);
    }

    [Fact]
    public void A_migration_above_the_minimum_need_not_be_applied()
    {
        /* The deploy-first case proper: S0035 exists in the repository, the build declares 34, and
           the schema has not caught up yet. That must deploy, which is why the required set is
           bounded by the declared minimum rather than by what the folder contains. */
        var folder = Migrations(35);
        var applied = Migrations(34);

        var result = SchemaVerification.Compare(applied, folder, minimumVersion: 34);

        Assert.Equal(SchemaVerdict.Satisfied, result.Verdict);
    }

    // ----------------------------------------------------------------- 5. an empty journal
    [Fact]
    public void An_empty_journal_is_refused_with_everything_listed()
    {
        /* An empty journal is knowledge, not uncertainty: the table is there and nothing has been
           applied. So this is Missing (exit 1), not CannotTell (exit 2). */
        var result = SchemaVerification.Compare(Array.Empty<string>(), Migrations(), minimumVersion: 34);

        Assert.Equal(SchemaVerdict.Missing, result.Verdict);
        Assert.Equal(34, result.Missing.Count);
    }

    // ----------------------------------------------------------------- 6. names it cannot read
    [Fact]
    public void A_migration_filename_with_no_readable_version_is_refused()
    {
        /* Not skipped. An unreadable name might be a required migration, and ignoring it would turn
           a typo into a passing gate. */
        var folder = Migrations().Append("not-a-migration.sql").ToArray();

        var result = SchemaVerification.Compare(Migrations(), folder, minimumVersion: 34);

        Assert.Equal(SchemaVerdict.CannotTell, result.Verdict);
        Assert.Equal(2, result.ExitCode);
        Assert.Contains("not-a-migration.sql", result.Explanation);
    }

    [Fact]
    public void An_unreadable_journal_row_is_ignored_and_cannot_mask_a_missing_script()
    {
        /* The other direction. A journal may hold rows this does not recognise -- something else
           wrote them, or a script was renamed. They are not consulted, because membership is tested
           from the required side, so such a row can neither satisfy nor conceal a requirement. */
        var applied = Migrations(33).Append("something-else-entirely").ToArray();

        var result = SchemaVerification.Compare(applied, Migrations(), minimumVersion: 34);

        Assert.Equal(SchemaVerdict.Missing, result.Verdict);
        Assert.Equal(new[] { NameOf(34) }, result.Missing);
    }

    [Fact]
    public void Journal_names_are_matched_without_regard_to_case()
    {
        var applied = Migrations().Select(name => name.ToUpperInvariant()).ToArray();

        var result = SchemaVerification.Compare(applied, Migrations(), minimumVersion: 34);

        Assert.Equal(SchemaVerdict.Satisfied, result.Verdict);
    }

    [Fact]
    public void A_notx_migration_is_a_readable_name()
    {
        /* S0008__search.notx.sql runs outside a transaction and is journalled like any other. */
        var folder = new[] { "S0001__first.sql", "S0002__search.notx.sql" };

        var result = SchemaVerification.Compare(folder, folder, minimumVersion: 2);

        Assert.Equal(SchemaVerdict.Satisfied, result.Verdict);
    }

    // ----------------------------------------------------------------- 8. no journal table
    [Fact]
    public void A_missing_journal_table_cannot_be_told_either_way()
    {
        /* Null is "there is no dbo.SchemaVersions", which is different from an empty one. A
           database with no journal might hold the whole schema, applied by hand; nothing records
           it, so nothing can be concluded, so it fails closed. */
        var result = SchemaVerification.Compare(null, Migrations(), minimumVersion: 34);

        Assert.Equal(SchemaVerdict.CannotTell, result.Verdict);
        Assert.Equal(2, result.ExitCode);
        Assert.Contains("SchemaVersions", result.Explanation);
    }

    [Fact]
    public void A_minimum_no_migration_can_satisfy_is_refused()
    {
        /* The contract pointing at a folder that cannot satisfy it -- wrong folder, or a minimum
           for a migration that does not exist. Not a pass. */
        var result = SchemaVerification.Compare(Array.Empty<string>(), Array.Empty<string>(), minimumVersion: 34);

        Assert.Equal(SchemaVerdict.CannotTell, result.Verdict);
    }

    [Fact]
    public void A_minimum_above_every_migration_present_is_refused_even_with_everything_applied()
    {
        /*
         * The regression. This is the case the old `required.Count == 0` check could not see: a
         * minimum of 99 against a folder that stops at 34 puts every file in the required set, so
         * with all of them applied the missing set comes out empty. That read as Satisfied -- the
         * database declared ready for a schema version nothing in the repository provides. The
         * check now asks whether the minimum itself is present, so this refuses.
         */
        var folder = Migrations(34);

        var result = SchemaVerification.Compare(folder, folder, minimumVersion: 99);

        Assert.Equal(SchemaVerdict.CannotTell, result.Verdict);
        Assert.Equal(2, result.ExitCode);
        Assert.Empty(result.Missing);
        Assert.Contains("99", result.Explanation);
        Assert.Contains("no migration carries that number", result.Explanation);
    }

    [Fact]
    public void A_gap_at_the_declared_minimum_is_refused()
    {
        /* The same hole from the other side, and a live concern rather than a hypothetical: this
           repository really does have a gap at S0027, reserved by database/sqlserver/manual. A
           minimum landing on a number no migration carries cannot be satisfied by the scripts
           around it. */
        var folder = Migrations(34).Where(name => name != NameOf(27)).ToArray();

        var result = SchemaVerification.Compare(folder, folder, minimumVersion: 27);

        Assert.Equal(SchemaVerdict.CannotTell, result.Verdict);
    }

    // ----------------------------------------------------------------- 7. refusals before connecting
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void No_connection_string_exits_2_without_connecting(string? connectionString)
    {
        /* Nothing to connect to is checked first, so this returns before a server is contacted --
           which is what makes it testable here at all. */
        var exitCode = SchemaVerification.Run(connectionString, migrationsPath: AppContext.BaseDirectory, minimumVersion: 34);

        Assert.Equal(2, exitCode);
    }

    [Fact]
    public void A_missing_migrations_folder_exits_2_without_connecting()
    {
        /* Checked before the connection is opened, deliberately: with no list of what the build
           requires there is nothing a journal could be compared against. The connection string
           below is syntactically valid and never used. */
        var absent = Path.Combine(Path.GetTempPath(), "no-such-migrations-" + Guid.NewGuid().ToString("N"));

        var exitCode = SchemaVerification.Run(
            "Server=localhost;Database=HyderabadLinks_QA;Integrated Security=True",
            absent,
            minimumVersion: 34);

        Assert.Equal(2, exitCode);
    }

    [Fact]
    public void The_exit_codes_are_the_ones_the_workflow_will_read()
    {
        /* Pinned, because a deployment gate is going to branch on these: 0 go, 1 a migration is
           missing, 2 could not tell. 1 and 2 are both failures; they differ in what to do next. */
        Assert.Equal(0, new SchemaVerificationResult(SchemaVerdict.Satisfied, [], "").ExitCode);
        Assert.Equal(1, new SchemaVerificationResult(SchemaVerdict.Missing, ["x"], "").ExitCode);
        Assert.Equal(2, new SchemaVerificationResult(SchemaVerdict.CannotTell, [], "").ExitCode);
    }

    [Fact]
    public void The_real_contract_and_the_real_folder_agree_on_what_is_required()
    {
        /* End to end over the actual repository, with a journal standing in for the database: if
           everything this build declares were applied, verification would pass. It proves the
           contract and the folder are compatible, which is the half that does not need a server. */
        var folder = MigrationRunner.FindDirectory(AppContext.BaseDirectory, "database", "sqlserver", "migrations");
        Assert.NotNull(folder);

        var names = Directory.GetFiles(folder, "*.sql").Select(Path.GetFileName).OfType<string>().ToArray();

        var satisfied = SchemaVerification.Compare(names, names, SchemaContract.MinimumSchemaVersion);
        Assert.Equal(SchemaVerdict.Satisfied, satisfied.Verdict);

        /* And with nothing applied, every required script is reported rather than some of them. */
        var nothing = SchemaVerification.Compare(Array.Empty<string>(), names, SchemaContract.MinimumSchemaVersion);
        Assert.Equal(SchemaVerdict.Missing, nothing.Verdict);
        Assert.Equal(
            names.Count(name => int.Parse(SchemaVerification.MigrationFileName.Match(name).Groups[1].Value)
                                <= SchemaContract.MinimumSchemaVersion),
            nothing.Missing.Count);
    }
}
