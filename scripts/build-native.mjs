import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const nativeDir = resolve(root, 'native')
const targetKey = `${process.platform}-${process.arch}`
const outDir = resolve(nativeDir, 'prebuilds', targetKey)
const outPath = resolve(outDir, 'dsh_better_sidebar_native.node')

const args = ['build', '--release']
if (process.argv.includes('--offline'))
  args.push('--offline')

execFileSync('cargo', args, { cwd: nativeDir, stdio: 'inherit' })

const libName = process.platform === 'win32'
  ? 'dsh_better_sidebar_native.dll'
  : process.platform === 'darwin'
    ? 'libdsh_better_sidebar_native.dylib'
    : 'libdsh_better_sidebar_native.so'

const targetDir = process.env.CARGO_TARGET_DIR
  ? resolve(nativeDir, process.env.CARGO_TARGET_DIR)
  : resolve(nativeDir, 'target')
const builtPath = resolve(targetDir, 'release', libName)
if (!existsSync(builtPath)) {
  throw new Error(`Expected built native library at ${builtPath}`)
}
mkdirSync(outDir, { recursive: true })
copyFileSync(builtPath, outPath)
console.log(`Built native addon (${targetKey}): ${outPath}`)
