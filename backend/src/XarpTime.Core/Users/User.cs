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

    public Instant CreatedAt { get; init; }
}
