using Microsoft.EntityFrameworkCore;
using XarpTime.Core.Users;

namespace XarpTime.Api.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<User>(user =>
        {
            user.Property(u => u.Email).HasMaxLength(254);
            user.Property(u => u.DisplayName).HasMaxLength(120);
            user.Property(u => u.Role).HasConversion<string>().HasMaxLength(20);
            user.Property(u => u.Language).HasMaxLength(2);
            user.HasIndex(u => u.Email).IsUnique();
            user.HasIndex(u => u.EntraObjectId).IsUnique();
            user.ToTable(t =>
            {
                t.HasCheckConstraint("ck_users_email_lower", "email = lower(email)");
                t.HasCheckConstraint("ck_users_role", "role in ('Employee', 'Admin')");
                t.HasCheckConstraint("ck_users_language", "language in ('bs', 'en')");
                t.HasCheckConstraint("ck_users_employment", "employed_to is null or employed_to >= employed_from");
            });
        });
    }
}
