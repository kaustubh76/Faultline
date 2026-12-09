/**
 * Jira REST client for the space page (Custom UI). `requestJira` from @forge/bridge runs as the
 * person viewing the page, so everything read through it is limited to what they can see.
 * Same { get, post } shape as src/data/client.js and src/data/fetch-client.js, so collect() and
 * the engine run unchanged in the browser.
 *
 * `requestJira` is passed in (not imported) so this file runs in Node tests without the bridge.
 * `onCall(path, status, ms)` is optional: the Day-1 probe uses it to count requests.
 */
export function bridgeJiraClient(requestJira, { onCall } = {}) {
  const call = async (path, init) => {
    const started = Date.now();
    const res = await requestJira(path, {
      ...init,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    });
    onCall?.(path, res.status, Date.now() - started);
    if (res.status === 204) return {};
    if (!res.ok) throw Object.assign(new Error(`Jira ${res.status} on ${path.split('?')[0]}`), { status: res.status });
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  };
  return {
    as: 'user',
    get: (path) => call(path),
    post: (path, body) => call(path, { method: 'POST', body: JSON.stringify(body) }),
  };
}
