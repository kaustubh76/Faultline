/** The "Use Faultline with your coding agent" card: the MCP endpoint for this app. Pure. */
export const APP_UUID = 'bc746c7d-ea02-4923-90db-b8e49ec83118'; // must match manifest.yml (tested)
export const MCP_URL = `https://mcp.atlassian.com/forge/${APP_UUID}`;
export const MCP_COMMAND = `claude mcp add --transport http faultline ${MCP_URL}`;
export const SKILL_PATH = '~/.claude/skills/faultline/SKILL.md';
