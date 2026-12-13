using System.Data;
using Microsoft.Data.SqlClient;

namespace BusinessDirectory.Api.Listings;

/// <summary>
/// The SQL that creates and edits a listing, shared by the owner's screens and by an admin adding one
/// manually. Both paths must produce the same kind of row — same slug rules, same columns, same
/// category link — so the statements live here once instead of being written twice.
///
/// Every method takes an open connection and transaction: the caller decides what else belongs in the
/// same transaction (the audit row, for instance).
/// </summary>
public static class ListingWriter
{
    /// <summary>An area and its centre, used as the map point when the caller gives no coordinates.</summary>
    public sealed record LocalityPoint(int Id, double Latitude, double Longitude);

    public static async Task<LocalityPoint?> FindLocality(
        SqlConnection conn, SqlTransaction tx, string citySlug, string localitySlug, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"SELECT lo.id, lo.center.Lat, lo.center.Long
              FROM dbo.localities lo JOIN dbo.cities ci ON ci.id = lo.city_id
              WHERE ci.slug = @city AND lo.slug = @locality AND ci.is_active = 1 AND lo.is_active = 1", conn, tx);
        command.Parameters.AddWithValue("city", citySlug);
        command.Parameters.AddWithValue("locality", localitySlug);
        await using var reader = await command.ExecuteReaderAsync(ct);
        return await reader.ReadAsync(ct)
            ? new LocalityPoint(reader.GetInt32(0), reader.GetDouble(1), reader.GetDouble(2))
            : null;
    }

    /// <summary>Listings attach to sub-categories (level 2) only.</summary>
    public static async Task<int?> FindCategoryId(SqlConnection conn, SqlTransaction tx, string slug, CancellationToken ct)
    {
        await using var command = new SqlCommand("SELECT id FROM dbo.categories WHERE slug = @slug AND level = 2 AND is_active = 1", conn, tx);
        command.Parameters.AddWithValue("slug", slug);
        var result = await command.ExecuteScalarAsync(ct);
        return result is int id ? id : null;
    }

    /// <summary>
    /// Picks a free slug: name, name-2, name-3 ...
    ///
    /// Across the whole directory, not within the area. A public URL is now
    /// /category/subcategory/slug, with no locality in it, so two businesses of the same name in
    /// different areas would otherwise both claim /food/cafes/garden-cafe and only one could
    /// answer. S0015 added the unique index that makes this a rule rather than a convention.
    /// </summary>
    public static async Task<string> ChooseSlug(SqlConnection conn, SqlTransaction tx, string name, CancellationToken ct)
    {
        var baseSlug = SlugGenerator.FromName(name);
        return SlugGenerator.NextFree(baseSlug, await TakenSlugsAsync(conn, tx, baseSlug, ct));
    }

    /// <summary>
    /// Every slug already spoken for that could collide with <paramref name="baseSlug"/>: the ones
    /// in use now and the ones that have been retired.
    ///
    /// <para>
    /// Retired ones count, and that is the point. A slug a listing used to answer on still
    /// redirects to it, so handing the same word to a different business would make the old URL
    /// quietly start serving a company nobody asked for -- and would tell a search engine the two
    /// were one page. So the second "Sri Krishna" becomes <c>sri-krishna-2</c> whether the first is
    /// still called that or merely used to be.
    /// </para>
    /// </summary>
    private static async Task<HashSet<string>> TakenSlugsAsync(
        SqlConnection conn, SqlTransaction tx, string baseSlug, CancellationToken ct)
    {
        var taken = new HashSet<string>(StringComparer.Ordinal);
        await using var command = new SqlCommand(
            @"SELECT slug FROM dbo.listings WHERE slug = @base OR slug LIKE @pattern
              UNION
              SELECT old_slug FROM dbo.slug_history
              WHERE entity_type = 'listing' AND (old_slug = @base OR old_slug LIKE @pattern)",
            conn, tx);
        command.Parameters.AddWithValue("base", baseSlug);
        command.Parameters.AddWithValue("pattern", baseSlug + "-%");
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            taken.Add(reader.GetString(0));
        }
        return taken;
    }

    /// <summary>
    /// Moves a listing's public URL to match a new business name. <b>Staff only.</b>
    ///
    /// <para>
    /// Returns the new slug, or null when nothing moved -- either the derived slug is the one the
    /// listing already has, or the name produced no usable slug at all.
    /// </para>
    ///
    /// <para>
    /// <b>Why this is separate from <see cref="UpdateListing"/>.</b> Both an owner and a staff
    /// member can change a business name, and only one of them may move the URL (decision D63). An
    /// owner correcting their own spelling must not invalidate the link they have printed on a
    /// board, put in a WhatsApp message and given to their customers; staff renaming a business
    /// because it genuinely changed its name should. Keeping the two in one method would mean the
    /// difference lived in a boolean that is easy to pass wrongly; keeping them apart means an
    /// owner path that never calls this cannot move a slug by accident.
    /// </para>
    ///
    /// <para>
    /// The old slug is recorded against this listing's <c>listings.id</c>, which is the only thing
    /// that counts as proof of identity when the old URL is asked for again (decision D76).
    /// </para>
    /// </summary>
    public static async Task<string?> RenameByStaffAsync(
        SqlConnection conn, SqlTransaction tx, long listingId, string newName, CancellationToken ct)
    {
        string currentSlug;
        await using (var lookup = new SqlCommand(
            "SELECT slug FROM dbo.listings WHERE id = @id", conn, tx))
        {
            lookup.Parameters.AddWithValue("id", listingId);
            if (await lookup.ExecuteScalarAsync(ct) is not string found)
            {
                return null;
            }
            currentSlug = found;
        }

        var derived = SlugGenerator.FromName(newName);
        if (string.Equals(derived, currentSlug, StringComparison.Ordinal))
        {
            // "Cafés" and "Cafes" derive the same slug. Nothing moved, so there is no old URL to
            // preserve and no history row to write.
            return null;
        }

        var newSlug = SlugGenerator.NextFree(
            derived, await TakenSlugsAsync(conn, tx, derived, ct));

        await SlugHistory.RecordAsync(
            conn, tx, SlugHistory.Listing, listingId, string.Empty, currentSlug, ct);

        await using (var update = new SqlCommand(
            "UPDATE dbo.listings SET slug = @slug, updated_at = SYSDATETIMEOFFSET() WHERE id = @id",
            conn, tx))
        {
            update.Parameters.AddWithValue("id", listingId);
            update.Parameters.AddWithValue("slug", newSlug);
            await update.ExecuteNonQueryAsync(ct);
        }

        return newSlug;
    }

    /// <summary>
    /// Mints the slug of a listing that is <b>still a placeholder</b>, from the name the row now
    /// carries. Returns the new slug, or null when nothing moved.
    ///
    /// <para>
    /// <b>The defect this exists for.</b> An owner pressing <i>Add your business</i> gets a real
    /// row before they have typed anything (<see cref="StagedListings.GetOrCreatePlaceholderAsync"/>),
    /// and that row needs a slug immediately because <c>slug</c> is NOT NULL and unique
    /// directory-wide. So it is given <c>new-&lt;user&gt;-&lt;seconds&gt;</c>. The first real save
    /// wrote the name, cleared the placeholder flag — and <b>never replaced the slug</b>, because
    /// <see cref="UpdateListing"/> deliberately does not touch it and
    /// <see cref="RenameByStaffAsync"/> is staff-only. A listing named "Anuraagam" therefore went
    /// live at <c>/event-organisers/beeramguda/new-97-219347101</c>. "Rithik automotives" was the
    /// same fault, and correcting that one row with <c>db:reslug --apply</c> left the cause in
    /// place, which is why a second listing arrived with the same kind of address.
    /// </para>
    ///
    /// <para>
    /// <b>This is minting, not renaming, so decision D63 is untouched.</b> D63 protects an address
    /// an owner may have printed on a board: an owner's rename must never move a live URL. A
    /// placeholder has no live URL to protect. <c>listings_placeholder_is_a_draft</c> (S0034)
    /// guarantees that a row flagged <c>is_placeholder = 1</c> is a <c>draft</c>, and a draft is
    /// served to nobody, is absent from the sitemap and is unreachable by slug. This is the
    /// listing's first and only slug; the placeholder merely stood in until there was a name to
    /// derive it from.
    /// </para>
    ///
    /// <para>
    /// <b>And therefore no <c>slug_history</c> row.</b> History exists so a URL that was shared,
    /// bookmarked or indexed keeps working, and <c>new-97-219347101</c> was none of those while the
    /// row was a placeholder. Recording it would permanently reserve a meaningless word and add a
    /// redirect from an address that never existed. The one case where that address <i>was</i>
    /// public is a listing already past this point, and <c>SlugRepair</c> handles that one through
    /// the same two steps as a staff rename, history included.
    /// </para>
    ///
    /// <para>
    /// Safe to call unconditionally: the lookup is filtered on <c>is_placeholder = 1</c>, so a
    /// listing that was never a placeholder cannot have its slug moved from here. That filter is
    /// the whole guard, which is why this reads the flag itself rather than trusting a caller to.
    /// </para>
    /// </summary>
    public static async Task<string?> MintPlaceholderSlugAsync(
        SqlConnection conn, SqlTransaction tx, long listingId, CancellationToken ct)
    {
        string name;
        string currentSlug;
        await using (var lookup = new SqlCommand(
            @"SELECT name, slug FROM dbo.listings
              WHERE id = @id AND is_placeholder = 1", conn, tx))
        {
            lookup.Parameters.AddWithValue("id", listingId);
            await using var reader = await lookup.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                // Not a placeholder, or gone. Either way this has no business moving its slug.
                return null;
            }
            name = reader.GetString(0);
            currentSlug = reader.GetString(1);
        }

        var derived = SlugGenerator.FromName(name);
        if (string.Equals(derived, currentSlug, StringComparison.Ordinal))
        {
            return null;
        }

        var newSlug = SlugGenerator.NextFree(derived, await TakenSlugsAsync(conn, tx, derived, ct));

        await using (var update = new SqlCommand(
            "UPDATE dbo.listings SET slug = @slug, updated_at = SYSDATETIMEOFFSET() WHERE id = @id",
            conn, tx))
        {
            update.Parameters.AddWithValue("id", listingId);
            update.Parameters.AddWithValue("slug", newSlug);
            await update.ExecuteNonQueryAsync(ct);
        }

        return newSlug;
    }

    public static async Task<long> InsertBusiness(SqlConnection conn, SqlTransaction tx, string name, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            "INSERT INTO dbo.businesses (name) OUTPUT inserted.id VALUES (@name)", conn, tx);
        command.Parameters.AddWithValue("name", name);
        return (long)(await command.ExecuteScalarAsync(ct))!;
    }

    /// <param name="status">"draft" for an owner's new listing, "active" or "pending_review" for one an admin adds.</param>
    /// <param name="source">Where the row came from: "owner", "admin" or "import" (a CHECK constraint enforces it).</param>
    /// <param name="createdByUserId">The owner who created it, or null when an admin added it on the phone.</param>
    public static async Task<long> InsertListing(
        SqlConnection conn,
        SqlTransaction tx,
        long businessId,
        LocalityPoint locality,
        string slug,
        ValidListing value,
        string status,
        string source,
        long? createdByUserId,
        CancellationToken ct)
    {
        await using var command = new SqlCommand(
            /* OUTPUT ... INTO a table variable, rather than a bare OUTPUT.
               listings carries a trigger (it maintains the search trigrams, migration S0008), and
               SQL Server refuses a bare OUTPUT on a table with one: "cannot have any enabled
               triggers if the statement contains an OUTPUT clause without INTO clause". Collecting
               the id into a variable and selecting it back is the supported form, and the caller
               still reads one scalar. */
            @"DECLARE @inserted TABLE (id bigint);

              INSERT INTO dbo.listings (business_id, locality_id, slug, name, description, address_line, pincode, location,
                                    phone_primary, phone_whatsapp, website_url, managed_by,
                                    contact_name, contact_phone, contact_role,
                                    status, source, created_by_user_id, published_at)
              OUTPUT inserted.id INTO @inserted
              VALUES (@business, @locality, @slug, @name, @description, @address, @pincode,
                      geography::Point(@lat, @lng, 4326),
                      @phone, @whatsapp, @website, @managedBy,
                      @contactName, @contactPhone, @contactRole,
                      @status, @source, @user,
                      CASE WHEN @status = 'active' THEN SYSDATETIMEOFFSET() ELSE NULL END);

              SELECT id FROM @inserted;", conn, tx);
        command.Parameters.AddWithValue("business", businessId);
        command.Parameters.AddWithValue("locality", locality.Id);
        command.Parameters.AddWithValue("slug", slug);
        command.Parameters.AddWithValue("name", value.Name);
        AddText(command, "description", value.Description);
        AddText(command, "address", value.AddressLine);
        AddText(command, "pincode", value.Pincode);
        command.Parameters.AddWithValue("lng", value.Longitude ?? locality.Longitude);
        command.Parameters.AddWithValue("lat", value.Latitude ?? locality.Latitude);
        command.Parameters.AddWithValue("phone", value.PhonePrimary);
        AddText(command, "whatsapp", value.PhoneWhatsapp);
        AddText(command, "website", value.WebsiteUrl);
        AddText(command, "managedBy", value.ManagedBy);
        AddText(command, "contactName", value.ContactName);
        AddText(command, "contactPhone", value.ContactPhone);
        AddText(command, "contactRole", value.ContactRole);
        command.Parameters.AddWithValue("status", status);
        command.Parameters.AddWithValue("source", source);
        command.Parameters.Add(new SqlParameter("user", SqlDbType.BigInt) { Value = (object?)createdByUserId ?? DBNull.Value });
        return (long)(await command.ExecuteScalarAsync(ct))!;
    }

    /// <summary>
    /// Updates the editable fields. <b>The slug is absent on purpose</b>, so neither an owner nor a
    /// staff member moves a public URL by editing a listing: an owner never may (decision D63), and
    /// staff do it through <see cref="RenameByStaffAsync"/>, which also records the old URL so it
    /// keeps working.
    /// </summary>
    public static async Task UpdateListing(
        SqlConnection conn,
        SqlTransaction tx,
        long listingId,
        ValidListing value,
        double currentLatitude,
        double currentLongitude,
        CancellationToken ct)
    {
        await using var command = new SqlCommand(
            @"UPDATE dbo.listings SET
                  name = @name, description = @description, address_line = @address, pincode = @pincode,
                  phone_primary = @phone, phone_whatsapp = @whatsapp, website_url = @website,
                  managed_by = @managedBy,
                  contact_name = @contactName, contact_phone = @contactPhone, contact_role = @contactRole,
                  location = geography::Point(@lat, @lng, 4326),
                  updated_at = SYSDATETIMEOFFSET()
              WHERE id = @id", conn, tx);
        command.Parameters.AddWithValue("id", listingId);
        command.Parameters.AddWithValue("name", value.Name);
        AddText(command, "description", value.Description);
        AddText(command, "address", value.AddressLine);
        AddText(command, "pincode", value.Pincode);
        command.Parameters.AddWithValue("phone", value.PhonePrimary);
        AddText(command, "whatsapp", value.PhoneWhatsapp);
        AddText(command, "website", value.WebsiteUrl);
        AddText(command, "managedBy", value.ManagedBy);
        AddText(command, "contactName", value.ContactName);
        AddText(command, "contactPhone", value.ContactPhone);
        AddText(command, "contactRole", value.ContactRole);
        // No new map point sent: keep the current one.
        command.Parameters.AddWithValue("lng", value.Longitude ?? currentLongitude);
        command.Parameters.AddWithValue("lat", value.Latitude ?? currentLatitude);
        await command.ExecuteNonQueryAsync(ct);
    }

    /// <summary>
    /// Moves a listing to another area.
    /// </summary>
    /// <remarks>
    /// Only the area: the slug is unique across the whole directory rather than within an area
    /// (see the note on the slug helper), so moving a listing cannot collide with anything and the
    /// public URL, which has no area in it, does not change either.
    /// </remarks>
    public static async Task MoveToLocality(
        SqlConnection conn, SqlTransaction tx, long listingId, int localityId, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            "UPDATE dbo.listings SET locality_id = @locality WHERE id = @id", conn, tx);
        command.Parameters.AddWithValue("id", listingId);
        command.Parameters.AddWithValue("locality", localityId);
        await command.ExecuteNonQueryAsync(ct);
    }

    public static async Task AddPrimaryCategory(SqlConnection conn, SqlTransaction tx, long listingId, int categoryId, CancellationToken ct)
    {
        await using var command = new SqlCommand(
            "INSERT INTO dbo.listing_categories (listing_id, category_id, is_primary) VALUES (@listing, @category, 1)", conn, tx);
        command.Parameters.AddWithValue("listing", listingId);
        command.Parameters.AddWithValue("category", categoryId);
        await command.ExecuteNonQueryAsync(ct);
    }

    /// <summary>Moves the listing to another primary category. Adds the link when the listing has none.</summary>
    public static async Task SetPrimaryCategory(SqlConnection conn, SqlTransaction tx, long listingId, int categoryId, CancellationToken ct)
    {
        await using (var update = new SqlCommand(
            "UPDATE dbo.listing_categories SET category_id = @category WHERE listing_id = @listing AND is_primary = 1", conn, tx))
        {
            update.Parameters.AddWithValue("listing", listingId);
            update.Parameters.AddWithValue("category", categoryId);
            if (await update.ExecuteNonQueryAsync(ct) > 0)
            {
                return;
            }
        }
        await AddPrimaryCategory(conn, tx, listingId, categoryId, ct);
    }

    public static void AddText(SqlCommand command, string name, string? value) =>
        command.Parameters.Add(new SqlParameter(name, SqlDbType.NVarChar) { Value = (object?)value ?? DBNull.Value });
}
