// The app behind the lock (T84b, #811): called by index.mjs only for a person who may enter. Add your data routes here.
// Work the app does without anybody opening it: `export const jobs = [{ id, title, run }]`, see "Jobs" in the README.
// What the AI of an employee may ask: `export const questions = [{ id, title, input, run }]`, see "Questions" in the README.
/** @param {{ email: string }} person verified by the lock; never take the identity from the request itself */
export async function handleApp(request, env, person) {
  if (new URL(request.url).pathname === '/api/me') return Response.json({ email: person.email });
  return env.ASSETS.fetch(request);
}
