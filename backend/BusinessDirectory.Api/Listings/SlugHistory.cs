using System.Data;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Listings;

/// <summary>
/// Where a slug has been, so a URL that was shared, bookmarked or indexed keeps working after a
/// rename.
///
/// <para>
/// <b>The table is as old as the schema and was dead until now.</b> <c>slug_history</c> was created
/// by S0001 with a comment saying old slugs are kept "so changed URLs can 301 to the new one", and
/// nothing in the API ever read or wrote it — two mentions in comments and no SQL. That absence is
/// why <c>AdminTaxonomyEndpoints</c>' first documented rule was "a slug is never edited": with no
/// history, a rename silently broke every link that pointed at the old one. The rule was correct
/// for as long as this was empty. Filling it in is what makes the opposite rule safe.
/// </para>
///
/// <para>
/// <b>No chains, structurally.</b> A lookup here maps a stale word to an <i>entity</i>, never to
/// "the slug it became next". The caller then rebuilds the path from that entity's current slugs,
/// so three renames in any order still produce one redirect hop. There is no chain to follow
/// because nothing records one.
/// </para>
///
/// <para>
/// <b>A current slug can never be hijacked by a historical one.</b> Resolution tries the live
/// registry first and only then history, and <c>slug_history_unique UNIQUE (entity_type, scope_key,
/// old_slug)</c> means a newly derived slug that collides with a historical one in the same scope
/// is treated as taken and gets a <c>-2</c> suffix.
/// </para>
///
/// <para>
/// No index is added for the lookups below, deliberately. That unique constraint already backs an
/// exact three-column seek on (entity_type, scope_key, old_slug), which is what every scoped lookup
/// here does, and <c>slug_history_entity_idx</c> covers the reverse direction. The one lookup that
/// does not seek is the scope-less depth-1 courtesy query, against a table that will hold tens of
/// rows; if that ever matters it is one index added then, with evidence.
/// </para>
/// </summary>
public static class SlugHistory
{
    public const string City = "city";
    public const string Locality = "locality";
    public const string Category = "category";
    public const string Listing = "listing";

    /// <summary>
    /// The scope a slug was unique within. Empty for a city (unique directory-wide) and for the
    /// taxonomy (unique across all three tiers, D4); a locality's is its city's id, because two
    /// cities may each have an area of the same name.
    /// </summary>
    public static string ScopeFor(string entityType, int? cityId) =>
        entityType == Locality && cityId is { } id
            ? string.Create(System.Globalization.CultureInfo.InvariantCulture, $"city:{id}")
            : string.Empty;

    /// <summary>
    /// Records that <paramref name="oldSlug"/> used to address this entity.
    ///
    /// <para>
    /// Silent when the row is already there. The same old slug can genuinely come round twice —
    /// rename A to B, then B back to A, then A to C — and the second attempt to record A is a
    /// statement that is already true, not a conflict worth failing a rename over.
    /// </para>
    /// </summary>
    public static async Task RecordAsync(
        SqlConnection conn,
        SqlTransaction tx,
        string entityType,
        long entityId,
        string scopeKey,
        string oldSlug,
        CancellationToken ct)
    {
        await using var insert = new SqlCommand(
            @"IF NOT EXISTS (SELECT 1 FROM dbo.slug_history
                             WHERE entity_type = @type AND scope_key = @scope AND old_slug = @old)
              BEGIN
                  INSERT INTO dbo.slug_history (entity_type, entity_id, scope_key, old_slug)
                  VALUES (@type, @id, @scope, @old);
              END", conn, tx);
        insert.Parameters.Add(new SqlParameter("type", SqlDbType.NVarChar) { Value = entityType });
        insert.Parameters.AddWithValue("id", entityId);
        insert.Parameters.Add(new SqlParameter("scope", SqlDbType.NVarChar) { Value = scopeKey });
        insert.Parameters.Add(new SqlParameter("old", SqlDbType.NVarChar) { Value = oldSlug });
        await insert.ExecuteNonQueryAsync(ct);
    }

    /// <summary>
    /// Every slug already spoken for in a scope: the live ones and the retired ones together.
    ///
    /// <para>
    /// Both, because a slug that used to point somewhere must not be handed to something else — the
    /// old URL would then quietly start serving a different business. Passed to
    /// <see cref="SlugGenerator.NextFree"/>, so the second "Sri Krishna" becomes
    /// <c>sri-krishna-2</c> whether the first one is still called that or merely used to be.
    /// </para>
    /// </summary>
    public static async Task<HashSet<string>> TakenAsync(
        SqlConnection conn,
        SqlTransaction tx,
        string entityType,
        string scopeKey,
        string liveSql,
        CancellationToken ct)
    {
        var taken = new HashSet<string>(StringComparer.Ordinal);

        await using (var command = new SqlCommand(liveSql, conn, tx))
        {
            /* @scope is supplied whether or not liveSql mentions it. The taxonomy is unique across
               all three tiers (D4) so its query needs no scope, while an area's is unique per city
               so its query does; SQL Server ignores a parameter a statement does not reference, and
               one signature for both beats two overloads that differ by a WHERE clause. */
            command.Parameters.Add(new SqlParameter("scope", SqlDbType.NVarChar) { Value = scopeKey });
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                taken.Add(reader.GetString(0));
            }
        }

        await using (var command = new SqlCommand(
            @"SELECT old_slug FROM dbo.slug_history
              WHERE entity_type = @type AND scope_key = @scope", conn, tx))
        {
            command.Parameters.Add(new SqlParameter("type", SqlDbType.NVarChar) { Value = entityType });
            command.Parameters.Add(new SqlParameter("scope", SqlDbType.NVarChar) { Value = scopeKey });
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                taken.Add(reader.GetString(0));
            }
        }

        return taken;
    }

    /// <summary>
    /// The entity a retired slug used to address, or null when nothing recorded it.
    ///
    /// <para>
    /// <b>Null is the answer that produces a 404, and that is the point.</b> For a business the only
    /// acceptable proof of identity is a row here carrying its <c>listings.id</c>. A matching or
    /// similar name, category or locality is not evidence: redirecting on resemblance would send
    /// somebody to a different business and tell a search engine the two were the same page. If
    /// identity cannot be established the answer is 404 (decision D76).
    /// </para>
    /// </summary>
    public static async Task<long?> ResolveAsync(
        SqlConnection conn,
        string entityType,
        string scopeKey,
        string oldSlug,
        CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"SELECT TOP (2) entity_id FROM dbo.slug_history
              WHERE entity_type = @type AND scope_key = @scope AND old_slug = @old", conn);
        command.Parameters.Add(new SqlParameter("type", SqlDbType.NVarChar) { Value = entityType });
        command.Parameters.Add(new SqlParameter("scope", SqlDbType.NVarChar) { Value = scopeKey });
        command.Parameters.Add(new SqlParameter("old", SqlDbType.NVarChar) { Value = oldSlug });

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return null;
        }
        var first = reader.GetInt64(0);

        /* Two rows cannot happen -- the unique constraint forbids it for one (type, scope, slug) --
           but if the constraint were ever dropped, two candidates means no verified identity, and
           no verified identity means 404 rather than a guess. */
        return await reader.ReadAsync(ct) ? null : first;
    }
}
