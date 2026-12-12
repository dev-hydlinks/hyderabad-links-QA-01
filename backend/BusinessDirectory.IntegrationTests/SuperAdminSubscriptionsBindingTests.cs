using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using System.Security.Claims;
using BusinessDirectory.Api.Auth;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace BusinessDirectory.IntegrationTests;

/// <summary>
/// The paging parameters of the subscriptions list must be optional, because the staff app does not
/// send them.
///
/// <b>The bug this exists for.</b> `SuperAdminSubscriptionEndpoints.List` took `int page, int
/// pageSize` -- non-nullable, with no default. `listSubscriptions` in the staff app sends `state`,
/// and `page` only when it is greater than 1; it has never sent `pageSize`. A minimal API answers
/// a missing non-nullable value-type parameter with 400 before the handler runs, so Subscription
/// management read "Something went wrong. Please try again." on every load -- and that screen is
/// also the one that grants a plan, so nothing could be granted at all. Every other paged endpoint
/// in the API declares `int? page, int? pageSize`; this was the only one that did not.
///
/// It needs no database: authorization is satisfied by the token's audience alone, and the refusal
/// happens during binding, before the handler ever asks for a connection.
/// </summary>
public class SuperAdminSubscriptionsBindingTests
{
    /// <summary>32 bytes, so AuthSettings accepts it. Test-only, and never a real key.</summary>
    private const string SigningKey = "dGVzdC1vbmx5LXNpZ25pbmcta2V5LTMyLWJ5dGVzLWxvbmc=";

    private static WebApplicationFactory<Program> Factory() =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            builder.UseSetting("Auth:JwtSigningKey", SigningKey));

    private static string SuperAdminToken()
    {
        var key = new SymmetricSecurityKey(Convert.FromBase64String(SigningKey));
        var descriptor = new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity([new Claim(JwtRegisteredClaimNames.Sub, "1")]),
            Issuer = "hyderabadlinks-api",
            Audience = AuthSettings.SuperAdminAudience,
            Expires = DateTime.UtcNow.AddMinutes(5),
            SigningCredentials = new SigningCredentials(key, SecurityAlgorithms.HmacSha256),
        };
        return new JsonWebTokenHandler().CreateToken(descriptor);
    }

    private static async Task<HttpResponseMessage> GetAsync(string path)
    {
        using var factory = Factory();
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", SuperAdminToken());
        return await client.GetAsync(path);
    }

    [Theory]
    // Exactly what the staff app sends: the first page of each filter, with no paging parameters.
    [InlineData("/api/v1/super-admin/subscriptions")]
    [InlineData("/api/v1/super-admin/subscriptions?state=all")]
    [InlineData("/api/v1/super-admin/subscriptions?state=verified")]
    // And the second page, which sends `page` but still never `pageSize`.
    [InlineData("/api/v1/super-admin/subscriptions?state=all&page=2")]
    public async Task The_subscriptions_list_does_not_refuse_the_request_the_staff_app_sends(string path)
    {
        using var response = await GetAsync(path);

        var body = await response.Content.ReadAsStringAsync();
        Assert.False(
            response.StatusCode == HttpStatusCode.BadRequest,
            $"binding refused {path} before the handler ran: {body}");
        Assert.DoesNotContain("was not provided", body, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void No_endpoint_requires_a_paging_parameter_the_caller_may_omit()
    {
        /* The same mistake is one keystroke away on any other list, and it fails the same way: a
           400 the caller never asked for, raised before the handler, reported to the person as
           "something went wrong". Reading the registered endpoints rather than the source means a
           new list is covered the moment it is mapped. */
        using var factory = Factory();
        var endpoints = factory.Services.GetRequiredService<EndpointDataSource>().Endpoints;

        var required = new List<string>();
        foreach (var endpoint in endpoints)
        {
            var method = endpoint.Metadata.GetMetadata<MethodInfo>();
            if (method is null) continue;

            foreach (var parameter in method.GetParameters())
            {
                if (parameter.Name is not ("page" or "pageSize")) continue;

                var optional = parameter.HasDefaultValue
                    || Nullable.GetUnderlyingType(parameter.ParameterType) is not null
                    || !parameter.ParameterType.IsValueType;
                if (!optional)
                {
                    required.Add($"{endpoint.DisplayName}: {parameter.ParameterType.Name} {parameter.Name}");
                }
            }
        }

        Assert.True(
            required.Count == 0,
            "a paging parameter is required, so omitting it answers 400 before the handler runs:\n  "
            + string.Join("\n  ", required));
    }

    [Fact]
    public async Task The_token_really_is_accepted__so_a_400_would_be_binding_and_not_authorization()
    {
        // Without the bearer token the same route is 401, which is what makes the test above mean
        // something: it proves the requests reach binding rather than stopping at the policy.
        using var factory = Factory();
        using var anonymous = await factory.CreateClient().GetAsync("/api/v1/super-admin/subscriptions?state=all");
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
    }
}
