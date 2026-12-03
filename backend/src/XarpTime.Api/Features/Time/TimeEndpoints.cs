using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using NodaTime.Text;
using Npgsql;
using XarpTime.Api.Audit;
using XarpTime.Api.Auth;
using XarpTime.Api.Data;
using XarpTime.Api.Features.Absences;
using XarpTime.Api.Features.Settings;
using XarpTime.Api.Features.Settlement;
using XarpTime.Api.Features.Tasks;
using XarpTime.Core.Absences;
using XarpTime.Core.Settlement;
using XarpTime.Core.Tasks;
using XarpTime.Core.Time;

namespace XarpTime.Api.Features.Time;

/// <summary>
/// One entry. <paramref name="Start"/> and <paramref name="End"/> are on the company clock, for showing;
/// <paramref name="StartedAt"/> is the exact moment, for the running clock in the browser.
/// </summary>
public record EntryView(
    Guid Id, EntryKind Kind, TaskHit? Task, string? Note, LocalDateTime Start, LocalDateTime? End,
    Instant StartedAt, Instant? EndedAt, int Minutes, uint Version);

/// <summary>
/// Minutes worked and the norm for the same time. <paramref name="Recognized"/>: sick leave and paid leave, 7.5 hours a
/// working day, which count towards the norm like work.
/// </summary>
public record Progress(int Worked, int Target, int Recognized);

/// <summary>What runs now, and today, this week and this month so far. <paramref name="Now"/> lets the browser set its clock right.</summary>
public record TimerState(EntryView? Running, EntryView? Break, LocalDate Today, Instant Now, Progress Day, Progress Week, Progress Month);

public record DayTotal(LocalDate Date, int Worked, int Target, int Recognized);

/// <summary>
/// Entries and day totals, and the absences (waiting or approved) in the same days. Every day up to
/// <paramref name="ClosedThrough"/> is in a closed month and cannot change.
/// </summary>
public record EntriesView(List<DayTotal> Days, List<EntryView> Entries, List<AbsenceView> Absences, LocalDate? ClosedThrough);

/// <summary>Without <paramref name="Start"/>, from now. Without a task, one is chosen while the timer runs.</summary>
public record StartRequest(long? TaskId, string? Note, LocalDateTime? Start);

/// <summary>Without a time: now.</summary>
public record EndRequest(LocalDateTime? At);

public record SwitchRequest(long TaskId, string? Note, LocalDateTime? At);

/// <summary>Only what is sent changes.</summary>
public record RunningChange(long? TaskId, string? Note, LocalDateTime? Start);

public record NewEntryRequest(long TaskId, string? Note, LocalDateTime Start, LocalDateTime End);

/// <summary>The task and note are kept for a break. A running entry keeps running: its end is not sent.</summary>
public record EntryChange(long? TaskId, string? Note, LocalDateTime Start, LocalDateTime? End, uint Version);

/// <summary>
/// An admin's change to someone else's time. The reason is required and goes into the history with the entry
/// before and after.
/// </summary>
public sealed record AdminEdit(Guid Admin, string Reason);

/// <summary>
/// A person's own working time: the timer, breaks and entries. Everyone works only on their own time here;
/// the person always comes from the sign-in, never from the request.
/// </summary>
public static class TimeEndpoints
{
    public const int RangeMaxDays = 62;
    public const int RecentMax = 6;

    public static void MapTime(this IEndpointRouteBuilder app)
    {
        var time = app.MapGroup("/api/time").WithTags("Time").RequireAuthorization(Policies.Employee);
        time.MapGet("/state", State);
        time.MapGet("/entries", Entries);
        time.MapGet("/recent-tasks", RecentTasks);
        time.MapPost("/start", Start);
        time.MapPost("/stop", Stop);
        time.MapPost("/switch", Switch);
        time.MapPost("/break", TakeBreak);
        time.MapPost("/resume", Resume);
        time.MapPost("/end-break", EndBreak);
        time.MapPatch("/running", ChangeRunning);
        time.MapPost("/entries", Add);
        time.MapPut("/entries/{id:guid}", Change);
        time.MapDelete("/entries/{id:guid}", Delete);
    }

    private static async Task<Ok<TimerState>> State(ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        TypedResults.Ok(await StateAsync(db, principal.UserId(), clock.GetCurrentInstant(), cancel));

    /// <summary>Entries and day totals from one date to another, both included.</summary>
    private static Task<Results<Ok<EntriesView>, ValidationProblem>> Entries(
        string from, string to, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        EntriesOfAsync(db, principal.UserId(), from, to, clock.GetCurrentInstant(), cancel);

    internal static async Task<Results<Ok<EntriesView>, ValidationProblem>> EntriesOfAsync(
        AppDbContext db, Guid user, string from, string to, Instant now, CancellationToken cancel)
    {
        var first = LocalDatePattern.Iso.Parse(from);
        var last = LocalDatePattern.Iso.Parse(to);
        if (!first.Success) return ApiProblem.Invalid("from", "invalid");
        if (!last.Success || last.Value < first.Value) return ApiProblem.Invalid("to", "invalid");
        if (Period.Between(first.Value, last.Value, PeriodUnits.Days).Days >= RangeMaxDays) return ApiProblem.Invalid("to", "rangeTooLong");

        var rules = await db.RulesAsync(cancel);
        var entries = await OverlappingAsync(db, user, WorkCalendar.BoundsOf(first.Value, last.Value), cancel);
        var absences = await db.Absences.AsNoTracking()
            .Where(a => a.UserId == user && a.FirstDay <= last.Value && a.LastDay >= first.Value
                && (a.Status == AbsenceStatus.Pending || a.Status == AbsenceStatus.Approved || a.Status == AbsenceStatus.CancelRequested))
            .OrderBy(a => a.FirstDay).ToListAsync(cancel);
        var days = WorkTime.MinutesByDay(entries, first.Value, last.Value, now)
            .Select(day => new DayTotal(day.Key, day.Value, rules.DayTarget(day.Key), Recognized(rules, absences, day.Key))).ToList();
        return TypedResults.Ok(new EntriesView(
            days, await ToViewsAsync(db, entries, now, cancel), await AbsenceEndpoints.ToViewsAsync(db, absences, cancel),
            await SettlementBook.ClosedThroughAsync(db, user, cancel)));
    }

    /// <summary>The tasks the person worked on last, newest first, that can still be booked.</summary>
    private static async Task<Ok<List<TaskHit>>> RecentTasks(ClaimsPrincipal principal, AppDbContext db, CancellationToken cancel)
    {
        var user = principal.UserId();
        var latest = await db.TimeEntries.AsNoTracking()
            .Where(e => e.UserId == user && e.Kind == EntryKind.Work && e.TaskId != null)
            .OrderByDescending(e => e.StartedAt).Take(200).Select(e => e.TaskId!.Value).ToListAsync(cancel);
        var ids = latest.Distinct().ToList();
        var bookable = await db.Tasks.AsNoTracking().Where(t => ids.Contains(t.Id) && t.IsLive && t.IsBookable && t.ParentId != null)
            .ToDictionaryAsync(t => t.Id, cancel);
        var tasks = ids.Where(bookable.ContainsKey).Take(RecentMax).Select(id => bookable[id]).ToList();
        return TypedResults.Ok(await TaskTree.ToHitsAsync(db, tasks, cancel));
    }

    private static async Task<Results<Ok<TimerState>, ValidationProblem, ProblemHttpResult>> Start(
        StartRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (user, now) = (principal.UserId(), clock.GetCurrentInstant());
        var running = await RunningAsync(db, user, cancel);
        if (running?.Kind == EntryKind.Work) return ApiProblem.Conflict("alreadyRunning");
        var start = request.Start is null ? TimeEntry.ToMinute(now) : Moment(request.Start.Value);
        if (start > now) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "future");
        if (CleanNote(request.Note, out var note) is { } tooLong) return tooLong;
        if (request.TaskId is { } taskId && !await IsBookableAsync(db, taskId, cancel)) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "notBookable");

        var problem = await InStepsAsync(db, cancel,
            () => { if (running is not null) Close(db, running, start, now); },
            () => db.TimeEntries.Add(Work(user, request.TaskId, note, start, now)));
        return problem ?? (Results<Ok<TimerState>, ValidationProblem, ProblemHttpResult>)TypedResults.Ok(await StateAsync(db, user, now, cancel));
    }

    private static Task<Results<Ok<TimerState>, ProblemHttpResult>> Stop(
        EndRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        StopAsync(db, clock, principal.UserId(), request.At, null, cancel);

    /// <summary>Ends the running timer, or for an admin also a running break someone forgot.</summary>
    internal static async Task<Results<Ok<TimerState>, ProblemHttpResult>> StopAsync(
        AppDbContext db, IClock clock, Guid user, LocalDateTime? at, AdminEdit? edit, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var running = await RunningAsync(db, user, cancel);
        if (running is null || (running.Kind != EntryKind.Work && edit is null)) return ApiProblem.Conflict("notRunning");
        if (running.Kind == EntryKind.Work && running.TaskId is null) return ApiProblem.Conflict("taskRequired");
        if (EndOf(running, at, now, out var end) is { } wrong) return wrong;

        var before = Snapshot(running);
        var problem = await InStepsAsync(db, cancel, () =>
        {
            Close(db, running, end, now);
            edit?.Write(db, clock, user, running.Id, "stopped", before, db.Entry(running).State == EntityState.Deleted ? null : Snapshot(running));
        });
        return problem ?? (Results<Ok<TimerState>, ProblemHttpResult>)TypedResults.Ok(await StateAsync(db, user, now, cancel));
    }

    /// <summary>The running task ends, and the next one starts at that same moment. After a break, the next one starts now.</summary>
    private static async Task<Results<Ok<TimerState>, ValidationProblem, ProblemHttpResult>> Switch(
        SwitchRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (user, now) = (principal.UserId(), clock.GetCurrentInstant());
        var running = await RunningAsync(db, user, cancel);
        if (running is null) return ApiProblem.Conflict("notRunning");
        if (running.Kind == EntryKind.Work && running.TaskId is null) return ApiProblem.Conflict("taskRequired");
        if (CleanNote(request.Note, out var note) is { } tooLong) return tooLong;
        if (!await IsBookableAsync(db, request.TaskId, cancel)) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "notBookable");
        var at = TimeEntry.ToMinute(now);
        if (running.Kind == EntryKind.Work && EndOf(running, request.At, now, out at) is { } wrong) return wrong;

        var problem = await InStepsAsync(db, cancel,
            () => Close(db, running, at, now),
            () => db.TimeEntries.Add(Work(user, request.TaskId, note, at, now)));
        return problem ?? (Results<Ok<TimerState>, ValidationProblem, ProblemHttpResult>)TypedResults.Ok(await StateAsync(db, user, now, cancel));
    }

    /// <summary>The running task ends and an unpaid break starts. The break remembers the task and note.</summary>
    private static async Task<Results<Ok<TimerState>, ProblemHttpResult>> TakeBreak(
        EndRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (user, now) = (principal.UserId(), clock.GetCurrentInstant());
        var running = await RunningAsync(db, user, cancel);
        if (running?.Kind != EntryKind.Work) return ApiProblem.Conflict("notRunning");
        if (running.TaskId is null) return ApiProblem.Conflict("taskRequired");
        if (EndOf(running, request.At, now, out var at) is { } wrong) return wrong;

        var problem = await InStepsAsync(db, cancel,
            () => Close(db, running, at, now),
            () => db.TimeEntries.Add(new TimeEntry
            {
                UserId = user, Kind = EntryKind.Break, TaskId = running.TaskId, Note = running.Note,
                StartedAt = at, CreatedAt = now, UpdatedAt = now,
            }));
        return problem ?? (Results<Ok<TimerState>, ProblemHttpResult>)TypedResults.Ok(await StateAsync(db, user, now, cancel));
    }

    /// <summary>Back to work: the break ends and the task from before it continues, with its note.</summary>
    private static async Task<Results<Ok<TimerState>, ProblemHttpResult>> Resume(
        ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (user, now) = (principal.UserId(), clock.GetCurrentInstant());
        var running = await RunningAsync(db, user, cancel);
        if (running?.Kind != EntryKind.Break) return ApiProblem.Conflict("notOnBreak");

        var at = TimeEntry.ToMinute(now);
        var problem = at <= running.StartedAt
            ? await UndoBreakAsync(db, running, now, cancel) // less than a minute: as if there had been no break
            : await InStepsAsync(db, cancel,
                () => Close(db, running, at, now),
                () => db.TimeEntries.Add(Work(user, running.TaskId, running.Note, at, now)));
        return problem ?? (Results<Ok<TimerState>, ProblemHttpResult>)TypedResults.Ok(await StateAsync(db, user, now, cancel));
    }

    /// <summary>The break ends and the day is done.</summary>
    private static async Task<Results<Ok<TimerState>, ProblemHttpResult>> EndBreak(
        ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (user, now) = (principal.UserId(), clock.GetCurrentInstant());
        var running = await RunningAsync(db, user, cancel);
        if (running?.Kind != EntryKind.Break) return ApiProblem.Conflict("notOnBreak");

        var problem = await InStepsAsync(db, cancel, () => Close(db, running, TimeEntry.ToMinute(now), now));
        return problem ?? (Results<Ok<TimerState>, ProblemHttpResult>)TypedResults.Ok(await StateAsync(db, user, now, cancel));
    }

    /// <summary>The task, note or start of the running timer.</summary>
    private static async Task<Results<Ok<TimerState>, ValidationProblem, ProblemHttpResult>> ChangeRunning(
        RunningChange request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel)
    {
        var (user, now) = (principal.UserId(), clock.GetCurrentInstant());
        var running = await RunningAsync(db, user, cancel);
        if (running?.Kind != EntryKind.Work) return ApiProblem.Conflict("notRunning");
        if (request.TaskId is { } taskId && taskId != running.TaskId)
        {
            if (!await IsBookableAsync(db, taskId, cancel)) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "notBookable");
            running.TaskId = taskId;
        }
        if (request.Note is not null)
        {
            if (CleanNote(request.Note, out var note) is { } tooLong) return tooLong;
            running.Note = note;
        }
        if (request.Start is { } start)
        {
            var moment = Moment(start);
            if (moment > now) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "future");
            running.StartedAt = moment;
        }
        running.UpdatedAt = now;

        var problem = await InStepsAsync(db, cancel);
        return problem ?? (Results<Ok<TimerState>, ValidationProblem, ProblemHttpResult>)TypedResults.Ok(await StateAsync(db, user, now, cancel));
    }

    /// <summary>Time added afterwards, for work that was not timed.</summary>
    private static Task<Results<Ok<EntryView>, ValidationProblem, ProblemHttpResult>> Add(
        NewEntryRequest request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        AddAsync(db, clock, principal.UserId(), request, null, cancel);

    internal static async Task<Results<Ok<EntryView>, ValidationProblem, ProblemHttpResult>> AddAsync(
        AppDbContext db, IClock clock, Guid user, NewEntryRequest request, AdminEdit? edit, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        if (CleanNote(request.Note, out var note) is { } tooLong) return tooLong;
        var (start, end) = (Moment(request.Start), Moment(request.End));
        if (end <= start) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "endBeforeStart");
        if (end > now) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "future");
        if (!await IsBookableAsync(db, request.TaskId, cancel)) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "notBookable");

        var entry = Work(user, request.TaskId, note, start, now);
        entry.EndedAt = end;
        var problem = await InStepsAsync(db, cancel, () =>
        {
            db.TimeEntries.Add(entry);
            edit?.Write(db, clock, user, entry.Id, "added", null, Snapshot(entry));
        });
        return problem ?? (Results<Ok<EntryView>, ValidationProblem, ProblemHttpResult>)TypedResults.Ok((await ToViewsAsync(db, [entry], now, cancel))[0]);
    }

    private static Task<Results<Ok<EntryView>, NotFound, ValidationProblem, ProblemHttpResult>> Change(
        Guid id, EntryChange request, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        ChangeAsync(db, clock, principal.UserId(), id, request, null, cancel);

    internal static async Task<Results<Ok<EntryView>, NotFound, ValidationProblem, ProblemHttpResult>> ChangeAsync(
        AppDbContext db, IClock clock, Guid user, Guid id, EntryChange request, AdminEdit? edit, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var entry = await db.TimeEntries.SingleOrDefaultAsync(e => e.Id == id && e.UserId == user, cancel);
        if (entry is null) return TypedResults.NotFound();
        db.Entry(entry).Property(e => e.Version).OriginalValue = request.Version;
        var before = Snapshot(entry);

        var start = Moment(request.Start);
        if (start > now) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "future");
        if (!entry.IsRunning)
        {
            if (request.End is null) return ApiProblem.Invalid("end", "required");
            var end = Moment(request.End.Value);
            if (end <= start) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "endBeforeStart");
            if (end > now) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "future");
            entry.EndedAt = end;
        }
        entry.StartedAt = start;
        if (entry.Kind == EntryKind.Work)
        {
            if (CleanNote(request.Note, out var note) is { } tooLong) return tooLong;
            entry.Note = note;
            if (request.TaskId is { } taskId && taskId != entry.TaskId)
            {
                if (!await IsBookableAsync(db, taskId, cancel)) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "notBookable");
                entry.TaskId = taskId;
            }
        }
        entry.UpdatedAt = now;
        edit?.Write(db, clock, user, entry.Id, "changed", before, Snapshot(entry));

        var problem = await InStepsAsync(db, cancel);
        if (problem is not null) return problem;
        return TypedResults.Ok((await ToViewsAsync(db, [entry], now, cancel))[0]);
    }

    /// <summary>Deleting a running break means it was a mistake: the task before it continues as if there had been none.</summary>
    private static Task<Results<NoContent, NotFound, ProblemHttpResult>> Delete(
        Guid id, ClaimsPrincipal principal, AppDbContext db, IClock clock, CancellationToken cancel) =>
        DeleteAsync(db, clock, principal.UserId(), id, null, cancel);

    internal static async Task<Results<NoContent, NotFound, ProblemHttpResult>> DeleteAsync(
        AppDbContext db, IClock clock, Guid user, Guid id, AdminEdit? edit, CancellationToken cancel)
    {
        var now = clock.GetCurrentInstant();
        var entry = await db.TimeEntries.SingleOrDefaultAsync(e => e.Id == id && e.UserId == user, cancel);
        if (entry is null) return TypedResults.NotFound();

        edit?.Write(db, clock, user, entry.Id, "deleted", Snapshot(entry), null);
        var problem = entry is { Kind: EntryKind.Break, IsRunning: true }
            ? await UndoBreakAsync(db, entry, now, cancel)
            : await InStepsAsync(db, cancel, () => db.TimeEntries.Remove(entry));
        return problem ?? (Results<NoContent, NotFound, ProblemHttpResult>)TypedResults.NoContent();
    }

    /// <summary>Removes a running break. The work that ended where it began runs on, or new work starts there.</summary>
    private static async Task<ProblemHttpResult?> UndoBreakAsync(AppDbContext db, TimeEntry pause, Instant now, CancellationToken cancel)
    {
        var before = await db.TimeEntries.SingleOrDefaultAsync(
            e => e.UserId == pause.UserId && e.Kind == EntryKind.Work && e.EndedAt == pause.StartedAt, cancel);
        return await InStepsAsync(db, cancel,
            () => db.TimeEntries.Remove(pause),
            () =>
            {
                if (before is not null)
                {
                    before.EndedAt = null;
                    before.UpdatedAt = now;
                }
                else
                {
                    db.TimeEntries.Add(Work(pause.UserId, pause.TaskId, pause.Note, pause.StartedAt, now));
                }
            });
    }

    public static async Task<TimerState> StateAsync(AppDbContext db, Guid user, Instant now, CancellationToken cancel)
    {
        var today = WorkCalendar.DayOf(now);
        var week = WorkCalendar.WeekStart(today);
        var (monthFirst, monthLast) = (today.With(DateAdjusters.StartOfMonth), today.With(DateAdjusters.EndOfMonth));
        var rules = await db.RulesAsync(cancel);
        var person = await db.Users.AsNoTracking().FirstAsync(u => u.Id == user, cancel);
        // The month's norm as month closing has it: a share when the person counts only for part of the month.
        var monthNorm = MonthSettlement.CountedDays(monthFirst, person.CountedFrom, person.EmployedTo) is { } counted
            ? MonthSettlement.Norm(monthFirst, counted.From, counted.To, rules.For(monthFirst).MonthlyMinutes)
            : 0;
        var from = week < monthFirst ? week : monthFirst;
        var to = week.PlusDays(6) > monthLast ? week.PlusDays(6) : monthLast;
        var entries = await OverlappingAsync(db, user, WorkCalendar.BoundsOf(from, to), cancel);
        var current = entries.Where(e => e.IsRunning).ToList();
        var views = await ToViewsAsync(db, current, now, cancel);
        var absences = await db.Absences.AsNoTracking()
            .Where(a => a.UserId == user && a.FirstDay <= to && a.LastDay >= from
                && (a.Status == AbsenceStatus.Approved || a.Status == AbsenceStatus.CancelRequested)
                && (a.Kind == AbsenceKind.Sick || a.Kind == AbsenceKind.PaidLeave))
            .ToListAsync(cancel);
        int RecognizedFrom(LocalDate first, LocalDate last)
        {
            var minutes = 0;
            for (var day = first; day <= last; day = day.PlusDays(1)) minutes += Recognized(rules, absences, day);
            return minutes;
        }

        return new TimerState(
            views.SingleOrDefault(v => v.Kind == EntryKind.Work),
            views.SingleOrDefault(v => v.Kind == EntryKind.Break),
            today, now,
            new Progress(WorkTime.Minutes(entries, WorkCalendar.BoundsOf(today), now), rules.DayTarget(today), RecognizedFrom(today, today)),
            new Progress(
                WorkTime.Minutes(entries, WorkCalendar.BoundsOf(week, week.PlusDays(6)), now),
                rules.Target(week, week.PlusDays(6)),
                RecognizedFrom(week, week.PlusDays(6))),
            new Progress(
                WorkTime.Minutes(entries, WorkCalendar.BoundsOf(monthFirst, monthLast), now), monthNorm,
                RecognizedFrom(monthFirst, monthLast)));
    }

    /// <summary>A working day's hours (7.5) on a working day of approved sick leave or paid leave; nothing otherwise.</summary>
    private static int Recognized(RuleBook rules, IEnumerable<Absence> absences, LocalDate day) =>
        WorkCalendar.IsWorkday(day) && absences.Any(a => a.IsApproved && a.Kind is AbsenceKind.Sick or AbsenceKind.PaidLeave
            && a.FirstDay <= day && a.LastDay >= day)
            ? rules.For(day).DailyMinutes
            : 0;

    /// <summary>An entry as the history keeps it, on the company clock.</summary>
    internal static object Snapshot(TimeEntry entry) => new
    {
        entry.Kind, entry.TaskId, entry.Note,
        Start = WorkCalendar.ToLocal(entry.StartedAt),
        End = entry.EndedAt is { } ended ? WorkCalendar.ToLocal(ended) : (LocalDateTime?)null,
    };

    /// <summary>A history row for an admin's change to someone's time.</summary>
    private static void Write(this AdminEdit edit, AppDbContext db, IClock clock, Guid person, Guid entry, string action, object? old, object? @new) =>
        db.Record(clock, edit.Admin, "time", entry, action, old, @new, person, edit.Reason);

    private static Task<List<TimeEntry>> OverlappingAsync(AppDbContext db, Guid user, Interval range, CancellationToken cancel) =>
        db.TimeEntries.AsNoTracking()
            .Where(e => e.UserId == user && e.StartedAt < range.End && (e.EndedAt == null || e.EndedAt > range.Start))
            .OrderBy(e => e.StartedAt).ToListAsync(cancel);

    private static Task<TimeEntry?> RunningAsync(AppDbContext db, Guid user, CancellationToken cancel) =>
        db.TimeEntries.SingleOrDefaultAsync(e => e.UserId == user && e.EndedAt == null, cancel);

    private static async Task<List<EntryView>> ToViewsAsync(AppDbContext db, List<TimeEntry> entries, Instant now, CancellationToken cancel)
    {
        var ids = entries.Where(e => e.TaskId != null).Select(e => e.TaskId!.Value).Distinct().ToList();
        var tasks = await db.Tasks.AsNoTracking().Where(t => ids.Contains(t.Id)).ToListAsync(cancel);
        var hits = (await TaskTree.ToHitsAsync(db, tasks, cancel)).ToDictionary(h => h.Id);
        return entries.Select(e => new EntryView(
            e.Id, e.Kind, e.TaskId is { } taskId ? hits.GetValueOrDefault(taskId) : null, e.Note,
            WorkCalendar.ToLocal(e.StartedAt), e.EndedAt is { } ended ? WorkCalendar.ToLocal(ended) : null,
            e.StartedAt, e.EndedAt,
            (int)((e.EndedAt ?? (now > e.StartedAt ? now : e.StartedAt)) - e.StartedAt).TotalMinutes,
            e.Version)).ToList();
    }

    private static TimeEntry Work(Guid user, long? taskId, string? note, Instant start, Instant now) => new()
    {
        UserId = user, Kind = EntryKind.Work, TaskId = taskId, Note = note, StartedAt = start, CreatedAt = now, UpdatedAt = now,
    };

    /// <summary>Ends an entry. One that would end where it began lasted less than a minute and is not kept.</summary>
    private static void Close(AppDbContext db, TimeEntry entry, Instant at, Instant now)
    {
        if (at <= entry.StartedAt)
        {
            db.TimeEntries.Remove(entry);
            return;
        }
        entry.EndedAt = at;
        entry.UpdatedAt = now;
    }

    /// <summary>When the running entry ends: now, or a time typed in, which must be after its start and not ahead.</summary>
    private static ProblemHttpResult? EndOf(TimeEntry running, LocalDateTime? typed, Instant now, out Instant end)
    {
        end = TimeEntry.ToMinute(now);
        if (typed is null) return null;
        end = Moment(typed.Value);
        if (end <= running.StartedAt) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "endBeforeStart");
        if (end > now) return ApiProblem.Problem(StatusCodes.Status400BadRequest, "future");
        return null;
    }

    private static Instant Moment(LocalDateTime local) => TimeEntry.ToMinute(WorkCalendar.ToInstant(local));

    private static ValidationProblem? CleanNote(string? typed, out string? note)
    {
        note = string.IsNullOrWhiteSpace(typed) ? null : typed.Trim();
        return note?.Length > TimeEntry.NoteMax ? ApiProblem.Invalid("note", "tooLong") : null;
    }

    private static Task<bool> IsBookableAsync(AppDbContext db, long taskId, CancellationToken cancel) =>
        db.Tasks.AnyAsync(t => t.Id == taskId && t.IsLive && t.IsBookable && t.ParentId != null, cancel);

    /// <summary>
    /// Saves after each step, all in one transaction. One step at a time, because the database allows only one
    /// running entry per person: the old one must end before the next one starts.
    /// </summary>
    private static async Task<ProblemHttpResult?> InStepsAsync(AppDbContext db, CancellationToken cancel, params Action[] steps)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancel);
        try
        {
            foreach (var step in steps)
            {
                step();
                await db.SaveChangesAsync(cancel);
            }
            if (steps.Length == 0) await db.SaveChangesAsync(cancel);
            await transaction.CommitAsync(cancel);
            return null;
        }
        catch (DbUpdateConcurrencyException)
        {
            return ApiProblem.Conflict("changedMeanwhile");
        }
        catch (DbUpdateException error) when (error.IsMonthClosed())
        {
            return ApiProblem.Conflict("monthClosed");
        }
        catch (DbUpdateException error) when (error.InnerException is PostgresException { SqlState: PostgresErrorCodes.ExclusionViolation })
        {
            return ApiProblem.Conflict("overlaps");
        }
        catch (DbUpdateException error) when (error.IsUniqueViolation())
        {
            return ApiProblem.Conflict("alreadyRunning");
        }
    }
}
