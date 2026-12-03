using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Core.Balances;
using XarpTime.Core.Users;

namespace XarpTime.Api.Data;

/// <summary>Invented people for local development. Runs only in the Development environment.</summary>
public static class DevSeed
{
    public const string AdminEmail = "admin@dev.local";
    public const string EmployeeEmail = "zaposleni@dev.local";

    /// <summary>
    /// The dev people start using the app on this day: an opening balance of 0 hours is dated here, so months are
    /// counted and closed from here on, not from the first day of work.
    /// </summary>
    public static readonly LocalDate OpeningDay = new(2026, 11, 1);

    public static async Task RunAsync(IServiceProvider services)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();

        await db.Database.MigrateAsync();
        var now = clock.GetCurrentInstant();
        if (!await db.Users.AnyAsync())
        {
            var from = new LocalDate(2026, 1, 1);
            db.Users.AddRange(
                new User { Email = AdminEmail, DisplayName = "Dev Admin", Role = UserRole.Admin, EmployedFrom = from, CreatedAt = now },
                new User { Email = EmployeeEmail, DisplayName = "Dev Zaposleni", EmployedFrom = from, CreatedAt = now });
            await db.SaveChangesAsync();
        }

        var people = await db.Users.Where(u => u.Email == AdminEmail || u.Email == EmployeeEmail).Select(u => u.Id).ToListAsync();
        var opened = await db.BalanceEntries.Where(e => people.Contains(e.UserId) && e.Kind == BalanceKind.Opening).Select(e => e.UserId).ToListAsync();
        foreach (var id in people.Except(opened))
        {
            db.BalanceEntries.Add(new BalanceEntry
            {
                UserId = id, Account = BalanceAccount.Minutes, Kind = BalanceKind.Opening, Date = OpeningDay, Amount = 0,
                Note = "dev opening balance", CreatedAt = now,
            });
        }
        await db.SaveChangesAsync();
    }
}
