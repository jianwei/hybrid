package com.jianwei.hybrid

import android.util.Log
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

internal class HybridPageLoaderPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      listOf(HybridPageLoaderModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
      emptyList()
}

/**
 * 在当前 React Native 实例中注册随 APK 发布的 Metro 页面模块。
 */
internal class HybridPageLoaderModule(
    private val context: ReactApplicationContext
) : ReactContextBaseJavaModule(context) {

  // 此集合仅在 JS 线程访问，首次加载成功后记录路径。
  private val loadedPages = mutableSetOf<String>()

  override fun getName(): String = MODULE_NAME

  @ReactMethod
  fun loadPage(id: String?, promise: Promise) {
    if (id == null || !PAGE_ID.matches(id)) {
      promise.reject("E_PAGE_ID", "页面分包标识无效。")
      return
    }
    if (!context.hasActiveReactInstance() || !context.runOnJSQueueThread {
          loadOnJsThread(id, promise)
        }) {
      promise.reject("E_PAGE_RUNTIME", "React Native 实例不可用。")
    }
  }

  private fun loadOnJsThread(id: String, promise: Promise) {
    if (!context.hasActiveReactInstance()) {
      promise.reject("E_PAGE_RUNTIME", "React Native 实例不可用。")
      return
    }
    if (id in loadedPages) {
      promise.resolve(null)
      return
    }

    try {
      // 同步执行页面分包中的 Metro 模块定义，确保回调时页面已可被 require。
      context.catalystInstance.loadScriptFromAssets(context.assets, "assets://pages/$id.js", true)
      loadedPages.add(id)
      Log.i(MODULE_NAME, "页面分包已加载 pages/$id.js")
      promise.resolve(null)
    } catch (error: RuntimeException) {
      promise.reject("E_PAGE_LOAD", "无法加载页面分包。", error)
    }
  }

  private companion object {
    const val MODULE_NAME = "HybridPageLoader"
    val PAGE_ID = Regex("[A-Za-z0-9_-]+")
  }
}
