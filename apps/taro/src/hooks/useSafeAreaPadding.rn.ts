import { useSafeAreaInsets } from 'react-native-safe-area-context'

/**
 * 从 RN 导航宿主读取安全区，随设备方向更新。
 * @returns 自定义导航栏页面的上下内边距。
 */
export function useSafeAreaPadding() {
  const { top, bottom } = useSafeAreaInsets()
  return { paddingTop: top, paddingBottom: bottom }
}
