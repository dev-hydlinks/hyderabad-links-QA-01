namespace BusinessDirectory.Api.Data;

/// <summary>
/// The second half of the database-target guard, for the commands that must never run anywhere but
/// a local QA database.
///
/// <para>
/// <b>Why this exists at all.</b> <c>scripts/with-db-guard.mjs</c> runs
/// <c>scripts/check-db-target.mjs</c> before any <c>db:</c> npm script, and refuses when the target
/// is not local. That covers every documented way in — and none of the undocumented ones. The npm
/// scripts are thin wrappers over <c>dotnet run --project backend/BusinessDirectory.Api --
/// db-reset</c>, and typing that line directly skips the wrapper entirely. So the wrapper passes
/// <see cref="Flag"/> once the guard has passed, and the three commands below refuse without it.
/// </para>
///
/// <para>
/// <b>What it is and is not.</b> It is a stop on reaching for the wrong command: the normal route
/// (<c>npm run db:reset</c>) is unchanged and adds the flag for you, while a hand-typed
/// <c>dotnet run -- db-reset</c> stops and tells you why. It is not a security boundary — anyone
/// who reads this file can type the flag too. The thing that actually decides whether a target is
/// safe is the guard script, and this cannot call it, because the guard is Node and this is a
/// .NET process that must not grow a dependency on one. What this guarantees is that skipping the
/// guard has to be deliberate and is never an accident.
/// </para>
///
/// <para>
/// <b>Why only these.</b> <c>migrate</c> is deliberately absent: it is the same verb the
/// production deployment runs (the <c>migrate</c> job in the API workflow), so requiring a
/// local-only flag would refuse a real deployment. <c>create-admin</c> is absent for the same
/// reason — it is the only way to make the first production super-admin. <c>db-export</c> and
/// <c>db-check</c> only read or roll back, and <c>db-baseline</c> reports unless asked to write;
/// all three are still guarded at the npm layer, which is where "is this target local" belongs.
/// </para>
///
/// <para>
/// <b><c>reslug</c> is the one that is not local-only.</b> It corrects the slugs of listings that
/// exist, which means the QA database rather than a local one, so <c>db:reslug</c> passes
/// <c>--expect</c> without <c>--local-only</c>. What it shares with the three above is that it
/// writes — <c>--apply</c> rewrites a public URL, and a public URL rewritten against the wrong
/// database is a redirect somebody has to undo by hand. So it takes the flag for the same reason,
/// and its report mode takes it too: a command that is harmless only when a flag is absent is a
/// command somebody eventually runs without it.
/// </para>
/// </summary>
public static class LocalOnlyCommands
{
    /// <summary>
    /// Passed by <c>scripts/with-db-guard.mjs</c> after the target check has passed. Named for what
    /// it asserts rather than for what it permits, so a reader of a shell history can see what was
    /// being claimed.
    /// </summary>
    public const string Flag = "--db-target-checked";

    /// <summary>
    /// Writes an explanation and returns the exit code to use when <paramref name="verb"/> was
    /// invoked without <see cref="Flag"/>; returns null when it may proceed.
    ///
    /// <para>
    /// Returning the code rather than calling <c>Environment.Exit</c> keeps this testable and
    /// leaves the one exit in <c>Program.cs</c> beside all the others.
    /// </para>
    /// </summary>
    public static int? Refuse(string[] args, string verb)
    {
        if (args.Contains(Flag))
        {
            return null;
        }

        Console.Error.WriteLine($"'{verb}' writes to whatever database ConnectionStrings:Default points at, and it is for a local QA database only.");
        Console.Error.WriteLine();
        Console.Error.WriteLine("Run it the checked way, which verifies the target first:");
        Console.Error.WriteLine($"    npm run db:{NpmNameFor(verb)}");
        Console.Error.WriteLine();
        Console.Error.WriteLine("To see what the target is without running anything:");
        Console.Error.WriteLine("    npm run check:db-target");
        Console.Error.WriteLine();
        Console.Error.WriteLine($"If you are certain, {Flag} skips this message -- it asserts you have checked the target yourself.");

        /* 2, not 1: "you have not told me this is safe" is a usage problem, and the scripts that
           call this reserve 1 for the command having run and failed. */
        return 2;
    }

    /// <summary>The npm script that runs <paramref name="verb"/> through the guard.</summary>
    private static string NpmNameFor(string verb) => verb switch
    {
        "seed-dev" => "seed-dev",
        "db-reset" => "reset",
        "db-repair" => "repair",
        _ => verb,
    };
}
