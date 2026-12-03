using NodaTime;

namespace XarpTime.Core.Time;

public enum EntryKind
{
    /// <summary>Working time on a task.</summary>
    Work,

    /// <summary>An unpaid break. It is not working time, but nothing else may overlap it.</summary>
    Break,
}

/// <summary>
/// Working time or a break, from a start to an end. No end means it is running now; a person has at most one
/// running item. Times are whole minutes. A running break remembers the task and note, to continue after it.
/// </summary>
public class TimeEntry
{
    public const int NoteMax = 500;

    public Guid Id { get; init; } = Guid.CreateVersion7();

    public Guid UserId { get; init; }

    public EntryKind Kind { get; init; }

    public long? TaskId { get; set; }

    public string? Note { get; set; }

    public Instant StartedAt { get; set; }

    public Instant? EndedAt { get; set; }

    public Instant CreatedAt { get; init; }

    public Instant UpdatedAt { get; set; }

    /// <summary>PostgreSQL's row version (xmin): a change based on an older version is refused.</summary>
    public uint Version { get; private set; }

    public bool IsRunning => EndedAt is null;

    /// <summary>The moment cut to the whole minute. Every stored time is a whole minute.</summary>
    public static Instant ToMinute(Instant moment) => Instant.FromUnixTimeSeconds(moment.ToUnixTimeSeconds() / 60 * 60);
}
