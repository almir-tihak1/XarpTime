using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using XarpTime.Api.Audit;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Settlement;
using XarpTime.Api.Features.Tasks;
using XarpTime.Core.Absences;
using XarpTime.Core.Checks;
using XarpTime.Core.Time;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Checks;

/// <summary>
/// One problem in a person's time. For a problem of one entry: the entry (<paramref name="Start"/>, <paramref name="End"/>,
/// <paramref name="Task"/>, <paramref name="IsBreak"/>). <paramref name="Minutes"/>: how long the entry runs, or how much
/// was worked that day. <paramref name="Absence"/>: the absence on the day.
/// </summary>
public record CheckView(
    Guid PersonId, string PersonName, string Key, CheckKind Kind, CheckSeverity Severity, LocalDate Day,
    Guid? EntryId, bool IsBreak, LocalDateTime? Start, LocalDateTime? End, TaskHit? Task, int? Minutes, AbsenceKind? Absence,
    bool Ignored, string? IgnoredBy, Instant? IgnoredAt);

/// <summary>A person checked, and the first day checked: the first day that can still change.</summary>
public record CheckPerson(Guid Id, string Name, bool IsMe, LocalDate From);

public record CheckList(List<CheckPerson> People, List<CheckView> Checks);

/// <summary>Ignore the problem with this key, or (<paramref name="Ignore"/> false) count it again.</summary>
public record IgnoreRequest(string? Key, bool Ignore);

public record PersonIgnoreRequest(Guid PersonId, string? Key, bool Ignore);

/// <summary>
/// Validations: problems in recorded time, worked out from the time every time, so a fixed problem is gone at once.
/// Everyone sees their own; admins see everyone's. A problem can be ignored, and the history keeps who did it.
/// </summary>
public static class CheckEndpoints
{
    /// <summary>Never more than a year back, even when months stay open for a long time.</summary>
    public const int DaysBackMax = 366;

    public static void MapChecks(this IEndpointRouteBuilder app)
    {
        var mine = app.MapGroup("/api/checks").WithTags("Checks").RequireAuthorization(Policies.Employee);
        mine.MapGet("/", Mine);
        mine.MapPost("/ignore", IgnoreMine);

        var admin = app.MapGroup("/api/admin/checks").WithTags("Checks").RequireAuthorization(Policies.Admin);
        admin.MapGet("/", Team);
        admin.MapPost("/ignore", IgnoreAny);
    }

    private static async Task<Ok<CheckList>> Mine(ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var me = principal.UserId();
        var users = await db.Users.AsNoTracking().Where(u => u.Id == me).ToListAsync(cancel);
        return TypedResults.Ok(await ListAsync(db, users, me, clock.GetCurrentInstant(), cancel));
    }

    /// <summary>Everyone who works here now, or one person (also someone who has left).</summary>
    private static async Task<Results<Ok<CheckList>, NotFound>> Team(
        Guid? person, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var users = await db.Users.AsNoTracking().Where(u => person == null ? u.IsActive : u.Id == person).ToListAsync(cancel);
        if (person is not null && users.Count == 0) return TypedResults.NotFound();
        return TypedResults.Ok(await ListAsync(db, users, principal.UserId(), clock.GetCurrentInstant(), cancel));
    }

    private static Task<Results<NoContent, NotFound, ValidationProblem>> IgnoreMine(
        IgnoreRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        IgnoreAsync(db, clock, principal.UserId(), principal.UserId(), request.Key, request.Ignore, cancel);

    private static Task<Results<NoContent, NotFound, ValidationProblem>> IgnoreAny(
        PersonIgnoreRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        IgnoreAsync(db, clock, principal.UserId(), request.PersonId, request.Key, request.Ignore, cancel);

    /// <summary>
    /// Ignores a problem the person has now, or counts it again. Doing the same twice changes nothing.
    /// 404 when there is no such problem (any more).
    /// </summary>
    private static async Task<Results<NoContent, NotFound, ValidationProblem>> IgnoreAsync(
        AppDbContext db, IClock clock, Guid actor, Guid person, string? key, bool ignore, CancellationToken cancel)
    {
        if (string.IsNullOrWhiteSpace(key)) return ApiProblem.Invalid("key", "required");
        if (key.Length > IgnoredCheck.KeyMax) return ApiProblem.Invalid("key", "tooLong");

        var existing = await db.IgnoredChecks.FirstOrDefaultAsync(c => c.UserId == person && c.Key == key, cancel);
        if (ignore)
        {
            if (existing is not null) return TypedResults.NoContent();
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == person, cancel);
            if (user is null) return TypedResults.NotFound();
            var now = clock.GetCurrentInstant();
            var run = await RunAsync(db, [user], now, cancel);
            if (!run.Findings.Any(f => f.Finding.Key == key)) return TypedResults.NotFound();
            db.IgnoredChecks.Add(new IgnoredCheck { UserId = person, Key = key, IgnoredBy = actor, IgnoredAt = now });
            db.Record(clock, actor, "check", key, "ignored", null, null, person);
        }
        else
        {
            if (existing is null) return TypedResults.NoContent();
            db.IgnoredChecks.Remove(existing);
            db.Record(clock, actor, "check", key, "restored", new { existing.IgnoredBy, existing.IgnoredAt }, null, person);
        }

        try
        {
            await db.SaveChangesAsync(cancel);
        }
        catch (DbUpdateException error) when (error is DbUpdateConcurrencyException || error.IsUniqueViolation())
        {
            // Someone did the same at the same moment: it is as asked already.
        }
        return TypedResults.NoContent();
    }

    private sealed record OpenDays(CountedPerson Person, LocalDate From, LocalDate To);

    private sealed record Run(List<OpenDays> People, List<(Guid Person, Finding Finding)> Findings, List<TimeEntry> Entries);

    /// <summary>
    /// Checks each person's open days: from the first day after the last closed month (or their first counted day,
    /// and at most a year back) to today or their last day of work.
    /// </summary>
    private static async Task<Run> RunAsync(AppDbContext db, List<User> users, Instant now, CancellationToken cancel)
    {
        var today = WorkCalendar.DayOf(now);
        var people = CountedPerson.Of(users);
        var closed = await SettlementBook.ClosedThroughAsync(db, people.Select(p => p.Id).ToList(), cancel);
        var open = people.Select(p =>
        {
            var from = Latest(p.Start, closed.TryGetValue(p.Id, out var last) ? last.PlusDays(1) : p.Start, today.PlusDays(-DaysBackMax));
            var to = p.User.EmployedTo is { } end && end < today ? end : today;
            return new OpenDays(p, from, to);
        }).ToList();
        if (open.Count == 0) return new Run([], [], []);

        var ids = open.Select(o => o.Person.Id).ToList();
        var first = open.Min(o => o.From);
        if (first > today) first = today;
        var start = WorkCalendar.BoundsOf(first).Start;
        var entries = await db.TimeEntries.AsNoTracking()
            .Where(e => ids.Contains(e.UserId) && (e.EndedAt == null || e.EndedAt > start))
            .ToListAsync(cancel);
        var absences = await db.Absences.AsNoTracking()
            .Where(a => ids.Contains(a.UserId) && a.LastDay >= first && a.FirstDay <= today
                && (a.Status == AbsenceStatus.Pending || a.Status == AbsenceStatus.Approved || a.Status == AbsenceStatus.CancelRequested))
            .ToListAsync(cancel);
        var taskIds = entries.Where(e => e.TaskId != null).Select(e => e.TaskId!.Value).Distinct().ToList();
        var bookable = (await db.Tasks.AsNoTracking()
            .Where(t => taskIds.Contains(t.Id) && t.IsLive && t.IsBookable && t.ParentId != null)
            .Select(t => t.Id).ToListAsync(cancel)).ToHashSet();

        var findings = open.SelectMany(o => TimeChecks
            .Run(entries.Where(e => e.UserId == o.Person.Id).ToList(), absences.Where(a => a.UserId == o.Person.Id).ToList(), bookable, o.From, o.To, now)
            .Select(finding => (o.Person.Id, finding))).ToList();
        return new Run(open, findings, entries);
    }

    /// <summary>The problems the people have now that nobody ignored.</summary>
    internal static async Task<int> OpenCountAsync(AppDbContext db, List<User> users, Instant now, CancellationToken cancel)
    {
        var run = await RunAsync(db, users, now, cancel);
        var ids = users.Select(u => u.Id).ToList();
        var ignored = (await db.IgnoredChecks.AsNoTracking().Where(c => ids.Contains(c.UserId)).Select(c => new { c.UserId, c.Key }).ToListAsync(cancel))
            .Select(c => (c.UserId, c.Key)).ToHashSet();
        return run.Findings.Count(f => !ignored.Contains((f.Person, f.Finding.Key)));
    }

    private static async Task<CheckList> ListAsync(AppDbContext db, List<User> users, Guid me, Instant now, CancellationToken cancel)
    {
        var run = await RunAsync(db, users, now, cancel);
        var ids = users.Select(u => u.Id).ToList();
        var ignored = (await db.IgnoredChecks.AsNoTracking().Where(c => ids.Contains(c.UserId)).ToListAsync(cancel))
            .ToDictionary(c => (c.UserId, c.Key));
        var ignorerIds = ignored.Values.Select(c => c.IgnoredBy).Distinct().ToList();
        var ignorers = await db.Users.AsNoTracking().Where(u => ignorerIds.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancel);
        var names = users.ToDictionary(u => u.Id, u => u.DisplayName);

        var entryIds = run.Findings.Select(f => f.Finding.EntryId).OfType<Guid>().ToHashSet();
        var entries = run.Entries.Where(e => entryIds.Contains(e.Id)).ToDictionary(e => e.Id);
        var taskIds = entries.Values.Select(e => e.TaskId).OfType<long>().Distinct().ToList();
        var tasks = await db.Tasks.AsNoTracking().Where(t => taskIds.Contains(t.Id)).ToListAsync(cancel);
        var hits = (await TaskTree.ToHitsAsync(db, tasks, cancel)).ToDictionary(h => h.Id);

        var checks = run.Findings.Select(found =>
        {
            var (person, finding) = found;
            var entry = finding.EntryId is { } id ? entries.GetValueOrDefault(id) : null;
            var ignore = ignored.GetValueOrDefault((person, finding.Key));
            return new CheckView(
                person, names[person], finding.Key, finding.Kind, finding.Severity, finding.Day,
                finding.EntryId, entry?.Kind == EntryKind.Break,
                entry is null ? null : WorkCalendar.ToLocal(entry.StartedAt),
                entry?.EndedAt is { } ended ? WorkCalendar.ToLocal(ended) : null,
                entry?.TaskId is { } task ? hits.GetValueOrDefault(task) : null,
                finding.Minutes, finding.Absence,
                ignore is not null, ignore is null ? null : ignorers.GetValueOrDefault(ignore.IgnoredBy), ignore?.IgnoredAt);
        })
            .OrderByDescending(c => c.Day).ThenBy(c => c.Severity).ThenBy(c => c.PersonName).ThenBy(c => c.Kind)
            .ToList();
        var people = run.People
            .Select(o => new CheckPerson(o.Person.Id, o.Person.User.DisplayName, o.Person.Id == me, o.From))
            .OrderByDescending(p => p.IsMe).ThenBy(p => p.Name)
            .ToList();
        return new CheckList(people, checks);
    }

    private static LocalDate Latest(params LocalDate[] days) => days.Max();
}
