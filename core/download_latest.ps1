param(
    [string]$OutDir = (Split-Path $PSScriptRoot -Parent),
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
$manifestUrl = 'https://pcsuite-api.vivo.com/version/upgrade/detail/windows/latest.yml'

Write-Host '========================================================' -ForegroundColor Cyan
Write-Host '  TAI NHANH BAN MOI NHAT - VIVO PC SUITE (CHINH CHU)' -ForegroundColor Cyan
Write-Host '========================================================' -ForegroundColor Cyan
Write-Host '[*] Dang kiem tra phien ban moi nhat tu may chu vivo...'

$ymlText = Invoke-RestMethod -Uri $manifestUrl -UserAgent $ua -TimeoutSec 20

$verMatch  = [regex]::Match($ymlText, '(?m)^version:\s*"?([^"\r\n]+)"?')
$urlMatch  = [regex]::Match($ymlText, '(?m)^\s*url:\s*"?([^"\r\n]+)"?')
$shaMatch  = [regex]::Match($ymlText, '(?m)^\s*sha512:\s*"?([^"\r\n]+)"?')
$sizeMatch = [regex]::Match($ymlText, '(?m)^\s*size:\s*(\d+)')
$dateMatch = [regex]::Match($ymlText, '(?m)^releaseData:\s*"?([^"\r\n]+)"?')

if (-not $verMatch.Success -or -not $urlMatch.Success) {
    throw 'Khong doc duoc thong tin phien ban tu latest.yml'
}

$version  = $verMatch.Groups[1].Value.Trim()
$apiUrl   = $urlMatch.Groups[1].Value.Trim()
$expectedSha = if ($shaMatch.Success) { $shaMatch.Groups[1].Value.Trim() } else { '' }
$expectedSize = if ($sizeMatch.Success) { [int64]$sizeMatch.Groups[1].Value } else { 0 }
$relDate  = if ($dateMatch.Success) { $dateMatch.Groups[1].Value.Trim() } else { 'N/A' }

Write-Host "    - Phien ban moi nhat : v$version" -ForegroundColor Green
Write-Host "    - Ngay phat hanh     : $relDate"
if ($expectedSize -gt 0) {
    Write-Host ("    - Dung luong         : {0:N2} MB" -f ($expectedSize / 1MB))
}

# Check existing local file first before resolving CDN redirect
$fileName = "vivo_pcsuite_v${version}_setup.exe"
$outFile = Join-Path $OutDir $fileName

$existingMatch = Get-ChildItem -Path $OutDir -Filter "vivo_pcsuite_v${version}*_setup.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($existingMatch -and $expectedSha) {
    $st = [System.IO.File]::OpenRead($existingMatch.FullName)
    try { $curSha = [Convert]::ToBase64String([System.Security.Cryptography.SHA512]::Create().ComputeHash($st)) } finally { $st.Dispose() }
    if ($curSha -eq $expectedSha) {
        Write-Host ""
        Write-Host "[OK] Ban da co san ban moi nhat hop le (khop SHA-512):" -ForegroundColor Green
        Write-Host "     $($existingMatch.FullName)"
        if ($CheckOnly) { exit 0 }
        Write-Host ""
        $runNow = Read-Host 'Ban co muon mo file cai dat nay ngay bay gio khong? (Y/N)'
        if ($runNow -match '^[Yy]$') {
            Start-Process -FilePath $existingMatch.FullName
        }
        exit 0
    }
}

if ($CheckOnly) {
    Write-Host "[INFO] Chua tai ban v$version."
    exit 0
}

Write-Host ""
Write-Host "[*] Dang tai xuong: $outFile" -ForegroundColor Yellow
$tmpFile = "$outFile.downloading"
if (Test-Path $tmpFile) { Remove-Item $tmpFile -Force }

if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
    curl.exe -L --retry 3 --retry-delay 2 --progress-bar -A $ua -o $tmpFile $apiUrl
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $tmpFile)) {
        throw "Tai xuong that bai (curl exit code: $LASTEXITCODE)"
    }
} else {
    Write-Host '[INFO] Khong tim thay curl.exe, dung Invoke-WebRequest du phong...'
    Invoke-WebRequest -Uri $apiUrl -OutFile $tmpFile -UserAgent $ua -UseBasicParsing
    if (-not (Test-Path $tmpFile)) {
        throw 'Tai xuong that bai qua Invoke-WebRequest'
    }
}

Write-Host '[*] Dang kiem tra toan ven SHA-512 va chu ky so...'
$fi = Get-Item $tmpFile
if ($expectedSize -gt 0 -and $fi.Length -ne $expectedSize) {
    Remove-Item $tmpFile -Force
    throw "Dung luong khong khop: $($fi.Length) != $expectedSize"
}

if ($expectedSha) {
    $st = [System.IO.File]::OpenRead($tmpFile)
    try { $actualSha = [Convert]::ToBase64String([System.Security.Cryptography.SHA512]::Create().ComputeHash($st)) } finally { $st.Dispose() }
    if ($actualSha -ne $expectedSha) {
        Remove-Item $tmpFile -Force
        throw 'Ma bam SHA-512 khong khop! File tai ve co the bi loi.'
    }
}

$sig = Get-AuthenticodeSignature $tmpFile
Move-Item -Path $tmpFile -Destination $outFile -Force

Write-Host ""
Write-Host '[HOAN TAT] Tai xuong & xac minh thanh cong!' -ForegroundColor Green
Write-Host "    - File      : $outFile"
Write-Host ("    - Dung luong: {0:N2} MB" -f ($fi.Length / 1MB))
Write-Host "    - SHA-512   : KHOP 100%"
Write-Host "    - Chu ky so : $($sig.Status) ($($sig.SignerCertificate.Subject))"
Write-Host ""
Write-Host 'Luu y: Sau khi cai dat xong ban moi, hay bam "Viet hoa" trong VivoPCSuiteToolkit de ap dung lai.' -ForegroundColor Yellow
Write-Host ""

$run = Read-Host 'Ban co muon chay trinh cai dat ngay bay gio khong? (Y/N)'
if ($run -match '^[Yy]$') {
    Start-Process -FilePath $outFile
}
