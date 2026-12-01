# MSG91 SMS integration (replaced)

MSG91 was the OTP gateway before **HYONWEB** replaced it (commit `e17f230`). No code in this
repository refers to MSG91 any more, and none of the settings below are set anywhere.

Kept for two reasons. The `Param2` failure below is a *class* of bug that applies to the current
gateway too — an accepted-but-undelivered send — and it is the reason the HYONWEB adapter insists on
seeing a campaign id rather than the absence of an error. And if an MSG91 account still exists, this
records what was configured against it.

For the current integration see
[`../deployment.md` → SMS](../deployment.md#e-sms--hyonweb).

---

- **Owner sign-in by SMS (MSG91)** — `MSG91__AuthKey` and `MSG91__TemplateId` on the API, both
  secrets, so Key Vault references. **Nothing else about the site needs them, and nobody can sign in
  without them:** OTP is the only owner login, so an unset or wrong key means every attempt fails.
  The API writes a startup warning rather than refusing to start, because search, categories and
  every listing page work without SMS.
  - **Verify them in one step, before trusting them:**
    ```powershell
    dotnet run --project backend/BusinessDirectory.Api -- sms-test --phone +91XXXXXXXXXX
    ```
    It sends one real code through the same sender the API uses and prints what MSG91 said,
    including MSG91's own refusal when there is one. It costs money, it never prints the code, and it
    stores no challenge — it tests delivery, not sign-in.
  - **Accepted is not delivered.** The sender passes the code as the `otp` query parameter *and* as
    `Param2`. If the DLT-approved template names its variable something else, MSG91 answers
    `{"type":"success"}` and the SMS arrives with an empty code in it. That is the one failure the
    API cannot detect, so the first real send has to be read on a real phone.
  - A send that fails answers **503** and **deletes the challenge**, so a provider outage does not
    burn the caller's five-codes-an-hour allowance on codes that never arrived.
