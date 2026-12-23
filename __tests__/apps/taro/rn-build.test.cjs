const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { publishRnBuild } = require('../../../apps/taro/rn-build')

/**
 * 创建独立的暂存目录、版本和含原生包的旧产物。
 * @param {import('node:test').TestContext} t - 当前用例，负责清理工作区。
 * @returns {Promise<{root: string, output: string, lock: string}>} 产物位置。
 */
async function setUpRelease(t) {
  const root = await fs.mkdtemp(path.join(tmpdir(), 'hybrid-rn 发布 %-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const output = path.join(root, 'dist/rn/android')
  const lock = path.join(root, 'dist/rn/.android.publish.lock')
  await fs.mkdir(path.join(output, 'app/debug'), { recursive: true })
  await fs.writeFile(path.join(output, 'app/debug/HybridApp-debug.apk'), '原生安装包')
  await fs.writeFile(path.join(root, 'dist/version.txt'), '20261223080000\n')
  const previous = await createStage(root, '旧产物', true)
  await publishRnBuild('android', previous, root)
  return { root, output, lock }
}

/**
 * 模拟 Android Metro 写出的基础包、页面文件和资源清单。
 * @param {string} root - 临时项目根目录。
 * @param {string} label - 标识本次构建的文件内容。
 * @param {boolean} [withIcon] - 是否生成原生图片，用于验证旧资源恢复或移除。
 * @returns {Promise<string>} Metro 暂存目录。
 */
async function createStage(root, label, withIcon = false) {
  const staging = path.join(root, label)
  await fs.mkdir(path.join(staging, 'pages'), { recursive: true })
  await fs.writeFile(path.join(staging, 'index.android.bundle'), `${label}基础包`)
  await fs.writeFile(path.join(staging, 'pages/example.js'), `${label}页面`)
  const assets = []
  if (withIcon) {
    const icon = 'drawable-mdpi/icon.png'
    await fs.mkdir(path.join(staging, 'drawable-mdpi'))
    await fs.writeFile(path.join(staging, icon), `${label}图片`)
    assets.push(icon)
  }
  await fs.writeFile(path.join(staging, '.rn-page-assets.json'), JSON.stringify({ example: assets }))
  return staging
}

/**
 * 在独立进程取得真实发布锁，暂停于旧清单移除后，等待显式信号继续。
 * @param {import('node:test').TestContext} t - 当前用例。
 * @param {string} root - 临时项目根目录。
 * @param {string} staging - 待发布的 Metro 暂存目录。
 * @returns {Promise<{child: import('node:child_process').ChildProcess, exit: Promise<unknown[]>}>} 发布子进程及退出状态。
 */
async function pausePublisher(t, root, staging) {
  const entry = require.resolve('../../../apps/taro/rn-build')
  const script = `
    const fs = require('node:fs/promises')
    const path = require('node:path')
    const { once } = require('node:events')
    const [entry, root, staging] = process.argv.slice(1)
    const { publishRnBuild } = require(entry)
    const originalRename = fs.rename
    const oldManifest = path.join(root, 'dist/rn/android/manifest.json')
    process.once('SIGTERM', () => process.send('已中止'))
    fs.rename = async (source, dest) => {
      await originalRename(source, dest)
      if (source !== oldManifest) return
      const resume = once(process, 'message')
      process.send('已取得锁')
      await resume
    }
    publishRnBuild('android', staging, root).then(
      () => { process.disconnect() },
      error => {
        if (!error.message.includes('发布被中断')) console.error(error)
        process.exitCode = 1
        process.disconnect()
      }
    )
  `
  const child = spawn(process.execPath, ['-e', script, entry, root, staging], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc']
  })
  const exit = once(child, 'exit')
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await exit
  })
  const [state] = await Promise.race([once(child, 'message'), exit])
  assert.equal(state, '已取得锁')
  return { child, exit }
}

// RN-08，两个进程竞争同一平台发布锁。先暂停写入进程，再验证另一发布方快速失败。
test('同平台并发发布由一个进程完成并保留其他产物', { timeout: 10000 }, async t => {
  const { root, output, lock } = await setUpRelease(t)
  const first = await createStage(root, '第一份')
  const second = await createStage(root, '第二份', true)
  const { child, exit } = await pausePublisher(t, root, first)
  await assert.rejects(publishRnBuild('android', second, root), /正在发布或等待恢复/)
  child.send('继续')
  assert.deepEqual(await exit, [0, null])

  assert.equal(await fs.readFile(path.join(output, 'index.android.bundle'), 'utf8'), '第一份基础包')
  assert.equal(await fs.readFile(path.join(output, 'pages/example.js'), 'utf8'), '第一份页面')
  const manifest = JSON.parse(await fs.readFile(path.join(output, 'manifest.json'), 'utf8'))
  assert.deepEqual(manifest.files.map(file => file.path), ['index.android.bundle', 'pages/example.js'])
  await assert.rejects(fs.access(path.join(output, 'drawable-mdpi')), { code: 'ENOENT' })
  await assert.rejects(fs.access(lock), { code: 'ENOENT' })
  assert.equal(await fs.readFile(path.join(output, 'app/debug/HybridApp-debug.apk'), 'utf8'), '原生安装包')
})

// RN-09，基础包已换成新版后模拟页面文件改名失败，检查旧清单、代码、资源及 APK。
test('发布期间写入失败会恢复上次的完整产物', async t => {
  const { root, output, lock } = await setUpRelease(t)
  const oldManifest = await fs.readFile(path.join(output, 'manifest.json'), 'utf8')
  const staging = await createStage(root, '新产物')
  const rename = fs.rename
  t.mock.method(fs, 'rename', async (source, dest) => {
    if (source === path.join(staging, 'pages')) {
      assert.equal(await fs.readFile(path.join(output, 'index.android.bundle'), 'utf8'), '新产物基础包')
      await assert.rejects(fs.access(path.join(output, 'manifest.json')), { code: 'ENOENT' })
      throw new Error('模拟页面文件发布失败')
    }
    await rename(source, dest)
  })

  await assert.rejects(publishRnBuild('android', staging, root), /模拟页面文件发布失败/)
  assert.equal(await fs.readFile(path.join(output, 'manifest.json'), 'utf8'), oldManifest)
  assert.equal(await fs.readFile(path.join(output, 'index.android.bundle'), 'utf8'), '旧产物基础包')
  assert.equal(await fs.readFile(path.join(output, 'pages/example.js'), 'utf8'), '旧产物页面')
  assert.equal(await fs.readFile(path.join(output, 'drawable-mdpi/icon.png'), 'utf8'), '旧产物图片')
  assert.equal(await fs.readFile(path.join(output, 'app/debug/HybridApp-debug.apk'), 'utf8'), '原生安装包')
  await assert.rejects(fs.access(lock), { code: 'ENOENT' })
})

// RN-10，在另一进程已开始替换产物时发送 SIGTERM，验证普通进程终止不留下发布锁。
test('发布过程收到 SIGTERM 后恢复旧清单并释放锁', { timeout: 10000 }, async t => {
  const { root, output, lock } = await setUpRelease(t)
  const oldManifest = await fs.readFile(path.join(output, 'manifest.json'), 'utf8')
  const { child, exit } = await pausePublisher(t, root, await createStage(root, '新产物'))
  const interrupted = once(child, 'message')
  assert.equal(child.kill('SIGTERM'), true)
  const [notice] = await interrupted
  assert.equal(notice, '已中止')
  child.send('继续')
  assert.deepEqual(await exit, [1, null])
  assert.equal(await fs.readFile(path.join(output, 'manifest.json'), 'utf8'), oldManifest)
  await assert.rejects(fs.access(lock), { code: 'ENOENT' })
})

// RN-11，发布与恢复均模拟写入失败，避免不完整清单对外出现。
test('回滚失败保留旧文件备份并阻止其他发布进程', async t => {
  const { root, output, lock } = await setUpRelease(t)
  const oldManifest = await fs.readFile(path.join(output, 'manifest.json'), 'utf8')
  const staging = await createStage(root, '新产物')
  const rename = fs.rename
  t.mock.method(fs, 'rename', async (source, dest) => {
    if (source === path.join(staging, 'pages')) throw new Error('模拟页面发布失败')
    if (source === path.join(lock, 'previous', 'pages')) throw new Error('模拟旧页面恢复失败')
    await rename(source, dest)
  })
  await assert.rejects(publishRnBuild('android', staging, root), /回滚也未完成/)
  await assert.rejects(fs.access(path.join(output, 'manifest.json')), { code: 'ENOENT' })
  assert.equal(await fs.readFile(path.join(lock, 'previous/manifest.json'), 'utf8'), oldManifest)
  assert.equal(await fs.readFile(path.join(lock, 'previous/pages/example.js'), 'utf8'), '旧产物页面')
  await assert.rejects(publishRnBuild('android', await createStage(root, '再次构建'), root), /正在发布或等待恢复/)
})

// RN-12，拒绝 Metro 暂存目录里意外生成的原生安装包目录，避免覆盖独立产物。
test('拒绝发布不受 RN 管理的条目并保留已有安装包', async t => {
  const { root, output, lock } = await setUpRelease(t)
  const oldManifest = await fs.readFile(path.join(output, 'manifest.json'), 'utf8')
  const staging = await createStage(root, '新产物')
  await fs.mkdir(path.join(staging, 'app'))
  await fs.writeFile(path.join(staging, 'app/extra.apk'), '意外产物')
  await assert.rejects(publishRnBuild('android', staging, root), /不受发布管理的条目：app/)
  assert.equal(await fs.readFile(path.join(output, 'app/debug/HybridApp-debug.apk'), 'utf8'), '原生安装包')
  assert.equal(await fs.readFile(path.join(output, 'manifest.json'), 'utf8'), oldManifest)
  await assert.rejects(fs.access(lock), { code: 'ENOENT' })
})
