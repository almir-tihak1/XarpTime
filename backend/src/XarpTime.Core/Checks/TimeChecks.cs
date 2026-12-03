using System.Globalization;
using NodaTime;
using XarpTime.Core.Absences;
using XarpTime.Core.Time;

namespace XarpTime.Core.Checks;

/// <summary>An error makes the time wrong; a warning may be right, but usually is not.</summary>
public enum CheckSeverity
{
    Error,
    Warning,
}

/// <summary>
/// What the checks look for. Overlapping time and time in the future cannot happen: the database and the API refuse
/// them, so they are not checked here.
/// </summary>
public enum CheckKind
{
    /// <summary>Working time without a task: it cannot be reported or invoiced.</summary>
    NoTask,

    /// <summary>Working time on a task that was switched off or can no longer be booked.</summary>
    TaskOff,

    /// <summary>A timer or a break that has been running for more than 12 hours.</summary>
    Running,

    /// <summary>One finished entry of more than 12 hours.</summary>
    LongEntry,

    /// <summary>More than 10 hours of work on one day.</summary>
    LongDay,

    /// <summary>A past working day without any time or absence: it takes a vacation day when the month is closed.</summary>
    NoTime,

    /// <summary>Half a day of vacation and no time at all that day: the other half is taken too.</summary>
    HalfDayNoTime,

    /// <summary>Time recorded on a day of approved absence. Sick and paid leave then count twice.</summary>
    WorkOnAbsence,
}

/// <summary>
/// One problem. <paramref name="EntryId"/> for problems of one entry; <paramref name="Minutes"/> is how long the
/// entry runs or how much was worked that day; <paramref name="Absence"/> the kind of absence on the day.
/// </summary>
public sealed record Finding(CheckKind Kind, LocalDate Day, Guid? EntryId = null, int? Minutes = null, AbsenceKind? Absence = null)
{
    public CheckSeverity Severity => Kind is CheckKind.NoTask or CheckKind.Running ? CheckSeverity.Error : CheckSeverity.Warning;

    /// <summary>Stays the same while the problem lasts, so it can be ignored. A fixed problem simply disappears.</summary>
    public string Key => EntryId is { } id
        ? $"{Kind}:{id}"
        : $"{Kind}:{Day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}";
}

/// <summary>
/// Checks a person's recorded time. Run over the days that can still change: from the first day after the last closed
/// month (or the person's first counted day) to today, or to the last day of work for someone who left. A problem
/// disappears as soon as it is fixed.
/// </summary>
public static class TimeChecks
{
    public const int LongEntryMinutes = 12 * 60;
    public const int LongDayMinutes = 10 * 60;

    /// <param name="entries">The person's time that touches the days from <paramref name="from"/> to today.</param>
    /// <param name="absences">The person's absences there that still count: waiting or approved.</param>
    /// <param name="bookable">The tasks of these entries that can still be booked.</param>
    /// <param name="from">The first day that can still change.</param>
    /// <param name="to">The last day to check: today, or the person's last day of work.</param>
    public static List<Finding> Run(
        IReadOnlyCollection<TimeEntry> entries, IReadOnlyCollection<Absence> absences, IReadOnlySet<long> bookable,
        LocalDate from, LocalDate to, Instant now)
    {
        var today = WorkCalendar.DayOf(now);
        if (to > today) to = today;
        var findings = new List<Finding>();
        if (from > to) return findings;
        var start = WorkCalendar.BoundsOf(from).Start;

        // Entries that began before the first open day lie in a closed month and cannot change any more.
        foreach (var entry in entries.Where(e => e.StartedAt >= start))
        {
            var day = WorkCalendar.DayOf(entry.StartedAt);
            var minutes = (int)((entry.EndedAt ?? (now > entry.StartedAt ? now : entry.StartedAt)) - entry.StartedAt).TotalMinutes;
            if (entry.Kind == EntryKind.Work)
            {
                if (entry.TaskId is not { } task) findings.Add(new Finding(CheckKind.NoTask, day, entry.Id));
                else if (!bookable.Contains(task)) findings.Add(new Finding(CheckKind.TaskOff, day, entry.Id));
            }
            if (entry.IsRunning && minutes > LongEntryMinutes) findings.Add(new Finding(CheckKind.Running, day, entry.Id, minutes));
            else if (!entry.IsRunning && entry.Kind == EntryKind.Work && minutes > LongEntryMinutes)
                findings.Add(new Finding(CheckKind.LongEntry, day, entry.Id, minutes));
        }

        foreach (var (day, minutes) in WorkTime.MinutesByDay(entries, from, to, now))
        {
            if (minutes > LongDayMinutes) findings.Add(new Finding(CheckKind.LongDay, day, Minutes: minutes));
            if (!WorkCalendar.IsWorkday(day)) continue;

            // A waiting request covers the day too: the admin decides it before the month can be closed.
            var absence = absences.FirstOrDefault(a => a.IsActive && a.FirstDay <= day && a.LastDay >= day);
            if (minutes == 0 && day < today)
            {
                if (absence is null) findings.Add(new Finding(CheckKind.NoTime, day));
                else if (absence is { IsApproved: true, Kind: AbsenceKind.Vacation, HalfDay: true })
                    findings.Add(new Finding(CheckKind.HalfDayNoTime, day, Absence: AbsenceKind.Vacation));
            }
            else if (minutes > 0 && absence is { IsApproved: true, HalfDay: false })
            {
                findings.Add(new Finding(CheckKind.WorkOnAbsence, day, Minutes: minutes, Absence: absence.Kind));
            }
        }

        return findings.OrderByDescending(f => f.Day).ThenBy(f => f.Severity).ThenBy(f => f.Kind).ToList();
    }
}
