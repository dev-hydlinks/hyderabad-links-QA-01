using BusinessDirectory.Api.Media;
using Microsoft.AspNetCore.Http;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// What a file really is decides whether it is accepted, so these tests are the ones standing
/// between the gallery and someone uploading an executable named photo.jpg -- and, since the strict
/// limits, between the R2 bucket and a file nobody meant to allow.
///
/// <para>
/// Every case goes through <see cref="MediaFile.Validate"/> rather than through
/// <see cref="MediaFile.SniffContentType"/> alone, because sniffing is only the first of the three
/// gates and testing it by itself would prove the weakest part works.
/// </para>
/// </summary>
public class MediaFileTests
{
    private static MediaValidation Check(byte[] bytes, MediaKind kind) =>
        MediaFile.Validate(new MemoryStream(bytes), kind, bytes.Length);

    // ------------------------------------------------------------------ the limits themselves
    [Fact]
    public void The_photo_limit_is_exactly_500_kibibytes()
    {
        Assert.Equal(512_000, MediaFile.MaxPhotoBytes);
        Assert.Equal(512_000, MediaFile.MaxBytesFor(MediaKind.Photo));
        // A logo and an award are images, so they carry the image limit, not one of their own.
        Assert.Equal(512_000, MediaFile.MaxBytesFor(MediaKind.Logo));
        Assert.Equal(512_000, MediaFile.MaxBytesFor(MediaKind.Award));
    }

    [Fact]
    public void The_video_limit_is_exactly_5_mebibytes()
    {
        Assert.Equal(5_242_880, MediaFile.MaxVideoBytes);
        Assert.Equal(5_242_880, MediaFile.MaxBytesFor(MediaKind.Video));
    }

    [Fact]
    public void Only_png_and_jpeg_are_image_types()
    {
        Assert.Equal(["image/jpeg", "image/png"], MediaFile.ImageTypes.OrderBy(t => t).ToArray());
    }

    // ------------------------------------------------------------------ valid, under the limit
    [Theory]
    [InlineData(MediaKind.Photo)]
    [InlineData(MediaKind.Logo)]
    [InlineData(MediaKind.Award)]
    public void A_png_under_the_limit_is_accepted_for_every_image_kind(MediaKind kind)
    {
        var result = Check(MediaFixtures.Png(200_000), kind);

        Assert.True(result.Ok, result.Message);
        Assert.Equal(MediaFile.Png, result.ContentType);
        Assert.Equal((4, 7), result.Size);
    }

    [Theory]
    [InlineData(MediaKind.Photo)]
    [InlineData(MediaKind.Logo)]
    [InlineData(MediaKind.Award)]
    public void A_jpeg_under_the_limit_is_accepted_for_every_image_kind(MediaKind kind)
    {
        var result = Check(MediaFixtures.Jpeg(200_000), kind);

        Assert.True(result.Ok, result.Message);
        Assert.Equal(MediaFile.Jpeg, result.ContentType);
        Assert.Equal((2, 3), result.Size);
    }

    [Fact]
    public void An_mp4_under_the_limit_is_accepted()
    {
        var result = Check(MediaFixtures.Mp4(1_000_000), MediaKind.Video);

        Assert.True(result.Ok, result.Message);
        Assert.Equal(MediaFile.Mp4, result.ContentType);
        // Dimensions are not read for video: that would mean parsing the sample tables.
        Assert.Null(result.Size);
    }

    // ------------------------------------------------------------------ exactly at the limit
    [Fact]
    public void A_png_of_exactly_the_limit_is_accepted()
    {
        var result = Check(MediaFixtures.Png(512_000), MediaKind.Photo);

        Assert.True(result.Ok, result.Message);
    }

    [Fact]
    public void A_jpeg_of_exactly_the_limit_is_accepted()
    {
        var result = Check(MediaFixtures.Jpeg(512_000), MediaKind.Photo);

        Assert.True(result.Ok, result.Message);
    }

    [Fact]
    public void An_mp4_of_exactly_the_limit_is_accepted()
    {
        var result = Check(MediaFixtures.Mp4(5_242_880), MediaKind.Video);

        Assert.True(result.Ok, result.Message);
    }

    // ------------------------------------------------------------------ one byte over
    [Fact]
    public void A_png_one_byte_over_the_limit_is_refused()
    {
        var result = Check(MediaFixtures.Png(512_001), MediaKind.Photo);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status413PayloadTooLarge, result.StatusCode);
        Assert.Contains("limit", result.Message);
    }

    [Fact]
    public void A_jpeg_one_byte_over_the_limit_is_refused()
    {
        var result = Check(MediaFixtures.Jpeg(512_001), MediaKind.Photo);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status413PayloadTooLarge, result.StatusCode);
    }

    [Fact]
    public void An_mp4_one_byte_over_the_limit_is_refused()
    {
        var result = Check(MediaFixtures.Mp4(5_242_881), MediaKind.Video);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status413PayloadTooLarge, result.StatusCode);
    }

    [Fact]
    public void A_video_sized_file_is_refused_as_a_photo()
    {
        // The limits are per kind, and 1 MB is fine for a video and ten times too big for a photo.
        Assert.False(Check(MediaFixtures.Jpeg(1_000_000), MediaKind.Photo).Ok);
        Assert.True(Check(MediaFixtures.Mp4(1_000_000), MediaKind.Video).Ok);
    }

    // ------------------------------------------------------------------ empty
    [Fact]
    public void An_empty_file_is_refused()
    {
        var result = Check([], MediaKind.Photo);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status400BadRequest, result.StatusCode);
        Assert.Contains("empty", result.Message);
    }

    [Fact]
    public void An_empty_video_is_refused_too()
    {
        Assert.False(Check([], MediaKind.Video).Ok);
    }

    // ------------------------------------------------------------------ formats that are out
    [Fact]
    public void Webp_is_no_longer_accepted()
    {
        /* It was, until the strict-upload work. Rows uploaded while it was allowed keep their
           content type and keep rendering -- this class decides what may be added, never what may
           be served -- but a new WebP upload is refused. */
        var result = Check(MediaFixtures.WebP(), MediaKind.Photo);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status415UnsupportedMediaType, result.StatusCode);
        Assert.Contains("PNG or JPEG", result.Message);
    }

    [Fact]
    public void Svg_is_refused_because_it_can_carry_script()
    {
        Assert.False(Check(MediaFixtures.Svg(), MediaKind.Photo).Ok);
    }

    [Fact]
    public void Gif_is_refused()
    {
        Assert.False(Check(MediaFixtures.Gif(), MediaKind.Photo).Ok);
    }

    [Theory]
    [InlineData("executable")]
    [InlineData("zip")]
    [InlineData("avi")]
    [InlineData("mkv")]
    public void Anything_that_is_not_one_of_the_three_formats_is_refused(string what)
    {
        byte[] bytes = what switch
        {
            "executable" => MediaFixtures.Executable(),
            "zip" => MediaFixtures.Zip(),
            "avi" => MediaFixtures.Avi(),
            _ => MediaFixtures.Mkv(),
        };

        Assert.False(Check(bytes, MediaKind.Photo).Ok);
        Assert.False(Check(bytes, MediaKind.Video).Ok);
    }

    [Fact]
    public void A_quicktime_mov_is_refused_even_though_it_has_the_same_ftyp_box()
    {
        /* The case the old sniffer got wrong: it checked for "ftyp" at offset 4 and nothing else, so
           a .mov renamed .mp4 was stored as video/mp4 and most browsers would not play it. The
           brand is what tells them apart. */
        var result = Check(MediaFixtures.Mov(), MediaKind.Video);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status415UnsupportedMediaType, result.StatusCode);
        Assert.Contains("MP4", result.Message);
    }

    [Fact]
    public void A_3gp_video_is_refused_for_the_same_reason()
    {
        Assert.False(Check(MediaFixtures.ThreeGp(), MediaKind.Video).Ok);
    }

    // ------------------------------------------------------------------ the kind must match
    [Fact]
    public void An_image_is_refused_when_a_video_was_asked_for()
    {
        var result = Check(MediaFixtures.Png(1_000), MediaKind.Video);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status415UnsupportedMediaType, result.StatusCode);
        Assert.Contains("MP4", result.Message);
    }

    [Fact]
    public void A_video_is_refused_when_a_photo_was_asked_for()
    {
        var result = Check(MediaFixtures.Mp4(1_000), MediaKind.Photo);

        Assert.False(result.Ok);
        Assert.Contains("PNG or JPEG", result.Message);
    }

    // ------------------------------------------------------------------ spoofing
    [Fact]
    public void A_declared_length_that_disagrees_with_the_bytes_is_refused()
    {
        /* The client-reported size is not evidence. A request claiming 100 bytes while carrying
           400,000 would otherwise pass a limit check and then be stored at its real size, which is
           how a size check in front of a storage budget gets walked past. */
        var bytes = MediaFixtures.Png(200_000);

        var result = MediaFile.Validate(new MemoryStream(bytes), MediaKind.Photo, declaredLength: 100);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status400BadRequest, result.StatusCode);
    }

    [Fact]
    public void A_declared_length_under_the_limit_does_not_excuse_a_file_over_it()
    {
        // The real length is the one that counts, and it is read from the stream.
        var bytes = MediaFixtures.Png(600_000);

        var result = MediaFile.Validate(new MemoryStream(bytes), MediaKind.Photo, declaredLength: 1_000);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status413PayloadTooLarge, result.StatusCode);
    }

    [Fact]
    public void A_png_header_with_a_zip_behind_it_is_refused()
    {
        /* Sniffing the first bytes cannot catch this, which is the argument for walking the
           container: the signature and the IHDR chunk are genuine and the file is not a PNG. */
        var result = Check(MediaFixtures.PngHeaderOverZip(), MediaKind.Photo);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status422UnprocessableEntity, result.StatusCode);
    }

    // ------------------------------------------------------------------ malformed
    [Fact]
    public void A_truncated_png_is_refused()
    {
        var result = Check(MediaFixtures.TruncatedPng(), MediaKind.Photo);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status422UnprocessableEntity, result.StatusCode);
        Assert.Contains("damaged or incomplete", result.Message);
    }

    [Fact]
    public void A_jpeg_with_no_end_marker_is_refused()
    {
        var result = Check(MediaFixtures.JpegWithoutEnd(), MediaKind.Photo);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status422UnprocessableEntity, result.StatusCode);
    }

    [Fact]
    public void A_png_with_zero_dimensions_is_refused()
    {
        var result = Check(MediaFixtures.Png(1_000, width: 0, height: 0), MediaKind.Photo);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status422UnprocessableEntity, result.StatusCode);
    }

    [Fact]
    public void An_mp4_with_trailing_data_is_refused()
    {
        /* The box lengths have to tile the file exactly. Bytes after the last box are the simplest
           way to smuggle a payload into a file that still plays. */
        var result = Check(MediaFixtures.Mp4WithTrailingData(), MediaKind.Video);

        Assert.False(result.Ok);
        Assert.Equal(StatusCodes.Status422UnprocessableEntity, result.StatusCode);
    }

    [Fact]
    public void An_mp4_with_no_moov_box_is_refused()
    {
        // No track metadata means nothing can play it, however well-formed the container is.
        Assert.False(Check(MediaFixtures.Mp4WithoutMoov(), MediaKind.Video).Ok);
    }

    [Fact]
    public void An_mp4_whose_box_runs_past_the_end_of_the_file_is_refused()
    {
        Assert.False(Check(MediaFixtures.Mp4WithOverlongBox(), MediaKind.Video).Ok);
    }

    [Fact]
    public void A_few_bytes_of_a_header_are_refused_rather_than_guessed_at()
    {
        Assert.False(Check([0xFF, 0xD8], MediaKind.Photo).Ok);            // the start of a JPEG
        Assert.False(Check([0x89, 0x50, 0x4E, 0x47], MediaKind.Photo).Ok); // the start of a PNG
        Assert.Null(MediaFile.SniffContentType([0xFF, 0xD8]));
        Assert.Null(MediaFile.SniffContentType([]));
    }

    // ------------------------------------------------------------------ the pieces, directly
    [Fact]
    public void The_three_accepted_formats_are_recognised_by_their_first_bytes()
    {
        Assert.Equal(MediaFile.Png, MediaFile.SniffContentType(MediaFixtures.Png()));
        Assert.Equal(MediaFile.Jpeg, MediaFile.SniffContentType(MediaFixtures.Jpeg()));
        Assert.Equal(MediaFile.Mp4, MediaFile.SniffContentType(MediaFixtures.Mp4(64)));
    }

    [Fact]
    public void Png_dimensions_come_from_the_file_header()
    {
        Assert.Equal((4, 7), MediaFile.ReadImageSize(MediaFixtures.Png(1_000), MediaFile.Png));
    }

    [Fact]
    public void Jpeg_dimensions_are_found_by_walking_to_the_frame_marker()
    {
        Assert.Equal((2, 3), MediaFile.ReadImageSize(MediaFixtures.Jpeg(1_000), MediaFile.Jpeg));
    }

    [Fact]
    public void Unreadable_dimensions_are_not_an_error()
    {
        // Dimensions are a nicety: a file we cannot measure is still a valid upload.
        Assert.Null(MediaFile.ReadImageSize([0xFF, 0xD8, 0xFF], MediaFile.Jpeg));
        Assert.Null(MediaFile.ReadImageSize(MediaFixtures.Mp4(64), MediaFile.Mp4));
    }

    [Fact]
    public void A_storage_key_keeps_nothing_from_the_uploaded_filename()
    {
        var key = MediaFile.NewStorageKey(42, MediaKind.Photo, MediaFile.Png);

        Assert.StartsWith("listings/42/photo/", key);
        Assert.EndsWith(".png", key);
        // No path traversal is possible, because no part of the caller's input reaches the key.
        Assert.DoesNotContain("..", key);
        Assert.DoesNotContain("//", key);
    }

    [Fact]
    public void Two_uploads_never_get_the_same_storage_key()
    {
        var keys = Enumerable.Range(0, 500)
            .Select(_ => MediaFile.NewStorageKey(1, MediaKind.Photo, MediaFile.Jpeg))
            .ToHashSet();

        Assert.Equal(500, keys.Count);
    }

    [Fact]
    public void The_extension_follows_the_verified_type_not_the_upload()
    {
        Assert.Equal(".jpg", MediaFile.ExtensionFor(MediaFile.Jpeg));
        Assert.Equal(".png", MediaFile.ExtensionFor(MediaFile.Png));
        Assert.Equal(".mp4", MediaFile.ExtensionFor(MediaFile.Mp4));
        // WebP is no longer a type we store, so it has no extension of its own any more.
        Assert.Equal(".bin", MediaFile.ExtensionFor("image/webp"));
    }

    [Fact]
    public void The_refusal_messages_name_the_formats_and_the_size()
    {
        Assert.Contains("PNG or JPEG", MediaFile.WrongTypeMessage(MediaKind.Photo));
        Assert.Contains(".png", MediaFile.WrongTypeMessage(MediaKind.Photo));
        Assert.Contains("MP4", MediaFile.WrongTypeMessage(MediaKind.Video));
        Assert.Contains(".mp4", MediaFile.WrongTypeMessage(MediaKind.Video));

        var tooBig = MediaFile.TooBigMessage(MediaKind.Photo, 600_000, MediaFile.MaxPhotoBytes);
        Assert.Contains("500 KB", tooBig);
        Assert.Contains("585.9 KB", tooBig);   // the owner's file, measured the same way as the limit
    }

    /// <summary>
    /// The boundary case the deployed API actually produced: 512,001 bytes against a 512,000-byte
    /// limit rounded to "500 KB" on both sides, so the refusal read "That image is 500 KB. The
    /// limit is 500 KB." -- true of nothing. One byte over has to be describable.
    /// </summary>
    [Fact]
    public void One_byte_over_the_limit_is_described_in_bytes_not_in_rounded_units()
    {
        // en-IN grouping, pinned in the message so the host's locale cannot change it.
        var photo = MediaFile.TooBigMessage(MediaKind.Photo, MediaFile.MaxPhotoBytes + 1, MediaFile.MaxPhotoBytes);
        Assert.Contains("5,12,001 bytes", photo);
        Assert.Contains("5,12,000 bytes", photo);
        Assert.DoesNotContain("KB", photo);
        Assert.Contains("resize or re-export", photo);

        var video = MediaFile.TooBigMessage(MediaKind.Video, MediaFile.MaxVideoBytes + 1, MediaFile.MaxVideoBytes);
        Assert.Contains("52,42,881 bytes", video);
        Assert.Contains("52,42,880 bytes", video);
        Assert.DoesNotContain("MB", video);
    }

    /// <summary>
    /// And the ordinary case keeps the units an owner thinks in. The byte form is for the boundary
    /// only: "that video is 12,582,912 bytes" is worse than "12 MB" for a file nobody is surprised
    /// to hear is too big.
    /// </summary>
    [Fact]
    public void A_file_far_over_the_limit_keeps_the_rounded_units()
    {
        var video = MediaFile.TooBigMessage(MediaKind.Video, 12L * 1024 * 1024, MediaFile.MaxVideoBytes);
        Assert.Contains("12 MB", video);
        Assert.Contains("5 MB", video);
        Assert.DoesNotContain("bytes", video);
    }

    [Fact]
    public void The_accept_lists_offer_only_what_the_api_takes()
    {
        Assert.Equal("image/jpeg,image/png,.jpg,.jpeg,.png", MediaFile.ImageAccept);
        Assert.Equal("video/mp4,.mp4", MediaFile.VideoAccept);
        Assert.DoesNotContain("webp", MediaFile.ImageAccept);
    }
}

/// <summary>
/// The cases that come from real cameras and real attacks rather than from the limits table.
/// </summary>
public class MediaFileStructureTests
{
    private static MediaValidation Check(byte[] bytes, MediaKind kind) =>
        MediaFile.Validate(new MemoryStream(bytes), kind, bytes.Length);

    [Fact]
    public void A_jpeg_with_a_large_exif_block_before_the_frame_header_is_accepted()
    {
        /* The regression this exists for. The structural walk used to run over a 64 KiB head buffer,
           and a camera JPEG puts its EXIF block and embedded thumbnail in APP1 *before* the frame
           header -- which can be well over 64 KiB. A head-bounded walk never reached the SOF and
           refused a perfectly good photograph. The walk reads the stream now. */
        var jpeg = BuildJpegWithLeadingApp1(exifBytes: 90_000);

        var result = Check(jpeg, MediaKind.Photo);

        Assert.True(result.Ok, result.Message);
        Assert.Equal(MediaFile.Jpeg, result.ContentType);
    }

    [Fact]
    public void A_jpeg_whose_segment_length_runs_past_the_end_of_the_file_is_refused()
    {
        var jpeg = MediaFixtures.Jpeg(1_000);
        // The APP0 segment claims to be longer than the whole file.
        jpeg[4] = 0xFF;
        jpeg[5] = 0xFF;

        Assert.False(Check(jpeg, MediaKind.Photo).Ok);
    }

    [Fact]
    public void A_jpeg_with_no_frame_header_is_refused()
    {
        // SOI, then straight to a scan: no SOF, so nothing says how large the image is.
        byte[] jpeg = [0xFF, 0xD8, 0xFF, 0xDA, 0x00, 0x02, 0xFF, 0xD9];

        Assert.False(Check(jpeg, MediaKind.Photo).Ok);
    }

    [Fact]
    public void An_mp4_using_a_64_bit_box_size_is_accepted()
    {
        /* size == 1 means "the real size is in the eight bytes after the type". Rare in a 5 MiB
           file and legal, so refusing it would be a false negative rather than a safety margin. */
        var mp4 = BuildMp4WithExtendedSizeBox();

        var result = Check(mp4, MediaKind.Video);

        Assert.True(result.Ok, result.Message);
    }

    [Fact]
    public void An_mp4_whose_first_box_is_not_ftyp_is_refused()
    {
        var mp4 = MediaFixtures.Mp4(128);
        "moov"u8.CopyTo(mp4.AsSpan(4));

        Assert.False(Check(mp4, MediaKind.Video).Ok);
    }

    [Fact]
    public void A_png_whose_first_chunk_is_not_ihdr_is_refused()
    {
        var png = MediaFixtures.Png(1_000);
        "gAMA"u8.CopyTo(png.AsSpan(12));

        Assert.False(Check(png, MediaKind.Photo).Ok);
    }

    [Fact]
    public void A_png_with_a_nonsense_bit_depth_is_refused()
    {
        var png = MediaFixtures.Png(1_000);
        png[8 + 16] = 7;   // bit depth, which must be 1, 2, 4, 8 or 16

        Assert.False(Check(png, MediaKind.Photo).Ok);
    }

    [Fact]
    public void A_png_whose_iend_crc_is_wrong_is_refused()
    {
        var png = MediaFixtures.Png(1_000);
        png[^1] ^= 0xFF;

        Assert.False(Check(png, MediaKind.Photo).Ok);
    }

    /// <summary>A JPEG with an oversized APP1 segment standing in for EXIF and a thumbnail.</summary>
    private static byte[] BuildJpegWithLeadingApp1(int exifBytes)
    {
        // APP1 segments carry a 16-bit length, so a real one is chunked; two back-to-back is enough
        // to put the frame header past any head buffer.
        var segment = Math.Min(exifBytes, 65_533);
        var app1 = new List<byte>();
        var written = 0;
        while (written < exifBytes)
        {
            var thisOne = Math.Min(segment, exifBytes - written);
            app1.Add(0xFF);
            app1.Add(0xE1);
            app1.Add((byte)((thisOne + 2) >> 8));
            app1.Add((byte)((thisOne + 2) & 0xFF));
            app1.AddRange(new byte[thisOne]);
            written += thisOne;
        }

        var tail = MediaFixtures.Jpeg(MediaFixtures.MinJpegBytes);
        var bytes = new List<byte> { 0xFF, 0xD8 };
        bytes.AddRange(app1);
        bytes.AddRange(tail.AsSpan(2).ToArray());   // everything after the original SOI
        return [.. bytes];
    }

    /// <summary>An MP4 whose mdat box uses the 64-bit extended size form.</summary>
    private static byte[] BuildMp4WithExtendedSizeBox()
    {
        var total = 16 + 8 + 16 + 32;   // ftyp, moov, extended mdat header, payload
        var bytes = new byte[total];
        var at = 0;

        System.Buffers.Binary.BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at, 4), 16);
        "ftyp"u8.CopyTo(bytes.AsSpan(at + 4));
        "isom"u8.CopyTo(bytes.AsSpan(at + 8));
        "mp41"u8.CopyTo(bytes.AsSpan(at + 12));
        at += 16;

        System.Buffers.Binary.BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at, 4), 8);
        "moov"u8.CopyTo(bytes.AsSpan(at + 4));
        at += 8;

        // size == 1, type, then the real 64-bit size.
        System.Buffers.Binary.BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at, 4), 1);
        "mdat"u8.CopyTo(bytes.AsSpan(at + 4));
        System.Buffers.Binary.BinaryPrimitives.WriteUInt64BigEndian(bytes.AsSpan(at + 8, 8), (ulong)(total - at));

        return bytes;
    }
}
