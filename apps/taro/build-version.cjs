const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')

const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'short',
  timeStyle: 'medium'
})
const defaultVersionFile = path.resolve(__dirname, '../../dist/version.txt')

/**
 * 生产构建开始时刷新共享版本。
 * @param {Date} [startedAt] - 构建开始时间。
 * @param {string} [versionFile] - 版本文件路径。
 * @returns {string} 14 位北京时间戳。
 */
function writeBuildVersion(startedAt = new Date(), versionFile = defaultVersionFile) {
  const version = formatter.format(startedAt).replace(/\D/g, '')
  mkdirSync(path.dirname(versionFile), { recursive: true })
  writeFileSync(versionFile, `${version}\n`, 'utf8')
  return version
}

/**
 * 各端读取同一版本，独立构建首次缺少文件时初始化。
 * @param {string} [versionFile] - 版本文件路径。
 * @returns {string} 文件中的版本。
 */
function readBuildVersion(versionFile = defaultVersionFile) {
  if (!existsSync(versionFile)) return writeBuildVersion(new Date(), versionFile)
  const version = readFileSync(versionFile, 'utf8').trim()
  if (!/^\d{14}$/.test(version)) throw new Error(`构建版本必须为 14 位北京时间戳：${versionFile}`)
  return version
}

if (require.main === module) writeBuildVersion()

module.exports = { readBuildVersion, writeBuildVersion }
