namespace BusinessDirectory.Api.Media;

/// <summary>
/// The cost controls: how large the bucket may get, how fast one owner may upload, and the switch
/// that turns uploads off without a deployment.
///
/// <para>
/// Separate from <see cref="MediaSettings"/> on purpose. That record is credentials and addresses --
/// which bucket, which keys. This one is the budget, and it has safe defaults that work with no
/// configuration at all, because a deployment that forgets to set a cap must not get an unlimited
/// one.
/// </para>
/// </summary>
/// <param name="CapBytes">
/// The hard ceiling on total stored bytes, 8 GiB by default.
///
/// <para>
/// R2 Standard includes 10 GB-month of storage. The gap between 8 GiB and that allowance is the
/// safety margin, and it is there for two reasons that no counter in this application can see: R2
/// bills storage by the GB-hour, so bytes deleted mid-month have already been charged for, and the
/// bucket may hold objects this database knows nothing about. Raising this to 10 GiB would spend the
/// margin and make a charge likely, not merely possible.
/// </para>
/// </param>
/// <param name="ReservationMinutes">
/// How long an in-flight upload may hold budget before it stops counting. Long enough for a 5 MiB
/// video on a slow connection, short enough that a crashed request does not hold space for an hour.
/// </param>
/// <param name="UploadsPerMinute">Upload attempts one owner may make in a minute.</param>
/// <param name="UploadsPerHour">Upload attempts one owner may make in an hour.</param>
/// <param name="UploadsDisabled">
/// The kill switch. Set <c>Media:UploadsDisabled=true</c> and every upload answers 503 while reads,
/// deletes and the rest of the site carry on. It exists so that "stop uploading now" is an app
/// setting rather than a code change -- which is what makes the account-level usage check in
/// <c>docs/media-storage-budget.md</c> actionable.
/// </param>
public sealed record MediaStorageSettings(
    long CapBytes,
    int ReservationMinutes,
    int UploadsPerMinute,
    int UploadsPerHour,
    bool UploadsDisabled)
{
    /// <summary>8 GiB. Named, because it is quoted in the migration, the docs and the tests.</summary>
    public const long DefaultCapBytes = 8L * 1024 * 1024 * 1024;

    public static MediaStorageSettings Load(IConfiguration configuration) => new(
        CapBytes: Positive(configuration.GetValue("Media:StorageCapBytes", DefaultCapBytes), DefaultCapBytes),
        ReservationMinutes: Positive(configuration.GetValue("Media:ReservationMinutes", 10), 10),
        UploadsPerMinute: Positive(configuration.GetValue("Media:UploadsPerMinute", 12), 12),
        UploadsPerHour: Positive(configuration.GetValue("Media:UploadsPerHour", 120), 120),
        UploadsDisabled: configuration.GetValue("Media:UploadsDisabled", false));

    /// <summary>
    /// A zero or negative setting falls back to the default rather than being obeyed. "Cap: 0" would
    /// refuse every upload and "cap: -1" would allow every one; neither is a thing anybody means to
    /// configure, and silently meaning "unlimited" is the dangerous half.
    /// </summary>
    private static long Positive(long configured, long fallback) => configured > 0 ? configured : fallback;

    private static int Positive(int configured, int fallback) => configured > 0 ? configured : fallback;
}

/// <summary>
/// The name of the per-IP rate-limiting policy the two upload routes carry.
/// </summary>
/// <remarks>
/// A constant rather than a string at three call sites: a typo in a policy name is not a build
/// error, and an endpoint asking for a policy that does not exist throws at request time rather
/// than at startup -- which means the first person to find it is an owner uploading a photo.
/// </remarks>
public static class MediaRateLimitPolicy
{
    public const string Upload = "media-upload";
}
