// How a person connects their coding agent to onlay: the plugin install lines
// and the MCP address. One source for every place that shows them (the landing
// page's step 2, the `/install` page, the web app's Settings → Agent).

/** The commands that install the onlay plugin (or skill), per agent. */
export const AGENT_SETUP_LINES = {
  claude: "claude plugin marketplace add malhashemi/onlay\nclaude plugin install onlay@onlay",
  codex: "codex plugin marketplace add malhashemi/onlay\ncodex plugin add onlay@onlay",
  others: "npx skills add malhashemi/onlay --skill onlay",
} as const;

/** The MCP server's address for a deployment's service origin. */
export function agentMcpUrl(origin: string): string {
  return `${origin.replace(/\/+$/, "")}/mcp`;
}

/** An MCP client config naming that server. */
export function agentMcpConfig(origin: string): string {
  return JSON.stringify(
    { mcpServers: { onlay: { type: "http", url: agentMcpUrl(origin) } } },
    null,
    2,
  );
}
