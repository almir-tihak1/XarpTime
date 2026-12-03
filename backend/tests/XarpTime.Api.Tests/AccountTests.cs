using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Core.Users;

namespace XarpTime.Api.Tests;

[Collection(ApiCollection.Name)]
public class AccountTests(ApiFixture api)
{
    [Fact]
    public async Task Me_shows_the_signed_in_person()
    {
        var user = await api.AddUser(UserRole.Admin);
        var client = await api.SignedInAs(user.Email);

        var me = await client.GetFromJsonAsync<JsonElement>("/api/auth/me");

        Assert.Equal(user.Id, me.GetProperty("id").GetGuid());
        Assert.Equal(user.Email, me.GetProperty("email").GetString());
        Assert.Equal("admin", me.GetProperty("role").GetString());
        Assert.Equal("bs", me.GetProperty("language").GetString());
    }

    [Fact]
    public async Task The_email_may_be_typed_in_capitals()
    {
        var user = await api.AddUser();
        var response = await api.Client().PostAsJsonAsync("/api/auth/dev-login", new { email = $" {user.Email.ToUpperInvariant()} " });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task A_person_who_was_not_added_cannot_sign_in()
    {
        var response = await api.Client().PostAsJsonAsync("/api/auth/dev-login", new { email = "nobody@test.local" });
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task The_chosen_language_is_remembered()
    {
        var user = await api.AddUser();
        var client = await api.SignedInAs(user.Email);

        var response = await client.PutAsJsonAsync("/api/auth/me/language", new { language = "en" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var again = await api.SignedInAs(user.Email);
        var me = await again.GetFromJsonAsync<JsonElement>("/api/auth/me");
        Assert.Equal("en", me.GetProperty("language").GetString());
    }

    [Theory]
    [InlineData("de")]
    [InlineData("")]
    public async Task An_unsupported_language_is_refused(string language)
    {
        var client = await api.SignedInAs((await api.AddUser()).Email);
        var response = await client.PutAsJsonAsync("/api/auth/me/language", new { language });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task The_database_refuses_a_second_person_with_the_same_email()
    {
        var user = await api.AddUser();
        await Assert.ThrowsAsync<DbUpdateException>(() => api.InDatabase(async db =>
        {
            db.Users.Add(new User { Email = user.Email, DisplayName = "Copy", EmployedFrom = new LocalDate(2026, 1, 1) });
            await db.SaveChangesAsync();
        }));
    }

    [Fact]
    public async Task Health_is_ok_while_the_database_answers()
    {
        var response = await api.Client().GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }
}
