# Builds the Windows installers of HemWeb CMS: installer\out\HemWebCMS-<version>-en.msi and -nl.msi.
#
# Needs: Windows, Node.js 22+ and npm (for the CMS build), the .NET 8 SDK and WiX 5:
#   dotnet tool install --global wix --version 5.0.2
#   wix extension add -g WixToolset.UI.wixext/5.0.2 WixToolset.Util.wixext/5.0.2
# Run from the repository:  powershell -ExecutionPolicy Bypass -File installer\windows\build.ps1
# The bundled programs (installer\payloads.json) are downloaded into installer\cache once and checked.
param(
  [string]$Version = '',
  [switch]$SkipCmsBuild,
  [string[]]$Languages = @('en', 'nl')
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Here = $PSScriptRoot
$Repo = (Resolve-Path (Join-Path $Here '..\..')).Path
$Cache = Join-Path $Repo 'installer\cache'
$Out = Join-Path $Repo 'installer\out'
$Stage = Join-Path $Out 'windows-stage'
New-Item -ItemType Directory -Force -Path $Cache, $Out | Out-Null
$P = Get-Content (Join-Path $Repo 'installer\payloads.json') -Raw | ConvertFrom-Json
if (-not $Version) { $Version = (Get-Content (Join-Path $Repo 'package.json') -Raw | ConvertFrom-Json).version }
$Wix = (Get-Command wix -ErrorAction SilentlyContinue).Source
if (-not $Wix) { $Wix = Join-Path $env:USERPROFILE '.dotnet\tools\wix.exe' }
if (-not (Test-Path $Wix)) { throw 'WiX is not installed: dotnet tool install --global wix --version 5.0.2' }
Write-Host "HemWeb CMS $Version for Windows"

# a bundled program: downloaded once, then checked (SHA-256, or the Authenticode signer when the maker's file changes)
function Get-Payload($Item) {
  $file = Join-Path $Cache $Item.file
  if (-not (Test-Path $file)) {
    Write-Host "Downloading $($Item.url)"
    Invoke-WebRequest -UseBasicParsing -Uri $Item.url -OutFile "$file.part"
    Move-Item "$file.part" $file -Force
  }
  if ($Item.sha256) {
    $h = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
    if ($h -ne $Item.sha256) { Remove-Item $file; throw "$($Item.file): SHA-256 $h is not $($Item.sha256)" }
  } elseif ($Item.signer) {
    $s = Get-AuthenticodeSignature $file
    if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -ne $Item.signer) { throw "$($Item.file): signature $($s.Status) by $($s.SignerCertificate.Subject)" }
  } else { throw "$($Item.file): no SHA-256 or signer in payloads.json" }
  return $file
}

# 1. the CMS, minified and obfuscated (dist), with its production packages for Windows
if (-not $SkipCmsBuild) {
  Push-Location $Repo
  try { & npm run build; if ($LASTEXITCODE) { throw 'npm run build failed' } } finally { Pop-Location }
}
for ($i = 0; (Test-Path $Stage) -and $i -lt 10; $i++) { try { Remove-Item -Recurse -Force $Stage -ErrorAction Stop } catch { Start-Sleep -Seconds 2 } }   # (an IDE may hold a file in it for a moment)
if (Test-Path $Stage) { throw "$Stage could not be removed: a program holds a file in it open" }
New-Item -ItemType Directory -Force -Path (Join-Path $Stage 'tools'), (Join-Path $Stage 'redist') | Out-Null
$App = Join-Path $Stage 'app'
& robocopy (Join-Path $Repo 'dist') $App /E /NFL /NDL /NJH /NJS /NP /XD node_modules | Out-Null
if ($LASTEXITCODE -ge 8) { throw "copying dist failed ($LASTEXITCODE)" }
Copy-Item (Join-Path $Repo 'package-lock.json') $App   # the versions the CMS was tested with
Push-Location $App
try {
  & npm install --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error
  if ($LASTEXITCODE) { throw 'npm install failed' }
} finally { Pop-Location }

# what the CMS never runs (types, sources, maps, docs, tests): fewer files make the MSI much quicker to check, as
# Windows has every file of an unsigned MSI scanned before it starts installing
$junkExt = '\.(d\.ts|d\.mts|d\.cts|map|md|markdown|ts|mts|cts|flow)$'
$junkDir = '[\\/](test|tests|__tests__|docs|doc|example|examples|typings|\.github)[\\/]'
# (an IDE or the indexer may hold a new file open for a moment: tried again, and left in when it stays locked)
function Remove-Retry([string]$Item) {
  for ($i = 0; $i -lt 10; $i++) {
    try { Remove-Item -LiteralPath $Item -Force -ErrorAction Stop; return $true } catch { Start-Sleep -Milliseconds 300 }
  }
  Write-Warning "Locked, left in: $Item"; return $false
}
$pruned = 0
Get-ChildItem (Join-Path $App 'node_modules') -Recurse -File | Where-Object { $_.FullName -match $junkExt -or $_.FullName -match $junkDir } |
  ForEach-Object { if (Remove-Retry $_.FullName) { $pruned++ } }
Get-ChildItem (Join-Path $App 'node_modules') -Recurse -Directory | Sort-Object { $_.FullName.Length } -Descending |
  Where-Object { -not (Get-ChildItem -LiteralPath $_.FullName -Force) } | ForEach-Object { [void](Remove-Retry $_.FullName) }
Write-Host "Left out $pruned files the CMS doesn't run"

# 2. Node.js, the service wrapper, hMailServer and the Visual C++ runtime
$nodeZip = Get-Payload $P.node.win
$tmp = Join-Path $Out 'node-unpack'
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
Expand-Archive -Path $nodeZip -DestinationPath $tmp
Move-Item (Get-ChildItem $tmp -Directory | Select-Object -First 1).FullName (Join-Path $Stage 'node')
Remove-Item -Recurse -Force $tmp
# corepack (yarn, pnpm) is not used
Remove-Item -Recurse -Force (Join-Path $Stage 'node\node_modules\corepack'), (Join-Path $Stage 'node\corepack*') -ErrorAction SilentlyContinue
Copy-Item (Get-Payload $P.winsw) (Join-Path $Stage 'tools\hemweb-cms.exe')
# the tray app, built with the C# compiler of the .NET Framework that every Windows has
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:winexe /codepage:65001 /optimize+ /out:"$(Join-Path $Stage 'tools\HemWebCMS-Tray.exe')" `
  /win32icon:"$(Join-Path $Here 'hemweb.ico')" /win32manifest:"$(Join-Path $Here 'tray\app.manifest')" `
  /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.ServiceProcess.dll /r:System.Web.Extensions.dll `
  "$(Join-Path $Here 'tray\Tray.cs')"
if ($LASTEXITCODE) { throw 'building the tray app failed' }
Copy-Item (Get-Payload $P.hmailserver) (Join-Path $Stage 'redist')
Copy-Item (Get-Payload $P.vcredist) (Join-Path $Stage 'redist')

# Windows Installer paths stay under 260 characters: check the longest one under C:\Program Files\HemWeb CMS\
$prefix = 'C:\Program Files\HemWeb CMS\'.Length
$longest = Get-ChildItem $Stage -Recurse -File | ForEach-Object { $_.FullName.Substring($Stage.Length + 1) } | Sort-Object Length -Descending | Select-Object -First 1
Write-Host "Longest path: $($prefix + $longest.Length) characters ($longest)"
if ($prefix + $longest.Length -gt 250) { throw "A path is too long for Windows Installer: $longest" }

# 3. one MSI per language
$sums = @()
foreach ($lang in $Languages) {
  $culture = @{ en = 'en-US'; nl = 'nl-NL' }[$lang]
  $msi = Join-Path $Out "HemWebCMS-$Version-$lang.msi"
  Write-Host "Building $msi"
  & $Wix build -arch x64 -ext WixToolset.UI.wixext -ext WixToolset.Util.wixext `
    -culture $culture -loc (Join-Path $Here "$($culture.ToLower()).wxl") `
    -d "Version=$Version" -d "LicenseRtf=$(Join-Path $Here "license-$lang.rtf")" `
    -b $Here -b "app=$App" -b "node=$(Join-Path $Stage 'node')" -b "tools=$(Join-Path $Stage 'tools')" -b "redist=$(Join-Path $Stage 'redist')" `
    -o $msi (Join-Path $Here 'Product.wxs') (Join-Path $Here 'SettingsDlg.wxs')
  if ($LASTEXITCODE) { throw "wix build failed for $lang" }
  Remove-Item ([IO.Path]::ChangeExtension($msi, '.wixpdb')) -ErrorAction SilentlyContinue
  $sums += "$((Get-FileHash $msi -Algorithm SHA256).Hash.ToLower())  $(Split-Path -Leaf $msi)"
}
[IO.File]::WriteAllText((Join-Path $Out 'SHA256SUMS-windows.txt'), (($sums -join "`n") + "`n"))
Write-Host "Done: $Out"
