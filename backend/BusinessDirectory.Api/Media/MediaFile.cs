using System.Buffers.Binary;
using System.Buffers.Text;
using System.Globalization;
using System.Security.Cryptography;

namespace BusinessDirectory.Api.Media;

/// <summary>What kind of media a file is, and therefore which allowance it counts against.</summary>
public enum MediaKind
{
    Logo,
    Photo,
    Video,

    /// <summary>
    /// An award or certification (S0041). An image like the others, but it carries a heading of its
    /// own -- the only kind that does -- and it counts against its own allowance, never the photos'.
    /// </summary>
    Award,
}

/// <summary>Why a file was refused, and the wording the owner sees.</summary>
/// <param name="Ok">True when the file is one we accept and its structure checks out.</param>
/// <param name="ContentType">The type read from the bytes. Null when the file was refused.</param>
/// <param name="Message">What to tell the caller. Null when <paramref name="Ok"/>.</param>
/// <param name="StatusCode">413 for too big, 415 for the wrong kind of file, 422 for a broken one.</param>
/// <param name="Size">Image dimensions when they could be read. A nicety, never a gate.</param>
public sealed record MediaValidation(
    bool Ok,
    string? ContentType,
    string? Message,
    int StatusCode,
    (int Width, int Height)? Size)
{
    public static MediaValidation Accept(string contentType, (int Width, int Height)? size) =>
        new(true, contentType, null, StatusCodes.Status200OK, size);

    public static MediaValidation Reject(string message, int statusCode) =>
        new(false, null, message, statusCode, null);
}

/// <summary>
/// The file types accepted, and the checks that decide whether an upload really is one of them.
///
/// The declared content type and the filename are both attacker-controlled, so neither is trusted:
/// the bytes decide. A .jpg that begins with "MZ" is a Windows executable, and accepting it would
/// mean serving an executable from the business's own gallery.
///
/// <para>
/// <b>Three formats, and only three.</b> PNG and JPEG for every image, MP4 for video. WebP was
/// accepted until the strict-upload work and is not any more; rows uploaded while it was still
/// allowed keep their <c>image/webp</c> content type and keep rendering, because this class decides
/// what may be *added* and never what may be served. SVG is refused and always was -- it is a
/// document that can carry script, not a picture.
/// </para>
///
/// <para>
/// <b>A magic number is not enough.</b> Sniffing the first bytes stops a renamed executable, but a
/// twelve-byte header glued to the front of anything at all passes it, and so does a genuine MOV
/// file, which carries the same <c>ftyp</c> box an MP4 does. So each format is walked through its
/// own container structure as well: see <see cref="Validate"/>. The cost is one pass over a file
/// that is at most 5 MiB.
/// </para>
/// </summary>
public static class MediaFile
{
    /// <summary>
    /// 500 KiB, for every image kind: photo, logo and award.
    ///
    /// <para>
    /// This is a hard ceiling and not a target. It is small on purpose -- an unedited phone photo is
    /// two to five megabytes, so it will be refused, and the owner has to resize or re-export first.
    /// That is the intended behaviour: the whole point is to keep the bucket inside R2's free
    /// storage allowance, and a directory listing needs a photo that loads on a phone, not one at
    /// camera resolution.
    /// </para>
    /// </summary>
    public const long MaxPhotoBytes = 512_000;

    /// <summary>5 MiB. Video has no transcoding (decision D12), so the original is what gets served.</summary>
    public const long MaxVideoBytes = 5_242_880;

    /// <summary>
    /// 100 KB, for an uploaded category icon. 102,400 bytes, which is 100 x 1024.
    ///
    /// <para>
    /// Five times tighter than a listing photo, and deliberately so: this image is drawn at 40
    /// pixels square on the homepage and at 22 in the staff table. A file that needs more than
    /// 100 KB to say that much is a photograph somebody chose instead of an icon, and it will look
    /// like one on the card. The same number is in `categories_icon_image_check` (S0047) and in
    /// `media-limits.ts`, and `scripts/media-limits.test.mjs` fails the build if the three disagree.
    /// </para>
    /// </summary>
    public const long MaxCategoryIconBytes = 102_400;

    public const string Jpeg = "image/jpeg";
    public const string Png = "image/png";
    public const string Mp4 = "video/mp4";

    /// <summary>The only image types a new upload may be.</summary>
    public static readonly string[] ImageTypes = [Jpeg, Png];

    /// <summary>What the browser's file picker should offer, and what the API accepts. One list, two users.</summary>
    public const string ImageAccept = "image/jpeg,image/png,.jpg,.jpeg,.png";
    public const string VideoAccept = "video/mp4,.mp4";

    public static long MaxBytesFor(MediaKind kind) => kind == MediaKind.Video ? MaxVideoBytes : MaxPhotoBytes;

    /// <summary>The extension the stored object gets. Driven by the verified type, never by the upload.</summary>
    public static string ExtensionFor(string contentType) => contentType switch
    {
        Jpeg => ".jpg",
        Png => ".png",
        Mp4 => ".mp4",
        _ => ".bin",
    };

    /// <summary>How many bytes <see cref="SniffContentType"/> needs to decide.</summary>
    public const int SniffBytes = 12;

    /// <summary>Enough of the start of a file to sniff it and read an image's dimensions.</summary>
    private const int HeadBytes = 64 * 1024;

    /// <summary>
    /// Reads the real type from the file's first bytes, or null when it is not one we accept.
    /// Returns the content type to store, which is this and never what the caller claimed.
    /// </summary>
    /// <remarks>
    /// A first filter only. <see cref="Validate"/> is what an upload actually has to pass; this
    /// decides which structural check to run.
    /// </remarks>
    public static string? SniffContentType(ReadOnlySpan<byte> head)
    {
        // JPEG: FF D8 FF
        if (head.Length >= 3 && head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF)
        {
            return Jpeg;
        }

        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (head.Length >= 8 &&
            head[0] == 0x89 && head[1] == 0x50 && head[2] == 0x4E && head[3] == 0x47 &&
            head[4] == 0x0D && head[5] == 0x0A && head[6] == 0x1A && head[7] == 0x0A)
        {
            return Png;
        }

        // MP4: a box length, then "ftyp" at offset 4, then a brand we accept. The brand matters --
        // a QuickTime .mov carries the same ftyp box and would otherwise be stored as an .mp4 that
        // most browsers refuse to play.
        if (head.Length >= 12 && head[4] == 'f' && head[5] == 't' && head[6] == 'y' && head[7] == 'p'
            && IsAcceptedMp4Brand(head.Slice(8, 4)))
        {
            return Mp4;
        }

        return null;
    }

    /// <summary>
    /// The major brands that mean "this is an MP4". Deliberately a list and not a pattern: the
    /// brand is four bytes of the file saying which specification it follows, and
    /// <c>qt  </c> (QuickTime/MOV), <c>3gp4</c> and the rest are other specifications that happen
    /// to share the container. Browsers do not play them from a .mp4 URL, so they are refused here
    /// rather than stored and discovered broken by a visitor.
    /// </summary>
    private static readonly string[] Mp4Brands =
        ["isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "mmp4", "dash", "M4V "];

    private static bool IsAcceptedMp4Brand(ReadOnlySpan<byte> brand)
    {
        foreach (var accepted in Mp4Brands)
        {
            if (brand[0] == accepted[0] && brand[1] == accepted[1]
                && brand[2] == accepted[2] && brand[3] == accepted[3])
            {
                return true;
            }
        }
        return false;
    }

    /// <summary>
    /// The whole gate: size, real type, that the type suits the kind being uploaded, and that the
    /// file's own container structure holds together.
    ///
    /// <para>
    /// <paramref name="stream"/> must be seekable, which the ASP.NET form file is -- it has already
    /// been buffered. It is read from the start and left wherever the checks finished, so the caller
    /// rewinds before storing. Nothing is held in memory but the 64 KiB head and the box headers.
    /// </para>
    /// </summary>
    /// <param name="declaredLength">
    /// The length the request said the file was. Checked against the stream's own length, because a
    /// client-reported size is not evidence: the real length is the one that counts against the
    /// per-file limit and the storage budget.
    /// </param>
    /// <param name="limitOverride">
    /// A tighter ceiling than the kind's own, in bytes. The category icon is the one caller: it is
    /// an image like a logo and passes every check a logo passes, but at 100 KB rather than 500.
    /// Null means the kind's own limit, which is what every listing upload uses. A *looser* value
    /// is not refused here, because nothing asks for one -- the callers are this file's neighbours,
    /// not the network.
    /// </param>
    public static MediaValidation Validate(
        Stream stream, MediaKind kind, long declaredLength, long? limitOverride = null)
    {
        var limit = limitOverride ?? MaxBytesFor(kind);

        // The real length, from the stream rather than from the caller.
        var length = stream.CanSeek ? stream.Length : declaredLength;

        if (length <= 0)
        {
            return MediaValidation.Reject("That file is empty.", StatusCodes.Status400BadRequest);
        }

        if (length > limit)
        {
            return MediaValidation.Reject(TooBigMessage(kind, length, limit), StatusCodes.Status413PayloadTooLarge);
        }

        // A declared length that disagrees with the bytes means the request is malformed or forged.
        if (declaredLength > 0 && declaredLength != length)
        {
            return MediaValidation.Reject(
                "That upload was incomplete. Please choose the file again.", StatusCodes.Status400BadRequest);
        }

        stream.Position = 0;
        var head = new byte[(int)Math.Min(HeadBytes, length)];
        var headLength = stream.ReadAtLeast(head, head.Length, throwOnEndOfStream: false);

        var contentType = SniffContentType(head.AsSpan(0, headLength));
        var matchesKind = kind == MediaKind.Video
            ? contentType == Mp4
            : contentType is not null && ImageTypes.Contains(contentType);

        if (contentType is null || !matchesKind)
        {
            return MediaValidation.Reject(WrongTypeMessage(kind), StatusCodes.Status415UnsupportedMediaType);
        }

        // The structure. Everything above could be faked by twelve bytes.
        var structureError = contentType switch
        {
            Png => PngStructureError(stream, head.AsSpan(0, headLength), length),
            Jpeg => JpegStructureError(stream, length),
            _ => Mp4StructureError(stream, length),
        };

        if (structureError is not null)
        {
            return MediaValidation.Reject(structureError, StatusCodes.Status422UnprocessableEntity);
        }

        var size = kind == MediaKind.Video ? null : ReadImageSize(head.AsSpan(0, headLength), contentType);
        return MediaValidation.Accept(contentType, size);
    }

    /// <summary>
    /// The limit in the units the owner thinks in, with their file measured the same way.
    ///
    /// <para>
    /// Except at the boundary, where those units collapse. 512,001 bytes and the 512,000-byte limit
    /// both read "500 KB", so the refusal said the file is exactly the size it is allowed to be --
    /// found by uploading a one-byte-over file against the deployed API. When the two round to the
    /// same text the message gives the bytes instead, which is the only form that still tells the
    /// owner something true.
    /// </para>
    /// </summary>
    public static string TooBigMessage(MediaKind kind, long length, long limit)
    {
        var noun = kind == MediaKind.Video ? "video" : "image";
        var measured = Describe(length);
        var allowed = Describe(limit);

        /* en-IN, pinned. Not the host's culture: this string is read by a person in Hyderabad, and
           it must not change grouping because a container came up with a different locale. It is
           the same culture the websites already use for the numbers they show (lib/format.ts), and
           the same one media-limits.ts uses for this very message. */
        var grouped = CultureInfo.GetCultureInfo("en-IN");
        var sentence = measured == allowed
            ? $"That {noun} is {length.ToString("N0", grouped)} bytes. The limit is {limit.ToString("N0", grouped)} bytes"
            : $"That {noun} is {measured}. The limit is {allowed}";

        return kind == MediaKind.Video ? sentence + "." : sentence + ", so resize or re-export it first.";
    }

    public static string WrongTypeMessage(MediaKind kind) =>
        kind == MediaKind.Video
            ? "Videos must be MP4 (.mp4). No other video format is accepted."
            : "Images must be PNG or JPEG (.png, .jpg, .jpeg). No other image format is accepted.";

    /// <summary>KB under a megabyte, MB above, which is how a file manager shows it.</summary>
    public static string Describe(long bytes) =>
        bytes >= 1024 * 1024
            ? $"{bytes / (1024.0 * 1024.0):0.#} MB"
            : $"{bytes / 1024.0:0.#} KB";

    // ------------------------------------------------------------------ PNG
    /// <summary>
    /// A PNG is its signature, then an IHDR chunk, then chunks, then IEND. Checking the first and
    /// the last proves the file is a whole PNG and not a header with something else behind it: the
    /// IEND chunk is a fixed twelve bytes, CRC included, so a truncated or padded file fails.
    /// </summary>
    private static string? PngStructureError(Stream stream, ReadOnlySpan<byte> head, long length)
    {
        const string broken = "That PNG file is damaged or incomplete.";

        // Signature (8) + IHDR length (4) + "IHDR" (4) + width (4) + height (4) + 5 more + CRC (4).
        if (length < 8 + 25 || head.Length < 33)
        {
            return broken;
        }

        if (BinaryPrimitives.ReadUInt32BigEndian(head.Slice(8, 4)) != 13
            || head[12] != 'I' || head[13] != 'H' || head[14] != 'D' || head[15] != 'R')
        {
            return broken;
        }

        var width = BinaryPrimitives.ReadUInt32BigEndian(head.Slice(16, 4));
        var height = BinaryPrimitives.ReadUInt32BigEndian(head.Slice(20, 4));
        if (width == 0 || height == 0 || width > 20_000 || height > 20_000)
        {
            return "That PNG file has no usable image in it.";
        }

        var bitDepth = head[24];
        var colourType = head[25];
        if (bitDepth is not (1 or 2 or 4 or 8 or 16) || colourType is not (0 or 2 or 3 or 4 or 6))
        {
            return broken;
        }

        // The last chunk must be IEND, with its length of 0 and its known CRC.
        Span<byte> tail = stackalloc byte[12];
        stream.Position = length - 12;
        if (stream.ReadAtLeast(tail, 12, throwOnEndOfStream: false) != 12)
        {
            return broken;
        }

        var iend = BinaryPrimitives.ReadUInt32BigEndian(tail[..4]) == 0
            && tail[4] == 'I' && tail[5] == 'E' && tail[6] == 'N' && tail[7] == 'D'
            && BinaryPrimitives.ReadUInt32BigEndian(tail[8..12]) == 0xAE426082;

        return iend ? null : broken;
    }

    // ------------------------------------------------------------------ JPEG
    /// <summary>
    /// Walks the JPEG marker segments from the start-of-image to the start-of-scan, which is where
    /// the compressed data begins, and requires that a frame header was seen on the way and that the
    /// file ends with the end-of-image marker. Entropy-coded data is not decoded -- that would mean
    /// a JPEG decoder -- but a file that has a frame, a scan and a proper ending is a JPEG, and a
    /// header with a zip behind it is not.
    /// </summary>
    private static string? JpegStructureError(Stream stream, long length)
    {
        const string broken = "That JPEG file is damaged or incomplete.";

        if (length < 4)
        {
            return broken;
        }

        /* Walked over the stream rather than over the 64 KiB head buffer, and that is not a style
           choice. A camera JPEG puts its EXIF block and its embedded thumbnail in APP1 before the
           frame header, and that block can be well over 64 KiB -- so a head-bounded walk would run
           out of bytes before reaching the SOF and refuse a perfectly good photograph. Seeking
           costs nothing here: the stream is already buffered in memory. */
        var frameSeen = false;
        var scanSeen = false;
        var offset = 2L;   // past SOI
        var segments = 0;

        Span<byte> marker = stackalloc byte[4];

        while (offset + 2 <= length)
        {
            if (++segments > 4096)
            {
                return broken;   // a file this fragmented is not a photograph
            }

            stream.Position = offset;
            if (stream.ReadAtLeast(marker[..2], 2, throwOnEndOfStream: false) != 2)
            {
                return broken;
            }

            if (marker[0] != 0xFF)
            {
                return broken;
            }

            var code = marker[1];

            // Fill bytes: a run of FFs before a marker is legal.
            if (code == 0xFF)
            {
                offset++;
                continue;
            }

            // Standalone markers carry no length payload.
            if (code == 0x01 || code is >= 0xD0 and <= 0xD7)
            {
                offset += 2;
                continue;
            }

            if (code == 0xD9)   // EOI before any scan: nothing to show
            {
                break;
            }

            if (offset + 4 > length)
            {
                return broken;
            }

            stream.Position = offset + 2;
            if (stream.ReadAtLeast(marker[..2], 2, throwOnEndOfStream: false) != 2)
            {
                return broken;
            }

            var segmentLength = BinaryPrimitives.ReadUInt16BigEndian(marker[..2]);
            if (segmentLength < 2 || offset + 2 + segmentLength > length)
            {
                return broken;
            }

            // SOF0..SOF15 except the four that are not frame headers.
            if (code is >= 0xC0 and <= 0xCF && code is not (0xC4 or 0xC8 or 0xCC))
            {
                frameSeen = true;
            }

            if (code == 0xDA)   // start of scan: the compressed data follows
            {
                scanSeen = true;
                break;
            }

            offset += 2 + segmentLength;
        }

        if (!frameSeen || !scanSeen)
        {
            return broken;
        }

        /* The file must end with FF D9. Trailing bytes after it are common and harmless -- some
           cameras pad -- so the last 64 bytes are searched rather than only the final two. */
        Span<byte> tail = stackalloc byte[64];
        var tailLength = (int)Math.Min(tail.Length, length);
        stream.Position = length - tailLength;
        if (stream.ReadAtLeast(tail[..tailLength], tailLength, throwOnEndOfStream: false) != tailLength)
        {
            return broken;
        }

        for (var i = tailLength - 2; i >= 0; i--)
        {
            if (tail[i] == 0xFF && tail[i + 1] == 0xD9)
            {
                return null;
            }
        }

        return broken;
    }

    // ------------------------------------------------------------------ MP4
    /// <summary>
    /// Walks the top-level boxes of an ISO base media file. A real MP4 opens with <c>ftyp</c> and
    /// carries a <c>moov</c> box holding the track metadata and an <c>mdat</c> holding the samples;
    /// the box lengths must also tile the file exactly, which is what catches a header with
    /// something else appended to it.
    ///
    /// <para>
    /// Only the 8- or 16-byte box headers are read, and the body of each is skipped, so the whole
    /// check is a handful of seeks however large the file is.
    /// </para>
    /// </summary>
    private static string? Mp4StructureError(Stream stream, long length)
    {
        const string broken = "That MP4 file is damaged or is not a video we can play.";

        var offset = 0L;
        var sawFtyp = false;
        var sawMoov = false;
        var sawMedia = false;
        var boxes = 0;

        Span<byte> header = stackalloc byte[16];

        while (offset + 8 <= length)
        {
            if (++boxes > 512)
            {
                return broken;   // a sane file has a handful of top-level boxes
            }

            stream.Position = offset;
            if (stream.ReadAtLeast(header[..8], 8, throwOnEndOfStream: false) != 8)
            {
                return broken;
            }

            var boxSize = (long)BinaryPrimitives.ReadUInt32BigEndian(header[..4]);
            var type = System.Text.Encoding.ASCII.GetString(header[4..8]);
            var headerSize = 8;

            if (boxSize == 1)
            {
                // 64-bit size, in the eight bytes after the type.
                if (stream.ReadAtLeast(header[8..16], 8, throwOnEndOfStream: false) != 8)
                {
                    return broken;
                }
                boxSize = (long)BinaryPrimitives.ReadUInt64BigEndian(header[8..16]);
                headerSize = 16;
            }
            else if (boxSize == 0)
            {
                // "to the end of the file", which is legal for the last box only.
                boxSize = length - offset;
            }

            if (boxSize < headerSize || offset + boxSize > length)
            {
                return broken;   // a length that runs off the end, or a zero-length box
            }

            if (boxes == 1)
            {
                if (type != "ftyp")
                {
                    return broken;
                }
                sawFtyp = true;
            }

            if (type == "moov")
            {
                sawMoov = true;
            }
            else if (type is "mdat" or "moof")
            {
                sawMedia = true;
            }

            offset += boxSize;
        }

        // The boxes have to account for every byte: offset lands exactly on the end, or the file has
        // trailing data that is not part of any box.
        if (offset != length)
        {
            return broken;
        }

        return sawFtyp && sawMoov && sawMedia ? null : broken;
    }

    // ------------------------------------------------------------------ keys and dimensions
    /// <summary>
    /// A storage name the caller cannot influence: the listing it belongs to, then random bytes.
    /// Nothing from the uploaded filename survives, so "../../etc/passwd.jpg" cannot become a path,
    /// and one upload can never overwrite another.
    /// </summary>
    public static string NewStorageKey(long listingId, MediaKind kind, string contentType)
    {
        var random = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(16));
        return $"listings/{listingId}/{kind.ToString().ToLowerInvariant()}/{random}{ExtensionFor(contentType)}";
    }

    /// <summary>
    /// A storage name for a category's icon, on the same rule as a listing's media: the row it
    /// belongs to, then random bytes, then the extension of the type we verified. Nothing from the
    /// uploaded filename survives.
    ///
    /// <para>
    /// The `categories/` prefix is what keeps an icon out of the `listings/` tree, which matters to
    /// `media-reconcile`: it matches bucket objects against rows by key, and the two kinds of row
    /// are found by two different queries. `categories_icon_storage_prefix_check` (S0047) says the
    /// same thing in the database.
    /// </para>
    /// </summary>
    public static string NewCategoryIconKey(int categoryId, string contentType)
    {
        var random = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(16));
        return $"categories/{categoryId}/icon/{random}{ExtensionFor(contentType)}";
    }

    /// <summary>
    /// Width and height from the file's own header, for the two image formats we accept. Null when
    /// they cannot be read, which is not an error: the dimensions are a nicety, not a gate.
    /// Written by hand rather than pulling in an imaging library for two integers.
    /// </summary>
    public static (int Width, int Height)? ReadImageSize(ReadOnlySpan<byte> bytes, string contentType)
    {
        try
        {
            return contentType switch
            {
                Png when bytes.Length >= 24 => (
                    BinaryPrimitives.ReadInt32BigEndian(bytes.Slice(16, 4)),
                    BinaryPrimitives.ReadInt32BigEndian(bytes.Slice(20, 4))),
                Jpeg => ReadJpegSize(bytes),
                _ => null,
            };
        }
        catch (ArgumentOutOfRangeException)
        {
            return null;   // a truncated or malformed header: not fatal
        }
    }

    /// <summary>Walks the JPEG segments to the start-of-frame marker, which carries the dimensions.</summary>
    private static (int Width, int Height)? ReadJpegSize(ReadOnlySpan<byte> bytes)
    {
        var index = 2;   // skip SOI
        while (index + 9 < bytes.Length)
        {
            if (bytes[index] != 0xFF)
            {
                return null;
            }

            var marker = bytes[index + 1];
            var length = BinaryPrimitives.ReadUInt16BigEndian(bytes.Slice(index + 2, 2));

            // SOF0..SOF3 and SOF5..SOF15 carry height then width; SOF4 and SOF12 do not.
            if (marker is >= 0xC0 and <= 0xCF && marker is not (0xC4 or 0xC8 or 0xCC))
            {
                var height = BinaryPrimitives.ReadUInt16BigEndian(bytes.Slice(index + 5, 2));
                var width = BinaryPrimitives.ReadUInt16BigEndian(bytes.Slice(index + 7, 2));
                return (width, height);
            }

            index += 2 + length;
        }
        return null;
    }
}
