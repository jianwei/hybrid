import { spawnSync } from 'node:child_process'
import { constants } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
const rnOnly = args[0] === 'rn'
const metroArgs = rnOnly ? args.slice(1) : args
const targets = ['build:ios', 'build:android', 'build:harmony:rn']
if (!rnOnly) targets.unshift('build:h5')

// H5 写入共享版本后，各端依次构建，避免多个 Metro 进程同时重置缓存。
const startedAt = performance.now()
for (const target of targets) {
  const options = target === 'build:h5' ? [] : metroArgs
  const { error, status, signal } = spawnSync('pnpm', ['run', target, ...options], {
    cwd: root,
    stdio: 'inherit'
  })
  if (error) console.error(`无法启动 ${target}：${error.message}`)
  if (status !== 0) {
    process.exitCode = status ?? (signal ? 128 + constants.signals[signal] : 1)
    break
  }
}
console.log(`构建耗时 ${((performance.now() - startedAt) / 1000).toFixed(2)} 秒`)
