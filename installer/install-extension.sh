#!/usr/bin/env bash
set -euo pipefail

TARGET_DIR="${XJTU_PPT_INSTALL_DIR:-$HOME/.xjtu-syxt-ppt/extension}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo ""
echo "xjtu-syxt-ppt 助手 v1.1.0"
echo "--------------------------------------------------"

rm -rf "$TARGET_DIR"
mkdir -p "$TARGET_DIR"

if [ -f "$SCRIPT_DIR/extension/manifest.json" ]; then
  echo "[1/3] 正在部署本地扩展文件..."
  cp -R "$SCRIPT_DIR/extension/." "$TARGET_DIR/"
elif [ -f "$SCRIPT_DIR/manifest.json" ]; then
  echo "[1/3] 正在部署本地扩展文件..."
  rsync -a --exclude='*.bat' --exclude='*.ps1' --exclude='*.sh' --exclude='*.command' --exclude='*.crx' --exclude='*.zip' --exclude='*指南*.html' "$SCRIPT_DIR/" "$TARGET_DIR/" 2>/dev/null || cp -R "$SCRIPT_DIR/." "$TARGET_DIR/"
elif [ -f "$SCRIPT_DIR/../extension/manifest.json" ]; then
  echo "[1/3] 正在部署项目扩展文件..."
  cp -R "$SCRIPT_DIR/../extension/." "$TARGET_DIR/"
else
  echo "[1/3] 正在下载最新扩展包..."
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

echo "[2/3] 已部署至：$TARGET_DIR"

if command -v pbcopy >/dev/null 2>&1; then
  printf "%s" "$TARGET_DIR" | pbcopy
  echo "[3/3] 路径已复制到剪贴板，正在打开浏览器扩展页..."
else
  echo "[3/3] 请按下方步骤导入浏览器..."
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
echo "部署完成，请按浏览器类型导入一次（仅首次需要）："
echo "  Google Chrome : 打开 chrome://extensions -> 开启右上角「开发者模式」-> 点「加载已解压的扩展程序」或拖入 extension 文件夹"
echo "  Microsoft Edge: 打开 edge://extensions   -> 开启左侧「开发人员模式」  -> 点「加载解压缩的扩展」或拖入 extension 文件夹"
echo ""
