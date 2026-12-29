@echo off
chcp 65001 >nul
setlocal EnableExtensions
title xjtu-syxt-ppt 助手 — 一键安装程序 (v1.0.0)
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
Write-Host ' ==============================================================' -ForegroundColor Cyan
Write-Host '  xjtu-syxt-ppt 助手 (v1.0.0) — 西安交大录播课程 PPT 提取扩展' -ForegroundColor White
Write-Host '  Chrome / Edge 独立扩展一键安装程序（无需篡改猴）' -ForegroundColor Green
Write-Host ' ==============================================================' -ForegroundColor Cyan
Write-Host ''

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
  Write-Host '[1/3] 检测到同目录离线 extension 文件夹，正在部署到永久目录...' -ForegroundColor Cyan
  Copy-Item -Path (Join-Path $scriptDir 'extension\*') -Destination $targetDir -Recurse -Force
} elseif (Test-Path $localManifest) {
  Write-Host '[1/3] 检测到本地离线扩展文件，正在部署到永久目录...' -ForegroundColor Cyan
  Get-ChildItem -Path $scriptDir -Exclude '*.bat','*.ps1','*.sh','*.command','*.crx','*.zip','*指南*.html' | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination $targetDir -Recurse -Force
  }
} elseif ($siblingZip) {
  Write-Host ('[1/3] 检测到同目录离线压缩包 ' + $siblingZip.Name + '，正在解压部署...') -ForegroundColor Cyan
  Extract-XjtuExtensionZip $siblingZip.FullName $targetDir
} elseif ($repoManifest -and (Test-Path $repoManifest)) {
  Write-Host '[1/3] 检测到项目 extension 目录，正在部署到永久目录...' -ForegroundColor Cyan
  Copy-Item -Path (Join-Path (Split-Path -Parent $scriptDir) 'extension\*') -Destination $targetDir -Recurse -Force
} else {
  Write-Host '[1/3] 正在从 GitHub Release 下载最新独立扩展包（含内置离线中文 OCR 模型）...' -ForegroundColor Cyan
  $tmpZip = Join-Path $env:TEMP ('xjtu-syxt-ppt-' + [Guid]::NewGuid().ToString('N') + '.zip')
  $zipUrl = 'https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest/download/xjtu-syxt-ppt.zip'
  $sources = @(
    @{ name = '国内镜像加速 (gh-proxy)'; url = 'https://gh-proxy.com/' + $zipUrl },
    @{ name = '国内镜像加速 (ghfast)';   url = 'https://ghfast.top/' + $zipUrl },
    @{ name = 'GitHub 官方直连';          url = $zipUrl },
    @{ name = '备用镜像 (ghproxy.net)';   url = 'https://ghproxy.net/' + $zipUrl }
  )
  $downloaded = $false
  foreach ($s in $sources) {
    Write-Host ('      尝试通道：' + $s.name + ' ...') -ForegroundColor DarkGray
    try {
      Invoke-WebRequest -Uri $s.url -OutFile $tmpZip -UseBasicParsing -TimeoutSec 35
      if ((Test-Path $tmpZip) -and (Get-Item $tmpZip).Length -gt 20000) {
        $downloaded = $true
        Write-Host ('      下载成功（' + [Math]::Round((Get-Item $tmpZip).Length / 1MB, 2) + ' MB）') -ForegroundColor Green
        break
      }
    } catch {}
  }
  if (-not $downloaded) {
    throw '所有在线下载通道均超时。请打开 https://mistral0402.github.io/xjtu-syxt-ppt/ 下载离线分享包 xjtu-syxt-ppt.zip，解压后双击运行本脚本即可零联网安装。'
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

Write-Host ('[2/3] 独立扩展已永久部署到：' + $targetDir) -ForegroundColor Green

$guideHtml = Join-Path (Split-Path -Parent $targetDir) 'install-guide.html'
$html = @"
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>xjtu-syxt-ppt 助手 — 最后 1 步完成安装</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;background:radial-gradient(circle at top,#0f172a,#020617);color:#f8fafc;font-family:-apple-system,Segoe UI,PingFang SC,Microsoft YaHei,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}
    .card{max-width:740px;width:100%;background:#111827;border:1px solid rgba(56,189,248,0.45);border-radius:20px;padding:28px 30px;box-shadow:0 24px 60px rgba(0,0,0,.55)}
    .badge{display:inline-block;padding:3px 10px;border-radius:999px;background:rgba(16,185,129,.18);color:#34d399;font-size:12px;font-weight:700;margin-bottom:10px}
    h1{margin:0 0 8px;font-size:22px;color:#f8fafc}
    .sub{color:#94a3b8;font-size:14px;margin:0 0 18px;line-height:1.6}
    .path-row{display:flex;gap:8px;align-items:center;background:#020617;border:1px solid #334155;border-radius:12px;padding:10px 12px;margin:14px 0 20px}
    .path{flex:1;font-family:Consolas,monospace;font-size:13px;color:#34d399;word-break:break-all}
    .copy-btn{padding:7px 12px;border:none;border-radius:8px;background:#0ea5e9;color:#fff;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap}
    .steps{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:18px}
    .step{background:#0b1120;border:1px solid #1e293b;border-radius:12px;padding:14px}
    .step-num{width:26px;height:26px;border-radius:50%;background:linear-gradient(135deg,#0284c7,#10b981);color:#fff;font-weight:800;font-size:13px;display:flex;align-items:center;justify-content:center;margin-bottom:8px}
    .step h3{margin:0 0 6px;font-size:14px;color:#e2e8f0}
    .step p{margin:0;font-size:12.5px;color:#94a3b8;line-height:1.6}
    .step strong{color:#38bdf8}
    .tip{padding:13px 15px;border-radius:12px;background:rgba(16,185,129,.12);border:1px solid rgba(52,211,153,.35);font-size:13px;color:#a7f3d0;line-height:1.65;margin-bottom:16px}
    .actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
    .cta{display:inline-block;text-decoration:none;padding:10px 16px;border-radius:10px;background:linear-gradient(135deg,#059669,#10b981);color:#fff;font-size:13px;font-weight:700}
    .sec{display:inline-block;text-decoration:none;padding:10px 16px;border-radius:10px;background:#1e293b;border:1px solid #334155;color:#e2e8f0;font-size:13px;font-weight:600}
    @media(max-width:680px){.steps{grid-template-columns:1fr}}
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">✓ xjtu-syxt-ppt 助手（v1.0.0）已部署至本地永久目录</span>
    <h1>只差最后 10 秒：在浏览器里确认加载一次</h1>
    <p class="sub">扩展目录路径已自动复制到剪贴板。若你是<strong>覆盖升级</strong>，直接在扩展管理页点击 <strong>xjtu-syxt-ppt 助手</strong> 卡片上的刷新图标（↻）即可。</p>
    <div class="path-row">
      <div class="path" id="extPath">$targetDir</div>
      <button class="copy-btn" id="copyBtn">复制路径</button>
    </div>
    <div class="steps">
      <div class="step">
        <div class="step-num">1</div>
        <h3>切到扩展管理页</h3>
        <p>点击刚自动打开的标签页（<code>chrome://extensions</code> 或 <code>edge://extensions</code>）。</p>
      </div>
      <div class="step">
        <div class="step-num">2</div>
        <h3>打开「开发者模式」</h3>
        <p>开启页面右上角（Edge 在左侧）的 <strong>开发者模式</strong> 开关。</p>
      </div>
      <div class="step">
        <div class="step-num">3</div>
        <h3>拖入 extension 文件夹</h3>
        <p>把弹出的 <code>extension</code> 文件夹<strong>直接拖进页面</strong>；或点「加载已解压的扩展程序」→ 按 <strong>Ctrl+V</strong> 回车。</p>
      </div>
    </div>
    <div class="tip">
      <strong>永久生效 · 纯本地离线：</strong>完成首次确认后重启浏览器依然自动启用，完整内置离线中文 OCR 模型，校园网离线可用。点击浏览器右上角 🧩 图标可将其固定到工具栏。
    </div>
    <div class="actions">
      <a class="cta" href="https://rms-v5.xjtu.edu.cn/my-capture-courses" target="_blank" rel="noopener">立即打开西交大资源管理平台使用 →</a>
      <a class="sec" href="https://mistral0402.github.io/xjtu-syxt-ppt/" target="_blank" rel="noopener">查看项目主页与使用教程</a>
    </div>
  </div>
  <script>
    document.getElementById('copyBtn').onclick = function () {
      var text = document.getElementById('extPath').textContent;
      if (navigator.clipboard) navigator.clipboard.writeText(text).catch(function(){});
      this.textContent = '已复制 ✓';
      var b = this;
      setTimeout(function(){ b.textContent = '复制路径'; }, 2000);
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
Write-Host '[3/3] 路径已复制到剪贴板，正在识别默认浏览器并打开扩展管理页...' -ForegroundColor Yellow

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
Write-Host ' ==============================================================' -ForegroundColor Green
Write-Host '  部署成功！只需 10 秒完成浏览器一次性注册：' -ForegroundColor White
Write-Host '  1. 在刚打开的扩展页开启【开发者模式】；' -ForegroundColor Yellow
Write-Host '  2. 把弹出的 extension 文件夹直接【拖进扩展页】即可！' -ForegroundColor Yellow
Write-Host '  （后续升级直接点击扩展卡片上的 ↻ 刷新按钮即可）' -ForegroundColor Cyan
Write-Host ' ==============================================================' -ForegroundColor Green
Write-Host ''
