import type { ComponentType } from 'react'

export type PageEntry = {
  id: string
  resolve: () => ComponentType
}

declare global {
  // 分包构建在执行 Taro 入口前写入，开发服务器不注入。
  var __hybridRnPageChunks: Record<string, string> | undefined
}

/**
 * 分包模式只注册入口。开发模式直接返回页面，保留 Taro 的刷新和调试机制。
 * @param id - 本地分包标识
 * @param resolve - 延迟执行的 Metro 模块引用
 * @returns 页面入口或完整页面
 */
export function definePage(id: string, resolve: PageEntry['resolve']): PageEntry | ComponentType {
  const manifest = globalThis.__hybridRnPageChunks
  if (!manifest) return resolve()
  if (manifest[id] !== `pages/${id}.js`) throw new Error(`缺少 RN 页面分包配置 ${id}`)
  return { id, resolve }
}
