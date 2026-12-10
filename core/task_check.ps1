param(
    [string]$InstallDir = ''
)

$ErrorActionPreference = 'SilentlyContinue'

function Resolve-VivoInstallDir([string]$Hint) {
    if ($Hint -and (Test-Path (Join-Path $Hint 'resources\app.asar'))) { return $Hint }
    $regPaths = @(
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\pcsuite',
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\pcsuite',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\pcsuite'
    )
    foreach ($rp in $regPaths) {
        if (Test-Path $rp) {
            $props = Get-ItemProperty -Path $rp -ErrorAction SilentlyContinue
            if ($props.InstallLocation -and (Test-Path (Join-Path $props.InstallLocation 'resources\app.asar'))) {
                return $props.InstallLocation.TrimEnd('\')
            }
            if ($props.UninstallString) {
                $clean = ($props.UninstallString -replace '^"([^"]+)".*$', '$1').Trim()
                $dir = Split-Path -Path $clean -Parent
                if ($dir -and (Test-Path (Join-Path $dir 'resources\app.asar'))) { return $dir }
            }
        }
    }
    $candidates = @()
    foreach ($rootEnv in @(${env:ProgramFiles(x86)}, $env:ProgramFiles, ${env:ProgramFiles(Arm)})) {
        if ($rootEnv) { $candidates += (Join-Path $rootEnv 'pcsuite') }
    }
    if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\pcsuite') }
    foreach ($c in $candidates) {
        if ($c -and (Test-Path (Join-Path $c 'resources\app.asar'))) { return $c }
    }
    if ($candidates.Count -gt 0) { return $candidates[0] }
    return (Join-Path 'C:\Program Files (x86)' 'pcsuite')
}

function Get-NormalizedExeVersion([string]$Exe) {
    if (-not (Test-Path $Exe)) { return 'unknown' }
    try {
        $vi = (Get-Item -LiteralPath $Exe).VersionInfo
        if ($vi -and $vi.FileVersion) {
            $v = $vi.FileVersion.Trim() -replace '\.0$', ''
            if ($v) { return $v }
        }
    } catch {}
    return 'unknown'
}

$installDir = Resolve-VivoInstallDir $InstallDir
$asarPath   = Join-Path $installDir 'resources\app.asar'
$exePath    = Join-Path $installDir 'pcsuite.exe'
$engineJs   = Join-Path $PSScriptRoot 'patch_engine.js'

if (-not (Test-Path $asarPath) -or -not (Test-Path $engineJs)) { exit 0 }

$jsCheck = "const fs=require('fs');const fd=fs.openSync(process.argv[1],'r');const sb=Buffer.alloc(16);fs.readSync(fd,sb,0,16,0);const ss=sb.readUInt32LE(12);const hb=Buffer.alloc(ss);fs.readSync(fd,hb,0,ss,16);fs.closeSync(fd);const h=JSON.parse(hb.toString('utf8'));let has=false;const walk=n=>{if(n&&n.files){for(const k of Object.keys(n.files)){if(k==='vi_runtime_l10n.js')has=true;walk(n.files[k]);}}};walk(h);console.log(has?'1':'0');"

$useNode = [bool](Get-Command node -ErrorAction SilentlyContinue)
if ($useNode) {
    $hasHook = (& node -e $jsCheck $asarPath | Out-String).Trim()
} elseif (Test-Path $exePath) {
    $env:ELECTRON_RUN_AS_NODE = '1'
    $env:ELECTRON_NO_ASAR = '1'
    $hasHook = (& $exePath -e $jsCheck $asarPath 2>&1 | Out-String).Trim()
} else {
    exit 0
}

if ($hasHook -ne '0') { exit 0 }
$curVer = Get-NormalizedExeVersion $exePath

# stop running pcsuite processes before patching app.asar
Get-Process -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($installDir, [System.StringComparison]::OrdinalIgnoreCase) } |
    Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

# refresh clean backup whenever pcsuite updates to a newer unpatched version
$bakDir  = Join-Path $installDir '_backup'
$bakOrig = Join-Path $bakDir 'app.asar'
$bakMeta = Join-Path $bakDir 'backup_meta.json'
New-Item -ItemType Directory -Path $bakDir -Force | Out-Null
$savedVer = ''
if (Test-Path $bakMeta) {
    try { $savedVer = (Get-Content -Raw $bakMeta | ConvertFrom-Json).appVersion } catch {}
}
if (-not (Test-Path $bakOrig) -or ($curVer -ne 'unknown' -and $savedVer -ne $curVer)) {
    Copy-Item -LiteralPath $asarPath -Destination $bakOrig -Force
    @{ appVersion = $curVer; updatedAt = (Get-Date -Format 'o') } | ConvertTo-Json | Set-Content -Path $bakMeta -Encoding UTF8
}

$tmpAsar = Join-Path $installDir 'resources\app.asar.tmp'
if ($useNode) {
    & node $engineJs $installDir $tmpAsar | Out-Null
} else {
    $env:ELECTRON_RUN_AS_NODE = '1'
    $env:ELECTRON_NO_ASAR = '1'
    (& $exePath $engineJs $installDir $tmpAsar 2>&1 | Out-String) | Out-Null
}

if (Test-Path $tmpAsar) {
    Move-Item -LiteralPath $tmpAsar -Destination $asarPath -Force
    foreach ($c in @('Cache', 'Code Cache', 'GPUCache', 'DawnCache')) {
        $cp = Join-Path "$env:APPDATA\pcsuite" $c
        if (Test-Path $cp) { Remove-Item -LiteralPath $cp -Recurse -Force -ErrorAction SilentlyContinue }
    }
    # launch via explorer so pcsuite stays non-elevated and keeps Windows drag-and-drop
    if (Test-Path $exePath) { Start-Process -FilePath 'explorer.exe' -ArgumentList "`"$exePath`"" }
}
