using BusinessDirectory.Api.Data;

namespace BusinessDirectory.UnitTests;

// `finalise-deletions` deletes accounts, businesses and listings, unattended, on a schedule, with
// whatever connection string the environment hands it. Every other database verb in this project is
// reached through scripts/with-db-guard.mjs, which checks the target before anything is spawned;
// this one is launched straight by a workflow, so the same question is asked inside the command.
//
// Tested here rather than by running it, for the reason LocalOnlyCommandsTests gives: the only way
// to assert the refusal by running the command is to run a command that deletes accounts if the
// refusal does not fire. So the decision function is called directly, with no process and no
// connection. scripts/check-account-deletion.test.mjs asserts separately that Program.cs calls it
// before opening the database and that the workflow passes the flag.
public class DeletionTargetGuardTests
{
    private const string Qa = "Server=example;Database=hyderab3_qa2_hl_db;User Id=u;Password=p";

    [Fact]
    public void Naming_the_right_catalogue_is_the_only_way_through()
    {
        // null means "no refusal" -- Program.cs then goes on to open the database.
        Assert.Null(DeletionTargetGuard.Refuse(["finalise-deletions", "--expect", "hyderab3_qa2_hl_db"], Qa));
    }

    [Fact]
    public void A_run_with_no_expectation_is_refused()
    {
        /* The fail-closed case that matters most: a workflow edited to drop the flag, or a hand-run
           command. It must do nothing rather than delete from whatever it was handed. */
        Assert.Equal(2, DeletionTargetGuard.Refuse(["finalise-deletions"], Qa));
    }

    [Theory]
    [InlineData("--expect")]                        // flag last, with no value after it
    [InlineData("--expect", "--verbose")]           // the next argument is another flag, not a name
    [InlineData("--expect", "")]                    // empty
    [InlineData("--expect", "   ")]                 // whitespace
    public void An_expectation_that_names_nothing_is_not_an_expectation(params string[] tail)
    {
        Assert.Equal(2, DeletionTargetGuard.Refuse(["finalise-deletions", .. tail], Qa));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("Server=example;User Id=u;Password=p")]   // a connection string with no catalogue
    [InlineData("this is not a connection string at all=;;=")]
    public void A_target_that_cannot_be_established_is_refused(string? connectionString)
    {
        /* Unreadable is a refusal, not a pass. A string naming no catalogue connects to the
           login's default database, which is precisely the database nobody chose. */
        Assert.Equal(2, DeletionTargetGuard.Refuse(["finalise-deletions", "--expect", "hyderab3_qa2_hl_db"], connectionString));
    }

    [Fact]
    public void A_catalogue_that_does_not_match_is_refused()
    {
        // The case this guard exists for: one host, several databases, a secret repointed at the
        // wrong one. QA and production have shared a server before.
        var refusal = DeletionTargetGuard.Refuse(
            ["finalise-deletions", "--expect", "hyderab3_qa2_hl_db"],
            "Server=example;Database=hyderab3_prod_hl_db;User Id=u;Password=p");

        Assert.Equal(2, refusal);
    }

    [Fact]
    public void Near_misses_in_the_catalogue_name_do_not_pass()
    {
        foreach (var nearly in new[] { "hyderab3_qa2_hl", "hyderab3_qa2_hl_db2", "qa2_hl_db", "hyderab3_qa1_hl_db" })
        {
            Assert.Equal(
                2,
                DeletionTargetGuard.Refuse(
                    ["finalise-deletions", "--expect", "hyderab3_qa2_hl_db"],
                    $"Server=example;Database={nearly};User Id=u;Password=p"));
        }
    }

    [Fact]
    public void Case_and_surrounding_space_are_not_what_this_guard_is_for()
    {
        /* SQL Server catalogue names are case-insensitive on a default collation, so refusing on
           case alone would be a false alarm rather than a safety control. Trimmed for the same
           reason: a trailing space in a workflow file is a typo, not a different database. */
        Assert.Null(DeletionTargetGuard.Refuse(["finalise-deletions", "--expect", "HYDERAB3_QA2_HL_DB"], Qa));
        Assert.Null(DeletionTargetGuard.Refuse(["finalise-deletions", "--expect", " hyderab3_qa2_hl_db "], Qa));
    }

    [Theory]
    [InlineData("Database")]
    [InlineData("Initial Catalog")]
    [InlineData("initial catalog")]
    [InlineData("DATABASE")]
    public void The_catalogue_is_read_however_the_connection_string_spells_the_key(string key)
    {
        /* The key has more than one accepted spelling, and a guard that missed one would wave the
           command through against a database it had not actually compared. Parsed by the driver's
           own builder rather than by hand, which is what makes this hold. */
        Assert.Equal(
            "hyderab3_qa2_hl_db",
            DeletionTargetGuard.CatalogueOf($"Server=example;{key}=hyderab3_qa2_hl_db;User Id=u;Password=p"));
    }

    [Fact]
    public void A_spelling_the_driver_does_not_recognise_refuses_rather_than_passes()
    {
        /* `InitialCatalog` without the space is not a keyword this driver reads -- it is accepted
           into the string and ignored, so the builder reports no catalogue. Worth pinning because
           it shows which way the guard falls when it cannot tell: it refuses. A guard that treated
           "I could not find a catalogue" as "it must be the right one" would be no guard at all. */
        Assert.Null(DeletionTargetGuard.CatalogueOf("Server=example;InitialCatalog=hyderab3_qa2_hl_db"));
        Assert.Equal(
            2,
            DeletionTargetGuard.Refuse(
                ["finalise-deletions", "--expect", "hyderab3_qa2_hl_db"],
                "Server=example;InitialCatalog=hyderab3_qa2_hl_db"));
    }

    [Fact]
    public void The_flag_is_read_wherever_it_sits_among_the_arguments()
    {
        Assert.Null(DeletionTargetGuard.Refuse(["--expect", "hyderab3_qa2_hl_db", "finalise-deletions"], Qa));
        Assert.Null(DeletionTargetGuard.Refuse(["finalise-deletions", "--dry-run", "--expect", "hyderab3_qa2_hl_db"], Qa));
    }
}
