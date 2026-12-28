## zh

- 🩹 **懒加载的 editor / terminal / Mermaid 视图现在跟随 DSH 的语言设置**：这些视图此前各自打包了 locales 模块副本，只看到空的 locale 状态并回退到浏览器语言。现在 locales 运行时作为 DSH 的 package-local shared chunk（`client.locales.js`）只保留一个实例，核心与 UI chunk 通过宿主模块系统加载并共享同一份语言状态；懒加载 chunk 也从插件自建路由迁移到 DSH 的 package-local chunk 机制。

## en

- 🩹 **Editor, terminal and Mermaid views now follow DSH's language setting**: these lazy views previously bundled their own locales module copies, so they saw empty locale state and fell back to the browser language. The locale runtime is now one package-local shared chunk (`client.locales.js`), loaded through DSH's module system and shared by the core and UI chunks; the lazy chunks also move from the plugin's own bundle route to DSH's package-local chunk mechanism.
