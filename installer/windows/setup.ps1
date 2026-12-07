# HemWeb CMS for Windows: the configuration the MSI runs (Windows PowerShell 5.1, as SYSTEM).
#
#   -Phase install    from the MSI, after the files and the service are in place: the site folder and its .env (kept when
#                     it is there), the firewall, the CMS service started and checked; with the mail server chosen, a
#                     one-time task for the mail phase
#   -Phase mail       that task, as soon as the MSI has finished (an MSI can't run other installers itself): the Visual
#                     C++ runtime, hMailServer, the domain with DKIM, noreply@ and postmaster@, IMAP for the webmail, the
#                     mailbox tool and, with HTTPS, the mail certificate from the CMS's Let's Encrypt certificate
#   -Phase uninstall  from the MSI on removal: firewall rules and tasks. The site's data and hMailServer stay.
#
# From the tray app (elevated): restart, start, stop; settings (domain, email, port, HTTPS: the .env, firewall and
# a restart); mail (set up or repair the mail server now); mail-restart; uninstall-all [-RemoveData] [-RemoveMail]
# (removes HemWeb CMS through Windows Installer, and on request the site's data and hMailServer; run from a copy).
# Every phase that changes something writes %ProgramData%\HemWeb CMS\info.json: the settings without secrets, for
# the tray app (the .env is only readable for SYSTEM and administrators).
#
# Program files: <InstallDir>\app (the CMS), node, tools (this script, WinSW), redist (hMailServer, VC++ runtime).
# The site: %ProgramData%\HemWeb CMS\site (.env, data\: database, uploads, certificates). Log: ...\logs\setup.log
param(
  [string]$Phase = 'install',
  [string]$InstallDir = '',
  [string]$Port = '3000',
  [string]$Domain = '',
  [string]$AdminEmail = '',
  [string]$Mail = '',
  [string]$Https = '',
  [string]$Firewall = '',
  [string]$Lang = 'en',
  [switch]$RemoveData,
  [switch]$RemoveMail
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if (-not $InstallDir) { $InstallDir = Split-Path -Parent $PSScriptRoot }
$InstallDir = $InstallDir.TrimEnd('\', '.', ' ')
$Data = Join-Path $env:ProgramData 'HemWeb CMS'
$Site = Join-Path $Data 'site'
$Logs = Join-Path $Data 'logs'
$Keys = Join-Path $Data 'keys'
$MailDir = Join-Path $Data 'mail'
$Tools = Join-Path $Data 'tools'
$Node = Join-Path $InstallDir 'node\node.exe'
$Service = 'hemweb-cms'
$StatusFile = Join-Path $Data 'setup-status.json'
New-Item -ItemType Directory -Force -Path $Data, $Site, $Logs, $Keys, $MailDir, $Tools | Out-Null
try { Start-Transcript -Path (Join-Path $Logs 'setup.log') -Append | Out-Null } catch { }
Write-Host "== HemWeb CMS setup, phase $Phase, $(Get-Date -Format s)"

# ---------------------------------------------------------------- settings from the installer
$Domain = ([string]$Domain).Trim().ToLower() -replace '^https?://', '' -replace '[/:].*$', ''
if ($Domain -and $Domain -notmatch '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$') {
  Write-Host "Not a domain name, ignored: $Domain"; $Domain = ''
}
$BaseDomain = $Domain -replace '^www\.', ''
$AdminEmail = ([string]$AdminEmail).Trim()
if ($AdminEmail -and $AdminEmail -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') { Write-Host "Not an email address, ignored: $AdminEmail"; $AdminEmail = '' }
$PortNumber = 3000
if ([int]::TryParse([string]$Port, [ref]$PortNumber) -eq $false -or $PortNumber -lt 1 -or $PortNumber -gt 65535) { $PortNumber = 3000 }
$UseHttps = ($Https -eq '1') -and [bool]$Domain
$UseMail = ($Mail -eq '1') -and [bool]$Domain
$UseFirewall = ($Firewall -eq '1')
$Lang = if ($Lang -like 'nl*') { 'nl' } else { 'en' }

# ---------------------------------------------------------------- helpers
function Lock([string]$Path) { & icacls $Path /inheritance:r /grant:r 'SYSTEM:(OI)(CI)(F)' 'Administrators:(OI)(CI)(F)' | Out-Null }
function Lock-File([string]$Path) { & icacls $Path /inheritance:r /grant:r 'SYSTEM:(F)' 'Administrators:(F)' | Out-Null }
function New-Secret([int]$Bytes = 32) {
  $b = New-Object byte[] $Bytes
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return (($b | ForEach-Object { $_.ToString('x2') }) -join '')
}
function New-Password {
  $b = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return ([Convert]::ToBase64String($b) -replace '[^A-Za-z0-9]', 'x')
}
function Read-Env {
  $h = @{}
  $f = Join-Path $Site '.env'
  if (Test-Path $f) {
    foreach ($line in [IO.File]::ReadAllLines($f)) {
      if ($line -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$' -and -not $line.TrimStart().StartsWith('#')) { $h[$Matches[1]] = $Matches[2].Trim() }
    }
  }
  return $h
}
function Set-Status([string]$Key, [string]$Value, [string]$Message = '') {
  $s = @{}
  if (Test-Path $StatusFile) { try { (Get-Content $StatusFile -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $s[$_.Name] = $_.Value } } catch { } }
  $s[$Key] = $Value
  if ($Message) { $s["$Key`_message"] = $Message }
  $s['updated'] = (Get-Date -Format s)
  [IO.File]::WriteAllText($StatusFile, ($s | ConvertTo-Json -Depth 3))
}
function Run([string]$File, [string[]]$Arguments, [int[]]$Ok = @(0)) {
  $p = Start-Process -FilePath $File -ArgumentList $Arguments -Wait -PassThru -NoNewWindow
  if ($Ok -notcontains $p.ExitCode) { throw "$(Split-Path -Leaf $File) exited with $($p.ExitCode)" }
  return $p.ExitCode
}
# the address the CMS answers on from this machine
function Local-Url { $e = Read-Env; if ($e['HTTPS'] -eq 'on') { $hp = if ($e['HTTP_PORT']) { $e['HTTP_PORT'] } else { '80' }; return "http://127.0.0.1:$hp/" } else { $p = if ($e['PORT']) { $e['PORT'] } else { '3000' }; return "http://127.0.0.1:$p/" } }

# set and remove keys in the site's .env, keeping every other line as it is
function Set-EnvKeys([hashtable]$Set, [string[]]$Remove = @()) {
  $f = Join-Path $Site '.env'
  $lines = if (Test-Path $f) { [Collections.Generic.List[string]]([IO.File]::ReadAllLines($f)) } else { New-Object 'Collections.Generic.List[string]' }
  $done = @{}
  for ($i = $lines.Count - 1; $i -ge 0; $i--) {
    if ($lines[$i] -match '^\s*([A-Za-z0-9_]+)\s*=') {
      $k = $Matches[1]
      if ($Remove -contains $k -or ($Set.ContainsKey($k) -and $done[$k])) { $lines.RemoveAt($i) }
      elseif ($Set.ContainsKey($k)) { $lines[$i] = "$k=$($Set[$k])"; $done[$k] = $true }
    }
  }
  foreach ($k in $Set.Keys) { if (-not $done[$k] -and $Set[$k] -ne $null) { $lines.Add("$k=$($Set[$k])") } }
  [IO.File]::WriteAllText($f, (($lines -join "`r`n") + "`r`n"))
  Lock-File $f
}
# the HTTPS settings: Let's Encrypt for the domain, and www. or the bare domain when that name points here too (a name
# Let's Encrypt can't reach would stop the whole certificate)
function Https-Keys([string]$Name, [string]$Email) {
  $base = $Name -replace '^www\.', ''
  $names = @($Name)
  $other = if ($Name -like 'www.*') { $base } else { "www.$Name" }
  try {
    $a = @(Resolve-DnsName -Name $Name -Type A -ErrorAction Stop | Where-Object { $_.IPAddress } | ForEach-Object { $_.IPAddress })
    $b = @(Resolve-DnsName -Name $other -Type A -ErrorAction Stop | Where-Object { $_.IPAddress } | ForEach-Object { $_.IPAddress })
    if ($a.Count -and $b.Count -and (Compare-Object $a $b -IncludeEqual -ExcludeDifferent)) { $names += $other }
  } catch { Write-Host "DNS for $other not checked or not there: only $Name gets a certificate" }
  $h = [ordered]@{ HTTPS = 'on'; HTTPS_PORT = '443'; HTTP_PORT = '80'; HTTPS_DOMAINS = ($names -join ','); ACME_AGREE = '1' }
  if ($Email) { $h['ACME_EMAIL'] = $Email }
  return $h
}
$HttpsKeyNames = @('HTTPS', 'HTTPS_PORT', 'HTTP_PORT', 'HTTPS_DOMAINS', 'ACME_AGREE', 'ACME_EMAIL')
function Mail-Keys([string]$Base) {
  return [ordered]@{ SMTP_HOST = '127.0.0.1'; SMTP_PORT = '587'; SMTP_SECURITY = 'none'; SMTP_USER = "noreply@$Base"; SMTP_PASS = (New-Password);
    MAIL_FROM = "noreply@$Base"; IMAP_HOST = '127.0.0.1'; IMAP_PORT = '143'; MAILBOX_TOOL = (Join-Path $Tools 'mailbox.ps1') }
}
# what the tray app may know (no secrets), readable for every user
function Write-Info {
  $e = Read-Env
  $https = $e['HTTPS'] -eq 'on'
  $version = ''
  try { $version = (Get-Content (Join-Path $InstallDir 'app\package.json') -Raw | ConvertFrom-Json).version } catch { }
  $local = if ($https) { 'http://localhost/admin/' } else { "http://localhost:$(if ($e['PORT']) { $e['PORT'] } else { '3000' })/admin/" }
  $info = [ordered]@{
    version = $version; siteUrl = $e['SITE_URL']; adminUrl = $local; domain = $e['SITE_DOMAIN']; host = (($e['HTTPS_DOMAINS'] -split ',')[0]);
    port = $e['PORT']; https = $https; mail = [bool]$e['MAILBOX_TOOL']; email = $e['OWNER_EMAIL']; lang = $e['SITE_LANG']; updated = (Get-Date -Format s)
  }
  [IO.File]::WriteAllText((Join-Path $Data 'info.json'), ($info | ConvertTo-Json))
  # the same for Windows Installer, so an upgrade or repair shows these settings
  $reg = 'HKLM:\SOFTWARE\HemWeb\HemWeb CMS'
  if (Test-Path $reg) {
    Set-ItemProperty $reg -Name Domain -Value ([string]$info.host -replace '^$', [string]$info.domain)
    Set-ItemProperty $reg -Name AdminEmail -Value ([string]$info.email)
    Set-ItemProperty $reg -Name Port -Value ([string]$info.port)
  }
}
# (re)start the CMS service and wait until it answers
function Start-Cms {
  $url = (Local-Url) + 'admin/'
  $svc = Get-Service -Name $Service -ErrorAction SilentlyContinue
  if (-not $svc) { Set-Status 'cms' 'failed' 'the service HemWeb CMS is not installed'; return $false }
  if ($svc.Status -eq 'Running') { Restart-Service -Name $Service -Force } else {
    $busy = $null
    try { $busy = Get-NetTCPConnection -State Listen -LocalPort ([int]([uri]$url).Port) -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -ne 0 } | Select-Object -First 1 } catch { }
    if ($busy) { Write-Host "Port $(([uri]$url).Port) is in use by process $($busy.OwningProcess): the CMS may not start" }
    Start-Service -Name $Service
  }
  $up = $false; $deadline = (Get-Date).AddMinutes(3)
  do {
    try { Invoke-WebRequest -UseBasicParsing $url -TimeoutSec 10 -MaximumRedirection 0 | Out-Null; $up = $true }
    catch { if ($_.Exception.Response) { $up = $true } else { Start-Sleep -Seconds 3 } }
  } while (-not $up -and (Get-Date) -lt $deadline)
  if ($up) { Set-Status 'cms' 'ok' "answers on $url"; Write-Host "The CMS answers on $url" }
  else {
    $err = Get-ChildItem $Logs -Filter "$Service*.err.log" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    $tail = if ($err) { (Get-Content $err.FullName -Tail 10) -join ' | ' } else { 'no error log' }
    Set-Status 'cms' 'failed' "does not answer on $url : $tail"
    Write-Host "The CMS does not answer on $url : $tail"
  }
  return $up
}
function Set-Firewall([bool]$Https, [int]$WebPort, [bool]$MailOn) {
  Get-NetFirewallRule -DisplayName 'HemWeb CMS *' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  $web = if ($Https) { @(80, 443) } else { @($WebPort) }
  New-NetFirewallRule -DisplayName 'HemWeb CMS web' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $web | Out-Null
  if ($MailOn) { New-NetFirewallRule -DisplayName 'HemWeb CMS mail' -Direction Inbound -Action Allow -Protocol TCP -LocalPort @(25, 465, 587, 993) | Out-Null }
  Write-Host "Firewall: web $($web -join ', ')$(if ($MailOn) { ', mail 25, 465, 587, 993' })"
}

# ---------------------------------------------------------------- phase: install
function Install-Phase {
  Lock $Keys
  $envFile = Join-Path $Site '.env'
  if (Test-Path $envFile) {
    Write-Host ".env is there already: kept (change settings there and restart the service 'HemWeb CMS')"
  } else {
    $siteUrl = if ($UseHttps) { "https://$Domain" } elseif ($Domain) { "http://$($Domain):$PortNumber" } else { "http://localhost:$PortNumber" }
    $lines = @(
      "# HemWeb CMS, written by the Windows installer on $(Get-Date -Format 'yyyy-MM-dd HH:mm').",
      "# Change a setting here, then restart the Windows service 'HemWeb CMS'.",
      'NODE_ENV=production',
      "SITE_URL=$siteUrl",
      "SITE_LANG=$Lang",
      "PORT=$PortNumber",
      'HEMWEB_CMS_EXTERNAL=1',            # the CMS is updated by a new MSI, not by itself
      "HEMWEB_SERVICE_NAME=$Service",
      'HEMWEB_SUPERVISED=1',
      'HEMWEB_RESTART_EXIT_CODE=75',      # a restart from the admin: exit 75, the service starts it again
      "PASSWORD_PEPPER=$(New-Secret 32)",
      "PASSWORD_SALT=$(New-Secret 16)",
      "APP_SECRET=$(New-Secret 32)"
    )
    if ($AdminEmail) { $lines += "OWNER_EMAIL=$AdminEmail" }
    if ($Domain) { $lines += "SITE_DOMAIN=$BaseDomain" }
    if ($UseHttps) { $h = Https-Keys $Domain $AdminEmail; foreach ($k in $h.Keys) { $lines += "$k=$($h[$k])" } }
    if ($UseMail) { $m = Mail-Keys $BaseDomain; foreach ($k in $m.Keys) { $lines += "$k=$($m[$k])" } }
    [IO.File]::WriteAllText($envFile, (($lines -join "`r`n") + "`r`n"))   # UTF-8 without BOM
    Lock-File $envFile
    Write-Host ".env written for $siteUrl"
  }
  Lock $Site

  if ($UseFirewall) { Set-Firewall $UseHttps $PortNumber $UseMail }
  Write-Info
  Start-Cms | Out-Null

  # the mail server: as soon as the MSI is done
  if ($UseMail) {
    Set-Status 'mail' 'pending' 'installing after the MSI'
    $taskArgs = "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $InstallDir 'tools\setup.ps1')`" -Phase mail -InstallDir `"$InstallDir`" -Domain `"$Domain`" -AdminEmail `"$AdminEmail`" -Https `"$(if ($UseHttps) { '1' })`""
    $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument $taskArgs
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddSeconds(30)
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1)
    Register-ScheduledTask -TaskName 'HemWeb CMS mail setup' -Action $action -Trigger $trigger -Settings $settings -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
    Write-Host 'Mail server: set up by the task "HemWeb CMS mail setup" in a moment'
  }
}

# ---------------------------------------------------------------- phase: mail
$HmailPwFile = Join-Path $Keys 'hmail-admin.txt'
function Get-HmailPassword {
  if (-not (Test-Path $HmailPwFile)) { [IO.File]::WriteAllText($HmailPwFile, (New-Password)); Lock-File $HmailPwFile }
  return ([IO.File]::ReadAllText($HmailPwFile)).Trim()
}
function Get-Hmail {
  $app = New-Object -ComObject hMailServer.Application
  if (-not $app.Authenticate('Administrator', (Get-HmailPassword))) { throw 'hMailServer did not accept its administrator password' }
  return $app
}
function Lock-Mail([string]$File) { Lock-File $File; & icacls $File /grant 'NT SERVICE\hMailServer:(R)' | Out-Null }

function Mail-Phase {
  $e = Read-Env
  if (-not $script:Domain) { $script:Domain = (($e['HTTPS_DOMAINS'] -split ',')[0]); if (-not $script:Domain) { $script:Domain = $e['SITE_DOMAIN'] } }
  if (-not $script:Domain) { throw 'No domain name: set one under Settings first' }
  $script:BaseDomain = $script:Domain -replace '^www\.', ''
  if (-not $script:AdminEmail) { $script:AdminEmail = $e['OWNER_EMAIL'] }
  if (-not $script:Https -and $e['HTTPS'] -eq 'on') { $script:Https = '1' }
  # an MSI holds the Windows Installer until it has finished: wait for it (the VC++ runtime is an installer too)
  $deadline = (Get-Date).AddMinutes(30)
  while ((Get-Date) -lt $deadline) {
    $m = $null
    if (-not [Threading.Mutex]::TryOpenExisting('Global\_MSIExecute', [ref]$m)) { break }
    $m.Dispose(); Start-Sleep -Seconds 5
  }
  Set-Status 'mail' 'running' 'installing the mail server'
  $redist = Join-Path $InstallDir 'redist'
  $vc = Join-Path $redist 'vc_redist.x64.exe'
  if (Test-Path $vc) {
    $code = Run $vc @('/install', '/quiet', '/norestart') @(0, 1638, 3010, 1618)
    if ($code -eq 1618) { Start-Sleep -Seconds 60; Run $vc @('/install', '/quiet', '/norestart') @(0, 1638, 3010) | Out-Null }
    Write-Host "Visual C++ runtime: exit $code"
  }
  if (-not (Get-Service -Name 'hMailServer' -ErrorAction SilentlyContinue)) {
    $exe = Get-ChildItem $redist -Filter 'hMailServer-*.exe' | Select-Object -First 1
    if (-not $exe) { throw 'hMailServer setup not found in the redist folder' }
    Run $exe.FullName @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', "/ADMINPASSWORD=$(Get-HmailPassword)") | Out-Null
    Write-Host "hMailServer installed ($($exe.Name))"
  }
  Start-Service -Name 'hMailServer' -ErrorAction SilentlyContinue

  # DKIM: a key of this server's own (made once); the public half goes in DNS
  $keyFile = Join-Path $MailDir 'dkim.pem'
  $pubFile = Join-Path $MailDir 'dkim.pub.txt'
  if (-not (Test-Path $keyFile)) {
    $pub = & $Node (Join-Path $InstallDir 'tools\dkim.js') $keyFile
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $keyFile)) { throw 'The DKIM key could not be made' }
    [IO.File]::WriteAllText($pubFile, ([string]$pub).Trim())
  }
  Lock-Mail $keyFile
  $e = Read-Env
  $app = Get-Hmail
  $hmDomain = $null
  for ($i = 0; $i -lt $app.Domains.Count; $i++) { if ($app.Domains.Item($i).Name -eq $BaseDomain) { $hmDomain = $app.Domains.Item($i) } }
  if (-not $hmDomain) { $hmDomain = $app.Domains.Add(); $hmDomain.Name = $BaseDomain }
  $hmDomain.Active = $true
  $hmDomain.DKIMSignEnabled = $true
  $hmDomain.DKIMPrivateKeyFile = $keyFile
  $hmDomain.DKIMSelector = 'hemweb'
  $hmDomain.Save()
  $smtpUser = if ($e['SMTP_USER']) { $e['SMTP_USER'] } else { "noreply@$BaseDomain" }
  foreach ($user in @($smtpUser, "postmaster@$BaseDomain")) {
    $acc = $null
    for ($i = 0; $i -lt $hmDomain.Accounts.Count; $i++) { if ($hmDomain.Accounts.Item($i).Address -eq $user) { $acc = $hmDomain.Accounts.Item($i) } }
    if (-not $acc) { $acc = $hmDomain.Accounts.Add(); $acc.Address = $user; $acc.Password = if ($user -eq $smtpUser -and $e['SMTP_PASS']) { $e['SMTP_PASS'] } else { New-Password } }
    $acc.Active = $true
    if ($user -like 'postmaster@*' -and $AdminEmail) { $acc.ForwardEnabled = $true; $acc.ForwardAddress = $AdminEmail; $acc.ForwardKeepOriginal = $true }
    $acc.Save()
  }
  $app.Settings.HostName = $Domain
  $ports = $app.Settings.TCPIPPorts; $imap = $null
  for ($i = 0; $i -lt $ports.Count; $i++) { if ($ports.Item($i).PortNumber -eq 143) { $imap = $ports.Item($i) } }
  if (-not $imap) { $imap = $ports.Add(); $imap.Protocol = 5; $imap.PortNumber = 143; $imap.Address = '0.0.0.0'; $imap.Save() }
  $app.Settings.ServiceIMAP = $true

  # the mailbox tool: the CMS makes the owner's addresses with it (setup wizard, webmail)
  $tool = [IO.File]::ReadAllText((Join-Path $InstallDir 'tools\mailbox.ps1')).Replace('__DOMAIN__', $BaseDomain).Replace('__PWFILE__', $HmailPwFile)
  $toolFile = Join-Path $Tools 'mailbox.ps1'
  [IO.File]::WriteAllText($toolFile, $tool)
  Lock-File $toolFile

  # the DNS records to make at the domain's provider
  $ip = ''
  try { $ip = (Invoke-RestMethod -UseBasicParsing 'https://api.ipify.org' -TimeoutSec 15) } catch { }
  $dns = @(
    "DNS records for mail on $BaseDomain (HemWeb CMS, $(Get-Date -Format 'yyyy-MM-dd')):",
    '',
    "A     $Domain                $(if ($ip) { $ip } else { '<the public IPv4 address of this server>' })",
    "MX    $BaseDomain           10 $Domain",
    "TXT   $BaseDomain           v=spf1 a mx ~all",
    "TXT   hemweb._domainkey.$BaseDomain   v=DKIM1; k=rsa; p=$([IO.File]::ReadAllText($pubFile).Trim())",
    "TXT   _dmarc.$BaseDomain    v=DMARC1; p=quarantine; rua=mailto:postmaster@$BaseDomain",
    '',
    "Mail apps: IMAP and SMTP server $Domain (IMAP 993 TLS, SMTP 465 TLS or 587 STARTTLS once HTTPS has its certificate).",
    'Ask your hosting provider to set the reverse DNS (PTR) of the IP address to ' + $Domain + '.'
  )
  [IO.File]::WriteAllText((Join-Path $Data 'dns-records.txt'), ($dns -join "`r`n"))

  # TLS for mail apps: the CMS's own Let's Encrypt certificate, copied for hMailServer every hour when it changed
  if ($Https -eq '1') {
    $certScript = @'
$ErrorActionPreference = 'Stop'
$data = Join-Path $env:ProgramData 'HemWeb CMS'
$live = Get-ChildItem (Join-Path $data 'site\data\https\acme\live') -Directory -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $live) { Write-Output 'no certificate yet'; exit 0 }
$crt = Join-Path $live.FullName 'fullchain.pem'; $key = Join-Path $live.FullName 'privkey.pem'
if (-not (Test-Path $crt)) { Write-Output 'no certificate yet'; exit 0 }
$stamp = Join-Path $data 'mail\cert.stamp'
$hash = (Get-FileHash $crt).Hash
if ((Test-Path $stamp) -and ((Get-Content $stamp -Raw).Trim() -eq $hash)) { Write-Output 'up to date'; exit 0 }
$mc = Join-Path $data 'mail\mail.crt'; $mk = Join-Path $data 'mail\mail.key'
Copy-Item $crt $mc -Force; Copy-Item $key $mk -Force
foreach ($f in $mc, $mk) { & icacls $f /inheritance:r /grant:r 'SYSTEM:(F)' 'Administrators:(F)' 'NT SERVICE\hMailServer:(R)' | Out-Null }
$app = New-Object -ComObject hMailServer.Application
if (-not $app.Authenticate('Administrator', ([IO.File]::ReadAllText((Join-Path $data 'keys\hmail-admin.txt'))).Trim())) { throw 'hMailServer did not accept its administrator password' }
$list = $app.Settings.SSLCertificates; $cert = $null
for ($i = 0; $i -lt $list.Count; $i++) { if ($list.Item($i).Name -eq 'HemWeb CMS') { $cert = $list.Item($i) } }
if (-not $cert) { $cert = $list.Add(); $cert.Name = 'HemWeb CMS' }
$cert.CertificateFile = $mc; $cert.PrivateKeyFile = $mk; $cert.Save()
$ports = $app.Settings.TCPIPPorts
function Port([int]$Protocol, [int]$Number, [int]$Security) {
  $p = $null
  for ($i = 0; $i -lt $ports.Count; $i++) { if ($ports.Item($i).PortNumber -eq $Number) { $p = $ports.Item($i) } }
  if (-not $p) { $p = $ports.Add(); $p.Protocol = $Protocol; $p.PortNumber = $Number; $p.Address = '0.0.0.0' }
  $p.ConnectionSecurity = $Security; $p.SSLCertificateID = $cert.ID; $p.Save()
}
Port 5 993 1; Port 1 465 1; Port 1 587 2
$app.Stop(); $app.Start()
Set-Content -Path $stamp -Value $hash
Write-Output 'installed'
'@
    $certFile = Join-Path $Tools 'mail-cert.ps1'
    [IO.File]::WriteAllText($certFile, $certScript)
    Lock-File $certFile
    $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$certFile`""
    $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 1)
    Register-ScheduledTask -TaskName 'HemWeb CMS mail certificate' -Action $action -Trigger $trigger -User 'SYSTEM' -RunLevel Highest -Force | Out-Null
  }
  Unregister-ScheduledTask -TaskName 'HemWeb CMS mail setup' -Confirm:$false -ErrorAction SilentlyContinue
  Set-Status 'mail' 'ok' "hMailServer for $BaseDomain; DNS records in $(Join-Path $Data 'dns-records.txt')"
  Write-Info
  Write-Host 'Mail server ready'
}

# ---------------------------------------------------------------- phases for the tray app
# settings: the given values are the new ones (the tray app passes all of them)
function Settings-Phase {
  $e = Read-Env
  $set = [ordered]@{}; $remove = @()
  $set['PORT'] = "$PortNumber"
  if ($AdminEmail) { $set['OWNER_EMAIL'] = $AdminEmail } else { $remove += 'OWNER_EMAIL' }
  if ($Domain) { $set['SITE_DOMAIN'] = $BaseDomain } else { $remove += 'SITE_DOMAIN' }
  $set['SITE_URL'] = if ($UseHttps) { "https://$Domain" } elseif ($Domain) { "http://$($Domain):$PortNumber" } else { "http://localhost:$PortNumber" }
  if ($UseHttps) { $h = Https-Keys $Domain $AdminEmail; foreach ($k in $h.Keys) { $set[$k] = $h[$k] }; if (-not $AdminEmail) { $remove += 'ACME_EMAIL' } }
  else { $remove += $HttpsKeyNames }
  Set-EnvKeys $set $remove
  $mailOn = [bool]$e['MAILBOX_TOOL']
  if ($mailOn -and $e['SITE_DOMAIN'] -and $BaseDomain -and $e['SITE_DOMAIN'] -ne $BaseDomain) {
    Write-Host "The mail server is set up for $($e['SITE_DOMAIN']); set it up again for $BaseDomain from the tray (Mail server)."
  }
  if (Get-NetFirewallRule -DisplayName 'HemWeb CMS *' -ErrorAction SilentlyContinue) { Set-Firewall $UseHttps $PortNumber $mailOn }
  Write-Info
  if (-not (Start-Cms)) { throw 'The CMS does not answer after the change; see the logs' }
}
# the mail server now (from the tray): its settings in the .env when they aren't there yet, then the mail phase
function Mail-Now-Phase {
  $e = Read-Env
  $name = if ($Domain) { $Domain } elseif ($e['HTTPS_DOMAINS']) { ($e['HTTPS_DOMAINS'] -split ',')[0] } else { $e['SITE_DOMAIN'] }
  if (-not $name) { throw 'No domain name: set one under Settings first' }
  $script:Domain = $name; $script:BaseDomain = $name -replace '^www\.', ''
  $changed = $false
  if (-not $e['MAILBOX_TOOL'] -or ($e['SITE_DOMAIN'] -and $e['SITE_DOMAIN'] -ne $BaseDomain)) {
    $m = Mail-Keys $BaseDomain
    if ($e['SMTP_PASS'] -and $e['SITE_DOMAIN'] -eq $BaseDomain) { $m['SMTP_PASS'] = $e['SMTP_PASS'] }
    $m['SITE_DOMAIN'] = $BaseDomain
    Set-EnvKeys $m; $changed = $true
  }
  if (Get-NetFirewallRule -DisplayName 'HemWeb CMS web' -ErrorAction SilentlyContinue) {
    $e = Read-Env; Set-Firewall ($e['HTTPS'] -eq 'on') ([int]$e['PORT']) $true
  }
  Mail-Phase
  if ($changed) { Start-Cms | Out-Null }
}
# remove everything: HemWeb CMS through Windows Installer, and on request the site's data and hMailServer.
# Runs from a copy of this script (the tray app makes one), since the installation folder goes.
function Uninstall-All-Phase {
  $product = Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
    Where-Object { (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).DisplayName -eq 'HemWeb CMS' } | Select-Object -First 1
  if ($product) {
    Write-Host "Removing HemWeb CMS ($($product.PSChildName))"
    $p = Start-Process msiexec.exe -ArgumentList '/x', $product.PSChildName, '/qb', '/norestart' -Wait -PassThru
    if ($p.ExitCode -notin 0, 1605, 3010) { throw "Windows Installer stopped with $($p.ExitCode)" }
  } else { Write-Host 'HemWeb CMS is not installed (anymore)' }
  if ($RemoveMail) {
    $hm = Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
      ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } | Where-Object { $_.DisplayName -like 'hMailServer*' } | Select-Object -First 1
    if ($hm -and $hm.UninstallString) {
      Write-Host 'Removing hMailServer'
      Stop-Service hMailServer -Force -ErrorAction SilentlyContinue
      $exe = ($hm.UninstallString -replace '^"([^"]+)".*$', '$1')
      Start-Process $exe -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait | Out-Null
      if ($RemoveData) { Remove-Item -Recurse -Force (Join-Path $env:ProgramFiles 'hMailServer') -ErrorAction SilentlyContinue }
    }
  }
  if ($RemoveData) {
    try { Stop-Transcript | Out-Null } catch { }
    Remove-Item -Recurse -Force $Data -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force 'HKLM:\SOFTWARE\HemWeb\HemWeb CMS' -ErrorAction SilentlyContinue
    Write-Host "Removed the site's data ($Data)"
  }
}

# ---------------------------------------------------------------- phase: uninstall
function Uninstall-Phase {
  Get-NetFirewallRule -DisplayName 'HemWeb CMS *' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  foreach ($t in 'HemWeb CMS mail setup', 'HemWeb CMS mail certificate') { Unregister-ScheduledTask -TaskName $t -Confirm:$false -ErrorAction SilentlyContinue }
  Write-Host "Removed the firewall rules and tasks. The site's data stays in $Data; hMailServer (if installed) has its own entry in Apps."
}

$code = 0
try {
  switch ($Phase) {
    'install' { Install-Phase }
    'mail' { Mail-Phase }
    'uninstall' { Uninstall-Phase }
    'restart' { if (-not (Start-Cms)) { throw 'The CMS does not answer; see the logs' } }
    'start' { if (-not (Start-Cms)) { throw 'The CMS does not answer; see the logs' } }
    'stop' { Stop-Service -Name $Service -Force; Set-Status 'cms' 'stopped' 'stopped from the tray app' }
    'settings' { Settings-Phase }
    'mail-now' { Mail-Now-Phase }
    'mail-restart' { Restart-Service hMailServer -Force }
    'info' { Write-Info }
    'uninstall-all' { Uninstall-All-Phase }
    default { throw "Unknown phase: $Phase" }
  }
} catch {
  Write-Host "FAILED: $($_.Exception.Message)"
  if ($Phase -like 'mail*') { Set-Status 'mail' 'failed' $_.Exception.Message }
  # the MSI's own steps must not fail on the configuration: the log and the status file say what went wrong; the tray
  # app's actions report a failure (exit 1, and the message as the last line of the log)
  $code = if ($Phase -in 'install', 'uninstall') { 0 } else { 1 }
  try { [IO.File]::WriteAllText((Join-Path $env:TEMP 'hemweb-cms-last-error.txt'), $_.Exception.Message) } catch { }
}
try { Stop-Transcript | Out-Null } catch { }
exit $code
