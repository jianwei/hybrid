import Taro from '@tarojs/taro'

/**
 * 为使用自定义导航栏的小程序和鸿蒙页面计算安全区。H5 由 CSS 处理。
 * @returns 需要避让的上下内边距，使用系统导航栏的页面无需调用。
 */
export function useSafeAreaPadding() {
  if (process.env.TARO_ENV !== 'weapp' && process.env.TARO_ENV !== 'harmony_cpp') return {}
  const { statusBarHeight, safeArea, screenHeight } = Taro.getWindowInfo()
  return {
    paddingTop: statusBarHeight,
    paddingBottom: safeArea ? Math.max(0, screenHeight - safeArea.bottom) : 0
  }
}
