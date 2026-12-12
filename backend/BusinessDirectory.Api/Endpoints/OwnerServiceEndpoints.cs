using System.Data;
using System.Security.Claims;
using BusinessDirectory.Api.Data;
using BusinessDirectory.Api.Notifications;
using BusinessDirectory.Api.Services;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// The Services section, under /api/v1/me/services (S0044).
///
/// <para>
/// Five things an owner can ask us for: advertising, promotion, a website, a video shoot, video
/// editing. None of them is a product with a price and a checkout -- what exists is the ability to
/// ask and somebody answering -- so this surface records a request and its status and nothing else.
/// <see cref="OwnerServices"/> holds the words, including which services are open to ask about.
/// </para>
///
/// <para>
/// Advertising and promotion are Verified-only, checked here against
/// <c>dbo.listing_entitlements</c> rather than taken from the request: both are placements on pages
/// a free listing does not appear on. The other three are open to anybody, because building a
/// website is work we would do for a business whatever it pays us today.
/// </para>
/// </summary>
public static class OwnerServiceEndpoints
{
    public sealed record ServiceDto(
        string Key, string Name, string Summary, string Detail, string Needs, string Status,
        bool VerifiedOnly,
        /// <summary>
        /// Whether *this owner* may ask right now, and if not, why. Worked out per listing on the
        /// website from <see cref="VerifiedOnly"/>; here it reports the service's own state only.
        /// </summary>
        bool OpenToRequests);

    public sealed record ServiceRequestDto(
        long Id,
        string ServiceKey,
        string ServiceName,
        long? ListingId,
        string? ListingName,
        string Status,
        string? Note,
        /// <summary>What staff wrote back. Null until somebody answers.</summary>
        string? AdminNote,
        DateTimeOffset CreatedAt,
        DateTimeOffset UpdatedAt);

    public sealed record ServicesDto(
        IReadOnlyList<ServiceDto> Services,
        IReadOnlyList<ServiceRequestDto> Requests);

    public sealed record CreateRequest(string? ServiceKey, long? ListingId, string? Note);

    public static RouteGroupBuilder MapOwnerServiceEndpoints(this RouteGroupBuilder me)
    {
        var group = me.MapGroup("/services");
        group.MapGet("", List);
        group.MapPost("/requests", Create);
        group.MapPost("/requests/{id:long}/withdraw", Withdraw);
        return me;
    }

    /// <summary>What there is to ask for, and everything this owner has already asked.</summary>
    private static async Task<IResult> List(ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        var services = OwnerServices.Catalogue
            .Select(s => new ServiceDto(
                s.Key, s.Name, s.Summary, s.Detail, s.Needs, s.Status, s.VerifiedOnly,
                OwnerServices.AcceptsRequests(s)))
            .ToList();

        await using var conn = await db.OpenConnectionAsync(ct);
        return Results.Ok(new ServicesDto(services, await ReadRequests(conn, null, userId, ct)));
    }

    private static async Task<IResult> Create(
        CreateRequest? body, ClaimsPrincipal principal, SqlDatabase db, Notifier notifier,
        EmailSettings emailSettings, ILogger<SqlDatabase> logger, CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        var service = OwnerServices.Find(body?.ServiceKey?.Trim());
        if (service is null)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["serviceKey"] = ["That is not a service we offer."],
            });
        }

        if (!OwnerServices.AcceptsRequests(service))
        {
            /* A service that is described but not open. Recording the request would be recording
               something nobody is going to answer, which is worse than saying so. */
            return Results.Problem(
                $"{service.Name} is not open for requests yet. The page says what it will be.",
                statusCode: StatusCodes.Status409Conflict);
        }

        var note = body?.Note?.Trim();
        if (note is { Length: > OwnerServices.MaxNoteLength })
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["note"] = [$"Keep it under {OwnerServices.MaxNoteLength} characters."],
            });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);

        /* The listing has to be this owner's, and the plan is read from the database rather than
           taken from the caller. `listing_entitlements` is the same view every other plan check
           reads, including through a staged copy (S0034). */
        string? listingName = null;
        var verified = false;
        if (body?.ListingId is { } listingId)
        {
            /* Ownership is a row in `business_members`, not a column on the listing: a matching
               phone number is not proof of ownership (CLAUDE.md), and this is the same join every
               other owner endpoint uses. `is_verified` is the entitlements view's own name for
               whether the plan grants the badge right now, computed against the clock -- so a
               lapsed listing reads as free here without this code knowing anything about dates. */
            await using var find = new SqlCommand(
                @"SELECT li.name, COALESCE(e.is_verified, 0)
                  FROM dbo.listings li
                  JOIN dbo.business_members bm ON bm.business_id = li.business_id AND bm.user_id = @user
                  LEFT JOIN dbo.listing_entitlements e ON e.listing_id = li.id
                  WHERE li.id = @id", conn, tx);
            find.Parameters.AddWithValue("id", listingId);
            find.Parameters.AddWithValue("user", userId);
            await using var reader = await find.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                // Also what another owner's listing looks like: the same answer, deliberately.
                return Results.NotFound(new { message = "No such listing." });
            }
            listingName = reader.GetString(0);
            verified = reader.GetBoolean(1);
        }
        else if (service.VerifiedOnly)
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["listingId"] = [$"Choose which business {service.Name.ToLowerInvariant()} is for."],
            });
        }

        if (service.VerifiedOnly && !verified)
        {
            return Results.Problem(
                $"{service.Name} is part of the Verified plan. Upgrade the listing first.",
                statusCode: StatusCodes.Status403Forbidden);
        }

        /* One open request per service per listing. A second one is not more information, it is the
           same ask twice -- and two rows with different statuses is how an owner is told "accepted"
           and "declined" about the same thing. */
        await using (var already = new SqlCommand(
            @"SELECT TOP (1) id FROM dbo.service_requests
              WHERE user_id = @user AND service_key = @key
                AND ((@listing IS NULL AND listing_id IS NULL) OR listing_id = @listing)
                AND status IN ('new', 'in_review')", conn, tx))
        {
            already.Parameters.AddWithValue("user", userId);
            already.Parameters.AddWithValue("key", service.Key);
            already.Parameters.AddWithValue("listing", (object?)body?.ListingId ?? DBNull.Value);
            if (await already.ExecuteScalarAsync(ct) is not null)
            {
                return Results.Problem(
                    "You have already asked about this and we have not answered yet.",
                    statusCode: StatusCodes.Status409Conflict);
            }
        }

        long id;
        await using (var insert = new SqlCommand(
            @"INSERT INTO dbo.service_requests (service_key, listing_id, user_id, note)
              OUTPUT INSERTED.id
              VALUES (@key, @listing, @user, @note)", conn, tx))
        {
            insert.Parameters.AddWithValue("key", service.Key);
            insert.Parameters.AddWithValue("listing", (object?)body?.ListingId ?? DBNull.Value);
            insert.Parameters.AddWithValue("user", userId);
            insert.Parameters.Add(new SqlParameter("note", SqlDbType.NVarChar, OwnerServices.MaxNoteLength)
            {
                Value = (object?)note ?? DBNull.Value,
            });
            id = (long)(await insert.ExecuteScalarAsync(ct))!;
        }

        /* Staff's copy, through the mechanism every other notification uses: the row goes in inside
           this transaction, alongside the request itself, and delivery is attempted after the
           commit -- so a stored request always has a record of what we tried to send, and a failed
           send can never fail the request. In QA `Email:Provider` is `console`, so nothing leaves
           the machine.

           No inbox configured means nothing is sent, which is the right default rather than a gap:
           picking an address for staff mail is a decision somebody makes. Staff also have the
           queue itself, which is the surface they actually work from. */
        long? notificationId = null;
        EmailMessage? email = null;
        if (EmailAddress.TryNormalize(emailSettings.AdminAddress, out var inbox))
        {
            notificationId = await Notifier.RecordPendingEmailAsync(
                conn, tx, NotificationKinds.ServiceRequested, inbox,
                // user_id is null: the recipient is an inbox, not an account.
                userId: null, "service_request", id, ct);
            email = EmailTemplates.ServiceRequestedEmail(
                inbox,
                new EmailTemplates.ServiceRequest(
                    id, service.Name, listingName, note, DateTimeOffset.UtcNow),
                notifier.SiteBaseUrl);
        }
        else if (!string.IsNullOrWhiteSpace(emailSettings.AdminAddress))
        {
            logger.LogWarning(
                "Email:AdminAddress is set but is not an address this API will send to, so no staff notification was sent for a service request.");
        }

        await tx.CommitAsync(ct);

        if (notificationId is not null)
        {
            await notifier.DeliverAsync(conn, notificationId.Value, email!, ct);
        }

        return Results.Created($"/api/v1/me/services/requests/{id}", new { id });
    }

    /// <summary>
    /// The owner changing their mind. The only status an owner may set, which is why it is its own
    /// route rather than a general "set the status" the staff endpoint also exposes.
    /// </summary>
    private static async Task<IResult> Withdraw(
        long id, ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var command = new SqlCommand(
            @"UPDATE dbo.service_requests
                 SET status = 'withdrawn', updated_at = SYSDATETIMEOFFSET()
               WHERE id = @id AND user_id = @user AND status IN ('new', 'in_review');
              SELECT @@ROWCOUNT;", conn);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("user", userId);

        /* Nothing changed means one of three things -- no such request, somebody else's, or already
           settled -- and all three get the same answer. Telling an owner that a request exists but
           is not theirs is telling them something about another business. */
        return (int)(await command.ExecuteScalarAsync(ct) ?? 0) == 0
            ? Results.NotFound(new { message = "No open request to withdraw." })
            : Results.NoContent();
    }

    internal static async Task<List<ServiceRequestDto>> ReadRequests(
        SqlConnection conn, SqlTransaction? tx, long userId, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"SELECT sr.id, sr.service_key, sr.listing_id, li.name, sr.status, sr.note,
                     sr.admin_note, sr.created_at, sr.updated_at
              FROM dbo.service_requests sr
              LEFT JOIN dbo.listings li ON li.id = sr.listing_id
              WHERE sr.user_id = @user
              ORDER BY sr.created_at DESC", conn, tx);
        command.Parameters.AddWithValue("user", userId);

        var items = new List<ServiceRequestDto>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var key = reader.GetString(1);
            items.Add(new ServiceRequestDto(
                reader.GetInt64(0),
                key,
                // The name from the catalogue, so wording changes do not need a data migration.
                OwnerServices.Find(key)?.Name ?? key,
                reader.IsDBNull(2) ? null : reader.GetInt64(2),
                reader.IsDBNull(3) ? null : reader.GetString(3),
                reader.GetString(4),
                reader.IsDBNull(5) ? null : reader.GetString(5),
                reader.IsDBNull(6) ? null : reader.GetString(6),
                reader.GetDateTimeOffset(7),
                reader.GetDateTimeOffset(8)));
        }
        return items;
    }
}
