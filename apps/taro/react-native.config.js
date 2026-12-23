module.exports = {
  // React Native CLI 11 要求已注册的平台提供配置回调，鸿蒙宿主自行链接原生依赖。
  platforms: {
    harmony: {
      /**
       * 告知 CLI 鸿蒙宿主没有可自动链接的工程配置。
       * @returns {undefined} 不提供工程配置。
       */
      projectConfig() {
        return undefined
      },
      /**
       * 告知 CLI 鸿蒙依赖由宿主配置管理。
       * @returns {undefined} 不提供依赖配置。
       */
      dependencyConfig() {
        return undefined
      }
    }
  },
  // 鸿蒙适配包不得参与既有 iOS / Android autolinking。
  dependencies: {
    '@react-native-oh/react-native-harmony': { platforms: { ios: null, android: null } },
    '@react-native-oh-tpl/react-native-gesture-handler': { platforms: { ios: null, android: null } },
    '@react-native-oh-tpl/react-native-safe-area-context': { platforms: { ios: null, android: null } }
  },
  project: {
    ios: { sourceDir: '../ios' },
    android: { sourceDir: '../android' }
  }
}
