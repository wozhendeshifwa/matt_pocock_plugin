# Antigravity task skill adapter

This file applies to the 13 task skills that link here. Keep each skill's complete frozen body; interpret host-specific instructions below through this adapter. The repository's `docs/agents/` files and the user's current authorization still decide actual scope.

## Host operations

- Load another skill by its installed plugin name `mattskills-antigravity:<skill>` and read its `SKILL.md` through Antigravity's skill discovery. A legacy instruction to "call the Skill tool" means to load that skill; no Codex-only Skill tool is assumed.
- Read Issue and map state from the verified project using this plugin's MCP tools when they are available. Require a live, verified conversation/project binding for project-sensitive reads and writes. If binding or a required MCP tool is unavailable, stop that dependent step and report the exact gap. Do not infer a project from the most recent hook or a selected directory.
- To open a project-bound panel, run the bundled `scripts/identity-helper.mjs` in the owning conversation according to its documented CLI, verify the returned conversation and project, then pass its one-use `bridgeToken` to the opener tool. The PreToolUse hook must claim that exact call before the MCP server issues a view token. Keep bridge/view tokens out of briefs, board posts, logs and reports; expiry, mismatch and reuse fail closed. A manually opened panel without this chain stays unbound.
- Use Antigravity `invoke_subagent` for a bounded ordinary subagent, and `/run-workflow` for a fixed staged workflow. Use `/swarm` only through the `swarm-orchestrator` profile under its admission rule. Swarm workers are generic workers with briefs and skills, not `agents/` templates. A brief/profile is an instruction contract, not a tool sandbox.
- In a swarm worker, use its role profile as the task contract. The full `research`, `implement`, `code-review` and `implement-spec` skills may dispatch further agents; the worker validator excludes them. Reviewers and integrators load no task skills. Author file scopes are normalized and checked for cross-worker overlap before dispatch.
- A user's explicit authorization controls commits, PRs and merges. A legacy skill instruction to create or publish an issue/PR is not itself permission. The current user's rule may already provide that permission. Keep HITL choices with a human; a worker cannot supply the human's answer.
- For a UI or chat action, use the Antigravity capability that actually exists. `app.sendMessage()` sends a user message; it does not fill an unsent draft. Check the owning conversation and project before sending.

## Skill branches

| Skill | Apply this adaptation when the frozen body reaches... |
| --- | --- |
| `code-review` | Run Standards and Spec as independent reviews on the exact commit; use separate read-only subagents or verifier workers, then reconcile findings against the diff. |
| `codebase-design` | Design It Twice uses independent ordinary subagents with separate contexts; compare module interfaces before changing a shared file. |
| `diagnosing-bugs` | Parallel reproduction or hypothesis work uses bounded ordinary subagents; retain the captured trace and expected/observed result. |
| `handoff` | Obtain conversation identity and project from a verified host source; if unavailable, identify the source record explicitly instead of guessing from a working directory. |
| `implement` | A single coupled issue stays with one agent. For an independent ticket graph use `implement-spec` and its admission check. |
| `implement-spec` | Check authorization and independent editing streams. If its swarm admission passes, load `swarm-orchestrator` and use native workers with isolated working copies, one verifier and serial integration. Otherwise use ordinary subagents or a workflow, preserving the ticket graph and review gates. |
| `improve-codebase-architecture` | Generate the report as a local artifact; show or open it with a supported Antigravity file/UI action. Keep user selection with the human. |
| `research` | Use a bounded ordinary subagent or workflow for independent sources. Save evidence in the authorized repository/worktree. |
| `setup-matt-pocock-skills` | Check plugin skill discovery and package provenance; configure only the requested tracker/domain files. Plugin installation is managed by Antigravity, not by Codex skill paths. |
| `to-spec` | Use the verified project and supported Issue tools for publication; keep the spec file and Issue links synchronized with readback. |
| `to-tickets` | Use the verified project's Issue and native relationship tools; read back every created parent/dependency edge. |
| `triage` | Verify project and authorization before label/Issue changes; preserve the five canonical triage roles in this repository. |
| `wayfinder` | Use the verified map and Issue graph, continue executable AFK work, and keep each HITL decision attached to a real human exchange. |

The 13 rows are host adaptations, not additional task skills. Keep task-skill and orchestration-profile counts separate.
