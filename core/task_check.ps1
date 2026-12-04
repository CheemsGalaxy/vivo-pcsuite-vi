$ErrorActionPreference = 'SilentlyContinue'
$installDir = 'C:\Program Files (x86)\pcsuite'
$asarPath   = Join-Path $installDir 'resources\app.asar'
$exePath    = Join-Path $installDir 'pcsuite.exe'
$engineJs   = Join-Path $PSScriptRoot 'patch_engine.js'

if (-not (Test-Path $asarPath) -or -not (Test-Path $engineJs)) { exit 0 }

$jsCheck = "const fs=require('fs');const fd=fs.openSync(process.argv[1],'r');const sb=Buffer.alloc(16);fs.readSync(fd,sb,0,16,0);const hb=Buffer.alloc(sb.readUInt32LE(12));fs.readSync(fd,hb,0,hb.length,16);fs.closeSync(fd);const h=JSON.parse(hb.toString('utf8'));console.log(Boolean(h.files?.dist?.files?.electron?.files?.['vi_runtime_l10n.js'])?'1':'0');"

$useNode = [bool](Get-Command node -ErrorAction SilentlyContinue)
if ($useNode) {
    $hasHook = & node -e $jsCheck $asarPath
} elseif (Test-Path $exePath) {
    $env:ELECTRON_RUN_AS_NODE = '1'
    $env:ELECTRON_NO_ASAR = '1'
    $hasHook = (& $exePath -e $jsCheck $asarPath 2>&1 | Out-String)
} else {
    exit 0
}

if ($hasHook.Trim() -ne '0') { exit 0 }

# stop running pcsuite processes before patching app.asar
Get-Process -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($installDir, [System.StringComparison]::OrdinalIgnoreCase) } |
    Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

$bakDir = Join-Path $installDir '_backup'
New-Item -ItemType Directory -Path $bakDir -Force | Out-Null
$bakOrig = Join-Path $bakDir 'app.asar'
if (-not (Test-Path $bakOrig)) { Copy-Item -LiteralPath $asarPath -Destination $bakOrig -Force }

if ($useNode) {
    & node $engineJs $installDir | Out-Null
} else {
    $env:ELECTRON_RUN_AS_NODE = '1'
    $env:ELECTRON_NO_ASAR = '1'
    (& $exePath $engineJs $installDir 2>&1 | Out-String) | Out-Null
}

$tmpAsar = Join-Path $PSScriptRoot 'app.asar.tmp'
if (Test-Path $tmpAsar) {
    Copy-Item -LiteralPath $tmpAsar -Destination $asarPath -Force
    Remove-Item -LiteralPath $tmpAsar -Force
    foreach ($c in @('Cache', 'Code Cache', 'GPUCache', 'DawnCache')) {
        $cp = Join-Path "$env:APPDATA\pcsuite" $c
        if (Test-Path $cp) { Remove-Item -LiteralPath $cp -Recurse -Force -ErrorAction SilentlyContinue }
    }
    if (Test-Path $exePath) { Start-Process -FilePath $exePath -WorkingDirectory $installDir }
}
