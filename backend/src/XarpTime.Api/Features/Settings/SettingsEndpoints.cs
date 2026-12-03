using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Text;
using XarpTime.Api.Audit;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Core.Settlement;
using XarpTime.Core.Time;

namespace XarpTime.Api.Features.Settings;

/// <summary>The rules from <paramref name="ValidFrom"/> on. Minutes for time. <paramref name="SetBy"/>: nobody for the first rules.</summary>
public record RulesView(LocalDate ValidFrom, int DailyMinutes, int MonthlyMinutes, decimal VacationDays, string? SetBy, Instant CreatedAt);

/// <summary>The rules in force today, and the next change when one is already set.</summary>
public record CurrentRules(RulesView Now, RulesView? Next);

/// <summary>
/// Every version of the rules, newest first. <paramref name="FirstOpen"/>: the earliest month a change may start,
/// the month after the last one closed for anyone. Closed months keep the rules they were closed with.
/// </summary>
public record SettingsView(List<RulesView> Versions, LocalDate Today, LocalDate FirstOpen);

/// <summary>New rules from the first day of a month. A version that starts on the same day is replaced.</summary>
public record RulesRequest(LocalDate ValidFrom, int DailyMinutes, int MonthlyMinutes, decimal VacationDays);

/// <summary>The settings: working rules that apply from a month on, so a change never alters months already counted.</summary>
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
        if (request.ValidFrom < await FirstOpenAsync(db, cancel)) return ApiProblem.Invalid("validFrom", "monthClosed");
        if (request.DailyMinutes is < 1 or > RuleSet.DailyMax) return ApiProblem.Invalid("dailyMinutes", "invalid");
        if (request.MonthlyMinutes is < 1 or > RuleSet.MonthlyMax) return ApiProblem.Invalid("monthlyMinutes", "invalid");
        if (request.VacationDays is < 0 or > RuleSet.VacationDaysMax || request.VacationDays * 2 % 1 != 0)
            return ApiProblem.Invalid("vacationDays", "invalid");

        var (admin, now) = (principal.UserId(), clock.GetCurrentInstant());
        var rules = await db.Rules.FirstOrDefaultAsync(r => r.ValidFrom == request.ValidFrom, cancel);
        var before = rules is null ? null : Snapshot(rules);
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
        db.Record(clock, admin, "settings", Key(request.ValidFrom), before is null ? "added" : "changed", before, Snapshot(rules));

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

    /// <summary>Removes a version that has not been used for a closed month. The first rules always stay.</summary>
    private static async Task<Results<Ok<SettingsView>, NotFound, ValidationProblem>> Remove(
        string validFrom, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var parsed = LocalDatePattern.Iso.Parse(validFrom);
        if (!parsed.Success) return TypedResults.NotFound();
        var rules = await db.Rules.FirstOrDefaultAsync(r => r.ValidFrom == parsed.Value, cancel);
        if (rules is null) return TypedResults.NotFound();
        if (!await db.Rules.AnyAsync(r => r.ValidFrom < rules.ValidFrom, cancel)) return ApiProblem.Invalid("validFrom", "first");
        if (rules.ValidFrom < await FirstOpenAsync(db, cancel)) return ApiProblem.Invalid("validFrom", "monthClosed");

        db.Rules.Remove(rules);
        db.Record(clock, principal.UserId(), "settings", Key(rules.ValidFrom), "removed", Snapshot(rules), null);
        await db.SaveChangesAsync(cancel);
        return TypedResults.Ok(await ViewAsync(db, clock, cancel));
    }

    private static async Task<SettingsView> ViewAsync(AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var all = await db.Rules.AsNoTracking().OrderByDescending(r => r.ValidFrom).ToListAsync(cancel);
        var names = await NamesAsync(db, all, cancel);
        return new SettingsView(
            [.. all.Select(r => ViewOf(r, names))], WorkCalendar.DayOf(clock.GetCurrentInstant()), await FirstOpenAsync(db, cancel));
    }

    /// <summary>The month after the last month closed for anyone; any month when none is closed.</summary>
    private static async Task<LocalDate> FirstOpenAsync(AppDbContext db, CancellationToken cancel)
    {
        var last = await db.MonthClosings.AsNoTracking().Where(c => c.ReopenedAt == null)
            .OrderByDescending(c => c.Month).Select(c => (LocalDate?)c.Month).FirstOrDefaultAsync(cancel);
        return last is { } month ? MonthSettlement.FirstOf(month).PlusMonths(1) : RuleSet.Beginning;
    }

    private static async Task<Dictionary<Guid, string>> NamesAsync(AppDbContext db, IEnumerable<RuleSet> rules, CancellationToken cancel)
    {
        var ids = rules.Select(r => r.CreatedBy).OfType<Guid>().Distinct().ToList();
        return await db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancel);
    }

    private static RulesView ViewOf(RuleSet r, IReadOnlyDictionary<Guid, string> names) =>
        new(r.ValidFrom, r.DailyMinutes, r.MonthlyMinutes, r.VacationDays, r.CreatedBy is { } by ? names.GetValueOrDefault(by) : null, r.CreatedAt);

    private static object Snapshot(RuleSet r) => new { r.ValidFrom, r.DailyMinutes, r.MonthlyMinutes, r.VacationDays };

    private static string Key(LocalDate day) => LocalDatePattern.Iso.Format(day);
}
