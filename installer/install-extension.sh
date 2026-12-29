#!/usr/bin/env bash
set -euo pipefail

TARGET_DIR="${XJTU_PPT_INSTALL_DIR:-$HOME/.xjtu-syxt-ppt/extension}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo ""
echo "=============================================================="
echo "  xjtu-syxt-ppt 助手 (v1.0.0) — 西安交大录播课程 PPT 提取扩展"
echo "  Chrome / Edge 独立扩展一键部署脚本 (macOS / Linux)"
echo "=============================================================="
echo ""

rm -rf "$TARGET_DIR"
mkdir -p "$TARGET_DIR"

if [ -f "$SCRIPT_DIR/extension/manifest.json" ]; then
  echo "[1/3] 检测到同目录离线 extension 文件夹，正在部署..."
  cp -R "$SCRIPT_DIR/extension/." "$TARGET_DIR/"
elif [ -f "$SCRIPT_DIR/manifest.json" ]; then
  echo "[1/3] 检测到本地扩展文件，正在部署..."
  rsync -a --exclude='*.bat' --exclude='*.ps1' --exclude='*.sh' --exclude='*.command' --exclude='*.crx' --exclude='*.zip' --exclude='*指南*.html' "$SCRIPT_DIR/" "$TARGET_DIR/" 2>/dev/null || cp -R "$SCRIPT_DIR/." "$TARGET_DIR/"
elif [ -f "$SCRIPT_DIR/../extension/manifest.json" ]; then
  echo "[1/3] 检测到项目 extension 目录，正在部署..."
  cp -R "$SCRIPT_DIR/../extension/." "$TARGET_DIR/"
else
  echo "[1/3] 正在下载最新独立扩展包..."
  TMP_ZIP="$(mktemp /tmp/xjtu-syxt-ppt-XXXXXX.zip)"
  TMP_UNZIP="$(mktemp -d /tmp/xjtu-syxt-ppt-unzip-XXXXXX)"
  ZIP_URL="https://github.com/Mistral0402/xjtu-syxt-ppt/releases/latest/download/xjtu-syxt-ppt.zip"
  curl -fsSL "https://gh-proxy.com/$ZIP_URL" -o "$TMP_ZIP" \
    || curl -fsSL "https://ghfast.top/$ZIP_URL" -o "$TMP_ZIP" \
    || curl -fsSL "$ZIP_URL" -o "$TMP_ZIP"
  unzip -qo "$TMP_ZIP" -d "$TMP_UNZIP"
  if [ -f "$TMP_UNZIP/extension/manifest.json" ]; then
    cp -R "$TMP_UNZIP/extension/." "$TARGET_DIR/"
  else
    cp -R "$TMP_UNZIP/." "$TARGET_DIR/"
  fi
  rm -rf "$TMP_ZIP" "$TMP_UNZIP"
fi

echo "[2/3] 独立扩展已部署至：$TARGET_DIR"

if command -v pbcopy >/dev/null 2>&1; then
  printf "%s" "$TARGET_DIR" | pbcopy
  echo "[3/3] 路径已复制到剪贴板，正在打开浏览器扩展页与访达窗口..."
fi

if [ "$(uname)" = "Darwin" ]; then
  open -R "$TARGET_DIR" || true
  if [ -d "/Applications/Google Chrome.app" ]; then
    open -a "Google Chrome" "chrome://extensions" || true
  elif [ -d "/Applications/Microsoft Edge.app" ]; then
    open -a "Microsoft Edge" "edge://extensions" || true
  fi
fi

echo ""
echo "✅ 部署完成！最后一步（约 10 秒）："
echo "   1. 在浏览器扩展页（chrome://extensions 或 edge://extensions）开启「开发者模式」；"
echo "   2. 将弹出的 extension 文件夹直接拖进扩展页（或点「加载已解压的扩展程序」选择：$TARGET_DIR）。"
echo ""
