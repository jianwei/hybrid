const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createH5ProdConfig } = require('../../../../apps/taro/config/prod.ts')

const buildVersion = '20261223173000'

test('H5-CFG-01 未配置资源目录时使用当前站点根路径', () => {
  for (const value of [undefined, '', ' ']) {
    const { h5 } = createH5ProdConfig(buildVersion, value)
    assert.equal(h5.publicPath, '/')
  }
})

test('H5-CFG-02 为 HTTPS 资源目录补齐尾部斜杠', () => {
  const { h5 } = createH5ProdConfig(buildVersion, 'https://cdn.example.org/assets')
  assert.equal(h5.publicPath, 'https://cdn.example.org/assets/')
})

test('H5-CFG-03 拒绝非 HTTPS、相对地址、凭据、查询和片段', () => {
  for (const value of [
    '/assets/',
    'https:cdn.example.org/assets',
    'http://cdn.example.org/assets',
    'https://user:password@cdn.example.org/assets/',
    'https://cdn.example.org/assets/?version=1',
    'https://cdn.example.org/assets/#version'
  ]) {
    assert.throws(() => createH5ProdConfig(buildVersion, value), /H5_ASSET_BASE_URL/, value)
  }
})

test('H5-CFG-04 初始资源、按需加载分包与外置图片使用共享版本', () => {
  const { h5 } = createH5ProdConfig(buildVersion)
  assert.equal(h5.output.filename, `js/[name].${buildVersion}.[contenthash:8].js`)
  assert.equal(h5.output.chunkFilename, h5.output.filename)
  assert.equal(h5.miniCssExtractPluginOption.filename, `css/[name].${buildVersion}.[contenthash:8].css`)
  assert.equal(h5.miniCssExtractPluginOption.chunkFilename, h5.miniCssExtractPluginOption.filename)
  assert.equal(
    h5.imageUrlLoaderOption.name,
    `static/images/[name].${buildVersion}.[contenthash:8][ext]`
  )
})
