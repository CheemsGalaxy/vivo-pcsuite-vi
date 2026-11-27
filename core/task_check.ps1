$installDir = 'C:\Program Files (x86)\pcsuite'
$asarPath   = Join-Path $installDir 'resources\app.asar'
$batPath    = Join-Path (Split-Path $PSScriptRoot -Parent) '1_VietHoa_PCSuite.bat'

if (-not (Test-Path $asarPath)) { exit 0 }

# Quick header check: if vi_runtime_l10n.js is missing, app was likely updated and needs re-patching
$hasHook = node -e "const fs=require('fs');const fd=fs.openSync(process.argv[1],'r');const sb=Buffer.alloc(16);fs.readSync(fd,sb,0,16,0);const hb=Buffer.alloc(sb.readUInt32LE(12));fs.readSync(fd,hb,0,hb.length,16);fs.closeSync(fd);const h=JSON.parse(hb.toString('utf8'));console.log(Boolean(h.files?.dist?.files?.electron?.files?.['vi_runtime_l10n.js'])?'1':'0');" $asarPath

if ($hasHook.Trim() -eq '0') {
    Start-Process -FilePath 'cmd.exe' -ArgumentList "/c `"$batPath`" --silent" -WindowStyle Minimized
}
