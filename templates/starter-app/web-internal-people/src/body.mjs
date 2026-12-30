// Reads a request body whole BEFORE rights are decided (T84i, #827): a slow sender cannot be checked first and finish after being removed.
// Byte for byte the same in web-internal and web-internal-people.

/** -> the request with its body in memory, or null when the body is over `max` bytes (the rest is not read). */
export async function readWhole(request, max) {
  if (!request.body) return request;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return new Request(request, { body: await new Blob(chunks).arrayBuffer() });
}
