#!/usr/bin/env bash
set -euo pipefail

# 唐人街桌游 v1.0 阿里云一键打包部署脚本
# 用法：
#   ./scripts/deploy-aliyun.sh                # 默认部署到 root@101.132.134.186:/opt/chinatown-game
#   DRY_RUN=1 ./scripts/deploy-aliyun.sh      # 仅在本地测试打包并检查体积，不上传服务器
#   SERVER_HOST=1.2.3.4 ./scripts/deploy-aliyun.sh  # 覆盖目标主机

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVER_USER="${SERVER_USER:-root}"
SERVER_HOST="${SERVER_HOST:-101.132.134.186}"
SSH_PORT="${SSH_PORT:-22}"
REMOTE_DIR="${REMOTE_DIR:-/opt/chinatown-game}"
BACKUP_DIR="${BACKUP_DIR:-/opt/chinatown-game-backups}"
PM2_NAME="${PM2_NAME:-chinatown}"
PORT="${PORT:-4288}"
SKIP_TESTS="${SKIP_TESTS:-0}"
DRY_RUN="${DRY_RUN:-0}"

TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
ARCHIVE_NAME="chinatown-release-${TIMESTAMP}.tar.gz"
LOCAL_ARCHIVE="/tmp/${ARCHIVE_NAME}"

cleanup() {
  rm -f "${LOCAL_ARCHIVE}"
}
trap cleanup EXIT

cd "${ROOT_DIR}"

echo "==> [1/5] 本地质量检查"
if [[ "${SKIP_TESTS}" != "1" ]]; then
  npm test
else
  echo "    已跳过 npm test (SKIP_TESTS=1)"
fi

echo "==> [2/5] 打包生产发布包 (${ARCHIVE_NAME})"
COPYFILE_DISABLE=1 tar -czf "${LOCAL_ARCHIVE}" \
  --exclude=".git" \
  --exclude=".gitignore" \
  --exclude=".dockerignore" \
  --exclude=".claude" \
  --exclude=".DS_Store" \
  --exclude="*/.DS_Store" \
  --exclude="node_modules" \
  --exclude="design" \
  --exclude="docs" \
  --exclude="test" \
  --exclude="deploy" \
  --exclude="scripts" \
  --exclude="qa" \
  --exclude="tmp" \
  --exclude="public/demos" \
  --exclude="*.log" \
  --exclude=".env" \
  --exclude=".env.*" \
  --exclude="启动唐人街桌游.command" \
  package.json \
  package-lock.json \
  server \
  shared \
  public

ARCHIVE_SIZE="$(du -h "${LOCAL_ARCHIVE}" | awk '{print $1}')"
FILE_COUNT="$(tar -tzf "${LOCAL_ARCHIVE}" | wc -l | tr -d ' ')"
echo "    发布包就绪：${ARCHIVE_SIZE}（共 ${FILE_COUNT} 个文件/目录）"

if [[ "${DRY_RUN}" == "1" ]]; then
  echo "==> DRY_RUN=1：本地预检通过，未连接远程服务器。"
  exit 0
fi

SSH_OPTS=(-p "${SSH_PORT}" -o StrictHostKeyChecking=accept-new)
SCP_OPTS=(-P "${SSH_PORT}" -o StrictHostKeyChecking=accept-new)
REMOTE_TARGET="${SERVER_USER}@${SERVER_HOST}"

echo "==> [3/5] 上传发布包到 ${REMOTE_TARGET}:/tmp/${ARCHIVE_NAME}"
scp "${SCP_OPTS[@]}" "${LOCAL_ARCHIVE}" "${REMOTE_TARGET}:/tmp/${ARCHIVE_NAME}"

echo "==> [4/5] 远端备份、解压、安装生产依赖并重启 pm2 (${PM2_NAME})"
ssh "${SSH_OPTS[@]}" "${REMOTE_TARGET}" bash -s -- \
  "${REMOTE_DIR}" "${BACKUP_DIR}" "${PM2_NAME}" "${PORT}" "/tmp/${ARCHIVE_NAME}" "${TIMESTAMP}" <<'REMOTE_EOF'
set -euo pipefail
REMOTE_DIR="$1"
BACKUP_DIR="$2"
PM2_NAME="$3"
PORT="$4"
REMOTE_ARCHIVE="$5"
TIMESTAMP="$6"

mkdir -p "${BACKUP_DIR}"

if [[ -d "${REMOTE_DIR}" && -f "${REMOTE_DIR}/package.json" ]]; then
  echo "    备份当前线上版本 -> ${BACKUP_DIR}/chinatown-${TIMESTAMP}.tar.gz"
  tar --exclude="node_modules" -czf "${BACKUP_DIR}/chinatown-${TIMESTAMP}.tar.gz" -C "${REMOTE_DIR}" .
  # 仅保留最近 5 份回滚备份
  ls -1t "${BACKUP_DIR}"/chinatown-*.tar.gz 2>/dev/null | tail -n +6 | xargs -r rm -f
fi

STAGE_DIR="${REMOTE_DIR}.staging-${TIMESTAMP}"
rm -rf "${STAGE_DIR}"
mkdir -p "${STAGE_DIR}"
tar -xzf "${REMOTE_ARCHIVE}" -C "${STAGE_DIR}"
rm -f "${REMOTE_ARCHIVE}"

cd "${STAGE_DIR}"
if [[ -f package-lock.json ]]; then
  npm ci --omit=dev --no-audit --no-fund
else
  npm install --omit=dev --no-audit --no-fund
fi

OLD_DIR="${REMOTE_DIR}.old-${TIMESTAMP}"
if [[ -d "${REMOTE_DIR}" ]]; then
  mv "${REMOTE_DIR}" "${OLD_DIR}"
fi
mv "${STAGE_DIR}" "${REMOTE_DIR}"
rm -rf "${OLD_DIR}"

cd "${REMOTE_DIR}"
if pm2 describe "${PM2_NAME}" >/dev/null 2>&1; then
  NODE_ENV=production PORT="${PORT}" DISABLE_TEST_MODE=1 pm2 restart "${PM2_NAME}" --update-env
else
  NODE_ENV=production PORT="${PORT}" DISABLE_TEST_MODE=1 pm2 start server/index.js --name "${PM2_NAME}"
fi
pm2 save
REMOTE_EOF

echo "==> [5/5] 远端健康检查 (http://127.0.0.1:${PORT}/api/health)"
ssh "${SSH_OPTS[@]}" "${REMOTE_TARGET}" "sleep 1 && curl -fsS http://127.0.0.1:${PORT}/api/health && echo ''"

echo "部署完成！线上服务 ${PM2_NAME} 已在端口 ${PORT} 运行（DISABLE_TEST_MODE=1）。"
