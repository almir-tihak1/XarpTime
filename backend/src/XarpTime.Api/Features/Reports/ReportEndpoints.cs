using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Text;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Settings;
using XarpTime.Api.Features.Settlement;
using XarpTime.Api.Features.Tasks;
using XarpTime.Core.Absences;
using XarpTime.Core.Settlement;
using XarpTime.Core.Tasks;
using XarpTime.Core.Time;
using XarpTime.Core.Users;

namespace XarpTime.Api.Features.Reports;

public record ReportPerson(Guid Id, string Name, int Minutes, int Entries);

/// <summary>Time on one task. No task: work recorded without one.</summary>
public record ReportTask(TaskHit? Task, int Minutes, int Entries);

/// <summary>
/// Working time from <paramref name="From"/> to <paramref name="To"/>, both included. Breaks never count, and work over
/// midnight or over the edge of the period counts only for its part inside. <paramref name="Days"/>: days with any work.
/// For one person without filters, <paramref name="Target"/> is the norm up to today (a whole month as in the hours account)
/// and <paramref name="Recognized"/> the sick and paid leave in it; otherwise both are null.
/// </summary>
public record ReportView(
    LocalDate From, LocalDate To, int Total, int Entries, int Days, int? Target, int? Recognized,
    List<ReportPerson> People, List<ReportTask> Tasks);

/// <summary>One entry; <paramref name="Minutes"/> is its part inside the period.</summary>
public record ReportEntry(
    Guid Id, Guid PersonId, string PersonName, LocalDateTime Start, LocalDateTime? End, TaskHit? Task, string? Note, int Minutes);

/// <summary>One page of the entries, newest first.</summary>
public record ReportEntries(int Count, int Page, int PageSize, List<ReportEntry> Entries);

/// <summary>
/// Reports: working time for any period, by person and by task, with every entry. Everyone sees their own time;
/// admins see anyone's. A task includes everything under it; the note filter ignores case and č, ć, š, ž, đ marks.
/// Without <c>from</c> the report starts at the first entry, without <c>to</c> it ends today.
/// </summary>
public static class ReportEndpoints
{
    public const int PageSize = 20;
    public const int NoteMax = 100;

    public static void MapReports(this IEndpointRouteBuilder app)
    {
        var mine = app.MapGroup("/api/reports").WithTags("Reports").RequireAuthorization(Policies.Employee);
        mine.MapGet("/", Mine);
        mine.MapGet("/entries", MyEntries);

        var admin = app.MapGroup("/api/admin/reports").WithTags("Reports").RequireAuthorization(Policies.Admin);
        admin.MapGet("/", Team);
        admin.MapGet("/entries", TeamEntries);
    }

    private static async Task<Results<Ok<ReportView>, ValidationProblem>> Mine(
        string? from, string? to, long? task, string? note, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var me = await db.Users.AsNoTracking().Where(u => u.Id == principal.UserId()).ToListAsync(cancel);
        var (query, problem) = await ParseAsync(db, me, from, to, task, note, now, cancel);
        return problem ?? (Results<Ok<ReportView>, ValidationProblem>)TypedResults.Ok(await SummaryAsync(db, query!, now, cancel));
    }

    private static async Task<Results<Ok<ReportEntries>, ValidationProblem>> MyEntries(
        string? from, string? to, long? task, string? note, int? page, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var me = await db.Users.AsNoTracking().Where(u => u.Id == principal.UserId()).ToListAsync(cancel);
        var (query, problem) = await ParseAsync(db, me, from, to, task, note, now, cancel);
        return problem ?? (Results<Ok<ReportEntries>, ValidationProblem>)TypedResults.Ok(await PageAsync(db, query!, page ?? 1, now, cancel));
    }

    /// <summary>One person, or everyone without <c>person</c>.</summary>
    private static async Task<Results<Ok<ReportView>, NotFound, ValidationProblem>> Team(
        string? from, string? to, Guid? person, long? task, string? note, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var people = await db.Users.AsNoTracking().Where(u => person == null || u.Id == person).ToListAsync(cancel);
        if (person is not null && people.Count == 0) return TypedResults.NotFound();
        var (query, problem) = await ParseAsync(db, people, from, to, task, note, now, cancel);
        if (problem is not null) return problem;
        return TypedResults.Ok(await SummaryAsync(db, query!, now, cancel));
    }

    private static async Task<Results<Ok<ReportEntries>, NotFound, ValidationProblem>> TeamEntries(
        string? from, string? to, Guid? person, long? task, string? note, int? page, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var people = await db.Users.AsNoTracking().Where(u => person == null || u.Id == person).ToListAsync(cancel);
        if (person is not null && people.Count == 0) return TypedResults.NotFound();
        var (query, problem) = await ParseAsync(db, people, from, to, task, note, now, cancel);
        if (problem is not null) return problem;
        return TypedResults.Ok(await PageAsync(db, query!, page ?? 1, now, cancel));
    }

    private sealed record Query(List<User> People, LocalDate From, LocalDate To, long? Task, string? Note);

    private static async Task<(Query? Query, ValidationProblem? Problem)> ParseAsync(
        AppDbContext db, List<User> people, string? from, string? to, long? task, string? note, Instant now, CancellationToken cancel)
    {
        var today = WorkCalendar.DayOf(now);
        LocalDate last = today, first;
        if (to is not null)
        {
            if (Day(to) is not { } parsed) return (null, ApiProblem.Invalid("to", "invalid"));
            last = parsed;
        }
        if (from is not null)
        {
            if (Day(from) is not { } parsed) return (null, ApiProblem.Invalid("from", "invalid"));
            first = parsed;
        }
        else
        {
            var ids = people.Select(u => u.Id).ToList();
            var earliest = await db.TimeEntries.AsNoTracking()
                .Where(e => ids.Contains(e.UserId) && e.Kind == EntryKind.Work)
                .OrderBy(e => e.StartedAt).Select(e => (Instant?)e.StartedAt).FirstOrDefaultAsync(cancel);
            first = earliest is { } moment ? WorkCalendar.DayOf(moment) : today;
            if (first > last) first = last;
        }
        if (last < first) return (null, ApiProblem.Invalid("to", "beforeFrom"));

        var text = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
        if (text is { Length: > NoteMax }) return (null, ApiProblem.Invalid("note", "tooLong"));
        return (new Query(people, first, last, task, text), null);
    }

    private static LocalDate? Day(string text) =>
        LocalDatePattern.Iso.Parse(text) is { Success: true } parsed && parsed.Value.Year is >= 2000 and <= 2100 ? parsed.Value : null;

    /// <summary>The work in the period after the filters, each with its minutes inside the period.</summary>
    private static async Task<List<(TimeEntry Entry, int Minutes)>> EntriesAsync(AppDbContext db, Query query, Instant now, CancellationToken cancel)
    {
        var range = WorkCalendar.BoundsOf(query.From, query.To);
        var ids = query.People.Select(u => u.Id).ToList();
        var entries = db.TimeEntries.AsNoTracking()
            .Where(e => ids.Contains(e.UserId) && e.Kind == EntryKind.Work && e.StartedAt < range.End && (e.EndedAt == null || e.EndedAt > range.Start));
        if (query.Task is { } task)
        {
            entries = entries.Where(e => db.Tasks.Any(t => t.Id == e.TaskId && (t.Id == task || t.AncestorIds.Contains(task))));
        }
        var found = await entries.ToListAsync(cancel);
        if (query.Note is { } note)
        {
            var wanted = TaskText.Normalize(note);
            found = found.Where(e => e.Note is { } text && TaskText.Normalize(text).Contains(wanted, StringComparison.Ordinal)).ToList();
        }
        return found.Select(e => (e, WorkTime.Minutes([e], range, now))).ToList();
    }

    private static async Task<ReportView> SummaryAsync(AppDbContext db, Query query, Instant now, CancellationToken cancel)
    {
        var rows = await EntriesAsync(db, query, now, cancel);
        var hits = await HitsAsync(db, rows.Select(r => r.Entry), cancel);
        var names = query.People.ToDictionary(u => u.Id, u => u.DisplayName);

        var tasks = rows.GroupBy(r => r.Entry.TaskId)
            .Select(g => new ReportTask(g.Key is { } id ? hits.GetValueOrDefault(id) : null, g.Sum(r => r.Minutes), g.Count()))
            .OrderBy(t => t.Task is null ? 1 : 0).ThenBy(t => t.Task is null ? "" : TopOf(t.Task), StringComparer.CurrentCultureIgnoreCase)
            .ThenByDescending(t => t.Minutes)
            .ToList();
        var people = rows.GroupBy(r => r.Entry.UserId)
            .Select(g => new ReportPerson(g.Key, names[g.Key], g.Sum(r => r.Minutes), g.Count()))
            .OrderByDescending(p => p.Minutes).ThenBy(p => p.Name)
            .ToList();
        var days = WorkTime.MinutesByDay(rows.Select(r => r.Entry).ToList(), query.From, query.To, now).Count(d => d.Value > 0);

        int? target = null, recognized = null;
        if (query.People.Count == 1 && query.Task is null && query.Note is null)
        {
            (target, recognized) = await TargetAsync(db, query.People[0], query.From, query.To, now, cancel);
        }
        return new ReportView(query.From, query.To, rows.Sum(r => r.Minutes), rows.Count, days, target, recognized, people, tasks);
    }

    /// <summary>
    /// The norm of the person's counted days in the period up to today, and the sick and paid leave in them, which
    /// count towards it. A whole month has the norm of the hours account (150 hours, or its share by working days), so
    /// for a month the difference is the month result; other days have 7.5 hours each, as on the hours page.
    /// </summary>
    private static async Task<(int Target, int Recognized)> TargetAsync(
        AppDbContext db, User user, LocalDate from, LocalDate to, Instant now, CancellationToken cancel)
    {
        var start = CountedPerson.Of(user).Start;
        var rules = await db.RulesAsync(cancel);
        var today = WorkCalendar.DayOf(now);
        var first = from > start ? from : start;
        var last = new[] { to, today, user.EmployedTo ?? to }.Min();
        if (last < first) return (0, 0);

        var absences = (await db.Absences.AsNoTracking()
            .Where(a => a.UserId == user.Id && a.FirstDay <= last && a.LastDay >= first
                && (a.Kind == AbsenceKind.Sick || a.Kind == AbsenceKind.PaidLeave))
            .ToListAsync(cancel)).Where(a => a.IsApproved).ToList();
        int target = 0, recognized = 0;
        for (var month = MonthSettlement.FirstOf(first); month <= last; month = month.PlusMonths(1))
        {
            if (MonthSettlement.CountedDays(month, start, user.EmployedTo) is not { } counted) continue;
            var a = first > counted.From ? first : counted.From;
            var b = last < counted.To ? last : counted.To;
            if (b < a) continue;
            // All the counted working days of the month: the month's norm, even if a weekend at its edge is left out.
            var workdays = WorkCalendar.CountWorkdays(a, b);
            target += workdays >= WorkCalendar.CountWorkdays(counted.From, counted.To)
                ? MonthSettlement.Norm(month, counted.From, counted.To, rules.For(month).MonthlyMinutes)
                : rules.Target(a, b);
            for (var day = a; day <= b; day = day.PlusDays(1))
            {
                if (WorkCalendar.IsWorkday(day) && absences.Any(x => x.FirstDay <= day && x.LastDay >= day)) recognized += rules.For(day).DailyMinutes;
            }
        }
        return (target, recognized);
    }

    private static async Task<ReportEntries> PageAsync(AppDbContext db, Query query, int page, Instant now, CancellationToken cancel)
    {
        var rows = await EntriesAsync(db, query, now, cancel);
        var pages = Math.Max(1, (rows.Count + PageSize - 1) / PageSize);
        page = Math.Clamp(page, 1, pages);
        var shown = rows.OrderByDescending(r => r.Entry.StartedAt).Skip((page - 1) * PageSize).Take(PageSize).ToList();
        var hits = await HitsAsync(db, shown.Select(r => r.Entry), cancel);
        var names = query.People.ToDictionary(u => u.Id, u => u.DisplayName);
        return new ReportEntries(rows.Count, page, PageSize, shown.Select(r => new ReportEntry(
            r.Entry.Id, r.Entry.UserId, names[r.Entry.UserId],
            WorkCalendar.ToLocal(r.Entry.StartedAt), r.Entry.EndedAt is { } ended ? WorkCalendar.ToLocal(ended) : null,
            r.Entry.TaskId is { } task ? hits.GetValueOrDefault(task) : null, r.Entry.Note, r.Minutes)).ToList());
    }

    private static async Task<Dictionary<long, TaskHit>> HitsAsync(AppDbContext db, IEnumerable<TimeEntry> entries, CancellationToken cancel)
    {
        var ids = entries.Select(e => e.TaskId).OfType<long>().Distinct().ToList();
        var tasks = await db.Tasks.AsNoTracking().Where(t => ids.Contains(t.Id)).ToListAsync(cancel);
        return (await TaskTree.ToHitsAsync(db, tasks, cancel)).ToDictionary(h => h.Id);
    }

    /// <summary>The main task the task is under, such as a client; a main task itself.</summary>
    private static string TopOf(TaskHit task) => task.Path.Length == 0 ? task.Name : task.Path.Split(" › ")[0];
}
