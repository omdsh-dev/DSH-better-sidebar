# dsh-better-sidebar 仓库规则（AGENTS）

> 这里只放**每次动手必守的规则**与**文档目录**；详细规范、命令与契约一律放在 [docs/](docs/) 下。

## 必守

- **宿主边界**：只服务当前 DSH 线（`0.4.0-rc.1+`，见 [docs/dsh-version-adaptation.md](docs/dsh-version-adaptation.md)），不写运行时兼容层；**禁止修改 DSH 源码**，插件只通过 `cordis.patch.yml` + profile 挂载。
- **Node 基线**：与 DSH 0.4.0-rc.1 对齐，`engines.node` 为 `^24.22.3 || >=26.13.1`；CI / release 的 setup-node 钉 `24.22.3`，安装脚本、e2e 与文档同批同步。
- **分支**：功能 / 修复从 `dev` 切 `feat|fix|chore|docs|test/*` 并合回 `dev`；`main` 只收发版且**受保护**（必须走 PR，禁强推 / 删除）；纯文档改动可直接提交 `dev`。
- **门禁**：非文档改动跑 `typecheck + lint + test`；动构建 / 公开导出面加 `build + check:consumer-types`；动承载面必跑真实宿主 `test:mount`。
- **隔离测试**：每次跑真机 / 手工 DSH 测试必须使用**全新临时 `DSH_HOME` + 新建独立 profile 配置 + 新端口**（`--port 0` 或随机未占用端口，**绝不碰 `~/.dsh`**）；测完必须停掉进程并删除临时目录、临时截图与多余 `.tgz`（做法见 [docs/development.md](docs/development.md)）。
- **市场受管安装约束**：依赖里不得出现 `cordis`，`scripts` 不得含 `preinstall` / `install` / `postinstall` / `prepare`（`tests/contracts/market-manifest.spec.ts` 守护）。
- **开发红线**：构建纯度、懒加载 chunk、i18n、皮肤 token、保存语义、稳态开销、单一数据源——见 [docs/development.md](docs/development.md)。
- **变更日志**：用户可见变更在 `CHANGELOG.unpublish/` 新增独立的[中英文条目](docs/release.md#pending)。提交前运行 `node scripts/changelog.mjs`。发版时统一生成两份 CHANGELOG。

## 文档目录

| 想找什么 | 去哪 |
| --- | --- |
| 开发规范细则（构建 / i18n / 皮肤 / 稳态 / 隔离测试 / 测试目录与门禁） | [docs/development.md](docs/development.md) |
| 发版步骤、版本号同步清单、Release note 模板 | [docs/release.md](docs/release.md) |
| DSH 基线、支持线对照表、抬基线清单 | [docs/dsh-version-adaptation.md](docs/dsh-version-adaptation.md) |
| 宿主契约（原 §3.4 第 1–13 条与现行约束） | [docs/host-contracts.md](docs/host-contracts.md) |
| 外部插件接入 API 全参考 | [docs/external-plugin-guide.md](docs/external-plugin-guide.md) |
| Issue / PR 分诊 | [.agents/skills/issue-triage/SKILL.md](.agents/skills/issue-triage/SKILL.md) |
| 外部 PR 合入 / 贡献者署名 | [.agents/skills/external-pr-integration/SKILL.md](.agents/skills/external-pr-integration/SKILL.md) |
