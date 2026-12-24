export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function fail(e: unknown) {
  if (e instanceof HttpError) {
    return Response.json({ error: e.message }, { status: e.status });
  }
  console.error(e);
  const msg = e instanceof Error ? e.message : "Terjadi kesalahan server.";
  return Response.json({ error: msg }, { status: 500 });
}
