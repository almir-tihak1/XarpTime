using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Serialization.SystemTextJson;
using XarpTime.Api;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Account;
using XarpTime.Api.Features.Admin;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<AppDbContext>((services, options) => options
    .UseNpgsql(services.GetRequiredService<IConfiguration>().GetConnectionString("Database"), npgsql => npgsql.UseNodaTime())
    .UseSnakeCaseNamingConvention());
builder.Services.AddSingleton<IClock>(SystemClock.Instance);
builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.NumberHandling = JsonNumberHandling.Strict;
    options.SerializerOptions.ConfigureForNodaTime(DateTimeZoneProviders.Tzdb);
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
});
builder.Services.AddSessionAuth(builder.Environment);
builder.Services.AddProblemDetails();
builder.Services.AddOpenApi(options => options.DescribeNodaTime());

var app = builder.Build();

app.UseExceptionHandler();
app.UseStatusCodePages();
if (!app.Environment.IsDevelopment()) app.UseHsts();
app.UseStaticFiles();
app.UseRequestHeaderGuard();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/health", Health).AllowAnonymous().WithTags("Health");
app.MapAccount(app.Environment);
app.MapUserAdmin();
if (app.Environment.IsDevelopment()) app.MapOpenApi().AllowAnonymous();

// Unknown API addresses are 404. Everything else is a page of the React app.
app.Map("/api/{**rest}", NotFound () => TypedResults.NotFound()).RequireAuthorization(Policies.Employee).ExcludeFromDescription();
app.MapFallbackToFile("index.html").AllowAnonymous();

if (app.Environment.IsDevelopment()) await DevSeed.RunAsync(app.Services);

app.Run();

static async Task<Results<Ok, StatusCodeHttpResult>> Health(AppDbContext db, CancellationToken cancel) =>
    await db.Database.CanConnectAsync(cancel)
        ? TypedResults.Ok()
        : TypedResults.StatusCode(StatusCodes.Status503ServiceUnavailable);
