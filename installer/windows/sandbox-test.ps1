# Test of the HemWeb CMS MSIs in Windows Sandbox (run by sandbox-test.wsb as the logon command).
# C:\out = installer\out (the MSIs, read-only), C:\test = installer\out\sandbox (results).
$ErrorActionPreference = 'Continue'
$R = 'C:\test\results'
New-Item -ItemType Directory -Force -Path $R | Out-Null
Start-Transcript -Path "$R\transcript.txt" | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, UIAutomationClient, UIAutomationTypes
$A = [Windows.Automation.AutomationElement]
$summary = [ordered]@{}
$V = (Get-ChildItem 'C:\out\HemWebCMS-*-nl.msi' | Sort-Object LastWriteTime | Select-Object -Last 1).Name -replace '^HemWebCMS-(.+)-nl\.msi$', '$1'
$summary.version = $V
function Shot([string]$Name) {
  $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
  $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
  $bmp.Save("$R\$Name.png"); $g.Dispose(); $bmp.Dispose()
}
function Setup-Window {
  for ($i = 0; $i -lt 60; $i++) {
    $w = $A::RootElement.FindFirst([Windows.Automation.TreeScope]::Children, (New-Object Windows.Automation.PropertyCondition($A::ClassNameProperty, 'MsiDialogCloseClass')))
    if ($w) { return $w }
    Start-Sleep -Milliseconds 500
  }
  return $null
}
function Controls($w, $type) { $w.FindAll([Windows.Automation.TreeScope]::Descendants, (New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, $type))) }
function Click($w, [string]$Pattern) {
  foreach ($b in (Controls $w ([Windows.Automation.ControlType]::Button))) {
    if ($b.Current.Name -match $Pattern -and $b.Current.IsEnabled) { $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); return $true }
  }
  Write-Host "no button $Pattern"; return $false
}
function Check($w, [string]$Pattern, [bool]$On) {
  foreach ($c in (Controls $w ([Windows.Automation.ControlType]::CheckBox))) {
    if ($c.Current.Name -match $Pattern) {
      $t = $c.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern)
      if (($t.Current.ToggleState -eq 'On') -ne $On) { $t.Toggle() }
      return
    }
  }
  Write-Host "no checkbox $Pattern"
}
function Type-Into($w, [int]$Index, [string]$Text) {
  $edits = @(Controls $w ([Windows.Automation.ControlType]::Edit))
  if ($edits.Count -le $Index) { Write-Host "no edit field $Index"; return }
  $edits[$Index].SetFocus(); Start-Sleep -Milliseconds 300
  [Windows.Forms.SendKeys]::SendWait('^a'); [Windows.Forms.SendKeys]::SendWait($Text); [Windows.Forms.SendKeys]::SendWait('{TAB}')
}
# wait (up to $Seconds) until the setup window shows an enabled button whose name matches; returns the window
function Wait-Button([string]$Pattern, [int]$Seconds = 300) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $w = Setup-Window
    if ($w) { foreach ($b in (Controls $w ([Windows.Automation.ControlType]::Button))) { if ($b.Current.Name -match $Pattern -and $b.Current.IsEnabled) { return $w } } }
    Start-Sleep -Milliseconds 700
  }
  Write-Host "timed out waiting for $Pattern"; return (Setup-Window)
}
# wait until some text on the setup window matches
function Wait-Text([string]$Pattern, [int]$Seconds = 120) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $w = Setup-Window
    if ($w) { foreach ($t in (Controls $w ([Windows.Automation.ControlType]::Text))) { if ($t.Current.Name -match $Pattern) { return $w } } }
    Start-Sleep -Milliseconds 700
  }
  Write-Host "timed out waiting for text $Pattern"; return (Setup-Window)
}
function Wait-Url([string]$Url, [int]$Seconds) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    try { $r = Invoke-WebRequest -UseBasicParsing $Url -TimeoutSec 5 -MaximumRedirection 0; return $r.StatusCode } catch { if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode } }
    Start-Sleep -Seconds 3
  }
  return 0
}
function Status { $f = 'C:\ProgramData\HemWeb CMS\setup-status.json'; if (Test-Path $f) { Get-Content $f -Raw | ConvertFrom-Json } }

# ---- 1. the Dutch wizard, page by page with the keyboard (screenshots), cancelled on the summary page
function Keys([string]$k) { [Windows.Forms.SendKeys]::SendWait($k); Start-Sleep -Milliseconds 400 }
$t0 = Get-Date
$p = Start-Process msiexec.exe -ArgumentList '/i', "C:\out\HemWebCMS-$V-nl.msi", '/l*v', "$R\msi-nl-ui.log" -PassThru
$wsh = New-Object -ComObject WScript.Shell
# the welcome page is ready when Windows has checked the package and the wizard has computed the space
$log = "$R\msi-nl-ui.log"
$deadline = (Get-Date).AddMinutes(8)
while ((Get-Date) -lt $deadline -and -not ((Test-Path $log) -and (Select-String -Path $log -Pattern 'Doing action: WelcomeDlg' -Quiet))) { Start-Sleep 2 }
$summary.ui_welcome_seconds = [int]((Get-Date) - $t0).TotalSeconds
Start-Sleep 3; [void]$wsh.AppActivate($p.Id); Start-Sleep 1; Shot '01-welcome'
Keys '{ENTER}'; Start-Sleep 3; Shot '02-licence'
Keys '{TAB}'; Keys ' '; Start-Sleep 1; Shot '02b-licence-accepted'; Keys '{ENTER}'; Start-Sleep 3; Shot '03-folder'
Keys '{ENTER}'; Start-Sleep 5; Shot '04-settings'
Keys 'shop.example.com'; Keys '{TAB}'; Keys 'owner@example.com'; Keys '{TAB}'; Start-Sleep 1; Shot '05-settings-filled'
Keys '{ENTER}'; Start-Sleep 3; Shot '06-ready'
# nothing is installed yet on the summary page: close the wizard
Get-Process msiexec -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Stop-Process -Force
Start-Sleep 5

# ---- 1b. the Dutch MSI without the wizard (progress bar only): domain, mail server, HTTPS off (no DNS here)
$t1 = Get-Date
$p = Start-Process msiexec.exe -ArgumentList '/i', "C:\out\HemWebCMS-$V-nl.msi", '/qb', 'DOMAIN=shop.example.com', 'ADMINEMAIL=owner@example.com', 'USEHTTPS=0', '/l*v', "$R\msi-nl.log" -Wait -PassThru
$summary.install_seconds = [int]((Get-Date) - $t1).TotalSeconds
$summary.nl_exit = $p.ExitCode
$summary.nl_service = "$((Get-Service hemweb-cms -ErrorAction SilentlyContinue).Status)"
$summary.nl_http = Wait-Url 'http://127.0.0.1:3000/admin/' 120
# the mail server, installed by the task after the MSI
$deadline = (Get-Date).AddMinutes(12)
do { Start-Sleep 10; $s = Status } while (($s.mail -eq 'pending' -or $s.mail -eq 'running') -and (Get-Date) -lt $deadline)
$summary.nl_status = $s
$summary.hmail_service = "$((Get-Service hMailServer -ErrorAction SilentlyContinue).Status)"
$tool = 'C:\ProgramData\HemWeb CMS\tools\mailbox.ps1'
if (Test-Path $tool) {
  $summary.mailbox_add = ('{"action":"add","address":"info@shop.example.com","password":"Een-lang-wachtwoord-1"}' | powershell -NoProfile -ExecutionPolicy Bypass -File $tool)
  $summary.mailbox_list = ('{"action":"list"}' | powershell -NoProfile -ExecutionPolicy Bypass -File $tool)
}
try { $c = New-Object Net.Sockets.TcpClient('127.0.0.1', 143); $sr = New-Object IO.StreamReader($c.GetStream()); $summary.imap_banner = $sr.ReadLine(); $c.Close() } catch { $summary.imap_banner = "$_" }
$summary.env_keys = (Get-Content 'C:\ProgramData\HemWeb CMS\site\.env' | Where-Object { $_ -match '^[A-Z_]+=' } | ForEach-Object { ($_ -split '=')[0] }) -join ','
$summary.env_acl = (icacls 'C:\ProgramData\HemWeb CMS\site\.env' | Out-String).Trim()
$summary.firewall = (Get-NetFirewallRule -DisplayName 'HemWeb CMS *' -ErrorAction SilentlyContinue | ForEach-Object DisplayName) -join ','
$summary.shortcuts = (Get-ChildItem 'C:\ProgramData\Microsoft\Windows\Start Menu\Programs\HemWeb CMS' -ErrorAction SilentlyContinue | ForEach-Object Name) -join ','
Copy-Item 'C:\ProgramData\HemWeb CMS\logs\*' $R -ErrorAction SilentlyContinue
Copy-Item 'C:\ProgramData\HemWeb CMS\dns-records.txt' $R -ErrorAction SilentlyContinue

# ---- 1c. the tray icon and the actions it runs (setup.ps1 phases)
$Tools = 'C:\Program Files\HemWeb CMS\tools'
$summary.tray_runkey = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue).'HemWeb CMS'
$summary.info_json = Get-Content 'C:\ProgramData\HemWeb CMS\info.json' -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
$st = Start-Process "$Tools\HemWebCMS-Tray.exe" -ArgumentList '--selftest', "$R\tray-selftest.json" -Wait -PassThru
$summary.tray_selftest_exit = $st.ExitCode
$summary.tray_selftest = Get-Content "$R\tray-selftest.json" -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
Start-Process "$Tools\HemWebCMS-Tray.exe"; Start-Sleep 8
$summary.tray_running = [bool](Get-Process HemWebCMS-Tray -ErrorAction SilentlyContinue)
Shot 'tray'
function Phase([string]$Name, [string[]]$More = @()) {
  $p = Start-Process powershell.exe -ArgumentList (@('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$Tools\setup.ps1", '-Phase', $Name) + $More) -Wait -PassThru -WindowStyle Hidden
  $p.ExitCode
}
$summary.phase_restart = Phase 'restart'
$summary.after_restart_http = Wait-Url 'http://127.0.0.1:3000/admin/' 120
$summary.phase_settings = Phase 'settings' @('-Domain', 'shop.example.com', '-AdminEmail', 'owner@example.com', '-Port', '3060', '-Https', '0')
$summary.after_settings_http = Wait-Url 'http://127.0.0.1:3060/admin/' 120
$summary.after_settings_port = (Get-Content 'C:\ProgramData\HemWeb CMS\info.json' -Raw | ConvertFrom-Json).port
$summary.phase_mail_restart = Phase 'mail-restart'
$summary.phase_stop = Phase 'stop'
$summary.after_stop_service = "$((Get-Service hemweb-cms).Status)"
$summary.phase_start = Phase 'start'
$summary.after_start_http = Wait-Url 'http://127.0.0.1:3060/admin/' 120

# ---- 2. uninstall: service and firewall rules gone, the site's data kept
$u = Start-Process msiexec.exe -ArgumentList '/x', "C:\out\HemWebCMS-$V-nl.msi", '/qn', '/l*v', "$R\msi-nl-uninstall.log" -Wait -PassThru
$summary.uninstall_exit = $u.ExitCode
$summary.after_uninstall_service = [bool](Get-Service hemweb-cms -ErrorAction SilentlyContinue)
$summary.after_uninstall_files = Test-Path 'C:\Program Files\HemWeb CMS\app'
$summary.after_uninstall_data = Test-Path 'C:\ProgramData\HemWeb CMS\site\data\cms.sqlite'
$summary.after_uninstall_firewall = [bool](Get-NetFirewallRule -DisplayName 'HemWeb CMS *' -ErrorAction SilentlyContinue)
$summary.after_uninstall_tray = [bool](Get-Process HemWebCMS-Tray -ErrorAction SilentlyContinue)
$summary.after_uninstall_runkey = [bool](Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue).'HemWeb CMS'

# ---- 3. the English MSI silently, no domain, port 3050, on the kept data with a new .env
Remove-Item 'C:\ProgramData\HemWeb CMS\site\.env' -Force
$e = Start-Process msiexec.exe -ArgumentList '/i', "C:\out\HemWebCMS-$V-en.msi", '/qn', 'PORT=3050', 'INSTALLMAIL=0', '/l*v', "$R\msi-en.log" -Wait -PassThru
$summary.en_exit = $e.ExitCode
$summary.en_http = Wait-Url 'http://127.0.0.1:3050/admin/' 120
$summary.en_status = Status

# ---- 4. the full uninstaller of the tray (as the tray runs it: a copy in TEMP), with the data and hMailServer
Copy-Item "$Tools\setup.ps1" "$env:TEMP\hemweb-cms-uninstall.ps1" -Force
$t4 = Get-Date
$x = Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$env:TEMP\hemweb-cms-uninstall.ps1", '-Phase', 'uninstall-all', '-RemoveData', '-RemoveMail' -Wait -PassThru -WindowStyle Hidden
$summary.uninstall_all_exit = $x.ExitCode
$summary.uninstall_all_seconds = [int]((Get-Date) - $t4).TotalSeconds
$summary.after_all_product = [bool](Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall' | Get-ItemProperty | Where-Object DisplayName -eq 'HemWeb CMS')
$summary.after_all_programfiles = Test-Path 'C:\Program Files\HemWeb CMS'
$summary.after_all_programdata = Test-Path 'C:\ProgramData\HemWeb CMS'
$summary.after_all_hmail = [bool](Get-Service hMailServer -ErrorAction SilentlyContinue)
$summary.after_all_registry = Test-Path 'HKLM:\SOFTWARE\HemWeb\HemWeb CMS'
Copy-Item "$env:TEMP\hemweb-cms-last-error.txt" $R -ErrorAction SilentlyContinue
$summary | ConvertTo-Json -Depth 4 | Set-Content "$R\summary.json"
Set-Content "$R\done.txt" 'done'
Stop-Transcript | Out-Null
