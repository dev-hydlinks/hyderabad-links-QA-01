using BusinessDirectory.Api.Listings;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Data;

/// <summary>
/// Two read-only reports about the city-first URL scheme, for use before and after S0038.
///
/// <code>
///   dotnet run --project backend/BusinessDirectory.Api -- slug-collisions
///   dotnet run --project backend/BusinessDirectory.Api -- url-map
/// </code>
///
/// <para>
/// <b>SELECT only.</b> Neither command opens a transaction, writes a row, or calls anything that
/// could. They exist precisely so the migration can be judged before it is run: <c>S0038</c> will
/// refuse to apply if a locality and a category share a slug, and finding that out from a report
/// is better than finding it out from a failed migration halfway through a deployment.
/// </para>
///
/// <para>
/// <b>Why the two are separate.</b> <c>slug-collisions</c> answers "can the registry be built?" and
/// is the pre-migration gate. <c>url-map</c> answers "does every old address still lead somewhere,
/// and to the right place?" and is the post-migration proof — it builds both the old and the new
/// path for every row from the same data, which is what makes the cutover redirect provable rather
/// than merely asserted.
/// </para>
/// </summary>
public static class UrlReports
{
    /// <summary>
    /// Every slug that two different things would claim in the same scope.
    ///
    /// <para>
    /// <c>dbo.url_slugs</c> has <c>PRIMARY KEY (scope, slug)</c>, so a collision is a row the
    /// migration's backfill cannot insert. There are three kinds, and all three are reported
    /// separately because the fix differs: a locality against a category (rename one, and the
    /// locality is usually the one to rename, since taxonomy slugs are in more inbound links), two
    /// cities against each other, and a taxonomy slug against a reserved first segment.
    /// </para>
    /// </summary>
    public static int SlugCollisions(IConfiguration configuration)
    {
        var connectionString = configuration.GetConnectionString("Default");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            Console.Error.WriteLine("No ConnectionStrings:Default is configured.");
            return 1;
        }

        Console.WriteLine($"Reading {Describe(connectionString)}. Nothing is written.");
        Console.WriteLine();

        using var connection = new SqlConnection(connectionString);
        try
        {
            connection.Open();
        }
        catch (SqlException error)
        {
            // The message, never the connection string: it carries the password.
            Console.Error.WriteLine($"Could not connect: {error.Message}");
            return 2;
        }

        /* Whether the table is already there, said first.
           DbUp runs each script in one transaction, so a failed S0038 leaves nothing behind and the
           answer should be "not yet". Printing it rather than assuming it is the point: after a
           migration has failed once, "did any of it stick?" is the first question, and a report
           that cannot answer it sends somebody to a SQL prompt. */
        using (var exists = new SqlCommand(
            "SELECT CASE WHEN OBJECT_ID('dbo.url_slugs', 'U') IS NULL THEN 0 ELSE 1 END", connection))
        {
            Console.WriteLine((int)exists.ExecuteScalar()! == 1
                ? "dbo.url_slugs already exists: S0038 is applied, or a run of it was left behind."
                : "dbo.url_slugs does not exist yet, so S0038 has not been applied.");
            Console.WriteLine();
        }

        var problems = 0;

        problems += Report(
            connection,
            "a locality and a taxonomy row claiming the same slug, in the same city",
            @"SELECT ci.slug AS city, lo.slug AS slug, c.name AS category, lo.name AS locality
              FROM dbo.localities lo
              JOIN dbo.cities ci ON ci.id = lo.city_id
              JOIN dbo.categories c ON c.slug = lo.slug
              WHERE lo.is_active = 1 AND ci.is_active = 1 AND c.is_active = 1
              ORDER BY ci.slug, lo.slug",
            "Rename one of the two. `/{city}/{slug}` is one page and these are two things.");

        problems += Report(
            connection,
            "two cities claiming the same slug",
            @"SELECT slug, COUNT(*) AS cities
              FROM dbo.cities WHERE is_active = 1
              GROUP BY slug HAVING COUNT(*) > 1
              ORDER BY slug",
            "A city slug is the first path segment, so two of them is one unreachable city.");

        problems += Report(
            connection,
            "two localities in one city claiming the same slug",
            @"SELECT ci.slug AS city, lo.slug, COUNT(*) AS localities
              FROM dbo.localities lo
              JOIN dbo.cities ci ON ci.id = lo.city_id
              WHERE lo.is_active = 1 AND ci.is_active = 1
              GROUP BY ci.slug, lo.slug HAVING COUNT(*) > 1
              ORDER BY ci.slug, lo.slug",
            "Only one of them can have the page; the resolver answers 404 rather than guessing (D72).");

        /* The reserved words are a C# array, not a table, so they are passed in rather than joined
           to. One parameter per word: a comma-joined string would be an injection shaped exactly
           like the thing this project forbids, and there are 23 of them. */
        problems += ReportReserved(connection, "cities", "a city");
        problems += ReportReserved(connection, "localities", "a locality");
        problems += ReportReserved(connection, "categories", "a taxonomy row");

        /* The format rule, which this report did not check and should have.
           On 2026-12-05 it answered "no collisions" and S0038 then failed on
           `url_slugs_slug_format` for three of its four backfills -- so the report said the
           migration could be applied and it could not. A pre-migration gate that checks only some
           of what the migration refuses is worse than none: it converts a readable report into a
           failed deployment. */
        problems += ReportFormat(connection, "cities", "a city");
        problems += ReportFormat(connection, "localities", "a locality");
        problems += ReportFormat(connection, "categories", "a taxonomy row");

        Console.WriteLine();
        if (problems == 0)
        {
            Console.WriteLine("No collisions and no malformed slugs. S0038's backfill has nothing to refuse.");
            return 0;
        }

        Console.WriteLine($"{problems} problem group(s) found. S0038 will refuse to apply until each is resolved.");
        return 1;
    }

    /// <summary>
    /// Every address that changed, old path to new, for every active listing, locality and
    /// taxonomy row.
    ///
    /// <para>
    /// Both paths come from <see cref="PublicUrl"/> — the same builders the API and the sitemap
    /// use — so this is not a second description of the scheme. The old path is built by
    /// <c>PublicUrl.Legacy</c>, which exists for this.
    /// </para>
    ///
    /// <para>
    /// <b>What it proves and what it does not.</b> It proves the mapping is total: every row has an
    /// old address and exactly one new one. It does not prove the website answers 308 for each —
    /// that needs a running site, and <c>UrlResolverTests</c> is where the hop count is held
    /// instead.
    /// </para>
    /// </summary>
    public static int UrlMap(IConfiguration configuration)
    {
        var connectionString = configuration.GetConnectionString("Default");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            Console.Error.WriteLine("No ConnectionStrings:Default is configured.");
            return 1;
        }

        Console.WriteLine($"Reading {Describe(connectionString)}. Nothing is written.");
        Console.WriteLine();
        Console.WriteLine("kind\told\tnew");

        using var connection = new SqlConnection(connectionString);
        try
        {
            connection.Open();
        }
        catch (SqlException error)
        {
            Console.Error.WriteLine($"Could not connect: {error.Message}");
            return 2;
        }

        var rows = 0;
        var unmapped = 0;

        // Taxonomy. A segment and a category were both `/{slug}`; a subcategory was
        // `/{parent}/{slug}`. All three are `/{city}/{slug}` now.
        using (var command = new SqlCommand(
            @"SELECT c.level, c.slug, p.slug AS parent_slug,
                     (SELECT TOP (1) ci.slug FROM dbo.cities ci WHERE ci.is_active = 1 ORDER BY ci.id) AS city
              FROM dbo.categories c
              LEFT JOIN dbo.categories p ON p.id = c.parent_id
              WHERE c.is_active = 1
              ORDER BY c.level, c.slug", connection))
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
            {
                var level = reader.GetInt16(0);
                var slug = reader.GetString(1);
                var parent = reader.IsDBNull(2) ? null : reader.GetString(2);
                var city = reader.IsDBNull(3) ? null : reader.GetString(3);
                if (city is null)
                {
                    unmapped++;
                    continue;
                }

                var old = level == CategoryTree.SubcategoryLevel && parent is not null
                    ? PublicUrl.Legacy.ForCategory(parent, slug)
                    : PublicUrl.Legacy.ForTopCategory(slug);

                Console.WriteLine($"taxonomy\t{old}\t{PublicUrl.ForCityCategory(city, slug)}");
                rows++;
            }
        }

        // Localities: /areas/{slug} became /{city}/{slug}.
        using (var command = new SqlCommand(
            @"SELECT ci.slug, lo.slug
              FROM dbo.localities lo
              JOIN dbo.cities ci ON ci.id = lo.city_id
              WHERE lo.is_active = 1 AND ci.is_active = 1
              ORDER BY ci.slug, lo.slug", connection))
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
            {
                var city = reader.GetString(0);
                var locality = reader.GetString(1);
                Console.WriteLine(
                    $"locality\t{PublicUrl.Legacy.ForArea(locality)}\t{PublicUrl.ForLocality(city, locality)}");
                rows++;
            }
        }

        /* Listings. The old path needed the primary category's *parent*, which is why this joins
           one level further up than anything else here. A listing with no primary category had no
           public page before and has none now, so it is counted as unmapped rather than given a
           half-built path. */
        using (var command = new SqlCommand(
            @"SELECT li.slug, ci.slug AS city, lo.slug AS locality, pc.slug AS category, pp.slug AS parent
              FROM dbo.listings li
              JOIN dbo.localities lo ON lo.id = li.locality_id
              JOIN dbo.cities ci ON ci.id = lo.city_id
              LEFT JOIN dbo.listing_categories lc ON lc.listing_id = li.id AND lc.is_primary = 1
              LEFT JOIN dbo.categories pc ON pc.id = lc.category_id
              LEFT JOIN dbo.categories pp ON pp.id = pc.parent_id
              WHERE li.status = 'active'
              ORDER BY ci.slug, lo.slug, li.slug", connection))
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
            {
                var slug = reader.GetString(0);
                var city = reader.GetString(1);
                var locality = reader.GetString(2);
                var category = reader.IsDBNull(3) ? null : reader.GetString(3);
                var parent = reader.IsDBNull(4) ? null : reader.GetString(4);

                var now = PublicUrl.ForListing(city, locality, category, slug);
                var old = PublicUrl.Legacy.ForListing(parent, category, slug);
                var cityFirst = PublicUrl.Legacy.ForCityListing(city, locality, category, slug);
                if (now is null || old is null || cityFirst is null)
                {
                    Console.WriteLine($"listing\t(none)\t(none)\t{slug} has no primary category");
                    unmapped++;
                    continue;
                }

                /* Two old addresses per listing, both of which have to reach the new one in one
                   hop: the pre-city `/{parent}/{category}/{business}` and the city-first
                   `/{city}/{area}/{category}/{business}` this directory published between the D61
                   and D82 cutovers. The second is the one in the index, so leaving it out of the
                   map would be checking the migration nobody is relying on. */
                Console.WriteLine($"listing\t{old}\t{now}");
                Console.WriteLine($"listing\t{cityFirst}\t{now}");
                rows += 2;
            }
        }

        Console.WriteLine();
        Console.WriteLine($"{rows} address(es) mapped, {unmapped} with no public page before or after.");
        return 0;
    }

    /// <summary>
    /// Prints a query's rows under a heading, and returns 1 when there were any.
    ///
    /// <para>
    /// Columns are read by name-free ordinal and printed tab-separated, because the point is to be
    /// read by a person and pasted into a message, not parsed.
    /// </para>
    /// </summary>
    private static int Report(SqlConnection connection, string what, string sql, string advice)
    {
        using var command = new SqlCommand(sql, connection);
        using var reader = command.ExecuteReader();

        var header = false;
        var found = 0;
        while (reader.Read())
        {
            if (!header)
            {
                Console.WriteLine($"-- {what}");
                Console.WriteLine("   " + advice);
                header = true;
            }
            var values = new object[reader.FieldCount];
            reader.GetValues(values);
            Console.WriteLine("   " + string.Join("\t", values.Select(v => v?.ToString() ?? "")));
            found++;
        }

        if (found > 0)
        {
            Console.WriteLine();
        }
        return found > 0 ? 1 : 0;
    }

    /// <summary>
    /// A slug <c>url_slugs_slug_format</c> would refuse, with enough detail to see why.
    ///
    /// <para>
    /// The predicate is <c>S0038</c>'s CHECK, copied rather than approximated — an "almost the
    /// same" rule here is how this report came to pass a database the migration then refused. It is
    /// deliberately stricter than it looks: the character class is compared over
    /// <c>Latin1_General_BIN2</c>, because the database's own collation is case-insensitive and
    /// would otherwise accept <c>Abids</c>. <b>The hyphen is first in that class on purpose</b> —
    /// see the comment on the constraint in S0038 for what happens when it is last.
    /// </para>
    ///
    /// <para>
    /// Each offender is printed with a hex dump of its bytes and both its lengths. Without those,
    /// <c>'abids '</c> and <c>'abids'</c> are the same line on a terminal, and so are a hyphen and
    /// an en dash — and trailing whitespace is invisible to <c>LEN</c>, which ignores it, while
    /// <c>DATALENGTH</c> counts it.
    /// </para>
    /// </summary>
    private static int ReportFormat(SqlConnection connection, string table, string what)
    {
        using var command = new SqlCommand(
            $@"SELECT slug,
                      CASE
                        WHEN LEN(slug) = 0 THEN 'empty'
                        WHEN slug COLLATE Latin1_General_BIN2 LIKE '%[^-a-z0-9._]%'
                             THEN 'has a character outside a-z 0-9 . _ -'
                        WHEN slug LIKE '-%' THEN 'starts with a hyphen'
                        WHEN slug LIKE '%-' THEN 'ends with a hyphen'
                        ELSE 'contains a double hyphen'
                      END AS reason,
                      CONVERT(varchar(400), CONVERT(varbinary(200), slug), 2) AS bytes,
                      LEN(slug) AS len, DATALENGTH(slug) AS datalength
               FROM dbo.{table}
               WHERE is_active = 1
                 AND NOT (
                     LEN(slug) > 0
                     AND slug COLLATE Latin1_General_BIN2 NOT LIKE '%[^-a-z0-9._]%'
                     AND slug NOT LIKE '-%' AND slug NOT LIKE '%-' AND slug NOT LIKE '%--%')
               ORDER BY slug",
            connection);

        using var reader = command.ExecuteReader();
        var found = 0;
        while (reader.Read())
        {
            if (found == 0)
            {
                Console.WriteLine($"-- {what} with a slug S0038's format rule refuses");
                Console.WriteLine("   slug / reason / bytes (hex) / LEN / DATALENGTH");
            }
            Console.WriteLine(
                $"   {reader.GetString(0)}\t{reader.GetString(1)}\t{reader.GetString(2)}"
                + $"\t{reader.GetInt32(3)}\t{reader.GetInt32(4)}");
            found++;
        }

        if (found > 0)
        {
            Console.WriteLine($"   ({found} row(s) in dbo.{table})");
            Console.WriteLine();
        }
        return found > 0 ? 1 : 0;
    }

    /// <summary>A slug equal to a route the website already serves, which no page can be reached at.</summary>
    private static int ReportReserved(SqlConnection connection, string table, string what)
    {
        var placeholders = string.Join(", ", UrlSlugs.ReservedFirstSegments.Select((_, i) => $"@w{i}"));
        using var command = new SqlCommand(
            $"SELECT slug FROM dbo.{table} WHERE is_active = 1 AND slug IN ({placeholders}) ORDER BY slug",
            connection);
        for (var i = 0; i < UrlSlugs.ReservedFirstSegments.Length; i++)
        {
            command.Parameters.AddWithValue($"w{i}", UrlSlugs.ReservedFirstSegments[i]);
        }

        using var reader = command.ExecuteReader();
        var found = 0;
        while (reader.Read())
        {
            if (found == 0)
            {
                Console.WriteLine($"-- {what} slugged as a word the website already routes");
                Console.WriteLine("   Next.js prefers a static route, so this page is unreachable. Rename it.");
            }
            Console.WriteLine($"   {reader.GetString(0)}");
            found++;
        }

        if (found > 0)
        {
            Console.WriteLine();
        }
        return found > 0 ? 1 : 0;
    }

    /// <summary>Server and catalogue only. Never the connection string: it carries the password.</summary>
    private static string Describe(string connectionString)
    {
        try
        {
            var builder = new SqlConnectionStringBuilder(connectionString);
            return $"{builder.DataSource}/{builder.InitialCatalog}";
        }
        catch (ArgumentException)
        {
            return "the configured database";
        }
    }
}
