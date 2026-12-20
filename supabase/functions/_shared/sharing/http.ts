export class HttpError extends Error { constructor(readonly status: number, message: string) { super(message) } }
export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } })
}
export async function readBytes(request: Request, maximum: number) {
  const reader = request.body?.getReader(); if (!reader) throw new HttpError(400, 'A request body is required.')
  const chunks: Uint8Array[] = []; let size = 0
  for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.length; if (size > maximum) { await reader.cancel(); throw new HttpError(413, 'This shared vault is too large.'); } chunks.push(value) }
  const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return bytes
}
export async function body(request: Request, maximum = 11 * 1024 * 1024) {
  try { return JSON.parse(new TextDecoder().decode(await readBytes(request, maximum))) as unknown } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, 'Invalid JSON') }
}
