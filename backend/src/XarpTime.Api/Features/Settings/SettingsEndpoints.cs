using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Text;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Time;

namespace XarpTime.Api.Features.Settings;

/// <summary>The rules from <paramref name="ValidFrom"/> on. Minutes for time. <paramref name="SetBy"/>: nobody for the first rules.</summary>
public record RulesView(LocalDate ValidFrom, int DailyMinutes, int MonthlyMinutes, decimal VacationDays, string? SetBy, Instant CreatedAt);

/// <summary>The rules in force today, and the next change when one is already set.</summary>
public record CurrentRules(RulesView Now, RulesView? Next);

/// <summary>Every version of the rules, newest first.</summary>
public record SettingsView(List<RulesView> Versions, LocalDate Today);

/// <summary>New rules from the first day of a month. A version that starts on the same day is replaced.</summary>
public record RulesRequest(LocalDate ValidFrom, int DailyMinutes, int MonthlyMinutes, decimal VacationDays);

/// <summary>
/// The settings: working rules that apply from a month on. Every month is worked out with the rules of its own month,
/// so a change from a past month on also changes what those months count.
/// </summary>
public static class SettingsEndpoints
{
    public static void MapSettings(this IEndpointRouteBuilder app)
    {
        app.MapGroup("/api/rules").WithTags("Settings").RequireAuthorization(Policies.Employee).MapGet("/", Current);

        var admin = app.MapGroup("/api/admin/settings").WithTags("Settings").RequireAuthorization(Policies.Admin);
        admin.MapGet("/", List);
        admin.MapPut("/", Set);
        admin.MapDelete("/{validFrom}", Remove);
    }

    /// <summary>All the rules, for working out targets and norms.</summary>
    public static async Task<RuleBook> RulesAsync(this AppDbContext db, CancellationToken cancel) =>
        new(await db.Rules.AsNoTracking().ToListAsync(cancel));

    private static async Task<Ok<CurrentRules>> Current(AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var today = WorkCalendar.DayOf(clock.GetCurrentInstant());
        var book = await db.RulesAsync(cancel);
        var names = await NamesAsync(db, book.All, cancel);
        var next = book.All.FirstOrDefault(r => r.ValidFrom > today);
        return TypedResults.Ok(new CurrentRules(ViewOf(book.For(today), names), next is null ? null : ViewOf(next, names)));
    }

    private static async Task<Ok<SettingsView>> List(AppDbContext db, IClock clock, CancellationToken cancel) =>
        TypedResults.Ok(await ViewAsync(db, clock, cancel));

    private static async Task<Results<Ok<SettingsView>, ValidationProblem>> Set(
        RulesRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        if (request.ValidFrom.Day != 1) return ApiProblem.Invalid("validFrom", "firstOfMonth");
        if (request.ValidFrom < RuleSet.Beginning) return ApiProblem.Invalid("validFrom", "invalid");
        if (request.DailyMinutes is < 1 or > RuleSet.DailyMax) return ApiProblem.Invalid("dailyMinutes", "invalid");
        if (request.MonthlyMinutes is < 1 or > RuleSet.MonthlyMax) return ApiProblem.Invalid("monthlyMinutes", "invalid");
        if (request.VacationDays is < 0 or > RuleSet.VacationDaysMax || request.VacationDays * 2 % 1 != 0)
            return ApiProblem.Invalid("vacationDays", "invalid");

        var (admin, now) = (principal.UserId(), clock.GetCurrentInstant());
        var rules = await db.Rules.FirstOrDefaultAsync(r => r.ValidFrom == request.ValidFrom, cancel);
        if (rules is null)
        {
            rules = new RuleSet { ValidFrom = request.ValidFrom };
            db.Rules.Add(rules);
        }
        rules.DailyMinutes = request.DailyMinutes;
        rules.MonthlyMinutes = request.MonthlyMinutes;
        rules.VacationDays = request.VacationDays;
        rules.CreatedAt = now;
        rules.CreatedBy = admin;

        try
        {
            await db.SaveChangesAsync(cancel);
        }
        catch (DbUpdateException error) when (error.IsUniqueViolation())
        {
            // Another admin added rules for the same month at the same moment: theirs stand, this one can be sent again.
            return ApiProblem.Invalid("validFrom", "changedMeanwhile");
        }
        return TypedResults.Ok(await ViewAsync(db, clock, cancel));
    }

    /// <summary>Removes a version. The first rules always stay.</summary>
    private static async Task<Results<Ok<SettingsView>, NotFound, ValidationProblem>> Remove(
        string validFrom, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var parsed = LocalDatePattern.Iso.Parse(validFrom);
        if (!parsed.Success) return TypedResults.NotFound();
        var rules = await db.Rules.FirstOrDefaultAsync(r => r.ValidFrom == parsed.Value, cancel);
        if (rules is null) return TypedResults.NotFound();
        if (!await db.Rules.AnyAsync(r => r.ValidFrom < rules.ValidFrom, cancel)) return ApiProblem.Invalid("validFrom", "first");

        db.Rules.Remove(rules);
        await db.SaveChangesAsync(cancel);
        return TypedResults.Ok(await ViewAsync(db, clock, cancel));
    }

    private static async Task<SettingsView> ViewAsync(AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var all = await db.Rules.AsNoTracking().OrderByDescending(r => r.ValidFrom).ToListAsync(cancel);
        var names = await NamesAsync(db, all, cancel);
        return new SettingsView([.. all.Select(r => ViewOf(r, names))], WorkCalendar.DayOf(clock.GetCurrentInstant()));
    }

    private static async Task<Dictionary<Guid, string>> NamesAsync(AppDbContext db, IEnumerable<RuleSet> rules, CancellationToken cancel)
    {
        var ids = rules.Select(r => r.CreatedBy).OfType<Guid>().Distinct().ToList();
        return await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancel);
    }

    private static RulesView ViewOf(RuleSet r, IReadOnlyDictionary<Guid, string> names) =>
        new(r.ValidFrom, r.DailyMinutes, r.MonthlyMinutes, r.VacationDays, r.CreatedBy is { } by ? names.GetValueOrDefault(by) : null, r.CreatedAt);
}
