# HemWeb CMS mailbox tool (hMailServer): the CMS makes the owner's addresses with it (setup wizard, webmail).
# One JSON request on stdin, one JSON line out; only addresses on this server's own domain. The installer fills in
# the domain and where hMailServer's administrator password is, and puts this file in %ProgramData%\HemWeb CMS\tools.
$ErrorActionPreference = 'Stop'
function Answer($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)) }
try {
  $req = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $domainName = '__DOMAIN__'
  $app = New-Object -ComObject hMailServer.Application
  if (-not $app.Authenticate('Administrator', ([IO.File]::ReadAllText('__PWFILE__')).Trim())) { throw 'hMailServer did not accept its administrator password' }
  $domain = $app.Domains.ItemByName($domainName)
  if ($req.action -eq 'list') {
    $list = @(); for ($i = 0; $i -lt $domain.Accounts.Count; $i++) { $list += $domain.Accounts.Item($i).Address }
    Answer @{ ok = $true; list = $list }; exit 0
  }
  if ($req.action -ne 'add') { Answer @{ ok = $false; error = 'unknown action' }; exit 0 }
  $address = ([string]$req.address).ToLower()
  if ($address -notmatch '^[a-z0-9._-]+@' -or -not $address.EndsWith('@' + $domainName)) { Answer @{ ok = $false; error = 'not an address on ' + $domainName }; exit 0 }
  if (([string]$req.password).Length -lt 10) { Answer @{ ok = $false; error = 'the password is too short' }; exit 0 }
  $acc = $null
  for ($i = 0; $i -lt $domain.Accounts.Count; $i++) { if ($domain.Accounts.Item($i).Address -eq $address) { $acc = $domain.Accounts.Item($i) } }
  $created = -not $acc
  if ($created) { $acc = $domain.Accounts.Add(); $acc.Address = $address }
  $acc.Password = [string]$req.password
  $acc.Active = $true
  $acc.Save()
  Answer @{ ok = $true; created = $created }
} catch { Answer @{ ok = $false; error = $_.Exception.Message } }
