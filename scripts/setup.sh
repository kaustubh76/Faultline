#!/usr/bin/env bash
# One-shot setup on the free Codegeist demo site (Jira, Confluence, JSM, Rovo Enterprise).
# Prereqs: Node 20+, an Atlassian API token (https://id.atlassian.com/manage-profile/security/api-tokens).
set -euo pipefail
cd "$(dirname "$0")/.."

command -v forge >/dev/null || npm install -g @forge/cli
npm install
npm test
npm run build                                        # bundles the space page (Custom UI)

forge whoami >/dev/null 2>&1 || forge login          # email + API token
forge site provision                                 # creates or shows your demo site (90 days)

if grep -q "app/00000000-0000-0000-0000-000000000000" manifest.yml; then
  forge register Faultline                            # writes the real app id into manifest.yml
fi
forge deploy --non-interactive -e development
forge install --demo-site --product jira --confirm-scopes --non-interactive \
  || forge install --demo-site --product jira --upgrade --confirm-scopes --non-interactive

cat <<MSG

Faultline is installed on your demo site.
Next:
  1. See what Faultline finds in the seeded demo data (read-only):
       ATLASSIAN_SITE=https://<your-demo-site>.atlassian.net ATLASSIAN_EMAIL=<you> ATLASSIAN_API_TOKEN=<token> \\
       node scripts/inspect-site.mjs
  2. If it says EMPTY or PARTIAL, seed the Northwind Pay scenario: see seed/seed.mjs.
  3. Turn on MCP tools: Atlassian Administration > Apps > Sites > <site> > Connected apps > Faultline.
  4. Claude Code: claude mcp add --transport http faultline https://mcp.atlassian.com/forge/<app-uuid>
     and copy skills/faultline into ~/.claude/skills/.
MSG
