import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AGENT_CONNECTOR_FILE,
  AGENT_CONNECTOR_SHA256,
  agentConnectorDownload,
  createAgentPrompt
} from "../../../src/schematic/agent/agentPrompt";

const details = {
  site: "https://www.analog-life.com/tools/schematic/",
  projectId: "project-1",
  sheetId: "top",
  code: "a".repeat(32) + "." + "b".repeat(32)
};

function context(prompt: string) {
  return JSON.parse(prompt.slice(prompt.lastIndexOf("\n{")));
}

describe("Agent connector bootstrap prompt", () => {
  it("provides the versioned download, integrity hash and local Node.js instructions in Chinese", () => {
    const prompt = createAgentPrompt(details, "zh");
    expect(context(prompt).connector).toEqual({
      download: "https://www.analog-life.com/tools/schematic/agent/connector-1.1.0.mjs",
      sha256: AGENT_CONNECTOR_SHA256,
      node: ">=22.13.0"
    });
    expect(prompt).toContain("不要执行 npm install 或构建");
    expect(prompt).toContain("远程或隔离环境不要尝试");
    expect(prompt).toContain("停止由你启动的连接器进程");
  });

  it("provides equivalent English instructions and supports a site URL without a trailing slash", () => {
    const prompt = createAgentPrompt({ ...details, site: details.site.slice(0, -1) }, "en");
    expect(context(prompt).connector.download).toBe(details.site + "agent/" + AGENT_CONNECTOR_FILE);
    expect(prompt).toContain("do not run npm install or a build");
    expect(prompt).toContain("same computer as the browser");
    expect(prompt).toContain("stop the connector process if you started it");
  });

  it("keeps the published integrity hash tied to the canonical connector source", () => {
    const source = readFileSync(new URL("../../../../../tools/schematic-agent/connector.mjs", import.meta.url));
    expect(createHash("sha256").update(source).digest("hex")).toBe(AGENT_CONNECTOR_SHA256);
    expect(agentConnectorDownload(details.site)).toBe(context(createAgentPrompt(details, "zh")).connector.download);
  });
});
