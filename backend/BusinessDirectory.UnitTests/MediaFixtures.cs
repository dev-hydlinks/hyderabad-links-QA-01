using System.Buffers.Binary;

namespace BusinessDirectory.UnitTests;

/// <summary>
/// Builders for the smallest files that are genuinely valid PNG, JPEG and MP4, each able to hit an
/// exact byte length.
///
/// <para>
/// The exact length matters more than it looks. The limits are 512,000 and 5,242,880 bytes, and the
/// tests that earn their keep are "exactly at the limit is accepted" and "one byte over is
/// refused" -- which cannot be written at all without a way to produce a valid file of a stated
/// size. So each builder has a fixed structural part and one padding region that absorbs the
/// remainder.
/// </para>
///
/// <para>
/// These are structurally valid and visually meaningless: the pixel data is zeroes. That is the
/// right trade for testing a validator that checks containers rather than decoding images, and it
/// keeps the fixtures to a few lines instead of a binary checked into the repository.
/// </para>
/// </summary>
public static class MediaFixtures
{
    /// <summary>The CRC-32 of an empty IEND chunk. Fixed by the PNG specification.</summary>
    private const uint IendCrc = 0xAE426082;

    /// <summary>Signature (8) + IHDR (25) + IEND (12).</summary>
    public const int MinPngBytes = 45;

    /// <summary>The smallest PNG that can also carry a padding chunk: <see cref="MinPngBytes"/> + 12.</summary>
    public const int MinPaddedPngBytes = 57;

    /// <summary>SOI + APP0 + SOF0 + SOS + EOI, with no scan data.</summary>
    public const int MinJpegBytes = 55;

    /// <summary>ftyp (16) + moov (8) + mdat header (8).</summary>
    public const int MinMp4Bytes = 32;

    /// <summary>
    /// A valid PNG of exactly <paramref name="totalBytes"/>, 4x7 pixels.
    /// The slack goes into one ancillary chunk, which a PNG reader skips.
    /// </summary>
    public static byte[] Png(int totalBytes = MinPngBytes, int width = 4, int height = 7)
    {
        if (totalBytes != MinPngBytes && totalBytes < MinPaddedPngBytes)
        {
            throw new ArgumentOutOfRangeException(nameof(totalBytes));
        }

        var bytes = new byte[totalBytes];
        var at = 0;

        // Signature.
        byte[] signature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        signature.CopyTo(bytes, at);
        at += 8;

        // IHDR: length 13, type, width, height, bit depth 8, colour type 2 (truecolour), then
        // compression, filter and interlace, then a CRC the validator does not check.
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at, 4), 13);
        "IHDR"u8.CopyTo(bytes.AsSpan(at + 4));
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at + 8, 4), (uint)width);
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at + 12, 4), (uint)height);
        bytes[at + 16] = 8;   // bit depth
        bytes[at + 17] = 2;   // colour type
        at += 25;

        // The padding chunk, when there is room for one. "zzZz" is a private ancillary chunk: lower
        // case first letter means ancillary, so a decoder ignores it, which is exactly what padding
        // should be.
        var padding = totalBytes - MinPngBytes - 12;
        if (totalBytes > MinPngBytes)
        {
            BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at, 4), (uint)padding);
            "zzZz"u8.CopyTo(bytes.AsSpan(at + 4));
            at += 12 + padding;
        }

        // IEND: length 0, type, and its fixed CRC. The validator checks all twelve bytes.
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at, 4), 0);
        "IEND"u8.CopyTo(bytes.AsSpan(at + 4));
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at + 8, 4), IendCrc);

        return bytes;
    }

    /// <summary>
    /// A valid JPEG of exactly <paramref name="totalBytes"/>, 2x3 pixels. The slack goes into the
    /// entropy-coded scan data, which is where a real JPEG's bulk is.
    /// </summary>
    public static byte[] Jpeg(int totalBytes = MinJpegBytes, int width = 2, int height = 3)
    {
        if (totalBytes < MinJpegBytes)
        {
            throw new ArgumentOutOfRangeException(nameof(totalBytes));
        }

        var bytes = new byte[totalBytes];
        var at = 0;

        // SOI.
        bytes[at++] = 0xFF;
        bytes[at++] = 0xD8;

        // APP0, 16 bytes of segment: a JFIF header is what a camera writes here.
        bytes[at] = 0xFF;
        bytes[at + 1] = 0xE0;
        BinaryPrimitives.WriteUInt16BigEndian(bytes.AsSpan(at + 2, 2), 16);
        "JFIF"u8.CopyTo(bytes.AsSpan(at + 4));
        at += 18;

        // SOF0: the frame header, carrying height then width.
        bytes[at] = 0xFF;
        bytes[at + 1] = 0xC0;
        BinaryPrimitives.WriteUInt16BigEndian(bytes.AsSpan(at + 2, 2), 17);
        bytes[at + 4] = 8;   // sample precision
        BinaryPrimitives.WriteUInt16BigEndian(bytes.AsSpan(at + 5, 2), (ushort)height);
        BinaryPrimitives.WriteUInt16BigEndian(bytes.AsSpan(at + 7, 2), (ushort)width);
        bytes[at + 9] = 3;   // three components
        at += 19;

        // SOS: after this comes the compressed data, which nothing here decodes.
        bytes[at] = 0xFF;
        bytes[at + 1] = 0xDA;
        BinaryPrimitives.WriteUInt16BigEndian(bytes.AsSpan(at + 2, 2), 12);
        at += 14;

        // EOI, at the very end. The scan data in between stays zero.
        bytes[totalBytes - 2] = 0xFF;
        bytes[totalBytes - 1] = 0xD9;

        return bytes;
    }

    /// <summary>
    /// A valid MP4 of exactly <paramref name="totalBytes"/>: an ftyp box with an accepted brand, a
    /// moov box and an mdat box that absorbs the slack.
    /// </summary>
    public static byte[] Mp4(int totalBytes = MinMp4Bytes, string brand = "isom")
    {
        if (totalBytes < MinMp4Bytes)
        {
            throw new ArgumentOutOfRangeException(nameof(totalBytes));
        }

        var bytes = new byte[totalBytes];
        var at = 0;

        // ftyp: size, type, major brand, one compatible brand.
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at, 4), 16);
        "ftyp"u8.CopyTo(bytes.AsSpan(at + 4));
        System.Text.Encoding.ASCII.GetBytes(brand).CopyTo(bytes, at + 8);
        "mp41"u8.CopyTo(bytes.AsSpan(at + 12));
        at += 16;

        // moov: the track metadata box. Empty here -- the validator requires its presence, not its
        // contents, because parsing a sample table is a video demuxer's job.
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at, 4), 8);
        "moov"u8.CopyTo(bytes.AsSpan(at + 4));
        at += 8;

        // mdat: the samples. Runs to the end of the file, so its length is the remainder.
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(at, 4), (uint)(totalBytes - at));
        "mdat"u8.CopyTo(bytes.AsSpan(at + 4));

        return bytes;
    }

    /// <summary>A QuickTime .mov: the same ftyp box an MP4 has, with the QuickTime brand.</summary>
    public static byte[] Mov(int totalBytes = 64) => Mp4(totalBytes, "qt  ");

    /// <summary>A 3GP video: again the same container, a different specification.</summary>
    public static byte[] ThreeGp(int totalBytes = 64) => Mp4(totalBytes, "3gp4");

    /// <summary>A GIF. Refused: not one of the three formats.</summary>
    public static byte[] Gif() =>
    [
        .."GIF89a"u8, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
        .. new byte[40],
    ];

    /// <summary>A WebP, which was accepted before the strict-upload work and is not any more.</summary>
    public static byte[] WebP()
    {
        var bytes = new byte[64];
        "RIFF"u8.CopyTo(bytes);
        BinaryPrimitives.WriteUInt32LittleEndian(bytes.AsSpan(4, 4), 56);
        "WEBP"u8.CopyTo(bytes.AsSpan(8));
        "VP8 "u8.CopyTo(bytes.AsSpan(12));
        return bytes;
    }

    /// <summary>An SVG: a document that can carry script, never a picture as far as uploads go.</summary>
    public static byte[] Svg() =>
        System.Text.Encoding.UTF8.GetBytes(
            "<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>");

    /// <summary>A Windows executable, the case that gives the whole sniffing exercise its point.</summary>
    public static byte[] Executable()
    {
        var bytes = new byte[64];
        "MZ"u8.CopyTo(bytes);
        return bytes;
    }

    /// <summary>A zip, which is also what a .docx and a .jar are.</summary>
    public static byte[] Zip()
    {
        var bytes = new byte[64];
        byte[] header = [0x50, 0x4B, 0x03, 0x04];
        header.CopyTo(bytes, 0);
        return bytes;
    }

    /// <summary>An AVI: a RIFF container like WebP, holding video.</summary>
    public static byte[] Avi()
    {
        var bytes = new byte[64];
        "RIFF"u8.CopyTo(bytes);
        "AVI "u8.CopyTo(bytes.AsSpan(8));
        return bytes;
    }

    /// <summary>A Matroska/WebM file, by its EBML header.</summary>
    public static byte[] Mkv()
    {
        var bytes = new byte[64];
        byte[] ebml = [0x1A, 0x45, 0xDF, 0xA3];
        ebml.CopyTo(bytes, 0);
        return bytes;
    }

    /// <summary>
    /// A PNG header with a zip glued behind it: the shape of a real attempt to get a file past a
    /// validator that only reads the first bytes.
    /// </summary>
    public static byte[] PngHeaderOverZip()
    {
        var png = Png(256);
        var zip = Zip();
        var bytes = new byte[png.Length];
        png.CopyTo(bytes, 0);
        // Overwrite the tail, so the IEND chunk is gone and a zip's bytes are there instead.
        zip.AsSpan(0, Math.Min(zip.Length, 32)).CopyTo(bytes.AsSpan(bytes.Length - 32));
        return bytes;
    }

    /// <summary>A PNG with its final IEND chunk cut off: the shape of a truncated upload.</summary>
    public static byte[] TruncatedPng()
    {
        var png = Png(256);
        return png.AsSpan(0, png.Length - 12).ToArray();
    }

    /// <summary>A JPEG whose end-of-image marker is missing.</summary>
    public static byte[] JpegWithoutEnd()
    {
        var jpeg = Jpeg(256);
        jpeg[^2] = 0x00;
        jpeg[^1] = 0x00;
        return jpeg;
    }

    /// <summary>An MP4 with bytes appended after its last box, which no box accounts for.</summary>
    public static byte[] Mp4WithTrailingData()
    {
        var mp4 = Mp4(128);
        var bytes = new byte[mp4.Length + 16];
        mp4.CopyTo(bytes, 0);
        "trailing-junk-00"u8.CopyTo(bytes.AsSpan(mp4.Length));
        return bytes;
    }

    /// <summary>An MP4 with no moov box, so it carries no track metadata and will not play.</summary>
    public static byte[] Mp4WithoutMoov()
    {
        var bytes = new byte[64];
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(0, 4), 16);
        "ftyp"u8.CopyTo(bytes.AsSpan(4));
        "isom"u8.CopyTo(bytes.AsSpan(8));
        "mp41"u8.CopyTo(bytes.AsSpan(12));
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(16, 4), 48);
        "mdat"u8.CopyTo(bytes.AsSpan(20));
        return bytes;
    }

    /// <summary>An MP4 whose first box claims a length past the end of the file.</summary>
    public static byte[] Mp4WithOverlongBox()
    {
        var mp4 = Mp4(128);
        BinaryPrimitives.WriteUInt32BigEndian(mp4.AsSpan(0, 4), 4096);
        return mp4;
    }
}
