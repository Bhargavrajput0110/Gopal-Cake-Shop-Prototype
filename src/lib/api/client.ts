export class ApiClientError extends Error {
  constructor(public message: string, public status?: number, public data?: any, public code?: string) {
    super(message);
    this.name = 'ApiClientError';
  }
}

/**
 * Base API client for all internal (staff) API calls.
 * Base path: /api/v1
 * 
 * Aligns with the standardized error schema produced by withApiHandler:
 * { success: false, error: { code, message, details, requestId } }
 */
export async function fetchClient<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const defaultHeaders = {
    'Content-Type': 'application/json',
  };

  const config: RequestInit = {
    ...options,
    headers: {
      ...defaultHeaders,
      ...options.headers,
    },
  };

  // Normalize endpoint: strip leading /api/v1 or /v1 if already present
  const cleanEndpoint = endpoint.startsWith('/api/v1')
    ? endpoint.replace(/^\/api\/v1/, '')
    : endpoint.startsWith('/v1')
      ? endpoint.replace(/^\/v1/, '')
      : endpoint;

  // All staff-facing APIs are versioned under /api/v1
  const response = await fetch(`/api/v1${cleanEndpoint.startsWith('/') ? cleanEndpoint : `/${cleanEndpoint}`}`, config);

  let data;
  try {
    data = await response.json();
  } catch (e) {
    // some endpoints might return 204 No Content or HTML
    data = null;
  }

  if (!response.ok) {
    const detailMsg = Array.isArray(data?.details) && data.details.length > 0
      ? data.details.map((d: any) => d?.message).filter(Boolean).join(', ')
      : '';
    const baseMsg =
      data?.error?.message ||
      (typeof data?.error === 'string' ? data.error : '') ||
      (typeof data?.message === 'string' ? data.message : '') ||
      response.statusText ||
      'Request failed';
    const fullMsg = detailMsg && baseMsg === 'Validation Failed' ? `${baseMsg}: ${detailMsg}` : (detailMsg || baseMsg);
    throw new ApiClientError(
      fullMsg,
      response.status,
      data,
      data?.code || data?.error?.code
    );
  }

  return data as T;
}
