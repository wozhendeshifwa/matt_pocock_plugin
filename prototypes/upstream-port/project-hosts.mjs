import { fork } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

class WorkerExit extends Error {}

// Only repeat pure queries. In particular, setupLayout can also be a write.
function repeatable(method, payload) {
  if (method === '__deck_tool_call__')
    return ['deck_context','deck_issue_get','deck_issue_list','deck_map_snapshot'].includes(payload?.name);
  return ['cwd','snapshot','portSnapshotCache','mapTickets','issuesPage','issueDetail',
    'issueComments','gateStats','registry','selection','gitStatus','gitLog','gitDiff'].includes(method);
}

export function createProjectHosts(baseDirectory, spawnWorker = fork) {
  let disposed = false;
  const hosts = new Map();
  let sequence = 0;
  async function start(cwd, forget) {
    const directory = path.join(baseDirectory, createHash("sha256").update(cwd).digest("hex"));
    await mkdir(directory, { recursive: true });
    const child = spawnWorker(new URL("project-worker.mjs", import.meta.url), [cwd], {
      cwd: directory, execArgv: [], windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    child.stderr.resume();
    const pending = new Map();
    let failure;
    const fail = error => {
      if (failure) return;
      failure = error;
      forget();
      for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
      pending.clear();
    };
    child.on("error", fail);
    child.on("exit", () => fail(new WorkerExit("项目数据进程已退出。写操作结果未知，请先核对原记录。")));
    child.on("message", reply => {
      const entry = pending.get(reply.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(reply.id);
      if (reply.error) entry.reject(new Error(reply.error));
      else entry.resolve(reply.result);
    });
    return {
      call(method, payload) {
        return new Promise((resolve, reject) => {
          if (failure || disposed) return reject(failure ?? new Error('项目服务已关闭。'));
          const id = ++sequence;
          const timeout = /^(git(?:Commit|Pull|Fetch|Push)|initPublish|retryPush)$/.test(method) ? 300000 : 55000;
          const timer = setTimeout(() => { pending.delete(id); reject(new Error("项目数据请求超时。")); }, timeout);
          pending.set(id, { resolve, reject, timer });
          child.send({ id, method, payload }, error => { if (error) fail(error); });
        });
      },
      dispose() { child.kill(); },
    };
  }
  return {
    async call(cwd, method, payload) {
      for (let attempt = 0; ; attempt++) {
        if (disposed) throw new Error('项目服务已关闭。');
        if (!hosts.has(cwd)) {
          // A delayed exit from the old generation must not evict its successor.
          const forget = () => { if (hosts.get(cwd) === generation) hosts.delete(cwd); };
          const generation = start(cwd, forget).catch(error => { forget(); throw error; });
          hosts.set(cwd, generation);
        }
        try {
          return await (await hosts.get(cwd)).call(method, payload);
        } catch (error) {
          if (disposed || attempt || !(error instanceof WorkerExit) || !repeatable(method, payload)) throw error;
        }
      }
    },
    async dispose() {
      disposed = true;
      for (const host of hosts.values()) { try { (await host).dispose(); } catch {} }
    },
  };
}
