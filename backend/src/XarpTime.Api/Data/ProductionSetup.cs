using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Core.Time;
using XarpTime.Core.Users;

namespace XarpTime.Api.Data;

/// <summary>
/// What the published app does when it starts: brings the database up to date and, in an empty database, adds the
/// first admin, who can then add everyone else in the app. Development has its own people (DevSeed) instead.
/// </summary>
public static class ProductionSetup
{
    public static async Task RunAsync(IServiceProvider services)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var configuration = scope.ServiceProvider.GetRequiredService<IConfiguration>();
        var log = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger(nameof(ProductionSetup));

        // One app instance, so it can update its own database. EF Core holds a lock while it migrates.
        if (configuration.GetValue("Database:MigrateOnStartup", true)) await db.Database.MigrateAsync();

        await AddFirstAdminAsync(db, clock, configuration["Setup:FirstAdminEmail"], configuration["Setup:FirstAdminName"], log);
    }

    /// <summary>Only while nobody is in the database: an address set later does nothing.</summary>
    public static async Task AddFirstAdminAsync(AppDbContext db, IClock clock, string? email, string? name, ILogger log)
    {
        if (string.IsNullOrWhiteSpace(email) || await db.Users.AnyAsync()) return;

        var address = email.Trim().ToLowerInvariant();
        var now = clock.GetCurrentInstant();
        db.Users.Add(new User
        {
            Email = address,
            DisplayName = string.IsNullOrWhiteSpace(name) ? address.Split('@')[0] : name.Trim(),
            Role = UserRole.Admin,
            EmployedFrom = WorkCalendar.DayOf(now),
            CreatedAt = now,
        });
        await db.SaveChangesAsync();
        log.LogInformation("Added the first admin, {Email}. They sign in with Microsoft and add everyone else.", address);
    }
}
