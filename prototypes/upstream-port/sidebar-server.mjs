import { createInterface } from "node:readline";
import { readFile, writeFile, rename, mkdir, realpath, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { createProjectHosts } from "./project-hosts.mjs";
import { summarizeHostContext } from "./host-context.mjs";
import { resolveSessionProject } from "./session-project.mjs";
import { rpcManifest, WRITE_ENDPOINTS } from "./rpc-endpoints.mjs";
import { ENABLED_WRITE_ENDPOINTS } from "./write-policy.mjs";
import { createDeckToolsForHost } from "../../vendor/mattskills-1.8.0-rc.7/lib/platform/deckToolsAssembly.js";

import { pressureTools, pressureRoot, pressureAction, codexPressure, requireBusiness } from './pressure-tools.mjs';
import { promptTool, getPrompt } from './prompt-tool.mjs';
import { sandboxTools, dispatchSandbox } from '../sandbox-tasks/adapter.mjs';
import { repositoryBinding, verifyProjectDirectory } from '../../shared/mattskillsdeck/v4/workspace.mjs';
import { boundFactoryOperation } from '../../shared/mattskillsdeck/v4/host.mjs';

// Leave space for the JSON-RPC envelope under Codex's 16 MiB line limit.
export function encodeFactory(value) {
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) < 12 * 1024 * 1024) return value;
  const factoryGzip = gzipSync(json, { level: 1 }).toString('base64');
  if (factoryGzip.length >= 15 * 1024 * 1024) {
    throw new Error('工厂记录压缩后仍超过传输限制。请核对当前修订，避免重复提交。');
  }
  return { factoryGzip };
}

const factoryTools = [false, true].map(write => ({
  name: write ? 'deck_factory_write' : 'deck_factory_read',
  description: write ? 'Update only this project’s local factory plan and materials.' : 'Read this project’s local factory runs.',
  inputSchema: {
    type: 'object', additionalProperties: false,
    required: write ? ['expectedThreadId', 'command', 'expectedBinding'] : ['expectedThreadId'],
    properties: { expectedThreadId: { type: 'string' }, expectedBinding: {type:'string'}, ...(write ? { command: { type: 'object' } } : { revisionOnly: { type: 'boolean' }, verifyTarget: {type:'string'}, knowledge: {type:'string', enum:['documents','changes','reviews']} }) },
  },
  annotations: { readOnlyHint: !write, destructiveHint: false, openWorldHint: false },
  _meta: { ui: { visibility: ['app'] } },
}));

// The service owns no project. Each sidebar instance resolves its project per
// request from the host-provided thread identity, so the data root is keyed by
// this adapter checkout rather than by a startup workspace path.
export async function createSidebarServer({ resolveProject = resolveSessionProject, dataDirectory, changeDirectory = true, createHosts = createProjectHosts } = {}) {
const adapterRoot = await realpath(fileURLToPath(new URL("../../", import.meta.url)));
const key = createHash("sha256").update(adapterRoot.toLowerCase()).digest("hex").slice(0, 16);
const dataRoot = dataDirectory ? dataDirectory.replace(/[\\/]*$/, "/") : fileURLToPath(new URL("../../.scratch/upstream-sidebar/" + key + "/", import.meta.url));
await mkdir(dataRoot, { recursive: true });
if (changeDirectory) process.chdir(dataRoot);
const hostContextPath = dataRoot + "host-context-captures.json";
let hostContextWrite = Promise.resolve();
const mimeType = "text/html;profile=mcp-app";
// Only the explicit Copy actions need clipboard writing; no read permission.
const resourceMeta = { ui: { permissions: { clipboardWrite: {} } } };
const [themeCss, ...scripts] = await Promise.all(["theme.css", "dist/client.js", "sidebar-bridge.js"].map(name => readFile(new URL(name, import.meta.url), "utf8")));
// Host-side resource caches must not reuse an older client after deployment.
const resourceRevision = createHash('sha256').update([themeCss, ...scripts, JSON.stringify(resourceMeta)].join('\n')).digest('hex').slice(0,16);
const uri = 'ui://deck-sidebar/board-' + resourceRevision + '.html';
// Codex can restore an existing tab using the URI from the last installed
// compatibility release. Serve the current page there, but advertise only uri.
// A thread can still own an older stdio process after Desktop has refreshed
// the global tool catalog. Every supported server resolves this entry to its
// own client. Keep the content-addressed resource for discovery and restores.
const entryUri='ui://deck-sidebar/board.html'
const uris = new Set([
  ...['dd872922b22bd128','8ea18f726b1e29df','b22b53e5eaa42dc8','05ad9e2e62cd6957',
    'bbec28f1d2bec6e9','530b8d7e425c412f','89e43649fb7eaa8b','c9ec5e2e5e03c74f',
    'd86c8da88503337f','52b144dd12202527'].map(id=>'ui://deck-sidebar/board-'+id+'.html'),
  'ui://deck-sidebar/board-919cbcdd231cb11a.html',
  'ui://deck-sidebar/board-b4fa8a9644d92b32.html',
  'ui://deck-sidebar/board-322bd9aa5ce35900.html', // V6 761e3739aadf
  'ui://deck-sidebar/board-21f61bb3dcfdae54.html', // V6 4acb55a8a709
  'ui://deck-sidebar/board-2fd29c701eec51b7.html', // V6 28358aa96efb
  'ui://deck-sidebar/board-05e5c4d1b9182371.html',
  'ui://deck-sidebar/board-378f97cda39f4f96.html', 'ui://deck-sidebar/board-5f64e54d625a4016.html',
  uri,
  'ui://deck-sidebar/board-306acbfff9c3076c.html',
  'ui://deck-sidebar/board-507a2537a143458a.html',
  'ui://deck-sidebar/board-756159eba400a43d.html',
  'ui://deck-sidebar/board-77768bebeba9d337.html',
  entryUri,
  'ui://deck-sidebar/board-v3.html',
  'ui://deck-sidebar/board-v4.html',
]);
const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="media-src blob:"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>MattSkillsDeck</title><style>' +
  themeCss.replace(/<\/style/gi, '<\\/style') + '</style></head><body><main id="root"></main>' +
  // The write-method list is injected by the server so the bridge never keeps a
  // second copy of rpc-endpoints.mjs and read/write routing cannot drift.
  '<script>window.__DECK_WRITE_METHODS__=' + JSON.stringify([...WRITE_ENDPOINTS].sort()) + ';' +
  'window.__DECK_WRITE_SURFACE__=' + JSON.stringify([...ENABLED_WRITE_ENDPOINTS]) + ';</script>' +
  scripts.map(script => '<script>' + script.replace(/<\/script/gi, '<\\/script') + '</script>').join('') + '</body></html>';
async function persistHostContextCapture(capture) {
  const serialized = JSON.stringify(capture);
  if (serialized.length > 100000) throw new Error("Host context capture is too large");
  hostContextWrite = hostContextWrite.then(async () => {
    let current = { captures: [] };
    try { current = JSON.parse(await readFile(hostContextPath, "utf8")); } catch {}
    if (!current || !Array.isArray(current.captures)) current = { captures: [] };
    const signature = JSON.stringify({ source: capture.source, keys: capture.keys, candidates: capture.candidates });
    current.captures = current.captures
      .filter(item => JSON.stringify({ source: item.source, keys: item.keys, candidates: item.candidates }) !== signature)
      .concat(capture)
      .slice(-40);
    const temporary = `${hostContextPath}.tmp-${process.pid}`;
    try {
      await writeFile(temporary, JSON.stringify(current, null, 2), "utf8");
      await rename(temporary, hostContextPath);
      return true;
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }).catch(error => {
    // Diagnostics are optional. A failed write must not poison this queue or
    // reject the resource/data request that triggered the capture.
    process.stderr.write(`Host-context capture skipped (${error.code ?? "write-failed"}).\n`);
    return false;
  });
  return hostContextWrite;
}
const projectHosts = createHosts(dataRoot + "projects");
const deckToolDefinitions = createDeckToolsForHost({}).definitions;
function projectKey(project) {
  if (!project.projectRoot) throw new Error("此聊天不属于 Codex 项目，侧栏不会读取或派发上一个项目的数据。");
  return project.projectRoot;
}
async function handle(request) {
  if (request.method === "resources/read" ||
      request.method === "tools/call") {
    await persistHostContextCapture(summarizeHostContext(`mcp/${request.method}/${request.params?.name ?? "resource"}`, {
      metadata: request.params?._meta ?? null,
    }));
  }
  switch (request.method) {
    case "initialize": return { protocolVersion: request.params.protocolVersion, capabilities: { tools: {}, resources: {} }, serverInfo: { name: "deck-sidebar-probe", version: "2.0.0-local.1" } };
    case "ping": return {};
    case "tools/list": return { tools: [
      ...sandboxTools,
      ...factoryTools,
      ...pressureTools,
      promptTool,
      { name: "deck_current_project", description: "Resolve this UI request's host-provided thread identity to its local project.", inputSchema: { type: "object", additionalProperties: false }, annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ["app"] } } },
      { name: "open_deck_sidebar_probe", title: "MattSkillsDeck", description: "Open the original MattSkills sidebar. Each panel follows the active chat's project when the host supplies a trustworthy thread identity.", inputSchema: { type: "object", additionalProperties: false }, annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: entryUri }, "openai/ui": { entrypoints: [{ type: "thread" }] } } },
      { name: "deck_upstream_read", description: "Read original MattSkills plugin data through the Codex adapter.", inputSchema: { type: "object", required: ["method"], additionalProperties: false, properties: { method: { type: "string" }, payload: { type: "object" } } }, annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ["app"] } } },
      { name: "deck_upstream_write", description: "Run one allowlisted write for this chat's project. Issues, settings and Git retain their confirmation rules; Git push and publication require tool approval. skill.prepare automatically maintains only the trusted bound plugin skill library under the previously authorized maintenance policy, without per-update confirmation; RPC input cannot choose its source or target.", inputSchema: { type: "object", required: ["method"], additionalProperties: false, properties: { method: { type: "string" }, payload: { type: "object" } } }, annotations: { readOnlyHint: false, destructiveHint: true }, _meta: { ui: { visibility: ["app"] } } },
      { name: "deck_rpc_manifest", description: "Return the read/write upstream RPC endpoint manifest used by this port.", inputSchema: { type: "object", additionalProperties: false }, annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ["app"] } } },
      { name: "deck_host_context_probe", description: "Record sanitized Codex MCP host-context fields for project-follow diagnostics.", inputSchema: { type: "object", required: ["capture"], additionalProperties: false, properties: { capture: { type: "object" } } }, annotations: { readOnlyHint: false }, _meta: { ui: { visibility: ["app"] } } },
      ...deckToolDefinitions.map(definition => ({
        name: definition.name,
        title: definition.name,
        description: definition.description,
        inputSchema: definition.parameters,
        annotations: { readOnlyHint: ["deck_context", "deck_issue_get", "deck_map_snapshot", "deck_issue_list"].includes(definition.name) },
        _meta: { ui: { visibility: ["model"] } },
      })),
    ] };
    case "resources/list": return { resources: [{ uri, name: "MattSkillsDeck", mimeType }] };
    case "resources/templates/list": return { resourceTemplates: [] };
    case "resources/read":
      if (!uris.has(request.params.uri)) throw new Error("Sidebar resource not found");
      return { contents: [{ uri: request.params.uri, mimeType, text: html, _meta: resourceMeta }] };
    case "tools/call": {
      if (pressureTools.some(tool => tool.name === request.params.name)) {
        try {
          const project = await resolveProject(request.params._meta);
          const value = await pressureAction(request.params.name, pressureRoot(request.params.name,project), project.threadId, request.params.arguments);
          return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
        } catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
      }
      const factoryTool = factoryTools.find(tool => tool.name === request.params.name);
      if (factoryTool) {
        try {
          const project = await resolveProject(request.params._meta);
          const args = request.params.arguments || {};
          if (!project?.threadId || args.expectedThreadId !== project.threadId) throw new Error('聊天已切换，请重新打开工厂。');
          if (Object.keys(args).some(key => !Object.hasOwn(factoryTool.inputSchema.properties, key))) {
            throw new Error('Unexpected factory argument');
          }
          if (factoryTool.name === 'deck_factory_write' && args.command?.op !== 'pause') {
            await requireBusiness(projectKey(project), project.threadId);
          }
          const verifyHost = async () => {
            if (!project.projectId) throw new Error('项目目录身份不完整。');
            await verifyProjectDirectory(projectKey(project), project.cwd);
            const active = await resolveProject(request.params._meta);
            if (['threadId','cwd','projectRoot','projectId'].some(k => active?.[k] !== project[k])) {
              throw new Error('聊天、目录或项目已切换，请核对工厂记录。');
            }
          };
          const value = await boundFactoryOperation(projectKey(project), factoryTool.name === 'deck_factory_write', args, verifyHost);
          if (factoryTool.name === 'deck_factory_read' && !args.revisionOnly && args.knowledge === undefined) {
            value.contextPressure = await codexPressure(projectKey(project), project.threadId);
          }
          return { content: [{ type: 'text', text: 'Factory revision ' + value.revision }], structuredContent: encodeFactory(value) };
        } catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
      }
      if (sandboxTools.some(tool => tool.name === request.params.name)) {
        try {
          const project = await resolveProject(request.params._meta);
          if (!sandboxTools.find(t => t.name === request.params.name)?.annotations?.readOnlyHint) {
            await requireBusiness(projectKey(project), project.threadId);
          }
          const value = await dispatchSandbox(request.params.name, request.params.arguments ?? {}, project);
          return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
        } catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
      }
      if (request.params.name === "deck_current_project") {
        try {
          const project = await resolveProject(request.params._meta);
          const repo = project?.projectRoot ? await repositoryBinding(project.projectRoot, true).catch(() => null) : null;
          const identity = { ...project, repo };
          return { content: [{ type: 'text', text: JSON.stringify(identity) }], structuredContent: identity };
        } catch (error) {
          return { isError: true, content: [{ type: "text", text: error.message }] };
        }
      }
      if (request.params.name === "open_deck_sidebar_probe") return { content: [{ type: "text", text: "Original MattSkills sidebar" }] };
      const deckTool = deckToolDefinitions.find(tool => tool.name === request.params.name);
      if (deckTool || request.params.name === promptTool.name) {
        try {
          const project = await resolveProject(request.params._meta);
          const cwd = projectKey(project);
          if (deckTool && !['deck_context', 'deck_issue_get', 'deck_issue_list', 'deck_map_snapshot'].includes(deckTool.name)) {
            await requireBusiness(cwd, project.threadId);
          }
          const callDeck = (name, args) => projectHosts.call(cwd, "__deck_tool_call__", {
            name,
            arguments: args,
            context: { cwd, sessionId: project.threadId },
          });
          const result = deckTool
            ? await callDeck(deckTool.name, request.params.arguments ?? {})
            : await getPrompt(request.params.arguments, cwd, args => callDeck("deck_issue_get", args));
          return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
        } catch (error) {
          return { isError: true, content: [{ type: "text", text: error.message }] };
        }
      }
      if (request.params.name === "deck_rpc_manifest") {
        const manifest = rpcManifest();
        return { content: [{ type: "text", text: JSON.stringify(manifest) }], structuredContent: manifest };
      }
      if (request.params.name === "deck_host_context_probe") {
        const capture = request.params.arguments?.capture;
        if (!capture || typeof capture !== "object" || Array.isArray(capture)) throw new Error("Invalid host context capture");
        const stored = await persistHostContextCapture(capture);
        return { content: [{ type: "text", text: stored ? "Host context captured" : "Host context capture unavailable" }], structuredContent: { stored } };
      }
      const upstreamTool = request.params.name;
      if (upstreamTool !== "deck_upstream_read" && upstreamTool !== "deck_upstream_write") throw new Error("Unknown tool");
      try {
        const project = await resolveProject(request.params._meta);
        const cwd = projectKey(project);
        const { method, payload } = request.params.arguments ?? {};
        // The two tools exist so the host can tell reads from writes. A write
        // arriving on the read tool is a routing bug, not something to run: fail
        // closed instead of silently writing through a readOnlyHint tool.
        const writeMethod = WRITE_ENDPOINTS.has(method) || (method === "setupLayout" && payload?.layout != null);
        if (upstreamTool === "deck_upstream_read" && writeMethod) {
          throw new Error("Write endpoint must be routed through deck_upstream_write: " + method);
        }
        if (upstreamTool === "deck_upstream_write" && !writeMethod) {
          throw new Error("Endpoint is not a write and must use deck_upstream_read: " + method);
        }
        if (payload?.expectedThreadId !== project.threadId) throw new Error("聊天已切换，请等待项目重新加载。");
        if (writeMethod && method !== 'cancelNewSessionWatcher') await requireBusiness(cwd, project.threadId);
        const scopedPayload = ["namingPlan", "cancelNewSessionWatcher"].includes(method)
          ? { ...payload, sessionId: project.threadId }
          : payload;
        const result = await projectHosts.call(cwd, method, scopedPayload);
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
      } catch (error) {
        return { isError: true, content: [{ type: "text", text: error.message }] };
      }
    }
    default: throw new Error("Unsupported request");
  }
}
return { handle, dispose: () => projectHosts.dispose() };
}

// Importing the core for an HTTP transport must not start the stdio loop.
if (process.argv[1] && await realpath(process.argv[1]) === await realpath(fileURLToPath(import.meta.url))) {
const server = await createSidebarServer();
const pending = new Set();
for await (const line of createInterface({ input: process.stdin })) {
  let request;
  try { request = JSON.parse(line); } catch { continue; }
  if (request.id === undefined) continue;
  const work = (async () => {
    let response;
    try { response = { result: await server.handle(request) }; }
    catch (error) { response = { error: { code: -32603, message: error.message } }; }
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...response }) + "\n");
  })();
  pending.add(work);
  work.finally(() => pending.delete(work));
}
await Promise.allSettled(pending);
await server.dispose();
process.exit(0);
}
