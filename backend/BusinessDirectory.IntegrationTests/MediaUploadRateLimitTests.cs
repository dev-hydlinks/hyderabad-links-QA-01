using System.Net;
using Microsoft.AspNetCore.Mvc.Testing;

namespace BusinessDirectory.IntegrationTests;

/// <summary>
/// The upload routes carry a named rate-limit policy on top of the global per-IP limiter.
/// `RequireRateLimiting` on a route is easy to write and easy to get silently wrong -- a policy
/// registered under one name and required under another compiles, starts and limits nothing -- so
/// this asserts the limit from outside, over real HTTP, rather than by reading the wiring.
///
/// The two limits are deliberately far apart (20 a minute here against the global 300) so that a
/// 429 inside 25 requests can only have come from the upload policy.
/// </summary>
public class MediaUploadRateLimitTests(WebApplicationFactory<Program> factory)
    : IClassFixture<WebApplicationFactory<Program>>
{
    private const int PermitsPerMinute = 20;
    private const int Attempts = 25;

    [Fact]
    public async Task The_upload_route_refuses_a_burst_once_the_minute_allowance_is_spent()
    {
        // This class owns its own factory, so its own limiter partitions: no other test shares
        // the window, and the counts below are exact rather than approximate.
        var client = factory.CreateClient();
        var codes = new List<HttpStatusCode>();

        for (var i = 0; i < Attempts; i++)
        {
            // No credentials and no body. The limiter runs before authentication, so these are
            // refused as unauthorized until the allowance runs out and the limiter answers first.
            using var response = await client.PostAsync("/api/v1/me/listings/1/media", null);
            codes.Add(response.StatusCode);
        }

        Assert.Equal(PermitsPerMinute, codes.Count(code => code == HttpStatusCode.Unauthorized));
        Assert.Equal(Attempts - PermitsPerMinute, codes.Count(code => code == HttpStatusCode.TooManyRequests));

        // And in that order: the allowance is spent first, not interleaved.
        Assert.All(codes.Take(PermitsPerMinute), code => Assert.Equal(HttpStatusCode.Unauthorized, code));
        Assert.All(codes.Skip(PermitsPerMinute), code => Assert.Equal(HttpStatusCode.TooManyRequests, code));
    }
}
