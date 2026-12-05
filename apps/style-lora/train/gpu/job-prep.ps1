# SongMate style LoRA: stop live ACE-Step (VRAM), then Whisper + clips for the families listed in families.txt
$env:PYTHONUNBUFFERED = "1"; $env:PYTHONUTF8 = "1"; $env:HF_HOME = "D:\songmate-style\hf-cache"
$log = "D:\songmate-style\logs\prep.log"
Stop-ScheduledTask -TaskName "SongMate ACE-Step" -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*acestep-api*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 5
$fams = (Get-Content D:\songmate-style\families.txt).Trim()
"===== prep $fams $(Get-Date)" | Out-File -Append -Encoding utf8 $log
$extra = @(); if (Test-Path D:\songmate-style\prep-args.txt) { $extra = (Get-Content D:\songmate-style\prep-args.txt -Raw).Trim() -split "\s+" | Where-Object { $_ } }
Set-Location D:\songmate-style\train
& D:\songmate-style\prep-venv\Scripts\python.exe prepare_dataset.py --data-root D:\songmate-style\data --out D:\songmate-style\datasets --families $fams @extra *>> $log
"===== prep exit $LASTEXITCODE $(Get-Date)" | Out-File -Append -Encoding utf8 $log
