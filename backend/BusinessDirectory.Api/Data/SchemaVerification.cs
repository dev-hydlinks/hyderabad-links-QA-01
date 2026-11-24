using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Data;

/// <summary>What <see cref="SchemaVerification.Compare"/> concluded.</summary>
public enum SchemaVerdict
{
    /// <summary>Every migration the build requires is recorded as applied.</summary>
    Satisfied,

    /// <summary>The journal was read, and at least one required migration is not in it.</summary>
    Missing,

    /// <summary>
    /// It could not be established either way. Treated as a failure everywhere, because "I could
    /// not tell" and "it is fine" are the two answers a deployment gate must never confuse.
    /// </summary>
    CannotTell,
}

/// <param name="Missing">
/// The required scripts absent from the journal; empty unless the verdict is
/// <see cref="SchemaVerdict.Missing"/>.
/// </param>
public sealed record SchemaVerificationResult(SchemaVerdict Verdict, IReadOnlyList<string> Missing, string Explanation)
{
    /// <summary>0 satisfied, 1 a required migration is missing, 2 could not tell.</summary>
    public int ExitCode => Verdict switch
    {
        SchemaVerdict.Satisfied => 0,
        SchemaVerdict.Missing => 1,
        _ => 2,
    };
}

/// <summary>
/// Verification, which is not execution.
///
/// <para>
///   dotnet run --project backend/BusinessDirectory.Api -- db-verify
/// </para>
///
/// <para>
/// <c>migrate</c> reports what it applied. This reports whether the schema this build needs is
/// present -- whoever applied it, and however long ago. That difference is the point: a migration
/// step that was skipped, or that ran and declined to apply a destructive script, has said nothing
/// about the state of the database. Only <c>dbo.SchemaVersions</c> has.
/// </para>
///
/// <para>
/// It is read-only: it reads one table and the names of the files in
/// <c>database/sqlserver/migrations</c>, and writes nothing anywhere. It prints the catalogue but
/// never the server, the login or the password -- the same discipline as
/// <c>scripts/check-db-target.mjs</c>, and for the same reason, which is that this output goes into
/// a CI log.
/// </para>
///
/// <para>
/// <b>Fail closed.</b> Anything that leaves the answer unknown -- no connection string, no journal
/// table, a migration filename with no readable version, a SQL error -- is
/// <see cref="SchemaVerdict.CannotTell"/> and exit 2, never a pass.
/// </para>
/// </summary>
public static class SchemaVerification
{
    private const string JournalSchema = "dbo";
    private const string JournalTable = "SchemaVersions";

    /// <summary>
    /// The migration filename shape, matching <c>FILE_PATTERN</c> in
    /// <c>scripts/check-migrations.mjs</c>. A name that does not match cannot be placed relative to
    /// the declared minimum, so it causes a refusal rather than being skipped.
    /// </summary>
    public static readonly Regex MigrationFileName =
        new(@"^S(\d{4})__[a-z0-9_]+(\.notx)?\.sql$", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>
    /// The decision, with no database and no file system in it, so it can be tested directly.
    /// </summary>
    /// <param name="appliedScriptNames">
    /// The <c>ScriptName</c> values in the journal. <b>Null means there is no journal table</b>,
    /// which is not the same as an empty one: an empty journal says "nothing has been applied", and
    /// a missing journal says "this database is not managed by DbUp and I cannot answer".
    /// </param>
    /// <param name="migrationFileNames">Bare filenames from the migrations folder.</param>
    /// <param name="minimumVersion">Normally <see cref="SchemaContract.MinimumSchemaVersion"/>.</param>
    public static SchemaVerificationResult Compare(
        IReadOnlyCollection<string>? appliedScriptNames,
        IEnumerable<string> migrationFileNames,
        int minimumVersion)
    {
        if (appliedScriptNames is null)
        {
            return new SchemaVerificationResult(
                SchemaVerdict.CannotTell,
                [],
                $"There is no [{JournalSchema}].[{JournalTable}] in this database, so nothing records what has been "
                + "applied. A database with no journal is not evidence either way -- see db-baseline, which adopts "
                + "a database whose schema was applied outside DbUp.");
        }

        var required = new List<string>();
        var versions = new HashSet<int>();
        foreach (var file in migrationFileNames.OrderBy(name => name, StringComparer.Ordinal))
        {
            var match = MigrationFileName.Match(file);
            if (!match.Success)
            {
                /* Refusing rather than ignoring. A file whose version cannot be read might be below
                   the minimum and therefore required, and skipping it would turn an unreadable name
                   into a pass. check-migrations.mjs rejects these in CI, so this should be
                   unreachable -- which is exactly why it must not be a silent skip if it happens. */
                return new SchemaVerificationResult(
                    SchemaVerdict.CannotTell,
                    [],
                    $"{file} is in the migrations folder but is not named S####__name.sql, so there is no way to "
                    + "tell whether this build requires it. Fix the name (see scripts/check-migrations.mjs).");
            }

            var version = int.Parse(match.Groups[1].Value);
            versions.Add(version);

            if (version <= minimumVersion)
            {
                required.Add(file);
            }
        }

        /*
         * The declared minimum has to name a migration that is actually here.
         *
         * This was `required.Count == 0`, which missed the case that matters. A minimum of 99
         * against this folder puts every file in the required set, so a fully applied database
         * produced an empty missing set and verified as ready for a schema version that nothing
         * provides. Asking whether the minimum itself is present subsumes the old check -- nothing
         * at or below the minimum also means nothing *at* it -- and makes the message below true as
         * written. SchemaContractTests catches this at build time as well; a deployment gate should
         * not be relying on another layer having caught it.
         */
        if (!versions.Contains(minimumVersion))
        {
            return new SchemaVerificationResult(
                SchemaVerdict.CannotTell,
                [],
                $"The build requires schema version {minimumVersion}, but no migration carries that number. "
                + "Either this is not the migrations folder the build was written against, or the declared "
                + "minimum names a migration that does not exist.");
        }

        /* Exact names, case-insensitively: DbUp journals the bare filename, and SQL Server
           collations are usually case-insensitive, so two spellings of one script name are one
           script. Journal rows matching no required name -- a migration above the minimum, or a row
           left by something else -- are simply never consulted. They cannot mask a missing script,
           because membership is tested from the required side. */
        var applied = new HashSet<string>(appliedScriptNames, StringComparer.OrdinalIgnoreCase);
        var missing = required.Where(name => !applied.Contains(name)).ToList();

        if (missing.Count > 0)
        {
            return new SchemaVerificationResult(
                SchemaVerdict.Missing,
                missing,
                $"{missing.Count} of the {required.Count} migration(s) this build requires (schema version "
                + $"{minimumVersion} or below) are not recorded as applied.");
        }

        return new SchemaVerificationResult(
            SchemaVerdict.Satisfied,
            [],
            $"All {required.Count} migration(s) up to schema version {minimumVersion} are recorded as applied.");
    }

    /// <summary>The command. Resolves the same configuration keys <c>migrate</c> does.</summary>
    public static int Run(IConfiguration configuration, string contentRoot)
    {
        var migrationsPath = configuration["Database:MigrationsPath"]
            ?? MigrationRunner.FindDirectory(contentRoot, "database", "sqlserver", "migrations");

        return Run(configuration.GetConnectionString("Default"), migrationsPath, SchemaContract.MinimumSchemaVersion);
    }

    /// <summary>
    /// The command with its inputs passed in rather than resolved, so the refusals that happen
    /// before any connection is opened can be tested without a database.
    ///
    /// <para>
    /// The order of the checks below is deliberate: everything decidable without the network is
    /// decided first, so a misconfigured run fails without touching a server.
    /// </para>
    /// </summary>
    public static int Run(string? connectionString, string? migrationsPath, int minimumVersion)
    {
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            Console.Error.WriteLine("No connection string. Set ConnectionStrings:Default (environment variable ConnectionStrings__Default).");
            Console.Error.WriteLine("Nothing was checked, so the schema cannot be called ready.");
            return 2;
        }

        if (migrationsPath is null || !Directory.Exists(migrationsPath))
        {
            Console.Error.WriteLine("Migrations folder not found. Set Database:MigrationsPath.");
            Console.Error.WriteLine("Without it there is no list of what this build requires.");
            return 2;
        }

        string catalogue;
        try
        {
            /* The catalogue only. Naming the server here would put the production host into a CI
               log, which is the disclosure check-db-target.mjs goes out of its way to avoid. */
            catalogue = new SqlConnectionStringBuilder(connectionString).InitialCatalog;
        }
        catch (ArgumentException error)
        {
            Console.Error.WriteLine($"The connection string could not be read ({error.GetType().Name}).");
            return 2;
        }

        Console.WriteLine($"Catalogue:       {(string.IsNullOrEmpty(catalogue) ? "(none named)" : catalogue)}");
        Console.WriteLine($"Build requires:  schema version {minimumVersion}, and every migration below it");

        IReadOnlyCollection<string>? applied;
        try
        {
            applied = ReadJournal(connectionString);
        }
        catch (Exception error) when (error is SqlException or InvalidOperationException)
        {
            Console.Error.WriteLine($"The journal could not be read ({error.GetType().Name}: {error.Message}).");
            Console.Error.WriteLine("Nothing was established, so this is a refusal rather than a pass.");
            return 2;
        }

        var files = Directory.GetFiles(migrationsPath, "*.sql").Select(Path.GetFileName).OfType<string>();
        var result = Compare(applied, files, minimumVersion);

        Console.WriteLine($"Journal holds:   {(applied is null ? "no journal table" : applied.Count + " script(s)")}");
        Console.WriteLine();

        switch (result.Verdict)
        {
            case SchemaVerdict.Satisfied:
                Console.WriteLine($"schema: OK - {result.Explanation}");
                break;

            case SchemaVerdict.Missing:
                Console.Error.WriteLine($"schema: NOT READY - {result.Explanation}");
                Console.Error.WriteLine();
                foreach (var name in result.Missing)
                {
                    Console.Error.WriteLine($"  missing  {name}");
                }
                Console.Error.WriteLine();
                Console.Error.WriteLine("Apply them before this build is deployed. See \"Applying a migration by hand\" in docs/deployment.md.");
                break;

            default:
                Console.Error.WriteLine($"schema: CANNOT TELL - {result.Explanation}");
                break;
        }

        return result.ExitCode;
    }

    /// <summary>
    /// The journal's <c>ScriptName</c> values, or null when the table does not exist. One
    /// connection, two SELECTs, no writes.
    /// </summary>
    private static IReadOnlyCollection<string>? ReadJournal(string connectionString)
    {
        using var connection = new SqlConnection(connectionString);
        connection.Open();

        using var exists = connection.CreateCommand();
        exists.CommandText = $"SELECT CASE WHEN OBJECT_ID(@journal, 'U') IS NULL THEN 0 ELSE 1 END;";
        exists.Parameters.AddWithValue("journal", $"{JournalSchema}.{JournalTable}");
        if (Convert.ToInt32(exists.ExecuteScalar()) == 0)
        {
            return null;
        }

        using var read = connection.CreateCommand();
        read.CommandText = $"SELECT [ScriptName] FROM [{JournalSchema}].[{JournalTable}];";

        var names = new List<string>();
        using var reader = read.ExecuteReader();
        while (reader.Read())
        {
            if (!reader.IsDBNull(0))
            {
                names.Add(reader.GetString(0));
            }
        }

        return names;
    }
}
