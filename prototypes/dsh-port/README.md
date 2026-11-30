# MattSkillsDeck DSH foundation

This source directory builds the local `mattskillsdeck-dsh` bundle from the
frozen `vendor/mattskills-1.8.0-rc.7` baseline and the host-neutral modules in
`shared/mattskillsdeck/`.

The client half registers the DSH-native right sidebar board, session status
dock, settings tab and settings section. It resolves the current Session's
canonical Workspace before loading project data, renders read-only Issue/map/PR
views, and exposes current/new Session draft actions. Draft initialization uses
`append` by default, preserves explicit `keep`/`replace`, and never submits a
message.

The Host-side skill provider, persistent data, write authorization and
recovery are implemented by #125; native acceptance belongs to #126.

Build:

```powershell
node prototypes/dsh-port/build.mjs
node prototypes/dsh-port/verify-ui.mjs
```

The package is written to `.scratch/dsh-port/package/` and the deterministic
tarball to `.scratch/dsh-port/`. Build metadata records the vendor integrity,
package file hashes, npm pack manifest, artifact size and SHA-256.
