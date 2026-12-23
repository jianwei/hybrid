const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { existsSync, readdirSync, readFileSync } = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { runInNewContext } = require('node:vm')

const targets = {
  ios: 'ios/bundle/main.jsbundle',
  android: 'android/index.android.bundle',
  harmony: 'harmony/bundle/bundle.harmony.js'
}
const selectedPlatform = process.env.HYBRID_RN_TEST_PLATFORM
if (selectedPlatform && !Object.hasOwn(targets, selectedPlatform)) {
  throw new Error(`未知 RN 测试平台：${selectedPlatform}`)
}

/**
 * 记录 Metro 模块注册，保留真实依赖 ID，不执行依赖设备环境的模块工厂。
 * @param {string} code - 本地生产构建的模块定义
 * @returns {Map} 模块 ID 对应的工厂和依赖
 */
function registrations(code) {
  const modules = new Map()
  runInNewContext(code, {
    __d(factory, id, dependencies) {
      assert.ok(!modules.has(id), `重复的模块 ID ${id}`)
      modules.set(id, { factory, dependencies })
    }
  })
  return modules
}

/**
 * 从基础包读取客户端使用的页面路径，作为外部清单的对照。
 * @param {string} code - Metro 生产基础包内容。
 * @returns {Record<string, string>} 页面 ID 到相对路径的映射。
 */
function readPageMap(code) {
  const match = code.match(/globalThis\.__hybridRnPageChunks=(\{[^\n]+?\});/)
  assert.ok(match, '缺少 RN 页面分包映射')
  return JSON.parse(match[1])
}

for (const [platform, relative] of Object.entries(targets)) {
  if (selectedPlatform && selectedPlatform !== platform) continue
  const file = path.resolve(__dirname, '../../../dist/rn', relative)
  const directory = path.resolve(__dirname, '../../../dist/rn', platform)

  // RN-01，P0 构建回归。先执行 pnpm build:rn。仅使用本机产物，不需要账号、网络或设备。
  // 启动图只能通过页面入口引用分包，每个分包只依赖自身与基础包，加载次序互不影响。
  // 三端独立执行，每次使用全新 JS 上下文，只读验证，无需清理。
  test(`RN-01 ${platform} 基础包与页面分包可独立注册`, () => {
    const code = readFileSync(file, 'utf8')
    const start = code.indexOf('\n__d(')
    const end = code.indexOf('\n__r(', start)
    assert.ok(start > 0 && end > start, '缺少 Metro 定义或启动入口')
    const base = registrations(code.slice(start, end))
    const manifest = readPageMap(code)
    assert.equal(manifest.example, 'pages/example.js')
    assert.ok(code.includes('HybridPageLoader'))
    assert.ok(!code.includes('Hello world!'))

    const owners = new Map()
    for (const [id, filename] of Object.entries(manifest)) {
      assert.match(id, /^[a-zA-Z0-9_-]+$/)
      assert.equal(filename, `pages/${id}.js`)
      const page = registrations(readFileSync(path.join(path.dirname(file), filename), 'utf8'))
      assert.ok(page.size > 0)
      for (const [key, { dependencies }] of page) {
        assert.ok(!base.has(key) && !owners.has(key), `模块 ${key} 重复打包`)
        owners.set(key, id)
        for (const ref of dependencies) {
          assert.ok(ref == null || base.has(ref) || page.has(ref), `${id} 缺少依赖 ${ref}`)
        }
      }
    }
    const references = []
    for (const { factory, dependencies } of base.values()) {
      for (const ref of dependencies) {
        if (ref == null || base.has(ref)) continue
        assert.ok(owners.has(ref), `无法解析模块 ${ref}`)
        assert.ok(factory.toString().includes('definePage'), '基础包直接依赖业务模块')
        references.push(owners.get(ref))
      }
    }
    assert.deepEqual(references.sort(), Object.keys(manifest).sort())
  })

  // RN-02，P0 产物校验。执行 pnpm build:rn 后只读本机三端文件，无需设备或清理。
  // 1. 核对清单版本、平台和基础包。2. 对照 RN 路由及运行时页面映射。3. 核对代码记录和全量清单。
  test(`RN-02 ${platform} manifest.json 与实际代码包一致`, () => {
    const bundlePath = path.posix.relative(platform, relative)
    assert.equal(existsSync(path.join(directory, 'bundle/manifest.json')), false)
    const manifest = JSON.parse(readFileSync(path.join(directory, 'manifest.json'), 'utf8'))
    assert.equal(manifest.platform, platform)
    assert.match(manifest.version, /^\d{14}$/, 'version 应为年月日时分秒组成的 14 位字符串')
    const versionFile = path.resolve(directory, '../../version.txt')
    assert.equal(manifest.version, readFileSync(versionFile, 'utf8').trim())
    assert.equal(manifest.bundle.path, bundlePath)

    const code = readFileSync(file, 'utf8')
    const pages = readPageMap(code)
    assert.deepEqual(Object.keys(manifest.pages).sort(), Object.keys(pages).sort())
    assert.equal(manifest.pages.example.route, '/pages/index/index')
    assert.ok(Array.isArray(manifest.files), '缺少 files 全量文件清单')
    assert.deepEqual(manifest.files.find(item => item.path === bundlePath), manifest.bundle)
    for (const [id, filename] of Object.entries(pages)) {
      const { route, requiredFiles, ...entry } = manifest.pages[id]
      assert.ok(Array.isArray(requiredFiles), id)
      assert.match(route, /^\/pages\/[^.]+$/, id)
      assert.equal(entry.path, path.posix.join(path.posix.dirname(bundlePath), filename))
      assert.deepEqual(manifest.files.find(item => item.path === entry.path), entry)
    }
  })

  // RN-03，P0 全量文件校验。pnpm build:rn 后只读三端产物，无需设备或清理。
  // 1. 从基础包目录枚举资源，排除清单和原生安装包。2. 核对排序、完整性和每个文件的实际字节。
  test(`RN-03 ${platform} files 完整覆盖代码与静态资源且无重复`, () => {
    const { files } = JSON.parse(readFileSync(path.join(directory, 'manifest.json'), 'utf8'))
    assert.ok(Array.isArray(files), '缺少 files 全量文件清单')
    const paths = readdirSync(path.dirname(file), { recursive: true, withFileTypes: true })
      .filter(item => item.isFile())
      .map(item => path.relative(directory, path.join(item.parentPath, item.name)).split(path.sep).join('/'))
      .filter(name => name !== 'manifest.json' && !name.startsWith('app/'))
      .sort()
    assert.ok(paths.some(name => /\.(png|jpg)$/.test(name)), '缺少 RN 图片资源')
    assert.deepEqual(files.map(entry => entry.path), paths)
    if (platform === 'android') {
      for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
        const prefix = `drawable-${density}/`
        assert.ok(files.some(entry => entry.path.startsWith(prefix)), `缺少 ${prefix} 资源`)
      }
    }
    for (const entry of files) {
      const bytes = readFileSync(path.join(directory, entry.path))
      assert.equal(entry.size, bytes.length, entry.path)
      assert.equal(entry.sha256, createHash('sha256').update(bytes).digest('hex'), entry.path)
    }
  })

  // RN-04，P0 页面离线依赖。先执行 pnpm build:rn，读取同版本本机产物，无需账号或清理。
  // 1. 从 files 检查路径与分包隔离。2. 核对共享导航图各密度。
  test(`RN-04 ${platform} 单页依赖包含基础包、页面包和共享资源`, () => {
    const { bundle, pages, files } = JSON.parse(readFileSync(path.join(directory, 'manifest.json'), 'utf8'))
    const paths = new Set(files.map(file => file.path))
    const navigationIcons = [...paths].filter(name => /back-?icon(@[0-9.]+x)?\.png$/.test(name))
    assert.ok(navigationIcons.length, '缺少公共导航图标')
    for (const [id, page] of Object.entries(pages)) {
      const required = page.requiredFiles
      assert.ok(Array.isArray(required), id)
      assert.deepEqual(required.slice(0, 2), [bundle.path, page.path])
      assert.equal(new Set(required).size, required.length, id)
      for (const name of required) assert.ok(paths.has(name), `${id} 引用了未知文件 ${name}`)
      for (const other of Object.values(pages)) {
        if (other !== page) assert.ok(!required.includes(other.path), `${id} 包含其他分包 ${other.path}`)
      }
      for (const name of navigationIcons) assert.ok(required.includes(name), `${id} 缺少 ${name}`)
    }
  })
}
