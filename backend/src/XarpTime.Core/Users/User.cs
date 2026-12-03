using NodaTime;

namespace XarpTime.Core.Users;

public enum UserRole
{
    Employee,
    Admin,
}

/// <summary>A person who may use the app. People who leave are deactivated, never deleted, so their hours stay.</summary>
public class User
{
    public const string DefaultLanguage = "bs";
    public static readonly IReadOnlySet<string> Languages = new HashSet<string> { "bs", "en" };

    public Guid Id { get; init; } = Guid.CreateVersion7();

    /// <summary>Company e-mail, always stored in lower case. Used to match the first Microsoft sign-in.</summary>
    public required string Email { get; set; }

    public required string DisplayName { get; set; }

    public UserRole Role { get; set; } = UserRole.Employee;

    public bool IsActive { get; set; } = true;

    /// <summary>The permanent Microsoft account id. Filled at the first sign-in; after that the e-mail may change.</summary>
    public Guid? EntraObjectId { get; set; }

    public LocalDate EmployedFrom { get; set; }

    public LocalDate? EmployedTo { get; set; }

    public string Language { get; set; } = DefaultLanguage;

    /// <summary>Vacation days added on 1 January of every year. Changing it does not change earlier years.</summary>
    public decimal VacationDaysPerYear { get; set; } = XarpTime.Core.Time.WorkRules.VacationDaysPerYear;

    /// <summary>
    /// The day of the opening balance: the accounts count from this day, and everything before it is in the opening
    /// balance. Null without an opening balance: counted from the first day of work.
    /// </summary>
    public LocalDate? OpeningDate { get; set; }

    public Instant CreatedAt { get; init; }

    /// <summary>Changes with every save, so two admins cannot overwrite each other's changes.</summary>
    public uint Version { get; set; }

    /// <summary>The first day the accounts count: the first day of work, or the opening balance day if that is later.</summary>
    public LocalDate CountedFrom => OpeningDate is { } opening && opening > EmployedFrom ? opening : EmployedFrom;
}
