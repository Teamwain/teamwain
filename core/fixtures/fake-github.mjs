// Ported from <upstream> scripts/ops/__tests__/fake-github.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Falešný GitHub pro testy prompt-queue.mjs (P2 FRONTA-RIZIKO): vlastní fetch nad scénářem v paměti, žádná síť.
// (the release fake fetch je pro rollback a na neznámé adresy vrací 418 — tady se nepoužívá.)
// Scénář: { issues: {N: {state, title, body, labels:[…], pull_request?, closed_at?, state_reason?, author_association?}}, pulls: {N: {pull, files, body?}},
//           comments: {N: [{body}]}, labels: [jména], checkRuns: {sha: [{name,status,conclusion}]}, statuses: {sha: [{context,state}]},
//           timelines: {N: [events]}, contents: {ref: {cesta: text | 'ERR'}} (GET /contents/<cesta>?ref=…: text → base64, chybí → 404, 'ERR' → 403) }
// Každé volání se zapíše do `calls` ({method, path, body}); neznámá adresa = 418 a záznam v `unexpected`.

export function fakeGithub(sc = {}) {
  const calls = [];
  const unexpected = [];
  const json = (data, status = 200) => new Response(data == null ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const asIssue = (n, i) => ({ number: Number(n), title: i.title ?? `issue ${n}`, state: i.state ?? 'open', body: i.body ?? '', labels: (i.labels ?? []).map((name) => ({ name })), pull_request: i.pull_request, closed_at: i.closed_at ?? null, state_reason: i.state_reason ?? ((i.state ?? 'open') === 'closed' ? 'completed' : null), author_association: i.author_association, user: i.user, performed_via_github_app: i.performed_via_github_app });

  async function fetchImpl(url, init = {}) {
    const u = new URL(String(url));
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    const path = u.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '');
    const q = u.searchParams;
    calls.push({ method, path, query: u.search, body });
    const page = Number(q.get('page') ?? 1);
    const paged = (arr) => json(page === 1 ? arr : []);
    let m;
    if (method === 'GET' && path === '/issues') {
      const label = q.get('labels');
      const state = q.get('state') ?? 'open'; // state=all vrací otevřená i zavřená
      return paged(Object.entries(sc.issues ?? {})
        .filter(([, i]) => (state === 'all' || (i.state ?? 'open') === state) && (!label || (i.labels ?? []).includes(label)))
        .map(([n, i]) => asIssue(n, i)));
    }
    if (method === 'GET' && (m = path.match(/^\/issues\/(\d+)$/))) return sc.issues?.[m[1]] ? json(asIssue(m[1], sc.issues[m[1]])) : json({ message: 'Not Found' }, 404);
    if (method === 'GET' && (m = path.match(/^\/issues\/(\d+)\/comments$/))) return paged(sc.comments?.[m[1]] ?? []);
    if (method === 'GET' && (m = path.match(/^\/issues\/(\d+)\/timeline$/))) return paged(sc.timelines?.[m[1]] ?? []);
    if (method === 'GET' && path === '/pulls') return paged(Object.entries(sc.pulls ?? {}).map(([n, p]) => ({ number: Number(n), title: p.title ?? `PR ${n}`, body: p.body ?? '', created_at: p.created_at, author_association: p.author_association, head: { sha: p.pull?.head?.sha ?? 'f'.repeat(40), repo: { full_name: p.head_repo ?? 'o/r' } } })));
    if (method === 'GET' && (m = path.match(/^\/pulls\/(\d+)$/))) return sc.pulls?.[m[1]] ? json(sc.pulls[m[1]].pull) : json({ message: 'Not Found' }, 404);
    if (method === 'GET' && (m = path.match(/^\/pulls\/(\d+)\/files$/))) return paged(sc.pulls?.[m[1]]?.files ?? []);
    if (method === 'GET' && (m = path.match(/^\/commits\/([0-9a-f]+)\/check-runs$/))) return json({ check_runs: sc.checkRuns?.[m[1]] ?? [] });
    if (method === 'GET' && (m = path.match(/^\/commits\/([0-9a-f]+)\/status$/))) return json({ statuses: sc.statuses?.[m[1]] ?? [] });
    if (method === 'GET' && (m = path.match(/^\/contents\/(.+)$/))) {
      const v = sc.contents?.[q.get('ref')]?.[decodeURIComponent(m[1])];
      if (v === undefined) return json({ message: 'Not Found' }, 404);
      if (v === 'ERR') return json({ message: 'Forbidden' }, 403);
      return json({ type: 'file', encoding: 'base64', content: Buffer.from(v, 'utf8').toString('base64') });
    }
    // Štítky issue (NOC-1): scénář se mění, takže další čtení vidí zápis (dvě rezervace za sebou).
    if (method === 'POST' && (m = path.match(/^\/issues\/(\d+)\/labels$/))) {
      const i = sc.issues?.[m[1]];
      if (!i) return json({ message: 'Not Found' }, 404);
      i.labels = [...new Set([...(i.labels ?? []), ...body.labels])];
      return json(i.labels.map((name) => ({ name })));
    }
    if (method === 'PUT' && (m = path.match(/^\/issues\/(\d+)\/labels$/))) {
      const i = sc.issues?.[m[1]];
      if (!i) return json({ message: 'Not Found' }, 404);
      i.labels = [...body.labels];
      return json(i.labels.map((name) => ({ name })));
    }
    if (method === 'DELETE' && (m = path.match(/^\/issues\/(\d+)\/labels\/(.+)$/))) {
      const i = sc.issues?.[m[1]];
      if (!i) return json({ message: 'Not Found' }, 404);
      i.labels = (i.labels ?? []).filter((l) => l !== decodeURIComponent(m[2]));
      return json(i.labels.map((name) => ({ name })));
    }
    if (method === 'GET' && path === '/labels') return paged((sc.labels ?? []).map((name) => ({ name })));
    if (method === 'POST' && path === '/labels') return json({ name: body.name }, 201);
    // Record PR of the deploy-adapter adapter (T2e3b): open a PR, write a status, merge with a head lock. The scenario shapes them:
    // repo (default o/r), newPull(body) -> fields merged into the new pull, newPullFiles (the files of the new PR), mergeStatus (a refusal), statusStatus (a refused status).
    if (method === 'POST' && path === '/pulls') {
      const n = (sc.nextPull ??= 501);
      sc.nextPull += 1;
      const pull = { number: n, html_url: `https://github.com/${sc.repo ?? 'o/r'}/pull/${n}`, state: 'open', draft: false, merged: false, mergeable: true,
        head: { ref: body.head, sha: 'c'.repeat(40), repo: { full_name: sc.repo ?? 'o/r' } }, base: { ref: body.base, repo: { full_name: sc.repo ?? 'o/r' } }, ...(sc.newPull?.(body) ?? {}) };
      (sc.pulls ??= {})[n] = { pull, files: sc.newPullFiles ?? [] };
      return json({ number: n, html_url: pull.html_url }, 201);
    }
    if (method === 'POST' && (m = path.match(/^\/statuses\/([0-9a-f]{40})$/))) return sc.statusStatus ? json({ message: 'refused' }, sc.statusStatus) : json({ id: 1 }, 201);
    if (method === 'PUT' && (m = path.match(/^\/pulls\/(\d+)\/merge$/))) {
      const p = sc.pulls?.[m[1]]?.pull;
      if (!p) return json({ message: 'Not Found' }, 404);
      if (sc.mergeStatus) return json({ message: 'refused' }, sc.mergeStatus);
      if (body.sha !== p.head.sha) return json({ message: 'Head branch was modified' }, 409);
      p.merged = true; p.state = 'closed';
      return json({ merged: true, sha: 'd'.repeat(40) });
    }
    unexpected.push({ method, path });
    return json({ message: 'unexpected' }, 418);
  }
  return { fetchImpl, calls, unexpected };
}
