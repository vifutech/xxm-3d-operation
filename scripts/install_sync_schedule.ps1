# Đăng ký lịch tự động kiểm tra mail Outlook & ổ Z: (mặc định mỗi 30 phút)
param(
    [int]$IntervalMinutes = 30
)

$taskName = "XXM_3D_OPERATION_SyncBridge"
$scriptPath = "e:\VAN PHU\NMBP-FACTORY\vicem-3d-operational-hub\scripts\sync_bridge.py"
$pythonExe = "C:\Users\user2\AppData\Local\Python\bin\pythonw.exe"
if (-not (Test-Path $pythonExe)) {
    $pythonExe = "C:\Users\user2\AppData\Local\Python\bin\python.exe"
}

$action = New-ScheduledTaskAction -Execute $pythonExe -Argument "`"$scriptPath`" --once" -WorkingDirectory "e:\VAN PHU\NMBP-FACTORY\vicem-3d-operational-hub"
$triggerLogon = New-ScheduledTaskTrigger -AtLogOn
$triggerRepeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger @($triggerLogon, $triggerRepeat) -Settings $settings -Force
Write-Host "Đã đăng ký tác vụ tự động '$taskName' (lặp mỗi $IntervalMinutes phút)."
