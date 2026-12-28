## zh

- 空闲页面不再每 500ms 强制整页布局重算：右侧栏展开态改为跟随 DOM / 尺寸变化，空白会话备用入口的让位测量同样改为事件驱动，只保留 2.5s 低频兜底。

## en

- Idle pages no longer force a full layout recalc every 500ms: right-panel open state now follows DOM and resize changes, and the blank-session fallback entry realigns the same way, with only a 2.5s fallback.
