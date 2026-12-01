using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Data;

/// <summary>
/// Refuses to finalise account deletions against a database nobody named.
/// </summary>
/// <remarks>
/// <para>
/// <b>Why this exists.</b> <c>finalise-deletions</c> removes accounts, businesses and listings, and
/// it runs unattended on a schedule with whatever <c>ConnectionStrings:Default</c> the environment
/// supplies. Every other database verb in this project is reached through
/// <c>scripts/with-db-guard.mjs</c>, which verifies the target before anything is spawned — this
/// one is invoked directly by a workflow, so the same question has to be asked inside the command.
/// </para>
/// <para>
/// <b>It fails closed, three ways.</b> No <c>--expect</c>, an unreadable connection string, or a
/// catalogue that does not match: all refuse. The caller has to say which database it believes it
/// is talking to, and be right. A workflow that forgets the flag does nothing rather than deleting
/// from whatever it was handed.
/// </para>
/// <para>
/// It deliberately compares the <i>catalogue</i> and not the server. The catalogue name is the
/// thing that differs between the databases on one host — which is exactly the mistake worth
/// catching here, since QA and production have been on the same server before.
/// </para>
/// </remarks>
public static class DeletionTargetGuard
{
    public const string ExpectFlag = "--expect";

    /// <summary>
    /// The catalogue the caller asked for, or null when they did not ask.
    /// </summary>
    public static string? ExpectedCatalogue(string[] args)
    {
        var at = Array.IndexOf(args, ExpectFlag);
        if (at < 0 || at + 1 >= args.Length) return null;

        var value = args[at + 1].Trim();
        return value.Length == 0 || value.StartsWith('-') ? null : value;
    }

    /// <summary>
    /// The catalogue a connection string points at, or null when it cannot be read.
    /// </summary>
    /// <remarks>
    /// Parsed with <see cref="SqlConnectionStringBuilder"/> rather than by hand: the key has more
    /// than one accepted spelling (<c>Database</c>, <c>Initial Catalog</c>, in any case), and a
    /// guard that missed one would wave the command through against a database it never compared.
    /// A spelling the driver does not recognise -- <c>InitialCatalog</c>, without the space -- is
    /// ignored rather than rejected by the builder, so it reads as "no catalogue" and refuses.
    /// Both of those outcomes are the safe direction, which is the point: this returns null
    /// whenever it cannot establish the target, never a guess.
    /// </remarks>
    public static string? CatalogueOf(string? connectionString)
    {
        if (string.IsNullOrWhiteSpace(connectionString)) return null;

        try
        {
            var catalogue = new SqlConnectionStringBuilder(connectionString).InitialCatalog?.Trim();
            return string.IsNullOrEmpty(catalogue) ? null : catalogue;
        }
        catch (ArgumentException)
        {
            // Not a connection string this driver understands. Unreadable is a refusal, not a pass.
            return null;
        }
    }

    /// <summary>
    /// Null when the command may proceed; otherwise the exit code it should stop with.
    /// </summary>
    /// <remarks>
    /// 2 throughout, matching <see cref="LocalOnlyCommands"/>: "you have not established this is
    /// safe" is a usage problem, and 1 is reserved for the command having run and failed.
    /// </remarks>
    public static int? Refuse(string[] args, string? connectionString)
    {
        var expected = ExpectedCatalogue(args);
        if (expected is null)
        {
            Console.Error.WriteLine(
                "REFUSED: 'finalise-deletions' deletes accounts, so it will not run against an unnamed database.");
            Console.Error.WriteLine($"Pass {ExpectFlag} <catalogue> naming the database you intend.");
            return 2;
        }

        var actual = CatalogueOf(connectionString);
        if (actual is null)
        {
            Console.Error.WriteLine(
                "REFUSED: the connection string names no catalogue, so the target cannot be established.");
            return 2;
        }

        if (!string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase))
        {
            /* Both names are printed because this is the message somebody reads at 3am while a
               scheduled job is failing, and "it did not match" without saying what would be
               useless. Neither is a secret: a catalogue name is not a credential, and the rest of
               the connection string is never echoed. */
            Console.Error.WriteLine(
                $"REFUSED: expected catalogue '{expected}' but the connection string points at '{actual}'.");
            return 2;
        }

        Console.WriteLine($"Target verified: catalogue '{actual}'.");
        return null;
    }
}
