using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Serialization.SystemTextJson;
using XarpTime.Api;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Absences;
using XarpTime.Api.Features.Account;
using XarpTime.Api.Features.Admin;
using XarpTime.Api.Features.Checks;
using XarpTime.Api.Features.Reports;
using XarpTime.Api.Features.Settings;
using XarpTime.Api.Features.Settlement;
using XarpTime.Api.Features.Tasks;
using XarpTime.Api.Features.Time;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(kestrel => kestrel.AddServerHeader = false);

builder.Services.AddDbContext<AppDbContext>((services, options) => options
    .UseNpgsql(Database.ConnectionString(services.GetRequiredService<IConfiguration>()), npgsql => npgsql.UseNodaTime())
    .UseSnakeCaseNamingConvention());
builder.Services.AddSingleton<IClock>(SystemClock.Instance);
builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.NumberHandling = JsonNumberHandling.Strict;
    options.SerializerOptions.ConfigureForNodaTime(DateTimeZoneProviders.Tzdb);
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
});
builder.Services.AddSessionAuth(builder.Configuration, builder.Environment);
builder.Services.AddDataProtection().SetApplicationName("XarpTime").PersistKeysToDbContext<AppDbContext>();
builder.Services.AddProblemDetails();
builder.Services.AddOpenApi(options => options.DescribeNodaTime());

var app = builder.Build();

if (args is ["import-tasks", var file])
{
    // One-time import of the Timr export: dotnet run --project backend/src/XarpTime.Api --launch-profile http -- import-tasks <path to tasks.js>
    if (app.Environment.IsDevelopment()) await DevSeed.RunAsync(app.Services);
    using var scope = app.Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    var started = System.Diagnostics.Stopwatch.StartNew();
    var report = await TaskImport.RunAsync(db, TaskImport.Read(await File.ReadAllTextAsync(file)), SystemClock.Instance.GetCurrentInstant(), CancellationToken.None);
    Console.WriteLine($"Tasks: {report.Added} added, {report.Updated} updated, {report.SwitchedOff} switched off, in {started.Elapsed.TotalSeconds:0.0} s. {await db.Tasks.CountAsync()} in the database.");
    return;
}

app.UseExceptionHandler();
app.UseStatusCodePages();
if (!app.Environment.IsDevelopment()) app.UseHsts();
app.UseSecurityHeaders();
app.UseStaticFiles(AppFiles.Assets);
app.UseRequestHeaderGuard();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/health", Health).AllowAnonymous().WithTags("Health");
app.MapAccount(app.Environment, app.Services.GetRequiredService<EntraSettings>());
app.MapUserAdmin();
app.MapTasks();
app.MapTaskAdmin();
app.MapTime();
app.MapAbsences();
app.MapAbsenceAdmin();
app.MapExtra();
app.MapMonths();
app.MapChecks();
app.MapReports();
app.MapPeople();
app.MapHistory();
app.MapSettings();
app.MapBadges();
app.MapTimeAdmin();
if (app.Environment.IsDevelopment()) app.MapOpenApi().AllowAnonymous();

// Unknown API addresses are 404. Everything else is a page of the React app.
app.Map("/api/{**rest}", NotFound () => TypedResults.NotFound()).RequireAuthorization(Policies.Employee).ExcludeFromDescription();
app.MapFallbackToFile("index.html", AppFiles.Page).AllowAnonymous();

if (app.Environment.IsDevelopment()) await DevSeed.RunAsync(app.Services);
else await ProductionSetup.RunAsync(app.Services);

app.Run();

static async Task<Results<Ok, StatusCodeHttpResult>> Health(AppDbContext db, CancellationToken cancel) =>
    await db.Database.CanConnectAsync(cancel)
        ? TypedResults.Ok()
        : TypedResults.StatusCode(StatusCodes.Status503ServiceUnavailable);
