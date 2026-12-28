#requires -Version 7.3
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('Prepare','Restart','Cancel','Verify','Watch')][string]$Mode,
  [guid]$Id,
  [string]$Checkpoint,
  [switch]$Exclusive
)
$ErrorActionPreference='Stop'
$root=Join-Path $env:LOCALAPPDATA 'MattSkillsDeck\CodexRestart'
$thread=$env:CODEX_THREAD_ID
if ($thread -notmatch '^[a-f0-9-]{36}$' -or $thread -ne ([guid]$thread).ToString()) { throw 'Run in a local Codex desktop thread' }
if ($Mode -eq 'Prepare') { $Id=[guid]::NewGuid() }
if (!$Id -or $Id -eq [guid]::Empty) { throw 'Missing restart ID' }
$dir=Join-Path $root "runs\$Id"
$Plan=Join-Path $dir 'plan.json'
$homeDir=if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
function Now-Millis { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
function Read-Record([string]$Name) {
  Get-Content -LiteralPath (Join-Path $dir "$Name.json") -Raw | ConvertFrom-Json
}
function Save-Evidence([string]$Name,$Value) {
  # Atomic, no overwrite. Cancel and Restart compete for the same decision.
  $file=Join-Path $dir "$Name.json"
  $tmp="$file.$([guid]::NewGuid()).tmp"
  [IO.File]::WriteAllText($tmp,($Value | ConvertTo-Json -Depth 8))
  try { [IO.File]::Move($tmp,$file) } finally { [IO.File]::Delete($tmp) }
}
function Get-TurnEvents([string]$File) {
  $meta=(Get-Content -LiteralPath $File -Head 1 | ConvertFrom-Json).payload
  if ($meta.id -ne $thread -or $meta.cwd -ne $PWD.Path) { throw 'Wrong chat or workspace' }
  # The desktop host keeps the rollout open for append on Windows.
  foreach ($line in (Get-Content -LiteralPath $File)) {
    if ($line -notmatch '"type":"(task_started|turn_aborted|task_complete)"') { continue }
    $row=$line | ConvertFrom-Json
    if ($row.type -eq 'event_msg' -and $row.payload.type -in 'task_started','task_complete','turn_aborted') {
      $row.payload | Add-Member -NotePropertyName observedAt -NotePropertyValue ([DateTimeOffset]$row.timestamp).ToUnixTimeMilliseconds() -PassThru
    }
  }
}
function Get-DesktopChain {
  $all=Get-CimInstance Win32_Process
  $map=@{}
  foreach ($item in $all) { $map[[int]$item.ProcessId]=$item }
  $backend=$map[[int]$map[$PID].ParentProcessId]
  $parent=$map[[int]$backend.ParentProcessId]
  $main=$map[[int]$parent.ParentProcessId]
  if ($backend.Name -ne 'codex.exe' -or $parent.Name -ne 'ChatGPT.exe' -or $main.Name -ne 'ChatGPT.exe' -or
      $main.ExecutablePath -notlike '*\WindowsApps\OpenAI.Codex_*__2p2nqsd0c76g0\app\ChatGPT.exe' -or
      $main.ExecutablePath -ne $parent.ExecutablePath -or
      $backend.ExecutablePath -ne (Join-Path (Split-Path $main.ExecutablePath) 'resources\codex.exe')) { throw 'Unexpected Codex desktop chain' }
  $servers=@($all | Where-Object { $_.ParentProcessId -eq $backend.ProcessId -and $_.Name -eq 'node.exe' -and
    $_.CommandLine -match '[\\/]prototypes[\\/]upstream-port[\\/]sidebar-server\.mjs"?$' })
  if (!$servers.Count) { throw 'Deck server missing; load Deck before preparation or verification' }
  foreach ($item in @($main,$parent,$backend)+$servers) {
    $proc=Get-Process -Id $item.ProcessId
    [pscustomobject]@{id=$proc.Id;start=$proc.StartTime.ToFileTimeUtc().ToString();path=$proc.Path;
      command=if ($item.Name -eq 'node.exe') { $item.CommandLine } else { $null }}
  }
}
function Assert-CurrentTurn {
  if ((Now-Millis) -ge $p.expires -or $p.expires-$p.start -ne 180000 -or (Now-Millis) -lt $p.start) { throw 'Expired plan' }
  if ((Get-FileHash -LiteralPath $p.checkpoint).Hash -ne $p.hash) { throw 'Checkpoint changed' }
  $last=Get-TurnEvents $p.rollout | Select-Object -Last 1
  if ($last.type -ne 'task_started' -or $last.turn_id -ne $p.turn) { throw 'Turn no longer current' }
}
function Assert-Processes {
  foreach ($entry in $p.processes) {
    $proc=Get-Process -Id $entry.id
    if ($proc.StartTime.ToFileTimeUtc().ToString() -ne $entry.start -or $proc.Path -ne $entry.path) { throw 'Process changed' }
  }
  $app=Get-Process -Id $p.app
  if ($app.Name -ne 'ChatGPT' -or $app.Path -notlike '*\WindowsApps\OpenAI.Codex_*__2p2nqsd0c76g0\app\ChatGPT.exe' -or
      $p.app -ne $p.processes[0].id -or !$app.MainWindowHandle.ToInt64()) { throw 'Unexpected desktop process' }
}
if ($Mode -eq 'Prepare') {
  if (!$Checkpoint) { throw 'A current progress checkpoint is required' }
  $file=Get-Item -LiteralPath $Checkpoint
  if (!$file.Length -or !$file.FullName.StartsWith(($PWD.Path+'\'),[StringComparison]::OrdinalIgnoreCase) -or
      $file.LinkType) { throw 'Expected a nonempty project checkpoint' }
  $logs=@(Get-ChildItem -LiteralPath (Join-Path $homeDir 'sessions') -Recurse -File -Filter "rollout-*-$thread.jsonl")
  if ($logs.Count -ne 1) { throw 'Missing or ambiguous thread history' }
  $last=Get-TurnEvents $logs[0].FullName | Select-Object -Last 1
  if ($last.type -ne 'task_started' -or !$last.turn_id) { throw 'No active turn' }
  $chain=@(Get-DesktopChain)
  $start=Now-Millis
  $null=New-Item -Path $dir -ItemType Directory
  Save-Evidence plan @{id="$Id";thread=$thread;turn=$last.turn_id;cwd=$PWD.Path;rollout=$logs[0].FullName;
    checkpoint=$file.FullName;hash=(Get-FileHash -LiteralPath $file.FullName).Hash;script=(Get-FileHash -LiteralPath $PSCommandPath).Hash;
    app=$chain[0].id;processes=$chain;start=$start;expires=$start+180000}
  $worker=Start-Process -FilePath (Join-Path $PSHOME 'pwsh.exe') -WindowStyle Hidden -PassThru -WorkingDirectory $PWD.Path -ArgumentList @(
    '-NoProfile','-File',('"'+$PSCommandPath+'"'),'-Mode','Watch','-Id',"$Id"
  ) -RedirectStandardError "$dir\stderr.log" -RedirectStandardOutput "$dir\stdout.log"
  for ($i=0;$i -lt 100;$i++) {
    if ($worker.HasExited) { throw "Watcher exited: $(Get-Content -LiteralPath "$dir\stderr.log" -Raw)" }
    if (Test-Path -LiteralPath "$dir\ready.json") {
      $ready=Read-Record ready
      if ($ready.watcher -ne $worker.Id -or $ready.turn -ne $last.turn_id -or !$ready.nonce) { throw 'Ready receipt mismatch' }
      [pscustomobject]@{id="$Id";thread=$thread;turn=$last.turn_id;watcher=$worker.Id;expires=$ready.expires;directory=$dir}
      return
    }
    Start-Sleep -Milliseconds 200
  }
  throw 'No ready receipt; do not restart'
}
$p=Read-Record plan
if ($p.id -ne "$Id" -or $p.thread -ne $thread -or $p.cwd -ne $PWD.Path) { throw 'Plan binding changed' }
if ($Mode -eq 'Cancel') {
  Save-Evidence decision @{action='cancel';time=(Now-Millis)}
  'Cancelled'
  return
}
if ($p.script -ne (Get-FileHash -LiteralPath $PSCommandPath).Hash) { throw 'Installed helper changed' }
if ($Mode -eq 'Verify') {
  $events=@(Get-TurnEvents $p.rollout)
  $before=@($events | Where-Object { $_.turn_id -eq $p.turn -and $_.type -eq 'task_started' })
  if ($before.Count -ne 1) { throw 'Original turn missing or ambiguous' }
  $next=[array]::IndexOf($events,$before[0])+1
  if ($next -ge $events.Count -or $events[$next].type -ne 'task_started' -or
      $events[$next].turn_attribution.turn_trigger -ne 'resume_interrupted_task') { throw 'Native automatic recovery not observed' }
  $chain=@(Get-DesktopChain)
  $ready=Read-Record ready
  $decision=Read-Record decision
  $offline=Read-Record offline
  $launched=Read-Record launched
  $requested=Read-Record requested
  if ($decision.action -ne 'restart' -or !$decision.nonce -or $decision.nonce -ne $ready.nonce -or $ready.turn -ne $p.turn -or
      $ready.thread -ne $thread -or $decision.thread -ne $thread -or $requested.turn -ne $p.turn -or $requested.app -ne $p.app -or
      (Read-Record result).code -ne 0 -or ($offline.old -join ',') -ne ($p.processes.id -join ',') -or
      $chain[0].id -eq $p.app -or $chain[2].id -eq $p.processes[2].id -or
      ([DateTimeOffset][DateTime]::FromFileTimeUtc([long]$chain[0].start)).ToUnixTimeMilliseconds() -lt $offline.time -or
      (Get-FileHash -LiteralPath $p.checkpoint).Hash -ne $p.hash) { throw 'Restart evidence mismatch' }
  $times=@($p.start,$ready.start,$decision.time,$requested.time,$offline.time,(Read-Record launching).time,$launched.time,$events[$next].observedAt,$p.expires)
  for ($i=1;$i -lt $times.Count;$i++) { if ($times[$i] -lt $times[$i-1]) { throw 'Restart timeline mismatch' } }
  [pscustomobject]@{status='resumed';thread=$thread;original=$p.turn;resumed=$events[$next].turn_id;old=$offline.old;current=$chain.id;checkpoint=$p.checkpoint}
  return
}
Assert-CurrentTurn
Assert-Processes
if ($Mode -eq 'Restart') {
  if (!$Exclusive) { throw 'Check that no other chats or writes are active before specifying -Exclusive' }
  $ready=Read-Record ready
  $proc=Get-Process -Id $ready.watcher
  if ($proc.StartTime.ToFileTimeUtc().ToString() -ne $ready.identity -or $ready.thread -ne $thread -or
      $ready.turn -ne $p.turn -or !$ready.nonce -or (Now-Millis) -ge $p.expires-45000) { throw 'Watcher unavailable or expired' }
  $chain=@(Get-DesktopChain)
  if (($chain.id -join ',') -ne ($p.processes.id -join ',')) { throw 'Desktop chain changed' }
  Save-Evidence decision @{action='restart';nonce=$ready.nonce;thread=$thread;time=(Now-Millis)}
  'Restart requested; verify the resumed turn separately'
  return
}
# Only a watcher can enter the Restart Manager section. One per local user.
$lock=[IO.File]::Open((Join-Path $root 'desktop.lock'),'OpenOrCreate','ReadWrite','None')
try {
$binding=(Get-FileHash -LiteralPath $Plan).Hash
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class DeckRestart {
  [StructLayout(LayoutKind.Sequential)]
  public struct Unique { public uint pid; public System.Runtime.InteropServices.ComTypes.FILETIME time; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct Info {
    public Unique process;
    [MarshalAs(UnmanagedType.ByValTStr,SizeConst=256)] public string name;
    [MarshalAs(UnmanagedType.ByValTStr,SizeConst=64)] public string service;
    public uint type, status, session, restartable;
  }
  [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)]
  public static extern int RmStartSession(out uint session,uint flags,StringBuilder key);
  [DllImport("rstrtmgr.dll")]
  public static extern int RmRegisterResources(uint session,uint files,IntPtr names,uint count,Unique[] apps,uint services,IntPtr list);
  [DllImport("rstrtmgr.dll")]
  public static extern int RmGetList(uint session,out uint needed,ref uint size,[In,Out] Info[] apps,out uint reasons);
  [DllImport("rstrtmgr.dll")]
  public static extern int RmShutdown(uint session,uint flags,IntPtr callback);
  [DllImport("rstrtmgr.dll")]
  public static extern int RmEndSession(uint session);
  public static void Bind(uint session,uint pid,long start) {
    var app=new Unique {pid=pid};
    app.time.dwLowDateTime=unchecked((int)start);
    app.time.dwHighDateTime=(int)(start>>32);
    int rc=RmRegisterResources(session,0,IntPtr.Zero,1,new[]{app},0,IntPtr.Zero);
    if(rc!=0) throw new Exception("Register: "+rc);
    uint needed, size=8, reasons;
    Info[] apps=new Info[size];
    rc=RmGetList(session,out needed,ref size,apps,out reasons);
    if(rc!=0 || reasons!=0 || size!=1 || apps[0].process.pid!=pid)
      throw new Exception("Unexpected affected process set: "+rc+"/"+size+"/"+reasons);
  }
}
'@
Assert-CurrentTurn
Assert-Processes
$sid=[uint32]0
if ([DeckRestart]::RmStartSession([ref]$sid,0,[Text.StringBuilder]::new(33))) { throw 'No restart manager session' }
try {
  $app=Get-Process -Id $p.app
  [DeckRestart]::Bind($sid,$p.app,$app.StartTime.ToFileTimeUtc())
  $start=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $until=$p.expires
  $nonce=[guid]::NewGuid().ToString()
  Save-Evidence ready @{watcher=$PID; identity=(Get-Process -Id $PID).StartTime.ToFileTimeUtc().ToString(); nonce=$nonce; thread=$p.thread; turn=$p.turn; start=$start; expires=$until}
  while (!(Test-Path -LiteralPath "$dir\decision.json")) {
    if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $until-45000) { return }
    Start-Sleep -Milliseconds 300
  }
  $go=Read-Record decision
  if ($go.action -eq 'cancel') { return }
  if ($go.nonce -ne $nonce -or $go.thread -ne $p.thread -or $go.action -ne 'restart') { throw 'Invalid launch receipt' }
  Assert-Processes
  Assert-CurrentTurn
  if ((Now-Millis) -ge $until-45000 -or (Get-FileHash -LiteralPath $Plan).Hash -ne $binding) { return }
  Save-Evidence requested @{time=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); app=$p.app; turn=$p.turn}
  # Zero flags requests normal shutdown. Do not force termination or retry.
  $rc=[DeckRestart]::RmShutdown($sid,0,[IntPtr]::Zero)
  Save-Evidence result @{code=$rc}
  while ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -lt $until) {
    if (!(Get-Process -Id $p.processes.id -ErrorAction SilentlyContinue)) {
      Save-Evidence offline @{time=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); old=$p.processes.id}
      # Electron helpers may outlive the main process. Wait for them to drain.
      $drainUntil=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()+5000
      while (Get-Process -Name ChatGPT -ErrorAction SilentlyContinue) {
        if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $until) { return }
        # Activate the registered single-instance app even if an old helper lingers.
        if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $drainUntil) { break }
        Start-Sleep -Milliseconds 300
      }
      if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge $until) { return }
      Save-Evidence launching @{time=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
      Start-Process explorer.exe -ArgumentList 'shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App' -WindowStyle Hidden
      Save-Evidence launched @{time=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
      return
    }
    if ($rc -ne 0 -and (Get-Process -Id $p.app -ErrorAction SilentlyContinue)) { return }
    Start-Sleep -Milliseconds 400
  }
} finally { [void][DeckRestart]::RmEndSession($sid) }
} finally { $lock.Dispose() }
