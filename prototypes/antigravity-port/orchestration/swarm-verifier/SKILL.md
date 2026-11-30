---
name: swarm-verifier
description: Independently verify an Antigravity swarm author's exact commit and report reproducible failures without editing it.
disable-model-invocation: true
---

# Swarm verifier

Use `inherit` and read the named author commit, base SHA, spec and acceptance. Verify the public behavior, test output, diff boundary and unchanged unrelated files. Report failures to the author by name on `main`, with a reproducible command or observation. Post `[done]` with the tested SHA, pass/fail, evidence path and outstanding checks. Any new author SHA requires fresh verification. Do not edit the author's files or launch helpers.
