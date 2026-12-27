export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

interface ApiFetchOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
}

export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const { body, headers, ...rest } = options;
  const initHeaders = new Headers(headers);

  let serializedBody: BodyInit | undefined;
  if (body !== undefined) {
    if (!initHeaders.has("Content-Type")) {
      initHeaders.set("Content-Type", "application/json");
    }
    serializedBody = JSON.stringify(body);
  }

  const normalizedPath = path.startsWith("/api") ? path : `/api${path.startsWith("/") ? "" : "/"}${path}`;

  const response = await fetch(normalizedPath, {
    ...rest,
    headers: initHeaders,
    body: serializedBody,
    credentials: "same-origin",
    cache: "no-store",
  });

  const contentType = response.headers.get("content-type") || "";
  let parsed: unknown = null;
  if (contentType.includes("application/json")) {
    parsed = await response.json();
  } else {
    const text = await response.text();
    parsed = text || null;
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    if (parsed && typeof parsed === "object" && "error" in parsed) {
      const errVal = (parsed as { error?: unknown }).error;
      if (typeof errVal === "string" && errVal.trim()) {
        message = errVal;
      }
    } else if (typeof parsed === "string" && parsed.trim()) {
      message = parsed;
    }
    throw new ApiError(message, response.status, parsed);
  }

  return parsed as T;
}

export function getErrorMessage(err: unknown, fallback = "Something went wrong"): string {
  if (err instanceof ApiError) {
    return err.message;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}
