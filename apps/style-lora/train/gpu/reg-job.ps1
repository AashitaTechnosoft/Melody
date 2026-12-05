$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force D:\songmate-style\logs | Out-Null
$principal = New-ScheduledTaskPrincipal -UserId "$env:COMPUTERNAME\PC" -LogonType S4U -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"D:\songmate-style\job.ps1`""
Register-ScheduledTask -TaskName "SongMate style-job" -Action $action -Principal $principal -Settings $settings -Force | Out-Null
"registered"
