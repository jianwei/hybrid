---
name: hybrid-gradle-cache
description: 在本仓库接入、迁移、验证或清理 Android Gradle 共享缓存时使用，适用于排查 .cache/android/gradle 软链接、缓存重复和磁盘占用。
---

# Android 共享缓存

先读 [Android 规则](../../agent-rules/android.md) 和 [共享缓存说明](../../../apps/android/README.md#共享-gradle-缓存)。从仓库根目录核对开发与打包脚本设置的 `GRADLE_USER_HOME`。

- 用 `ls -ld`、`readlink` 和 `test -ef` 区分真实目录、正确链接、错误链接和断链。只读分析时不改动文件。只在可信仓库之间共享 `~/.hybrid_cache/gradle`，检查目标中的用户配置和初始化脚本。
- 迁移前检查所有使用该目录的构建与守护进程。保留已有公共目录，首次迁移可选一份完整缓存作为基础。先备份独立目录，避免覆盖已有备份或向软链接内部嵌套创建链接。不要混合不同缓存的锁、守护进程状态和可变索引。
- 为每个仓库单独建立 `.cache/android/gradle` 软链接。保留各自的 Android build、iOS DerivedData、鸿蒙暂存目录和日志。不要共享整个 `.cache`。
- 逐仓检查链接与公共目录指向同一目录。使用项目要求的 JDK 和 SDK，在仓库根目录运行下方命令验证离线配置。失败时保留备份，检查缺失依赖或恢复原入口。此检查不覆盖 APK 编译和安装。

```sh
test -L .cache/android/gradle &&
  test .cache/android/gradle -ef "$HOME/.hybrid_cache/gradle" &&
  GRADLE_USER_HOME="$PWD/.cache/android/gradle" TARO_ENV=rn NODE_ENV=development \
    ./apps/android/gradlew -p apps/android --offline --no-daemon help
```

若项目配置失败，用原缓存复测，并在空临时目录中运行同一 Wrapper 的离线 `help`，区分项目错误和缓存故障。核对共享目录中的 Wrapper 和已下载依赖，避免 Gradle 自动清理后丢失离线依赖。

仅在清理已获授权、确认迁移有效后移除可再生的旧缓存。清理单仓时不跟随软链接，不删除公共目录。统计占用时公共目录只算一次。
