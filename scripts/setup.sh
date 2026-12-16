#!/usr/bin/env bash
# Faultline setup on a Forge demo site (Jira, Confluence, JSM, Rovo).
#
#   ./scripts/setup.sh                 run every step
#   ./scripts/setup.sh deploy          start at a step (each step is safe to re-run)
#   ./scripts/setup.sh deps build      run a range of steps
#
# Steps: deps test build login site register lint deploy install
#
# Needs nvm with the Node version in .nvmrc, and an Atlassian API token
# (https://id.atlassian.com/manage-profile/security/api-tokens). You type the token into
# `forge login` in your own terminal; never put it in a file in this repo.
set -euo pipefail
cd "$(dirname "$0")/.."

STEPS=(deps test build login site register lint deploy install)

# --- Node: the version pinned in .nvmrc. The Forge CLI needs ^22.23.4, ^24.22.1 or >=26.12.1.
NVM_SH="${NVM_DIR:-$HOME/.nvm}/nvm.sh"
if [ -s "$NVM_SH" ]; then
  set +u                                   # nvm.sh is not written for `set -u`
  . "$NVM_SH"
  nvm use >/dev/null || { echo "Node $(cat .nvmrc) is not installed. Run: nvm install" >&2; exit 1; }
  set -u
fi
node -e '
  const [a, b, c] = process.versions.node.split(".").map(Number);
  const atLeast = (B, C) => b > B || (b === B && c >= C);
  const ok = (a === 22 && atLeast(23, 4)) || (a === 24 && atLeast(22, 1)) || (a === 26 && atLeast(12, 1)) || a > 26;
  if (!ok) {
    console.error(`Node ${process.versions.node} is too old for the Forge CLI. Install the version in .nvmrc with: nvm install`);
    process.exit(1);
  }
'

# --- Forge CLI: always the project's own copy. A bare `forge` may be Foundry (the Solidity tool).
FORGE=./node_modules/.bin/forge
check_forge() {
  local v
  v="$("$FORGE" --version 2>/dev/null | tail -1 || true)"
  if [[ ! "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "$FORGE is not the Atlassian Forge CLI (it printed: ${v:-nothing}). Run: npm install" >&2
    exit 1
  fi
  echo "Atlassian Forge CLI $v"
}

step_deps()     { npm install; check_forge; }
step_test()     { npm test; }
step_build()    { npm run build; }                     # bundles the space page (Custom UI)
step_login()    { "$FORGE" whoami >/dev/null 2>&1 || "$FORGE" login; }
step_site()     { "$FORGE" site provision; }           # creates or shows your demo site (90 days)
step_register() {
  if grep -q "app/00000000-0000-0000-0000-000000000000" manifest.yml; then
    # Every new Forge app belongs to a Developer Space; `register` fails without one.
    if [ "$("$FORGE" developer-spaces list --json 2>/dev/null | tr -d '[:space:]')" = "[]" ]; then
      echo "You are not in a Developer Space yet. Create one, then re-run this step:" >&2
      echo "  npm run forge -- developer-spaces create   (or: developer.atlassian.com > Developer console)" >&2
      exit 1
    fi
    "$FORGE" register Faultline                        # pick your Developer Space; writes the real app id into manifest.yml
  else
    echo "Already registered: $(grep -o 'ari:cloud:ecosystem::app/[0-9a-f-]*' manifest.yml)"
  fi
}
step_lint()     { "$FORGE" lint; }
step_deploy()   { "$FORGE" deploy --non-interactive -e development; }
step_install()  {                                       # the CLI needs -e in non-interactive mode
  "$FORGE" install --demo-site --product jira --confirm-scopes -e development --non-interactive \
    || "$FORGE" install --demo-site --product jira --upgrade --confirm-scopes -e development --non-interactive
}

index_of() {
  local i
  for i in "${!STEPS[@]}"; do [ "${STEPS[$i]}" = "$1" ] && { echo "$i"; return; }; done
  echo "Unknown step '$1'. Steps: ${STEPS[*]}" >&2
  exit 1
}

from="$(index_of "${1:-${STEPS[0]}}")"
to="$(index_of "${2:-${STEPS[${#STEPS[@]}-1]}}")"
for ((i = from; i <= to; i++)); do
  echo; echo "==> ${STEPS[$i]}"
  [ "${STEPS[$i]}" = deps ] || [ -x "$FORGE" ] || { echo "Run the deps step first: ./scripts/setup.sh deps" >&2; exit 1; }
  "step_${STEPS[$i]}"
done

[ "$to" -eq $((${#STEPS[@]} - 1)) ] || exit 0
APP_UUID="$(sed -n 's/.*ari:cloud:ecosystem::app\/\([0-9a-f-]\{36\}\).*/\1/p' manifest.yml | head -1)"
cat <<'MSG'

Faultline is installed on your demo site.
Next:
  1. See what Faultline finds in the seeded demo data (read-only):
       ATLASSIAN_SITE=https://<your-demo-site>.atlassian.net ATLASSIAN_EMAIL=<you> ATLASSIAN_API_TOKEN=<token> \
       npm run inspect
  2. If it says EMPTY or PARTIAL, seed the Northwind Pay scenario: see seed/seed.mjs.
  3. Turn on MCP tools: Atlassian Administration > Apps > Sites > <site> > Connected apps > Faultline.
MSG
echo "  4. Claude Code: claude mcp add --transport http faultline https://mcp.atlassian.com/forge/${APP_UUID}"
echo "     then claude mcp login faultline, and copy skills/faultline into ~/.claude/skills/."
echo "Any other Forge command: npm run forge -- <command>   (never a bare \`forge\`; it may be Foundry)"
