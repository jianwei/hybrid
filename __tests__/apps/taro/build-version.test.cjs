const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { readBuildVersion, writeBuildVersion } = require('../../../apps/taro/build-version.cjs')

// RN-05，P0 版本共享回归。用临时目录模拟全新工作区，测试结束后移除产物。
test('首次 RN 初始化版本，后续重建复用，H5 生产构建刷新共享文件', t => {
  const dir = mkdtempSync(join(tmpdir(), 'hybrid-version-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'dist', 'version.txt')
  const next = new Date('2026-12-23T16:00:01Z')

  // 1. 首次构建写入北京时间，单独重建 RN 仍读取同一值。
  const first = readBuildVersion(file)
  assert.match(first, /^\d{14}$/)
  assert.equal(readFileSync(file, 'utf8').trim(), first)
  assert.equal(readBuildVersion(file), first)

  // 2. H5 更新文件后，所有消费者都读取新版本。
  writeBuildVersion(next, file)
  assert.equal(readBuildVersion(file), '20261224000001')

  // 3. 无效版本不能被 RN 静默覆盖。
  writeFileSync(file, 'invalid')
  assert.throws(() => readBuildVersion(file))
  assert.equal(readFileSync(file, 'utf8'), 'invalid')
})
