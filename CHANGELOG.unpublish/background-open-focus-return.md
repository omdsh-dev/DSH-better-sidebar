## zh

- **后台任务 / 子代理不再把已展开的侧边栏切走**：此前“有新后台任务时自动激活任务管理页”在侧边栏正显示其他页面时仍会跳到任务管理页——插件误以为宿主的 `revealIfOpened: false` 会让 `openTab` 不聚焦，但 DSH 的页面打开本身总会展开并激活页面。现在后台打开后会把读者原先的活动页签立刻恢复，只留下任务页与未读红点；同时未读红点改为依据宿主真正的活动页签判定，不会再被展开态所有标题共有的 `visible: true` 立刻抹掉。

## en

- **A new background job or subagent no longer switches an expanded sidebar away from the reader's page**: "auto-activate the Tasks page for new background jobs" used to jump to the Tasks page even while the column showed another page — the plugin assumed `revealIfOpened: false` made DSH's `openTab` unfocused, but opening a page always expands the column and activates the page. A background open now focuses the reader's previous active tab back right away, leaving only the Tasks page and its unread dot. The unread dot is now retired only when the host's active-tab reader selects that page, not when the expanded title's `visible: true` (shared by every expanded title, active or not) first renders.
