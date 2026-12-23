import type { UserConfigExport } from '@tarojs/cli'

const DEFAULT_PUBLIC_PATH = '/'
const HTTPS_ABSOLUTE_URL_PATTERN = /^https:\/\//i

/**
 * 按模板约定补充需要转译的 H5 依赖。
 * @param filename - 待编译文件路径。
 * @returns 是否交由 Babel 编译。
 */
function shouldCompileDependency(filename: string): boolean {
  return /node_modules\/(?!(@babel|core-js|style-loader|css-loader|react|react-dom))/.test(filename)
}

/**
 * 规范化 H5 静态资源的发布目录。
 * @param assetBaseUrl - 可选的 HTTPS 资源目录。
 * @returns 以斜杠结尾的 Webpack 资源路径。
 * @throws 配置的资源目录无法解析，或含非 HTTPS 协议、凭据、查询或片段。
 */
function getAssetPublicPath(assetBaseUrl: string | undefined): string {
  const configuredPath = assetBaseUrl?.trim()
  if (!configuredPath) return DEFAULT_PUBLIC_PATH

  const url = URL.parse(configuredPath)
  if (!url || !HTTPS_ABSOLUTE_URL_PATTERN.test(configuredPath) ||
    url.username || url.password || /[?#]/.test(url.href)) {
    throw new Error('H5_ASSET_BASE_URL 必须是无凭据、查询参数及片段的 HTTPS 目录')
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.href
}

/**
 * 配置生产版 H5 静态资源的命名、发布路径及压缩。
 * @param version - 本次打包共用的构建版本。
 * @param assetBaseUrl - 可选的 HTTPS 资源目录。
 * @returns 供 Taro 合并的生产 H5 配置。
 */
export function createH5ProdConfig(
  version: string,
  assetBaseUrl?: string
): UserConfigExport<'webpack5'> {
  const publicPath = getAssetPublicPath(assetBaseUrl)

  return {
    h5: {
      publicPath,
      output: {
        filename: `js/[name].${version}.[contenthash:8].js`,
        chunkFilename: `js/[name].${version}.[contenthash:8].js`
      },
      miniCssExtractPluginOption: {
        filename: `css/[name].${version}.[contenthash:8].css`,
        chunkFilename: `css/[name].${version}.[contenthash:8].css`
      },
      imageUrlLoaderOption: {
        // 使用文件名和摘要，避免依赖包的相对路径或本地绝对路径进入交付目录。
        name: `static/images/[name].${version}.[contenthash:8][ext]`
      },
      /**
       * 在压缩后的 JS 中保留第三方许可证注释。
       * @param chain - Taro 生产构建的 Webpack 配置。
       * @returns 无返回值。
       */
      webpackChain(chain) {
        chain.optimization.minimizer('terserPlugin').tap(([options]) => [{
          ...options,
          extractComments: false,
          terserOptions: {
            ...options.terserOptions,
            output: {
              ...options.terserOptions.output,
              comments: 'some'
            }
          }
        }])
      },
      compile: {
        include: [shouldCompileDependency]
      }
    }
  }
}
