const assert = require('node:assert/strict')
const { test } = require('node:test')
const { getPageRoute } = require('../../../apps/taro/rn-page-serializer')
const { definePage } = require('../../../apps/taro/src/rn/definePage.ts')

// RN-06，基础包和宿主共用的页面路由合同。只读分包配置，使用已登记与未登记的分包 ID。
test('已登记的示例分包解析为 Taro 路由', () => {
  assert.equal(getPageRoute('example'), '/pages/index/index')
})

test('未登记的分包 ID 无法解析为 Taro 路由', () => {
  assert.throws(() => getPageRoute('missing'), /未登记路由：missing/)
})

// RN-07，开发与生产启用不同的加载策略。每个用例独立设置并恢复模拟的运行时清单。
test('无分包清单时在路由注册阶段解析开发页面', () => {
  const component = () => null
  const resolve = () => component
  assert.equal(definePage('example', resolve), component)
})

test('正式分包构建延迟解析页面，直到调用入口', t => {
  globalThis.__hybridRnPageChunks = { example: 'pages/example.js' }
  t.after(() => { delete globalThis.__hybridRnPageChunks })
  const component = () => null
  const resolve = t.mock.fn(() => component)
  const entry = definePage('example', resolve)
  assert.equal(entry.id, 'example')
  assert.equal(resolve.mock.callCount(), 0)
  assert.equal(entry.resolve(), component)
  assert.equal(resolve.mock.callCount(), 1)
})

test('正式分包缺少页文件时拒绝注册路由', t => {
  globalThis.__hybridRnPageChunks = { example: 'unrelated.js' }
  t.after(() => { delete globalThis.__hybridRnPageChunks })
  const resolve = t.mock.fn(() => null)
  assert.throws(() => definePage('example', resolve), /缺少 RN 页面分包配置 example/)
  assert.equal(resolve.mock.callCount(), 0)
})
