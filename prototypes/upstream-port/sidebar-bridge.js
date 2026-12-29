(async function () {
  const root = document.documentElement;
  let colorScheme;
  try { colorScheme = window.matchMedia?.("(prefers-color-scheme: dark)"); } catch { /* System theme is optional. */ }
  let hostTheme = null;
  let appliedVariables = new Set();

  function normalizeTheme(value) {
    const theme = String(value ?? "").toLowerCase();
    return theme === "light" || theme === "dark" ? theme : null;
  }

  function variableSource(context) {
    const globals = context?.globals ?? {};
    for (const [owner, key] of [
      [context?.styles, 'variables'], [context?.styles, 'cssVariables'],
      [context, 'styleVariables'], [context, 'themeVariables'],
      [globals, 'visualizationStyleVariables'], [globals, 'themeVariables'],
      [globals.styles, 'variables'],
    ]) {
      if (owner && Object.hasOwn(owner, key)) return { present: true, value: owner[key] };
    }
    return { present: false };
  }

  function validVariable(name, value) {
    if (!name.startsWith('--') || (typeof value !== 'string' && typeof value !== 'number') || !String(value).trim()) return false;
    // Custom properties accept arbitrary text, so a malformed color would
    // suppress the CSS var() fallback instead of falling back to the theme.
    // Other host variables (fonts, sizes, etc.) retain their original grammar.
    const isColor = /^--(?:background|foreground|card|popover|muted|accent|primary|border|green)(?:-foreground)?$/.test(name) ||
      /^--dsw-alias-(?:bg-|label-|border-|interactive-|state-)/.test(name);
    if (!isColor) return true;
    if (window.CSS?.supports) return window.CSS.supports('color', String(value));
    const probe = document.createElement('span').style;
    probe.color = String(value);
    return probe.color !== '';
  }

  function applyTheme(context = {}) {
    const globals = context.globals ?? {};
    const theme = normalizeTheme(context.theme) ??
      normalizeTheme(context.colorScheme) ??
      normalizeTheme(globals.theme) ??
      normalizeTheme(globals.visualizationTheme);
    const previousTheme = root.dataset.theme;
    if (theme) {
      hostTheme = theme;
      root.dataset.theme = theme;
    } else if (!hostTheme) {
      root.dataset.theme = colorScheme?.matches ? "dark" : "light";
    }
    document.body.toggleAttribute('data-ds-dark-theme', root.dataset.theme === 'dark');
    if (window.MattSkillsCodex) window.MattSkillsCodex.hostTheme = root.dataset.theme ?? null;

    const palette = variableSource(context);
    const variables = palette.value;
    if (palette.present) {
      const nextVariables = new Set();
      for (const [name, value] of Object.entries(variables && typeof variables === 'object' && !Array.isArray(variables) ? variables : {})) {
        if (!validVariable(name, value)) continue;
        root.style.setProperty(name, String(value));
        nextVariables.add(name);
      }
      for (const name of appliedVariables) {
        if (!nextVariables.has(name)) root.style.removeProperty(name);
      }
      appliedVariables = nextVariables;
    } else if (previousTheme !== root.dataset.theme && appliedVariables.size) {
      for (const name of appliedVariables) root.style.removeProperty(name);
      appliedVariables = new Set();
    }
  }

  function normalizeLocale(value) {
    const raw = String(value ?? "").trim().toLowerCase();
    if (!raw) return null;
    if (raw === "zh" || raw.startsWith("zh-") || raw.startsWith("zh_")) return "zh";
    if (raw === "en" || raw.startsWith("en-") || raw.startsWith("en_")) return "en";
    return null;
  }

  function detectLocale(...values) {
    for (const value of values) {
      const locale = normalizeLocale(value);
      if (locale) return locale;
    }
    return null;
  }

  function createLocaleService(initial) {
    let active = normalizeLocale(initial) ?? "zh";
    const tables = new Map();
    const listeners = new Set();
    return {
      register(namespace, dicts) {
        tables.set(namespace, dicts || {});
        return () => tables.delete(namespace);
      },
      bind(namespace) {
        return (key, params) => {
          const dicts = tables.get(namespace) ?? {};
          const dict = dicts[active] ?? dicts.zh ?? {};
          let text = dict[key] !== undefined ? dict[key] : key;
          if (params) text = String(text).replace(/\{(\w+)\}/g, (match, name) => name in params ? String(params[name]) : match);
          return text;
        };
      },
      getSnapshot() { return { active }; },
      setActive(next) {
        const locale = normalizeLocale(next);
        if (!locale || locale === active) return false;
        active = locale;
        for (const listener of listeners) { try { listener(locale); } catch {} }
        return true;
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  }

  const initialOpenAi = window.openai;
  const localeService = createLocaleService(detectLocale(initialOpenAi?.locale, document.documentElement.lang));
  function applyLocale(context = {}) {
    const globals = context.globals ?? {};
    const next = detectLocale(
      context.locale,
      context.hostContext?.locale,
      globals.locale,
      window.openai?.locale,
      document.documentElement.lang,
    );
    if (!next) return;
    document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
    localeService.setActive(next);
    if (window.MattSkillsCodex) window.MattSkillsCodex.hostLocale = next;
  }

  if (initialOpenAi) applyTheme({ globals: initialOpenAi });
  else applyTheme();
  applyLocale({ locale: initialOpenAi?.locale, globals: { locale: initialOpenAi?.locale } });

  const pending = new Map();
  let sequence = 0;
  let lastHostContextCapture = "";
  // Routing source of truth comes from the server-injected list (same set as
  // rpc-endpoints.mjs). Writes go through the write tool so the host never sees a
  // write carried by a readOnlyHint tool.
  const writeMethods = new Set(Array.isArray(window.__DECK_WRITE_METHODS__) ? window.__DECK_WRITE_METHODS__ : []);
  const isWriteCall = (method, payload) =>
    method === "setupLayout" ? payload?.layout !== undefined && payload?.layout !== null : writeMethods.has(method);
  const send = message => parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  function rpc(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timeout = params?.name === "deck_upstream_write" ? 310000 : 60000;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error("Codex host request timed out: " + method)); }, timeout);
      pending.set(id, { resolve, reject, timer });
      send({ id, method, params });
    });
  }
  async function reportHostContext(source, context) {
    const summarize = window.MattSkillsCodex?.summarizeHostContext;
    if (typeof summarize !== "function") return;
    const capture = summarize(source, context);
    const signature = JSON.stringify({ source: capture.source, keys: capture.keys, candidates: capture.candidates });
    if (signature === lastHostContextCapture) return;
    lastHostContextCapture = signature;
    try {
      await rpc("tools/call", { name: "deck_host_context_probe", arguments: { capture } });
    } catch {
      // Host-context diagnostics must never prevent the board from loading.
    }
  }
  window.addEventListener("message", event => {
    if (event.source !== parent) return;
    if (event.data?.method === "ui/notifications/host-context-changed") {
      const context = event.data.params?.hostContext ?? event.data.params ?? {};
      applyTheme(context);
      applyLocale(context);
      void reportHostContext("ui/notifications/host-context-changed", context);
      return;
    }
    if (event.data?.jsonrpc !== "2.0") return;
    const reply = event.data;
    const item = pending.get(reply.id);
    if (!item) return;
    clearTimeout(item.timer);
    pending.delete(reply.id);
    if (reply.error) item.reject(new Error(reply.error.message));
    else item.resolve(reply.result);
  });
  window.addEventListener("openai:set_globals", event => {
    const globals = event.detail?.globals ?? {};
    applyTheme({ globals });
    applyLocale({ globals });
    void reportHostContext("openai:set_globals", globals);
  });
  colorScheme?.addEventListener?.("change", () => {
    if (!hostTheme) applyTheme();
  });
  try {
    const initialization = await rpc("ui/initialize", {
      appInfo: { name: "mattskills-original-port", version: "0.3.0" },
      appCapabilities: {}, protocolVersion: "2026-01-26",
    });
    const hostContext = initialization.hostContext ?? initialization.context ?? {};
    applyTheme(hostContext);
    applyLocale(hostContext);
    window.MattSkillsCodex.hostInitialization = initialization;
    window.MattSkillsCodex.hostTheme = root.dataset.theme ?? null;
    window.MattSkillsCodex.hostLocale = localeService.getSnapshot().active;
    window.MattSkillsCodex.refreshHostTheme = applyTheme;
    send({ method: "ui/notifications/initialized", params: {} });
    void reportHostContext("ui/initialize", {
      initialization,
      hostContext,
      openai: window.openai ?? null,
    });
    // Show a neutral loading state until the host's thread identity resolves.
    document.getElementById("root").textContent = "正在识别当前聊天的项目…";
    let current = null;
    let projectEpoch = 0, mountEpoch = 0;
    const sameTarget = (a, b) => a && b && ['threadId','projectId','projectRoot','cwd','repo'].every(key => a[key] === b[key]);
    let dispose = null;
    let checking = false;
    // The board is scoped to the Codex project root, not to an individual chat.
    // Same-project chats share one project key; the thread id is only the
    // identity used for the current request and the stale-request guard.
    const projectKeyOf = project => project.projectRoot;
    const sessionOf = project => ({ id: projectKeyOf(project), cwd: projectKeyOf(project) });
    const sessions = {
      list: {
        getSnapshot: () => {
          const project = current;
          if (!project) return { current: "", byId: {}, items: [] };
          const session = sessionOf(project);
          return { current: session.id, byId: { [session.id]: session }, items: [session] };
        },
        subscribe: () => () => {},
      },
      get: id => {
        const project = current;
        const session = project ? sessionOf(project) : null;
        return session && id === session.id ? session : undefined;
      },
    };
    async function readProject() {
      const reply = await rpc("tools/call", { name: "deck_current_project", arguments: {} });
      if (reply.isError) throw new Error(reply.content?.[0]?.text ?? "项目关联失败。");
      const project = reply.structuredContent;
      if (!project?.threadId || !project?.cwd) throw new Error("项目身份不完整。");
      if (!project.projectRoot) {
        clearPanel(project.message ?? "此聊天不属于 Codex 项目。");
        return null;
      }
      return project;
    }
    function clearPanel(message) {
      const root = document.getElementById("root");
      if (current === null && !dispose) {
        if (message && root.textContent !== message) root.textContent = message;
        return;
      }
      projectEpoch++;
      current = null;
      dispose?.();
      dispose = null;
      if (message !== undefined) root.textContent = message;
    }
    async function synchronizeProject() {
      if (checking) return;
      checking = true;
      try {
        const project = await readProject();
        if (!project) return;
        if (current?.projectRoot === project.projectRoot && current?.projectId === project.projectId) {
          // Same project, different chat: keep the mounted board and its state.
          // Only the identity used for the next request moves to the new thread.
          if (!sameTarget(current, project)) projectEpoch++;
          current = project;
          return;
        }
        clearPanel("");
        current = project;
        const mountedProject = project;
        const instance = ++mountEpoch;
        const valid = (epoch, target) => instance === mountEpoch && epoch === projectEpoch &&
          sameTarget(current, target) && current.projectRoot === mountedProject.projectRoot;
        let expectedBinding;
        const session = sessionOf(project);
        const useSessions = selector => {
          const active = current ? sessionOf(current) : null;
          const snapshot = active
            ? { current: active.id, byId: { [active.id]: active }, items: [active] }
            : { current: "", byId: {}, items: [] };
          return typeof selector === "function" ? selector(snapshot) : snapshot;
        };
        const language = localeService.getSnapshot().active;
        const labels = {
          board: language === "en" ? "Board" : "看板",
          settings: language === "en" ? "Settings" : "设置",
          settingsNote: language === "en"
            ? "Updates: this Codex port does not bundle dsh-plugin-update. Pull this repository and run install.mjs --apply."
            : "更新：Codex 版不内置 dsh-plugin-update；请在仓库拉取新版本后运行 install.mjs --apply。",
          status: language === "en" ? "Status" : "状态",
          run: language === "en" ? "Run" : "运行",
        };
        async function callForProject(channel, endpoint, request) {
          const epoch = projectEpoch;
          if (channel !== "/api" || endpoint !== "dsws") throw new Error("Unknown upstream channel");
          const atCall = current;
          if (!valid(epoch, atCall) || !sameTarget(atCall, await readProject()) || !valid(epoch, atCall)) throw new Error("项目已切换，旧请求已丢弃。");
          const tool = isWriteCall(request.method, request.payload) ? "deck_upstream_write" : "deck_upstream_read";
          const reply = await rpc("tools/call", { name: tool, arguments: { ...request, payload: { ...request.payload, expectedThreadId: atCall.threadId } } });
          if (!sameTarget(atCall, await readProject()) || !valid(epoch, atCall)) throw new Error("项目已切换，旧请求已丢弃。");
          if (reply.isError) throw new Error(reply.content?.[0]?.text ?? (tool === "deck_upstream_write" ? "操作未完成。" : "项目数据读取失败。"));
          return reply.structuredContent ?? JSON.parse(reply.content[0].text);
        }
        async function factoryCall(name, args = {}) {
          const expected = current;
          const epoch = projectEpoch;
          function same(project) {
            return valid(epoch, expected) && sameTarget(project, expected) &&
              project.projectRoot === mountedProject.projectRoot && expected.projectRoot === mountedProject.projectRoot;
          }
          if (!same(await readProject()) || !same(current)) throw new Error('聊天或项目已切换，请重新打开工厂。');
          const reply = await rpc('tools/call', { name, arguments: {
            ...args, expectedThreadId: expected.threadId, expectedBinding,
          } });
          if (!same(await readProject()) || !same(current)) throw new Error('项目已切换，请在原项目核对工厂记录。');
          if (reply.isError) throw new Error(reply.content?.[0]?.text || '工厂记录不可用。');
          let value = reply.structuredContent;
          if (typeof value?.factoryGzip === 'string') {
            const binary = atob(value.factoryGzip);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
            value = await new Response(stream).json();
            if (!same(await readProject()) || !same(current)) throw new Error('项目已切换，请在原项目核对工厂记录。');
          }
          const token = value?.binding;
          if (!token || (expectedBinding && expectedBinding !== token)) throw new Error('工厂绑定已失效，请重新打开侧栏。');
          expectedBinding = token;
          return value;
        }
        dispose = window.MattSkillsCodex.mount(document.getElementById("root"), {
          sessions,
          factory: {
            read: verifyTarget => factoryCall('deck_factory_read', {verifyTarget}),
            knowledge: knowledge => factoryCall('deck_factory_read', { knowledge }),
            revision: () => factoryCall('deck_factory_read', { revisionOnly: true }),
            write: command => factoryCall('deck_factory_write', { command }),
          },
          skillPreparation: { async prepare(name) {
            const epoch = projectEpoch;
            const atCall = current;
            const active = await readProject();
            if (!valid(epoch, atCall) || !sameTarget(active, atCall)) throw new Error('聊天或项目已切换，旧技能准备已停止。');
            const reply = await rpc('tools/call', { name: 'deck_upstream_write', arguments: { method: 'skill.prepare', payload: { name, expectedThreadId: atCall.threadId } } });
            const after = await readProject();
            if (!valid(epoch, atCall) || !sameTarget(after, atCall)) throw new Error('聊天或项目已切换，旧技能准备已停止。');
            if (reply.isError) throw new Error(reply.content?.[0]?.text ?? '技能更新状态无法核验。');
            const result = reply.structuredContent ?? JSON.parse(reply.content[0].text);
            return result.value ?? result;
          } },
          locale: localeService,
          sandboxTasks: {
            currentIssue: null,
            setCurrentIssue(value) { this.currentIssue = value; },
            async loadIssue(number) {
              const issue = number ? { number } : this.currentIssue;
              if (!issue?.number) throw new Error('请先在看板打开当前Issue，或填写Issue编号。');
              const epoch = projectEpoch, atCall = await readProject();
              if (!valid(epoch, atCall)) throw new Error('项目已切换。');
              const reply = await rpc('tools/call', { name: 'deck_upstream_read', arguments: { method: 'issueDetail', payload: { ...issue, expectedThreadId: atCall.threadId } } });
              if (!sameTarget(atCall, await readProject()) || !valid(epoch, atCall)) throw new Error('聊天已切换，请重试。');
              if (reply.isError) throw new Error(reply.content?.[0]?.text ?? 'Issue读取失败。');
              const result = reply.structuredContent ?? JSON.parse(reply.content[0].text);
              const value = result.value ?? result;
              if (value.ok === false) throw new Error(value.error?.message ?? 'Issue读取失败。');
              return value.issue ?? value;
            },
            async call(method, input = {}) {
              const epoch = projectEpoch, atCall = await readProject();
              if (!valid(epoch, atCall)) throw new Error('项目已切换，旧操作已丢弃。');
              const read = ['list', 'prepare', 'detail', 'mergePreview', 'cleanPreview', 'shutdownPreview'].includes(method);
              const reply = await rpc('tools/call', { name: read ? 'deck_sandbox_read' : 'deck_sandbox_write', arguments: { method, input, expectedThreadId: atCall.threadId } });
              if (!sameTarget(atCall, await readProject()) || !valid(epoch, atCall)) throw new Error('聊天已切换，请核对任务列表；不会自动重发启动。');
              if (reply.isError) throw new Error(reply.content?.[0]?.text ?? '沙箱操作未完成。');
              return reply.structuredContent ?? JSON.parse(reply.content[0].text);
            },
          },
          snapshotCache: { async get(key) {
            const normalize = value => String(value).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
            if (normalize(key) !== normalize(mountedProject.projectRoot)) return null;
            try {
              const reply = await callForProject('/api', 'dsws', { method: 'portSnapshotCache', payload: {} });
              return reply?.ok && reply.value?.ok ? { snapshot: reply.value, ts: reply.value.generatedMs } : null;
            } catch { return null; } // Cache failures never prevent the real read.
          } },
          // Restore the native append-only draft transport without claiming
          // atomic replacement or verified composer readback.
          codexActions: window.MattSkillsCodex.createNativeDraftOutputs({
            capabilities: initialization.hostCapabilities,
            getIdentity: () => valid(projectEpoch, current) ? { ...current, projectEpoch } : null,
            readIdentity: async () => ({ ...await readProject(), projectEpoch }),
            request: rpc,
          }),
          connection: { rpc: { call: callForProject } },
        }, { sessionId: session.id, session, useSessions, labels });
      } catch (error) { clearPanel("项目未关联：" + error.message); }
      finally { checking = false; }
    }
    await synchronizeProject();
    const projectTimer = setInterval(synchronizeProject, 2000);
    window.addEventListener("pagehide", () => { clearInterval(projectTimer); clearPanel(""); }, { once: true });
  } catch (error) {
    document.getElementById("root").textContent = error.message;
  }
})();
