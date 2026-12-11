# #1063 冷读基线：全量冷重启 / 慢 git 首扫 / Git Graph 末页追加（2026-12-12）

> **范围**：只测量、只记录基线，不改实现。四个数字对应 #1063 的后续阶段，改动由管理员据这些数字再定。
> **被测代码**：`dev` `bcaae1640db3fc67026ab13e914a7b9fef1e69f6`（本 worktree 已 reset 到 `origin/dev`），宿主半区用 `pnpm bundle` 产出的 `lib/index.js`。
> **复现**：`pnpm bundle` 后运行 `node scripts/perf-cold-read-bench.mjs --runs 5 --files 150000`（脚本见 [scripts/perf-cold-read-bench.mjs](../../scripts/perf-cold-read-bench.mjs) 与 [scripts/perf-cold-read-worker.mjs](../../scripts/perf-cold-read-worker.mjs)；默认 3 场景 × 5 次全量冷重启，约 3–4 分钟）。

---

## 一、基线数字（可直接作 #1063 的对照组）

| # | 指标 | 基线（5 次中位数） | 取值方式 | 对后续阶段的含义 |
|---|---|---|---|---|
| 1 | 同一会话首次冷读 | **1 次**（31 会话共 31 次 `sessionPersistence.stat`；整份日志 `open()` = 0；读取 126,976 B） | 30 个 detached 会话各 1 次 `session.cwd` + 1 个恢复会话 12 次 API + 36 次 `GET /sidebar/file` 同时发起（78 并发） | 0.28.1 的 single-flight + 0.29 的 header 冷读已生效；阶段 1 不必再修「首次冷读次数」 |
| 2 | 冷 cwd 路径 p50 / p95 / p99 | **3.77 / 3.92 / 4.42 ms**（整段 burst 5.19 ms） | 同上 78 个请求的逐请求 wall time；每次重复内取分位，5 次取中位数 | 阶段 1 的 `/sidebar/*` p95 对照基线 |
| 3 | 慢 git 首扫（24 会话 × 24 候选路径，注入 450 ms/spawn） | **1176 次 spawn**（49/会话：600 `--show-toplevel` + 576 identity）；**stampede 22.54 s**；单会话 p50/p95 **22.52 / 22.54 s**；>100 ms 的 warn **0 条** | 24 个 attached 会话并发各 1 次 `session.cwd`；每次 spawn 由 `child_process.spawn` 注入 450 ms；再发一轮热请求复核 | 阶段 1 的「首扫 spawn 次数与 p95」对照；阶段 3 的 warn 基线为 0（当前完全无信号） |
| 4 | Git Graph 末页追加（10,000 + 50） | 去重：`some()` **2.32 ms** → `Set`（现行）**0.29 ms**（8.0×）；真实 `layoutGraph` **3.76 ms**；追加合计 **6.20 → 4.05 ms** | 10,000 条已加载 + 50 条新页（45 新、3 重复、2 短哈希碰撞），旧算法按 #1241 改动前源码逐字复刻作对照 | 阶段 4 已由 #1241 落地；这里给出改前/改后数字与语义断言 |

补充事实（同一次重复内取样，5 次一致）：

- 冷重启的 30 个 detached 会话**没有任何 git spawn**：`activeWorktreeRootOf()` 对未 attach 的会话在探测前直接返回 base。慢 git 只在 attached 会话上发生（第 3 行）。
- 热复核：31 个会话再问一轮只多 **0 次** header 读、p95 **0.30 ms**；慢 git 场景第二轮 **0 次** 额外 spawn、p95 **0.23 ms**——TTL 缓存照常工作。
- 冷场景整段 78 并发只读 31 × 4 KiB = 126,976 B，RSS 峰值增量 **0.35–1.17 MB**（中位 1.1 MB）；external 采样中位 40 B、单次最高 127 KB（31 个 4 KiB buffer 的瞬时值，2 ms 采样抓不到峰值）。不存在整份 39 MB 日志解码，与 0.28.0 事故的 `44 × 39 MB ≈ 1.7 GB` 不在同一量级。
- 请求结果符合预期：42 个 `session.cwd` 全 200；36 个媒体路由 400（探针文件不存在，cwd 解析已完成）。

---

## 二、测量环境

| 项 | 值 |
| --- | --- |
| 机器 | Windows 10.0.26300 x64（本机），AMD Ryzen 7 9700X（16 逻辑核），30.88 GiB |
| Node | v24.21.0（类型剥离与 ESM 均用系统 Node） |
| git | 2.56.0.windows.4.niugit（慢 git 为**注入**的 450 ms/次，不是本机 spawn 耗时） |
| 被测入口 | `lib/index.js`（`pnpm bundle` 产出；`bcaae164` 源码） |
| 宿主替身 | 与 `tests/smoke.spec.ts` 同形的 cordis 上下文：`sessions`、`sessionPersistence`、`workingDirectory`、`webServer`、`logger`；路由、鉴权 fence、JSON 解析、媒体路由全部是真实实现 |
| 时间 | 2026-12-12 02:49（Asia/Shanghai）；5 次冷重启，每次全新 Node 进程 |

**真与假**（数字的可解释边界）：

- **真**：插件路由表与 `sessionCwdOf` / `storedHeaderCwdOf` / `activeWorktreeRootOf` / `cwdOf` 的 single-flight、TTL、LRU 全部按源码执行；Git Graph 的 `layoutGraph` 也是真实函数。
- **注入**：`sessionPersistence.stat()` 读 39 MB 产物的**前 4 KiB**（与宿主的 header-only 读同形）并计数，`open()` 计数后直接拒绝，任何回退到整份日志的改动都会以 `openCalls > 0` 暴露；`git` 由 patch 过的 `child_process.spawn` 应答两种 `rev-parse` 形状并注入延迟。
- **不在测量内**：HTTP/浏览器传输、宿主自身启动、真实磁盘上的 git 进程启动、React 渲染；这些都留给既有 e2e perf lane。

---

## 三、场景与数据构造

### 3.1 全量冷重启（第 1、2 行）

- **会话产物**：一份 **39,886,933 B**（事故样本的精确字节数）的 `session.v4.jsonl.zstd`，每个会话 id 用硬链接指向同一份内容，55 个会话共 1 份实体。
- **工作区**：150,000 个小文件（事故矩阵的「15 万级文件工作区」）。该数字只用于还原场景：被测冷 cwd 路径从不解列目录，200 文件与 150,000 文件的 1 次 smoke 复核给出相同的 31 次读与同一档 p95。
- **并发形态**：30 个 detached 会话各 1 次 `session.cwd`（恢复会话列表时的首次询问）+ 被恢复的 1 个会话同时发 12 次 `session.cwd` 与 36 次 `GET /sidebar/file`。后者对应 0.28.0 事故里「12 条路由 + 36 个 fs-watch 帧」的同一入口。
- **冷重启**：每次重复一个全新 Node 进程（模块级 cache 全空），场景文件复用；5 次重复，指标取中位数（min–max 见 JSON），p50/p95/p99 在每次重复的 78 个样本内计算。

### 3.2 慢 git 首扫（第 3 行）

- 24 个 **attached** 会话，各自一个真实目录作 base；每个会话的日志里有 24 个 `tool/call`，各自带一个绝对路径候选（`cwd` 字段）。
- 24 个会话同时各发 1 次 `session.cwd`；每次 git spawn 注入 **450 ms**（报告实测的慢机 spawn 成本），按 `--show-toplevel` / `--absolute-git-dir --git-common-dir` 返回可解析输出；候选 top 与 base 不同且 identity 相同（非 linked worktree），因此扫描会走完 24 个候选，正是 §1 描述的「base rev-parse + 最多 24 个候选路径 spawn」。
- 每会话 49 次 spawn = 1 次 base 探测 + 24 次候选 top + 24 次 identity；扫描在 `activeRootFromEvents` 里**串行** await，所以单会话 22.4 s 是「24 × 2 × 450 ms」的直接结果，24 个会话并发只是并行了各自的串行链。
- 之后立刻再发一轮 `session.cwd`：0 次新 spawn、p95 0.24 ms（15 s TTL 内），说明基线慢在**首扫**而不是重复询问。

### 3.3 Git Graph 末页追加（第 4 行）

- 已加载 10,000 条（`hashFull` 全哈希唯一），新页 50 条：45 条全新、3 条与已加载项完全重复、2 条短哈希相同但全哈希不同（必须保留）。
- 旧算法（#1241 之前）按 PR diff 逐字复刻：`previous.entries.some(old => old.hashFull === entry.hashFull)`；现行算法用 `Set`。两者产出数组逐字节相同（顺序、去重、短哈希碰撞保留）。
- 各自 20 次取中位；`layoutGraph` 是组件每次 append 都会重跑的**真实**客户端布局函数（5 次取中位），所以「追加合计」= 去重 + 布局，不含 React 提交与 DOM 更新。

---

## 四、原始输出

```text
PERF_JSON {"scenario":"cold","statCalls":31,"p95Ms":3.92,"burstMs":5.194}
PERF_JSON {"scenario":"slow-git","spawnCalls":1176,"p95Ms":22538.44,"stampedeMs":22538.926}
PERF_JSON {"scenario":"graph","mergeSomeMs":2.324,"mergeSetMs":0.286,"layoutMs":3.755}
```

完整 JSON（含每次重复、min/max、checks）默认写到 `%TEMP%/dsh-perf-cold-read-baseline.json`；本次运行的 checks 全部为 true（`oneStatPerSession` / `noWholeLogRead` / `warmReaskFree` / `allResolved` / `sameEntries` / `duplicateFiltered` / `collisionKept`）。

---

## 五、局限（数字怎么读）

1. **进程内测量**：没有起真实 `dsh web`，也不含浏览器与 HTTP 传输；绝对值小于真实端到端，但本次要对照的是插件内部路径，比值与次数是可比的。
2. **注入成本**：450 ms/spawn 是报告里的慢机常数，本机真实 git spawn 约 7 ms；换成真机时「22.5 s」会按 spawn 次数等比缩放，而不是固定 22.5 s。
3. **header 读成本**：fake `stat` 读 4 KiB（约 0.1 ms/次）；2026-10-27 对真实后端的实测是 48 个并发调用共 3 ms，同档。
4. **Git Graph**：只测去重 + `layoutGraph`（真实函数），不含 React/DOM；#1241 已合入，本行是「改前对照（复刻）vs 现行」。
5. **外部内存采样**：2 ms 一次的 `process.memoryUsage().external` 峰值抓不到 4 KiB buffer 的瞬时值，用 RSS 峰值增量（0.5–1.2 MB）读；这一项的意义在于「没有整份解码」，不是精确峰值。
6. **平台**：仅 Windows；Linux/macOS 的 spawn 成本与路径规则不同，阶段验收应在本机重跑同一脚本。

---

## 六、与 #1063 验收项的对应

- **「同一会话首次冷读 ≤ 1」**：基线已是 1/会话（31 次读、0 次整份 open），无需再修。
- **「`/sidebar/*` p95 ≤ 基线 50%」**：基线是 **3.92 ms**（冷 cwd 路径，78 并发）。
- **「spawn > 100 ms 必有一条 warn」**：基线 **0 条**（阶段 3 尚未落地）。
- **「Git Graph 末页追加耗时下降且语义不变」**：#1241 已完成；复刻对照给出 **2.32 → 0.29 ms**（去重）与 **6.20 → 4.05 ms**（去重 + 布局），语义断言全过。
- **阶段 1 的观察**：detached 冷路径 0 spawn；附着的 24 会话 × 24 候选 = 1176 spawn、单会话 22.4 s。是否要把「只对用户打开的会话解析 worktree / 并发 ≤2」写进实现，由管理员据这组数字决定。
