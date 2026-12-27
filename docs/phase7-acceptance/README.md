# Study System 0.1.0 阶段 7 验收报告

2026-12-27 · **暂缓公开发布**。82 项必验检查通过 75 项，7 项待实测。网页正文取证和小模型自动写作还存在下文列出的问题。五人试用单独统计，当前参与人数为 0。

[逐项验收记录](acceptance.json) · [真实模型与联网复验](evidence/provider-report.md) · [五人试用表](试用记录.md) · [安装、备份与恢复](../phase7.md)

## 平台结果

| 平台 | 通过 | 验证范围 |
| --- | ---: | --- |
| [Windows x64](https://github.com/Treasoni/study-system/actions/runs/52097433886/job/161090259295) | 23 / 27 | 全新非管理员账户静默安装、用户注册表、开始菜单、中文路径下启动和九项自检通过。另测文件占用时保护原文、释放后重试。 |
| [macOS ARM64](https://github.com/Treasoni/study-system/actions/runs/52097433886/job/161090259638) | 25 / 27 | macOS 15.5 开发机挂载 DMG，复制到临时中文路径，用全新配置启动应用。实测窗口操作、文件夹权限变更、升级和恢复。 |
| Docker Linux ARM64 | 27 / 28 | 导出重载、重建保留卷、挂载失效、新卷还原、双会话并发和设备撤销。容器内另有 84 项测试通过，跳过 Windows 专属项。 |
| [Docker Linux AMD64](https://github.com/Treasoni/study-system/actions/runs/52089360713/job/161064235642) | 单列 | 同一源码另行原生构建，核对镜像重载、九项操作、恢复和浏览器流程。未计入 ARM64 的 28 项。 |

[仓库 CI](https://github.com/Treasoni/study-system/actions/runs/52097433787) 和 [候选 CI](https://github.com/Treasoni/study-system/actions/runs/52097433886) 共 6 个任务全部通过。仓库回归覆盖 49 项 Python、89 项 Node 及发行安装、升级与恢复。应用测试在 Windows 上 180 项全过，macOS 和 Linux 各通过 179 项，仅跳过 Windows 文件占用用例。七组浏览器流程在三端通过。

- **九项操作**覆盖写作、续写、整理、更新、美化、导入、批量更新、整合、目录收录。Windows 和 Docker 使用包内自动自检。macOS 另在安装版窗口操作，整合后核对 6 处链接和 2 篇归档，恢复后文件树逐字节一致。
- **升级与回退**从阶段 6 的 `2d579ba` 开始，验证取消升级、升级后继续任务、还原旧版和从新版备份找回新增笔记及附件。macOS 另做安装版切换，Windows 与 Linux 验证服务层版本切换。
- **异常中断**分别在文件替换前、替换后及批量回执前强制终止进程，检查草稿、原件、备份和结果未知的写入。未模拟物理断电。

## 剩余 7 项必验检查

| 待验证 | 项数 | 验收条件 |
| --- | ---: | --- |
| Windows 真实服务 | 2 | 分别用可用的模型和搜索服务在原生系统复核。当前 Windows 测试仅使用模拟提供方。 |
| 真机跨设备接续 | 3 | 实体手机在真实 HTTPS 域名提交，随后分别在 Windows、macOS 继续并回读保存结果。已用 375 × 812 触屏模拟和独立桌面会话验证服务器重建后的接续。 |
| 可信发行签名 | 2 | 分别验证 Windows 和 macOS 签名与分发提示，macOS 还需公证和干净系统验证。当前 Mac 仅验证临时签名完整性与 POSIX 权限，未操作系统隐私弹窗或验证 Gatekeeper。Windows 交互安装向导仍待人工确认。 |

## 其他发布风险

- macOS 和 Docker 上的 SearXNG 各返回 5 个候选，**检索服务检查通过，但正文取证失败。**目标域名解析到保留地址，应用在访问网页前停止，记录 `PAGE_FAILED`，正文证据为 0 条。后续应保留地址校验，在能正常解析公网地址的环境复测抓取与引文。
- 本机和容器使用 Qwen2.5 对合成材料的短答与来源一致。**安装版自动样稿和更新建议未通过**，原文受保护。脚本执行人工修订步骤后可保存、重开和恢复。仍需用目标写作模型复核输出质量。
- **新手试用**需观察五位非技术参与者能否独立完成建库、接模型、提问、改样稿和保存重开，建议至少四人独立完成。自行获取凭据和使用提供的凭据分开统计。

## 来源与复核

候选源码为 [9636141](https://github.com/Treasoni/study-system/commit/963614147f62b9ed6bafe2690d11819506059d1d) 的 393 个导出文件，清单 SHA-256 为 `5119c1910aa8da04f5a49b527c8e18dd83cb9ff76d329cd186ffb6a77a28e997`。运行 CI 的 [0848b31](https://github.com/Treasoni/study-system/commit/0848b31f25b68866aaac30b01afdb3e7d9436a79) 另含命令行 Windows 路径与 CI 修复。重新打包或签名后须按新指纹复验。

逐项记录与本机验收原件一致。记录中的 `evidence` 路径相对于本机 `packaging/candidates/phase7-rc/`，安装包、镜像、截图、原始日志和复跑脚本均保留在本机。具备本轮原始候选包时，从仓库根目录执行以下命令。

```sh
rc=packaging/candidates/phase7-rc
npm run app:acceptance -- inspect "$rc/docker-amd64"
npm run app:acceptance -- check --record docs/phase7-acceptance/acceptance.json "$rc/windows" "$rc/macos" "$rc/docker"
```

本轮 `inspect` 通过，`check` 返回 2 并列出上述 7 项待验。文件缺失或摘要错误会返回 1。
