using BusinessDirectory.Api.Listings;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Data;

/// <summary>
/// Finds, and on request corrects, listings whose public address does not say what the business is
/// called.
///
/// <code>
///   npm run db:reslug           -- report only, SELECT only
///   npm run db:reslug -- --apply
/// </code>
///
/// <para>
/// <b>The defect this exists for.</b> A listing in this directory is called "Rithik automotives"
/// and its address was <c>/hyderabad/nacharam/car-repair-and-service/new-94-218565486</c>. The
/// slug is minted from the business name when the listing is created, and
/// <c>ListingWriter.RenameByStaffAsync</c> is the only thing that ever moves it again — by
/// design, because an owner correcting their own spelling must not break the link they have
/// printed on a board (decision D63). The consequence nobody had covered: a listing created under
/// a provisional name keeps that provisional slug for ever, and <b>nothing reported it</b>. This
/// is that report.
/// </para>
///
/// <para>
/// <b>The cause is now fixed, and this is still worth having.</b> Correcting "Rithik automotives"
/// with <c>--apply</c> left the cause in place, so a second listing arrived at
/// <c>/event-organisers/beeramguda/new-97-219347101</c> and had to be corrected the same way.
/// <c>StagedListings.ClearPlaceholderAsync</c> now mints the slug from the business name at the
/// first save, so a placeholder slug cannot escape again. What is left for this command is the
/// case it cannot cover — a business renamed after creation, which is a judgement call rather
/// than a defect — and the job of proving the invariant still holds against real rows. It reports
/// drafts and queued listings as well as active ones, so a wrong address is found before it is
/// indexed rather than after.
/// </para>
///
/// <para>
/// <b>Why a command and not a migration.</b> The correct slug is whatever
/// <see cref="SlugGenerator.FromName"/> says it is, including transliteration out of Telugu and
/// Devanagari and a cut at a word boundary. Re-implementing that in T-SQL would be a second
/// definition of the one string the whole scheme is built on, and the two would drift — which is
/// the mistake <c>PublicUrl.cs</c> and <c>IndexEligibility.cs</c> both exist to undo. So the
/// command calls the real generator.
/// </para>
///
/// <para>
/// <b>What --apply does, and what it refuses.</b> For each listing it records the current slug in
/// <c>dbo.slug_history</c> against the listing's own id and then updates
/// <c>dbo.listings.slug</c> — the same two steps, in the same order, that
/// <c>RenameByStaffAsync</c> takes, so the old address keeps working as a one-hop 308 through the
/// path every other rename uses. Each listing is its own transaction, so one refusal neither
/// undoes the listings already done nor leaves one half finished. It takes the new slug from
/// <see cref="SlugGenerator.NextFree"/> over the live <i>and</i> retired slugs, so it can never
/// hand a new business a word that used to lead somewhere else.
/// </para>
///
/// <para>
/// It is not a bulk rename: it only ever changes a slug that disagrees with the name it is
/// supposed to be derived from. A listing whose slug is <c>sri-krishna-2</c> because another
/// "Sri Krishna" got there first is left exactly as it is — the disambiguating suffix is the
/// right answer, and the report says so rather than reporting it as a fault.
/// </para>
/// </summary>
public static class SlugRepair
{
    /// <summary>One listing whose slug does not match its name.</summary>
    /// <param name="Suffixed">
    /// True when the current slug is the derived slug plus a <c>-2</c>-style suffix, which is
    /// correct disambiguation rather than a defect. Reported, never changed.
    /// </param>
    /// <param name="Generated">
    /// True when the current slug is one the API minted for a row with no name yet — an escaped
    /// placeholder, which is a different fault from a name that changed after creation and is
    /// reported as such. It never decides whether the slug is rewritten; see
    /// <see cref="SlugGenerator.LooksGenerated"/>.
    /// </param>
    private sealed record Mismatch(
        long Id, string Name, string Status, string CurrentSlug, string DerivedSlug,
        bool Suffixed, bool Generated);

    public static int Run(IConfiguration configuration, string[] args)
    {
        var connectionString = configuration.GetConnectionString("Default");
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            Console.Error.WriteLine("ConnectionStrings:Default is not set.");
            return 1;
        }

        var apply = args.Contains("--apply");

        using var connection = new SqlConnection(connectionString);
        connection.Open();

        // Server and catalogue, never the connection string: it carries the password. The same
        // line every other command here prints, for the same reason -- it is as easy to point this
        // at the wrong database as at the right one.
        Console.WriteLine($"Database: {Describe(connectionString)}");
        Console.WriteLine(apply
            ? "Mode: --apply. Slugs will be rewritten and the old ones recorded."
            : "Mode: report only. Nothing will be written. Pass --apply to correct them.");
        Console.WriteLine();

        var mismatches = Find(connection);
        if (mismatches.Count == 0)
        {
            Console.WriteLine(
                "Every listing's slug matches its business name (drafts and queued listings "
                + "included).");
            return 0;
        }

        var correctable = mismatches.Where(m => !m.Suffixed).ToList();
        var suffixed = mismatches.Where(m => m.Suffixed).ToList();

        if (suffixed.Count > 0)
        {
            Console.WriteLine(
                $"{suffixed.Count} listing(s) carry a disambiguating suffix, which is correct and "
                + "is left alone:");
            foreach (var m in suffixed)
            {
                Console.WriteLine($"  #{m.Id}  [{m.Status}]  {m.CurrentSlug}   ({m.Name})");
            }
            Console.WriteLine();
        }

        if (correctable.Count == 0)
        {
            Console.WriteLine("Nothing to correct.");
            return 0;
        }

        /* Split by fault, not just listed. An escaped placeholder and a name that changed after
           creation both show up as "slug does not match name", but they mean different things: the
           first is an address that was never anybody's choice and should simply be corrected, the
           second is a judgement call about whether the business really is called that now. Staff
           reading one undifferentiated list cannot tell which is which. */
        var escaped = correctable.Where(m => m.Generated).ToList();
        var renamed = correctable.Where(m => !m.Generated).ToList();

        if (escaped.Count > 0)
        {
            Console.WriteLine(
                $"{escaped.Count} listing(s) still carry the placeholder slug they were created "
                + "with, which is a defect in the address itself:");
            foreach (var m in escaped)
            {
                Console.WriteLine(
                    $"  #{m.Id}  [{m.Status}]  {m.CurrentSlug}  ->  {m.DerivedSlug}   ({m.Name})");
            }
            Console.WriteLine();
        }

        if (renamed.Count > 0)
        {
            Console.WriteLine(
                $"{renamed.Count} listing(s) have a slug their current name does not produce, "
                + "which usually means the business was renamed after it was created:");
            foreach (var m in renamed)
            {
                Console.WriteLine(
                    $"  #{m.Id}  [{m.Status}]  {m.CurrentSlug}  ->  {m.DerivedSlug}   ({m.Name})");
            }
            Console.WriteLine();
        }

        if (!apply)
        {
            Console.WriteLine(
                "Report only. Re-run with --apply to rewrite these, recording each old slug so the "
                + "existing address keeps working as a permanent redirect.");
            return 0;
        }

        var changed = 0;
        foreach (var m in correctable)
        {
            if (Correct(connection, m))
            {
                changed += 1;
            }
        }

        Console.WriteLine();
        Console.WriteLine($"Corrected {changed} of {correctable.Count}.");
        Console.WriteLine(
            "Each old address now redirects through dbo.slug_history. Expire the website's caches "
            + "(the `taxonomy` tag) or wait 300 seconds for the new addresses to be served.");
        return changed == correctable.Count ? 0 : 1;
    }

    /// <summary>
    /// Every active listing whose slug is not the slug its name produces.
    ///
    /// <para>
    /// The comparison is done here rather than in SQL because the derivation is
    /// <see cref="SlugGenerator.FromName"/> and that is the only definition of it. Reading every
    /// active listing's id, name and slug to do so is a few thousand short rows on the largest
    /// database this directory will have for years.
    /// </para>
    /// </summary>
    private static List<Mismatch> Find(SqlConnection connection)
    {
        var found = new List<Mismatch>();

        using var command = new SqlCommand(
            /* Every listing that is, or could still become, a public page -- not only the active
               ones.

               It read `status = 'active'` and that is how this came back. A listing whose slug is
               wrong is almost always wrong from the moment it is created, which is while it is a
               `draft`; by the time it is `active` the bad address is already indexed and already
               shared, so an active-only report can only ever find the fault too late. Reporting
               the draft and the queued listing as well is what turns this from a clean-up into a
               check that can be run before a release.

               Two exclusions, both because the row has no public address and its slug is a
               deliberate stand-in:
                 - `is_placeholder = 1`  -- an owner pressed Add and has typed nothing yet. Its
                   `new-...` slug is correct for as long as there is no name, and
                   `ClearPlaceholderAsync` replaces it at the first save.
                 - `staged_for_listing_id IS NOT NULL` -- a shadow copy of a live listing held
                   while an edit is in review. Its `staged-...` slug is never published and is
                   never copied back.

               `archived` is excluded as well: it is off the site for good, so its address is not
               worth moving, and an abandoned stub would otherwise sit in this report for ever. */
            @"SELECT li.id, li.name, li.status, li.slug
              FROM dbo.listings li
              WHERE li.staged_for_listing_id IS NULL
                AND li.is_placeholder = 0
                AND li.status <> 'archived'
              ORDER BY li.id", connection);
        using var reader = command.ExecuteReader();
        while (reader.Read())
        {
            var id = reader.GetInt64(0);
            var name = reader.GetString(1);
            var status = reader.GetString(2);
            var slug = reader.GetString(3);
            var derived = SlugGenerator.FromName(name);

            if (string.Equals(slug, derived, StringComparison.Ordinal))
            {
                continue;
            }

            /* `sri-krishna-2` against a derived `sri-krishna` is `NextFree` doing its job: another
               business of that name holds the plain slug. Told apart from a genuinely wrong slug by
               shape, because the two look identical in a list and only one of them is a fault. */
            var suffixed = slug.StartsWith(derived + "-", StringComparison.Ordinal)
                && int.TryParse(slug[(derived.Length + 1)..], out var n)
                && n >= 2;

            found.Add(new Mismatch(
                id, name, status, slug, derived, suffixed, SlugGenerator.LooksGenerated(slug)));
        }

        return found;
    }

    /// <summary>
    /// Records the old slug and writes the new one, in one transaction, for one listing.
    ///
    /// <para>
    /// Deliberately the same two steps as <c>ListingWriter.RenameByStaffAsync</c> and in the same
    /// order: history first, so a failure between them leaves a recorded old slug and an unchanged
    /// listing — a redirect that happens to point at the address already being served, which is
    /// harmless. The other order would leave a moved URL with no record of where it moved from.
    /// </para>
    /// </summary>
    private static bool Correct(SqlConnection connection, Mismatch m)
    {
        using var tx = connection.BeginTransaction();
        try
        {
            var taken = TakenSlugs(connection, tx, m.DerivedSlug);
            var newSlug = SlugGenerator.NextFree(m.DerivedSlug, taken);

            if (string.Equals(newSlug, m.CurrentSlug, StringComparison.Ordinal))
            {
                // Another listing took the plain slug between the report and now: the suffix this
                // listing already has is the right answer after all.
                tx.Rollback();
                Console.WriteLine($"  #{m.Id}  left as {m.CurrentSlug}: the derived slug is taken.");
                return false;
            }

            SlugHistory
                .RecordAsync(connection, tx, SlugHistory.Listing, m.Id, string.Empty, m.CurrentSlug,
                    CancellationToken.None)
                .GetAwaiter()
                .GetResult();

            using (var update = new SqlCommand(
                "UPDATE dbo.listings SET slug = @slug, updated_at = SYSDATETIMEOFFSET() WHERE id = @id",
                connection, tx))
            {
                update.Parameters.AddWithValue("id", m.Id);
                update.Parameters.AddWithValue("slug", newSlug);
                update.ExecuteNonQuery();
            }

            tx.Commit();
            Console.WriteLine($"  #{m.Id}  {m.CurrentSlug}  ->  {newSlug}");
            return true;
        }
        catch (SqlException ex)
        {
            tx.Rollback();
            Console.Error.WriteLine($"  #{m.Id}  left unchanged: {ex.Message}");
            return false;
        }
    }

    /// <summary>
    /// Every slug already spoken for that could clash with this base: the live ones and the
    /// retired ones.
    ///
    /// <para>
    /// The same union <c>ListingWriter.TakenSlugsAsync</c> uses, and for the same reason — a slug
    /// that used to lead somewhere must never be handed to a different business. It is repeated
    /// here rather than called because that method takes a transaction opened by a request handler
    /// and this is a console command; the query is four lines and the comment is longer than the
    /// duplication.
    /// </para>
    /// </summary>
    private static HashSet<string> TakenSlugs(SqlConnection connection, SqlTransaction tx, string baseSlug)
    {
        var taken = new HashSet<string>(StringComparer.Ordinal);

        using var command = new SqlCommand(
            @"SELECT slug FROM dbo.listings WHERE slug = @base OR slug LIKE @prefix
              UNION
              SELECT old_slug FROM dbo.slug_history
              WHERE entity_type = 'listing' AND (old_slug = @base OR old_slug LIKE @prefix)",
            connection, tx);
        command.Parameters.AddWithValue("base", baseSlug);
        command.Parameters.AddWithValue("prefix", baseSlug + "-%");

        using var reader = command.ExecuteReader();
        while (reader.Read())
        {
            taken.Add(reader.GetString(0));
        }
        return taken;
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
