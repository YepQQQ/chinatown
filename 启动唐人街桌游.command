#!/bin/bash
set -e

cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:$PATH"

PORT="${PORT:-4288}"
URL="http://127.0.0.1:${PORT}/?test=1"
HEALTH_URL="http://127.0.0.1:${PORT}/api/health"

echo "=========================================="
echo "  唐人街桌游 · 一键启动器 (端口 ${PORT})"
echo "=========================================="

if ! command -v node >/dev/null 2>&1; then
  echo "❌ 未找到 Node.js，请先安装 Node.js 后重试。"
  read -r -p "按回车键关闭窗口..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "正在首次安装依赖..."
  npm install
fi

# 获取当前局域网 IP（方便手机同 Wi-Fi 扫码/输入访问）
LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"

# 如果服务已经在运行，直接打开网页不重复占用端口
if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
  echo "✅ 服务已在端口 ${PORT} 运行中，正在为你打开浏览器..."
  echo "   电脑端：${URL}"
  if [ -n "$LAN_IP" ]; then
    echo "   手机端（同 Wi-Fi）：http://${LAN_IP}:${PORT}/?test=1"
  fi
  open "$URL"
  echo ""
  echo "你可以直接关闭此窗口，后台服务不受影响。"
  exit 0
fi

# 端口被其他非本服务占用时给出清晰提示
if lsof -iTCP:"$PORT" -sTCP:LISTEN -t >/dev/null 2>&1; then
  echo "⚠️ 端口 ${PORT} 已被其他程序占用，无法启动。"
  echo "   如需换端口，可运行：PORT=4289 ./启动唐人街桌游.command"
  read -r -p "按回车键关闭窗口..."
  exit 1
fi

echo "正在启动唐人街桌游服务..."
PORT="$PORT" node server/index.js &
SERVER_PID=$!

cleanup() {
  if kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    echo ""
    echo "正在停止唐人街桌游服务..."
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

# 等待服务就绪后自动打开浏览器
for _ in $(seq 1 40); do
  if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
    break
  fi
  if ! kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    echo "❌ 服务启动失败，请查看上方报错信息。"
    read -r -p "按回车键关闭窗口..."
    exit 1
  fi
  sleep 0.15
done

echo ""
echo "✅ 启动成功！已自动打开浏览器："
echo "   电脑端：${URL}"
if [ -n "$LAN_IP" ]; then
  echo "   手机端（同 Wi-Fi）：http://${LAN_IP}:${PORT}/?test=1"
fi
echo ""
echo "💡 保持此窗口开启即可持续游玩；按 Ctrl+C 或关闭窗口会停止服务。"
echo "=========================================="

open "$URL"
wait "$SERVER_PID"
