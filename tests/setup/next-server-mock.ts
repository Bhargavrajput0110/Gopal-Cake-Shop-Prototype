export class NextRequest extends Request {}
export class NextResponse extends Response {
  static json(body: any, init?: any) {
    return new Response(JSON.stringify(body), {
      ...init,
      headers: { ...init?.headers, 'Content-Type': 'application/json' },
    });
  }

  static redirect(url: string | URL, init?: number | ResponseInit) {
    const status = typeof init === 'number' ? init : (init?.status ?? 307);
    const headers = new Headers(typeof init === 'object' ? init?.headers : undefined);
    headers.set('Location', typeof url === 'string' ? url : url.toString());
    return new Response(null, {
      ...(typeof init === 'object' ? init : {}),
      status,
      headers,
    });
  }
}
