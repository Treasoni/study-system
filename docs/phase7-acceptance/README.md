# Study System 0.1.0 阶段 7 验收报告

最新复验请看 [379e123 旧版升级与候选验收](379e123/README.md)。[上一轮 aa37f49](aa37f49/README.md) 和下文 ca6d32a 的原始结论与回执分别保留。

2026-12-27 · [候选源码 ca6d32a](https://github.com/Treasoni/study-system/commit/ca6d32acddc1a2f6f5a7fd8798bec2da04474b76) · **暂缓公开发布**。82 项必验检查中 75 项通过、7 项待实测。默认开启练习时，青禾站案例连续三次无法自动成稿。Docker ARM64 取得了搜索候选，但未能读取正文。这两项风险需要在下一版重点复验。

[逐项记录](acceptance.json) · [模型与联网复验](evidence/provider-report.md) · [脱敏观测数据](evidence/observations.json) · [五人试用表](试用记录.md) · [安装和恢复](../phase7.md) · [旧候选 9636141 报告](https://github.com/Treasoni/study-system/blob/0d7671e3de63aff69cb59ea61e7782290bde7fad/docs/phase7-acceptance/README.md)

## 本轮重点

沿用原有 82 项的判据。`real-model` 验证真实服务短答和引用，`real-search` 验证搜索服务能否取得相关候选。下表单独评价写作事实、复核和正文取证。所有结果均取自本轮构建，未将旧版回执或开发环境结果计入。

| 复验内容 | 本轮结论 | 对使用者的影响 |
| --- | --- | --- |
| 青禾站，关闭文末练习 | 流程通过 | macOS 与 Docker ARM64 均用 4 次调用生成 361 字符样稿、两章与复核，确认后保存重开一致。个别常识解释仍超出原文。 |
| 青禾站，默认开启练习 | 未通过 | Mac 三轮在复核阶段因照搬被拦截，未写入。两轮引入材料以外的十分钟间隔，偏离十五分钟的任务要求。 |
| 摄影与短材料 | 质量未通过 | 摄影样稿把曝光条件写反，复核漏检。两份短材料因 JSON 不完整暂停，可查看原回复。 |
| 按证据更新旧稿 | 通过 | 无版本时保留原稿。给出 2.1 版依据后，模型只建议将三十分钟改为十五分钟。预览、确认写回与历史恢复通过。 |
| Mac 联网取证 | 部分通过 | 原词遇到上游拒绝或超时。限定官方站点和 GitHub 搜索源后，分别经单页授权取得 2,191 和 2,400 个字符。指定同一文档的独立问答核对了正文、引用及重启结果。 |
| Docker ARM64 联网取证 | 正文未通过 | 搜索返回官方文档。代理同时返回两类保留地址，地址校验拒绝访问，未触发仅限 IPv4 的单页重试。直接读网址也未取得正文。 |

## 逐平台结果

| 被测产物 | 通过数 | 本轮验证范围 |
| --- | ---: | --- |
| [Windows x64](https://github.com/Treasoni/study-system/actions/runs/52104398345/job/161112609366) | 23 / 27 | 全新普通账户静默安装、用户注册表、开始菜单、中文路径启动、安装版九项操作、文件占用保护和释放后重试。 |
| macOS 15.5 ARM64 本机 DMG | 25 / 27 | 挂载复制至临时中文路径。应用窗口九项操作、目录权限变更、升级、回退和带图恢复通过。包内运行时测试 88 项通过。 |
| Docker Linux ARM64 | 27 / 28 | 镜像重载、重建保留卷、挂载失效、升级和新卷恢复、并发与撤销通过。镜像内测试 162 项通过，1 项 Windows 专用跳过。 |
| [Linux AMD64](https://github.com/Treasoni/study-system/actions/runs/52104398345/job/161112609043) 和 [CI 的 macOS ARM64](https://github.com/Treasoni/study-system/actions/runs/52104398345/job/161112609248) | 单列 | 两份产物分别核对文件摘要和原生回执。应用安装副本与真实服务结果只对应上表指定的包。 |

[原生候选 CI](https://github.com/Treasoni/study-system/actions/runs/52104398345) 三项均通过。Windows 应用测试 196 项全过，macOS 和 Linux 各通过 195 项，跳过 Windows 文件占用用例。三端均通过七组浏览器流程。Windows 另跑三轮中断恢复。

- **九项操作**涵盖写作、续写、整理、更新、美化、导入、批量更新、整合与目录收录。Mac 窗口操作额外验证了 6 处链接修复、2 篇归档以及恢复后文件树一致。
- **升级与回退**在 Mac 上从阶段 6 的 `2d579ba` 复测，Windows 与 Linux 原生 CI 另测服务层升级。Docker ARM64 从旧候选 `9636141` 升级。分别验证取消、接续、退回旧版、找回原附件与新版新增笔记。
- **中断保护**在替换前、替换后未记回执、批处理回执前强制终止进程，核对原件、备份和未知写入结果。未模拟物理断电。

## 待验项与复验顺序

1. 先复测默认练习的三轮对照和摄影事实错误。要求采样间隔、实际时刻、比较前提与原文一致，摘要能识别冲突，保存后仍可对照来源。随后在可用双栈环境验证容器正文取证，保留公网地址和跳转检查。
2. 补齐 7 项必验检查。Windows 实际模型及搜索共 2 项。用实体手机向 HTTPS 服务器提交并分别在 Mac、Windows 继续共 3 项。桌面可信发行签名共 2 项，Mac 还需公证。当前只有本机临时签名完整性、POSIX 权限和模拟设备证据，尚缺干净 Mac 隐私提示和 Windows 人工安装向导验证。
3. 新人试用另计，当前 0 人。邀请五位非技术参与者，以至少四位独立完成为建议目标。脚本操作不计入试用。

## 来源与核验

审阅清单含 394 个文件，SHA-256 为 `455b9a90ee874f6126f54fb9834896c3df38cabf4a92b109074078d18907cdf3`。由 [8ae7c7a](https://github.com/Treasoni/study-system/commit/8ae7c7a8cdeafb97e2b2da6328d1315edf9ea71a) 锁定上述提交和摘要。仓库隔离校验因找不到历史报告相对路径失败，已在 [1971083](https://github.com/Treasoni/study-system/commit/19710839b272b04aa1ef146a048b4686b0e1a80a) 将旧报告链接固定至历史提交。重新导出 `1971083` 并逐项比对，394 个文件的内容和文件模式与 `ca6d32a` 一致，导出清单仅提交号不同。独立的[仓库复查](https://github.com/Treasoni/study-system/actions/runs/52105194394)在 Windows、macOS 和 Linux 均通过，包括全新安装与升级。

本机交付目录为 `packaging/candidates/phase7-ca6d32a/`。目录内的 `SHA256SUMS` 覆盖源码、候选包与证据。逐项记录中的证据路径相对于该目录。下列命令在保有本轮产物的工作树根目录执行。

```sh
rc=packaging/candidates/phase7-ca6d32a
npm run app:acceptance -- inspect "$rc/macos-ci" "$rc/docker-amd64"
npm run app:acceptance -- check --record docs/phase7-acceptance/acceptance.json "$rc/windows" "$rc/macos" "$rc/docker"
```

逐包核验通过。正式检查返回 2，列出 7 项待验，试用未完成。指定包的文件摘要不符会返回 1。重新打包、换签或改源码后，按新指纹复验。
