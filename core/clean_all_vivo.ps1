param(
    [switch]$KeepDocs = $true
)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host '[WARN] Khong co quyen Administrator; mot so thu muc he thong hoac HKLM co the bi tu choi quyen.' -ForegroundColor Yellow
}

$removedCount = 0
$lockedItems = New-Object System.Collections.Generic.List[string]

function Test-SafeVivoTarget {
    param([string]$Target)
    if ([string]::IsNullOrWhiteSpace($Target)) { return $false }
    $norm = [System.IO.Path]::GetFullPath($Target).TrimEnd('\')
    if ($norm.Length -lt 6) { return $false }
    # never touch Windows, drive roots, or top-level system directories
    $blocked = @(
        $env:SystemRoot,
        "$env:SystemRoot\System32",
        "$env:SystemRoot\SysWOW64",
        $env:ProgramFiles,
        ${env:ProgramFiles(x86)},
        $env:ProgramData,
        $env:USERPROFILE,
        $env:APPDATA,
        $env:LOCALAPPDATA,
        "$env:LOCALAPPDATA\Programs",
        $env:TEMP,
        "$env:PUBLIC\Desktop",
        "$env:USERPROFILE\Desktop"
    )
    foreach ($b in $blocked) {
        if ($b -and $norm.Equals($b.TrimEnd('\'), [System.StringComparison]::OrdinalIgnoreCase)) { return $false }
    }
    if ($norm.StartsWith("$env:SystemRoot\", [System.StringComparison]::OrdinalIgnoreCase)) { return $false }
    $leaf = Split-Path -Path $norm -Leaf
    return ($leaf -match '(?i)(pcsuite|vivo|办公套件)')
}

function Remove-PathSafe {
    param([string]$Target)
    if (-not (Test-SafeVivoTarget $Target)) { return }
    if (-not (Test-Path -LiteralPath $Target)) { return }
    try {
        Remove-Item -LiteralPath $Target -Recurse -Force -ErrorAction Stop
        $script:removedCount++
        Write-Host "  [XOA] $Target"
    } catch {
        # fallback via cmd rmdir for long paths or stubborn attributes
        cmd /c "attrib -r -s -h `"$Target`" /s /d >nul 2>&1 & rmdir /s /q `"$Target`" >nul 2>&1"
        if (Test-Path -LiteralPath $Target) {
            cmd /c "del /f /q `"$Target`" >nul 2>&1"
        }
        if (-not (Test-Path -LiteralPath $Target)) {
            $script:removedCount++
            Write-Host "  [XOA] $Target"
        } else {
            $script:lockedItems.Add($Target)
            Write-Host "  [CAN KHOI DONG LAI] Khong the xoa (dang bi khoa): $Target"
        }
    }
}

Write-Host "[1/7] Dang quet cac phien ban vivo PC Suite / Office Suite da cai..."

$namePattern = '^(pcsuite|vivo.*(pc\s*suite|office\s*(suite|kit)|办公套件|互传))'
$uninstallRoots = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
)

$installDirs = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
$uninstallers = New-Object System.Collections.Generic.List[string]
$uninstallKeysToDelete = New-Object System.Collections.Generic.List[string]

foreach ($root in $uninstallRoots) {
    Get-ItemProperty -Path $root -ErrorAction SilentlyContinue | ForEach-Object {
        $dn = "$($_.DisplayName)"
        $loc = "$($_.InstallLocation)"
        $un = "$($_.UninstallString)"
        $keyName = $_.PSChildName
        $isMatch = ($keyName -match '^pcsuite$') -or
                   ($dn -match $namePattern) -or
                   ($loc -match '\\pcsuite(\\|$)') -or
                   ($un -match '\\pcsuite\\')
        if ($isMatch) {
            $uninstallKeysToDelete.Add($_.PSPath)
            if ($loc -and (Test-SafeVivoTarget $loc) -and (Test-Path -LiteralPath $loc)) { [void]$installDirs.Add($loc.TrimEnd('\')) }
            if ($un) {
                $exe = ($un -replace '^"([^"]+)".*$', '$1').Split(' ')[0].Trim('"')
                if ($exe -and ($exe -notmatch '(?i)msiexec\.exe$') -and (Test-Path -LiteralPath $exe)) {
                    $uninstallers.Add($exe)
                    $parent = Split-Path -Path $exe -Parent
                    if ($parent -and (Test-SafeVivoTarget $parent)) { [void]$installDirs.Add($parent.TrimEnd('\')) }
                }
            }
        }
    }
}

# add standard install paths across China and Global editions
$defaultDirs = @(
    "${env:ProgramFiles(x86)}\pcsuite",
    "$env:ProgramFiles\pcsuite",
    "${env:ProgramFiles(Arm)}\pcsuite",
    "${env:ProgramFiles(x86)}\vivo Office Suite",
    "$env:ProgramFiles\vivo Office Suite",
    "${env:ProgramFiles(x86)}\vivo Office Kit",
    "$env:ProgramFiles\vivo Office Kit",
    "${env:ProgramFiles(x86)}\vivo PC Suite",
    "$env:ProgramFiles\vivo PC Suite",
    "${env:ProgramFiles(x86)}\vivo办公套件",
    "$env:ProgramFiles\vivo办公套件",
    "$env:LOCALAPPDATA\Programs\pcsuite"
)
foreach ($d in $defaultDirs) {
    if ($d -and (Test-Path -LiteralPath $d)) { [void]$installDirs.Add($d.TrimEnd('\')) }
}

Write-Host "[2/7] Dang chay trinh go cai dat goc (neu co)..."
foreach ($u in ($uninstallers | Select-Object -Unique)) {
    Write-Host "  [UNINST] $u /S"
    try {
        $p = Start-Process -FilePath $u -ArgumentList '/S' -PassThru -ErrorAction SilentlyContinue
        if ($p) {
            if (-not $p.WaitForExit(25000)) {
                Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
            }
        }
    } catch {}
}
Start-Sleep -Seconds 2

Write-Host "[3/7] Dang dung va xoa cac Windows Services cua vivo..."
$knownSvcNames = @(
    'vivo_remote_watch.exe',
    'vivo_remote_watch',
    'vivoesService',
    'vivoSyncService',
    'vivoPCService',
    'pcsuiteService'
)
$svcsToRemove = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
foreach ($sn in $knownSvcNames) {
    if (Get-Service -Name $sn -ErrorAction SilentlyContinue) { [void]$svcsToRemove.Add($sn) }
}
Get-CimInstance Win32_Service -ErrorAction SilentlyContinue | ForEach-Object {
    $pn = "$($_.PathName)"
    if ($pn -match '\\pcsuite\\' -or $pn -match '\\vivo (Office|PC) ' -or $pn -match 'vivo办公套件') {
        [void]$svcsToRemove.Add($_.Name)
    }
}
foreach ($sn in $svcsToRemove) {
    Write-Host "  [SERVICE] Dung & xoa: $sn"
    Stop-Service -Name $sn -Force -ErrorAction SilentlyContinue
    sc.exe stop "$sn" | Out-Null
    Start-Sleep -Milliseconds 400
    sc.exe delete "$sn" | Out-Null
    $removedCount++
}

Write-Host "[4/7] Dang tat toan bo tien trinh nen va go Task Scheduler..."
$procNames = @(
    'pcsuite', 'vivoScreen', 'PCMode', 'MirrorLauncher', 'PocoService',
    'ConnService', 'VDFS', 'vivo_remote_watch', 'vivoesService',
    'vivoSyncService', 'phoneCall', 'vCamera', 'vClaw', 'vControl',
    'RightClickMenu'
)
foreach ($pn in $procNames) {
    Get-Process -Name $pn -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}
Get-Process -ErrorAction SilentlyContinue | ForEach-Object {
    $pp = $_.Path
    if (-not $pp) { return }
    foreach ($dir in $installDirs) {
        if ($pp.StartsWith($dir, [System.StringComparison]::OrdinalIgnoreCase)) {
            Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
            break
        }
    }
}
Start-Sleep -Seconds 2

Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object {
    $_.TaskName -match '^(VivoPCSuite|vivo.*pcsuite|vivo办公套件)' -or $_.TaskPath -match 'pcsuite|vivo办公套件'
} | ForEach-Object {
    Write-Host "  [TASK] Xoa: $($_.TaskPath)$($_.TaskName)"
    Unregister-ScheduledTask -TaskName $_.TaskName -TaskPath $_.TaskPath -Confirm:$false -ErrorAction SilentlyContinue
    $removedCount++
}

Write-Host "[5/7] Dang xoa thu muc cai dat, AppData, LocalAppData, ProgramData, Temp..."
# unregister shell extension dlls first so explorer releases locks
foreach ($dir in $installDirs) {
    Get-ChildItem -LiteralPath $dir -Recurse -Filter '*RightClick*.dll' -ErrorAction SilentlyContinue | ForEach-Object {
        regsvr32.exe /u /s "$($_.FullName)" | Out-Null
    }
}

foreach ($dir in $installDirs) {
    Remove-PathSafe $dir
}

$dataDirs = @(
    "$env:APPDATA\pcsuite",
    "$env:APPDATA\vivoClipdata",
    "$env:APPDATA\vivo Office Suite",
    "$env:APPDATA\vivo Office Kit",
    "$env:APPDATA\vivo办公套件",
    "$env:LOCALAPPDATA\pcsuite",
    "$env:LOCALAPPDATA\pcsuite-updater",
    "$env:LOCALAPPDATA\vivo Office Suite",
    "$env:LOCALAPPDATA\vivo Office Kit",
    "$env:LOCALAPPDATA\vivo办公套件",
    "$env:ProgramData\pcsuite",
    "$env:ProgramData\vivo Office Suite",
    "$env:ProgramData\vivo Office Kit"
)
foreach ($d in $dataDirs) { Remove-PathSafe $d }

Get-ChildItem -Path $env:TEMP -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -match '^(pcsuite|vivoScreen|vivo_pcsuite|vivoOffice)'
} | ForEach-Object { Remove-PathSafe $_.FullName }

Write-Host "[6/7] Dang xoa shortcut Desktop va Start Menu..."
$shortcutRoots = @(
    "$env:PUBLIC\Desktop",
    "$env:USERPROFILE\Desktop",
    "$env:ProgramData\Microsoft\Windows\Start Menu\Programs",
    "$env:APPDATA\Microsoft\Windows\Start Menu\Programs"
)
foreach ($sr in $shortcutRoots) {
    if (-not (Test-Path -LiteralPath $sr)) { continue }
    Get-ChildItem -LiteralPath $sr -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -match '^(pcsuite|vivoPCsuite|vivo办公套件|vivo远控PC|vivo Office|vivo PC Suite|卸载vivo办公套件)'
    } | ForEach-Object { Remove-PathSafe $_.FullName }
}

Write-Host "[7/7] Dang don sach Registry va quy tac Windows Firewall..."
foreach ($uk in ($uninstallKeysToDelete | Select-Object -Unique)) {
    if (Test-Path -LiteralPath $uk) {
        Remove-Item -LiteralPath $uk -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "  [REG] $uk"
        $removedCount++
    }
}

$regKeys = @(
    'HKCU:\Software\Classes\AppUserModelId\com.vivo.pcsuite',
    'HKCU:\Software\pcsuite',
    'HKLM:\SOFTWARE\pcsuite',
    'HKLM:\SOFTWARE\WOW6432Node\pcsuite',
    'HKCU:\Software\vivo\pcsuite',
    'HKLM:\SOFTWARE\vivo\pcsuite',
    'HKLM:\SOFTWARE\WOW6432Node\vivo\pcsuite'
)
foreach ($rk in $regKeys) {
    if (Test-Path -LiteralPath $rk) {
        Remove-Item -LiteralPath $rk -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "  [REG] $rk"
        $removedCount++
    }
}

$runKeys = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run',
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'
)
foreach ($rk in $runKeys) {
    $props = Get-ItemProperty -LiteralPath $rk -ErrorAction SilentlyContinue
    if (-not $props) { continue }
    $props.PSObject.Properties | Where-Object {
        $_.Name -notmatch '^PS' -and ($_.Name -match 'pcsuite|vivo办公套件|vivo Office' -or "$($_.Value)" -match '\\pcsuite\\|vivo办公套件|vivo Office')
    } | ForEach-Object {
        Remove-ItemProperty -LiteralPath $rk -Name $_.Name -Force -ErrorAction SilentlyContinue
        Write-Host "  [REG RUN] $rk -> $($_.Name)"
        $removedCount++
    }
}

# remove firewall rules referencing pcsuite / vivoScreen / PCMode
Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue | Where-Object {
    $_.Program -match '\\pcsuite\\|vivoScreen\.exe|PCMode\.exe|vivo办公套件'
} | ForEach-Object {
    Get-NetFirewallRule -AssociatedNetFirewallApplicationFilter $_ -ErrorAction SilentlyContinue | ForEach-Object {
        Write-Host "  [FIREWALL] Xoa rule: $($_.DisplayName)"
        Remove-NetFirewallRule -Name $_.Name -ErrorAction SilentlyContinue
        $removedCount++
    }
}

Write-Host ""
Write-Host "========================================================"
Write-Host "  HOAN TAT DON SACH VIVO PC SUITE! (Da xu ly: $removedCount muc)"
Write-Host "========================================================"
Write-Host "[Luu y] Thu muc du lieu ca nhan (neu co) trong Documents\vivo办公套件"
Write-Host "        duoc GIU NGUYEN de tranh mat anh/ghi chu da sao luu."
if ($lockedItems.Count -gt 0) {
    Write-Host ""
    Write-Host "[!] Mot so file dang bi Windows Explorer giu khoa (thuong la menu chuot phai)."
    Write-Host "    Hay KHOI DONG LAI MAY (Restart) roi chay lai tac vu Go bo 1 lan nua, sau do moi cai ban moi."
} else {
    Write-Host ""
    Write-Host "Ban co the bam 'Tai ve' trong VivoPCSuiteToolkit de tai ban moi nhat,"
    Write-Host "cai dat sach se, roi bam 'Chay ngay' (Viet hoa)."
}
