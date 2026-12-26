# 当前开发进度

## 已完成

[AI-17](tasks.md) 已实现[阶段 1 本机工作台](../phase1.md)，含自建与外接库、读写授权、文件树、Markdown 分栏编辑与预览、可恢复历史、冲突另存、SQLite 迁移和示例任务续传。桌面版和网页共用本机服务。当前结论限本机开发与临时样例验收。

[AI-15](tasks.md) 单篇更新全面核查、局部替换，整理只改约定内容并另行提醒过时项。原文件明确时经确认写回。[文件夹整理](../../.ai/guides/consolidation.md#整理文件夹并减少笔记数量)按阅读需求合并，检查全库相关链接，支持单独预览、写回、库外归档、校验和恢复。保留原有整合的独立交付规则。

[AI-14](tasks.md) 完成[模板手动更新](../distribution.md#接收更新)。Git 克隆、ZIP 和个人仓库共用正式发行包。无参数命令先预览再确认。支持三方合并、冲突选择、按编号应用、旧安装接入和备份恢复。维护者发布步骤见[发行附件](../distribution.md#制作正式发布附件)。

[AI-13](tasks.md) 增加九个[日常使用入口](../../README.md#日常使用入口)，新任务默认自动完成工作区草稿，实际写入集中审阅。逐步模式和旧运行保留原确认流程。单篇整理可重编全文，更新融合上下文，写回前比对原件、保留备份。见[模拟案例复核](../../examples/learning/editing/update_report.md)。

[AI-12](tasks.md) 修复 4 个 P0 和 6 个 P1。新运行按[交付约定](../../.ai/guides/note-quality.md)复核大纲、整合范围、批量交付和 MOC 回执。初始化保留绑定路径，迁移独立核验附件，采集保留重名文件，检索支持无正文的标题和可选代码标识符。

[AI-11](tasks.md) 已修复 3 个 P0 和 5 个 P1。新运行核对发布回执、已确认章节和批量任务覆盖。迁移与发布共用引用解析并保留原文件，显式处理同名异文。初始化保留原迁移记录和个人技能，迁移前检查目录名称冲突。旧运行兼容边界见[验收约定](../../.ai/guides/note-quality.md)。

[AI-09](tasks.md) 已落地 MIT、独立快照、环境诊断、跨平台启动器和工作流状态机、增强采集环境、独立渲染测试库和三平台 CI 配置。仍保留 9 个技能、3 个写作角色、3 条工作流和 Rulesync 53.1.0。依赖升级与上游修复的处理方式见[分发指南](../distribution.md)。

2026-12-24 完成 [AI-08](tasks.md)。旧项目隔离中间材料，新版阻塞阶段显式恢复，项目运行独占目录，跨目录发布预览并校验附件。保留原有技能、角色与工作流数量。

2026-12-24 完成 [AI-07](tasks.md)。旧笔记导入增加 migrate 模式和 [study:migrate](../../.ai/guides/migration.md)，支持新目录中的规范化副本、旧工作区和附件保留、状态恢复、验证及预览回滚。保持 9 个技能、3 个角色和 3 条工作流。

2026-12-24 完成 [AI-06](tasks.md)。复用 P5 的学习效果报告和旧笔记导入的分组整合模式已接入。个人数据安装到外部目录，版本更新仅面向跟踪 origin/main 的独立克隆。版本 1.0.0 是候选，未发布。

2026-12-24 完成 [AI-05](tasks.md)。三条工作流的新运行检查阶段产物并记录用户批准的版本，旧运行沿用原流程。新笔记按学习目标两次查重，写作前确认 300–500 字样稿。导入、更新、新建和合并共用草稿检查，覆盖原文需额外确认。新增本地检索和公开资料采集命令，见[使用说明](../../README.md)。

[AI-04](tasks.md) 已将 17 个项目技能精简为 9 个。`research-planner` 处理新主题启动与恢复，`digest` 负责复盘与经验库维护。三个安装器共用[12 份布局](../../tools/agent-templates/profiles/README.md)。已逐一比对并备份本机两端退役副本，保留个人扩展。

AI-03 为仍调用旧 Stop 路径的 Codex 会话保留了兼容入口。新旧入口共用同一份只读实现。

2026-12-24 完成 [AI-01 和 AI-02](tasks.md)。17 个技能、3 个写作角色、3 条笔记工作流和 2 个 Hook 迁移到 `.ai/`。Codex 和 Claude Code 共用同一套入口规则及七份项目文档。项目级 CodeBuddy 配置和自研同步器已退役。

## 正在进行

[AI-18](tasks.md) 已实现[阶段 2 资料研究](../phase2.md)。本机工作台可以只读提取讲义、文件、网页和获准笔记中的证据，也可以附加一条搜索路径或授权模型汇总。支持服务连接测试、调用上限、超时、取消、断点恢复、来源版本冲突和人工核对。真实外部服务仍待验收。

[AI-16](tasks.md) 已交付[阶段 0 图形试装](../phase0.md)。仅操作固定练习，支持离线演示和聊天补全模型。Mac ARM64 试装包与 Linux ARM64 容器已实测，Windows x64 ZIP 已交叉构建。缺少 Windows 原生运行环境及两台干净试装机，阶段 0 暂未整体验收。

可视化应用后续开发、测试和提交统一在 `feature/visual-app` 分支的独立工作树中进行。用 `git worktree list` 核对路径，当前工作树在主仓库的 `.worktrees/visual-app`。

AI-10 的客户端实测等待独立测试库注册。Windows 和 Linux 的实际结果待各自运行器给出。接手前请核实当前分支、暂存区和未跟踪文件。

## 验证记录

- AI-18 从阶段 1 数据库版本 5 升级到版本 7，核对实例、笔记内容、版本和历史数量。按导出清单在独立临时目录离线运行 `npm run app:setup`、`npm run app:build`、`npm run app:test`，56 项应用测试通过。三类模型、五类来源及混合任务使用模拟接口验证。另测跨库拒绝、端点变更、密钥储存替身、取消、额度、跳过和补充资料、任务中断与文档冲突。
- AI-18 `npm run app:e2e` 验证原编辑器、离线取证、本机回环模拟服务、发送授权、引文、历史、删除及 390 像素窄屏的人工核对。`npm run app:smoke`、`npm run app:pack:mac` 验证桌面启动、零调用取证和示例任务。独立调用包内运行时，确认双页 PDF 的首行位置、空白页提示与签名校验。
- AI-18 使用临时本机 MLX 服务和 Qwen2.5-0.5B-Instruct-4bit 实测生成。两个合成问题均能生成中文回复，每次手动继续一次后仍缺少来源编号。四次回答均被拦截为待核对草稿，搜索与抓取均为零。人工修正经模拟服务、API 和浏览器验证，未自动给模型补引文。服务、模型和临时库已清理。
- AI-18 `npm test` 通过原有 48 项 Python、86 项 Node.js 测试、维护脚本及安全审计。交接前复跑 `npm run ai:check`、`git diff --check`、严格环境模板与项目审计、`node --test tests/rulesync.test.mjs`，全部通过。未运行远端 CI，未使用私人笔记或付费账号。

- AI-17 在独立临时目录按导出清单核对源码，离线运行 `npm run app:setup`、`npm run app:build`、`npm run app:test` 通过 27 项。覆盖两个库中同名文件、撤权、附件与历史、外部改动冲突、重复操作、服务强停及按事件序号继续。
- AI-17 `npm run app:e2e` 在本机 Chrome 验证图表、代码、双链、图片、CRLF、编辑重开、撤销载入、外部冲突保留副本、授权切换、任务和窄屏新建。另查看 390 像素宽度，页面没有横向溢出。`npm run app:smoke`、`npm run app:pack:mac` 和临时签名校验通过。Mac ARM64 开发包在空 PATH 和独立中文测试目录中启动并完成内置五步任务。
- AI-17 首次命令行回归报内部运行环境变量与模板不符，限定子进程转交变量并清理自检环境后，`npm test` 重跑通过 48 项 Python、86 项 Node.js 测试、维护脚本及安全审计。`npm run ai:check` 和 `git diff --check` 通过。未运行远端 CI 或发布安装包。

- AI-16 开发前 `npm test` 通过 48 项 Python 和 74 项 Node.js 测试。新增 4 项共享发布测试和 8 项试验测试。修复终端输出访问链接的问题后，最终 `npm test` 通过 48 项 Python、86 项 Node.js、维护脚本和凭据审计。`npm run ai:check`、`git diff --check` 通过。隔离的测试快照运行 `npm run test:distribution` 通过干净安装、升级、ZIP 合并与恢复。试装包仅在本地生成，未对外发行。
- AI-16 `npm --prefix packaging/desktop run build` 分别为 darwin arm64 和 win32 x64 生成试装包，两份均通过 ZIP 完整性检查。Mac 本机 `smoke` 和 `verify -- --live` 通过。最终包内运行时调用本地 Qwen 两次，核对原文、预览、取消、确认、两次强停后恢复及附件字节。另在浏览器实际走通核查、查看材料、保存和撤销。
- AI-16 `npm run phase0:docker` 在临时 Linux ARM64 机器通过，验证独立卷、访问码、重建与恢复，使用演示模式。后续源码启动方式改用受限的临时入口文件，复测文件权限、登录、正常退出和 `npm run phase0:docker -- --check`。已关闭临时服务，清理虚拟机、模型、独立环境和测试库。

- AI-15 在 macOS 通过 `npm run workflow:routing --` 和 `--check`、`npm run ai:preview`、`npm run ai:sync`、`npm run ai:check`、`npm test`（48 项 Python、74 项 Node.js 和维护脚本）及 `git diff --check`。`npm run note:check -- examples/learning/editing/refresh.md` 无错误或警告。模拟库内 4 篇合为 2 篇，修复 6 处引用，恢复后原始字节一致。覆盖目录互链、同名歧义、标题、块、附件、过期预览、备份损坏、中断及人工修改保护。另用 1,002 篇模拟稿预览，仅选中关联的 100 篇和两篇待合并稿。
- AI-15 无开发阻塞。未接触私人笔记，未验证真实模型检索与写作质量、Obsidian 客户端渲染或 Windows、Linux 原生运行。后续可结合 AI-10 的独立测试库复核跳转、嵌入和不支持的插件语法。

- AI-14 在 macOS 依次通过 `npm run ai:preview`、`npm run ai:sync` 和 `npm run ai:check`。补齐两个环境变量模板后，`npm test` 通过 48 项 Python、68 项 Node.js 测试和维护脚本。覆盖交互取消、无终端、预览失效、GitHub 模拟响应、安装锁、个人仓库、旧安装、冲突和失败恢复。`npm run study:release` 和 `git diff --check` 通过，开发仓库的历史记录提示仍符合预期。
- AI-14 另在包含改动的隔离提交通过 `npm run test:distribution` 和 `bash tests/distribution.sh`，实际试装本地发行包，验证 Git 快进、未完成迁移与运行、ZIP 角色合并和恢复。没有提交开发分支或对外发布。正式联调需配置独立发布仓库并发布稳定附件。Windows、Linux 原生验证和真实客户端会话尚未执行。

- AI-13 在 macOS 通过 `npm run workflow:routing --` 及 `--check`、`npm run ai:preview`、`npm run ai:sync`、`npm run ai:check`、`npm test`（68 项 Node.js、35 项 Python 和维护脚本）及 `git diff --check`。核对双端入口、偏好优先级、自动与人工记录、阻塞恢复、发布授权失效、备份和整合分组。运行 `npm run note:check -- examples/learning/editing/updated_note.md` 无错误或警告。无开发阻塞。使用模拟稿做前后对读，未使用私人笔记、真实模型会话或正式库。后续可在 AI-10 独立库验收阅读视图并抽查自然语言路由。

- AI-12 在 macOS 工作区和干净副本通过 `npm test`。每套包含 61 项 Node.js、35 项 Python 测试及维护脚本。分别使用 Node.js 26.15.1 搭配 Python 3.12.13、Node.js 24.24.0 搭配 Python 3.9.6。
- 双端配置、17 个 Manifest、7 份共享记忆、路由及版本检查通过。隔离副本通过 `npm run test:distribution` 和 `bash tests/distribution.sh`，本机 `npm run research:test` 静态及动态网页通过。`npm run obsidian:test` 六份合成样本静态通过，独立测试库未注册，真实渲染和截图仍待 AI-10 验证。

- AI-11 在 macOS 的 Node.js 26.15.1、Python 3.12.13 工作区及 Node.js 24.24.0、Python 3.9.6 干净副本均通过 `npm test`，每套包含 54 项 Node.js 和 27 项 Python 测试以及维护脚本。通过双端生成一致性、工作流路由、17 个 Manifest、七份共享文档和版本检查。
- 隔离快照通过 `npm run test:distribution` 和 `bash tests/distribution.sh`，覆盖个人技能预存、重复初始化、升级与恢复。`npm run research:test` 本地静态和动态网页通过。`npm run obsidian:test` 六份合成样本静态通过，测试库未注册，客户端实测尚未完成。Windows 和 Linux 原生结果仍归 AI-10。

- AI-09 在 macOS 使用 Node.js 26.15.1、Python 3.12.13 通过环境检查和完整回归，含 49 项 Node.js、24 项 Python、旧状态入口、只读 Hook、环境模板与仓库审计。静态正文、代码表格和动态页面的本地实测通过。增强环境使用 OpenSSL 3.5.6。
- 干净副本通过安装、重复同步、双端校验、17 个 Manifest 及七份共享记忆检查。隔离的快照在独立 Git 历史上通过公开版本检查。开发仓库的公开检查按预期拒绝旧记忆历史。公开快照的 199 个文件逐一核对，含 8 份空白或公共模板。独立快照使用 macOS 系统 Python 3.9.6 通过同一套完整回归。
- 本地隔离仓库验证了重复初始化、分发脚本和稳定版升级。另从第五阶段提交 025b790 模拟快进到候选快照，核对未完成的迁移和阻塞阶段可恢复，附件、个人扩展和经验保留。未对开发分支执行提交、合并或发布。
- 合成测试库六份样本静态检查通过。模拟 CLI 验证了库路径不匹配、临时文件修改保护、DOM、图片失败和截图输出。独立库尚未注册，真实截图和人工视觉验收未完成。

- AI-08 在当前分支和隔离副本分别通过 `npm test`，各 41 项 Node、19 项 Python 测试及脚本检查。新增 10 项测试并扩充迁移工作流用例，覆盖中间稿和未引用附件、并发写入、阻塞恢复、引用变化、同名冲突及发布中断。
- 干净副本通过 `ai:setup`、重复生成、`ai:check` 和非公开版本检查。隔离的本地分发测试另验证从第四阶段升级后恢复阻塞阶段及迁移批次，核对附件和个人扩展。`npm run research:test` 本地静态与动态网页通过，保留已知 LibreSSL 警告。未打开私人库或实际发布。

- AI-07 的 `npm test` 覆盖 300 篇分批迁移、附件与双链、原件与计划变动、意外中断、人工改动保留和工作流门禁。隔离测试另从历史版本取三类旧 todo 模板，转换后均能按真实状态脚本完成 P0。
- 干净副本通过 `npm run ai:setup`、重复生成、`npm run ai:check` 和版本检查，隔离的本地上游升级后可继续未完成迁移，附件比对一致。`npm run research:test` 本地静态与动态网页通过。未迁移私人笔记或打开真实 Obsidian 库。

- AI-06 的 `npm test` 覆盖三篇学习示例（含[检索实验](../../examples/learning/practice/final_note.md)）、真实检索实验、3/30/300/510 篇分组、个人同义词、审阅后失效、来源变化及旧运行。示例是项目验收材料，用户学习效果仍需本人反馈。
- `bash tests/distribution.sh` 在本地临时仓库执行真实安装、重复初始化、预览、升级及数据核对。另有测试覆盖分支分叉、私人技能冲突与候选安装失败。未对实际工具仓库执行升级或写入私人库。

- AI-05 在干净副本通过 `npm run ai:setup`、重复生成、`npm run ai:check` 和 `npm test`，生成后无额外改动。覆盖新旧状态、样稿调整、章节缺失、异常 Markdown、发布保护、中文查重、增量索引、独立合并草稿、来源去重和重试上限。
- `npm run research:test` 在本地 HTTP 样本上通过 Trafilatura 和现有 Crawl4AI 浏览器验证，覆盖静态正文、代码表格和动态加载。GitHub 接口和 Obsidian CLI 使用模拟响应验证。未接入私人库或验证外部站点的实时可用性。
- 直接执行旧 Stop 命令成功。`bash tests/test_post_conversation_hook.sh` 验证新旧入口输出相同，均不改动 Git 暂存区或创建提交。
- 干净副本执行 `npm run ai:setup`，再执行 `npm run ai:sync`，第二次生成无文件差异。
- `npm run ai:check` 校验入口、路由、技能索引、17 个 Manifest 和七份共享文档。Rulesync 严格诊断无告警。
- `npm test` 验证 9 个项目技能、合并后的触发词、经验聚类、12 个客户端布局和模板的独立导出与重复安装。还覆盖三条工作流、旧状态恢复、双端角色和技能、MCP 转换、配置漂移与修复、私有配置保护、只读 Stop Hook、环境模板和仓库审计。
- 双向交接以两个生成入口读取同一进度文件做离线验证。未运行付费模型会话或向 Obsidian 发布。GitHub Actions 要在后续推送或 PR 时执行。

## 当前问题

AI-18 当前网络对示例网站及部分预设服务域名返回保留地址，应用已拒绝读取。真实网页、云端模型、自定义 HTTPS 服务与搜索源验收尚缺。小模型可能持续漏标来源，可通过「手动核对引用」修正。系统钥匙串与 Windows 凭据存储尚未实测。

AI-17 在本机开发环境测试，未连接私人笔记库。Windows 运行、正式签名、干净机器与真实触屏验收未执行。首次启动或换机请先用示例库核对工作环境。

AI-16 的 Windows 本机启动、干净机器安装及 Docker 真实模型调用仍缺证据。试装包只包含示例所需的代码，完整工作流与 Python 环境的打包成本尚不清楚。

本地生成验证没有阻塞。真实客户端授权、跨机器协作和退役资源清理见[问题记录](issues.md)。

## 下一步

AI-18 在能正常解析公开地址的网络下，用已授权的测试服务逐项核验生成、内置搜索、Brave、SearXNG、指定网页与混合任务，补测可稳定标注来源的模型。按[资料研究复验说明](../phase2.md)核对发送范围、次数和回答与原文的对应关系。

AI-17 在 Windows 开发机和干净环境复测[阶段 1 工作台](../phase1.md)，重点检查原生目录选择、中文路径、文件占用、应用退出与任务恢复。

AI-16 先用 `.github/workflows/phase0.yml` 在获准的独立快照补齐原生 Windows 离线验收，再在干净电脑复测真实模型及恢复。保留平台差异、冷启动和失败记录，补测后再评估后续排期。

在 Obsidian 中手动打开专用 test-vault 后运行 `npm run obsidian:test` 并人工看图。核验三平台 CI 和准备公开的文件清单后再决定发布。开发仓库保留私人历史，禁止直接公开。

AI-07 可先对指定的小型测试库运行 scan 和 plan，复核目录和引用后再批量处理。留意插件专用语法、历史路径和人工复核清单。

AI-06 的发布前置见[分发指南](../distribution.md)。整理实际笔记时，按问题抽查分组误报和同义改写漏检，优先补充个人同义词，再判断是否需要语义检索。

AI-05 可在用户指定的 Obsidian 测试库试写一篇笔记，对照样稿复核重点与深度，查看阅读视图截图并记录静态检查遗漏的语法。

审阅[架构](architecture.md)和变更。已打开的客户端重新加载项目后，确认技能和角色可用。在其他旧工作副本按[升级说明](../../README.md)核对已退役技能的归属。下一项开发任务从[任务表](tasks.md)登记开始。
