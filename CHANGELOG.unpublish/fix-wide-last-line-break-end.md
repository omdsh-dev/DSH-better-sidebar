## zh

- 🐞 **修复 UTF-16 / UTF-32 分页读取误把含 `0x0A` 低字节的字符当作换行切分的问题**：`lastLineBreakEnd` 此前只检查宽字符码元中换行字节位是否为 `0x0A`，未校验其余字节是否为 `0x00`，导致 `上`（`U+4E0A`）、`《`（`U+300A`）或高位代理 `U+D80A` 等字符被误判为换行并在行中或代理对中间截断页面；未对齐尾字节也会返回越界偏移。现改为按完整码元校验 `U+000A` 并限定在完整码元范围内扫描。
  - 🧪 测试：`tests/editor/text-encoding.spec.ts`、`tests/files/fs-read-page.spec.ts`。

## en

- 🐞 **Fix paged reads of UTF-16 / UTF-32 files splitting on characters whose low byte is `0x0A`**: `lastLineBreakEnd` previously checked only the `0x0A` byte lane without verifying that the remaining byte(s) of the code unit are `0x00`, causing characters such as `上` (`U+4E0A`), `《` (`U+300A`), or high surrogates like `U+D80A` to be treated as line breaks and splitting lines or surrogate pairs across page boundaries, as well as returning an out-of-bounds offset on unaligned buffers. It now matches only complete `U+000A` code units within aligned unit bounds.
  - 🧪 Tests: `tests/editor/text-encoding.spec.ts` and `tests/files/fs-read-page.spec.ts`.
