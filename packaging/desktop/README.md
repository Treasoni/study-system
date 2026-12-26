# Study System 桌面试装包

此包只用于阶段 0 的示例改稿。桌面窗口使用随包的 Electron，主进程运行本机服务，关闭窗口时服务一起退出。每次启动只允许页面访问本次服务的回环地址。用户数据保存在应用数据目录中的 `phase0/study-phase0`，与应用程序分开。请保留该目录以验证重启恢复。

## 构建

在仓库根目录执行。开发机需要 Node.js 24、npm 和访问 Electron 官方发行源的网络。第一次构建会下载对应架构的运行时并按锁定依赖中的校验值验证。Windows 使用系统自带的 `tar.exe`，macOS 使用 `codesign` 和 `ditto`。

```sh
npm --prefix packaging/desktop ci --ignore-scripts --no-audit --no-fund
npm --prefix packaging/desktop run build
npm --prefix packaging/desktop run smoke
```

默认构建与开发机相同的系统和处理器架构。也可以在 Mac 上分别运行以下命令。

```sh
npm --prefix packaging/desktop run build -- darwin arm64
npm --prefix packaging/desktop run build -- win32 x64
```

产物位于本目录的 `dist/`，包括程序目录和同名 ZIP。构建脚本只复制已列明的应用源码、示例和许可文件。变更新增的运行时依赖时需要同步核对 `build.mjs` 中的清单。

## 验收

- **本机自检。** `smoke` 解压刚构建的本机 ZIP，Mac 上另检查解压后的签名。子进程使用临时配置目录，清空工具搜索路径，移除模型环境设置。隐藏窗口须成功加载页面并完成授权请求，主进程还会核对示例笔记和任务状态。退出后清理该临时目录。耗时包括启动、读取状态和关闭应用。
- **Windows x64。** 完整解压 ZIP 后打开 `Study System Preview.exe`，保留同目录的运行文件。在普通用户账户下核对首次启动、中文路径、文件占用时的保护和重启恢复。
- **macOS。** 解压 ZIP，在测试机上打开 `Study System Preview.app`。验证首次启动和重启恢复。当前仅使用临时签名，未使用开发者证书或办理公证。
- **两端均需实机验证。** 在没有系统 Node.js、Python、Git 或编程助手的测试机上运行。先预览并取消，核对原文未变。重新生成，确认改稿，重启后再次确认恢复，逐字节核对原稿与附件。记录系统版本、处理器、模型来源和实测结果。默认使用示例回复，真实模型验证需在启动应用前配置模型环境。

这些 ZIP 用于本地试装。Windows 版本未签名。系统阻止启动时记录失败和签名状态，请勿关闭系统防护。交叉构建只验证打包结果，原生启动、真实模型、升级与恢复应分别登记。

## 用试装包的后端验证改稿

在构建机用 `npm --prefix packaging/desktop run verify` 运行示例验证。验证脚本解压当前平台的 ZIP，把程序资源复制到临时目录，再单独加入仓库的 `apps/phase0/verify.mjs` 测试脚本。执行程序来自 ZIP 内的 Electron，模块与示例也来自该 ZIP。此步骤不启动窗口，不改变签名包。

验证真实模型时，先在当前进程环境中设置 `STUDY_MODEL_URL` 为已运行服务的完整聊天补全接口地址，设置 `STUDY_MODEL` 为模型名。需要认证时另设 `STUDY_MODEL_KEY`。运行以下命令会把固定的骑行练习与参考材料发送给该服务两次。脚本检查取消、改稿、两次强制重启与原件恢复。

```sh
npm --prefix packaging/desktop run verify -- --live
```
