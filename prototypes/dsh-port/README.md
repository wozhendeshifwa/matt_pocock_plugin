# MattSkillsDeck DSH adapter

This source directory builds the local `mattskillsdeck-dsh` bundle from the
frozen `vendor/mattskills-1.8.0-rc.7` baseline, the same adapted vendor client
used by the Codex adapter, and the host-neutral modules and panel shell in
`shared/mattskillsdeck/`.

The client half registers the DSH-native right sidebar tab, session status dock
and settings entries. The right-panel content uses the Codex panel shell and
adapted vendor views rather than a second `msd-*` UI. It resolves the current
Session's canonical Workspace before loading project data and exposes
current/new Session draft actions. Draft initialization uses `append` by
default, preserves explicit `keep`/`replace`, and never submits a message.

The Host half supplies the repository identity, Issue/map/PR snapshot shapes,
spec child completeness, skill provider, persistent data, write authorization,
recovery, and the same structured version-control reads used by Codex.

Open a map in **Factory** or select the Factory tab. Choose a strategy,
save the criteria and preview the continuation before appending it to the
current session. Only an authorized host session can execute the plan.
Review [V4 reporting and recovery](../../docs/agents/factory-prompts.md)
in the source repository. Use the packaged CLI path from the actual preview.

Build:

```powershell
node prototypes/dsh-port/build.mjs
node prototypes/dsh-port/verify-ui.mjs
node prototypes/dsh-port/verify-visual-parity.mjs
```

`verify-visual-parity.mjs` requires a completed build. The package is written to
`.scratch/dsh-port/package/` and the deterministic tarball to
`.scratch/dsh-port/`. Build metadata records the vendor integrity, package file
hashes, npm pack manifest, artifact size and SHA-256.
