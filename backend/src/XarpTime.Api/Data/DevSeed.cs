using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Core.Users;

namespace XarpTime.Api.Data;

/// <summary>Invented people for local development. Runs only in the Development environment.</summary>
public static class DevSeed
{
    public const string AdminEmail = "admin@dev.local";
    public const string EmployeeEmail = "zaposleni@dev.local";

    public static async Task RunAsync(IServiceProvider services)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();

        await db.Database.MigrateAsync();
        if (await db.Users.AnyAsync()) return;

        var from = new LocalDate(2026, 1, 1);
        var now = clock.GetCurrentInstant();
        db.Users.AddRange(
            new User { Email = AdminEmail, DisplayName = "Dev Admin", Role = UserRole.Admin, EmployedFrom = from, CreatedAt = now },
            new User { Email = EmployeeEmail, DisplayName = "Dev Zaposleni", EmployedFrom = from, CreatedAt = now });
        await db.SaveChangesAsync();
    }
}
