# MattSkillsDeck DSH foundation

This source directory builds the local `mattskillsdeck-dsh` bundle from the
frozen `vendor/mattskills-1.8.0-rc.7` baseline and the host-neutral modules in
`shared/mattskillsdeck/`.

The foundation deliberately has no dashboard UI, session adapter, skill
provider, write surface, or installer. Those follow in tickets #124 and #125;
native acceptance belongs to #126.

Build:

```powershell
node prototypes/dsh-port/build.mjs
```

The package is written to `.scratch/dsh-port/package/` and the deterministic
tarball to `.scratch/dsh-port/`. Build metadata records the vendor integrity,
package file hashes, npm pack manifest, artifact size and SHA-256.
