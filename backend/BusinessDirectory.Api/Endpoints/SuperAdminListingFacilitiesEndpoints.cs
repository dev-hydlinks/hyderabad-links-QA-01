using System.Security.Claims;
using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Listings;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Staff editing a listing's opening hours and its lists of offerings, languages and amenities,
/// under /api/v1/super-admin/listings/{id}/{hours,attributes}.
///
/// The same reason <see cref="SuperAdminListingContentEndpoints"/> exists: a great many listings on
/// a directory like this are added by staff for a business that walked in or phoned, and that
/// business has no account to log into. Without this, a staff member who has just been told the
/// shop opens at seven has nowhere to put it.
///
/// Three things are deliberately the same as the owner's version:
///
///   <b>The week is validated as a week.</b> <see cref="OpeningHours.Validate"/> is the same call
///   the owner's route makes -- no overlaps, at most one overnight interval a day -- because those
///   rules can only be checked against a whole day, and a per-row API lets a caller build an
///   invalid week one valid request at a time.
///
///   <b>The plan allowance is enforced on languages.</b> Languages spoken are part of the Verified
///   plan (S0041). The temptation is to let staff past it -- they are trusted -- but
///   <c>dbo.listing_visible_attributes</c> applies the allowance when the public page is read
///   (D10), so the only thing a bypass buys is a staff member who believes they have published
///   something nobody can see. Offerings and amenities are free on every plan and keep their flat
///   cap, which no plan changes.
///
///   <b>Nothing is deleted to make room</b>, and the count that decides whether there is room is
///   taken inside the transaction with the listing locked.
///
/// What differs is the gate and one rule. There is no ownership check -- a super admin acts on any
/// listing -- the permission is <see cref="AdminPermissions.ListingsEdit"/>, and the writes are
/// <b>not</b> routed through a staged copy. <c>RefuseWritesToPublishedListings</c> exists so that
/// nothing an *owner* changes reaches the public page before a moderator has seen it; a super admin
/// is the moderator, and making their correction wait for their own approval is a queue with one
/// person in it twice. Every change is recorded in the audit log with the admin's id, which is the
/// real control here.
/// </summary>
public static class SuperAdminListingFacilitiesEndpoints
{
    public static RouteGroupBuilder MapSuperAdminListingFacilitiesEndpoints(this RouteGroupBuilder listings)
    {
        listings.MapGet("/{id:long}/hours", GetHours);
        listings.MapPut("/{id:long}/hours", ReplaceHours);

        listings.MapGet("/{id:long}/attributes", ListAttributes);
        listings.MapPost("/{id:long}/attributes", AddAttribute);
        listings.MapDelete("/{id:long}/attributes/{attributeId:long}", RemoveAttribute);

        return listings;
    }

    private static async Task<(AdminIdentity? Admin, IResult? Refusal)> Gate(
        ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var admin = await AdminAccess.Load(db, principal, ct);
        if (admin is null)
        {
            return (null, Results.Unauthorized());
        }
        return (admin, AdminAccess.AuthorizeSuper(admin, AdminPermissions.ListingsEdit));
    }

    /// <summary>
    /// True when the listing exists and is a listing rather than a staged copy or an unsaved
    /// placeholder (S0034). With a transaction it also locks the row, which is what makes a count
    /// taken afterwards reliable.
    /// </summary>
    private static async Task<bool> ListingExists(
        SqlConnection conn, SqlTransaction? tx, long listingId, CancellationToken ct)
    {
        var lockHint = tx is null ? string.Empty : " WITH (UPDLOCK, ROWLOCK)";
        await using var command = new SqlCommand(
            $@"SELECT TOP (1) 1 FROM dbo.listings{lockHint}
               WHERE id = @listing AND staged_for_listing_id IS NULL AND is_placeholder = 0",
            conn, tx);
        command.Parameters.AddWithValue("listing", listingId);
        return await command.ExecuteScalarAsync(ct) is not null;
    }

    // ---- opening hours -------------------------------------------------------------------------

    private static async Task<IResult> GetHours(
        long id, ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        if (!await ListingExists(conn, null, id, ct))
        {
            return Results.NotFound();
        }

        // The same shape the owner's screen reads, so one display component serves both.
        return Results.Ok(new OwnerOpeningHoursEndpoints.WeekDto(
            await OwnerOpeningHoursEndpoints.ReadAsync(conn, null, id, ct)));
    }

    /// <summary>
    /// Replaces the week in one transaction.
    /// </summary>
    /// <remarks>
    /// The delete and the inserts are together on purpose: a failed insert must not leave a
    /// business with no hours at all, which reads to a visitor as "permanently closed" rather than
    /// as an error.
    ///
    /// An empty week is accepted and means "we do not publish hours for this business", which is a
    /// real answer and the one a listing starts with. It is not the same as being closed all week --
    /// that is seven days with no interval on them, which this model expresses by their absence,
    /// and the public page says nothing rather than saying "closed".
    /// </remarks>
    private static async Task<IResult> ReplaceHours(
        long id,
        OwnerOpeningHoursEndpoints.WeekDto request,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        var parsed = new List<OpeningHours.Interval>();
        foreach (var dto in request.Intervals ?? [])
        {
            if (!TimeOnly.TryParse(dto.Opens, out var opens) || !TimeOnly.TryParse(dto.Closes, out var closes))
            {
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["hours"] = ["Times must look like 09:00."],
                });
            }

            // Seconds are dropped: the column is time(0) and nobody opens a shop at 09:00:30.
            parsed.Add(new OpeningHours.Interval(
                dto.DayOfWeek,
                new TimeOnly(opens.Hour, opens.Minute),
                new TimeOnly(closes.Hour, closes.Minute)));
        }

        if (OpeningHours.Validate(parsed) is { } errors)
        {
            return Results.ValidationProblem(errors);
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        if (!await ListingExists(conn, tx, id, ct))
        {
            return Results.NotFound();
        }

        await using (var clear = new SqlCommand(
            "DELETE FROM dbo.listing_opening_hours WHERE listing_id = @listing", conn, tx))
        {
            clear.Parameters.AddWithValue("listing", id);
            await clear.ExecuteNonQueryAsync(ct);
        }

        foreach (var interval in parsed)
        {
            await using var insert = new SqlCommand(
                @"INSERT INTO dbo.listing_opening_hours (listing_id, day_of_week, opens_at, closes_at)
                  VALUES (@listing, @day, @opens, @closes)", conn, tx);
            insert.Parameters.AddWithValue("listing", id);
            insert.Parameters.AddWithValue("day", interval.DayOfWeek);
            insert.Parameters.AddWithValue("opens", interval.Opens.ToTimeSpan());
            insert.Parameters.AddWithValue("closes", interval.Closes.ToTimeSpan());
            await insert.ExecuteNonQueryAsync(ct);
        }

        /* The number of intervals and the days they fall on, not the times: an audit row answers
           "who changed the hours and when" and a diff of a week belongs in the row's history, which
           this table is not. */
        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "listing.hours.replaced", "listing", id.ToString(), http,
            new { intervals = parsed.Count, days = parsed.Select(i => i.DayOfWeek).Distinct().Order().ToArray() },
            ct);

        await tx.CommitAsync(ct);

        await using var after = await db.OpenConnectionAsync(ct);
        return Results.Ok(new OwnerOpeningHoursEndpoints.WeekDto(
            await OwnerOpeningHoursEndpoints.ReadAsync(after, null, id, ct)));
    }

    // ---- offerings, languages and amenities ----------------------------------------------------

    private static async Task<IResult> ListAttributes(
        long id, ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        var (_, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        if (await ReadAllowance(conn, null, id, ct) is not { } allowance)
        {
            return Results.NotFound();
        }

        /* Every row, including any over the allowance. This is the editing screen: a row the public
           page is hiding is exactly what a staff member needs to see to understand why it looks
           short. */
        return Results.Ok(new OwnerAttributeEndpoints.AttributesDto(
            await OwnerAttributeEndpoints.ReadAsync(conn, null, id, ct),
            ListingAttributes.Kinds,
            ListingAttributes.Suggestions,
            ListingAttributes.MaxPerKind,
            allowance.LanguageLimit,
            allowance.PlanName));
    }

    private static async Task<IResult> AddAttribute(
        long id,
        OwnerAttributeEndpoints.AttributeRequest request,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        if (ListingAttributes.Validate(request.Kind, request.Label) is { } errors)
        {
            return Results.ValidationProblem(errors);
        }

        var kind = request.Kind!;
        var label = request.Label!.Trim();

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        if (await ReadAllowance(conn, tx, id, ct) is not { } allowance)
        {
            return Results.NotFound();
        }

        var limit = kind == "language" ? allowance.LanguageLimit : ListingAttributes.MaxPerKind;

        await using (var count = new SqlCommand(
            @"SELECT COUNT_BIG(*) FROM dbo.listing_attributes
              WHERE listing_id = @listing AND kind = @kind", conn, tx))
        {
            count.Parameters.AddWithValue("listing", id);
            count.Parameters.AddWithValue("kind", kind);
            if ((long)(await count.ExecuteScalarAsync(ct))! >= limit)
            {
                return Results.Problem(
                    limit == 0
                        ? $"The {allowance.PlanName} plan does not include languages spoken, so this would not be published."
                        : $"The {allowance.PlanName} plan allows {limit}. Remove one first.",
                    statusCode: StatusCodes.Status409Conflict);
            }
        }

        // The same label twice is a double-click, not a second fact. The unique index refuses it
        // anyway; this turns that into a sentence rather than a 500.
        await using (var exists = new SqlCommand(
            @"SELECT TOP (1) 1 FROM dbo.listing_attributes
              WHERE listing_id = @listing AND kind = @kind AND label = @label", conn, tx))
        {
            exists.Parameters.AddWithValue("listing", id);
            exists.Parameters.AddWithValue("kind", kind);
            exists.Parameters.AddWithValue("label", label);
            if (await exists.ExecuteScalarAsync(ct) is not null)
            {
                return Results.Problem($"“{label}” is already on the list.", statusCode: StatusCodes.Status409Conflict);
            }
        }

        long newId;
        int sortOrder;
        await using (var insert = new SqlCommand(
            @"INSERT INTO dbo.listing_attributes (listing_id, kind, label, sort_order)
              OUTPUT INSERTED.id, INSERTED.sort_order
              VALUES (@listing, @kind, @label,
                      (SELECT ISNULL(MAX(sort_order), -1) + 1 FROM dbo.listing_attributes
                       WHERE listing_id = @listing AND kind = @kind))", conn, tx))
        {
            insert.Parameters.AddWithValue("listing", id);
            insert.Parameters.AddWithValue("kind", kind);
            insert.Parameters.AddWithValue("label", label);

            await using var reader = await insert.ExecuteReaderAsync(ct);
            await reader.ReadAsync(ct);
            newId = reader.GetInt64(0);
            sortOrder = reader.GetInt32(1);
        }

        await AuditLog.WriteAsync(
            conn, tx, admin!.Id, "listing.attribute.created", "listing", id.ToString(), http,
            new { attributeId = newId, kind, label }, ct);

        await tx.CommitAsync(ct);
        return Results.Created(
            $"/api/v1/super-admin/listings/{id}/attributes/{newId}",
            new ListingAttributes.AttributeDto(newId, kind, label, sortOrder));
    }

    private static async Task<IResult> RemoveAttribute(
        long id,
        long attributeId,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        CancellationToken ct)
    {
        var (admin, refused) = await Gate(principal, db, ct);
        if (refused is not null)
        {
            return refused;
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        if (!await ListingExists(conn, tx, id, ct))
        {
            return Results.NotFound();
        }

        /* The listing id is in the WHERE clause as well as the row id, so a mistyped number cannot
           take a label off a different business. */
        string? removed = null;
        await using (var command = new SqlCommand(
            @"DELETE FROM dbo.listing_attributes
              OUTPUT DELETED.kind + ':' + DELETED.label
              WHERE id = @row AND listing_id = @listing", conn, tx))
        {
            command.Parameters.AddWithValue("row", attributeId);
            command.Parameters.AddWithValue("listing", id);
            removed = await command.ExecuteScalarAsync(ct) as string;
        }

        /* Already gone is the caller's intent either way, so the button is safe to press twice --
           but nothing is audited in that case, because nothing happened. An audit log that records
           attempts as though they were changes is a log nobody can count. */
        if (removed is not null)
        {
            await AuditLog.WriteAsync(
                conn, tx, admin!.Id, "listing.attribute.deleted", "listing", id.ToString(), http,
                new { attributeId, removed }, ct);
        }

        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    private sealed record Allowance(int LanguageLimit, string PlanName);

    /// <summary>
    /// The listing's language allowance, or null when there is no such listing. No
    /// <c>business_members</c> join: that join is what makes the owner's version an ownership
    /// check, and there is nothing to check here.
    /// </summary>
    /// <remarks>
    /// Read from <c>listing_entitlements</c>, never from <c>listings.plan_slug</c>: the view works
    /// the plan out against the clock, so a lapsed subscription reads as Free the instant it
    /// expires and this code knows nothing about dates. Passed a transaction, it also locks the
    /// listing row, which is what makes the count taken next reliable.
    /// </remarks>
    private static async Task<Allowance?> ReadAllowance(
        SqlConnection conn, SqlTransaction? tx, long listingId, CancellationToken ct)
    {
        var lockHint = tx is null ? string.Empty : " WITH (UPDLOCK, ROWLOCK)";
        await using var command = new SqlCommand(
            $@"SELECT e.language_limit, e.effective_plan_name
               FROM dbo.listings li{lockHint}
               JOIN dbo.listing_entitlements e ON e.listing_id = li.id
               WHERE li.id = @listing
                 AND li.staged_for_listing_id IS NULL AND li.is_placeholder = 0", conn, tx);
        command.Parameters.AddWithValue("listing", listingId);

        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return null;
        }

        return new Allowance(reader.GetInt32(0), reader.GetString(1));
    }
}
