using NodaTime;
using XarpTime.Core.Absences;
using XarpTime.Core.Time;

namespace XarpTime.Core.Settlement;

/// <summary>
/// What one month gives for one person, for the counted days <paramref name="From"/> to <paramref name="To"/>.
/// Minutes for the hours account, days for the vacation days account.
/// </summary>
/// <param name="Workdays">Working days counted, Monday to Friday.</param>
/// <param name="NormMinutes">150 hours, or less when the person was counted for only part of the month.</param>
/// <param name="RecognizedMinutes">Sick leave and paid leave: 7.5 hours a working day.</param>
/// <param name="VacationDays">Approved vacation in the month. Its days came off the balance when it was approved.</param>
/// <param name="UnrecordedDays">Working days without any work and without an absence: each takes a vacation day.</param>
public sealed record MonthFigures(
    LocalDate Month, LocalDate From, LocalDate To, int Workdays,
    int NormMinutes, int WorkedMinutes, int RecognizedMinutes,
    decimal VacationDays, decimal SickDays, decimal PaidLeaveDays, decimal UnpaidDays,
    decimal UnrecordedDays, IReadOnlyList<LocalDate> UnrecordedDates)
{
    /// <summary>Worked plus recognized, minus the norm. Above zero is extra time, below zero a minus.</summary>
    public int ResultMinutes => WorkedMinutes + RecognizedMinutes - NormMinutes;
}

/// <summary>
/// The agreed rules for a month:
/// <list type="bullet">
/// <item>The norm is a fixed 150 hours, whatever the number of working days. Counted for part of the month only
/// (starting or leaving), it is cut in proportion to the working days.</item>
/// <item>Result = worked + recognized − norm. Sick leave and paid leave are recognized at 7.5 hours a day;
/// vacation and unpaid leave are not, so their hours are missing by themselves and never taken a second time.</item>
/// <item>A working day without work and without an absence is a day off and takes one vacation day. Half a day of
/// vacation with no work at all that day counts as a whole day.</item>
/// </list>
/// </summary>
public static class MonthSettlement
{
    public static LocalDate FirstOf(LocalDate day) => day.With(DateAdjusters.StartOfMonth);

    public static LocalDate LastOf(LocalDate day) => day.With(DateAdjusters.EndOfMonth);

    /// <summary>
    /// The days of the month that count for a person who is counted from <paramref name="start"/> (start of work, or
    /// the day of the opening balance) until <paramref name="end"/> (last day of work). Null when no day counts.
    /// </summary>
    public static (LocalDate From, LocalDate To)? CountedDays(LocalDate month, LocalDate start, LocalDate? end)
    {
        var from = FirstOf(month) > start ? FirstOf(month) : start;
        var to = end is { } last && last < LastOf(month) ? last : LastOf(month);
        return to >= from ? (from, to) : null;
    }

    /// <summary>The norm for the counted days: the whole 150 hours, or a share by working days, to the minute.</summary>
    public static int Norm(LocalDate month, LocalDate from, LocalDate to, int monthlyMinutes = WorkRules.MonthlyMinutes)
    {
        var all = WorkCalendar.CountWorkdays(FirstOf(month), LastOf(month));
        var counted = WorkCalendar.CountWorkdays(from, to);
        if (counted >= all) return monthlyMinutes;
        return (int)Math.Round((decimal)monthlyMinutes * counted / all, MidpointRounding.AwayFromZero);
    }

    /// <summary>
    /// Works out the month from the minutes worked on each day and the person's absences (only approved ones count).
    /// Days without work become days off only up to <paramref name="settledTo"/>: in the running month, today and
    /// later days may still get time.
    /// </summary>
    public static MonthFigures Calculate(
        LocalDate month, LocalDate from, LocalDate to,
        IReadOnlyDictionary<LocalDate, int> workedByDay, IEnumerable<Absence> absences, LocalDate settledTo,
        int monthlyMinutes = WorkRules.MonthlyMinutes, int dailyMinutes = WorkRules.DailyMinutes)
    {
        if (FirstOf(from) != FirstOf(month) || FirstOf(to) != FirstOf(month) || to < from)
            throw new ArgumentException("The counted days must lie inside the month.");

        var approved = absences.Where(a => a.IsApproved && a.FirstDay <= to && a.LastDay >= from).ToList();
        int workdays = 0, worked = 0, recognized = 0;
        decimal vacation = 0, sick = 0, paid = 0, unpaid = 0, unrecorded = 0;
        var unrecordedDates = new List<LocalDate>();

        for (var day = from; day <= to; day = day.PlusDays(1))
        {
            var minutes = workedByDay.GetValueOrDefault(day);
            worked += minutes; // weekend work counts too
            if (!WorkCalendar.IsWorkday(day)) continue;

            workdays++;
            var absence = approved.FirstOrDefault(a => a.FirstDay <= day && a.LastDay >= day);
            var dayOff = minutes == 0 && day <= settledTo;
            switch (absence?.Kind)
            {
                case AbsenceKind.Sick:
                    sick++;
                    recognized += dailyMinutes;
                    break;
                case AbsenceKind.PaidLeave:
                    paid++;
                    recognized += dailyMinutes;
                    break;
                case AbsenceKind.UnpaidLeave:
                    unpaid++;
                    break;
                case AbsenceKind.Vacation when absence.HalfDay:
                    vacation += 0.5m;
                    if (dayOff)
                    {
                        // Nothing recorded at all that day: the other half is a day off as well.
                        unrecorded += 0.5m;
                        unrecordedDates.Add(day);
                    }
                    break;
                case AbsenceKind.Vacation:
                    vacation++;
                    break;
                default:
                    if (dayOff)
                    {
                        unrecorded++;
                        unrecordedDates.Add(day);
                    }
                    break;
            }
        }

        return new MonthFigures(
            FirstOf(month), from, to, workdays, Norm(month, from, to, monthlyMinutes), worked, recognized,
            vacation, sick, paid, unpaid, unrecorded, unrecordedDates);
    }
}
