using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Users;

namespace XarpTime.Api.Tests;

[Collection(ApiCollection.Name)]
public class AccessTests(ApiFixture api)
{
    [Fact]
    public async Task Without_sign_in_the_api_answers_401()
    {
        var response = await api.Client().GetAsync("/api/auth/me");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task An_employee_cannot_open_admin_data()
    {
        var client = await api.SignedInAs(DevSeed.EmployeeEmail);
        var response = await client.GetAsync("/api/admin/users");
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task An_admin_can_open_admin_data()
    {
        var client = await api.SignedInAs(DevSeed.AdminEmail);
        var response = await client.GetAsync("/api/admin/users");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains(DevSeed.EmployeeEmail, await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task A_deactivated_person_loses_access_at_once()
    {
        var user = await api.AddUser();
        var client = await api.SignedInAs(user.Email);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/auth/me")).StatusCode);

        await api.Change(user, u => u.IsActive = false);

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/me")).StatusCode);
    }

    [Fact]
    public async Task A_deactivated_person_cannot_sign_in()
    {
        var user = await api.AddUser();
        await api.Change(user, u => u.IsActive = false);
        var response = await api.Client().PostAsJsonAsync("/api/auth/dev-login", new { email = user.Email });
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task A_changed_role_takes_effect_in_the_same_session()
    {
        var user = await api.AddUser(UserRole.Admin);
        var client = await api.SignedInAs(user.Email);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/admin/users")).StatusCode);

        await api.Change(user, u => u.Role = UserRole.Employee);

        Assert.Equal(HttpStatusCode.Forbidden, (await client.GetAsync("/api/admin/users")).StatusCode);
    }

    [Fact]
    public async Task After_sign_out_the_session_is_over()
    {
        var client = await api.SignedInAs(DevSeed.EmployeeEmail);
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync("/api/auth/logout", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/auth/me")).StatusCode);
    }

    [Fact]
    public async Task A_change_without_our_header_is_refused()
    {
        var client = api.Development.CreateClient();
        var response = await client.PostAsJsonAsync("/api/auth/dev-login", new { email = DevSeed.AdminEmail });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task An_unknown_api_address_is_404_and_not_a_page()
    {
        var client = await api.SignedInAs(DevSeed.EmployeeEmail);
        var response = await client.GetAsync("/api/does-not-exist");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Theory]
    [InlineData("/api/auth/dev-users")]
    [InlineData("/openapi/v1.json")]
    public async Task Development_addresses_do_not_exist_in_production(string address)
    {
        var client = api.Production.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });
        var response = await client.GetAsync(address);
        Assert.False(response.IsSuccessStatusCode, $"{address} answered {response.StatusCode}");
    }

    [Fact]
    public async Task Sign_in_without_a_password_does_not_exist_in_production()
    {
        var client = api.Production.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });
        client.DefaultRequestHeaders.Add(RequestHeaderGuard.HeaderName, "1");
        var response = await client.PostAsJsonAsync("/api/auth/dev-login", new { email = DevSeed.AdminEmail });
        Assert.False(response.IsSuccessStatusCode);
        Assert.False(response.Headers.Contains("Set-Cookie"));
    }

    [Fact]
    public void In_production_the_session_cookie_needs_https()
    {
        var cookie = api.Production.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>()
            .Get(CookieAuthenticationDefaults.AuthenticationScheme).Cookie;
        Assert.Equal(CookieSecurePolicy.Always, cookie.SecurePolicy);
        Assert.True(cookie.HttpOnly);
        Assert.Equal(SameSiteMode.Lax, cookie.SameSite);
    }

    /// <summary>Fails when someone adds an endpoint and forgets to say who may use it.</summary>
    [Fact]
    public void Every_endpoint_says_who_may_use_it()
    {
        string[] open = ["/health", "/api/auth/dev-users", "/api/auth/dev-login", "/openapi/{documentName}.json", "{*path:nonfile}"];

        var endpoints = api.Development.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>().ToList();
        Assert.NotEmpty(endpoints);

        foreach (var endpoint in endpoints)
        {
            var route = endpoint.RoutePattern.RawText!;
            if (endpoint.Metadata.GetMetadata<IAllowAnonymous>() is not null)
            {
                Assert.Contains(route, open);
                continue;
            }

            var policies = endpoint.Metadata.GetOrderedMetadata<IAuthorizeData>().Select(a => a.Policy).ToList();
            Assert.True(policies.Count > 0, $"{route} has no policy");
            if (route.StartsWith("/api/admin")) Assert.Contains(Policies.Admin, policies);
        }
    }
}
