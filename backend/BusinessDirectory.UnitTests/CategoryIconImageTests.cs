using BusinessDirectory.Api.Media;
using Microsoft.AspNetCore.Http;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// The 100 KB category icon (S0047).
///
/// <para>
/// The limit is the whole feature as far as these tests are concerned. An icon is drawn at forty
/// pixels square; a file that needs half a megabyte to say that is a photograph somebody chose by
/// mistake, and accepting it would put it on the homepage and in the storage account. So the
/// boundary is asserted to the byte, in both directions, and the message a staff member is shown at
/// that boundary is asserted too -- because 102,401 bytes and the 102,400-byte limit both read
/// "100 KB", and a refusal that says the file is exactly the size it is allowed to be is a bug
/// report waiting to be filed.
/// </para>
/// </summary>
public class CategoryIconImageTests
{
    private static MediaValidation CheckIcon(byte[] bytes) =>
        MediaFile.Validate(
            new MemoryStream(bytes), MediaKind.Logo, bytes.Length, MediaFile.MaxCategoryIconBytes);

    // ------------------------------------------------------------------ the limit
    [Fact]
    public void The_icon_limit_is_exactly_100_kilobytes()
    {
        Assert.Equal(102_400, MediaFile.MaxCategoryIconBytes);
        Assert.Equal(100 * 1024, MediaFile.MaxCategoryIconBytes);
    }

    [Fact]
    public void The_icon_limit_is_tighter_than_the_photo_limit()
    {
        // If these ever met, the tighter limit would have stopped being a decision.
        Assert.True(MediaFile.MaxCategoryIconBytes < MediaFile.MaxPhotoBytes);
    }

    [Fact]
    public void A_png_of_exactly_the_limit_is_accepted()
    {
        var result = CheckIcon(MediaFixtures.Png(102_400));

        Assert.True(result.Ok, result.Message);
        Assert.Equal(MediaFile.Png, result.ContentType);
    }

    [Fact]
    public void A_jpeg_of_exactly_the_limit_is_accepted()
    {
        var result = CheckIcon(MediaFixtures.Jpeg(102_400));

        Assert.True(result.Ok, result.Message);
        Assert.Equal(MediaFile.Jpeg, result.ContentType);
    }

    [Fact]
    public void One_byte_over_the_limit_is_refused()
    {
        var result = CheckIcon(MediaFixtures.Png(102_401));

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status413PayloadTooLarge, result.StatusCode);
    }

    [Fact]
    public void At_the_boundary_the_refusal_gives_bytes_rather_than_rounded_units()
    {
        /* Both sides of the comparison round to "100 KB", so the message has to escape its own
           units. The front end escapes it the same way -- `tooBig` in media-limits.ts -- and
           `scripts/media-limits.test.mjs` asserts that both still do. */
        var result = CheckIcon(MediaFixtures.Png(102_401));

        /* Grouped the Indian way -- 1,02,401, not 102,401 -- because `TooBigMessage` pins en-IN
           rather than taking the host's culture. The message is read by a person in Hyderabad, and
           a container that came up in another locale must not change it. */
        Assert.Contains("1,02,401 bytes", result.Message);
        Assert.Contains("1,02,400 bytes", result.Message);
    }

    [Fact]
    public void A_file_a_photo_would_accept_is_refused_as_an_icon()
    {
        // The same bytes, the same validator, two different answers. This is the override working.
        var bytes = MediaFixtures.Png(200_000);

        Assert.True(MediaFile.Validate(new MemoryStream(bytes), MediaKind.Logo, bytes.Length).Ok);
        Assert.False(CheckIcon(bytes).Ok);
    }

    [Fact]
    public void The_override_cannot_be_reached_by_accident()
    {
        // Omitting it must leave every existing caller on the kind's own limit, unchanged.
        var bytes = MediaFixtures.Png(200_000);

        Assert.True(MediaFile.Validate(new MemoryStream(bytes), MediaKind.Photo, bytes.Length).Ok);
        Assert.True(MediaFile.Validate(new MemoryStream(bytes), MediaKind.Award, bytes.Length).Ok);
    }

    // ------------------------------------------------------------------ the format
    [Theory]
    [InlineData("svg")]
    [InlineData("webp")]
    [InlineData("gif")]
    [InlineData("executable")]
    public void An_icon_may_not_be_a_format_this_project_does_not_serve(string what)
    {
        /* SVG is the one worth naming: it is the format somebody reaches for when the word is
           "icon", and it is a document that can carry script. It was refused before this feature
           existed and it is refused now, because an icon goes through the same validator. */
        var bytes = what switch
        {
            "svg" => MediaFixtures.Svg(),
            "webp" => MediaFixtures.WebP(),
            "gif" => MediaFixtures.Gif(),
            _ => MediaFixtures.Executable(),
        };

        var result = CheckIcon(bytes);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status415UnsupportedMediaType, result.StatusCode);
    }

    [Fact]
    public void A_png_header_glued_to_something_else_is_refused()
    {
        // Twelve bytes of signature is not a PNG. The container is walked, as it is for a photo.
        var result = CheckIcon(MediaFixtures.PngHeaderOverZip());

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status422UnprocessableEntity, result.StatusCode);
    }

    [Fact]
    public void An_empty_file_is_refused_before_anything_else()
    {
        var result = CheckIcon([]);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status400BadRequest, result.StatusCode);
    }

    // ------------------------------------------------------------------ the storage key
    [Fact]
    public void The_storage_key_names_the_category_and_nothing_from_the_upload()
    {
        var key = MediaFile.NewCategoryIconKey(41, MediaFile.Png);

        Assert.StartsWith("categories/41/icon/", key);
        Assert.EndsWith(".png", key);
        // `categories_icon_storage_prefix_check` (S0047) says the same thing in the database.
        Assert.DoesNotContain("listings/", key);
        Assert.DoesNotContain("..", key);
    }

    [Fact]
    public void Two_uploads_for_one_category_never_share_a_key()
    {
        // Otherwise replacing an icon would overwrite the object the old row still points at, and
        // the ledger would be charged for bytes that were never added.
        var keys = Enumerable.Range(0, 50)
            .Select(_ => MediaFile.NewCategoryIconKey(7, MediaFile.Jpeg))
            .ToHashSet();

        Assert.Equal(50, keys.Count);
    }

    [Fact]
    public void The_extension_follows_the_verified_type_and_not_the_claim()
    {
        Assert.EndsWith(".jpg", MediaFile.NewCategoryIconKey(1, MediaFile.Jpeg));
        Assert.EndsWith(".png", MediaFile.NewCategoryIconKey(1, MediaFile.Png));
    }

    // ------------------------------------------------------------------ the ledger
    [Fact]
    public void An_icons_reservation_is_recorded_as_a_kind_the_ledger_allows()
    {
        /* `media_storage_reservations_kind_check` (S0045) allows logo, photo, video and award and
           nothing else. Widening it needs a destructive migration, so an icon is recorded as a
           logo -- and the reservation still says what it really is, in `storage_key` and in a null
           `listing_id`. If this value ever stops being one the CHECK allows, every icon upload
           fails at the reservation with a constraint violation. */
        Assert.Contains(
            MediaBudget.CategoryIconLedgerKind,
            new[] { "logo", "photo", "video", "award" });
    }

    [Fact]
    public void The_ledgers_word_for_a_listing_kind_is_the_lowercase_enum_name()
    {
        Assert.Equal("logo", MediaBudget.LedgerKind(MediaKind.Logo));
        Assert.Equal("photo", MediaBudget.LedgerKind(MediaKind.Photo));
        Assert.Equal("video", MediaBudget.LedgerKind(MediaKind.Video));
        Assert.Equal("award", MediaBudget.LedgerKind(MediaKind.Award));
    }
}
