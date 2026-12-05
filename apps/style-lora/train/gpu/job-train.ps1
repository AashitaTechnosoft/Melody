# SongMate style LoRA: train the families in train-families.txt (one per line) with extra args from train-args.txt
$env:PYTHONUNBUFFERED = "1"; $env:PYTHONUTF8 = "1"; $env:PYTHONIOENCODING = "utf-8"
$log = "D:\songmate-style\logs\train-job.log"
Stop-ScheduledTask -TaskName "SongMate ACE-Step" -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*acestep-api*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 5
$py = "D:\songmate-acestep\ACE-Step-1.5\.venv\Scripts\python.exe"
$extra = @()
if (Test-Path D:\songmate-style\train-args.txt) { $extra = (Get-Content D:\songmate-style\train-args.txt -Raw).Trim() -split "\s+" | Where-Object { $_ } }
foreach ($f in (Get-Content D:\songmate-style\train-families.txt | Where-Object { $_.Trim() })) {
  "===== train $f $extra $(Get-Date)" | Out-File -Append -Encoding utf8 $log
  $p = Start-Process -FilePath $py -ArgumentList (@("D:\songmate-style\train\train_family.py", $f.Trim(), "--root", "D:\songmate-style", "--acestep", "D:\songmate-acestep\ACE-Step-1.5") + $extra) -WorkingDirectory D:\songmate-style -NoNewWindow -Wait -PassThru -RedirectStandardOutput "D:\songmate-style\logs\train-$($f.Trim())-out.log" -RedirectStandardError "D:\songmate-style\logs\train-$($f.Trim())-err.log"
  "===== train $f exit $($p.ExitCode) $(Get-Date)" | Out-File -Append -Encoding utf8 $log
}
"===== all done $(Get-Date)" | Out-File -Append -Encoding utf8 $log
