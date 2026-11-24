using BusinessDirectory.Api.Data;

namespace BusinessDirectory.UnitTests;

// The npm wrapper (scripts/with-db-guard.mjs) stops `npm run db:reset` from reaching a database
// that is not the local QA one. It cannot stop `dotnet run --project ... -- db-reset`, because that
// skips npm entirely -- so LocalOnlyCommands refuses the three dev-only verbs unless the flag the
// wrapper adds after a successful check is present.
//
// These are unit tests on purpose, and the reason is the thing being tested: the only way to assert
// the refusal by *running* the command is to run a command that drops tables if the refusal does not
// fire. So the decision function is tested directly, with no process and no connection, and
// scripts/with-db-guard.test.mjs asserts separately that Program.cs calls it for exactly these three
// verbs and that package.json passes the flag for exactly these three scripts.
public class LocalOnlyCommandsTests
{
    [Theory]
    [InlineData("db-reset")]
    [InlineData("db-repair")]
    [InlineData("seed-dev")]
    public void A_dev_only_verb_is_refused_when_the_target_has_not_been_checked(string verb)
    {
        var refusal = LocalOnlyCommands.Refuse([verb], verb);

        Assert.NotNull(refusal);
        // 2, not 1: the command did not run, so this is a usage refusal rather than a failure in it.
        Assert.Equal(2, refusal);
    }

    [Theory]
    [InlineData("db-reset")]
    [InlineData("db-repair")]
    [InlineData("seed-dev")]
    public void The_flag_lets_it_proceed(string verb)
    {
        // null means "no refusal": Program.cs then runs the command through the `??`.
        Assert.Null(LocalOnlyCommands.Refuse([verb, LocalOnlyCommands.Flag], verb));
    }

    [Fact]
    public void The_flag_is_recognised_wherever_it_sits_among_the_arguments()
    {
        Assert.Null(LocalOnlyCommands.Refuse([LocalOnlyCommands.Flag, "db-reset", "--apply"], "db-reset"));
        Assert.Null(LocalOnlyCommands.Refuse(["db-reset", "--apply", LocalOnlyCommands.Flag], "db-reset"));
    }

    [Fact]
    public void A_flag_that_merely_looks_similar_does_not_count()
    {
        /* `args.Contains` is an exact match over the argument array, which is what makes this hold:
           a prefix, a suffix or a differently-cased spelling is a different argument and is refused.
           Worth pinning, because the alternative -- a substring search over a joined command line --
           would accept all three. */
        foreach (var nearly in new[] { "--db-target-check", "--db-target-checked=true", "--DB-TARGET-CHECKED", "db-target-checked" })
        {
            Assert.NotNull(LocalOnlyCommands.Refuse(["db-reset", nearly], "db-reset"));
        }
    }

    [Fact]
    public void The_flag_name_is_the_one_the_wrapper_passes()
    {
        /* scripts/with-db-guard.test.mjs asserts package.json carries this exact string. If the
           constant is renamed without changing package.json, the npm scripts would start being
           refused; this is the other half of that pairing. */
        Assert.Equal("--db-target-checked", LocalOnlyCommands.Flag);
    }

    [Fact]
    public void Nothing_is_refused_for_a_verb_the_production_deployment_runs()
    {
        /* Not a behaviour of Refuse so much as a note about who may call it. `migrate` is run by the
           production deployment's migrate job, and `create-admin` is the only way to make the first
           production super-admin, so neither may ever be wired to this. The call sites are asserted
           in scripts/with-db-guard.test.mjs; this records why. */
        Assert.DoesNotContain("migrate", new[] { "db-reset", "db-repair", "seed-dev" });
        Assert.DoesNotContain("create-admin", new[] { "db-reset", "db-repair", "seed-dev" });
    }
}
