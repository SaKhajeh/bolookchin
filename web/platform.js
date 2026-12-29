/* The page was first written for Claude's artifact services and calls window.claude.use(name).
   This file answers those calls with our own server, so index.html and admin.js need no other change. */
(() => {
  const fail = (code, status) => Object.assign(new Error(code), { code, status });
  const api = async (method, path, body) => {
    let r;
    const form = body instanceof FormData;
    try {
      r = await fetch('/api/' + path, {
        method, credentials: 'same-origin', cache: 'no-store',
        headers: { ...(method === 'GET' ? {} : { 'x-requested-with': 'block-house' }), ...(body && !form ? { 'content-type': 'application/json' } : {}) },
        body: form ? body : body && JSON.stringify(body),
      });
    } catch { throw fail('unavailable', 0); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw fail(j.code || 'unavailable', r.status);
    return j;
  };

  /* ---------- who is looking ---------- */
  let mePromise;
  const me = () => mePromise ??= api('GET', 'me').catch(e => { mePromise = null; throw e; });
  const user = { canEdit: async () => (await me()).admin, isOwner: async () => (await me()).admin, id: async () => (await me()).id };

  /* ---------- documents, read again whenever the server says something changed ---------- */
  const meta = { fromCache: false }, subs = new Set();
  const snap = (id, d) => ({ id, exists: !!d, data: () => d?.data, metadata: meta });
  let events;
  const listen = () => {
    if (events) return;
    let first = true;
    events = new EventSource('/api/events');
    events.onopen = () => { if (!first) subs.forEach(s => s.read()); first = false; };
    events.onmessage = m => { const e = JSON.parse(m.data); changed(e.collection, e.id); };
  };
  const changed = (c, id) => subs.forEach(s => { if (s.c === c && (!s.id || s.id === id)) s.read(); });
  const subscribe = (c, id, load, next, error) => {
    let timer, busy = false, again = false;
    const run = async () => {
      if (busy) { again = true; return; }
      busy = true;
      try { const v = await load(); if (subs.has(s)) next(v); } catch (e) { error ? error(e) : console.error(e); }
      busy = false;
      if (again) { again = false; s.read(); }
    };
    const s = { c, id, read() { clearTimeout(timer); timer = setTimeout(run, 40); } };
    subs.add(s); run(); listen();
    return () => { subs.delete(s); clearTimeout(timer); };
  };
  const url = (c, id) => 'db/' + c + (id ? '/' + encodeURIComponent(id) : '');
  const doc = path => {
    const [c, id] = path.split('/'), get = async () => snap(id, (await api('GET', url(c, id))).doc);
    const write = (method, v) => api(method, url(c, id), v).then(() => changed(c, id));
    return { id, get, set: v => write('PUT', v), update: v => write('PATCH', v), delete: () => write('DELETE'), onSnapshot: (next, error) => subscribe(c, id, get, next, error) };
  };
  const collection = c => {
    const get = async () => { const docs = (await api('GET', url(c))).map(d => snap(d.id, d)); return { docs, empty: !docs.length, size: docs.length, metadata: meta }; };
    return { get, onSnapshot: (next, error) => subscribe(c, null, get, next, error) };
  };

  /* ---------- pictures and downloads ---------- */
  const assets = {
    list: () => api('GET', 'assets'),
    upload: blob => { const f = new FormData(); f.append('file', blob, 'picture'); return api('POST', 'assets', f); },
    delete: id => api('DELETE', 'assets/' + id),
  };
  const downloads = {
    async save({ filename, data }) {
      const a = document.createElement('a'), u = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
      a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60_000);
    },
  };

  const all = { db: { doc, collection }, user, assets, downloads };
  window.claude = {
    use: async name => all[name] ?? null,
    logout: async () => { await api('POST', 'logout', {}); location.href = '/'; },
  };
})();
