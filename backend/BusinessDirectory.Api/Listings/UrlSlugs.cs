using System.Data;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Listings;

/// <summary>
/// The slug registry: which word occupies which position in a public URL, and who owns it.
///
/// <para>
/// <b>What it is for.</b> City-first URLs merge namespaces that used to be separate. At depth 1 a
/// city slug now sits beside 23 static route names (<c>/blog</c>, <c>/search</c>, <c>/areas</c>…).
/// At depth 2 a locality sits beside every segment, category and subcategory — 103 and 158 slugs in
/// one namespace, where before a locality lived under <c>/areas/</c> and could not collide with
/// anything. Before this table, <c>cities.slug</c> and <c>categories.slug</c> were unique only in
/// isolation and the only reserved word guarded anywhere was <c>areas</c>: a category slugged
/// <c>blog</c> or <c>pricing</c> would have been created without complaint, appeared in the menu,
/// and had its link serve the static page instead.
/// </para>
///
/// <para>
/// <b>Why a table and not a check in C#.</b> <c>PRIMARY KEY (scope, slug)</c> makes a collision a
/// failed INSERT at write time rather than a wrong page at read time. There is no precedence order
/// to get wrong, no fallback chain, and no way for two concurrent requests to both pass a check and
/// then both write.
/// </para>
///
/// <para>
/// <b>Two scopes, and why only two.</b> <c>root</c> holds the cities and the reserved words, which
/// is depth 1. <c>city:&lt;id&gt;</c> holds that city's localities and the whole taxonomy, which is
/// depth 2. Depths 3 and 4 need no rows: depth 3 accepts subcategories only (D70) and nothing else
/// occupies it, and a business slug at depth 4 is already unique directory-wide (S0015).
/// </para>
///
/// <para>
/// The taxonomy is registered <i>per city</i>, so a second city inserts 158 more rows and a new
/// subcategory inserts one row per city. That is the trade: write amplification in exchange for the
/// locality-versus-category guarantee being a property of the database rather than of application
/// logic that has to be remembered at every write. At ten cities it is 1,580 rows.
/// </para>
/// </summary>
public static class UrlSlugs
{
    /// <summary>The depth-1 scope: cities and the words the website's own routes already use.</summary>
    public const string RootScope = "root";

    /// <summary>The depth-2 scope for one city: its localities and the taxonomy.</summary>
    public static string CityScope(int cityId) =>
        string.Create(
            System.Globalization.CultureInfo.InvariantCulture, $"city:{cityId}");

    // ---- kinds ------------------------------------------------------------------------------
    public const string KindCity = "city";
    public const string KindLocality = "locality";
    public const string KindSegment = "segment";
    public const string KindCategory = "category";
    public const string KindSubcategory = "subcategory";

    /// <summary>
    /// A word the website's own routes already answer on. It has no entity, and the resolver can
    /// never reach it — Next.js prefers a static route over a dynamic one at every depth — so these
    /// rows exist for one purpose: to make <c>PRIMARY KEY (scope, slug)</c> refuse a city or
    /// taxonomy slug that would be permanently shadowed by a page nobody could then reach.
    /// </summary>
    public const string KindReserved = "reserved";

    /// <summary>The kind for a category row at <paramref name="level"/>.</summary>
    public static string KindForLevel(short level) => level switch
    {
        CategoryTree.SegmentLevel => KindSegment,
        CategoryTree.CategoryLevel => KindCategory,
        _ => KindSubcategory,
    };

    /// <summary>
    /// Every first segment the main website serves from a file of its own, so no city and no
    /// taxonomy slug may take one.
    ///
    /// <para>
    /// Read off the real route tree rather than guessed, and asserted against it by
    /// <c>scripts/check-reserved-slugs.test.mjs</c> — so a route added later without a reservation
    /// fails the build instead of silently shadowing a slug somebody has already been given.
    /// </para>
    ///
    /// <para>
    /// <c>areas</c> is on the list and stays on it: <c>/areas</c> is the A–Z index of every
    /// locality, and <c>/areas/{locality}</c> lives on as a permanent redirect.
    /// </para>
    /// </summary>
    public static readonly string[] ReservedFirstSegments =
    [
        "_next",
        "about",
        "account",
        "api",
        "areas",
        "blog",
        "categories",
        "favicon.ico",
        "groups",
        "health",
        "help",
        "list-your-business",
        "listings",
        "login",
        "my",
        "onboarding",
        "pricing",
        "privacy",
        "robots.txt",
        "search",
        "sitemap.xml",
        "terms",
        "trending",
        "verified",
    ];

    /// <summary>True when this word is one the website's own routes answer on.</summary>
    public static bool IsReserved(string slug) =>
        ReservedFirstSegments.Contains(slug, StringComparer.Ordinal);

    /// <summary>
    /// Claims a slug in a scope. Returns false when it is already taken, which is the collision
    /// refusal — the caller words it, because it knows whether a person typed this name or asked
    /// for it.
    /// </summary>
    public static async Task<bool> TryClaimAsync(
        SqlConnection conn,
        SqlTransaction tx,
        string scope,
        string slug,
        string kind,
        int? entityId,
        CancellationToken ct)
    {
        try
        {
            await using var insert = new SqlCommand(
                @"INSERT INTO dbo.url_slugs (scope, slug, kind, entity_id)
                  VALUES (@scope, @slug, @kind, @entity);", conn, tx);
            insert.Parameters.Add(new SqlParameter("scope", SqlDbType.NVarChar) { Value = scope });
            insert.Parameters.Add(new SqlParameter("slug", SqlDbType.NVarChar) { Value = slug });
            insert.Parameters.Add(new SqlParameter("kind", SqlDbType.NVarChar) { Value = kind });
            insert.Parameters.Add(new SqlParameter("entity", SqlDbType.Int)
            {
                Value = (object?)entityId ?? DBNull.Value,
            });
            await insert.ExecuteNonQueryAsync(ct);
            return true;
        }
        catch (SqlException ex) when (Data.SqlErrors.IsUniqueViolation(ex))
        {
            return false;
        }
    }

    /// <summary>
    /// Claims a slug for one row of the taxonomy in every active city, because the taxonomy is
    /// registered per city. All or nothing: a slug free in one city and taken in another is a slug
    /// that cannot be used, so the first refusal fails the whole claim and the caller's transaction
    /// rolls it back.
    /// </summary>
    public static async Task<bool> TryClaimTaxonomyAsync(
        SqlConnection conn,
        SqlTransaction tx,
        string slug,
        short level,
        int categoryId,
        CancellationToken ct)
    {
        foreach (var cityId in await ActiveCityIdsAsync(conn, tx, ct))
        {
            if (!await TryClaimAsync(
                    conn, tx, CityScope(cityId), slug, KindForLevel(level), categoryId, ct))
            {
                return false;
            }
        }
        return true;
    }

    /// <summary>
    /// Moves a slug to a new one inside a scope, which is what a rename does to the registry.
    /// Returns false when the new slug is already taken there.
    /// </summary>
    public static async Task<bool> TryRenameAsync(
        SqlConnection conn,
        SqlTransaction tx,
        string scope,
        string oldSlug,
        string newSlug,
        CancellationToken ct)
    {
        try
        {
            await using var update = new SqlCommand(
                @"UPDATE dbo.url_slugs SET slug = @new
                  WHERE scope = @scope AND slug = @old;", conn, tx);
            update.Parameters.Add(new SqlParameter("scope", SqlDbType.NVarChar) { Value = scope });
            update.Parameters.Add(new SqlParameter("old", SqlDbType.NVarChar) { Value = oldSlug });
            update.Parameters.Add(new SqlParameter("new", SqlDbType.NVarChar) { Value = newSlug });
            /* Zero rows updated is not a failure. A row the registry has never heard of is one
               written before S0038 was applied; refusing the rename would let the registry's own
               incompleteness block ordinary work, and the rename itself is still safe because the
               primary key is what would have refused a collision. */
            await update.ExecuteNonQueryAsync(ct);
            return true;
        }
        catch (SqlException ex) when (Data.SqlErrors.IsUniqueViolation(ex))
        {
            return false;
        }
    }

    /// <summary>
    /// Renames one taxonomy slug in every active city's scope. All or nothing, for the same reason
    /// <see cref="TryClaimTaxonomyAsync"/> is.
    /// </summary>
    public static async Task<bool> TryRenameTaxonomyAsync(
        SqlConnection conn,
        SqlTransaction tx,
        string oldSlug,
        string newSlug,
        CancellationToken ct)
    {
        foreach (var cityId in await ActiveCityIdsAsync(conn, tx, ct))
        {
            if (!await TryRenameAsync(conn, tx, CityScope(cityId), oldSlug, newSlug, ct))
            {
                return false;
            }
        }
        return true;
    }

    /// <summary>Releases a slug, for the one case the taxonomy allows: a row nothing points at.</summary>
    public static async Task ReleaseAsync(
        SqlConnection conn, SqlTransaction tx, string scope, string slug, CancellationToken ct)
    {
        await using var delete = new SqlCommand(
            "DELETE FROM dbo.url_slugs WHERE scope = @scope AND slug = @slug;", conn, tx);
        delete.Parameters.Add(new SqlParameter("scope", SqlDbType.NVarChar) { Value = scope });
        delete.Parameters.Add(new SqlParameter("slug", SqlDbType.NVarChar) { Value = slug });
        await delete.ExecuteNonQueryAsync(ct);
    }

    /// <summary>Releases one taxonomy slug from every city's scope.</summary>
    public static async Task ReleaseTaxonomyAsync(
        SqlConnection conn, SqlTransaction tx, string slug, CancellationToken ct)
    {
        await using var delete = new SqlCommand(
            "DELETE FROM dbo.url_slugs WHERE slug = @slug AND scope <> @root;", conn, tx);
        delete.Parameters.Add(new SqlParameter("slug", SqlDbType.NVarChar) { Value = slug });
        delete.Parameters.Add(new SqlParameter("root", SqlDbType.NVarChar) { Value = RootScope });
        await delete.ExecuteNonQueryAsync(ct);
    }

    /// <summary>
    /// Every active city's id. Read inside the caller's transaction so a city added concurrently
    /// cannot leave the taxonomy registered in some cities and not others.
    /// </summary>
    private static async Task<List<int>> ActiveCityIdsAsync(
        SqlConnection conn, SqlTransaction tx, CancellationToken ct)
    {
        var ids = new List<int>();
        await using var command = new SqlCommand(
            "SELECT id FROM dbo.cities WHERE is_active = 1 ORDER BY id", conn, tx);
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            ids.Add(reader.GetInt32(0));
        }
        return ids;
    }
}
