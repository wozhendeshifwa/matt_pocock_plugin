#requires -Version 7.3
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$root=Join-Path $env:LOCALAPPDATA 'MattSkillsDeck\CodexRestart'
$source=Join-Path $PSScriptRoot 'codex-desktop-restart.ps1'
$target=Join-Path $root 'codex-desktop-restart.ps1'
$hash=(Get-FileHash -LiteralPath $source).Hash
$null=[IO.Directory]::CreateDirectory($root)
if ((Get-Item -LiteralPath $root).LinkType) { throw 'Refusing linked installation' }
$lock=[IO.File]::Open((Join-Path $root 'desktop.lock'),'OpenOrCreate','ReadWrite','None')
try {
  $backup=$null
  $state='unchanged'
  if (!(Test-Path -LiteralPath $target) -or (Get-FileHash -LiteralPath $target).Hash -ne $hash) {
    $temp="$target.$([guid]::NewGuid()).tmp"
    [IO.File]::Copy($source,$temp)
    if ((Get-FileHash -LiteralPath $temp).Hash -ne $hash) { throw 'Source changed during installation' }
    if (Test-Path -LiteralPath $target) {
      if ((Get-Item -LiteralPath $target).LinkType) { throw 'Refusing linked file' }
      $backup="$target.$([guid]::NewGuid()).bak"
      [IO.File]::Replace($temp,$target,$backup)
      $state='updated'
    } else {
      [IO.File]::Move($temp,$target)
      $state='installed'
    }
  }
  if ((Get-FileHash -LiteralPath $target).Hash -ne $hash) { throw 'Installation mismatch' }
  [pscustomobject]@{state=$state;file=$target;sha256=$hash;backup=$backup}
} finally { $lock.Dispose() }
