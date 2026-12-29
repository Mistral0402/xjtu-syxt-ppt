@echo off
chcp 65001 >nul
setlocal EnableExtensions
title xjtu-syxt-ppt 助手 (v1.1.0)
set "XJTU_PPT_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = [System.IO.File]::ReadAllText($env:XJTU_PPT_SELF, [System.Text.Encoding]::UTF8); $p = ($c -split '(?m)^#__PS_START__\r?\n', 2)[1]; Invoke-Expression $p"
set "XJTU_PPT_RC=%ERRORLEVEL%"
if not "%XJTU_PPT_NO_PAUSE%"=="1" pause
exit /b %XJTU_PPT_RC%
goto :eof
#__PS_START__
$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

Write-Host ''
Write-Host 'xjtu-syxt-ppt 助手 (v1.1.0)' -ForegroundColor Cyan

$targetDir = if ($env:XJTU_PPT_INSTALL_DIR) { $env:XJTU_PPT_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'xjtu-syxt-ppt\extension' }
$scriptDir = Split-Path -Parent $env:XJTU_PPT_SELF
$localManifest = Join-Path $scriptDir 'manifest.json'
$subManifest = Join-Path $scriptDir 'extension\manifest.json'
$repoManifest = if ((Split-Path -Parent $scriptDir)) { Join-Path (Split-Path -Parent $scriptDir) 'extension\manifest.json' } else { '' }
$siblingZip = Get-ChildItem -Path $scriptDir -Filter 'xjtu-syxt-ppt*.zip' -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1

function Extract-XjtuExtensionZip([string]$zipPath, [string]$destDir) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
  try {
    $hasExtPrefix = $false
    foreach ($e in $zip.Entries) {
      if ($e.FullName -eq 'extension/manifest.json') { $hasExtPrefix = $true; break }
    }
    foreach ($entry in $zip.Entries) {
      $rel = $entry.FullName
      if ($rel.EndsWith('/')) { continue }
      if ($hasExtPrefix) {
        if (-not $rel.StartsWith('extension/')) { continue }
        $rel = $rel.Substring(10)
      } else {
        if ($rel.EndsWith('.bat') -or $rel.EndsWith('.sh') -or $rel.EndsWith('.command') -or $rel.EndsWith('使用与安装指南.html')) { continue }
      }
      if (-not $rel) { continue }
      $dest = Join-Path $destDir ($rel -replace '/', '\')
      $parent = Split-Path -Parent $dest
      if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
    }
  } finally {
    $zip.Dispose()
  }
}

if (Test-Path $targetDir) {
  Remove-Item -Path $targetDir -Recurse -Force -ErrorAction SilentlyContinue
}
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null

if (Test-Path $subManifest) {
  Write-Host '[1/3] 正在部署本地扩展目录...' -ForegroundColor Gray
  Copy-Item -Path (Join-Path $scriptDir 'extension\*') -Destination $targetDir -Recurse -Force
} elseif (Test-Path $localManifest) {
  Write-Host '[1/3] 正在部署本地扩展文件...' -ForegroundColor Gray
  Get-ChildItem -Path $scriptDir -Exclude '*.bat','*.ps1','*.sh','*.command','*.crx','*.zip','*指南*.html' | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination $targetDir -Recurse -Force
  }
} elseif ($siblingZip) {
  Write-Host '[1/3] 正在解压本地离线包...' -ForegroundColor Gray
  Extract-XjtuExtensionZip $siblingZip.FullName $targetDir
} elseif ($repoManifest -and (Test-Path $repoManifest)) {
  Write-Host '[1/3] 正在部署项目扩展目录...' -ForegroundColor Gray
  Copy-Item -Path (Join-Path (Split-Path -Parent $scriptDir) 'extension\*') -Destination $targetDir -Recurse -Force
} else {
  Write-Host '[1/3] 正在下载最新扩展包...' -ForegroundColor Gray
  $tmpZip = Join-Path $env:TEMP ('xjtu-syxt-ppt-' + [Guid]::NewGuid().ToString('N') + '.zip')
  $zipUrl = 'https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest/download/xjtu-syxt-ppt.zip'
  $sources = @(
    'https://gh-proxy.com/' + $zipUrl,
    'https://ghfast.top/' + $zipUrl,
    $zipUrl,
    'https://ghproxy.net/' + $zipUrl
  )
  $downloaded = $false
  foreach ($u in $sources) {
    try {
      Invoke-WebRequest -Uri $u -OutFile $tmpZip -UseBasicParsing -TimeoutSec 35
      if ((Test-Path $tmpZip) -and (Get-Item $tmpZip).Length -gt 20000) {
        $downloaded = $true
        break
      }
    } catch {}
  }
  if (-not $downloaded) {
    throw '下载失败，请检查网络或前往 https://mistral0402.github.io/xjtu-syxt-ppt/ 下载离线包。'
  }
  try {
    Extract-XjtuExtensionZip $tmpZip $targetDir
  } finally {
    Remove-Item $tmpZip -Force -ErrorAction SilentlyContinue
  }
}

if (-not (Test-Path (Join-Path $targetDir 'manifest.json'))) {
  throw '部署失败：未找到 manifest.json'
}

Write-Host ('[2/3] 已部署至：' + $targetDir) -ForegroundColor Green

$guideHtml = Join-Path (Split-Path -Parent $targetDir) 'install-guide.html'
$html = @"
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>xjtu-syxt-ppt 助手 — 导入扩展</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;background:#070c17;color:#f8fafc;font-family:-apple-system,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px}
    .card{max-width:680px;width:100%;background:#0f172a;border:1px solid rgba(148,163,184,.2);border-radius:18px;padding:28px 30px}
    .top{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px}
    h1{margin:0;font-size:20px;font-weight:700}
    .ver{font-size:12px;color:#34d399;background:rgba(16,185,129,.14);padding:3px 10px;border-radius:999px;font-weight:600}
    .sub{margin:0 0 18px;font-size:13.5px;color:#94a3b8}
    .path-row{display:flex;gap:8px;align-items:center;background:#020617;border:1px solid #1e293b;border-radius:10px;padding:9px 12px;margin-bottom:20px}
    .path{flex:1;font-family:Consolas,monospace;font-size:12.5px;color:#7dd3fc;word-break:break-all}
    .copy-btn{padding:6px 12px;border:none;border-radius:7px;background:#0ea5e9;color:#fff;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:20px}
    .pane{background:#0b1120;border:1px solid #1e293b;border-radius:12px;padding:16px}
    .pane h2{margin:0 0 10px;font-size:14.5px;color:#f8fafc}
    .pane ol{margin:0;padding-left:18px;font-size:13px;color:#cbd5e1;line-height:1.8}
    .pane strong{color:#f8fafc}
    code{background:#1e293b;color:#7dd3fc;padding:1px 5px;border-radius:4px;font-family:Consolas,monospace;font-size:12px}
    .foot{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding-top:14px;border-top:1px solid #1e293b;font-size:12.5px;color:#94a3b8}
    .cta{text-decoration:none;padding:9px 16px;border-radius:9px;background:#10b981;color:#fff;font-size:13px;font-weight:600}
    @media(max-width:620px){.grid{grid-template-columns:1fr}}
  </style>
</head>
<body>
  <div class="card">
    <div class="top">
      <h1>在浏览器中导入 xjtu-syxt-ppt 助手</h1>
      <span class="ver">已部署 v1.1.0</span>
    </div>
    <p class="sub">扩展路径已复制到剪贴板；若为覆盖升级，直接在扩展管理页点击刷新（↻）即可。</p>
    <div class="path-row">
      <div class="path" id="extPath">$targetDir</div>
      <button class="copy-btn" id="copyBtn">复制路径</button>
    </div>
    <div class="grid">
      <div class="pane">
        <h2>Google Chrome</h2>
        <ol>
          <li>地址栏打开 <code>chrome://extensions</code></li>
          <li>开启右上角 <strong>开发者模式</strong></li>
          <li>点左上角 <strong>加载已解压的扩展程序</strong> → 按 <strong>Ctrl+V</strong> 回车（或直接拖入 <code>extension</code> 文件夹）</li>
        </ol>
      </div>
      <div class="pane">
        <h2>Microsoft Edge</h2>
        <ol>
          <li>地址栏打开 <code>edge://extensions</code></li>
          <li>开启左侧 <strong>开发人员模式</strong></li>
          <li>点 <strong>加载解压缩的扩展</strong> → 按 <strong>Ctrl+V</strong> 回车（或直接拖入 <code>extension</code> 文件夹）</li>
        </ol>
      </div>
    </div>
    <div class="foot">
      <span>首次加载后永久生效，重启浏览器无需再次导入。</span>
      <a class="cta" href="https://rms-v5.xjtu.edu.cn/my-capture-courses" target="_blank" rel="noopener">打开西交大资源管理平台 →</a>
    </div>
  </div>
  <script>
    document.getElementById('copyBtn').onclick = function () {
      var text = document.getElementById('extPath').textContent;
      if (navigator.clipboard) navigator.clipboard.writeText(text).catch(function(){});
      this.textContent = '已复制';
      var b = this;
      setTimeout(function(){ b.textContent = '复制路径'; }, 1800);
    };
  </script>
</body>
</html>
"@
[System.IO.File]::WriteAllText($guideHtml, $html, [System.Text.UTF8Encoding]::new($false))

if ($env:XJTU_PPT_NO_LAUNCH -eq '1') {
  Write-Host 'INSTALLER_DRY_RUN_OK=TRUE' -ForegroundColor Green
  exit 0
}

try { Set-Clipboard -Value $targetDir } catch {}
Write-Host '[3/3] 路径已复制，正在打开浏览器扩展页与目录。' -ForegroundColor Cyan

$chromePaths = @(
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
)
$edgePaths = @(
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
)
$chrome = $chromePaths | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
$edge = $edgePaths | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

$defaultProg = ''
try {
  $defaultProg = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice' -ErrorAction SilentlyContinue).ProgId
} catch {}

if ($defaultProg -match 'Edge' -and $edge) {
  Start-Process $edge @('edge://extensions', $guideHtml)
} elseif ($defaultProg -match 'Chrome' -and $chrome) {
  Start-Process $chrome @('chrome://extensions', $guideHtml)
} elseif ($chrome) {
  Start-Process $chrome @('chrome://extensions', $guideHtml)
} elseif ($edge) {
  Start-Process $edge @('edge://extensions', $guideHtml)
} else {
  Start-Process $guideHtml
}
Start-Process explorer.exe ('/select,"' + $targetDir + '"')

Write-Host ''
Write-Host '  Chrome：chrome://extensions -> 右上角「开发者模式」->「加载已解压的扩展程序」' -ForegroundColor White
Write-Host '  Edge：  edge://extensions   -> 左侧「开发人员模式」->「加载解压缩的扩展」' -ForegroundColor White
Write-Host '  （或直接把弹出的 extension 文件夹拖进扩展页；升级点刷新 ↻ 即可）' -ForegroundColor DarkGray
Write-Host ''
