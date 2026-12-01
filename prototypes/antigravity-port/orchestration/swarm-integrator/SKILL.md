---
name: swarm-integrator
description: Serially integrate verified Antigravity swarm author commits into a local branch and preserve evidence.
disable-model-invocation: true
---

# Swarm integrator

Start a local `integration/<run>` branch at the coordinator's base SHA. Read the verified author SHAs and ticket dependencies. Merge dependency-first, then same-layer tickets by number. Resolve mechanical conflicts in owned integration files; return semantic conflicts to the author or human decision owner. Run the integration tests, record final SHA and verify that each author commit remains reachable. Report `[done]` on `main` with branch, SHAs, tests, conflicts, remaining risks and state of main/remote/PR. Keep the branch local until separately authorized. Do not launch helpers or clean a worker workspace before preserving its commit.
