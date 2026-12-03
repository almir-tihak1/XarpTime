using XarpTime.Core.Tasks;

namespace XarpTime.Core.Tests;

public class TaskTextTests
{
    [Theory]
    [InlineData("Ćevapi", "cevapi")]
    [InlineData("ČĆŠŽĐ", "ccszd")]
    [InlineData("Straße", "strasse")]
    [InlineData("Größe Übung", "grosse ubung")]
    [InlineData("Planung 100", "planung 100")]
    public void Typed_words_lose_case_and_marks_like_the_database(string typed, string expected) =>
        Assert.Equal(expected, TaskText.Normalize(typed));

    [Fact]
    public void Words_are_split_on_any_space() =>
        Assert.Equal(["blueriver", "development"], TaskText.Words("  BlueRiver \t Development "));

    [Theory]
    [InlineData("100-12345-111", true)]
    [InlineData("100-", true)]
    [InlineData("100-123", true)]
    [InlineData("100", false)]
    [InlineData("100 123", false)]
    [InlineData("planung-100", false)]
    public void A_number_path_is_digits_joined_by_dashes(string query, bool expected) =>
        Assert.Equal(expected, TaskText.IsNumberPath(query));

    [Theory]
    [InlineData("123456", true)]
    [InlineData("100", true)]
    [InlineData("60", false)]
    [InlineData("1032a", false)]
    public void An_order_number_has_three_or_more_digits(string query, bool expected) =>
        Assert.Equal(expected, TaskText.IsOrderNumber(query));

    [Theory]
    [InlineData("12345", true)]
    [InlineData("Support", true)]
    [InlineData("600-41", false)]
    [InlineData("600 41", false)]
    [InlineData("123456789012345678901", false)]
    public void A_number_may_not_contain_a_dash_or_a_space(string number, bool expected) =>
        Assert.Equal(expected, TaskText.IsValidNumber(number));
}
