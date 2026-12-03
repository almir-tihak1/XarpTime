using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NodaTime;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Account;
using XarpTime.Core.Users;

namespace XarpTime.Api.Tests;

[Collection(ApiCollection.Name)]
public class MicrosoftSignInTests(ApiFixture api)
{
    private HttpClient ProductionClient() => api.Production.CreateClient(new WebApplicationFactoryClientOptions
    {
        BaseAddress = new Uri("https://localhost"),
        AllowAutoRedirect = false,
    });

    [Fact]
    public async Task The_published_app_offers_only_Microsoft_sign_in()
    {
        var methods = await ProductionClient().GetFromJsonAsync<SignInMethods>("/api/auth/methods", ApiFixture.Json);
        Assert.Equal(new SignInMethods(Microsoft: true, Dev: false), methods);
    }

    [Fact]
    public async Task Development_offers_the_development_sign_in()
    {
        var methods = await api.Client().GetFromJsonAsync<SignInMethods>("/api/auth/methods", ApiFixture.Json);
        Assert.Equal(new SignInMethods(Microsoft: false, Dev: true), methods);
    }

    [Fact]
    public async Task Sign_in_goes_to_the_company_tenant_with_a_code_and_pkce()
    {
        var response = await ProductionClient().GetAsync("/api/auth/microsoft?returnUrl=%2Fhours");

        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        var target = response.Headers.Location!;
        Assert.StartsWith($"https://login.microsoftonline.com/{ApiFixture.TestTenant}/oauth2/v2.0/authorize", target.ToString());
        var query = System.Web.HttpUtility.ParseQueryString(target.Query);
        Assert.Equal(ApiFixture.TestClient, query["client_id"]);
        Assert.Equal("code", query["response_type"]);
        // The code comes back in the address: Microsoft's default for a code, so the parameter is left out.
        Assert.Null(query["response_mode"]);
        Assert.Equal("https://localhost/signin-oidc", query["redirect_uri"]);
        Assert.Equal("S256", query["code_challenge_method"]);
        Assert.Equal("select_account", query["prompt"]);
        Assert.Equal(["email", "openid", "profile"], query["scope"]!.Split(' ').Order());
        // Nothing of ours is set but the short-lived cookies that tie the answer to this request.
        Assert.DoesNotContain(response.Headers.GetValues("Set-Cookie"), cookie => cookie.StartsWith("__Host-xarp.session"));
    }

    [Theory]
    [InlineData("/hours?person=1", "/hours?person=1")]
    [InlineData(null, "/")]
    [InlineData("", "/")]
    [InlineData("//evil.example", "/")]
    [InlineData("/\\evil.example", "/")]
    [InlineData("https://evil.example/", "/")]
    [InlineData("hours", "/")]
    public void After_sign_in_the_browser_stays_in_the_app(string? asked, string expected) =>
        Assert.Equal(expected, MicrosoftSignIn.SafeReturnAddress(asked));

    [Fact]
    public async Task The_first_sign_in_links_the_account_by_email()
    {
        var user = await api.AddUser();
        var account = Guid.NewGuid();

        var match = await Match(account, user.Email.ToUpperInvariant());

        Assert.Equal(user.Id, match.User?.Id);
        await api.InDatabase(async db =>
        {
            Assert.Equal(account, (await db.Users.SingleAsync(u => u.Id == user.Id)).EntraObjectId);
            Assert.True(await db.AuditLog.AnyAsync(a => a.Entity == "person" && a.EntityId == user.Id.ToString() && a.Action == "linked"));
        });
    }

    [Fact]
    public async Task A_linked_account_is_found_even_after_the_email_changes()
    {
        var user = await api.AddUser();
        var account = Guid.NewGuid();
        await Match(account, user.Email);
        await api.Change(user, u => u.Email = $"{Guid.NewGuid():n}@test.local");

        var match = await Match(account, "old-address@test.local");

        Assert.Equal(user.Id, match.User?.Id);
    }

    [Fact]
    public async Task Someone_not_in_the_app_cannot_enter()
    {
        var match = await Match(Guid.NewGuid(), "stranger@test.local");
        Assert.Equal(new SignInMatch(null, SignInProblem.Unknown), match);
    }

    [Fact]
    public async Task A_switched_off_person_cannot_enter()
    {
        var user = await api.AddUser();
        var account = Guid.NewGuid();
        await Match(account, user.Email);
        await api.Change(user, u => u.IsActive = false);

        Assert.Equal(SignInProblem.Inactive, (await Match(account, user.Email)).Problem);

        var neverSignedIn = await api.AddUser();
        await api.Change(neverSignedIn, u => u.IsActive = false);
        Assert.Equal(SignInProblem.Inactive, (await Match(Guid.NewGuid(), neverSignedIn.Email)).Problem);
    }

    [Fact]
    public async Task Another_account_with_the_same_email_cannot_take_a_linked_persons_place()
    {
        var user = await api.AddUser();
        await Match(Guid.NewGuid(), user.Email);

        var match = await Match(Guid.NewGuid(), user.Email);

        Assert.Equal(new SignInMatch(null, SignInProblem.Taken), match);
    }

    [Fact]
    public void The_published_app_does_not_start_without_Microsoft_sign_in()
    {
        using var app = api.App("Production", new Dictionary<string, string?>());
        var problem = Assert.ThrowsAny<Exception>(() => app.Server);
        Assert.Contains("Microsoft sign-in is not configured", problem.ToString());
    }

    [Fact]
    public async Task An_empty_database_gets_its_first_admin_and_only_then()
    {
        await using var db = await api.FreshDatabaseAsync();
        var clock = SystemClock.Instance;

        await ProductionSetup.AddFirstAdminAsync(db, clock, " Boss@Company.Example ", "The Boss", NullLogger.Instance);
        await ProductionSetup.AddFirstAdminAsync(db, clock, "second@company.example", null, NullLogger.Instance);

        var admin = Assert.Single(await db.Users.ToListAsync());
        Assert.Equal("boss@company.example", admin.Email);
        Assert.Equal("The Boss", admin.DisplayName);
        Assert.Equal(UserRole.Admin, admin.Role);
        Assert.True(admin.IsActive);
    }

    private async Task<SignInMatch> Match(Guid account, string email)
    {
        SignInMatch? match = null;
        await api.InDatabase(async db => match = await MicrosoftSignIn.MatchAsync(db, SystemClock.Instance, account, email, CancellationToken.None));
        return match!;
    }
}
