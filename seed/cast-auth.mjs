/**
 * Where a cast account's API token works. A plain API token works at the site
 * (https://<site>.atlassian.net). A token "with scopes" works only through Atlassian's gateway
 * (https://api.atlassian.com/ex/jira/<cloudId>) and gets a 401 at the site. Each account is
 * tried at the site first, then through the gateway, so either kind works.
 *
 * Returns { base, kind, me } when the token signs in, or { status } when it does not.
 */
export const GATEWAY = 'https://api.atlassian.com/ex/jira';

export async function pickBase(site, authorization, fetchImpl = fetch) {
  const myself = (base) => fetchImpl(`${base}/rest/api/3/myself`, { headers: { Authorization: authorization, Accept: 'application/json' } });
  const atSite = await myself(site);
  if (atSite.ok) return { base: site, kind: 'plain', me: await atSite.json() };
  // Only an Atlassian cloud site has a gateway (the tests' mock Jira does not).
  if (atSite.status !== 401 || !/\.atlassian\.net$/.test(new URL(site).host)) return { status: atSite.status };
  const tenant = await fetchImpl(`${site}/_edge/tenant_info`).catch(() => null);
  const cloudId = tenant?.ok ? (await tenant.json()).cloudId : null;
  if (!cloudId) return { status: atSite.status };
  const base = `${GATEWAY}/${cloudId}`;
  const viaGateway = await myself(base);
  if (viaGateway.ok) return { base, kind: 'scoped', me: await viaGateway.json() };
  return { status: viaGateway.status };
}
