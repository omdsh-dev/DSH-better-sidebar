## zh

- 右侧「文件」面板新增「文件名 / 文件内容」搜索模式切换：内容模式按工作区搜索纯文本（大小写不敏感、按字面量匹配），按文件分组显示匹配行号与行预览，点击结果在编辑器中打开并定位到匹配行。内容搜索遵循 `explorerExclude`、隐藏文件与 `.gitignore` 规则，带结果上限与截断提示，并在查询变化、面板隐藏或关闭时取消在飞搜索。
  - 默认仍为原有的文件名搜索，键盘导航与行为保持不变；内容搜索基于 Host 侧 ripgrep（优先使用 DSH 自带的二进制），暂不支持正则表达式。

## en

- The right-side Files panel now switches between File names and File contents search: the content mode searches literal plain text across the workspace (case-insensitive), groups matching files with line numbers and line previews, and opens a clicked result in the editor at the matching line. Content search honors `explorerExclude`, hidden files and `.gitignore` rules, reports a result cap with a truncation notice, and cancels in-flight searches when the query changes or the panel is hidden or closed.
  - File-name search stays the default with its existing keyboard behavior unchanged; content search runs on Host-side ripgrep (preferring DSH's bundled binary) and does not yet support regular expressions.
