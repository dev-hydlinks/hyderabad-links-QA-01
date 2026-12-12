using BusinessDirectory.Api.Media;
using Microsoft.Extensions.Configuration;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// The cost controls read from configuration. Small tests, and the one that matters is that a
/// missing or nonsensical setting cannot produce an unlimited cap.
/// </summary>
public class MediaStorageSettingsTests
{
    private static MediaStorageSettings Load(params (string Key, string Value)[] settings) =>
        MediaStorageSettings.Load(new ConfigurationBuilder()
            .AddInMemoryCollection(settings.Select(s => new KeyValuePair<string, string?>(s.Key, s.Value)))
            .Build());

    [Fact]
    public void With_nothing_configured_the_cap_is_eight_gibibytes()
    {
        var settings = Load();

        Assert.Equal(8L * 1024 * 1024 * 1024, settings.CapBytes);
        Assert.Equal(8_589_934_592, settings.CapBytes);
        Assert.False(settings.UploadsDisabled);
    }

    [Fact]
    public void The_cap_sits_below_the_ten_gigabyte_free_allowance()
    {
        /* R2 Standard includes 10 GB-month. The default cap has to be under it with room to spare,
           because bytes deleted mid-month have already been charged for and the bucket may hold
           objects no row knows about. 8 GiB is 8.59 GB, so the margin is about 1.4 GB. */
        Assert.True(MediaStorageSettings.DefaultCapBytes < 10_000_000_000);
    }

    [Fact]
    public void A_configured_cap_is_obeyed()
    {
        Assert.Equal(1_000_000, Load(("Media:StorageCapBytes", "1000000")).CapBytes);
    }

    [Theory]
    [InlineData("0")]
    [InlineData("-1")]
    [InlineData("-8589934592")]
    public void A_zero_or_negative_cap_falls_back_to_the_default(string configured)
    {
        /* The dangerous half is the negative one: "cap: -1" would make every comparison pass and
           every upload succeed, which is an unlimited bucket written as a typo. Zero would refuse
           every upload, which is merely annoying. Neither is obeyed. */
        Assert.Equal(MediaStorageSettings.DefaultCapBytes, Load(("Media:StorageCapBytes", configured)).CapBytes);
    }

    [Fact]
    public void The_kill_switch_is_off_unless_it_is_set()
    {
        Assert.False(Load().UploadsDisabled);
        Assert.True(Load(("Media:UploadsDisabled", "true")).UploadsDisabled);
        Assert.False(Load(("Media:UploadsDisabled", "false")).UploadsDisabled);
    }

    [Fact]
    public void The_rate_limits_have_working_defaults()
    {
        var settings = Load();

        Assert.True(settings.UploadsPerMinute > 0);
        Assert.True(settings.UploadsPerHour > settings.UploadsPerMinute);
        Assert.True(settings.ReservationMinutes > 0);
    }

    [Theory]
    [InlineData("0")]
    [InlineData("-5")]
    public void A_nonsensical_rate_limit_falls_back_rather_than_letting_everything_through(string configured)
    {
        var settings = Load(
            ("Media:UploadsPerMinute", configured),
            ("Media:UploadsPerHour", configured),
            ("Media:ReservationMinutes", configured));

        Assert.Equal(12, settings.UploadsPerMinute);
        Assert.Equal(120, settings.UploadsPerHour);
        Assert.Equal(10, settings.ReservationMinutes);
    }

    [Fact]
    public void A_configured_rate_limit_is_obeyed()
    {
        var settings = Load(("Media:UploadsPerMinute", "3"), ("Media:UploadsPerHour", "40"));

        Assert.Equal(3, settings.UploadsPerMinute);
        Assert.Equal(40, settings.UploadsPerHour);
    }
}

/// <summary>
/// The arithmetic the storage-full response is built from. The reservation itself needs a database
/// and is covered by `database/sqlserver/checks/media_storage_budget.sql`.
/// </summary>
public class MediaBudgetUsageTests
{
    private static MediaBudget.Usage Usage(long committed, long pending, long cap = 8L * 1024 * 1024 * 1024) =>
        new(committed, pending, cap, ObjectCount: 0);

    [Fact]
    public void Used_bytes_count_both_what_is_stored_and_what_is_in_flight()
    {
        var usage = Usage(committed: 1_000, pending: 500);

        Assert.Equal(1_500, usage.UsedBytes);
    }

    [Fact]
    public void Headroom_is_the_cap_less_what_is_used()
    {
        var usage = Usage(committed: 1_000, pending: 0, cap: 2_000);

        Assert.Equal(1_000, usage.FreeBytes);
        Assert.Equal(50, usage.PercentUsed);
    }

    [Fact]
    public void Headroom_never_goes_negative()
    {
        // A ledger that has drifted over the cap must report "full", not a negative allowance that
        // some caller then adds to a file size and treats as room.
        var usage = Usage(committed: 5_000, pending: 0, cap: 2_000);

        Assert.Equal(0, usage.FreeBytes);
        Assert.Equal(100, usage.PercentUsed);
    }

    [Fact]
    public void The_storage_full_message_does_not_tell_the_owner_to_try_again()
    {
        /* "Try again later" is wrong here and worth a test: retrying a full bucket cannot work, and
           an owner who retries twenty times costs twenty Class A operations to be told the same
           thing. The message asks them to tell us instead. */
        Assert.Contains("full", MediaBudget.StorageFullMessage);
        Assert.DoesNotContain("try again", MediaBudget.StorageFullMessage, StringComparison.OrdinalIgnoreCase);
    }
}
