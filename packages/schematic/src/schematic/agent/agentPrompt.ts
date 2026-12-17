export const AGENT_ENDPOINT = "http://127.0.0.1:43765/agent";
export const AGENT_CONNECTOR_FILE = "connector-1.1.1.mjs";
export const AGENT_CONNECTOR_SHA256 = "23e199a4c62dc51c04deac91b8b0d2322bea4ad162d29218c1ed5c01c9d37403";

interface PairingDetails {
  site: string;
  projectId: string;
  sheetId: string;
  code: string;
}

export function agentConnectorDownload(site: string) {
  const base = new URL(site);
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  return new URL(`agent/${AGENT_CONNECTOR_FILE}`, base).href;
}

export function createAgentPrompt(details: PairingDetails, language: "en" | "zh") {
  const connector = {
    download: agentConnectorDownload(details.site),
    sha256: AGENT_CONNECTOR_SHA256,
    node: ">=22.13.0"
  };
  const context = JSON.stringify({ apiVersion: "1.0", ...details, connector }, null, 2);
  const pair = JSON.stringify({ method: "pair", code: details.code });
  return language === "zh" ? [
    "请通过本机 Schematic Agent 连接器协助我编辑电路。",
    `如果连接器已经在运行，直接配对，不要重复启动。如果 ${AGENT_ENDPOINT} 无法连接，且你是与浏览器位于同一台电脑上的本机 Agent，并具有终端和进程权限，请自动启动连接器；远程或隔离环境不要尝试，改为请用户手动启动。`,
    `自动启动时，仅从 ${connector.download} 通过 HTTPS GET 下载 ${AGENT_CONNECTOR_FILE} 到本次任务的临时目录，核对 SHA-256 为 ${AGENT_CONNECTOR_SHA256}。需要 Node.js >=22.13.0，不要执行 npm install 或构建。用 node 运行下载的文件并保持进程，随后再配对。除这一次指定地址的下载外，不要访问其他外部服务。`,
    `连接器就绪后，仅向 ${AGENT_ENDPOINT} 发送 JSON POST 请求。先发送 ${pair}，取得本次会话的 token。配对码15 分钟内仅可使用一次；过期时请用户重新生成，不要重复使用旧码。`,
    '发送 {"method":"snapshot","token":"<token>"}；每次修改前重新读取 revision，按照快照中的引脚坐标和网络规划。',
    '提交 {"method":"transact","token":"<token>","transaction":{"apiVersion":"1.0","requestId":"<unique-id>","baseRevision":0,"operations":[]}}。用读取的修订号替换 0；每次只提交一个事务。可先加 "dryRun":true 查看差异，用新的 requestId 正式提交。',
    "支持 add-component、add-wire、add-net-label、set-values、add-sheet、add-sheet-instance、set-port、remove-port。快照返回动作字段说明。",
    "遇到 REVISION_CONFLICT 时重新读取并调整计划。只使用这些接口，避免接触浏览器存储、其他文件或外部服务。结束时发送 disconnect，并停止由你启动的连接器进程。",
    "", context
  ].join("\n") : [
    "Help me edit this schematic through the local Schematic Agent connector.",
    `If the connector is already running, pair without starting another instance. If ${AGENT_ENDPOINT} is unreachable and you are a local Agent on the same computer as the browser, with terminal and process permissions, start it automatically. Do not attempt this from a remote or isolated environment; ask the user to start the connector instead.`,
    `For automatic startup, use one HTTPS GET to download ${AGENT_CONNECTOR_FILE} only from ${connector.download} into this task's temporary directory. Verify SHA-256 ${AGENT_CONNECTOR_SHA256}. Node.js >=22.13.0 is required; do not run npm install or a build. Start the downloaded file with node and keep that process running before pairing. Make no other external requests.`,
    `Once the connector is ready, send JSON POST requests only to ${AGENT_ENDPOINT}. Start with ${pair} and keep the returned session token in memory. The pairing code is single-use and expires in 15 minutes. If it expires, ask the user to generate a new code instead of retrying the old one.`,
    'Read {"method":"snapshot","token":"<token>"} before every write. Plan from the latest revision, pin coordinates and named networks.',
    'Send {"method":"transact","token":"<token>","transaction":{"apiVersion":"1.0","requestId":"<unique-id>","baseRevision":0,"operations":[]}}. Replace 0 with the latest revision and submit one transaction per request. Use "dryRun":true to preview and a new requestId to apply.',
    "The snapshot describes the action fields for add-component, add-wire, add-net-label, set-values, add-sheet, add-sheet-instance, set-port and remove-port.",
    "If the page returns REVISION_CONFLICT, read the latest snapshot and replan. Use only these APIs. Keep circuit data away from browser storage, other files and external services. Send disconnect when finished and stop the connector process if you started it.",
    "", context
  ].join("\n");
}
