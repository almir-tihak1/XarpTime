using Microsoft.AspNetCore.DataProtection.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using XarpTime.Core.Absences;
using XarpTime.Core.Audit;
using XarpTime.Core.Balances;
using XarpTime.Core.Checks;
using XarpTime.Core.Settlement;
using XarpTime.Core.Tasks;
using XarpTime.Core.Time;
using XarpTime.Core.Users;

namespace XarpTime.Api.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options), IDataProtectionKeyContext
{
    public DbSet<User> Users => Set<User>();

    public DbSet<WorkTask> Tasks => Set<WorkTask>();

    public DbSet<TimeEntry> TimeEntries => Set<TimeEntry>();

    public DbSet<Absence> Absences => Set<Absence>();

    public DbSet<BalanceEntry> BalanceEntries => Set<BalanceEntry>();

    public DbSet<MonthClosing> MonthClosings => Set<MonthClosing>();

    public DbSet<IgnoredCheck> IgnoredChecks => Set<IgnoredCheck>();

    public DbSet<AuditEntry> AuditLog => Set<AuditEntry>();

    /// <summary>The working rules over time: hours a day, the monthly norm, vacation days for new people.</summary>
    public DbSet<RuleSet> Rules => Set<RuleSet>();

    /// <summary>Keys that sign the session cookie. In the database, so a new version of the app does not sign everyone out.</summary>
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.HasPostgresExtension("pg_trgm");
        model.HasPostgresExtension("unaccent");
        model.HasPostgresExtension("btree_gist");

        model.Entity<User>(user =>
        {
            user.Property(u => u.Email).HasMaxLength(254);
            user.Property(u => u.DisplayName).HasMaxLength(120);
            user.Property(u => u.Role).HasConversion<string>().HasMaxLength(20);
            user.Property(u => u.Language).HasMaxLength(2);
            user.Property(u => u.VacationDaysPerYear).HasPrecision(4, 1).HasDefaultValue(WorkRules.VacationDaysPerYear);
            user.Property(u => u.Version).IsRowVersion();
            user.Ignore(u => u.CountedFrom);
            user.HasIndex(u => u.Email).IsUnique();
            user.HasIndex(u => u.EntraObjectId).IsUnique();
            user.ToTable(t =>
            {
                t.HasCheckConstraint("ck_users_email_lower", "email = lower(email)");
                t.HasCheckConstraint("ck_users_role", "role in ('Employee', 'Admin')");
                t.HasCheckConstraint("ck_users_language", "language in ('bs', 'en')");
                t.HasCheckConstraint("ck_users_employment", "employed_to is null or employed_to >= employed_from");
                t.HasCheckConstraint("ck_users_vacation_days", "vacation_days_per_year between 0 and 60");
            });
        });

        model.Entity<WorkTask>(task =>
        {
            task.ToTable("tasks", t =>
            {
                t.HasCheckConstraint("ck_tasks_name", "length(btrim(name)) > 0");
                // A dash or a space in a number would break paths like 100-12345-111.
                t.HasCheckConstraint("ck_tasks_number", "number is null or number ~ '^[^\\s-]+$'");
                t.HasCheckConstraint("ck_tasks_not_own_parent", "parent_id is null or parent_id <> id");
            });
            task.Property(t => t.Id).UseIdentityAlwaysColumn();
            task.Property(t => t.Name).HasMaxLength(WorkTask.NameMax);
            task.Property(t => t.Number).HasMaxLength(WorkTask.NumberMax);
            task.Property(t => t.SourceKey).HasMaxLength(200);
            task.Property(t => t.Version).IsRowVersion();
            task.HasOne<WorkTask>().WithMany().HasForeignKey(t => t.ParentId).OnDelete(DeleteBehavior.Restrict);
            task.HasOne<User>().WithMany().HasForeignKey(t => t.CreatedBy).OnDelete(DeleteBehavior.Restrict);
            task.HasIndex(t => t.ParentId);
            task.HasIndex(t => new { t.ParentId, t.Number }).IsUnique().HasFilter("number is not null");
            task.HasIndex(t => t.TimrId).IsUnique();
            task.HasIndex(t => t.SourceKey).IsUnique();
            task.HasIndex(t => t.SearchText).HasMethod("gin").HasOperators("gin_trgm_ops");
            task.HasIndex(t => t.NumberPath).HasOperators("text_pattern_ops");
            task.HasIndex(t => t.NeedsReview).HasFilter("needs_review");
        });

        model.Entity<TimeEntry>(entry =>
        {
            entry.ToTable("time_entries", t =>
            {
                t.HasCheckConstraint("ck_time_entries_kind", "kind in ('Work', 'Break')");
                t.HasCheckConstraint("ck_time_entries_end_after_start", "ended_at is null or ended_at > started_at");
                t.HasCheckConstraint("ck_time_entries_finished_work_has_task", "kind <> 'Work' or ended_at is null or task_id is not null");
            });
            entry.Property(e => e.Kind).HasConversion<string>().HasMaxLength(10);
            entry.Property(e => e.Note).HasMaxLength(TimeEntry.NoteMax);
            entry.Property(e => e.Version).IsRowVersion();
            entry.Ignore(e => e.IsRunning);
            entry.HasOne<User>().WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.Restrict);
            entry.HasOne<WorkTask>().WithMany().HasForeignKey(e => e.TaskId).OnDelete(DeleteBehavior.Restrict);
            // One thing runs at a time per person: a timer or a break, never both.
            entry.HasIndex(e => e.UserId).IsUnique().HasFilter("ended_at is null").HasDatabaseName("ux_time_entries_one_running");
            entry.HasIndex(e => new { e.UserId, e.StartedAt });
            entry.HasIndex(e => e.TaskId);
            // Nothing overlaps per person: an exclusion constraint in the migration (EF cannot describe it).
        });

        model.Entity<Absence>(absence =>
        {
            absence.ToTable("absences", t =>
            {
                t.HasCheckConstraint("ck_absences_kind", "kind in ('Vacation', 'Sick', 'PaidLeave', 'UnpaidLeave')");
                t.HasCheckConstraint("ck_absences_status", "status in ('Pending', 'Approved', 'Rejected', 'Withdrawn', 'CancelRequested', 'Cancelled')");
                t.HasCheckConstraint("ck_absences_days", "last_day >= first_day");
                t.HasCheckConstraint("ck_absences_half_day", "not half_day or (kind = 'Vacation' and first_day = last_day)");
            });
            absence.Property(a => a.Kind).HasConversion<string>().HasMaxLength(20);
            absence.Property(a => a.Status).HasConversion<string>().HasMaxLength(20);
            absence.Property(a => a.Note).HasMaxLength(Absence.NoteMax);
            absence.Property(a => a.DecisionNote).HasMaxLength(Absence.NoteMax);
            absence.Property(a => a.Version).IsRowVersion();
            absence.Ignore(a => a.IsActive);
            absence.Ignore(a => a.IsApproved);
            absence.Ignore(a => a.Days);
            absence.HasOne<User>().WithMany().HasForeignKey(a => a.UserId).OnDelete(DeleteBehavior.Restrict);
            absence.HasOne<User>().WithMany().HasForeignKey(a => a.DecidedBy).OnDelete(DeleteBehavior.Restrict);
            absence.HasIndex(a => new { a.UserId, a.FirstDay });
            absence.HasIndex(a => a.Status).HasFilter("status in ('Pending', 'CancelRequested')");
            // Active absences of one person never overlap: an exclusion constraint in the migration.
        });

        model.Entity<BalanceEntry>(entry =>
        {
            entry.ToTable("balance_entries", t =>
            {
                t.HasCheckConstraint("ck_balance_entries_account", "account in ('Days', 'Minutes')");
                t.HasCheckConstraint("ck_balance_entries_kind", "kind in ('Opening', 'Yearly', 'Vacation', 'Month', 'Correction')");
            });
            entry.Property(e => e.Id).UseIdentityAlwaysColumn();
            entry.Property(e => e.Account).HasConversion<string>().HasMaxLength(10);
            entry.Property(e => e.Kind).HasConversion<string>().HasMaxLength(20);
            entry.Property(e => e.Amount).HasPrecision(9, 2);
            entry.Property(e => e.Note).HasMaxLength(500);
            entry.HasOne<User>().WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.Restrict);
            entry.HasOne<User>().WithMany().HasForeignKey(e => e.CreatedBy).OnDelete(DeleteBehavior.Restrict);
            entry.HasOne<Absence>().WithMany().HasForeignKey(e => e.AbsenceId).OnDelete(DeleteBehavior.Restrict);
            entry.HasOne<MonthClosing>().WithMany().HasForeignKey(e => e.MonthClosingId).OnDelete(DeleteBehavior.Restrict);
            entry.HasIndex(e => new { e.UserId, e.Account, e.Date });
            entry.HasIndex(e => e.AbsenceId);
            entry.HasIndex(e => e.MonthClosingId);
            // The yearly days are added once per person and year, even when two requests ask at the same moment.
            entry.HasIndex(e => new { e.UserId, e.Account, e.Date }, "ux_balance_entries_yearly").IsUnique().HasFilter("kind = 'Yearly'")
                .HasDatabaseName("ux_balance_entries_yearly");
        });

        model.Entity<MonthClosing>(closing =>
        {
            closing.ToTable("month_closings", t =>
            {
                t.HasCheckConstraint("ck_month_closings_month", "extract(day from month) = 1");
                t.HasCheckConstraint("ck_month_closings_counted",
                    "counted_from >= month and counted_to >= counted_from and counted_to < month + interval '1 month'");
                t.HasCheckConstraint("ck_month_closings_result", "result_minutes = worked_minutes + recognized_minutes - norm_minutes");
                t.HasCheckConstraint("ck_month_closings_figures",
                    "workdays >= 0 and norm_minutes >= 0 and worked_minutes >= 0 and recognized_minutes >= 0 and unrecorded_days >= 0");
                t.HasCheckConstraint("ck_month_closings_reopened",
                    "(reopened_at is null and reopened_by is null and reopen_reason is null) " +
                    "or (reopened_at is not null and reopened_by is not null and length(btrim(reopen_reason)) > 0)");
            });
            closing.Property(c => c.VacationDays).HasPrecision(5, 1);
            closing.Property(c => c.SickDays).HasPrecision(5, 1);
            closing.Property(c => c.PaidLeaveDays).HasPrecision(5, 1);
            closing.Property(c => c.UnpaidDays).HasPrecision(5, 1);
            closing.Property(c => c.UnrecordedDays).HasPrecision(5, 1);
            closing.Property(c => c.ReopenReason).HasMaxLength(MonthClosing.ReasonMax);
            closing.Property(c => c.Version).IsRowVersion();
            closing.Ignore(c => c.IsActive);
            closing.HasOne<User>().WithMany().HasForeignKey(c => c.UserId).OnDelete(DeleteBehavior.Restrict);
            closing.HasOne<User>().WithMany().HasForeignKey(c => c.ClosedBy).OnDelete(DeleteBehavior.Restrict);
            closing.HasOne<User>().WithMany().HasForeignKey(c => c.ReopenedBy).OnDelete(DeleteBehavior.Restrict);
            // A month is closed at most once at a time per person. A reopened one stays as history.
            closing.HasIndex(c => new { c.UserId, c.Month }).IsUnique().HasFilter("reopened_at is null").HasDatabaseName("ux_month_closings_active");
            closing.HasIndex(c => c.Month);
            // Closed months refuse changes to time and absences: triggers in the migration.
        });

        model.Entity<IgnoredCheck>(check =>
        {
            check.ToTable("ignored_checks");
            check.HasKey(c => new { c.UserId, c.Key });
            check.Property(c => c.Key).HasMaxLength(IgnoredCheck.KeyMax);
            check.HasOne<User>().WithMany().HasForeignKey(c => c.UserId).OnDelete(DeleteBehavior.Restrict);
            check.HasOne<User>().WithMany().HasForeignKey(c => c.IgnoredBy).OnDelete(DeleteBehavior.Restrict);
        });

        model.Entity<RuleSet>(rules =>
        {
            rules.ToTable("settings", t =>
            {
                t.HasCheckConstraint("ck_settings_valid_from", "extract(day from valid_from) = 1");
                t.HasCheckConstraint("ck_settings_daily", $"daily_minutes between 1 and {RuleSet.DailyMax}");
                t.HasCheckConstraint("ck_settings_monthly", $"monthly_minutes between 1 and {RuleSet.MonthlyMax}");
                t.HasCheckConstraint("ck_settings_vacation_days", "vacation_days between 0 and 60");
            });
            rules.HasKey(r => r.ValidFrom);
            rules.Property(r => r.VacationDays).HasPrecision(4, 1);
            rules.HasOne<User>().WithMany().HasForeignKey(r => r.CreatedBy).OnDelete(DeleteBehavior.Restrict);
        });

        model.Entity<AuditEntry>(entry =>
        {
            entry.ToTable("audit_log");
            entry.Property(e => e.Id).UseIdentityAlwaysColumn();
            entry.Property(e => e.Entity).HasMaxLength(40);
            entry.Property(e => e.EntityId).HasMaxLength(80);
            entry.Property(e => e.Action).HasMaxLength(40);
            entry.Property(e => e.Reason).HasMaxLength(AuditEntry.ReasonMax);
            entry.HasOne<User>().WithMany().HasForeignKey(e => e.ActorId).OnDelete(DeleteBehavior.Restrict);
            entry.HasOne<User>().WithMany().HasForeignKey(e => e.SubjectUserId).OnDelete(DeleteBehavior.Restrict);
            entry.HasIndex(e => new { e.Entity, e.EntityId });
            entry.HasIndex(e => e.At);
        });
    }
}
