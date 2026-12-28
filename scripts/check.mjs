import fs from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const sandbox = path.join(root, 'prototypes/sandbox-tasks');
const sidebar = path.join(root, 'prototypes/upstream-port');
const dsh = path.join(root, 'prototypes/dsh-port');
const shared = path.join(root, 'shared');
function run(label, cwd, args, quiet = false, timeout = 120000) {
  if (!quiet) console.log(`\n[check] ${label}`);
  const result = spawnSync(process.execPath, args, { cwd, stdio: 'inherit', windowsHide: true, timeout });
  if (result.error || result.status !== 0) {
    console.error(`[check] FAILED: ${label}${result.error ? ` (${result.error.message})` : ''}`);
    process.exit(result.status || 1);
  }
}
if (Number(process.versions.node.split('.')[0]) < 26) throw new Error('检查需要Node.js 26或更新版本。');
function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(target);
    return /\.(mjs|js)$/.test(entry.name) ? [target] : [];
  });
}
let syntaxFiles = 0;
console.log('[check] Checking JavaScript syntax');
for (const directory of [path.join(root, 'scripts'), shared, sandbox, sidebar, dsh]) {
  for (const file of sourceFiles(directory)) {
    run(`syntax ${path.relative(root, file)}`, root, ['--check', file], true);
    syntaxFiles++;
  }
}
console.log(`[check] PASS syntax (${syntaxFiles} files)`);
run('same-chat MCP refresh recovery', root, ['--test', 'scripts/mcp-refresh-recovery.test.mjs']);
run('same-chat connector recovery handoff', root, ['--test', 'scripts/mcp-refresh-connector-recovery.test.mjs']);
run('shared MattSkillsDeck logic', root, ['--test', 'shared/mattskillsdeck/shared.test.mjs', 'shared/mattskillsdeck/context-management.test.mjs', 'shared/mattskillsdeck/context-pressure.test.mjs']);
const tests = fs.readdirSync(sandbox).filter(name => name.endsWith('.test.mjs')).sort();
if (!tests.length) throw new Error('沙箱测试清单为空。');
run('sandbox regressions', sandbox, ['--test', ...tests]);
run('DSH factory and subprocess lifecycle', root, ['--test', 'prototypes/dsh-port/factory.test.mjs', 'prototypes/dsh-port/subprocess-runner.test.mjs', 'prototypes/dsh-port/handoff-tool.test.mjs', 'prototypes/dsh-port/context-pressure.test.mjs']);
run('sidebar build', sidebar, ['build.mjs']);
const v4 = path.join(shared, 'mattskillsdeck', 'v4');
const factoryTests = fs.readdirSync(v4).filter(name => name.endsWith('.test.mjs')).sort();
if (!factoryTests.length) throw new Error('工厂测试清单为空。');
// Cross-map recovery and paired full/incremental runs persist isolated revision histories.
// Node schedules files by path. Keep the long CLI restart case in factory-workflow.test.mjs
// so it overlaps the other factory checks. Windows workers spend much of this suite waiting on Git.
const factoryWorkers = process.platform === 'win32'
  ? ['--test-concurrency=' + Math.min(4, availableParallelism())] : [];
// On Windows the Git worktree and fresh-process checks were still progressing
// at five minutes. Keep the entire matrix job bounded by the CI deadline.
const factoryTimeout = process.platform === 'win32' ? 480000 : 300000;
run('V4 runs, reporting CLI and both factory clients', root, ['--test', ...factoryWorkers,
  'prototypes/upstream-port/factory-navigation.test.mjs', 'prototypes/upstream-port/factory-routing.test.mjs', 'prototypes/upstream-port/factory-clients.test.mjs', 'prototypes/upstream-port/factory-host.test.mjs',
  ...factoryTests.map(name => path.join(v4, name)),
], false, factoryTimeout);
// Two sequential browser runs, including shutdown of each temporary profile.
run('V4 narrow factory panels', sidebar, ['verify-factory-layout.mjs'], false, 240000);
run('DSH package build and deterministic artifact', root, ['prototypes/dsh-port/verify-package.mjs']);
run('packed DSH Issue counts and history RPC', root, ['prototypes/dsh-port/verify-count-page.mjs']);
run('shared visual parity', root, ['prototypes/dsh-port/verify-visual-parity.mjs']);
run('closed Issue history UI', sidebar, ['verify-history-page-ui.mjs']);
run('DSH version-control RPC', root, ['prototypes/dsh-port/verify-version-control.mjs']);
run('DSH host skills, data, writes and recovery', root, ['prototypes/dsh-port/verify-host.mjs']);
run('shared skill catalog', sidebar, ['verify-shared-skill-catalog.mjs']);
run('skill transaction recovery', sidebar, ['--test', 'skill-recovery.test.mjs']);
run('native visual foundation', sidebar, ['verify-native-visual-foundation.mjs']);
run('native visual surfaces', sidebar, ['verify-native-visual-surfaces.mjs']);
run('read-only prompt tool', sidebar, ['verify-prompt-tool.mjs']);
// V6 replaces direct-fill, retry, mode and new-chat UI scenarios with negative
// event tests here and positive dual-host navigation in factory-clients.test.
run('read-only board commands and prompt contracts', sidebar, ['verify-board-readonly.mjs']);
for (const file of ['verify-spec-list.mjs', 'verify-spec-resilience.mjs']) run(file, sidebar, [file]);
for (const file of ['verify-project-switch.mjs', 'verify-rpc-manifest.mjs', 'verify-write-policy.mjs']) run(file, sidebar, [file]);
for (const file of ['verify-native-draft-injection.mjs', 'verify-new-chat-project.mjs', 'verify-legacy-draft-copy.mjs', 'verify-action-drafts.mjs', 'verify-linked-worktree-project.mjs', 'verify-sidebar-resource-revision.mjs']) run(file, sidebar, [file]);
console.log('\n[check] PASS: syntax, sandbox tests, sidebar build, project identity/draft routing, RPC manifest and write policy');
