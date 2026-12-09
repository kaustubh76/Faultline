/** Jira REST client over plain fetch + Basic auth: used by scripts and tests (no Forge runtime). */
export function fetchClient({ site, email, token }) {
  const auth = 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64');
  const call = async (path, init) => {
    const res = await fetch(site.replace(/\/$/, '') + path, {
      ...init,
      headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
    });
    if (res.status === 204) return {};
    if (!res.ok) throw Object.assign(new Error(`Jira ${res.status} on ${path.split('?')[0]}`), { status: res.status });
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  };
  return {
    as: 'script',
    get: (path) => call(path),
    post: (path, body) => call(path, { method: 'POST', body: JSON.stringify(body) }),
  };
}
