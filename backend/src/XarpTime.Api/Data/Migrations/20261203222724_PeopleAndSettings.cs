using System;
using Microsoft.EntityFrameworkCore.Migrations;
using NodaTime;

#nullable disable

namespace XarpTime.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class PeopleAndSettings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<LocalDate>(
                name: "opening_date",
                table: "users",
                type: "date",
                nullable: true);

            // The version of a person is PostgreSQL's own xmin column: nothing to add.

            // The opening balance day was the first opening line until now; it is on the person from here on.
            migrationBuilder.Sql("""
                update users u set opening_date = (
                    select min(b.date) from balance_entries b where b.user_id = u.id and b.kind = 'Opening')
                """);

            migrationBuilder.CreateTable(
                name: "settings",
                columns: table => new
                {
                    valid_from = table.Column<LocalDate>(type: "date", nullable: false),
                    daily_minutes = table.Column<int>(type: "integer", nullable: false),
                    monthly_minutes = table.Column<int>(type: "integer", nullable: false),
                    vacation_days = table.Column<decimal>(type: "numeric(4,1)", precision: 4, scale: 1, nullable: false),
                    created_at = table.Column<Instant>(type: "timestamp with time zone", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_settings", x => x.valid_from);
                    table.CheckConstraint("ck_settings_daily", "daily_minutes between 1 and 1440");
                    table.CheckConstraint("ck_settings_monthly", "monthly_minutes between 1 and 44640");
                    table.CheckConstraint("ck_settings_vacation_days", "vacation_days between 0 and 60");
                    table.CheckConstraint("ck_settings_valid_from", "extract(day from valid_from) = 1");
                    table.ForeignKey(
                        name: "fk_settings_users_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "ix_settings_created_by",
                table: "settings",
                column: "created_by");

            // The agreed rules the app starts with: 7.5 hours a day, 150 hours a month, 25 vacation days a year.
            migrationBuilder.Sql("""
                insert into settings (valid_from, daily_minutes, monthly_minutes, vacation_days, created_at)
                values ('2000-01-01', 450, 9000, 25, now())
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "settings");

            migrationBuilder.DropColumn(
                name: "opening_date",
                table: "users");
        }
    }
}
