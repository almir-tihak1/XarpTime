using NodaTime;

namespace XarpTime.Core.Tasks;

/// <summary>
/// A task or order that time is recorded on. Tasks form a tree: Acme GmbH › order › activity › sub-task.
/// Tasks are never deleted, only switched off, because recorded time points at them.
/// </summary>
public class WorkTask
{
    public const int NameMax = 300;
    public const int NumberMax = 20;

    public long Id { get; init; }

    public long? ParentId { get; set; }

    public required string Name { get; set; }

    /// <summary>Order or activity number, e.g. 100 or 12345. Unique among the children of one parent.</summary>
    public string? Number { get; set; }

    public bool IsBookable { get; set; }

    public bool IsActive { get; set; } = true;

    /// <summary>Its children are orders: listed newest first, and people may type an order number that is not in the list yet.</summary>
    public bool IsOrderList { get; set; }

    /// <summary>An order number someone typed that was not in the list. An admin checks it and names it.</summary>
    public bool NeedsReview { get; set; }

    /// <summary>Timr's id, for importing a fresh export again.</summary>
    public long? TimrId { get; set; }

    /// <summary>The prototype's id for the top-level tasks that have no Timr id, for importing again.</summary>
    public string? SourceKey { get; set; }

    public Guid? CreatedBy { get; set; }

    public Instant CreatedAt { get; init; }

    // Filled in by the database from the tree (see TaskTree), never set by hand.

    /// <summary>Numbers of the whole path, e.g. 100-12345-111. Empty when the task has no number.</summary>
    public string NumberPath { get; private set; } = "";

    /// <summary>Number and name, lower case, without č, ć, š, ž, đ marks.</summary>
    public string OwnText { get; private set; } = "";

    /// <summary>Numbers and names of the whole path, lower case, without marks.</summary>
    public string SearchText { get; private set; } = "";

    public long[] AncestorIds { get; private set; } = [];

    /// <summary>Active, and every task above it is active too.</summary>
    public bool IsLive { get; private set; }

    public uint Version { get; private set; }

    public static string? CleanNumber(string? number) => string.IsNullOrWhiteSpace(number) ? null : number.Trim();
}
