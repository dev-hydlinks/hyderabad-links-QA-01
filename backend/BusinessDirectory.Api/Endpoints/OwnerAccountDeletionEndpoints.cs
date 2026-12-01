using System.Security.Claims;
using BusinessDirectory.Api.Auth;
using BusinessDirectory.Api.Data;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Endpoints;

/// <summary>
/// Asking for an account to be deleted, and taking that back.
/// </summary>
/// <remarks>
/// <para>
/// <b>Four routes, split across two audiences, and the split is the design.</b> Requesting
/// deletion is something a signed-in owner does, so it lives under <c>/api/v1/me</c> and the token
/// says who is asking. Revoking is something an owner who <i>cannot</i> sign in does -- the whole
/// point of the pending state is that no session is issued -- so it lives under the sign-in routes
/// and the OTP is what proves who is asking. There is no third way in: no session, no bearer token,
/// nothing that could be replayed.
/// </para>
/// <para>
/// <b>Each action has its own OTP purpose.</b> <c>OtpFlow.ConsumeCode</c> matches on purpose as
/// well as phone, so a code sent for signing in cannot be presented here to delete an account, and
/// a code sent to delete cannot be used to revoke. Without that, anyone who saw a login code in a
/// notification could use it to do something far worse than sign in.
/// </para>
/// </remarks>
public static class OwnerAccountDeletionEndpoints
{
    private const string InvalidCodeMessage = "That code is wrong or has expired. Please try again.";

    /// <summary>The signed-in half: ask for deletion. Mapped under the owner group.</summary>
    public static RouteGroupBuilder MapOwnerAccountDeletionEndpoints(this RouteGroupBuilder me)
    {
        var deletion = me.MapGroup("/deletion");
        deletion.MapPost("/otp/request", RequestCode);
        deletion.MapPost("", Confirm);
        return me;
    }

    /// <summary>The signed-out half: take it back. Mapped under the owner sign-in group.</summary>
    public static RouteGroupBuilder MapOwnerDeletionRevokeEndpoints(this RouteGroupBuilder auth)
    {
        var revoke = auth.MapGroup("/deletion/revoke");
        revoke.MapPost("/otp/request", RequestRevokeCode);
        revoke.MapPost("", Revoke);
        return auth;
    }

    public sealed record ConfirmRequest(string? Code);
    public sealed record RevokeRequest(string? Phone, string? Code);

    /// <summary>What the owner is told once the request is recorded.</summary>
    public sealed record RequestedDto(DateTimeOffset DeletionRequestedAt, DateTimeOffset DeletionScheduledFor);

    // ------------------------------------------------------------------ 1. send the code
    private static async Task<IResult> RequestCode(
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        AuthSettings settings,
        ISmsSender sms,
        ILoggerFactory loggers,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId)) return Results.Unauthorized();

        /* The number is read from the account, never taken from the request. A caller who could
           name the phone could have a deletion code sent to a number they control. */
        var phone = await OwnerPhoneAsync(db, userId, ct);
        if (phone is null) return Results.Unauthorized();

        var refusal = await OtpFlow.SendCode(
            AccountDeletion.RequestPurpose, phone, http, db, settings, sms,
            loggers.CreateLogger(typeof(OwnerAccountDeletionEndpoints)), ct);

        return refusal ?? Results.Accepted();
    }

    // ------------------------------------------------------------------ 2. confirm it
    private static async Task<IResult> Confirm(
        ConfirmRequest request,
        ClaimsPrincipal principal,
        HttpContext http,
        SqlDatabase db,
        AuthSettings settings,
        CancellationToken ct)
    {
        if (!MeEndpoints.TryGetUserId(principal, out var userId)) return Results.Unauthorized();
        if (string.IsNullOrWhiteSpace(request.Code))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["code"] = ["Enter the 6-digit code."] });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        var phone = await OwnerPhoneAsync(conn, tx, userId, ct);
        if (phone is null) return Results.Unauthorized();

        var outcome = await OtpFlow.ConsumeCode(
            AccountDeletion.RequestPurpose, phone, request.Code!, conn, tx, settings, ct);

        if (outcome is OtpFlow.CodeOutcome.RejectedAfterAttempt)
        {
            // The attempt counter must survive a wrong guess, or rolling back buys unlimited tries.
            await tx.CommitAsync(ct);
            return Results.Problem(InvalidCodeMessage, statusCode: StatusCodes.Status400BadRequest);
        }
        if (outcome is not OtpFlow.CodeOutcome.Ok)
        {
            return Results.Problem(InvalidCodeMessage, statusCode: StatusCodes.Status400BadRequest);
        }

        var pending = await AccountDeletion.RequestAsync(conn, tx, userId, ct);
        if (pending is null)
        {
            /* Null means the account is neither active nor pending -- suspended, or already
               finalised. A second confirmed request is not this case: RequestAsync reads the row
               back after its UPDATE, so an already-pending account answers with the deadline it
               already has, which is what keeps a retried submit from moving it. */
            await tx.CommitAsync(ct);
            return Results.Problem("This account cannot be deleted.", statusCode: StatusCodes.Status409Conflict);
        }

        /* Every session, not just this one. The request was verified by OTP, so the person in front
           of us meant it; any other browser still holding a refresh token must stop working too. */
        await using (var sessions = new SqlCommand(
            "DELETE FROM dbo.user_sessions WHERE user_id = @id", conn, tx))
        {
            sessions.Parameters.AddWithValue("id", userId);
            await sessions.ExecuteNonQueryAsync(ct);
        }

        await AuditLog.WriteAsync(
            conn, tx, userId, "account.deletion_requested", "user",
            userId.ToString(System.Globalization.CultureInfo.InvariantCulture), http,
            new { scheduledFor = pending.ScheduledFor, graceDays = AccountDeletion.GraceDays }, ct);

        await tx.CommitAsync(ct);
        return Results.Ok(new RequestedDto(pending.RequestedAt, pending.ScheduledFor));
    }

    // ------------------------------------------------------------------ 3. send the revoke code
    private static async Task<IResult> RequestRevokeCode(
        RevokeRequest request,
        HttpContext http,
        SqlDatabase db,
        AuthSettings settings,
        ISmsSender sms,
        ILoggerFactory loggers,
        CancellationToken ct)
    {
        if (!PhoneNumber.TryNormalizeIndia(request.Phone, out var phone))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]> { ["phone"] = ["Enter your 10-digit mobile number."] });
        }

        /* Sent whatever the account's state, and the answer is the same either way. Telling an
           unknown caller that a particular number has a deletion pending would be answering a
           question they have no business asking. */
        var refusal = await OtpFlow.SendCode(
            AccountDeletion.RevokePurpose, phone, http, db, settings, sms,
            loggers.CreateLogger(typeof(OwnerAccountDeletionEndpoints)), ct);

        return refusal ?? Results.Accepted();
    }

    // ------------------------------------------------------------------ 4. revoke
    private static async Task<IResult> Revoke(
        RevokeRequest request,
        HttpContext http,
        SqlDatabase db,
        AuthSettings settings,
        TokenService tokens,
        CancellationToken ct)
    {
        if (!PhoneNumber.TryNormalizeIndia(request.Phone, out var phone) || !OtpCodes.IsWellFormed(request.Code))
        {
            return Results.ValidationProblem(new Dictionary<string, string[]>
            {
                ["code"] = ["Enter your number and the 6-digit code."],
            });
        }

        await using var conn = await db.OpenConnectionAsync(ct);
        await using var tx = await conn.BeginSqlTransactionAsync(ct);

        var outcome = await OtpFlow.ConsumeCode(
            AccountDeletion.RevokePurpose, phone, request.Code!, conn, tx, settings, ct);

        if (outcome is OtpFlow.CodeOutcome.RejectedAfterAttempt)
        {
            await tx.CommitAsync(ct);
            return Results.Problem(InvalidCodeMessage, statusCode: StatusCodes.Status400BadRequest);
        }
        if (outcome is not OtpFlow.CodeOutcome.Ok)
        {
            return Results.Problem(InvalidCodeMessage, statusCode: StatusCodes.Status400BadRequest);
        }

        var account = await AccountDeletion.FindByPhoneAsync(conn, tx, phone, ct);
        if (account is null || account.Value.Status != AccountDeletion.PendingStatus)
        {
            /* No pending request to take back. A finalised account lands here too, and must: its
               number has been released, so this lookup finds either nothing or somebody else. */
            await tx.CommitAsync(ct);
            return Results.Problem(
                "There is no deletion to cancel for this number.",
                statusCode: StatusCodes.Status409Conflict);
        }

        var userId = account.Value.Id;
        if (!await AccountDeletion.RevokeAsync(conn, tx, userId, ct))
        {
            /* Lost a race with the finaliser, which locks the row before it acts. Refused rather
               than reported as success: the account is gone, and saying otherwise would send
               somebody to a dashboard that no longer exists. */
            await tx.CommitAsync(ct);
            return Results.Problem(
                "This account has already been deleted.",
                statusCode: StatusCodes.Status409Conflict);
        }

        var refreshToken = TokenService.NewRefreshToken();
        await SessionStore.Owner.Create(conn, tx, userId, refreshToken, settings, http, ct);

        await AuditLog.WriteAsync(
            conn, tx, userId, "account.deletion_revoked", "user",
            userId.ToString(System.Globalization.CultureInfo.InvariantCulture), http, new { }, ct);

        await tx.CommitAsync(ct);

        var (accessToken, expiresIn) = tokens.CreateAccessToken(userId);
        return Results.Ok(new OwnerAuthEndpoints.SessionDto(accessToken, refreshToken, expiresIn));
    }

    // ------------------------------------------------------------------ the owner's own number
    private static async Task<string?> OwnerPhoneAsync(SqlDatabase db, long userId, CancellationToken ct)
    {
        await using var conn = await db.OpenConnectionAsync(ct);
        return await OwnerPhoneAsync(conn, null, userId, ct);
    }

    private static async Task<string?> OwnerPhoneAsync(
        SqlConnection conn, SqlTransaction? tx, long userId, CancellationToken ct)
    {
        await using var read = new SqlCommand(
            "SELECT phone_e164 FROM dbo.users WHERE id = @id AND status = 'active'", conn, tx);
        read.Parameters.AddWithValue("id", userId);
        return (string?)await read.ExecuteScalarAsync(ct);
    }
}
