import type { FastifyRequest, FastifyServerOptions } from "fastify";
import type { AppEnv } from "../config/env.js";

const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "access_token",
  "auth",
  "authorization",
  "password",
  "serverpassword",
  "newserverpassword",
  "secret",
]);

/**
 * Redacts sensitive query parameter values (such as `?token=...` used by
 * HTML5 `<video>` / `<img>` streaming requests) before logging URLs.
 */
export function sanitizeUrlForLog(rawUrl: string | undefined): string {
  if (!rawUrl) {
    return "";
  }

  const queryIndex = rawUrl.indexOf("?");
  if (queryIndex === -1) {
    return rawUrl;
  }

  const pathname = rawUrl.slice(0, queryIndex);
  const hashIndex = rawUrl.indexOf("#", queryIndex);
  const queryPart =
    hashIndex === -1
      ? rawUrl.slice(queryIndex + 1)
      : rawUrl.slice(queryIndex + 1, hashIndex);
  const hashPart = hashIndex === -1 ? "" : rawUrl.slice(hashIndex);

  if (!queryPart) {
    return rawUrl;
  }

  const redactedPairs = queryPart.split("&").map((segment) => {
    if (!segment) {
      return segment;
    }
    const eqIndex = segment.indexOf("=");
    const rawKey = eqIndex === -1 ? segment : segment.slice(0, eqIndex);
    let decodedKey = rawKey;
    try {
      decodedKey = decodeURIComponent(rawKey);
    } catch {
      // Keep rawKey if malformed percent-encoding.
    }

    if (SENSITIVE_QUERY_KEYS.has(decodedKey.trim().toLowerCase())) {
      return `${rawKey}=[REDACTED]`;
    }
    return segment;
  });

  return `${pathname}?${redactedPairs.join("&")}${hashPart}`;
}

export function createSanitizedLoggerOptions(
  level: AppEnv["LOG_LEVEL"],
): NonNullable<FastifyServerOptions["logger"]> {
  return {
    level,
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "res.headers['set-cookie']",
        "*.password",
        "*.serverPassword",
        "*.newServerPassword",
        "*.token",
        "*.joinPasswordHash",
      ],
      censor: "[REDACTED]",
    },
    serializers: {
      req(request: FastifyRequest) {
        return {
          method: request.method,
          url: sanitizeUrlForLog(request.url),
          hostname: request.hostname,
          remoteAddress: request.ip,
          remotePort: request.socket?.remotePort,
        };
      },
    },
  };
}
