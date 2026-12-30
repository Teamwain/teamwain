// T201 (#1412), T245 (#1541): deleting in the made-up Cloudflare account of ./fake-cloudflare.mjs. Nothing goes out.
/** The made-up account does not know how to delete a program, a lock and a database; here it does. */
export function withDelete(cf) {
  const known = cf.fetchImpl;
  cf.gone = [];
  cf.bound = new Map(); // what a program really has, whatever its card says
  cf.fetchImpl = async (href, init = {}) => {
    const settings = /\/workers\/scripts\/([^/]+)\/settings$/.exec(new URL(href).pathname); if (settings) return Response.json({ success: true, errors: [], result: { bindings: (cf.bound.get(settings[1]) ?? []).map((id) => ({ type: 'd1', name: 'DB', id })) } });
    const { host, pathname } = new URL(href), m = init.method === 'DELETE' && host === 'api.cloudflare.com' && /\/accounts\/\w+\/(workers\/workers|access\/apps|d1\/database)\/([^/]+)$/.exec(pathname);
    if (!m) return known(href, init);
    const [, kind, id] = m, list = { 'workers/workers': 'workers', 'access/apps': 'apps', 'd1/database': 'd1' }[kind], key = kind === 'd1/database' ? 'uuid' : 'id';
    cf.log.push(`DELETE /${kind}/${id}`);
    if (cf.refuse?.('DELETE', `/${kind}/${id}`)) return Response.json({ success: false, errors: [{ code: 1 }] }, { status: 403 });
    const at = cf[list].findIndex((x) => x[key] === id); if (at < 0) return Response.json({ success: false, errors: [{ code: 1 }] }, { status: 404 });
    cf.gone.push(cf[list][at].name); cf[list].splice(at, 1); if (list === 'workers') cf.builds.delete(id);
    return Response.json({ success: true, errors: [], result: {} });
  };
  return cf;
}
