// How a person connects their agent: one source for the landing page, the
// `/install` page and the web app's Settings → Agent. The lines name the
// plugin the marketplaces actually list.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { AGENT_SETUP_LINES, agentMcpConfig, agentMcpUrl } from "./agent-setup";

const ROOT = path.join(import.meta.dir, "../../..");
// biome-ignore lint/suspicious/noExplicitAny: manifests are read loosely
const json = (file: string): any => JSON.parse(readFileSync(path.join(ROOT, file), "utf8"));

describe("connecting an agent", () => {
  test("the plugin lines install the plugin the marketplaces list", () => {
    const market = json(".claude-plugin/marketplace.json").name;
    const plugin = json("plugin/plugin.json").name;
    expect<string>(AGENT_SETUP_LINES.claude).toBe(
      `claude plugin marketplace add malhashemi/onlay\nclaude plugin install ${plugin}@${market}`,
    );
    expect<string>(AGENT_SETUP_LINES.codex).toBe(
      `codex plugin marketplace add malhashemi/onlay\ncodex plugin add ${plugin}@${json(".agents/plugins/marketplace.json").name}`,
    );
    expect<string>(AGENT_SETUP_LINES.others).toBe(
      `npx skills add malhashemi/onlay --skill ${plugin}`,
    );
  });

  test("the MCP address and config name <origin>/mcp, with or without a trailing slash", () => {
    expect(agentMcpUrl("https://app.onlay.dev")).toBe("https://app.onlay.dev/mcp");
    expect(agentMcpUrl("https://app.onlay.dev/")).toBe("https://app.onlay.dev/mcp");
    expect(JSON.parse(agentMcpConfig("http://localhost:8787"))).toEqual({
      mcpServers: { onlay: { type: "http", url: "http://localhost:8787/mcp" } },
    });
  });
});
