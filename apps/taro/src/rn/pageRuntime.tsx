import { useEffect, useState, type ComponentType } from 'react'
import { ActivityIndicator, Button, StyleSheet, Text, TurboModuleRegistry, View, type TurboModule } from 'react-native'
import { createPageConfig as createTaroPage } from '@tarojs/runtime-rn'
import type { PageEntry } from './definePage'

export { createReactNativeApp } from '@tarojs/runtime-rn'

interface HybridPageLoader extends TurboModule {
  loadPage(id: string): Promise<void>
}

const styles = StyleSheet.create({
  loading: { flex: 1, flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }
})
const registrations = new Map<string, Promise<void>>()

/**
 * 在当前运行时内合并同一页面的加载请求，失败后允许再次读取。
 * @param id - 来自构建清单的页面标识
 * @returns 原生执行完模块注册后的结果
 */
function registerPage(id: string): Promise<void> {
  const current = registrations.get(id)
  if (current) return current
  const pending = Promise.resolve().then(() => {
    const loader = TurboModuleRegistry.getEnforcing<HybridPageLoader>('HybridPageLoader')
    return loader.loadPage(id)
  }).catch(error => {
    registrations.delete(id)
    throw error
  })
  registrations.set(id, pending)
  return pending
}

/**
 * 只在路由首次挂载时加载页面。等待注册完成再创建 Taro 页面，确保 useLoad 等生命周期完整。
 * @param entry - 页面入口或未拆分的普通页面
 * @param config - Taro 生成的页面配置
 * @returns 交给 Taro 导航器的路由组件
 */
export function createPageConfig(entry: PageEntry | ComponentType, config: Parameters<typeof createTaroPage>[1]) {
  if (typeof entry === 'function') return createTaroPage(entry, config)
  let Screen: ComponentType | undefined

  /**
   * 注册并渲染当前页面，也处理失败后的重试。
   * @param props - Taro 导航器传入页面的属性。
   * @returns 当前页面或加载状态。
   */
  return function PageRoute(props: Record<string, unknown>) {
    const [status, setStatus] = useState<'ready' | 'loading' | 'failed'>(Screen ? 'ready' : 'loading')
    useEffect(() => {
      if (status !== 'loading') return
      let active = true
      registerPage(entry.id).then(() => {
        Screen ??= createTaroPage(entry.resolve(), config)
        if (active) setStatus('ready')
      }).catch(error => {
        console.error('RN 页面加载失败', entry.id, error)
        if (active) setStatus('failed')
      })
      return () => { active = false }
    }, [status])

    if (Screen) return <Screen {...props} />
    return (
      <View style={styles.loading}>
        {status === 'failed' ? (
          <>
            <Text>页面加载失败</Text>
            <Button title='重新加载' onPress={() => setStatus('loading')} />
          </>
        ) : <ActivityIndicator accessibilityLabel='页面加载中' />}
      </View>
    )
  }
}
