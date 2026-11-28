
export interface GeminiRetryInfo {
  isRateLimited: boolean;
  retryDelayMs: number | null;
}

/**
 * Extracts Gemini retry information from SDK/API errors.
 * Supports structured retryInfo metadata and textual retry messages.
 */
export function getGeminiRetryInfo(err: unknown): GeminiRetryInfo {
  const result: GeminiRetryInfo = {
    isRateLimited: false,
    retryDelayMs: null,
  };

  if (!err || typeof err !== "object") {
    return result;
  }

  const error = err as Record<string, unknown>;
  const message = typeof error.message === "string" ? error.message : "";

  const status = error.status;
  const code = error.code;

  result.isRateLimited =
    status === "RESOURCE_EXHAUSTED" ||
    code === 429 ||
    /\b429\b|RESOURCE_EXHAUSTED|rate limit|quota exceeded/i.test(message);

  if (!result.isRateLimited) return result;

  const details = Array.isArray(error.details) ? error.details : [];

  for (const detail of details) {
    if (!detail || typeof detail !== "object") continue;

    const item = detail as Record<string, unknown>;

    if (
      typeof item.retryDelay === "string" &&
      /^\d+(\.\d+)?s$/.test(item.retryDelay)
    ) {
      result.retryDelayMs = Math.ceil(parseFloat(item.retryDelay) * 1000);
      return result;
    }
  }

  const match = message.match(/retry in\s+(\d+(?:\.\d+)?)\s*(ms|s|seconds?)/i);

  if (match) {
    const value = Number(match[1]);
    const unit = match[2]!.toLowerCase();

    result.retryDelayMs = Math.ceil(
      unit === "ms" ? value : value * 1000,
    );
  }

  return result;
}
