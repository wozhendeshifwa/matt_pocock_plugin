---
name: implement
description: "Implement a piece of work based on a spec or set of tickets."
disable-model-invocation: true
---

## Antigravity host adapter

Before following host-specific steps below, read [the Antigravity adapter](../../host-adaptation.md) and apply the row for this skill. It maps legacy Skill-tool, Issue, subagent and UI references to verified Antigravity capabilities. The complete frozen skill instructions follow.

Implement the work described by the user in the spec or tickets.

Use /tdd where possible, at pre-agreed seams.

Run typechecking regularly, single test files regularly, and the full test suite once at the end.

Once done, use /code-review to review the work.

Commit your work to the current branch.
