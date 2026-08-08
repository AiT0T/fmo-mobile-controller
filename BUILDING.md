# FMO Controller 本地构建

仓库中的 `www/` 是唯一的前端源码目录；`cordova_app/www/` 由构建脚本生成，不提交到 Git。

## 预览网页效果

在仓库根目录运行：

```powershell
node preview.js
```

然后打开 `http://localhost:8080`，首页可以选择桌面端或移动端界面。

要在同一 Wi-Fi 下用手机预览并连接局域网设备，运行：

```powershell
node preview.js --lan
```

手机访问 `http://电脑局域网IP:8080/mobileindex.html`。Windows 首次运行时可能需要允许防火墙的“专用网络”访问。

## 只生成并检查 Cordova 页面

```powershell
node build.js --prepare-only
```

生成结果在 `cordova_app/www/`。这个命令不需要 Android SDK，适合日常修改后的快速检查。

## 构建 Android 调试包

先准备 Node.js、Cordova CLI、JDK 与 Android SDK，并在 `cordova_app/` 安装依赖：

```powershell
cd cordova_app
npm install
cordova requirements android
cd ..
node build.js
```

成功后，调试 APK 会复制到 `artifacts/fmo-controller-debug.apk`。该目录只保存本机构建结果，不提交到 Git。

发布构建使用：

```powershell
node build.js --release
```

发布 APK 仍需按 Android 的正常流程完成签名。

## 自动检查

```powershell
node --test tests/project.test.js
```

检查内容包括版本一致性、Cordova 权限边界、生成页面 CSP、隐私脚本、前端危险渲染模式和仓库产物卫生。
