/**
 * A TOTP code from a base32 secret, for signing a staff account in live mode.
 *
 * Staff sign-in is password + authenticator, so a test needs the same six digits a phone would
 * show. Thirty lines of node:crypto rather than a dependency, and it mirrors
 * backend/BusinessDirectory.Api/Auth (RFC 6238: SHA-1, 6 digits, 30-second step).
 *
 * The secret belongs in the environment (`HL_ADMIN_TOTP_SECRET`), never in a file here.
 */

import { createHmac } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function fromBase32(secret: string): Buffer {
  const clean = secret.replace(/[\s=]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const character of clean) {
    const index = ALPHABET.indexOf(character);
    if (index === -1) throw new Error(`"${character}" is not valid base32; check the TOTP secret.`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** The code for `secret` at `atMs` (now by default). */
export function totp(secret: string, atMs: number = Date.now()): string {
  const counter = Math.floor(atMs / 1000 / 30);
  const message = Buffer.alloc(8);
  message.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  message.writeUInt32BE(counter % 2 ** 32, 4);

  const digest = createHmac("sha1", fromBase32(secret)).update(message).digest();
  /* `at` rather than indexing: the compiler is told these may be undefined (the digest is a fixed
     20 bytes, so they never are) and 0 is the honest default for a byte that is not there. */
  const byte = (index: number) => digest.at(index) ?? 0;
  const offset = byte(digest.length - 1) & 0x0f;
  const binary =
    ((byte(offset) & 0x7f) << 24) |
    ((byte(offset + 1) & 0xff) << 16) |
    ((byte(offset + 2) & 0xff) << 8) |
    (byte(offset + 3) & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}
