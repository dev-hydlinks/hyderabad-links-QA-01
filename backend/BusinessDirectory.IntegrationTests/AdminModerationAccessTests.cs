using System.Net;
using System.Net.Http.Json;
using BusinessDirectory.Api.Auth;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace BusinessDirectory.IntegrationTests;

// Access control and request validation for the admin surface. Nothing here reaches the database:
// every assertion is about a request that must be refused before any SQL runs, which is why these
// tests pass in CI, where no database exists. SQL behaviour is checked by
// database/sqlserver/checks/admin_moderation_smoke.sql instead.
public class AdminModerationAccessTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    private readonly WebApplicationFactory<Program> _factory = factory;
    private readonly HttpClient _client = factory.CreateClient();

    /// <summary>A genuine owner token, signed with the running app's own key.</summary>
    private string OwnerToken() => _factory.Services.GetRequiredService<TokenService>().CreateAccessToken(42).Token;

    private async Task<HttpResponseMessage> Send(HttpMethod method, string path, string? bearer = null, object? body = null)
    {
        var request = new HttpRequestMessage(method, path);
        if (bearer is not null)
        {
            request.Headers.Authorization = new("Bearer", bearer);
        }
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }
        return await _client.SendAsync(request);
    }

    // ---------------------------------------------------------------- anonymous callers
    [Theory]
    [InlineData("GET", "/api/v1/admin/me")]
    [InlineData("GET", "/api/v1/admin/listings")]
    [InlineData("GET", "/api/v1/admin/listings?status=active")]
    [InlineData("GET", "/api/v1/admin/listings/1")]
    [InlineData("POST", "/api/v1/admin/listings/1/approve")]
    [InlineData("POST", "/api/v1/admin/listings/1/reject")]
    [InlineData("GET", "/api/v1/admin/categories")]
    [InlineData("POST", "/api/v1/admin/categories")]
    [InlineData("PUT", "/api/v1/admin/categories/1")]
    [InlineData("DELETE", "/api/v1/admin/categories/1")]
    [InlineData("GET", "/api/v1/admin/cities")]
    [InlineData("GET", "/api/v1/admin/localities")]
    [InlineData("POST", "/api/v1/admin/localities")]
    [InlineData("PUT", "/api/v1/admin/localities/1")]
    [InlineData("DELETE", "/api/v1/admin/localities/1")]
    public async Task Every_admin_route_refuses_an_anonymous_caller(string method, string path)
    {
        var response = await Send(new HttpMethod(method), path, body: new { name = "X" });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task A_forged_token_is_refused()
    {
        var response = await Send(HttpMethod.Get, "/api/v1/admin/listings",
            "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.invalidsignature");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    // ---------------------------------------------------------------- the audience split
    [Theory]
    [InlineData("GET", "/api/v1/admin/me")]
    [InlineData("GET", "/api/v1/admin/listings")]
    [InlineData("GET", "/api/v1/admin/listings/1")]
    [InlineData("POST", "/api/v1/admin/listings/1/approve")]
    [InlineData("POST", "/api/v1/admin/listings/1/reject")]
    [InlineData("GET", "/api/v1/admin/categories")]
    [InlineData("POST", "/api/v1/admin/categories")]
    [InlineData("PUT", "/api/v1/admin/categories/1")]
    [InlineData("DELETE", "/api/v1/admin/categories/1")]
    [InlineData("GET", "/api/v1/admin/localities")]
    [InlineData("POST", "/api/v1/admin/localities")]
    [InlineData("GET", "/api/v1/admin/listings/1/alerts")]
    [InlineData("POST", "/api/v1/admin/listings/1/alerts")]
    public async Task A_valid_owner_token_is_refused_on_every_admin_route(string method, string path)
    {
        // The token is real and correctly signed; only its audience is wrong. Nothing reaches the
        // handler, so an owner can never moderate — or touch the taxonomy — with their session.
        var response = await Send(new HttpMethod(method), path, OwnerToken(), new { name = "X" });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    // ---------------------------------------------------------------- creating and removing have moved
    [Theory]
    [InlineData("POST", "/api/v1/admin/listings")]
    [InlineData("DELETE", "/api/v1/admin/listings/1")]
    public async Task An_admin_cannot_create_or_remove_a_listing_at_all(string method, string path)
    {
        /* These routes used to exist here. An admin reviews what owners submit; adding a business
           by hand and removing one are super-admin work on /api/v1/super-admin/listings. The route
           is gone rather than merely refused, so the answer is 404 or 405 and not 401 -- asserted
           explicitly, because a route quietly reappearing is exactly the regression that would put
           listing creation back on the admin surface.

           PUT is no longer on this list, and that is a deliberate change rather than a hole: it is
           now `listings.edit.moderated`, an admin-surface permission that corrects the facts of a
           published listing and cannot rename it, touch what the Verified plan sells, or change its
           status. The two assertions below are what keep that narrow.

           What makes this safe to assert by route shape alone: an admin token that does not hold
           the permission is refused by `AdminAccess.Authorize` reading the database, which these
           tests cannot reach -- so the refusal they *can* prove is the one the handler takes first,
           authentication. The permission half is pinned by AdminPermissionBindingTests and by
           database/sqlserver/checks/admin_permissions_smoke.sql. */
        var response = await Send(new HttpMethod(method), path, body: new { name = "X" });

        Assert.Contains(response.StatusCode, new[] { HttpStatusCode.NotFound, HttpStatusCode.MethodNotAllowed });
    }

    [Fact]
    public async Task Correcting_a_listing_still_needs_an_admin_token()
    {
        // The new PUT is a route now, so the thing to prove is that it is not an open one.
        var anonymous = await Send(HttpMethod.Put, "/api/v1/admin/listings/1", body: new { phonePrimary = "+919999900001" });
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);

        var asOwner = await Send(HttpMethod.Put, "/api/v1/admin/listings/1", OwnerToken(), new { phonePrimary = "+919999900001" });
        Assert.Equal(HttpStatusCode.Unauthorized, asOwner.StatusCode);
    }

    [Fact]
    public void The_correction_request_cannot_carry_what_this_surface_may_not_change()
    {
        /* Asserted on the request type, because this is the whole of the boundary and a form is
           easier to add than to notice. A `Name` on this record would move the public URL; a
           `ManagedBy` would hand out what the Verified plan sells; a `Status` would bypass the
           approve, reject, suspend and reinstate routes and the notifications they send. */
        var fields = typeof(Api.Endpoints.AdminListingEndpoints.ModeratedEditRequest)
            .GetProperties()
            .Select(property => property.Name)
            .ToArray();

        foreach (var forbidden in new[] { "Name", "ManagedBy", "Status", "Slug", "FeaturedAt", "LocalitySlug", "CitySlug" })
        {
            Assert.DoesNotContain(forbidden, fields);
        }

        // And it does carry the things a correction is actually made of.
        foreach (var expected in new[] { "PhonePrimary", "AddressLine", "CategorySlug", "Description" })
        {
            Assert.Contains(expected, fields);
        }
    }

    // ---------------------------------------------------------------- the homepage is not admin work
    [Theory]
    [InlineData("GET", "/api/v1/admin/listings/featured")]
    [InlineData("PUT", "/api/v1/admin/listings/1/featured")]
    [InlineData("DELETE", "/api/v1/admin/listings/1/featured")]
    public async Task Choosing_the_featured_shelf_is_not_on_the_admin_surface(string method, string path)
    {
        /* Featured is curated on /api/v1/super-admin/listings and nowhere else (S0017). As with
           listing writes above, the route does not exist here at all rather than existing and
           refusing: 404 or 405, never 401. An ordinary admin holds listings.alert and not
           listings.feature, and the route being absent means even a mistaken grant changes nothing.

           Trending has no route on either surface, because nobody may choose it. */
        var response = await Send(new HttpMethod(method), path);

        Assert.Contains(response.StatusCode, new[] { HttpStatusCode.NotFound, HttpStatusCode.MethodNotAllowed });
    }

    [Fact]
    public async Task An_owner_token_is_turned_away_by_authentication_not_by_a_handler()
    {
        // The refusal must come from the authentication layer, before any handler runs: that is what
        // proves the audience split is doing the work. A challenge header is only sent in that case.
        var response = await Send(HttpMethod.Get, "/api/v1/admin/listings", OwnerToken());

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Contains("Bearer", response.Headers.WwwAuthenticate.Select(h => h.Scheme));
    }

    // ---------------------------------------------------------------- sign-in validation
    [Theory]
    [InlineData("", "a long enough passphrase")]
    [InlineData("   ", "a long enough passphrase")]
    [InlineData("not-an-email", "a long enough passphrase")]
    [InlineData("admin@example.com", "")]
    public async Task Signing_in_with_an_unusable_email_or_password_is_refused(string email, string password)
    {
        var response = await Send(HttpMethod.Post, "/api/v1/auth/admin/login", body: new { email, password });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Signing_in_without_a_body_is_rejected()
    {
        var response = await _client.PostAsync("/api/v1/auth/admin/login", null);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task The_sign_in_failure_message_does_not_say_which_part_was_wrong()
    {
        var response = await Send(HttpMethod.Post, "/api/v1/auth/admin/login",
            body: new { email = "not-an-email", password = "a long enough passphrase" });
        var body = await response.Content.ReadAsStringAsync();

        Assert.Contains("incorrect", body, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("unknown", body, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("password_hash", body, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task There_is_no_admin_sign_up_endpoint()
    {
        // Admin accounts are invite-only; the first one is created by the command-line bootstrap.
        foreach (var path in new[] { "/api/v1/auth/admin/register", "/api/v1/auth/admin/signup", "/api/v1/admin/admins" })
        {
            var response = await _client.PostAsJsonAsync(path, new { email = "new@example.com" });
            Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        }
    }

    [Fact]
    public async Task Refreshing_without_a_token_is_unauthorised()
    {
        var response = await Send(HttpMethod.Post, "/api/v1/auth/admin/refresh", body: new { refreshToken = "" });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Signing_out_without_a_token_says_nothing_either_way()
    {
        var response = await Send(HttpMethod.Post, "/api/v1/auth/admin/logout", body: new { refreshToken = "" });

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    // ---------------------------------------------------------------- the admin site is never indexed
    [Fact]
    public async Task Admin_responses_are_not_cacheable()
    {
        var response = await Send(HttpMethod.Get, "/api/v1/admin/listings");

        Assert.Contains("no-store", response.Headers.GetValues("Cache-Control").Single());
    }
}
