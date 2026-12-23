const { mkdir, writeFile } = require('node:fs/promises')
const { createRequire } = require('node:module')
const path = require('node:path')

// 页面壳在路由注册时可用，页面实现只由按需加载后的导入触发。
const pageEntries = [
  { id: 'example', route: 'pages/index/index.rn.tsx', entry: 'pages/index/ExamplePage.tsx' }
]

/**
 * 从页面壳文件路径获取 RN 注册使用的路由。
 * @param {string} id - 页面分包 ID。
 * @returns {string} 带前导斜线的 RN 页面路由。
 * @throws {Error} 分包 ID 未登记时抛出。
 */
function getPageRoute(id) {
  const page = pageEntries.find(entry => entry.id === id)
  if (!page) throw new Error(`RN 页面分包未登记路由：${id}`)
  return '/' + page.route.replace(/\.rn\.tsx$/, '')
}

/**
 * 遍历模块入口及其依赖，可跳过由页面壳按需执行的导入。
 * @param {Map} modules - Metro 完整模块图。
 * @param {Iterable<string>} entries - 待遍历的入口。
 * @param {object} [options] - 遍历条件。
 * @param {Map<string, string>} [options.pageBoundaries] - 页面壳与实现入口的映射。
 * @param {boolean} [options.staticOnly] - 是否跳过异步和弱依赖。
 * @returns {Set<string>} 可达模块的路径。
 */
function collectDependencies(modules, entries, { pageBoundaries, staticOnly = false } = {}) {
  const visited = new Set()
  const pending = [...entries]

  while (pending.length) {
    const modulePath = pending.pop()
    const module = modules.get(modulePath)
    if (!module || visited.has(modulePath)) continue

    visited.add(modulePath)
    for (const { absolutePath, data } of module.dependencies.values()) {
      if (staticOnly && data?.data?.asyncType != null) continue
      if (absolutePath && absolutePath !== pageBoundaries?.get(modulePath)) pending.push(absolutePath)
    }
  }

  return visited
}

/**
 * 计算每个页面独占的业务模块，公共模块与第三方依赖留在基础包。
 * @param {Map} modules - Metro 完整模块图。
 * @param {string[]} startupEntries - 基础包启动时所需的入口。
 * @param {string} sourceRoot - Taro 源目录。
 * @returns {{chunks: Map<string, Map>, entries: Map<string, string>, boundaries: Map<string, string>}} 分包模块及其入口。
 * @throws {Error} 页面入口缺失或被基础包直接引用。
 */
function partitionPages(modules, startupEntries, sourceRoot) {
  const boundaries = new Map()
  const entries = new Map()
  const owners = new Map()

  for (const { id, route, entry } of pageEntries) {
    const routePath = path.join(sourceRoot, route)
    const entryPath = path.join(sourceRoot, entry)
    const routeModule = modules.get(routePath)
    if (!modules.has(entryPath) || !routeModule ||
        !Array.from(routeModule.dependencies.values()).some(dependency => dependency.absolutePath === entryPath)) {
      throw new Error(`RN 分包入口未进入 Metro 依赖图：${route} → ${entry}`)
    }

    entries.set(id, entryPath)
    boundaries.set(routePath, entryPath)
    for (const modulePath of collectDependencies(modules, [entryPath])) {
      if (!modulePath.startsWith(`${sourceRoot}${path.sep}`)) continue

      // 公共依赖由基础包注册一次。
      owners.set(modulePath, owners.has(modulePath) ? null : id)
    }
  }

  const startupModules = collectDependencies(modules, [
    ...startupEntries,
    ...Array.from(modules.keys()).filter(modulePath => !owners.get(modulePath))
  ], { pageBoundaries: boundaries })
  const chunks = new Map(pageEntries.map(({ id }) => [id, new Map()]))
  for (const [modulePath, owner] of owners) {
    if (owner && !startupModules.has(modulePath)) chunks.get(owner).set(modulePath, modules.get(modulePath))
  }

  for (const [id, entryPath] of entries) {
    if (!chunks.get(id).has(entryPath)) {
      throw new Error(`RN 页面仍被基础包或其他页面直接引用：${path.relative(sourceRoot, entryPath)}`)
    }
  }

  return { chunks, entries, boundaries }
}

/**
 * 提取启动和各页面静态依赖中的 Metro 源资源路径。
 * @param {Map} modules - Metro 完整模块图。
 * @param {object} options - 启动入口、页面入口、页面边界与 Metro 模块过滤器。
 * @param {string[]} options.startupEntries - 实际启动时需要的入口。
 * @param {Map<string, string>} options.entries - 页面分包 ID 与入口的映射。
 * @param {Map<string, string>} options.boundaries - 页面壳与其按需加载入口的映射。
 * @param {(module: object) => boolean} options.processModuleFilter - Metro 的模块过滤器。
 * @returns {Record<string, string[]>} 按页面分组、去重排序的资源源文件路径。
 */
function collectPageAssets(modules, { startupEntries, entries, boundaries, processModuleFilter }) {
  const traversal = { pageBoundaries: boundaries, staticOnly: true }
  const startupModules = collectDependencies(modules, startupEntries, traversal)
  const assetModules = new Set()
  for (const [filename, module] of modules) {
    if (module.output.some(output => output.type === 'js/module/asset') && processModuleFilter(module)) {
      assetModules.add(filename)
    }
  }
  const startupAssets = [...startupModules].filter(filename => assetModules.has(filename))
  return Object.fromEntries(Array.from(entries, ([id, entry]) => {
    const pageModules = collectDependencies(modules, [entry], traversal)
    const pageAssets = [...pageModules].filter(filename => assetModules.has(filename))
    return [id, [...new Set([...startupAssets, ...pageAssets])].sort()]
  }))
}

/**
 * 复用 Metro 与 RN CLI 复制资源时的命名和倍率筛选规则，每个源资源仅解析一次。
 * @param {Record<string, string[]>} pages - 每页依赖的源资源。
 * @param {string} platform - 当前 RN 平台。
 * @param {object} config - Metro 资源根目录、插件与公开路径。
 * @returns {Promise<Record<string, string[]>>} 相对基础包目录的资源路径。
 */
async function resolveAssetFiles(pages, platform, config) {
  const fromRn = createRequire(require.resolve('react-native/cli.js'))
  const { getAssetData } = fromRn('metro/src/Assets')
  const cli = '@react-native-community/cli-plugin-metro/build/commands/bundle'
  const filterScales = fromRn(`${cli}/filterPlatformAssetScales`).default
  const getDestination = fromRn(`${cli}/getAssetDestPath${platform === 'android' ? 'Android' : 'IOS'}`).default
  const destinations = new Map()
  for (const source of new Set(Object.values(pages).flat())) {
    const asset = await getAssetData(source, path.relative(config.projectRoot, source),
      config.assetPlugins, platform, config.publicPath)
    const scales = filterScales(platform, asset.scales)
    destinations.set(source, scales.map(scale => getDestination(asset, scale).split(path.sep).join('/')))
  }
  return Object.fromEntries(Object.entries(pages).map(([id, sources]) => [
    id, [...new Set(sources.flatMap(source => destinations.get(source)))].sort()
  ]))
}

/**
 * 将页面文件清单作为 Metro 基础包的 virtual script 注入。
 * @param {Iterable<string>} pageIds - 正常分包的页面 ID。
 * @returns {object} Metro 虚拟模块。
 */
function createPageManifest(pageIds) {
  const files = Object.fromEntries(Array.from(pageIds, id => [id, `pages/${id}.js`]))
  return {
    path: path.join(__dirname, 'rn-page-manifest.js'),
    getSource: () => Buffer.from(''),
    dependencies: new Map(),
    output: [{
      type: 'js/script/virtual',
      data: {
        code: `globalThis.__hybridRnPageChunks=${JSON.stringify(files)};`,
        lineCount: 1,
        map: []
      }
    }]
  }
}

/**
 * 生成只注册业务模块的页面文件，并使用同一套 Metro 模块 ID 生成基础包。
 * @param {string} outputDir - 页面文件输出目录的绝对路径。
 * @param {object} transformer - 当前平台的 Metro 资源转换配置。
 * @returns {Function} Metro serializer。
 * @throws {Error} 输出目录必须是绝对路径。
 */
function createPageSerializer(outputDir, transformer) {
  if (!path.isAbsolute(outputDir)) throw new Error('HYBRID_RN_CHUNK_DIR 必须是绝对路径')

  // pnpm 下通过项目 RN 使用的 Metro 版本解析序列化函数。
  const requireFromReactNative = createRequire(require.resolve('react-native/cli.js'))
  const baseJSBundle = requireFromReactNative('metro/src/DeltaBundler/Serializers/baseJSBundle')
  const bundleToString = requireFromReactNative('metro/src/lib/bundleToString')
  const sourceMapString = requireFromReactNative('metro/src/DeltaBundler/Serializers/sourceMapString')

  return async function serializePages(entryPoint, preModules, graph, options) {
    if (options.dev || options.modulesOnly || !options.runModule || options.includeAsyncPaths) {
      throw new Error('RN 页面分包只支持带完整依赖图的生产构建')
    }

    const { dependencies } = graph
    const startupEntries = [
      entryPoint,
      ...options.runBeforeMainModule,
      ...preModules.flatMap(module => Array.from(module.dependencies.values())
        .filter(dependency => dependency.data?.data?.asyncType == null).map(dependency => dependency.absolutePath))
    ]
    const { chunks, entries, boundaries } = partitionPages(dependencies, startupEntries, path.join(__dirname, 'src'))
    const chunkPaths = new Set(Array.from(chunks.values()).flatMap(chunk => Array.from(chunk.keys())))
    const baseDependencies = new Map(Array.from(dependencies).filter(([modulePath]) => !chunkPaths.has(modulePath)))

    // 基础包与各分包使用同一套模块 ID。鸿蒙允许可选依赖无对应模块。
    const createModuleId = modulePath => modulePath == null ? null : options.createModuleId(modulePath)
    for (const modulePath of dependencies.keys()) createModuleId(modulePath)
    const bundleOptions = { ...options, createModuleId }
    const manifest = createPageManifest(chunks.keys())
    const basePreModules = [...preModules, manifest]
    const base = baseJSBundle(entryPoint, basePreModules, { ...graph, dependencies: baseDependencies }, bundleOptions)
    const baseModules = Array.from(baseDependencies.values()).sort((a, b) => createModuleId(a.path) - createModuleId(b.path))
    const map = sourceMapString([...basePreModules, ...baseModules], {
      processModuleFilter: options.processModuleFilter,
      shouldAddToIgnoreList: options.shouldAddToIgnoreList
    })

    const pageBundles = Array.from(chunks, ([id, pageDependencies]) => {
      const page = baseJSBundle(entryPoint, [], { ...graph, dependencies: pageDependencies }, {
        ...bundleOptions,
        modulesOnly: true,
        runModule: false,
        inlineSourceMap: false,
        sourceMapUrl: undefined,
        sourceUrl: undefined
      })
      return [id, bundleToString(page).code]
    })
    await mkdir(outputDir, { recursive: true })
    for (const [id, code] of pageBundles) {
      await writeFile(path.join(outputDir, `${id}.js`), code, 'utf8')
    }
    const pageAssets = collectPageAssets(dependencies, {
      startupEntries, entries, boundaries, processModuleFilter: options.processModuleFilter
    })
    const assets = await resolveAssetFiles(pageAssets, graph.transformOptions.platform, {
      projectRoot: options.serverRoot, assetPlugins: transformer.assetPlugins, publicPath: transformer.publicPath
    })
    await writeFile(path.join(outputDir, '..', '.rn-page-assets.json'), JSON.stringify(assets), 'utf8')

    return { code: bundleToString(base).code, map }
  }
}

/**
 * 为显式开启分包的生产命令接入 Metro serializer 与页面运行时。
 * @param {object} config - 普通 RN 或鸿蒙 RN 的完整 Metro 配置。
 * @returns {object} 应用页面分包配置后的 Metro 配置。
 */
function configurePageSplitting(config) {
  const outputDir = process.env.HYBRID_RN_CHUNK_DIR
  if (!outputDir || process.env.NODE_ENV !== 'production') return config

  const taroEntry = require.resolve('@tarojs/rn-supporter/entry-file.js')
  const resolveRequest = config.resolver.resolveRequest
  return {
    ...config,
    serializer: { ...config.serializer, customSerializer: createPageSerializer(outputDir, config.transformer) },
    resolver: {
      ...config.resolver,
      /**
       * 仅将 Taro 启动入口依赖的运行时指向延迟页面适配器。
       * @param {object} context - Metro 模块解析上下文。
       * @param {string} moduleName - 模块名。
       * @param {string | null} platform - 目标平台。
       * @returns {object} 模块解析结果。
       */
      resolveRequest(context, moduleName, platform) {
        if (context.originModulePath === taroEntry && moduleName === '@tarojs/runtime-rn') {
          return { type: 'sourceFile', filePath: path.join(__dirname, 'src/rn/pageRuntime.tsx') }
        }
        return (resolveRequest ?? context.resolveRequest)(context, moduleName, platform)
      }
    }
  }
}

module.exports = { configurePageSplitting, getPageRoute }
