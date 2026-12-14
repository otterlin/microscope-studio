@echo off
chcp 65001 >nul
echo ======================================================
echo   MicroScope Studio - 啟動本機顯微鏡網頁伺服器
echo ======================================================
echo.
set PORT=8080

where python >nul 2>nul
if %errorlevel%==0 (
    echo 正在使用 Python 啟動伺服器於 http://localhost:%PORT% ...
    start "" "http://localhost:%PORT%"
    python -m http.server %PORT%
    goto :eof
)

where npx >nul 2>nul
if %errorlevel%==0 (
    echo 正在使用 Node.js 啟動伺服器於 http://localhost:%PORT% ...
    start "" "http://localhost:%PORT%"
    npx --yes serve -l %PORT% .
    goto :eof
)

echo 未偵測到 Python 或 Node.js，改用 PowerShell 啟動簡易伺服器...
start "" "http://localhost:%PORT%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$l = New-Object System.Net.HttpListener; $l.Prefixes.Add('http://localhost:%PORT%/'); $l.Start(); Write-Host 'Listening on http://localhost:%PORT%/ (Press Ctrl+C to stop)'; while ($l.IsListening) { $c = $l.GetContext(); $p = $c.Request.Url.LocalPath.TrimStart('/'); if ([string]::IsNullOrEmpty($p)) { $p = 'index.html' }; $f = Join-Path (Get-Location) $p; if (Test-Path $f -PathType Leaf) { $ext = [System.IO.Path]::GetExtension($f).ToLower(); $mime = switch ($ext) { '.html' {'text/html; charset=utf-8'} '.css' {'text/css; charset=utf-8'} '.js' {'application/javascript; charset=utf-8'} '.png' {'image/png'} '.jpg' {'image/jpeg'} '.svg' {'image/svg+xml'} default {'application/octet-stream'} }; $c.Response.ContentType = $mime; $b = [System.IO.File]::ReadAllBytes($f); $c.Response.ContentLength64 = $b.Length; $c.Response.OutputStream.Write($b, 0, $b.Length) } else { $c.Response.StatusCode = 404 }; $c.Response.Close() }"
