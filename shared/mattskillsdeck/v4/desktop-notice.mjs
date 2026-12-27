import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

// Model-request observers do not have a UI output channel in Codex. A short,
// non-activating window also covers hosted tools that skip PreToolUse.
// No user, project, transcript, or model text is passed to PowerShell.
const show = `
  $ErrorActionPreference='Stop'
  Add-Type -AssemblyName PresentationFramework
  $w=New-Object Windows.Window
  $w.Title='MattSkillsDeck'
  $w.WindowStyle='None'
  $w.ResizeMode='NoResize'
  $w.ShowInTaskbar=$false
  $w.ShowActivated=$false
  $w.Focusable=$false
  $w.Topmost=$true
  $w.Width=360
  $w.Height=88
  $w.Background='#152438'
  $area=[Windows.SystemParameters]::WorkArea
  $w.Left=$area.Right-$w.Width-16
  $w.Top=$area.Bottom-$w.Height-16
  $panel=New-Object Windows.Controls.StackPanel
  $panel.Margin='16,12,12,10'
  foreach($line in @($env:DECK_USAGE_TITLE,$env:DECK_USAGE_DETAIL)){
    $text=New-Object Windows.Controls.TextBlock
    $text.FontSize=14
    $text.Foreground='#F1F5FF'
    if($panel.Children.Count -eq 0){
      $text.FontSize=17
      $text.FontWeight='SemiBold'
      $text.Foreground='#FFD681'
      $text.Margin='0,0,0,7'
    }
    $text.Text=$line
    [void]$panel.Children.Add($text)
  }
  $w.Content=$panel
  $timer=New-Object Windows.Threading.DispatcherTimer
  $timer.Interval=[TimeSpan]::FromSeconds(10)
  $timer.Add_Tick({$timer.Stop();$w.Close()})
  $w.Add_Closed({$w.Dispatcher.InvokeShutdown()})
  $w.Show()
  $timer.Start()
  [Windows.Threading.Dispatcher]::Run()
`

export function desktopNotice(host,state) {
  if(process.platform!=='win32' || !['Codex','DSH'].includes(host) ||
      !Number.isFinite(state.percent) || state.percent<state.limits.warn) return
  const percent=Math.floor(state.percent*100)/100
  const title=host+'   上下文已用 '+percent+'%'
  const detail=state.locked ? '已触发交接保护，请核对接手回执。' :
    state.relayEligible || state.autonomous ? '未完成任务达到 '+state.limits.force+'% 时自动交接，原权限不变。' :
    '请保存当前进度。此会话未启用自动交接。'
  const {SystemRoot,TEMP,TMP}=process.env
  if(!SystemRoot) return
  try {
    const env={SystemRoot,TEMP,TMP,DECK_USAGE_TITLE:title,DECK_USAGE_DETAIL:detail}
    // The long-lived DSH host can own its own notification process.
    if (host==='DSH') return showWindow(env)
    // Windows PowerShell exits before loading WPF when directly detached.
    // Give it a short-lived console-free Node parent independent of the hook.
    const child=spawn(process.execPath,[fileURLToPath(import.meta.url)],{
      env,cwd:SystemRoot,stdio:'ignore',windowsHide:true,detached:true})
    child.on('error',()=>{})
    child.unref()
  } catch { /* The pressure guard must work even if the UI is unavailable. */ }
}

function showWindow(env) {
  const child=spawn(join(env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-STA','-Command',show],
    {env,cwd:env.SystemRoot,stdio:'ignore',windowsHide:true,timeout:20000})
  child.on('error',()=>{})
}

if(process.platform==='win32' && process.argv[1] &&
    import.meta.url===pathToFileURL(process.argv[1]).href && process.env.DECK_USAGE_TITLE) showWindow(process.env)
