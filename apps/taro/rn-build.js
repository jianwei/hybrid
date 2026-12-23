const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs/promises')
const { mkdir, mkdtemp, readdir, readFile, rm, writeFile } = fs
const { constants } = require('node:os')
const path = require('node:path')
const { readBuildVersion } = require('./build-version.cjs')
const { getPageRoute } = require('./rn-page-serializer')

const repoDir = path.resolve(__dirname, '../..')
const stagingRoot = path.join(repoDir, '.cache/rn')
const manifestName = 'manifest.json'
const bundlePaths = new Map([
  ['ios', 'bundle/main.jsbundle'],
  ['android', 'index.android.bundle'],
  ['harmony', 'bundle/bundle.harmony.js']
])
const androidAssetEntries = ['pages', 'raw', ...[
  'ldpi', 'mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'
].map(density => `drawable-${density}`)]

/**
 * 从本次构建的暂存目录读取完整文件列表和实际字节。
 * @param {'ios' | 'android' | 'harmony'} platform - RN 目标平台。
 * @param {string} staging - 本次构建的暂存平台目录。
 * @param {string} bundlePath - 基础包的相对路径。
 * @param {string} versionFile - 共享的版本文件路径。
 * @returns {Promise<void>} 写完暂存清单后完成。
 */
async function writeManifest(platform, staging, bundlePath, versionFile) {
  const bundleDir = path.posix.dirname(bundlePath)
  const assetMapPath = path.join(staging, bundleDir, '.rn-page-assets.json')
  const pageAssets = JSON.parse(await readFile(assetMapPath, 'utf8'))
  await rm(assetMapPath)
  const entries = await readdir(staging, { recursive: true, withFileTypes: true })
  const filenames = entries
    .filter(entry => entry.isFile())
    .map(entry => path.relative(staging, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter(filename => filename !== manifestName)
    .sort()
  const files = []
  for (const filename of filenames) {
    const bytes = await readFile(path.join(staging, filename))
    files.push({ path: filename, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
  }
  const bundle = files.find(file => file.path === bundlePath)
  if (!bundle) throw new Error(`缺少 RN 基础包：${bundlePath}`)

  const filePaths = new Set(filenames)
  const pagesDir = path.posix.join(bundleDir, 'pages')
  const pages = Object.fromEntries(files
    .filter(file => path.posix.dirname(file.path) === pagesDir && file.path.endsWith('.js'))
    .map(file => {
      const id = path.posix.basename(file.path, '.js')
      const route = getPageRoute(id)
      if (!Array.isArray(pageAssets[id])) throw new Error(`缺少 RN 页面资源清单：${id}`)
      const assets = pageAssets[id].map(asset => path.posix.join(bundleDir, asset))
      for (const asset of assets) {
        if (!filePaths.has(asset)) throw new Error(`RN 页面 ${id} 缺少资源：${asset}`)
      }
      return [id, { ...file, route, requiredFiles: [bundlePath, file.path, ...assets] }]
    }))
  if (Object.keys(pages).length === 0) throw new Error(`缺少 RN 页面分包：${pagesDir}`)
  const version = readBuildVersion(versionFile)
  await writeFile(path.join(staging, manifestName), `${JSON.stringify({ version, platform, bundle, pages, files }, null, 2)}\n`, 'utf8')
}

/**
 * 记录本次构建并发布平台的 RN 文件。
 * @param {'ios' | 'android' | 'harmony'} platform - RN 目标平台。
 * @param {string} staging - Metro 已写完基础包、页面和资源的暂存平台目录。
 * @param {string} [projectRoot] - 产物与版本文件所属的项目根目录。
 * @returns {Promise<void>} 平台清单与 RN 文件发布完成。
 */
async function publishRnBuild(platform, staging, projectRoot = repoDir) {
  const bundlePath = bundlePaths.get(platform)
  if (!bundlePath) throw new Error(`RN 清单不支持目标平台：${platform}`)

  const outputRoot = path.join(projectRoot, 'dist/rn')
  const outputDir = path.join(outputRoot, platform)
  const lockDir = path.join(outputRoot, `.${platform}.publish.lock`)
  const previousDir = path.join(lockDir, 'previous')
  const lockPath = path.relative(projectRoot, lockDir)
  await mkdir(outputRoot, { recursive: true })
  try {
    await mkdir(lockDir)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    throw new Error(`${platform} RN 产物正在发布或等待恢复。确认该平台发布已停止后，可将 ${lockPath} 移出交付目录后重试。`, { cause: error })
  }

  const ownedEntries = platform === 'android' ? [bundlePath, ...androidAssetEntries] : [path.posix.dirname(bundlePath)]
  const previousEntries = []
  const installedEntries = []
  const interruption = new AbortController()
  let keepBackup = false
  let publishError

  /**
   * 等待正在执行的文件操作返回，再中止并回滚。
   * @returns {void}
   */
  function interruptPublish() {
    interruption.abort(new Error(`${platform} RN 产物发布被中断`))
  }

  process.on('SIGINT', interruptPublish)
  process.on('SIGTERM', interruptPublish)
  try {
    await writeManifest(platform, staging, bundlePath, path.join(projectRoot, 'dist/version.txt'))
    const entries = (await readdir(staging)).filter(entry => entry !== manifestName)
    const unexpected = entries.find(entry => !ownedEntries.includes(entry))
    if (unexpected) throw new Error(`RN 暂存目录包含不受发布管理的条目：${unexpected}`)
    await mkdir(outputDir, { recursive: true })
    await mkdir(previousDir)

    const current = new Set(await readdir(outputDir))
    // 先撤下旧清单，等代码和资源就位后再发布新清单。
    for (const entry of [manifestName, ...ownedEntries]) {
      if (!current.has(entry)) continue
      interruption.signal.throwIfAborted()
      await fs.rename(path.join(outputDir, entry), path.join(previousDir, entry))
      previousEntries.push(entry)
    }
    for (const entry of [...entries, manifestName]) {
      interruption.signal.throwIfAborted()
      await fs.rename(path.join(staging, entry), path.join(outputDir, entry))
      installedEntries.push(entry)
    }
    interruption.signal.throwIfAborted()
  } catch (error) {
    publishError = error
    try {
      for (const entry of installedEntries.reverse()) {
        await rm(path.join(outputDir, entry), { recursive: true, force: true })
      }
      for (const entry of previousEntries.reverse()) {
        await fs.rename(path.join(previousDir, entry), path.join(outputDir, entry))
      }
    } catch (rollbackError) {
      keepBackup = true
      throw new AggregateError(
        [error, rollbackError],
        `RN 发布失败（${error.message}），回滚也未完成（${rollbackError.message}）。旧产物备份位于 ${lockPath}/previous。`
      )
    }
    throw error
  } finally {
    try {
      if (!keepBackup) await rm(lockDir, { recursive: true, force: true })
    } catch (error) {
      const cause = publishError ? new AggregateError([publishError, error]) : error
      const message = publishError ? `RN 发布失败（${publishError.message}），无法清理发布锁` : 'RN 产物已发布，无法清理发布锁'
      throw new Error(`${message} ${lockPath}：${error.message}`, { cause })
    } finally {
      process.off('SIGINT', interruptPublish)
      process.off('SIGTERM', interruptPublish)
    }
  }
}

/**
 * 从各平台构建命令启动 Metro，全部输出成功后再发布。
 * @param {'ios' | 'android'} platform - CLI 构建目标。
 * @param {string[]} extraArgs - 传给 Metro 的附加参数。
 * @returns {Promise<number>} Metro 的退出码。
 */
async function build(platform, extraArgs) {
  const bundlePath = bundlePaths.get(platform)
  if (!bundlePath || platform === 'harmony') throw new Error(`当前命令不支持 RN 平台：${platform}`)
  await mkdir(stagingRoot, { recursive: true })
  const staging = await mkdtemp(path.join(stagingRoot, `${platform}-`))
  try {
    const bundleOutput = path.join(staging, bundlePath)
    const bundleDir = path.dirname(bundleOutput)
    await mkdir(bundleDir, { recursive: true })
    const result = spawnSync(process.execPath, [require.resolve('react-native/cli.js'), 'bundle', ...extraArgs,
      '--platform', platform, '--dev', 'false', '--entry-file', 'index.js',
      '--bundle-output', bundleOutput, '--assets-dest', bundleDir
    ], {
      cwd: __dirname,
      stdio: 'inherit',
      env: { ...process.env, NODE_ENV: 'production', TARO_ENV: 'rn', HYBRID_RN_CHUNK_DIR: path.join(bundleDir, 'pages') }
    })
    if (result.error) throw result.error
    if (result.status !== 0) return result.status ?? (result.signal ? 128 + constants.signals[result.signal] : 1)
    await publishRnBuild(platform, staging)
    return 0
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

if (require.main === module) {
  build(process.argv[2], process.argv.slice(3)).then(
    status => { process.exitCode = status },
    error => {
      console.error(`RN 构建失败：${error.message}`)
      process.exitCode = 1
    }
  )
}

module.exports = { publishRnBuild }
