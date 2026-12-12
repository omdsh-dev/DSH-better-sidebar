# dsh-better-sidebar 仓库规则（AGENTS）

> 这里只放**每次动手都要遵守**的规则和**文档索引**；细则、模板与历史记录一律在 [docs/](docs/) 下。

## 必守

- **宿主边界**：只服务当前 DSH alpha 线（0.2.3-alpha.4+，见 [docs/dsh-version-adaptation.md](docs/dsh-version-adaptation.md)），不写运行时兼容层；**禁止修改 DSH 源码**，插件只通过 `cordis.patch.yml` + profile 挂载。
- **分支**：功能 / 修复从 `dev` 切 `feat|fix|chore|docs|test/*` 并合回 `dev`；`main` 只收发版且**受保护**（走 PR，禁强推 / 删除）；纯文档改动可直接提交 `dev`。
- **门禁**：非文档改动 typecheck + lint + test；动构建 / 公开导出面再加 build + check:consumer-types；动承载面必须跑真实宿主 `test:mount`。
- **市场受管安装约束**：依赖里不得出现 `cordis`，`scripts` 不得含 preinstall / install / postinstall / prepare（tests/market-manifest.spec.ts 守护）。
- **开发红线**：构建纯度、懒加载 chunk、i18n、皮肤 token、保存语义、稳态开销、单一数据源——理由与示例见 [docs/development.md](docs/development.md)。
- **用户可见变更**必须进 [CHANGELOG.md](CHANGELOG.md)（中文权威）与 [CHANGELOG_EN.md](CHANGELOG_EN.md)。

## 文档索引

| 想找什么 | 去哪 |
| --- | --- |
| 开发规范细则（构建 / i18n / 皮肤 / 稳态 / 测试矩阵 / 分支与门禁） | [docs/development.md](docs/development.md) |
| 发版步骤、版本号同步清单、Release note 模板 | [docs/release.md](docs/release.md) |
| DSH 基线、支持线、抬基线清单 | [docs/dsh-version-adaptation.md](docs/dsh-version-adaptation.md) |
| 宿主契约（原 §3.4 第 1–13 条，编号不变） | [docs/host-contracts.md](docs/host-contracts.md) |
| 插件接入 API 全参考 | [docs/external-plugin-guide.md](docs/external-plugin-guide.md) |
| 需求规格 | [docs/specs/](docs/specs/) |
| 设计史、历次适配与分诊记录 | [docs/plans/](docs/plans/) |
| Issue / PR 分诊 | [.agents/skills/issue-triage/SKILL.md](.agents/skills/issue-triage/SKILL.md) |
| 外部 PR 合入 / 贡献者署名 | [.agents/skills/external-pr-integration/SKILL.md](.agents/skills/external-pr-integration/SKILL.md) |
