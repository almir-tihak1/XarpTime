using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using NodaTime.Serialization.SystemTextJson;
using Testcontainers.PostgreSql;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Users;

namespace XarpTime.Api.Tests;

/// <summary>The app against a real PostgreSQL in Docker, started once for all tests.</summary>
public sealed class ApiFixture : IAsyncLifetime
{
    /// <summary>Reads API answers the way the React app does.</summary>
    public static readonly JsonSerializerOptions Json = CreateJson();

    private readonly PostgreSqlContainer database = new PostgreSqlBuilder("postgres:18.6").Build();

    public WebApplicationFactory<Program> Development { get; private set; } = null!;

    public WebApplicationFactory<Program> Production { get; private set; } = null!;

    public async Task InitializeAsync()
    {
        await database.StartAsync();
        Development = CreateApp("Development");
        Production = CreateApp("Production");
        _ = Development.Server; // runs the migrations and the development people
    }

    public async Task DisposeAsync()
    {
        await Development.DisposeAsync();
        await Production.DisposeAsync();
        await database.DisposeAsync();
    }

    /// <summary>A client that sends the header every change needs.</summary>
    public HttpClient Client()
    {
        var client = Development.CreateClient();
        client.DefaultRequestHeaders.Add(RequestHeaderGuard.HeaderName, "1");
        return client;
    }

    public async Task<HttpClient> SignedInAs(string email)
    {
        var client = Client();
        var response = await client.PostAsJsonAsync("/api/auth/dev-login", new { email });
        response.EnsureSuccessStatusCode();
        return client;
    }

    public async Task<User> AddUser(UserRole role = UserRole.Employee)
    {
        var user = new User
        {
            Email = $"{Guid.NewGuid():n}@test.local",
            DisplayName = "Test person",
            Role = role,
            EmployedFrom = new LocalDate(2026, 1, 1),
            CreatedAt = SystemClock.Instance.GetCurrentInstant(),
        };
        await InDatabase(async db =>
        {
            db.Users.Add(user);
            await db.SaveChangesAsync();
        });
        return user;
    }

    public async Task Change(User user, Action<User> change) => await InDatabase(async db =>
    {
        change(await db.Users.SingleAsync(u => u.Id == user.Id));
        await db.SaveChangesAsync();
    });

    public async Task InDatabase(Func<AppDbContext, Task> work)
    {
        using var scope = Development.Services.CreateScope();
        await work(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    }

    /// <summary>An empty database of its own, for work that would get in the way of the other tests.</summary>
    public async Task<AppDbContext> FreshDatabaseAsync()
    {
        var name = $"fresh_{Guid.NewGuid():n}";
        await using (var connection = new Npgsql.NpgsqlConnection(database.GetConnectionString()))
        {
            await connection.OpenAsync();
            await using var create = new Npgsql.NpgsqlCommand($"create database {name}", connection);
            await create.ExecuteNonQueryAsync();
        }
        var connectionString = new Npgsql.NpgsqlConnectionStringBuilder(database.GetConnectionString()) { Database = name }.ConnectionString;
        var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(connectionString, npgsql => npgsql.UseNodaTime())
            .UseSnakeCaseNamingConvention()
            .Options);
        await db.Database.MigrateAsync();
        return db;
    }

    private static JsonSerializerOptions CreateJson()
    {
        var json = new JsonSerializerOptions(JsonSerializerDefaults.Web).ConfigureForNodaTime(DateTimeZoneProviders.Tzdb);
        json.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
        return json;
    }

    private WebApplicationFactory<Program> CreateApp(string environment) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(host => host
            .UseEnvironment(environment)
            .UseSetting("ConnectionStrings:Database", database.GetConnectionString()));
}

[CollectionDefinition(Name)]
public class ApiCollection : ICollectionFixture<ApiFixture>
{
    public const string Name = "api";
}
