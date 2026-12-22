# Cài tự khởi động cầu nối ngầm cùng Windows (KHÔNG cần quyền Administrator)
# Tiến trình `sync_bridge.py --serve` vừa tự đồng bộ Outlook + XHQ/NMBP/QLGH theo chu kỳ
# (mặc định 120 phút), vừa mở API cục bộ 127.0.0.1:8788 cho nút "Quét ngay" / "Mở cổng".
param(
    [int]$IntervalMinutes = 120
)

$baseDir = "e:\VAN PHU\NMBP-FACTORY\vicem-3d-operational-hub"
$scriptPath = Join-Path $baseDir "scripts\sync_bridge.py"
$configPath = Join-Path $baseDir "scripts\bridge_config.json"
$pythonExe = "C:\Users\user2\AppData\Local\Python\bin\pythonw.exe"
if (-not (Test-Path $pythonExe)) {
    $pythonExe = "C:\Users\user2\AppData\Local\Python\bin\python.exe"
}

if (Test-Path $configPath) {
    try {
        $cfg = Get-Content $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $cfg.interval_hours = [Math]::Round($IntervalMinutes / 60.0, 2)
        $jsonOut = $cfg | ConvertTo-Json -Depth 10
        [System.IO.File]::WriteAllText($configPath, $jsonOut, (New-Object System.Text.UTF8Encoding($false)))
        Write-Host "Đã cập nhật interval_hours = $($cfg.interval_hours) trong bridge_config.json."
    } catch {
        Write-Warning "Không cập nhật được bridge_config.json: $_"
    }
}

$startupDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Startup"
if (-not (Test-Path $startupDir)) {
    New-Item -ItemType Directory -Path $startupDir -Force | Out-Null
}
$vbsPath = Join-Path $startupDir "XXM_3D_OPERATION_SyncBridge.vbs"
$vbsContent = @"
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "$baseDir"
sh.Run """$pythonExe"" ""$scriptPath"" --serve", 0, False
"@

[System.IO.File]::WriteAllText($vbsPath, $vbsContent, [System.Text.Encoding]::ASCII)
Write-Host "Đã tạo launcher khởi động ngầm: $vbsPath (chu kỳ $IntervalMinutes phút)."
