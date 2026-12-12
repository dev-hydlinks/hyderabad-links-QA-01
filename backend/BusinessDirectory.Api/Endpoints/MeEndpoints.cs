using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Data;
using System.Security.Claims;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>Endpoints for the signed-in business owner, under /api/v1/me. Every route requires an owner access token.</summary>
public static class MeEndpoints
{
    /// <param name="NeedsOnboarding">
    /// True until the owner has registered (decision D24). Verifying the OTP creates the user row,
    /// so a signed-in owner with no name is one who has not finished registering yet. The rule lives
    /// here rather than in each website.
    /// </param>
    public sealed record MeDto(long Id, string Phone, string? Name, string? Email, bool NeedsOnboarding);

    public static RouteGroupBuilder MapMeEndpoints(this IEndpointRouteBuilder app)
    {
        /* RequireActiveAccount is the second gate, after the token's audience: a suspended owner is
           refused on every route here rather than fifteen minutes later when their access token
           runs out. See ActiveAccount for why it is a filter and not a clause in each query. */
        var group = app.MapGroup("/api/v1/me")
            .RequireAuthorization("Owner")
            .RequireActiveAccount(ActiveAccount.Owner);
        group.MapGet("", GetMe);
        group.MapOwnerOnboardingEndpoints();
        group.MapOwnerOverviewEndpoints();
        group.MapOwnerEnquiryEndpoints();
        group.MapOwnerProfileEndpoints();
        /* Asking for the account to be removed. Signed-in, because the token is what says
           whose account it is; the OTP inside confirms the person meant it. */
        group.MapOwnerAccountDeletionEndpoints();
        /* Favourites and reviews used to hang here. They are customer things, not owner things, and
           they moved to /api/v1/customer with the identity split: an owner saving a business or
           writing a review does it as a customer, on the customer sign-in. */
        group.MapOwnerListingEndpoints();
        group.MapOwnerSubscriptionOverview();   // every listing's plan in one request
        /* "My area is not listed": a request staff can work, rather than an email nobody sent. */
        group.MapOwnerSuggestionEndpoints();
        // The Services section: what an owner can ask us for, and what they have asked (S0044).
        group.MapOwnerServiceEndpoints();
        return group;
    }

    /// <summary>Reads the owner's user id from the validated token.</summary>
    public static bool TryGetUserId(ClaimsPrincipal user, out long userId)
    {
        var sub = user.FindFirst(JwtRegisteredClaimNames.Sub)?.Value;
        return long.TryParse(sub, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out userId);
    }

    private static async Task<IResult> GetMe(ClaimsPrincipal principal, SqlDatabase db, CancellationToken ct)
    {
        if (!TryGetUserId(principal, out var userId))
        {
            return Results.Unauthorized();
        }

        await using var command = db.CreateCommand("SELECT phone_e164, name, email FROM dbo.users WHERE id = @id AND status = 'active'");
        command.Parameters.AddWithValue("id", userId);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return Results.Unauthorized();
        }

        var name = reader.IsDBNull(1) ? null : reader.GetString(1);
        return Results.Ok(new MeDto(
            userId,
            reader.GetString(0),
            name,
            reader.IsDBNull(2) ? null : reader.GetString(2),
            NeedsOnboarding: name is null));
    }
}
