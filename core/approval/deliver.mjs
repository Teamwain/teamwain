// Calls the approve adapter's `deliver` fail closed: only an explicit `{ sent: true }` counts as delivered.
// A throwing or malformed adapter must never leave a live pending approval behind (review of PR #26).
export async function safeDeliver(deliver, request) {
  try {
    const res = await deliver(request);
    if (res?.sent === true) return { sent: true, ref: res.ref };
    return { sent: false, error: String(res?.error ?? 'adapter did not confirm delivery') };
  } catch (e) {
    return { sent: false, error: `adapter threw: ${e?.message ?? e}` };
  }
}
