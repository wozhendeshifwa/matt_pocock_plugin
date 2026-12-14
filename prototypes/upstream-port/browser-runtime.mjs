import * as React from "react";
import * as ReactDOM from "react-dom";
import { createRoot } from "react-dom/client";
import { summarizeHostContext } from "./host-context.mjs";
import { namingDisabledText } from "./naming-capability.mjs";
import { createNativeDraftOutputs } from './native-draft-outputs.mjs';
import { createProtectedDraftOutputs } from "./protected-draft-outputs.mjs";
import { ManualNaming } from "./manual-naming-view.mjs";
import { createSandboxTaskView } from "../sandbox-tasks/view.mjs";
const SandboxTaskView = createSandboxTaskView(React);
import { createRequestPreparation } from './request-preparation.mjs';
import { createSidebarDraftOperations } from './sidebar-draft-operations.mjs';
import { MANAGED_SKILL_NAMES } from './managed-skill-catalog.mjs';
import {
  DEFAULT_PANEL_LABELS,
  createPanelShell,
  installPanelShellStyle,
} from '../../shared/mattskillsdeck/panel-shell.mjs';

const requestPreparations = new WeakMap();
const sidebarDraftOperations = new WeakMap();

let plugin;
window.__ModuleLoader__ = {
  load({ id, factory }) {
    if (id !== "dsh-mattpocock-skills-deck") throw new Error("Unexpected plugin: " + id);
    plugin = factory(name => {
      if (name === "react") return React;
      if (name === "react-dom") return ReactDOM;
      throw new Error("Unmapped upstream dependency: " + name);
    });
  },
};

// Codex has no host slot for the DSH status bar, run panel, or settings page.
// They live in the same panel as board tabs instead; the original components
// are unchanged, and the settings page is the same SettingsPage the host's
// settings.plugins.tab / settings.section slots would have carried.
const DEFAULT_LABELS = DEFAULT_PANEL_LABELS;
// Panel-session memory survives project remounts, never a page reload/restart.
const actionDrafts = new Map();
const PanelShell = createPanelShell(React);
installPanelShellStyle(document);

// The caller provides real host services. This layer does not manufacture
// native session IDs, repository bindings, or successful action responses.
window.MattSkillsCodex = {
  summarizeHostContext,
  createProtectedDraftOutputs,
  createNativeDraftOutputs,
  requestPreparation(element) { return requestPreparations.get(element) ?? null; },
  mount(element, hostServices, panelProps = {}) {
    if (!plugin) throw new Error("Original MattSkills client has not loaded");
    const slots = new Map();
    const disposers = [];
    const factory = hostServices.factory && MattSkillsFactoryV4.createFactoryPanel(React);
    const services = {
      ...hostServices,
      factoryNavigation: factory?.navigation,
      actionDrafts,
      draftOperations: sidebarDraftOperations.get(element) || (() => { const operations = createSidebarDraftOperations(); sidebarDraftOperations.set(element, operations); return operations; })(),
      slots: {
        inject(name, factory) { factory(); },
        register(options, component) {
          slots.set(options.name, component);
          return () => slots.delete(options.name);
        },
      },
      sidebarRightTabs: { register() { return () => {}; } },
    };
    if (hostServices.codexActions) {
      const original = hostServices.codexActions;
      const operations = services.draftOperations;
      services.codexActions = {
        capabilities: original.capabilities,
        captureTarget: () => original.captureTarget?.(),
        async prefill(target, text, options = {}) {
          const owned = operations.owns(options.operationToken);
          const token = owned ? null : operations.begin();
          if (!owned && !token) throw new Error('已有草稿请求正在进行，请等待后再填入。');
          try { return await original.prefill(target, text, options); }
          finally { if (token) operations.end(token); }
        },
      };
    }
    const requestPreparation = createRequestPreparation({
      knownNames: MANAGED_SKILL_NAMES,
      prepareSkill: async name => {
        if (!hostServices.skillPreparation) return { status:'source-unbound', bindings:[] };
        return hostServices.skillPreparation.prepare(name);
      },
      readSkillDoc: async name => {
        const reply = await hostServices.connection.rpc.call('/api','dsws',{method:'skill.readDoc',payload:{name}});
        if (reply?.ok !== true) throw new Error('skill-source-unavailable');
        return reply.value ?? reply;
      },
    });
    services.requestPreparation = requestPreparation;
    requestPreparations.set(element, requestPreparation);
    const context = {
      get: name => services[name],
      inject(dependencies, callback) {
        if (dependencies.every(name => services[name])) callback(context);
      },
      effect(factory) {
        const dispose = factory();
        if (typeof dispose === "function") disposers.push(dispose);
        return dispose;
      },
      on: hostServices.on ?? (() => () => {}),
    };
    plugin.apply(context);
    const Panel = slots.get("sidebar.right.pane.tab");
    if (!Panel) throw new Error("Original sidebar did not register");
    // Codex has no settings.plugins.tab / settings.section host slot (#8), so the
    // page upstream registered for it becomes one more in-panel tab.
    const Settings = slots.get("settings.plugins.tab") ?? slots.get("settings.section") ?? null;
    const Status = slots.get("conversation.input.dock") ?? null;
    const Run = slots.get("tool.view.cordis") ?? null;
    const root = createRoot(element);
    root.render(React.createElement(PanelShell, {
      Panel,
      factory: factory?.bind('codex', panelProps.session.cwd, hostServices.factory, services.codexActions, services.draftOperations),
      Settings,
      Status,
      Run,
      panelProps: {
        ...panelProps,
        sandboxTasks: hostServices.sandboxTasks
          ? { ...hostServices.sandboxTasks, component: SandboxTaskView }
          : null,
      },
      locale: hostServices.locale,
      connection: hostServices.connection,
      labels: panelProps.labels ?? DEFAULT_LABELS,
      renderTabExtras(tabId, language) {
        return [
          tabId === 'status'
            ? React.createElement('div', {
                key: 'naming-note',
                className: 'mattskills-note',
                'data-mattskills-naming-note': true,
              }, namingDisabledText(language))
            : null,
          tabId === 'status' && hostServices.connection
            ? React.createElement(ManualNaming, {
                key: 'manual-naming',
                connection: hostServices.connection,
                language,
              })
            : null,
          tabId === 'settings' && panelProps.labels?.settingsNote
            ? React.createElement('div', {
                key: 'settings-note',
                className: 'mattskills-note',
                'data-mattskills-settings-note': 'update',
              }, panelProps.labels.settingsNote)
            : null,
        ]
      },
    }));
    return () => {
      requestPreparation.dispose();
      requestPreparations.delete(element);
      root.unmount();
      for (const dispose of disposers.reverse()) dispose();
    };
  },
};
