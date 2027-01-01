## zh

- 修复客户端 last-resort 诊断红条只增不减：同一阶段失败复用并更新同一行，不同阶段聚合在同一个可定位的容器中，逐条可关闭，并在插件卸载 / 热重载时随激活一起清理，不再需要刷新页面。

## en

- Fixed the client's last-resort diagnostic strip stacking indefinitely: a repeated failure in the same phase updates its existing row, different phases stack in one addressable container, each row can be dismissed, and plugin disposal / hot reload removes the strip together with the activation instead of requiring a page refresh.
