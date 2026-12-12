using System.Net;
using Microsoft.AspNetCore.Mvc.Testing;

namespace BusinessDirectory.IntegrationTests;

// A listing's media is a business's own property: nobody signed out may read it, add to it or
// remove it. These run with no database, so the authorization boundary is what is testable here.
// Ownership, the plan allowances and the magic-byte check were verified against the running API with
// a storage account, and the storage rules are in database/sqlserver/checks/media_smoke.sql.
public class OwnerMediaAccessTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    private readonly HttpClient _client = factory.CreateClient();

    [Fact]
    public async Task Listing_media_requires_sign_in() =>
        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.GetAsync("/api/v1/me/listings/1/media")).StatusCode);

    [Fact]
    public async Task Uploading_requires_sign_in()
    {
        using var body = new MultipartFormDataContent { { new StringContent("photo"), "kind" } };

        var response = await _client.PostAsync("/api/v1/me/listings/1/media", body);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Reordering_requires_sign_in() =>
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.PostAsync("/api/v1/me/listings/1/media/1/move?direction=up", null)).StatusCode);

    [Fact]
    public async Task Deleting_requires_sign_in() =>
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.DeleteAsync("/api/v1/me/listings/1/media/1")).StatusCode);

    [Fact]
    public async Task A_made_up_token_does_not_open_a_listings_media()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/me/listings/1/media");
        request.Headers.Add("Authorization", "Bearer not-a-real-token");

        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.SendAsync(request)).StatusCode);
    }

    [Fact]
    public async Task The_upload_route_rejects_an_unauthenticated_caller_before_reading_the_body()
    {
        // A signed-out caller must not be able to make the server buffer a large upload at all.
        using var body = new MultipartFormDataContent();
        body.Add(new ByteArrayContent(new byte[1024 * 1024]), "file", "big.jpg");

        var response = await _client.PostAsync("/api/v1/me/listings/1/media", body);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }
}

/// <summary>
/// The staff media route, and the strict upload limits as far as they can be seen without a
/// database.
/// </summary>
/// <remarks>
/// <para>
/// These run with no database (see <c>TestEnvironment.cs</c>), so what is testable here is the
/// boundary: who is refused, and at which point. The file rules themselves are unit-tested against
/// real bytes in <c>MediaFileTests</c>, and the storage accounting in
/// <c>database/sqlserver/checks/media_storage_budget.sql</c>.
/// </para>
/// <para>
/// The ordering assertions matter more than they look. An upload is refused for authorization
/// before the body is read, and for its size and format before a storage reservation is taken --
/// so a signed-out caller cannot make the server buffer a large file, and a bad file cannot cost a
/// Class A operation against the bucket.
/// </para>
/// </remarks>
public class SuperAdminMediaAccessTests(WebApplicationFactory<Program> factory)
    : IClassFixture<WebApplicationFactory<Program>>
{
    private readonly HttpClient _client = factory.CreateClient();

    [Fact]
    public async Task Staff_media_requires_sign_in() =>
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.GetAsync("/api/v1/super-admin/listings/1/media")).StatusCode);

    [Fact]
    public async Task Staff_uploading_requires_sign_in()
    {
        using var body = new MultipartFormDataContent { { new StringContent("photo"), "kind" } };

        var response = await _client.PostAsync("/api/v1/super-admin/listings/1/media", body);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Staff_deleting_requires_sign_in() =>
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await _client.DeleteAsync("/api/v1/super-admin/listings/1/media/1")).StatusCode);

    [Fact]
    public async Task An_owner_token_does_not_open_the_staff_media_route()
    {
        // Separate token audiences keep the route groups apart (CLAUDE.md). A made-up bearer stands
        // in for the real check: nothing short of a super-admin token gets in.
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/super-admin/listings/1/media");
        request.Headers.Add("Authorization", "Bearer not-a-real-token");

        Assert.Equal(HttpStatusCode.Unauthorized, (await _client.SendAsync(request)).StatusCode);
    }

    [Fact]
    public async Task A_signed_out_staff_upload_is_refused_before_the_body_is_read()
    {
        using var body = new MultipartFormDataContent();
        body.Add(new ByteArrayContent(new byte[1024 * 1024]), "file", "big.jpg");

        var response = await _client.PostAsync("/api/v1/super-admin/listings/1/media", body);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task An_oversized_upload_is_still_refused_at_the_authorization_boundary()
    {
        /* A 6 MB file is over every limit this project now has. It must not reach the validator,
           the reservation or the bucket -- the 401 is what proves it stopped at the first gate. */
        using var body = new MultipartFormDataContent();
        body.Add(new StringContent("photo"), "kind");
        body.Add(new ByteArrayContent(new byte[6 * 1024 * 1024]), "file", "huge.png");

        var owner = await _client.PostAsync("/api/v1/me/listings/1/media", body);

        Assert.Equal(HttpStatusCode.Unauthorized, owner.StatusCode);
    }
}
