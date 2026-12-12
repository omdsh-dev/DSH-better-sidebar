# 常驻帧循环守则：#1355 高刷屏下不再被 rAF 拖满

**日期**：2026-12-12
**状态**：已实施（分支 `dsh/perf-runnable-guard`）
**触发**：[#1355](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1355)：300 Hz 屏上 DSH 渲染进程 62–77% / GPU 44–50% CPU，中文输入法候选框延迟、字符成批涌出；降到 60 Hz 后合并占用从 120% 掉到 33%（−72%）。

## 1. 复核：产物里那些 rAF 是谁的

#1355 的取证方式是数产物（`grep -c 'requestAnimationFrame' lib/*.js`）：67 处、11 条自调度循环。这个方法能定位「可疑」，但不能区分「插件自己的循环」与「被打进 chunk 的第三方库」。本仓库源码面的实测计数：

| 位置 | 裸 rAF 站点 | 自调度循环 | 归属 |
| --- | --- | --- | --- |
| `src/client/**/*.ts(x)` | 18 | 3 | 本插件 |
| 其中 `index.tsx`（宿主降级同步） | 1 | 1（常驻） | **本插件**，本轮修复对象 |
| 其中 `tasks-layout-tween.ts` / `TasksGraph.tsx` | 4 | 2（有界） | 本插件，不动 |
| 其余 13 处 | 13 | 0 | 一次性合帧 / 布局后补测 |
| 惰性 chunk（CodeMirror / mermaid / xterm）与内联依赖 | 产物里其余的全部 | 各自的 | 第三方，本轮不碰 |

结论：**插件自己拥有的常驻循环只有一条**——宿主页面给 `<html>`/`<body>` 自己加页面级 transform 时启用的「降级视口同步」（`index.tsx` 的 `sync`）。它每趟都做 `getBoundingClientRect()` 加一次祖先链 `getComputedStyle()` 走查，而这条链是自调度的：面板 300 Hz，它就每秒 300 次强制布局，为的是同一个答案。

其余两处自调度循环是**有界**的（`progress < 1` 才续帧，跑满即停）：它们的代价由时长封顶，且降频会在高刷屏上肉眼可见地变糙，按「不动无关动画」留在面板节拍上。

## 2. 决策

1. **只给常驻循环上预算。** 一次性请求是延迟承诺（拖拽合帧必须在本帧生效），有界动画是平滑承诺（时长封顶），两者都不该被 60 fps 上限改写。
2. **预算 60 趟/秒 + 0.9 松弛。** 严格 16.67 ms 的判据会让 60 Hz 面板（16.6–16.7 ms 一帧）在 pass/skip 之间摆动、腰斩成 30 fps；乘 0.9 后 60 Hz 每帧都过、300 Hz 每五帧过一趟（仍是 60/s）。整帧对齐的代价是「除不尽的刷新率向下取整」（144 Hz → 48/s、75 Hz → 37.5/s）：守则可以少跑，不能超跑。
3. **隐藏页零趟，回来立刻补一趟。** 隐藏时把预算清零，恢复的第一帧就付，不欠旧时间戳。
4. **静态绊线。** `tests/steady-state.spec.tsx` 增加 rAF 站点清单与常驻循环归属清单：新增裸站点、或把常驻循环改回裸 rAF，都会红。

## 3. 实施

- `src/client/frame-loop.ts`（新增）：`createFrameLoop(pass, { fps, hidden })` —— 保持 rAF 链（恢复仍落在下一显示帧），但按预算丢帧；`pass` 返回 `false` 即停，`stop()` 可从 `pass` 内部调用。
- `src/client/index.tsx`：降级视口同步改走 `createFrameLoop`，几何对齐后 `return false` 自停；卸载时 `stopHostSync()` 取消，不再留裸 `cancelAnimationFrame` 分支。挂载探针改成「面板宿主还没渲染就下一帧再看」，上限 120 帧：原实现只看一帧，React 的提交晚一帧就永久错过降级（#1355 的 e2e lane 正是这么暴露出来的）。
- `tests/frame-loop.spec.ts`（新增）：确定性帧驱动，把「300 Hz 下裸循环 300 趟/秒 → 守则 60 趟/秒」钉成断言，并覆盖 60 Hz 不变、144 Hz 取整、隐藏零趟、内部 `stop()`、幂等。
- `tests/steady-state.spec.tsx`：两份清单（站点 / 归属）。
- `tests/e2e/degraded-sync.e2e.ts`（新增，独立文件是硬约束：`launchOptions` 只能在文件作用域，放进 describe 组会被 Playwright 拒绝）：`degraded-sync` 指标——用 init script 在页面脚本之前给 `<html>` 加 `scale(0.9)` 强制降级模式，启动参数关掉 vsync 让 rAF 脱离 60 Hz，5 秒空闲窗里数**面板宿主自己的 rect 读取次数**（即那条循环的 pass 数）。

## 4. 实测

### 4.1 节拍（已测，确定性）

用 Node 直接执行 `src/client/frame-loop.ts`（确定性帧驱动，1 秒窗口，每帧推进 `1000/hz`）：

| 刷新率 | 裸自调度循环 | 走守则 |
| --- | --- | --- |
| 300 Hz | **300 趟/秒** | **60 趟/秒** |
| 240 Hz | — | 60 |
| 144 Hz | 144 | 48（整帧向下取整） |
| 120 Hz | — | 60 |
| 60 Hz | 60 | 60（不变） |
| `fps: 30` @ 240 Hz | — | 30 |

### 4.2 真机（CI 挂载 lane，head `7741a596`）

`plugin-mount` lane 跑的 `tests/e2e/degraded-sync.e2e.ts`——真实 `dsh web` + 无头 Chromium，启动参数关掉 vsync 让 rAF 脱离 60 Hz——在改后产物上给出：

```
PERF_SUMMARY degraded-sync 5.0s: passes=289 rate=58/s forcedLayout=1.3ms (0ms/s)
```

- pass 率 **58/s**（5 秒 289 趟）：60/s 预算在真机产物上成立，用例断言 ≤ 75/s；
- 每趟 `getBoundingClientRect` 的平均代价约 **0.004ms**（不同 run 在 0.004–0.011ms 之间波动），5 秒窗共 1.3ms；
- 同一 run 的其它稳态数字未受影响：`PERF_SUMMARY steady-state 15s: live500=1 rect=31 style=31 hitTest=0 session.cwd=0`。

**改前的真机数字没有取到。** 这条循环只在降级模式下运行，`before` 需要在同一 lane 上再挂一版未加守则的产物，本轮没有做第二次打包/挂载。可复现的改前/改后对照目前有两项：§4.1 的确定性节拍（同一帧驱动下 300 趟/秒 → 60 趟/秒），以及本节的「守则后」真机点。按本节每趟约 0.004ms 折算，300 Hz 上未加守则的同一循环每秒多跑 240 趟，读数代价是 5 倍——但它仍是毫秒级；#1355 报告的 62–77% 渲染进程 CPU 里，这条循环只是其中一块（其余多半来自打进 chunk 的 CodeMirror / mermaid / xterm 各自的调度）。300 Hz 硬件上的 CPU / 帧时间仍未实测。

仓库门禁由 CI 承担（本机 `pnpm install --frozen-lockfile` 装不完：冷装从 store 导入只有约 0.2–3 包/秒，累计一个多小时只写进 `node_modules/.pnpm` 约 69 MB）：`ci` / `ci-windows` / `plugin-mount` 全绿，run [48917259466](https://github.com/omdsh-dev/DSH-better-sidebar/actions/runs/48917259466)。

## 5. 明确不做

- 不碰第三方 chunk 内部的 rAF（CodeMirror 的 measure、mermaid 的渲染、xterm 的刷新）：它们不属于本插件的调度，改了会在升级时被覆盖；
- 不动有界 tween / glide（理由见 §1）；
- 不给 CSS 动画加节流：仓库里 `infinite` 的那几处只动 `opacity` / `background-position`，不触发布局，且大部分挂在忙碌态上；
- 不引入全局 `requestAnimationFrame` 包装：那会把宿主的帧也一起限流，越界。

## 6. 复现

```bash
# 单元：节拍契约
pnpm exec vitest run tests/frame-loop.spec.ts tests/steady-state.spec.tsx

# 真机：降级同步的 pass 率（需要 pnpm build && pnpm pack）
TARBALL=./dsh-better-sidebar-*.tgz bash scripts/e2e-mount.sh --grep 'degraded-sync'
# 看 PERF_SUMMARY degraded-sync 5.0s: passes=… rate=…/s
```
