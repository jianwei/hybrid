# Taro 应用

`apps/taro` 是 Hybrid pnpm monorepo 中的 Taro 子项目，使用 Taro 4.2.1、React 18.2.0、TypeScript 6.0.3 和 Webpack 5.91.0。依赖安装和锁文件由仓库根目录统一管理。

## 开发与构建

要求 Node.js 24.11 及以上版本、pnpm 12.3.4。以下命令均在仓库根目录执行：

```sh
pnpm install --frozen-lockfile --strict-peer-dependencies

pnpm dev:h5
pnpm dev:weapp

pnpm typecheck
pnpm lint
pnpm --filter taro run lint:style

pnpm build:h5
pnpm build:weapp
```

`pnpm lint` 同时检查 TypeScript/TSX 和自有 CSS/Sass；只检查样式时使用 `pnpm --filter taro run lint:style`。样式检查不扫描第三方依赖和构建产物。

根目录提供 H5、微信小程序和 iOS 快捷命令。运行其他平台脚本时使用：

```sh
pnpm --filter taro run dev:<平台>
pnpm --filter taro run build:<平台>
```

可用平台脚本以 `apps/taro/package.json` 为准。

## 目录与配置

```text
apps/taro/
├── config/                  # Taro 公共、开发和生产配置
├── src/
│   ├── app.config.ts       # 页面和应用级配置
│   ├── app.ts              # 应用入口
│   ├── index.html          # H5 HTML 模板
│   └── pages/index/        # 当前首页
├── types/                  # 项目全局类型
├── .env.development        # 开发环境变量
├── .env.production         # 生产环境变量
├── .env.test               # 测试环境变量
├── project.config.json     # 微信开发者工具项目配置
└── tsconfig.json           # TypeScript 配置
```

公共构建配置位于 `config/index.ts`，开发与生产差异分别位于 `config/dev.ts` 和 `config/prod.ts`。源码别名 `@` 指向 `src/`。

H5 和各小程序平台按 `TARO_ENV` 直接输出到仓库根目录 `dist/<平台>/`，例如 `dist/h5/`、`dist/weapp/`，不增加 `taro` 层级。开发 watch 使用同样的目录；不同平台构建互不覆盖。

生产 H5 的 JS、CSS 和外置图片文件名包含共享构建版本与内容摘要。默认使用同源根路径；可通过 `H5_ASSET_BASE_URL` 指定不含凭据、查询参数或片段的 HTTPS 目录。开发监听不更新共享版本。

H5 使用 History 路由，页面地址不包含 `#`。部署时需要把不存在的文件路径回退到 `index.html`，否则直接访问或刷新子页面会返回 404；静态资源路径不应被回退。

H5 以 375px 视口为设计基准，根字号在该视口为 16px，并随实际移动端视口等比变化；375px 是换算基准，不会锁定页面宽度。业务样式按 375px 设计稿使用 `px` 编写，构建时由 Taro 转成 `rem`（375px 视口下 `16px` 对应 `1rem`）。所有平台的业务样式源码均禁止百分比声明和非 `px` 长度单位，零值、无单位值及时间、角度等非长度单位按实际 CSS 语义保留；完整边界见 [UI 定制规则](../../.agents/agent-rules/ui-customization.md#css-尺寸与单位)。不要手工重复换算或注入另一套根字号脚本。Taroify 内置样式继续按组件库的 750px 基准换算，避免其 `$hd: 2` 尺寸被二次放大；H5 转换规则见 [H5 规则](../../.agents/agent-rules/h5.md#尺寸与单位)。

## Taroify

H5 与微信小程序已接入 `@taroify/core` 1.0.6，并通过 Babel 自动按需引入组件及其 Sass 样式：

```tsx
import { Button } from '@taroify/core'

<Button color="primary">提交</Button>
```

Taroify 官方支持范围为小程序与 H5，未声明支持 React Native。当前按需引入配置只对 H5 和微信小程序启用；参与 RN 或鸿蒙编译的共享源码不要引入 Taroify 组件。

## RN 页面分包

在仓库根目录执行 `pnpm build:rn` 构建三端，或用 `pnpm build:ios`、`pnpm build:android`、`pnpm build:harmony:rn` 单独构建。需要重置 Metro 缓存时追加 `--reset-cache`。构建后运行 `pnpm test:rn`，仅验证单个平台时设置 `HYBRID_RN_TEST_PLATFORM` 为 `ios`、`android` 或 `harmony`。

以 `src/pages/index/` 为例，添加分包时按以下步骤接入。

1. 在 `src/app.config.ts` 注册页面。共享实现放在独立组件中，普通 `index.tsx` 导出组件。
2. 在 `index.rn.tsx` 用 `definePage('example', () => require('./ExamplePage').default)` 声明延迟入口。页面 ID 使用字母、数字、下划线或连字符。
3. 在 `rn-page-serializer.js` 的 `pageEntries` 中登记相同 ID、RN 入口和实现路径。公共代码留在基础包，其他入口直接导入页面实现会导致分包失败。

开发时 Metro 直接解析页面。生产构建将页面代码写入基础包旁的 `pages/<id>.js`，由原生宿主首次进入页面时加载。页面资源和 SHA-256 摘要见各平台 `manifest.json`。

同一平台同时发布时，未取得发布锁的请求会失败。等构建成功后再读取清单、上传资源或打原生包。发布出错时脚本会尝试回滚。若强制退出后留下 `dist/rn/.<平台>.publish.lock`，先确认该平台没有进程在发布，再把锁目录移到交付目录外暂存。`previous/` 中可能保留旧文件，重新构建并验证通过后再清理。

仅在自定义导航栏页面需要避让系统区域时使用 `src/hooks/useSafeAreaPadding`。RN 读取导航宿主的安全区，微信小程序和鸿蒙 C-API 读取窗口信息，H5 由页面 CSS 处理。默认示例页使用系统导航栏。

## iOS React Native

`pnpm run dev:ios` 启动 Taro Metro、打开模拟器，并构建安装最新 Debug App；保持运行即可在源码修改后 Fast Refresh。只启动 Metro 可使用 `pnpm --filter taro run dev:rn:ios`。`pnpm build:ios` 生成根目录下的 `dist/rn/ios/bundle/main.jsbundle` 与图片资源，供 iOS 宿主使用。`pnpm build:ios:app` 继续生成原生模拟器 App。`rn.appName` 必须与原生宿主的 `HybridApp` 模块名一致。保留的 Taro CLI 命令 `pnpm --filter taro run build:rn` 将独立单包写入 `dist/rn/standalone/<平台>/`，不会更新原生宿主使用的分包或清单。

鸿蒙 RN 使用独立 [RNOH 宿主](../harmonyos-rn/README.md) 和 `metro.harmony.config.js`，共享本目录页面。根目录 `pnpm dev:harmony:rn` / `pnpm dev:harmony:rn:noWindow` 启动开发，`pnpm build:harmony:rn` 仅打 bundle，`pnpm build:harmony:rn:app` 生成离线 Release HAP。产物在 `dist/rn/harmony/`。鸿蒙专用 Taro API / 组件适配位于 `harmony/`，未接入能力明确抛错；新增能力须按宿主文档连接原生实现，不能直接依赖 Expo 聚合入口。

`index.js` 与 `metro.config.js` 接入 Taro RN 编译器；Metro 的 `watchFolders` 覆盖 workspace 根目录以解析 pnpm 符号链接。iOS 开发和构建脚本直接调用 RN CLI 的 `start` / `bundle`，仍通过 Taro Metro transformer 编译；开发入口不使用 Taro 的交互式 TerminalReporter，便于编排脚本管理服务生命周期。

原生启动、依赖安装和 Release 运行方式见 [iOS 宿主说明](../ios/README.md)。

## 微信小程序 AppID

`project.config.json` 当前使用 Taro 模板占位值 `touristappid`，三个 `.env.*` 文件也只有 `TARO_APP_ID` 的注释示例。进行正式微信小程序调试或发布前，应在对应环境文件中配置有效的 `TARO_APP_ID`，然后重新构建并使用微信开发者工具打开 `dist/weapp/`。构建会在产物中生成 `miniprogramRoot: './'` 的项目配置；源码项目配置也已指向该产物目录。

## 依赖兼容范围

- Taro 4.2.1 的 `@tarojs/webpack5-runner`、`@tarojs/taro-loader` 和 `@tarojs/webpack5-prebundle` 将 Webpack peer 依赖精确约束为 5.91.0，因此不能直接升级到 Webpack 5.111.1。
- TypeScript 使用 6.0.3。TypeScript 7.0.2 虽可通过当前源码的类型检查，但与 Taro 的 ESLint 解析链不兼容。
- React 与 React DOM 固定 18.2.0，匹配 RN 0.73.11 的精确 React peer，同时满足 Taro 的 React 18 要求。
- RN 使用 Taro 4.2.1 官方壳对应的 RN 0.73、Expo 50 依赖组合。Stylelint 固定 16.4.0、standard 配置固定 36.0.1，避免 Taro RN 样式插件引用的内部函数在新版中被移除。
- `pnpm-workspace.yaml` 只为 Taro 内置旧 Ant Design RN / CameraRoll 的三条旧 peer 声明设置精确兼容例外，安装仍可使用严格 peer 检查。
- H5 生产目标包含 Android 4.1、iOS 8 等旧浏览器；构建配置会对依赖进行转译，真实设备兼容性仍需单独验证。

工作区管理、添加依赖和 Git hooks 约定见[仓库根目录说明](../../README.md)。
