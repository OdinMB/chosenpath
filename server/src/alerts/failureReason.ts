/*
 * Why a request failed, in words safe to store, log and push: "HTTP <status>",
 * "timed out", a network code such as "ECONNRESET", or "request failed".
 * Never the error's text, which can quote a request (a URL with a topic, a
 * header with a token) or a reply (a model's words, a person's address).
 */

function field(value: unknown, name: string): unknown {
  return value !== null && typeof value === "object" && name in value
    ? (value as Record<string, unknown>)[name]
    : undefined;
}

const TIMEOUT_CODES = new Set(["ETIMEDOUT", "ECONNABORTED", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);
const NETWORK_CODE = /^[A-Z][A-Z0-9_]+$/;

/** The failure's short reason: its HTTP status, a timeout, its network code (its own or its cause's), else "request failed". */
export function failureReason(error: unknown): string {
  const status = field(error, "status");
  if (typeof status === "number" && Number.isInteger(status)) return `HTTP ${status}`;

  const name = field(error, "name");
  if (typeof name === "string" && /timeout|abort/i.test(name)) return "timed out";

  for (const source of [error, field(error, "cause")]) {
    const code = field(source, "code");
    if (typeof code !== "string") continue;
    if (TIMEOUT_CODES.has(code)) return "timed out";
    if (NETWORK_CODE.test(code)) return code;
  }
  return "request failed";
}
