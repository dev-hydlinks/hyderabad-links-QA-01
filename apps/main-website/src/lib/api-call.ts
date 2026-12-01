// Server-side only. The browser never calls the API: server components and server actions do.
//
// The one HTTP helper both signed-in clients use. There are two of them now — `owner-api.ts` for
// business owners and `customer-api.ts` for customers — and they attach different tokens from
// different cookies, but the way a request is sent and a failure is read is the same. Keeping one
// copy means an error message or a timeout rule cannot end up different on one side.

import { API_BASE_URL } from "./api-base";
import { messageForStatus } from "./api-failure-message";
import { TIMEOUT_MESSAGE, failureMessage, isTimeout, requestSignal } from "./request-timeout";

export type ApiFailure = { ok: false; status: number; message: string; fieldErrors: Record<string, string> };
export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

export async function toFailure(response: Response): Promise<ApiFailure> {
  let message: string | null = null;
  const fieldErrors: Record<string, string> = {};
  try {
    const body = (await response.json()) as { detail?: unknown; errors?: Record<string, unknown> };
    if (body.errors && typeof body.errors === "object") {
      for (const [field, messages] of Object.entries(body.errors)) {
        if (Array.isArray(messages) && typeof messages[0] === "string") fieldErrors[field] = messages[0];
      }
      message = "Please fix the fields marked below.";
    } else if (typeof body.detail === "string" && body.detail.trim() !== "") {
      message = body.detail;
    }
  } catch {
    // Not JSON — an empty 401 body or a gateway's HTML page. The status is still worth reading.
  }
  return { ok: false, status: response.status, message: message ?? messageForStatus(response.status), fieldErrors };
}

/**
 * Reads a successful response's body, as a result rather than a throw.
 *
 * **A successful status is not a promise of a readable body**, and the two call sites that parse
 * one used to assume it was. `response.json()` threw straight out of `send`, past every caller's
 * `result.ok` check, and took the whole page down as "This page could not be loaded" --
 * `SyntaxError: Unexpected end of JSON input`, which names the symptom and not the cause.
 *
 * Two ways to get here. The body can be genuinely empty: a 200 or 201 with nothing in it, which
 * `JSON.parse` rejects where a 204 is handled by its caller. Or it can be cut off mid-read: the
 * bound from `requestSignal` aborts the response stream as well as the connection, so a reply whose
 * headers arrive inside the limit and whose body does not leaves a half-read buffer.
 *
 * Either way it is a failed call, not a crash, and every caller already knows how to show one. It
 * lives here, beside `toFailure`, for the reason this file exists at all: one copy, so the upload
 * path and the JSON path cannot answer this differently.
 */
export async function readJson<T>(response: Response): Promise<ApiResult<T>> {
  try {
    return { ok: true, data: (await response.json()) as T };
  } catch (error) {
    return {
      ok: false,
      status: response.status,
      message: isTimeout(error)
        ? TIMEOUT_MESSAGE
        : "The server's reply was incomplete. Please try again.",
      fieldErrors: {},
    };
  }
}

export async function send<T>(path: string, init: RequestInit, accessToken?: string): Promise<ApiResult<T>> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body) headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  let response: Response;
  try {
    /* `signal` goes after the spread so it is the one that takes effect, and it is built from
       `init.signal` rather than instead of it: a caller that passed a signal keeps being able to
       cancel. See `request-timeout.ts` for why the bound is here at all. */
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers,
      cache: "no-store",
      signal: requestSignal(init.signal),
    });
  } catch (error) {
    /* A timeout and an unreachable host are different things and the visitor is told which: the
       status stays 0 either way, because in both cases there was no response to read a code from. */
    return { ok: false, status: 0, message: failureMessage(error), fieldErrors: {} };
  }
  if (!response.ok) return toFailure(response);
  if (response.status === 204) return { ok: true, data: undefined as T };

  return readJson<T>(response);
}

export const json = (value: unknown): string => JSON.stringify(value);
