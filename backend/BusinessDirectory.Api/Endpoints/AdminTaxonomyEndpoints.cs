using BusinessDirectory.Api.Data;
using System.Data;
using System.Security.Claims;
using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Listings;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// The lists every listing and every public URL is built from: categories, their subcategories, and
/// Hyderabad's localities. Under /api/v1/admin, gated on <c>taxonomy.manage</c>.
///
/// Two rules shape the whole file.
///
/// **A slug follows its name, and the old one keeps working** (decisions D62 and D65). Renaming a
/// category or an area moves its public URL, and the word it used to answer on is recorded in
/// `slug_history` so the old URL permanently redirects (308) to the new one.
///
/// This is the reverse of what this file used to do, and the reason for the reversal is worth
/// recording. The old rule was "a slug is never edited", because `slug_history` -- created by
/// S0001 with a comment promising exactly this behaviour -- was never read or written by anything:
/// a rename would have broken every link that pointed at the old URL with nothing to catch it. The
/// rule was correct for as long as that table was empty. `SlugHistory` fills it in, and
/// `dbo.url_slugs` (S0038) refuses a rename onto a word something else already occupies, so the
/// opposite rule is now the safe one. A business owner renaming their own business is the one case
/// that still moves no URL (D63): staff renames move slugs, owners' do not.
///
/// **Retiring is not deleting.** `is_active = 0` hides a row from the public site everywhere
/// (PublicDirectoryEndpoints filters on it) while leaving the listings that sit on it intact.
/// Deleting is offered too, but only for a row nothing points at: the alternative is an FK error
/// mid-request, or -- worse, for localities -- a cascade. Every refusal says what is in the way and
/// how many.
/// </summary>
public static class AdminTaxonomyEndpoints
{
    // ---- requests ------------------------------------------------------------------------------
    /// <summary>
    /// `parentId` names the row above the new one, and its tier decides the new row's.
    ///
    /// A segment (level 0, S0030) makes a category; a category makes a subcategory; null makes a
    /// category with no segment yet. That last case is what this field meant before segments
    /// existed, so a caller written against the old behaviour keeps working.
    /// </summary>
    public sealed record CategoryCreateRequest(string? Name, int? ParentId, int? SortOrder);

    /// <summary>A segment: the top tier. It has no parent, so there is nothing to pass but a name.</summary>
    public sealed record SegmentCreateRequest(string? Name, int? SortOrder);

    /// <summary>
    /// Which segment a category belongs under. Null unplaces it, which the taxonomy allows: a
    /// category nobody has classified yet is better than one filed somewhere wrong.
    /// </summary>
    public sealed record SegmentAssignRequest(int? SegmentId);

    /// <summary>No slug: see the class comment. Any field left null keeps its current value.</summary>
    public sealed record CategoryUpdateRequest(string? Name, int? SortOrder, bool? IsActive);

    public sealed record LocalityCreateRequest(
        string? CitySlug, string? Name, double? Latitude, double? Longitude, string? Pincode);

    public sealed record LocalityUpdateRequest(
        string? Name, double? Latitude, double? Longitude, string? Pincode, bool? IsActive);

    // ---- responses -----------------------------------------------------------------------------
    public sealed record CategoryDto(
        int Id,
        short Level,
        int? ParentId,
        string Slug,
        string Name,
        int SortOrder,
        bool IsActive,
        /// <summary>Listings on this category right now. A category with any cannot be deleted.</summary>
        int ListingCount,
        /// <summary>Subcategories under it, for a top-level category. Empty for a subcategory.</summary>
        IReadOnlyList<CategoryDto> Children);

    /// <param name="CategoryCount">Categories under it, so the screen can say what a segment holds.</param>
    public sealed record SegmentDto(
        int Id,
        string Slug,
        string Name,
        int SortOrder,
        bool IsActive,
        int CategoryCount);

    public sealed record CityDto(int Id, string Slug, string Name, string State, bool IsActive);

    public sealed record LocalityDto(
        int Id,
        int CityId,
        string CitySlug,
        string Slug,
        string Name,
        double Latitude,
        double Longitude,
        string? Pincode,
        bool IsActive,
        int ListingCount);

    public static RouteGroupBuilder MapAdminTaxonomyEndpoints(this RouteGroupBuilder admin)
    {
        var categories = admin.MapGroup("/categories");
        categories.MapGet("", ListCategories);
        categories.MapPost("", CreateCategory);
        categories.MapPut("/{id:int}", UpdateCategory);
        categories.MapDelete("/{id:int}", DeleteCategory);
        /* Moving a category between segments. A PUT of its own rather than a field on the update
           above, because that endpoint deliberately never changes a row's place in the tree -- and
           because this one has to check the destination exists and is a segment. */
        categories.MapPut("/{id:int}/segment", AssignSegment);

        /* Segments (S0030). Creating one is its own route because it takes no parent; renaming,
           reordering, retiring and deleting one all go through the category routes above, which
           work on a row at any tier. */
        var segments = admin.MapGroup("/segments");
        segments.MapGet("", ListSegments);
        segments.MapPost("", CreateSegment);

        admin.MapGet("/cities", ListCities);

        var localities = admin.MapGroup("/localities");
        localities.MapGet("", ListLocalities);
        localities.MapPost("", CreateLocality);
        localities.MapPut("/{id:int}", UpdateLocality);
        localities.MapDelete("/{id:int}", DeleteLocality);

        return admin;
    }

    /// <summary>
    /// Loads the caller and checks taxonomy.manage, or hands back the response to send instead.
    /// Permissions are read from the database on every request, never from the token.
    /// </summary>
    private static async Task<(AdminIdentity? Admin, IResult? Refusal)> Gate(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return (null, Results.Unauthorized());
        }
        return (admin, AdminAccess.Authorize(admin, AdminPermissions.TaxonomyManage));
    }

    // ================================================================= categories
    /// <summary>
    /// Every category, active or not, nested two deep. Inactive rows are included deliberately: this
    /// is the screen where an admin turns one back on, so hiding them would hide the way back.
    /// </summary>
    private static async Task<IResult> ListCategories(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        /* One query for both levels, with the listing count alongside. The count drives the delete
           button in the UI as well as the refusal below, so it is read here rather than guessed. */
        await using var command = db.CreateCommand(
            @"SELECT c.id, c.level, c.parent_id, c.slug, c.name, c.sort_order, c.is_active,
                     /* Real listings only. A staged edit carries a copy of its parent's categories
                        (S0034), so counting the join table alone would double every count and make
                        a category look undeletable when nothing real points at it. */
                     (SELECT COUNT_BIG(*) FROM dbo.listing_categories lc
                      JOIN dbo.listings li ON li.id = lc.listing_id
                      WHERE lc.category_id = c.id
                        AND li.staged_for_listing_id IS NULL
                        AND li.is_placeholder = 0)
              FROM dbo.categories c
              ORDER BY c.level, c.sort_order, c.name");

        var all = new List<CategoryDto>();
        await using (var reader = await command.ExecuteReaderAsync(ct))
        {
            while (await reader.ReadAsync(ct))
            {
                all.Add(new CategoryDto(
                    reader.GetInt32(0),
                    reader.GetInt16(1),
                    reader.IsDBNull(2) ? null : reader.GetInt32(2),
                    reader.GetString(3),
                    reader.GetString(4),
                    reader.GetInt32(5),
                    reader.GetBoolean(6),
                    (int)reader.GetInt64(7),
                    []));
            }
        }

        /* Categories with their subcategories nested, which is what this screen has always shown.
           Segments are in `all` but not in the result: they are their own list, from ListSegments,
           so the shape this screen already reads is unchanged by a third tier arriving above it.
           A level-1 row's ParentId is its segment id. */
        var tops = all.Where(c => c.Level == CategoryTree.CategoryLevel).ToList();
        var nested = tops
            .Select(t => t with { Children = all.Where(c => c.ParentId == t.Id).ToList() })
            .ToList();

        return Results.Ok(nested);
    }

    private static async Task<IResult> CreateCategory(
        CategoryCreateRequest request,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null || admin is null)
        {
            return refused ?? Results.Unauthorized();
        }

        if (!TryReadName(request.Name, out var name, out var nameError))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [nameError] });
        }

        if (!TryReadSlug(name, out var slug, out var slugError))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [slugError] });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        /* The parent's tier decides the new row's: under a segment this is a category, under a
           category a subcategory. The table's own CHECK and its composite foreign key enforce the
           same rule, so a wrong answer here is a failed INSERT rather than a bad row -- but the
           caller deserves the reason in words. */
        short level = CategoryTree.CategoryLevel;
        if (request.ParentId is { } parentId)
        {
            short parentLevel;
            await using (var parent = new SqlCommand(
                "SELECT TOP (1) level FROM dbo.categories WHERE id = @id", conn, tx))
            {
                parent.Parameters.AddWithValue("id", parentId);
                if (await parent.ExecuteScalarAsync(ct) is not short found)
                {
                    return Results.ValidationProblem(new Dictionary<string, string[]>
                    {
                        ["parentId"] = ["That parent does not exist."],
                    });
                }
                parentLevel = found;
            }

            if (parentLevel == CategoryTree.SubcategoryLevel)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["parentId"] = ["A subcategory cannot have anything under it. The taxonomy is three tiers deep."],
                });
            }

            level = parentLevel == CategoryTree.SegmentLevel
                ? CategoryTree.CategoryLevel
                : CategoryTree.SubcategoryLevel;
        }

        /* One INSERT for every path that adds to the taxonomy, including approving an owner's
           request for a category (S0032). See TaxonomyWriter. */
        if (await TaxonomyWriter.InsertCategoryAsync(
                conn, tx, level, request.ParentId, slug, name, request.SortOrder ?? 0, ct) is not int id)
        {
            /* Slugs are unique across all three tiers, so "Dentists" as a subcategory of Health
               collides with a top-level "Dentists" too. Say which name, because the admin typed a
               name and the clash is on something derived from it. */
            return Results.Problem(
                $"A category with the web address '{slug}' already exists. Use a different name.",
                statusCode: StatusCodes.Status409Conflict);
        }

        /* The registry claim, in the same transaction. A category and an area are both one segment
           under the city, so `categories_slug_key` alone no longer proves this slug is free -- an
           area may already hold it, and nothing but this table would notice. */
        if (!await UrlSlugs.TryClaimTaxonomyAsync(conn, tx, slug, level, id, ct))
        {
            return Results.Problem(
                $"Something already uses the web address '{slug}' -- an area, most likely, since "
                + "areas and categories share one level of the URL. Use a different name.",
                statusCode: StatusCodes.Status409Conflict);
        }

        await AuditLog.WriteAsync(
            conn, tx, admin.Id, "taxonomy.category_created", "category",
            id.ToString(System.Globalization.CultureInfo.InvariantCulture), http,
            new { slug, name, level, parentId = request.ParentId }, ct);
        await tx.CommitAsync(ct);

        return Results.Created(
            $"/api/v1/admin/categories/{id}",
            new CategoryDto(id, level, request.ParentId, slug, name, request.SortOrder ?? 0, true, 0, []));
    }

    private static async Task<IResult> UpdateCategory(
        int id,
        CategoryUpdateRequest request,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null || admin is null)
        {
            return refused ?? Results.Unauthorized();
        }

        string? name = null;
        if (request.Name is not null)
        {
            if (!TryReadName(request.Name, out name, out var nameError))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [nameError] });
            }
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        /* The slug the row carries now, and its tier, read before anything is written: a rename
           needs to know what it is moving away from, and the tier decides which registry kind the
           row holds. */
        string currentSlug;
        short level;
        await using (var lookup = new SqlCommand(
            "SELECT slug, level FROM dbo.categories WHERE id = @id", conn, tx))
        {
            lookup.Parameters.AddWithValue("id", id);
            await using var reader = await lookup.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return Results.NotFound();
            }
            currentSlug = reader.GetString(0);
            level = reader.GetInt16(1);
        }

        /* Does this rename move the URL?

           Only when the name was changed *and* the slug derived from it differs. "Cafés" and
           "Cafes" both derive `cafes`, and a rename that produces the same slug moves nothing --
           so it writes no history row and no redirect, which is right: there is no old URL to
           preserve. */
        string? newSlug = null;
        if (name is not null)
        {
            if (!TryReadSlug(name, out var derived, out var slugError))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [slugError] });
            }
            if (!string.Equals(derived, currentSlug, StringComparison.Ordinal))
            {
                /* Both the live slugs and the retired ones count as taken. A slug that used to
                   point somewhere must not be handed to something else, or the old URL would
                   quietly start serving a different page -- so the second "Dentists" becomes
                   `dentists-2` whether the first is still called that or merely used to be. */
                var taken = await SlugHistory.TakenAsync(
                    conn, tx, SlugHistory.Category, string.Empty,
                    "SELECT slug FROM dbo.categories", ct);
                taken.Remove(currentSlug);
                newSlug = SlugGenerator.NextFree(derived, taken);
            }
        }

        /* COALESCE leaves a field alone when the request omitted it, so this one statement serves
           "rename", "reorder" and "retire" without three endpoints. */
        await using (var update = new SqlCommand(
            @"UPDATE dbo.categories
              SET name = COALESCE(@name, name),
                  slug = COALESCE(@slug, slug),
                  sort_order = COALESCE(@sort, sort_order),
                  is_active = COALESCE(@active, is_active),
                  updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id", conn, tx))
        {
            update.Parameters.AddWithValue("id", id);
            update.Parameters.Add(new SqlParameter("name", SqlDbType.NVarChar) { Value = (object?)name ?? DBNull.Value });
            update.Parameters.Add(new SqlParameter("slug", SqlDbType.NVarChar) { Value = (object?)newSlug ?? DBNull.Value });
            update.Parameters.Add(new SqlParameter("sort", SqlDbType.Int) { Value = (object?)request.SortOrder ?? DBNull.Value });
            update.Parameters.Add(new SqlParameter("active", SqlDbType.Bit) { Value = (object?)request.IsActive ?? DBNull.Value });
            if (await update.ExecuteNonQueryAsync(ct) == 0)
            {
                return Results.NotFound();
            }
        }

        if (newSlug is not null)
        {
            /* The old word is recorded against this category's id, and the registry row moves with
               it -- in this transaction, across every city's scope, because the taxonomy is
               registered per city. A registry refusal rolls the whole rename back rather than
               leaving the category renamed in `categories` and still claimed under its old slug. */
            await SlugHistory.RecordAsync(
                conn, tx, SlugHistory.Category, id, string.Empty, currentSlug, ct);

            if (!await UrlSlugs.TryRenameTaxonomyAsync(conn, tx, currentSlug, newSlug, ct))
            {
                return Results.Problem(
                    $"Something already uses the web address '{newSlug}'. Use a different name.",
                    statusCode: StatusCodes.Status409Conflict);
            }
        }

        /* Retiring a parent has to take its subcategories with it. Leaving them active would leave
           the public site offering a subcategory whose parent has gone: reachable by URL, missing
           from every list that walks down from the top. Turning a parent back on does not turn its
           children back on, because they may have been retired one by one on purpose. */
        var cascaded = 0;
        if (request.IsActive == false)
        {
            await using var children = new SqlCommand(
                "UPDATE dbo.categories SET is_active = 0, updated_at = SYSDATETIMEOFFSET() WHERE parent_id = @id AND is_active = 1",
                conn, tx);
            children.Parameters.AddWithValue("id", id);
            cascaded = await children.ExecuteNonQueryAsync(ct);
        }

        await AuditLog.WriteAsync(
            conn, tx, admin.Id, "taxonomy.category_updated", "category",
            id.ToString(System.Globalization.CultureInfo.InvariantCulture), http,
            new
            {
                name,
                slug = newSlug,
                previousSlug = newSlug is null ? null : currentSlug,
                level,
                sortOrder = request.SortOrder,
                isActive = request.IsActive,
                subcategoriesRetired = cascaded,
            }, ct);
        await tx.CommitAsync(ct);

        return Results.NoContent();
    }

    /// <summary>
    /// Deletes a category nothing points at. A category with listings on it, or a parent with
    /// subcategories, is refused with the count — retiring it is the way to take it off the site.
    /// </summary>
    private static async Task<IResult> DeleteCategory(
        int id,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null || admin is null)
        {
            return refused ?? Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        string slug;
        long listings;
        long children;
        await using (var find = new SqlCommand(
            @"SELECT c.slug,
                     (SELECT COUNT_BIG(*) FROM dbo.listing_categories lc WHERE lc.category_id = c.id),
                     (SELECT COUNT_BIG(*) FROM dbo.categories k WHERE k.parent_id = c.id)
              FROM dbo.categories c WITH (UPDLOCK, HOLDLOCK, ROWLOCK)
              WHERE c.id = @id", conn, tx))
        {
            find.Parameters.AddWithValue("id", id);
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return Results.NotFound();
            }
            slug = reader.GetString(0);
            listings = reader.GetInt64(1);
            children = reader.GetInt64(2);
        }

        if (children > 0)
        {
            return Results.Problem(
                $"This category still has {children} subcategor{(children == 1 ? "y" : "ies")}. Delete or move those first, or switch it off instead.",
                statusCode: StatusCodes.Status409Conflict);
        }

        if (listings > 0)
        {
            return Results.Problem(
                $"{listings} listing{(listings == 1 ? "" : "s")} use this category. Switch it off instead of deleting it, so those listings keep working.",
                statusCode: StatusCodes.Status409Conflict);
        }

        // category_search_terms cascades from categories, and holds only derived search words.
        await using (var delete = new SqlCommand("DELETE FROM dbo.categories WHERE id = @id", conn, tx))
        {
            delete.Parameters.AddWithValue("id", id);
            await delete.ExecuteNonQueryAsync(ct);
        }

        /* The slug becomes claimable again, in every city's scope. Only deleting does this --
           retiring keeps the row, so the word stays occupied while the category may yet come back
           and nothing else can take it in the meantime (decision D77). */
        await UrlSlugs.ReleaseTaxonomyAsync(conn, tx, slug, ct);

        await AuditLog.WriteAsync(
            conn, tx, admin.Id, "taxonomy.category_deleted", "category",
            id.ToString(System.Globalization.CultureInfo.InvariantCulture), http, new { slug }, ct);
        await tx.CommitAsync(ct);

        return Results.NoContent();
    }

    // ================================================================= segments
    /// <summary>
    /// The segments, with how many categories sit under each. Inactive ones included, for the same
    /// reason inactive categories are: this is the screen where one is turned back on.
    /// </summary>
    private static async Task<IResult> ListSegments(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var command = db.CreateCommand(
            @"SELECT s.id, s.slug, s.name, s.sort_order, s.is_active,
                     (SELECT COUNT_BIG(*) FROM dbo.categories c WHERE c.parent_id = s.id AND c.level = 1)
              FROM dbo.categories s
              WHERE s.level = 0
              ORDER BY s.sort_order, s.name");

        var segments = new List<SegmentDto>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            segments.Add(new SegmentDto(
                reader.GetInt32(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetInt32(3),
                reader.GetBoolean(4),
                (int)reader.GetInt64(5)));
        }

        return Results.Ok(segments);
    }

    /// <summary>
    /// Creates a segment. The slug comes from the name and is never editable afterwards, the same
    /// rule as every other row in this file: a segment is a public page one path segment deep.
    /// </summary>
    private static async Task<IResult> CreateSegment(
        SegmentCreateRequest request,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null || admin is null)
        {
            return refused ?? Results.Unauthorized();
        }

        if (!TryReadName(request.Name, out var name, out var nameError))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [nameError] });
        }

        if (!TryReadSlug(name, out var slug, out var slugError))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [slugError] });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        if (await TaxonomyWriter.InsertCategoryAsync(
                conn, tx, CategoryTree.SegmentLevel, null, slug, name, request.SortOrder ?? 0, ct)
            is not int id)
        {
            return Results.Problem(
                $"Something already uses the web address '{slug}'. Slugs are unique across segments, categories and subcategories, so a page can be one segment deep. Use a different name.",
                statusCode: StatusCodes.Status409Conflict);
        }

        if (!await UrlSlugs.TryClaimTaxonomyAsync(conn, tx, slug, CategoryTree.SegmentLevel, id, ct))
        {
            return Results.Problem(
                $"Something already uses the web address '{slug}' -- an area, most likely, since "
                + "areas and the taxonomy share one level of the URL. Use a different name.",
                statusCode: StatusCodes.Status409Conflict);
        }

        await AuditLog.WriteAsync(
            conn, tx, admin.Id, "taxonomy.segment_created", "category",
            id.ToString(System.Globalization.CultureInfo.InvariantCulture), http,
            new { slug, name }, ct);
        await tx.CommitAsync(ct);

        return Results.Created(
            $"/api/v1/admin/segments/{id}",
            new SegmentDto(id, slug, name, request.SortOrder ?? 0, true, 0));
    }

    /// <summary>
    /// Moves a category under a segment, or out from under one.
    /// </summary>
    /// <remarks>
    /// Only a category may move: a subcategory belongs to its category and a segment is the top, so
    /// both are refused rather than silently ignored. Nothing about the category's own slug or its
    /// subcategories changes, so no public URL moves — which is the point of putting segments above
    /// the tree rather than into the middle of it.
    /// </remarks>
    private static async Task<IResult> AssignSegment(
        int id,
        SegmentAssignRequest request,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null || admin is null)
        {
            return refused ?? Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        int? previous;
        await using (var find = new SqlCommand(
            @"SELECT level, parent_id FROM dbo.categories WITH (UPDLOCK, HOLDLOCK, ROWLOCK)
              WHERE id = @id", conn, tx))
        {
            find.Parameters.AddWithValue("id", id);
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return Results.NotFound();
            }
            if (reader.GetInt16(0) != CategoryTree.CategoryLevel)
            {
                return Results.Problem(
                    "Only a category can be moved between segments. A subcategory belongs to its category, and a segment is already at the top.",
                    statusCode: StatusCodes.Status409Conflict);
            }
            previous = reader.IsDBNull(1) ? null : reader.GetInt32(1);
        }

        if (request.SegmentId is { } segmentId)
        {
            await using var segment = new SqlCommand(
                "SELECT TOP (1) 1 FROM dbo.categories WHERE id = @id AND level = 0", conn, tx);
            segment.Parameters.AddWithValue("id", segmentId);
            if (await segment.ExecuteScalarAsync(ct) is null)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["segmentId"] = ["That segment does not exist."],
                });
            }
        }

        await using (var update = new SqlCommand(
            @"UPDATE dbo.categories
              SET parent_id = @segment,
                  parent_level = CASE WHEN @segment IS NULL THEN NULL ELSE 0 END,
                  updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id", conn, tx))
        {
            update.Parameters.AddWithValue("id", id);
            update.Parameters.Add(new SqlParameter("segment", SqlDbType.Int)
            {
                Value = (object?)request.SegmentId ?? DBNull.Value,
            });
            await update.ExecuteNonQueryAsync(ct);
        }

        await AuditLog.WriteAsync(
            conn, tx, admin.Id, "taxonomy.category_segment_changed", "category",
            id.ToString(System.Globalization.CultureInfo.InvariantCulture), http,
            new { previousSegmentId = previous, segmentId = request.SegmentId }, ct);
        await tx.CommitAsync(ct);

        return Results.NoContent();
    }

    // ================================================================= cities and localities
    /// <summary>The cities a locality can belong to. Today that is Hyderabad; the schema allows more.</summary>
    private static async Task<IResult> ListCities(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var command = db.CreateCommand(
            "SELECT id, slug, name, state, is_active FROM dbo.cities ORDER BY name");
        var cities = new List<CityDto>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            cities.Add(new CityDto(
                reader.GetInt32(0), reader.GetString(1), reader.GetString(2),
                reader.GetString(3), reader.GetBoolean(4)));
        }
        return Results.Ok(cities);
    }

    private static async Task<IResult> ListLocalities(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var command = db.CreateCommand(
            @"SELECT l.id, l.city_id, c.slug, l.slug, l.name, l.center.Lat, l.center.Long,
                     l.pincode, l.is_active,
                     (SELECT COUNT_BIG(*) FROM dbo.listings li WHERE li.locality_id = l.id)
              FROM dbo.localities l
              JOIN dbo.cities c ON c.id = l.city_id
              ORDER BY c.name, l.name");

        var localities = new List<LocalityDto>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            localities.Add(new LocalityDto(
                reader.GetInt32(0),
                reader.GetInt32(1),
                reader.GetString(2),
                reader.GetString(3),
                reader.GetString(4),
                reader.GetDouble(5),
                reader.GetDouble(6),
                reader.IsDBNull(7) ? null : reader.GetString(7),
                reader.GetBoolean(8),
                (int)reader.GetInt64(9)));
        }
        return Results.Ok(localities);
    }

    private static async Task<IResult> CreateLocality(
        LocalityCreateRequest request,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null || admin is null)
        {
            return refused ?? Results.Unauthorized();
        }

        var errors = new Dictionary<string, string[]>();
        if (!TryReadName(request.Name, out var name, out var nameError))
        {
            errors["name"] = [nameError];
        }
        if (string.IsNullOrWhiteSpace(request.CitySlug))
        {
            errors["citySlug"] = ["Choose a city."];
        }
        if (!TryReadPoint(request.Latitude, request.Longitude, out var latitude, out var longitude, out var pointError))
        {
            errors["latitude"] = [pointError];
        }
        if (!TryReadPincode(request.Pincode, out var pincode, out var pincodeError))
        {
            errors["pincode"] = [pincodeError];
        }
        if (errors.Count > 0)
        {
            return Results.ValidationProblem(errors);
        }

        if (!TryReadSlug(name, out var slug, out var slugError))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [slugError] });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        int cityId;
        await using (var city = new SqlCommand("SELECT id FROM dbo.cities WHERE slug = @slug", conn, tx))
        {
            city.Parameters.Add(new SqlParameter("slug", SqlDbType.NVarChar) { Value = request.CitySlug });
            if (await city.ExecuteScalarAsync(ct) is not int found)
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["citySlug"] = ["That city does not exist."],
                });
            }
            cityId = found;
        }

        if (await TaxonomyWriter.InsertLocalityAsync(
                conn, tx, cityId, slug, name, latitude, longitude, pincode, ct) is not int id)
        {
            return Results.Problem(
                $"This city already has an area with the web address '{slug}'. Use a different name.",
                statusCode: StatusCodes.Status409Conflict);
        }

        // An area and a category share one level of the URL, so the registry has the last word.
        if (!await UrlSlugs.TryClaimAsync(
                conn, tx, UrlSlugs.CityScope(cityId), slug, UrlSlugs.KindLocality, id, ct))
        {
            return Results.Problem(
                $"Something already uses the web address '{slug}' in this city -- a category, most "
                + "likely, since areas and categories share one level of the URL. Use a different name.",
                statusCode: StatusCodes.Status409Conflict);
        }

        await AuditLog.WriteAsync(
            conn, tx, admin.Id, "taxonomy.locality_created", "locality",
            id.ToString(System.Globalization.CultureInfo.InvariantCulture), http,
            new { slug, name, citySlug = request.CitySlug }, ct);
        await tx.CommitAsync(ct);

        return Results.Created(
            $"/api/v1/admin/localities/{id}",
            new LocalityDto(id, cityId, request.CitySlug!, slug, name, latitude, longitude, pincode, true, 0));
    }

    private static async Task<IResult> UpdateLocality(
        int id,
        LocalityUpdateRequest request,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null || admin is null)
        {
            return refused ?? Results.Unauthorized();
        }

        var errors = new Dictionary<string, string[]>();
        string? name = null;
        if (request.Name is not null && !TryReadName(request.Name, out name, out var nameError))
        {
            errors["name"] = [nameError];
        }
        if (!TryReadPincode(request.Pincode, out var pincode, out var pincodeError))
        {
            errors["pincode"] = [pincodeError];
        }

        // Latitude and longitude move together or not at all: half a coordinate is not a place.
        var movingCentre = request.Latitude is not null || request.Longitude is not null;
        double latitude = 0, longitude = 0;
        if (movingCentre && !TryReadPoint(request.Latitude, request.Longitude, out latitude, out longitude, out var pointError))
        {
            errors["latitude"] = [pointError];
        }
        if (errors.Count > 0)
        {
            return Results.ValidationProblem(errors);
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        // The slug now and the city it belongs to: an area's slug is unique per city, so the city
        // is part of the question "is this word free?".
        string currentSlug;
        int cityId;
        await using (var lookup = new SqlCommand(
            "SELECT slug, city_id FROM dbo.localities WHERE id = @id", conn, tx))
        {
            lookup.Parameters.AddWithValue("id", id);
            await using var reader = await lookup.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return Results.NotFound();
            }
            currentSlug = reader.GetString(0);
            cityId = reader.GetInt32(1);
        }

        var scopeKey = SlugHistory.ScopeFor(SlugHistory.Locality, cityId);
        string? newSlug = null;
        if (name is not null)
        {
            if (!TryReadSlug(name, out var derived, out var slugError))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["name"] = [slugError] });
            }
            if (!string.Equals(derived, currentSlug, StringComparison.Ordinal))
            {
                // Live and retired area slugs in this city, plus every taxonomy slug: an area and a
                // category share one level of the URL, so a free word has to be free in both.
                var taken = await SlugHistory.TakenAsync(
                    conn, tx, SlugHistory.Locality, scopeKey,
                    @"SELECT slug FROM dbo.url_slugs WHERE scope = @scope
                      UNION SELECT slug FROM dbo.categories", ct);
                taken.Remove(currentSlug);
                newSlug = SlugGenerator.NextFree(derived, taken);
            }
        }

        await using (var update = new SqlCommand(
            @"UPDATE dbo.localities
              SET name = COALESCE(@name, name),
                  slug = COALESCE(@slug, slug),
                  center = CASE WHEN @move = 1 THEN geography::Point(@lat, @long, 4326) ELSE center END,
                  pincode = CASE WHEN @clearPincode = 1 THEN NULL ELSE COALESCE(@pincode, pincode) END,
                  is_active = COALESCE(@active, is_active),
                  updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id", conn, tx))
        {
            update.Parameters.AddWithValue("id", id);
            update.Parameters.Add(new SqlParameter("name", SqlDbType.NVarChar) { Value = (object?)name ?? DBNull.Value });
            update.Parameters.Add(new SqlParameter("slug", SqlDbType.NVarChar) { Value = (object?)newSlug ?? DBNull.Value });
            update.Parameters.AddWithValue("move", movingCentre);
            update.Parameters.AddWithValue("lat", latitude);
            update.Parameters.AddWithValue("long", longitude);
            // An empty string means "remove the pincode"; omitting the field leaves it alone.
            update.Parameters.AddWithValue("clearPincode", request.Pincode is not null && pincode is null);
            update.Parameters.Add(new SqlParameter("pincode", SqlDbType.NVarChar) { Value = (object?)pincode ?? DBNull.Value });
            update.Parameters.Add(new SqlParameter("active", SqlDbType.Bit) { Value = (object?)request.IsActive ?? DBNull.Value });
            if (await update.ExecuteNonQueryAsync(ct) == 0)
            {
                return Results.NotFound();
            }
        }

        if (newSlug is not null)
        {
            await SlugHistory.RecordAsync(
                conn, tx, SlugHistory.Locality, id, scopeKey, currentSlug, ct);

            if (!await UrlSlugs.TryRenameAsync(
                    conn, tx, UrlSlugs.CityScope(cityId), currentSlug, newSlug, ct))
            {
                return Results.Problem(
                    $"Something already uses the web address '{newSlug}' in this city. Use a different name.",
                    statusCode: StatusCodes.Status409Conflict);
            }
        }

        await AuditLog.WriteAsync(
            conn, tx, admin.Id, "taxonomy.locality_updated", "locality",
            id.ToString(System.Globalization.CultureInfo.InvariantCulture), http,
            new
            {
                name,
                slug = newSlug,
                previousSlug = newSlug is null ? null : currentSlug,
                movedCentre = movingCentre,
                isActive = request.IsActive,
            }, ct);
        await tx.CommitAsync(ct);

        return Results.NoContent();
    }

    /// <summary>
    /// Deletes an area no listing sits in. Refused otherwise: `listings.locality_id` has no cascade,
    /// so the database would refuse anyway — but a counted explanation is more use than an FK error,
    /// and retiring the area does what the admin actually wanted.
    /// </summary>
    private static async Task<IResult> DeleteLocality(
        int id,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null || admin is null)
        {
            return refused ?? Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        string slug;
        long listings;
        long serviceAreas;
        int cityId;
        await using (var find = new SqlCommand(
            @"SELECT l.slug,
                     (SELECT COUNT_BIG(*) FROM dbo.listings li WHERE li.locality_id = l.id),
                     (SELECT COUNT_BIG(*) FROM dbo.listing_service_areas sa WHERE sa.locality_id = l.id),
                     l.city_id
              FROM dbo.localities l WITH (UPDLOCK, HOLDLOCK, ROWLOCK)
              WHERE l.id = @id", conn, tx))
        {
            find.Parameters.AddWithValue("id", id);
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return Results.NotFound();
            }
            slug = reader.GetString(0);
            listings = reader.GetInt64(1);
            serviceAreas = reader.GetInt64(2);
            cityId = reader.GetInt32(3);
        }

        if (listings > 0)
        {
            return Results.Problem(
                $"{listings} listing{(listings == 1 ? " is" : "s are")} in this area. Switch it off instead of deleting it, so those listings keep working.",
                statusCode: StatusCodes.Status409Conflict);
        }

        if (serviceAreas > 0)
        {
            return Results.Problem(
                $"{serviceAreas} listing{(serviceAreas == 1 ? "" : "s")} name this area as somewhere they serve. Switch it off instead.",
                statusCode: StatusCodes.Status409Conflict);
        }

        await using (var delete = new SqlCommand("DELETE FROM dbo.localities WHERE id = @id", conn, tx))
        {
            delete.Parameters.AddWithValue("id", id);
            await delete.ExecuteNonQueryAsync(ct);
        }

        // Claimable again in this city, and only in this city: another city may have an area of
        // the same name, and its claim is a different row.
        await UrlSlugs.ReleaseAsync(conn, tx, UrlSlugs.CityScope(cityId), slug, ct);

        await AuditLog.WriteAsync(
            conn, tx, admin.Id, "taxonomy.locality_deleted", "locality",
            id.ToString(System.Globalization.CultureInfo.InvariantCulture), http, new { slug }, ct);
        await tx.CommitAsync(ct);

        return Results.NoContent();
    }

    // ---- shared validation ---------------------------------------------------------------------
    private const int NameMaxLength = 200;

    internal static bool TryReadName(string? value, out string name, out string error)
    {
        name = (value ?? string.Empty).Trim();
        if (name.Length < 2)
        {
            error = "Enter a name of at least 2 characters.";
            return false;
        }
        if (name.Length > NameMaxLength)
        {
            error = $"Keep the name to {NameMaxLength} characters or fewer.";
            return false;
        }
        error = string.Empty;
        return true;
    }

    /// <summary>
    /// The web address this name becomes. SlugGenerator falls back to "business" when a name has no
    /// ASCII letters or digits at all — fine for a listing that must get some URL, wrong for a
    /// category, where it would silently create "business" and then collide with the next one. So
    /// the name is checked first and such a name is refused.
    /// </summary>
    internal static bool TryReadSlug(string name, out string slug, out string error)
    {
        if (!name.Any(char.IsAsciiLetterOrDigit))
        {
            slug = string.Empty;
            error = "Include some English letters or digits: the web address is built from them.";
            return false;
        }

        slug = SlugGenerator.FromName(name);

        /* Every word the website already answers on from a file of its own, not just `areas`.
           Under city-first URLs a category, a segment, a subcategory and an area all sit one
           segment under the city, and Next.js prefers a static route over a dynamic one at every
           depth -- so a category slugged `blog` or `pricing` would be created without complaint,
           appear in the menu, and have its link serve the static page instead. Refused here, and
           refused again by dbo.url_slugs (S0038) at the moment of writing, which is what makes it
           a guarantee rather than a check somebody has to remember to call. */
        if (UrlSlugs.IsReserved(slug))
        {
            error = $"'{slug}' is a page this website already has. Please use a different name.";
            return false;
        }

        error = string.Empty;
        return true;
    }

    /// <summary>
    /// A centre point, checked against the real ranges rather than only for presence: a swapped pair
    /// (17.4 typed as the longitude) lands in the sea and every "near me" result goes with it.
    /// </summary>
    internal static bool TryReadPoint(
        double? latitude, double? longitude, out double lat, out double lng, out string error)
    {
        lat = latitude ?? 0;
        lng = longitude ?? 0;

        if (latitude is null || longitude is null)
        {
            error = "Enter both a latitude and a longitude.";
            return false;
        }
        if (double.IsNaN(lat) || double.IsNaN(lng) || lat is < -90 or > 90 || lng is < -180 or > 180)
        {
            error = "Enter a latitude between -90 and 90 and a longitude between -180 and 180.";
            return false;
        }
        error = string.Empty;
        return true;
    }

    /// <summary>Null stays null (the column is optional); an empty string means "clear it".</summary>
    internal static bool TryReadPincode(string? value, out string? pincode, out string error)
    {
        pincode = null;
        error = string.Empty;

        if (value is null)
        {
            return true;
        }

        var trimmed = value.Trim();
        if (trimmed.Length == 0)
        {
            return true;
        }
        if (trimmed.Length != 6 || !trimmed.All(char.IsAsciiDigit))
        {
            error = "A pincode is 6 digits.";
            return false;
        }
        pincode = trimmed;
        return true;
    }
}
