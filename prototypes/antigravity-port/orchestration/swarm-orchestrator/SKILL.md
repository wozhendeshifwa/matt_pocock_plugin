---
name: swarm-orchestrator
description: Coordinate an authorized implement-spec ticket graph with native Antigravity swarm, isolated authors, verification and serial local integration.
disable-model-invocation: true
---

# Swarm orchestrator

Use only from `implement-spec` after checking the current user's authorization and the exact spec/ticket graph. Admit native `/swarm` only when requirements are decided, 2–4 editing streams have nonoverlapping file ownership, and an independent verifier is available. Otherwise use one agent, bounded ordinary subagents, or `/run-workflow`.

When the coordinator needs the project panel, run the bundled `scripts/identity-helper.mjs` in this conversation and pass the resulting one-use `bridgeToken` to the opener tool. Verify the helper's project/conversation claim. Keep tokens off the public board and out of worker briefs. Each worker resolves its own verified scope; the coordinator's panel token does not grant worker access.

Before each `swarm add`, validate its brief with `scripts/orchestration.mjs` (`validateWorkerPlan`). Assign exactly one profile and zero to two compatible task skills. State role, owned files, exclusions, base SHA, workspace mode, deliverable, acceptance evidence and reporting destination. The brief is public on `main`; include no secrets. Workers start with clean context. Authors use `share` or `branch` from the same base; readers/verifiers use `inherit`. Do not set a different worker model unless the user requested one.

Only the implementer profile currently admits the worker-safe task skills named by the validator. The full `research`, `implement`, `code-review` and `implement-spec` skills can initiate further agents or reviews, so workers use their role profiles instead. A reviewer or integrator takes zero task skills. Check normalized repository-relative file ownership for overlap before adding authors.

1. Give each author a disjoint scope and tell it to commit. Post briefs and decisions on `main`. Never nest a helper/subagent/swarm from a worker. Observe the board with `swarm_wait` between meaningful events.
2. For each batch of 2–4 authors, assign one independent verifier to the exact result SHAs. A failure returns to the author. Allow at most two shared rework rounds.
3. Preserve each author commit before any `kill`. Integrate serially on a local `integration/<run>` branch, dependency-first and then ticket-number order. Mechanical conflicts go to the integrator; semantic conflicts return to the author or the human decision owner.
4. Verify the final integration SHA. Run Standards and Spec as two independent reviews of that SHA. Any changed SHA invalidates affected verification/review evidence.
5. Require every worker result to name profile, scope, status, base SHA, result SHA, nonempty evidence pointers, blockers and next step; validate it with `validateWorkerResult`. A `done` result has no blockers and a `blocked` result names at least one. Read back board, commits, test results, review findings and branch state. Post `[done]` only when every required item is accounted for. Deliver a local branch and report; publication, push, PR and main writes require their own authorization.

Profile and brief are coordination rules. Native `swarm add` does not enforce per-worker tool allowlists. Use a tool-restricted custom subagent or `/run-workflow` when that enforcement is required. Human-in-the-loop decisions require an actual human exchange.
