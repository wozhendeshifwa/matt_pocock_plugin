#requires -Version 7.3
# Negative tests use synthetic history and never enter the shutdown path.
$ErrorActionPreference='Stop'
$previousRoot=$env:LOCALAPPDATA
$previousThread=$env:CODEX_THREAD_ID
$scratch=Join-Path ([IO.Path]::GetTempPath()) "deck-test-$([guid]::NewGuid())"
function Expect-Blocked([string]$Reason,[scriptblock]$Action) {
  try { & $Action } catch {
    if ($_.Exception.ToString() -notmatch $Reason) { throw }
    "PASS $Reason"
    return
  }
  throw "Expected rejection: $Reason"
}
try {
  $env:LOCALAPPDATA=$scratch
  $env:CODEX_THREAD_ID=[guid]::NewGuid().ToString()
  $install=Join-Path $PSScriptRoot 'install-codex-desktop-restart.ps1'
  $first=& $install
  $helper=$first.file
  if ($first.state -ne 'installed' -or (& $install).state -ne 'unchanged') { throw 'Install not idempotent' }
  [IO.File]::WriteAllText($helper,'previous')
  $update=& $install
  if ($update.state -ne 'updated' -or [IO.File]::ReadAllText($update.backup) -ne 'previous') { throw 'Backup missing' }
  'PASS install, idempotence, backup'
  $id=[guid]::NewGuid()
  $folder=Join-Path (Split-Path $helper) "runs\$id"
  $null=[IO.Directory]::CreateDirectory($folder)
  $log=Join-Path $folder 'sample.jsonl'
  $progress=Join-Path $folder 'progress.md'
  Set-Content $progress 'sample'
  $now=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $p=@{thread=$env:CODEX_THREAD_ID;id="$id";turn='original';cwd=$PWD.Path;start=$now;expires=$now+180000;
    script=$first.sha256;hash=(Get-FileHash $progress).Hash;checkpoint=$progress;rollout=$log}
  function Save-TestPlan { $p | ConvertTo-Json | Set-Content (Join-Path $folder 'plan.json') }
  function Add-Event([string]$Type,[string]$Turn,[string]$Trigger) {
    @{type='event_msg';timestamp=[DateTime]::UtcNow.ToString('o');payload=@{type=$Type;turn_id=$Turn;turn_attribution=@{turn_trigger=$Trigger}}} |
      ConvertTo-Json -Depth 6 -Compress | Add-Content $log
  }
  @{type='session_meta';payload=@{cwd=$PWD.Path;id=$p.thread}} | ConvertTo-Json -Compress | Set-Content $log
  Add-Event task_started original composer
  $p.start-=190000
  $p.expires-=190000
  Save-TestPlan
  Expect-Blocked 'Expired plan' { & $helper -Mode Restart -Id $id }
  $p.start=$now
  $p.expires=$now+180000
  $p.thread='other'
  Save-TestPlan
  Expect-Blocked 'Plan binding changed' { & $helper -Mode Cancel -Id $id }
  $p.thread=$env:CODEX_THREAD_ID
  Save-TestPlan
  Add-Event turn_aborted original composer
  Expect-Blocked 'Turn no longer current' { & $helper -Mode Restart -Id $id }
  Add-Event task_started other composer
  Expect-Blocked 'Native automatic recovery not observed' { & $helper -Mode Verify -Id $id }
  Set-Content $progress 'changed'
  Expect-Blocked 'Checkpoint changed' { & $helper -Mode Restart -Id $id }
  & $helper -Mode Cancel -Id $id
  Expect-Blocked 'IOException|already exists|已存在' { & $helper -Mode Cancel -Id $id }
  if (Test-Path "$folder\requested.json") { throw 'Unexpected shutdown request' }
} finally {
  $env:LOCALAPPDATA=$previousRoot
  $env:CODEX_THREAD_ID=$previousThread
}
