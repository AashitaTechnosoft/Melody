$ErrorActionPreference = "Continue"
$env:UV_CACHE_DIR = "D:\songmate-acestep\uv-cache"
New-Item -ItemType Directory -Force D:\songmate-style\data, D:\songmate-style\logs | Out-Null
Set-Location D:\songmate-style
$log = "D:\songmate-style\logs\setup-prep.log"
"start $(Get-Date)" | Out-File $log
uv venv --python C:\Users\PC\AppData\Local\Programs\Python\Python311\python.exe prep-venv *>> $log
uv pip install --python prep-venv\Scripts\python.exe --index-url https://download.pytorch.org/whl/cu128 --extra-index-url https://pypi.org/simple --index-strategy unsafe-best-match "torch==2.7.1+cu128" "torchaudio==2.7.1+cu128" demucs faster-whisper soundfile scipy numpy *>> $log
"done $LASTEXITCODE $(Get-Date)" | Out-File -Append $log
