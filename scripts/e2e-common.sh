# =============================================================================
# scripts/e2e-common.sh — e2e-mount.sh / e2e-aggregate-mount.sh / e2e-context.sh 的共享骨架：
# 日志三件套、前置校验、DSH_CMD / tarball 解析、scratch home 与清理 trap、
# scratch profile 三件套、dsh web 后台启动与就绪轮询。
#
# 纯开发侧库文件，不进 npm 包（package.json files 白名单无它）；
# install.sh / install.ps1 随 npm 包独立分发，必须自包含，绝不 source 本文件。
#
# Node 基线：DSH 0.4 宿主需要 Node.js ^24.22.3 || >=26.13.1（与 package.json#engines.node 同步）。
#
# 用法：调用方先设 E2E_TAG（say/warn/die 的日志前缀）再 source：
#   E2E_TAG=e2e-mount
#   source "$SCRIPT_DIR/e2e-common.sh"
#
# 依赖调用方已 `set -euo pipefail` 并定义 ROOT（仓库根绝对路径）。
# 两侧脚本有意保留的差异（行为等价，靠参数 / 调用点区分）：
#   - DSH_HOME 子路径：mount 用 $SCRATCH/home，aggregate 直接用 $SCRATCH；
#   - 就绪行 grep 正则：mount 要带 token 的完整 URL，aggregate 只取 origin
#     （两侧的理由见各自脚本的就绪行注释）；
#   - 额外清理项：aggregate 的 fixture 打包 TMP_DIR（mount 不设即跳过）。
# =============================================================================

: "${E2E_TAG:?必须先设置 E2E_TAG（日志前缀）再 source e2e-common.sh}"

# ── 日志三件套 ───────────────────────────────────────────────────────────────
say()  { printf '\033[32m[%s]\033[0m %s\n' "$E2E_TAG" "$*"; }
warn() { printf '\033[33m[%s]\033[0m %s\n' "$E2E_TAG" "$*" >&2; }
die()  { printf '\033[31m[%s]\033[0m %s\n' "$E2E_TAG" "$*" >&2; exit 1; }

# ── 前置校验 ─────────────────────────────────────────────────────────────────
# e2e_require_cmd <cmd> [用途]：不在 PATH 上即 die（沿用两脚本原有报错文案）。
e2e_require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    if [ $# -ge 2 ]; then
      die "未找到 $1（$2）"
    else
      die "未找到 $1"
    fi
  fi
}

# ── DSH_CMD 解析 ─────────────────────────────────────────────────────────────
# PATH 上的 dsh 优先，否则 npx 拉官方包（同 scripts/install.sh）。DSH_CMD
# 缺省值（`dsh`）由调用方从环境变量取好传入。
#
# 回退的 npx 版本是显式钉死的：不钉就会解析 npm 的 dist-tag，可能静默挂到
# 插件不支持的宿主上。**必须写精确版本，不能写 `@next`/`@alpha` 等 dist-tag**。
# 该版本必须与 package.json 的 DSH peer 基线同步。
DSH_NPX_SPEC="${DSH_NPX_SPEC:-@deepseek-ai/dsh@0.4.0-rc.1}"
e2e_resolve_dsh_cmd() {
  local explicit="${DSH_CMD}"
  if ! command -v "$DSH_CMD" >/dev/null 2>&1; then
    if command -v npx >/dev/null 2>&1; then
      say "PATH 上无 ${DSH_CMD}，回退 npx -y --package ${DSH_NPX_SPEC}"
      DSH_CMD="npx -y --package ${DSH_NPX_SPEC} dsh"
    else
      die "未找到 $DSH_CMD 或 npx；请先安装 DSH CLI（npm i -g @deepseek-ai/dsh）或用 DSH_CMD 指定"
    fi
  fi
  e2e_check_dsh_version "$explicit"
}

# 解析出的 CLI 版本必须与 peer 下限同一条支持线。这不是洁癖：宿主只比
# 基线早一个预发布时，`dsh plugin add` 的 bundle 协调会静默不写
# `dsh.profile.bundles`——CLI 退出码仍是 0，lane 却挂在「挂载未注册」上，
# 排查方向完全被带偏（本机 PATH 上的 dsh 一直是上一版，0.1.6-alpha.1 与
# 0.1.6-alpha.2 各实测过一次）。DSH_CMD 显式给出时不拦（调用方明确知道自
# 己在挂什么），只告警。
e2e_check_dsh_version() {
  local explicit="$1" actual expected
  expected="${DSH_EXPECT_VERSION:-0.4.0-rc.1}"
  # `dsh --version` 冷启动要走 npx，给足预算；拿不到版本就只告警。
  actual="$($DSH_CMD --version 2>/dev/null | tr -d '[:space:]' | head -c 64 || true)"
  case "$actual" in
    "$expected"|"$expected"*) return 0 ;;
  esac
  if [ "$explicit" = "dsh" ] && [ -n "$actual" ]; then
    die "PATH 上的 dsh 是 ${actual}，本仓库的基线是 ${expected}（peer 下限同一支持线）。请改用 DSH_CMD='npx -y --package @deepseek-ai/dsh@${expected} dsh'，或安装该版本。"
  fi
  warn "DSH_CMD 版本为 ${actual:-未知}，基线是 ${expected}——真机证据落在非基线宿主上。"
}

# ── tarball 解析 ─────────────────────────────────────────────────────────────
# TARBALL 已显式给出时原样使用；否则从仓库根 glob 里选。多个候选时取 mtime
# 最新——`ls | head -1` 的字典序会拿到旧版本号的历史 tarball，把冒烟挂到
# 过期产物上。未找到候选时返回非零，由调用方按各自文案 die。
e2e_resolve_tarball() {
  if [ -z "${TARBALL:-}" ]; then
    TARBALL="$(ls -t "$ROOT"/dsh-better-sidebar-*.tgz 2>/dev/null | head -1 || true)"
    local count
    count="$(ls "$ROOT"/dsh-better-sidebar-*.tgz 2>/dev/null | wc -l | tr -d ' ' || true)"
    [ "$count" -le 1 ] || warn "发现 $count 个 tarball，按 mtime 选用最新：$(basename "$TARBALL")（建议清理其余）"
  fi
  [ -n "$TARBALL" ] && [ -f "$TARBALL" ]
}

# ── scratch home 与清理 ──────────────────────────────────────────────────────
# 始终在本调用拥有的全新目录里运行：调用方给了 DSH_HOME_BASE（可能是真实
# ~/.dsh）时，只在其下新建子目录并只删除该子目录；缺省时直接用系统临时
# 目录。调用方提供的目录本身绝不写入或删除。
# $1 = mktemp 模板短名（dsh-e2e-mount / dsh-e2e-agg，便于区分两 lane 的残留）。
# DSH_HOME 用 $SCRATCH 还是其子路径由调用方自行 export（两 lane 的既有差异）。
e2e_make_scratch() {
  if [ -n "${DSH_HOME_BASE:-}" ]; then
    SCRATCH="$(mktemp -d "$DSH_HOME_BASE/$1.XXXXXX")"
  else
    SCRATCH="$(mktemp -d /tmp/$1.XXXXXX)"
  fi
}

# ── 进程树清理 ───────────────────────────────────────────────────────────────
# Windows/MSYS 下 npx 回退是 npx.exe → node(npx-cli) → cmd.exe → node(dsh) 的
# 多层链，`kill "$SERVER_PID"` 只能结束最外层 npx 包装进程，真正监听端口的
# node 服务会变成孤儿长期累积（issue #1462）。Windows 用 taskkill /T /F 结束
# 整棵树；Unix 在启动时用 `set -m` 让服务成为独立进程组组长，清理时向整个
# 进程组发信号。两者都只针对本次 `e2e_start_dsh_web` 记录的 SERVER_PID。
e2e_is_windows_msys() {
  local kernel=""
  kernel="$(/usr/bin/uname -s 2>/dev/null || uname -s 2>/dev/null || true)"
  case "$kernel" in
    MINGW*|MSYS*|CYGWIN*) return 0 ;;
  esac
  case "${OSTYPE:-}" in
    msys*|cygwin*|win32*) return 0 ;;
  esac
  return 1
}

# 把 MSYS/Cygwin PID 映射成 taskkill 需要的 Windows PID（WINPID）。
# Git for Windows 的 `$!` 是 MSYS PID，而 `ps -W` 第 4 列才是 WINPID；
# winuxcmd 的 bash 下两者相同，`ps -W` 同样给出该列。优先用 /usr/bin/ps，
# 避免 PATH 里其他 `ps` 实现看不到 MSYS 进程。
e2e_winpid() {
  local pid="$1" winpid=""
  if [ -x /usr/bin/ps ]; then
    winpid="$(/usr/bin/ps -W 2>/dev/null | awk -v pid="$pid" '$1 == pid && $4 ~ /^[0-9]+$/ { print $4; exit }' || true)"
  fi
  if [ -z "$winpid" ] && command -v ps >/dev/null 2>&1; then
    winpid="$(ps -W 2>/dev/null | awk -v pid="$pid" '$1 == pid && $4 ~ /^[0-9]+$/ { print $4; exit }' || true)"
  fi
  printf '%s\n' "${winpid:-$pid}"
}

# 结束 e2e_start_dsh_web 启动的整棵进程树（幂等；未启动时 no-op）。
e2e_stop_dsh_web() {
  local pid="${SERVER_PID:-}" winpid i
  [ -n "$pid" ] || return 0
  if e2e_is_windows_msys; then
    # MSYS 会把 /PID /T /F 当路径改写，必须关闭参数路径转换。
    if command -v taskkill >/dev/null 2>&1; then
      winpid="$(e2e_winpid "$pid")"
      MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' taskkill /PID "$winpid" /T /F >/dev/null 2>&1 || true
    else
      kill "$pid" 2>/dev/null || true
    fi
    wait "$pid" 2>/dev/null || true
    return 0
  fi
  # 进程组组长退出后组内子孙仍凭同一 PGID 收信号；负 PID 即整个进程组。
  kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
  for i in 1 2 3 4 5 6 7 8 9 10; do
    if ! kill -0 -- "-$pid" 2>/dev/null && ! kill -0 "$pid" 2>/dev/null; then
      break
    fi
    sleep 0.1 2>/dev/null || sleep 1
  done
  # 不肯响应 TERM 的子孙也必须在清理阶段收掉，不能留孤儿。
  if kill -0 -- "-$pid" 2>/dev/null || kill -0 "$pid" 2>/dev/null; then
    kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true
  fi
  wait "$pid" 2>/dev/null || true
}

# 安装统一清理 trap：EXIT 覆盖正常结束与失败，INT/TERM/HUP 转成标准退出码的
# `exit` 以触发 EXIT（e2e_cleanup），中断时同样结束进程树并删除 scratch。
e2e_install_cleanup_traps() {
  trap e2e_cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'exit 129' HUP
}

# EXIT trap 兜底清理：结束 dsh web 整棵进程树；清 aggregate lane 的 fixture
# 打包目录（TMP_DIR——mount lane 不设该变量即整段跳过）；最后按 KEEP_HOME 决定
# 是否删除 scratch。结尾显式 exit 回传 trap 触发时的退出码。
e2e_cleanup() {
  local code=$?
  trap '' INT TERM HUP
  e2e_stop_dsh_web || true
  if [ -n "${TMP_DIR:-}" ] && [ -d "${TMP_DIR:-}" ]; then
    rm -rf "$TMP_DIR"
  fi
  if [ -z "${KEEP_HOME:-}" ]; then
    if [ -d "${SCRATCH:-}" ]; then
      rm -rf "$SCRATCH"
    fi
  else
    warn "KEEP_HOME 已设置，保留 $SCRATCH"
  fi
  exit "$code"
}

# ── scratch profile 三件套 ───────────────────────────────────────────────────
# 引导 scratch profile（web 模板，镜像 dsh initProfile）；先写
# pnpm-workspace.yaml 的 minimumReleaseAgeExclude，避免 pnpm 11 拒绝 <24h 新版本
# ——同 install.sh。@deepseek-ai/* 通配与仓库根 pnpm-workspace.yaml 同策：钉的
# DSH alpha 常在发布后 24h 内跑 lane，没有豁免会被 minimumReleaseAge 直接拒装。
e2e_write_profile() {
  mkdir -p "$1"
  cat > "$1/package.json" <<EOF
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": {},
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"]
    }
  }
}
EOF
  printf '[]\n' > "$1/cordis.patch.yml"
  cat > "$1/pnpm-workspace.yaml" <<'EOF'
packages:
  - .

nodeLinker: hoisted
autoInstallPeers: false

minimumReleaseAgeExclude:
  - dsh-better-sidebar
  - '@deepseek-ai/*'
EOF
}

# ── dsh web 启动 + 就绪轮询 ──────────────────────────────────────────────────
# 后台启动 dsh web（--port 0 = OS 分配，避免端口冲突；keyless 可起）。
# `--no-open` 是必须的：宿主默认会在启动后打开系统浏览器，本地反复跑这条
# lane 会不断弹窗（CI 是无头环境不受影响，本地开发机不是）。基线宿主
# 0.2.2-rc.2 的 web app 已提供该 flag（@deepseek-ai/dsh-web-app/lib/startup.js）。
# $1 = stdout 日志；$2 = stderr 日志（缺省合并进 $1：mount lane 单文件，
# aggregate lane 分 out/err 两个文件）。写入全局 SERVER_PID。
e2e_start_dsh_web() {
  local use_job_control=0
  # POSIX：让后台服务成为独立进程组组长（$! 即 PGID）；Windows/MSYS 的
  # 进程组不可靠，清理走 taskkill /T，无需 set -m。
  if ! e2e_is_windows_msys; then
    case "$-" in
      *m*) ;;
      *) set -m; use_job_control=1 ;;
    esac
  fi
  if [ $# -ge 2 ]; then
    $DSH_CMD web --port "$PORT" --no-open >"$1" 2>"$2" </dev/null &
  else
    $DSH_CMD web --port "$PORT" --no-open >"$1" 2>&1 </dev/null &
  fi
  SERVER_PID=$!
  if [ "$use_job_control" -eq 1 ]; then
    set +m
  fi
}

# 轮询日志等待就绪行（最多 120s）。$1 = 参与轮询的日志文件；就绪行 ERE 与
# 多条命中的取舍（head/tail）由 E2E_READY_RE / E2E_READY_PICK 传入——这是
# 两条 lane 有意保留的差异（token URL vs 裸 origin，理由见各自脚本的就绪
# 行注释）。URL 提取统一为「命中串按空白分段取末段」：mount 的模式带
# `dsh web: ` 前缀（两段）故末段即完整 URL；aggregate 的模式不含空白故末段
# 即 origin——与原先两侧的 awk '{print $3}' / 直接取整行等价。
# 返回：0 = URL 已写入全局 URL；1 = 120s 超时；2 = 服务进程提前退出。
e2e_wait_dsh_web_ready() {
  URL=""
  local _
  for _ in $(seq 1 120); do
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      return 2
    fi
    if URL="$(grep -oE "$E2E_READY_RE" "$1" | "${E2E_READY_PICK:-head}" -1 | awk '{print $NF}')" && [ -n "$URL" ]; then
      return 0
    fi
    sleep 1
  done
  return 1
}
