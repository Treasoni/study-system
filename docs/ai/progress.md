# 当前开发进度

## 已完成

[AI-28](tasks.md) 将[工作台新手指南](../phase7.md)放到 README 首屏，从示例库、自己的讲义和已有笔记三个入口讲解。保留原备份恢复和构建说明。可独立分享的[离线网页版](../guides/workbench-0.1.0.html)和 [19 页 PDF](../guides/workbench-0.1.0.pdf) 均内嵌 17 张示例截图，已与本机原件逐字节核对。

[AI-27](tasks.md) 在 `release/v0.1.0` 修复 Rulesync 测试遗漏分版本报告的问题。[源码 CI](https://github.com/Treasoni/study-system/actions/runs/52436396323) 通过后，以 `379e123` 为候选源码推送审阅清单 `7da620f`。[清单提交校验](https://github.com/Treasoni/study-system/actions/runs/52438644437)和[三端原生打包](https://github.com/Treasoni/study-system/actions/runs/52438644423)均通过。两项 macOS 任务首次排队被取消，单独重试成功。[阶段 7 复验](../phase7-acceptance/379e123/README.md)通过旧版升级专项，仍暂缓公开发布。

[AI-26](tasks.md) 在 `release/v0.1.0` 独立工作树完成[旧模板升级](../distribution.md#旧安装一次性接入)，重新打包并复核[应用候选 aa37f49](../phase7-acceptance/aa37f49/README.md)。[ced1bce](https://github.com/Treasoni/study-system/commit/ced1bceeb1f1825335780e548086e6c7faec1310) 只包含审阅清单与打包工作流。模板兼容改动单独验证，未打入该候选。

[AI-25](tasks.md) 修复候选 ca6d32a 复验中的三类问题。[本地自动写作](../phase3.md)分开处理短材料样稿、章节和自测，按段核对原文里的时刻、单位和比较条件。Docker 在代理返回双栈基准测试地址时可[按页授权解析](../phase2.md)。开发实测与候选验收分别记录，原包和历史报告保持不变。

[AI-24](tasks.md) 完成阶段 7 两类问题的源码修复和本机复测。[智能写作](../phase3.md)能按短材料分段生成样稿，拒绝整章照搬并提示局部重复。[单篇更新](../phase4.md)逐条检查所选依据和适用版本。[资料研究](../phase2.md)在授权和调用上限内换候选，支持跳过暂不可用的搜索，以及在代理返回保留地址时逐页授权加密 DNS。未改动原候选包和历史验收结论。

[AI-22](tasks.md) 已实现[阶段 6 自部署与多设备](../phase6.md)。提供单所有者服务、可撤销设备会话、独立桌面窗口、手机进度与审阅页、持久卷和可选搜索。远端窗口与本机工作区分别使用自己的笔记、写作偏好、连接配置和历史。

[AI-21](tasks.md) 完成[阶段 5 知识库管理](../phase5.md)的本机开发。图形应用可导入规范化副本、搬迁旧项目成稿与附件、批量写回逐篇核对的更新、按问题分组整合和整理目录。主稿覆盖与库外归档需单独审阅全库影响。写作后收录目录由用户另行确认。数据库升至第 10 版，升级前请备份应用数据和原目录。

[AI-20](tasks.md) 完成[阶段 4 单篇笔记工作台](../phase4.md)的本机开发。可从编辑器选区或整篇笔记开始，手动重排、逐项核实或按规则排版。整理和更新可单次授权模型辅助，沿用个人写法和本篇要求。支持按篇续改、差异和阅读预览、只读下载、同目录另存、确认备份写回和恢复。升级到数据库第 9 版前请备份应用数据和原目录。

[AI-19](tasks.md) 完成[阶段 3 智能写作与个人写法](../phase3.md)的本机开发。首次使用可直接从一份讲义开始，暂存选段与批注，预览后下载或另存。接入模型后可从研究记录或摘录继续，按实际写法生成样稿和章节，支持逐步确认、自动复核、中断续写、重写、手动纠错和自测。新增本篇、当前库和本机通用写法、旧配置与旧笔记预览、可选建议和断开后分类清理。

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

[AI-23](tasks.md) 完成[阶段 7](../phase7.md)候选 ca6d32a 的原生打包与重点复验。[验收报告](https://github.com/Treasoni/study-system/blob/feature/visual-app/docs/phase7-acceptance/README.md)和逐项记录绑定新指纹。新包与原始证据在本机 `packaging/candidates/phase7-ca6d32a/`。旧候选 9636141 及 `phase7-rc/` 保留。未创建 Release。

[AI-18](tasks.md) 已实现[阶段 2 资料研究](../phase2.md)。本机工作台可以只读提取讲义、文件、网页和获准笔记中的证据，也可以附加一条搜索路径或授权模型汇总。支持服务连接测试、调用上限、超时、取消、断点恢复、来源版本冲突和人工核对。真实外部服务仍待验收。

[AI-16](tasks.md) 已交付[阶段 0 图形试装](../phase0.md)。仅操作固定练习，支持离线演示和聊天补全模型。Mac ARM64 试装包与 Linux ARM64 容器已实测，Windows x64 ZIP 已交叉构建。缺少 Windows 原生运行环境及两台干净试装机，阶段 0 暂未整体验收。

可视化应用后续开发、测试和提交统一在 `feature/visual-app` 分支的独立工作树中进行。用 `git worktree list` 核对路径，当前工作树在主仓库的 `.worktrees/visual-app`。

AI-10 的客户端实测等待独立测试库注册。Windows 和 Linux 的实际结果待各自运行器给出。接手前请核实当前分支、暂存区和未跟踪文件。

## 验证记录

- AI-28 对照界面与现有端到端测试，使用隔离数据目录的本机工作台和 Playwright 验证选段、确认保存和重开、暂存后续写、另存副本、按通知更新与恢复、排版下载、离线资料研究。阻断站外请求，未连接真实模型。用 `pdfinfo`、`pdftoppm` 和文本提取检查 19 页，浏览器验证 375 像素宽度下的跳转与放大。三种格式的 18 节标题、PDF 目录和新增文档链接均已核对。`npm run ai:check`、`git diff --check` 和 `node --test tests/rulesync.test.mjs`（9 项）通过。

- AI-27 本机 `npm test` 通过 53 项 Python、89 项 Node 和维护检查。`npm run test:distribution` 离线完成全新安装、稳定版快进、ZIP 冲突合并和恢复。`npm run study:release` 通过模板版本检查，仍有历史工作记忆提示。CI 在全新导出上重新验证交接文档，Windows 通过 86 项 Node 测试，macOS 与 Ubuntu 各通过 89 项。
- AI-27 以 `npm run app:candidate` 导出、核验 395 个文件，清单提交 `7da620f` 只指向已审阅的 `379e123`。本机 `packaging/candidates/phase7-379e123/` 保留原包与证据。`npm run app:acceptance -- check` 返回 2，Windows 23/27、Mac 25/27、Docker 27/28。云端与本机产物指纹分列。
- AI-27 用 `c8dce5a` 与本轮真实模板同号快照验证另建副本。离线镜像模拟补丁升版，拦截陈旧预览、清单冲突和损坏备份，回退后 219 个旧文件、2 个同名原件及 8 份合成资料均保持原样。Mac 从 `2d579ba` 和 `aa37f49`、Docker 从 `ca6d32a` 和 `aa37f49` 分别验证取消、接续、回退和带图恢复。

- AI-27 修复前隔离测试重现两条断链。修复后 `node --test tests/rulesync.test.mjs` 通过 9 项，包含交接文档和故意破坏链接的反例。

- AI-26 `npm run app:candidate -- prepare` 按提交导出 395 项，独立核对内容和清单后 `verify` 通过。Mac 安装副本默认练习三轮、摄影、关闭练习和包内 93 项测试通过。Docker ARM64 重新挂载、升级、恢复、双栈逐页取证和真实模型通过，包内后端 167 项通过、1 项跳过。[原生打包 CI](https://github.com/Treasoni/study-system/actions/runs/52259343855) 三平台通过。Windows 按原生包及非管理员账户验证，交叉构建只做逐文件回读。云端 Mac 因机器不足重试后通过，云端 DMG 和 AMD64 镜像另列。运行 `npm run app:acceptance -- check` 验证原生回执与指纹，返回 2，75/82 项通过。原始材料位于本机 `packaging/candidates/phase7-aa37f49/`。
- AI-26 `npm test` 通过 53 项 Python、89 项 Node 和维护检查。四个新增回归覆盖旧清单 ZIP 升级与回滚、保留不兼容本地策略、官方克隆快进和同号未知来源的独立接入。`npm run ai:check`、`git diff --check`、`bash .ai/scripts/audit-secrets.sh --project --strict` 和 `npm run study:release` 通过。[验收配置提交的仓库 CI](https://github.com/Treasoni/study-system/actions/runs/52259343885) 三平台通过，未包含未提交的兼容改动。
- AI-26 `npm run app:build`、`npm run app:test`（206 项通过、1 项限 Windows）、`npm run app:e2e` 七组和 `npm run app:smoke` 通过。独立工作副本预览生成的临时仓库通过 `npm run test:distribution`。本机临时发行镜像用 `c8dce5a` 旧模板重现拒绝新增路径，随后从可信新版 `--adopt` 预览、解决冲突、升级、再次检查和恢复，逐字节核对 219 个旧文件。保留个人配置、工作区、运行记录、角色修改和同名自建文件。

- AI-25 `npm run app:build` 通过，保留依赖指令及大文件提示。`npm run app:test` 通过 206 项，1 项 Windows 专用跳过。`npm run app:e2e` 七组、`node apps/web/writing-e2e.mjs --recovery`、`npm run app:smoke` 通过。临时桌面包另测七条时刻用例，正确的空格与表格写法通过，空格、制表符、粗体和表格中的错误时刻会被拦截。`npm test` 通过 49 项 Python、89 项 Node 与仓库维护检查。`npm run ai:check`、`git diff --check` 和 `bash .ai/scripts/audit-secrets.sh --project --strict` 通过。
- AI-25 在 macOS ARM64 临时安装副本和 MLX Qwen2.5-1.5B-Instruct-4bit 上复验。青禾站默认练习三轮含冷启动，另有关闭练习与摄影对照。各 4 次调用，全程未手改，确认保存并重启核对记录和磁盘。样稿为 362 和 345 个非空白字符，保留十五分钟、08:15 待核实、确认前不得补写，以及曝光时间与构图不变、曝光时间不同不能直接比较的限制。
- AI-25 Docker Linux ARM64 旧包在同一双栈网络下复现正文读取失败。仅替换传输模块后，旧任务普通重试再单页授权即可恢复。工作树开发镜像经直接网址和真实 SearXNG 站点查询分别读到 2,191 个字符，均含 GET、POST 和 S1。GitHub 取回 2,400 个字符，换页仍停下等待授权，重建后回读一致。上游曾返回 403，重启搜索容器一次后恢复。取证测试使用候选上限 1，未向模型发送网页。镜像实测后另修正写作中相邻时刻的分隔，取证代码未变。

- AI-23 用 `npm run app:candidate -- prepare --ref ca6d32a` 导出 394 个文件，逐一比对 386 个 Git 文件和 8 份公共模板，清单 SHA-256 为 `455b9a90ee874f6126f54fb9834896c3df38cabf4a92b109074078d18907cdf3`。`verify` 与 `build` 通过。[原生 CI](https://github.com/Treasoni/study-system/actions/runs/52104398345) 三端通过，另验证本机 DMG 和 ARM64 镜像。Windows 196 项应用测试通过，Linux 与 macOS 各 195 项通过，1 项 Windows 专用跳过。七组浏览器流程通过。仓库校验发现旧报告相对链接在隔离副本中失效，改为指向历史提交，9 项 Rulesync 测试通过。
- AI-23 重新导出 1971083，394 份文件的内容与执行权限和 ca6d32a 一致。[仓库复查](https://github.com/Treasoni/study-system/actions/runs/52105194394)三端全通过。本机 `npm test` 通过 49 项 Python、89 项 Node 和维护检查。`npm run ai:check`、`git diff --check` 与 `bash .ai/scripts/audit-secrets.sh --project --strict` 通过。逐包核对下载摘要、源码和两份容器压缩包，验收目录按 `SHA256SUMS` 完整复核。
- AI-23 真实 Qwen2.5-1.5B 在 Mac 安装副本和 ARM64 容器关闭练习时生成 361 字符样稿、两章与复核，保存重开一致。Mac 默认练习三次复核重复被拦截，独立串行和冷启动均引入十分钟假设。摄影样稿错误理解曝光条件，复核漏检。2.1 版更新建议与无版本保留、确认写回、重启和恢复通过。
- AI-23 Mac 搜索原词上游不可用。限定官方文档和 GitHub 的检索经单页授权分别读到 2,191 和 2,400 个字符，指定文档的模型回答含 GET、POST 和正确的 S1。容器返回官方候选，双栈代理环境正文为 0。`npm run app:acceptance -- inspect` 检查 5 份构建，`check` 对三份指定包返回 2，Windows 23/27、Mac 25/27、Docker ARM64 27/28。

- AI-24 在 macOS ARM64 开发环境、独立临时库与 MLX LM 0.32.2 的 Qwen2.5-1.5B-Instruct-4bit 上复测[原案例](https://github.com/Treasoni/study-system/blob/0d7671e3de63aff69cb59ea61e7782290bde7fad/docs/phase7-acceptance/evidence/provider-report.md)。青禾站材料全自动生成 361 个非空白字符的样稿、采样间隔与核实缺项两章及复核，保留 08:15 待核实和确认前不得补写的限制。开关练习各调用 4 次，均在确认保存后重启核对一致。追加含固定支架和相同曝光条件的摄影对照材料，默认设置生成 388 个非空白字符的样稿并保存重开。回顾与第二章局部重复，已用真实输出复核界面提示的定位。
- AI-24 模型对未注明版本的依据返回待核实，保留原稿。提供含 2.1 版的规范后，模型仅建议将三十分钟改成十五分钟，引用 S1。两次各调用一次。确认后写回，重开和历史恢复均通过。
- AI-24 从本机 SearXNG 以 `site:docs.searxng.org search API format json` 检索到公开文档，读取 2,191 个字符并复核重启记录。原词 `SearXNG` 最后复测时上游限流，应用提示暂不可用、没有归档摘要。单独回放已知候选网址并走真实网页读取，逐页授权解析后从过短的首页切换至项目公开仓库，取得 2,400 个字符并在重启后比对通过。此回放仅验证网页取证与恢复。
- AI-24 `npm run app:build`、`npm run app:test`（195 项通过，1 项 Windows 专用跳过）、`npm run app:e2e`、`node apps/web/writing-e2e.mjs --recovery` 和 `npm run app:smoke` 通过。增加局部重复提示后重跑构建、应用测试、两条写作界面流程与桌面自检。`npm test` 通过 49 项 Python、89 项 Node 与仓库维护检查。

- AI-23 [原生候选 CI](https://github.com/Treasoni/study-system/actions/runs/52097433886) 与[仓库 CI](https://github.com/Treasoni/study-system/actions/runs/52097433787) 三端共 6 项通过。对照构建回执逐文件核验，`npm run app:acceptance -- check` 返回 2。Windows 23/27、macOS 25/27、Docker ARM64 27/28，合计 75/82。余下 7 项为桌面签名两项、真机提交与接续三项、Windows 真实服务两项。试用人数单列为 0。未创建 Release。

- AI-23 分支 `0848b31` 本机 `npm test` 通过 49 项 Python、89 项 Node 及维护检查。`npm run test:distribution` 验证独立安装、升级、合并和备份恢复。Windows 原生 CI 在独立非管理员账户下核验安装包摘要、静默安装、用户注册表、开始菜单与中文路径启动，安装版九项操作通过。另验文件占用和释放重试。`npm run ai:check`、`git diff --check`、`bash .ai/scripts/audit-secrets.sh --project --strict` 与本机验收目录 84 个文件的 SHA-256 校验通过。

- AI-23 用 `cmp` 核对仓库与本机的 `acceptance.json` 和空白试用表，逐项记录一致。用仓库记录复跑 `npm run app:acceptance -- check`，对照原始结果核对各平台指纹及待验项。
- AI-23 以 `npm run app:candidate -- prepare --ref 9636141 --out <新目录>` 导出并核对 393 个文件。`verify`、`build` 与 `npm run app:acceptance -- inspect` 使用同一清单摘要。Windows x64、macOS ARM64、Docker Linux ARM64 和 AMD64 均有原生回执。AMD64 另行核对，逐项记录只计 ARM64 容器。
- AI-23 `npm run app:test` 在 Windows 全部 180 项通过，macOS 和 Linux 各通过 179 项，仅跳过 Windows 占用用例。`npm run app:e2e` 通过七组浏览器验证。原生包均核对九项操作，macOS 安装窗口另做交互验证、版本切换和带图恢复。三端均从 `2d579ba` 验证接续、取消、回退、恢复新增笔记和附件。Windows 复跑三轮中断场景，ARM64 容器八轮共 16 项通过。
- AI-23 macOS 与 ARM64 容器用本机 Qwen2.5 和合成讲义得到带来源的正确短答。安装版样稿和更新建议未通过内容检查，修订后验证保存重开与历史恢复。两处 SearXNG 测试各有 5 个候选，目标域名解析到保留地址，网页取证停在 `PAGE_FAILED`，没有把搜索摘要计为正文。

- AI-23 早期预览的 `npm run app:build`、`npm run app:test`、`npm run app:e2e`、`npm run app:smoke` 和 `npm run app:pack:mac` 通过。179 项应用测试通过 178 项，Windows 文件占用测试在 macOS 跳过。七组浏览器验收含窄屏、独立会话、断线重试、同名库与已改示例保护。按导出清单在临时目录离线重装、构建和应用测试结果一致。
- AI-23 由阶段 6 提交 `2d579ba` 在临时中文目录生成草稿、笔记和图片，退出后重开旧版，切到新版续写并保存。分别备份两版数据，用旧版打开还原的升级前副本，核对正文、图片和草稿，再由新版副本读回新增笔记。三处进程中断测试核对替换前、替换后及批处理记账前的原件、草稿、备份和未知结果。恢复中断保护用临时目录模拟，未做物理断电。
- AI-23 `npm run app:candidate` 的工作树预览共 392 个文件，逐文件校验后生成 macOS ARM64 DMG、Windows x64 安装程序和 Linux ARM64 Docker 镜像。`npm run app:acceptance -- inspect` 与逐包校验通过。macOS 临时安装及容器重载后均从接口走通九项离线操作。Docker 还核验重建、挂载、并发接续、内网搜索配置和新卷恢复。Windows 完成解包回读。预览来源与待验项使正式检查按预期返回 2。
- AI-23 `npm test` 通过 49 项 Python、88 项 Node 和维护检查。`npm run ai:check`、环境模板、敏感信息扫描、`git diff --check` 和 `npm run app:docker -- --check` 通过。按导出清单建立的临时仓库执行 `npm run test:distribution` 通过安装、升级、合并和备份恢复。

- AI-22 `npm run app:build`、`npm run app:test` 通过，171 项应用测试通过。用阶段 5 提交 `954c608` 生成第 10 版数据，升级为第 11 版后核对笔记、历史、研究、改稿、写作及偏好，完整性与外键检查通过。两台设备以不同请求编号同时继续同一写作版本只触发一次生成，过期批准被拒绝。
- AI-22 `npm run app:e2e` 六组通过。用隔离的手机视口及电脑浏览器会话验证已提交但回包丢失后的重试、手机关页、电脑接续、服务重启、手机逐章审阅、旧版本拦截、设备撤销和重新登录。另验收查看进度后放弃切换，未保存的编辑仍保留。
- AI-22 `npm run app:smoke`、`npm run app:pack:mac` 通过。macOS ARM64 本地临时签名开发包可启动，已核对菜单切换、错误地址、协议不兼容及两侧数据隔离。临时证书与本机 HTTPS 反向代理实测自部署入口、登录和建库读回通过。
- AI-22 `npm run app:docker -- --check`、`npm run app:docker`、`npm run app:docker -- --search` 通过。在临时 Linux ARM64 环境分别运行普通和含搜索的 Compose 项目，每组两次重建，核对会话、笔记、任务和检查点保留，双端同时继续只执行一次。另验收只读卷、卸载及重挂载，应用测试还覆盖了权限丢失与恢复、同路径更换目录。测试容器、卷与临时虚拟机已清理。
- AI-22 在导出清单生成的临时目录离线执行 `npm run app:setup`、构建和 171 项应用测试通过。`npm test` 首次检查发现环境变量模板缺项，补齐 `.env.example` 后重跑，48 项 Python、86 项 Node 及维护检查全部通过。`npm run ai:check` 和 `git diff --check` 通过。临时仓库的 `npm run test:distribution` 通过公开快照、安装、升级和恢复验证。

- AI-21 `npm run app:build` 和 `npm run app:test` 通过，157 项应用测试全部通过。用阶段 4 提交 `fc2ed15` 的旧服务生成第 9 版数据，升级后核对单篇改稿、写作草稿、偏好、研究、知识库和历史，数据库完整性及外键检查通过。另在导出清单生成的临时目录离线安装、构建并复跑 157 项测试。
- AI-21 `npm run app:e2e` 五组通过。四篇变两篇样例在应用确认前原库无改动，预览列出两篇归档和六处链接修复，重开后恢复字节一致。另验收同名和失效附件、显式跳过、跨库引用与 PDF 页码、并发确认、暂停后重开、只重试失败项、归档后追加批注阻止恢复、窄屏目录去重及写作后单独收录。
- AI-21 `npm run app:smoke` 和 `npm run app:pack:mac` 通过，macOS ARM64 临时签名开发包已启动自检。`npm test` 的 48 项 Python 和 86 项 Node 测试及维护检查通过。在临时测试仓库执行 `npm run test:distribution`，公开快照安装、升级、ZIP 合并和备份恢复通过。项目配置、导出清单、差异空白和凭据检查通过。

- AI-20 `npm run app:build`、`npm run app:test` 通过，128 项应用测试全部通过。另按导出清单在临时目录离线运行 `npm run app:setup`、构建和全套应用测试。用阶段 3 提交 `7e5b90f` 的服务生成第 8 版数据，用新服务升级到第 9 版，确认写作草稿、个人写法、研究、原件和历史保留，外键及完整性检查通过。
- AI-20 `npm run app:e2e` 四组浏览器验收通过。同一篇含命令、批注、两张图片和代码块的 CRLF 测试稿完成重排与取消、选区手动核查、模拟模型建议、差异与阅读预览、下载、写回及重开恢复。390 像素下外部追加批注后旧确认被拦截，另存保留原件。应用测试另覆盖备份失败、备份期间依据及附件变化、复杂列表层级、强制中断和迟到响应。
- AI-20 `npm run app:smoke` 和 `npm run app:pack:mac` 通过，macOS ARM64 临时签名开发包已在隔离目录验证写回与恢复。`npm test` 的 48 项 Python、86 项 Node 测试及维护检查通过。`npm run ai:check`、导出清单、项目凭据检查和 `git diff --check` 通过。

- AI-19 按导出清单在临时目录离线运行 `npm run app:setup`、`npm run app:build`、`npm run app:test`，89 项应用测试通过。覆盖数据库第 7 版升级到第 8 版、按原序取段、跨库隔离、偏好版本与停用、授权失效、逐段引文、单篇调用预算、第二章中断续写、重写失败保留原稿、保存重试及清理记录。Vite 构建仍提示大文件和依赖模块指令。
- AI-19 `npm run app:e2e` 三组浏览器验收通过。写作使用本机 HTTP 模拟服务，验证无密钥选段、下载与重开、写法预览、改样稿、逐章确认、刷新续写、自测和 390 像素宽度保存。检查 4 次模型请求均未带未选片段。另用临时库核对跨窗口更改审阅方式会拦截旧授权，以及启用习惯建议后连续三次选择与本人确认。
- AI-19 `npm run app:smoke`、`npm run app:pack:mac` 通过，macOS ARM64 本机临时签名包通过隔离自检。`npm test` 的 48 项 Python、86 项 Node 测试及维护检查通过。导出清单、项目凭据检查和差异空白检查通过。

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

AI-28 使用桌面宽度的本机网页截图，未模拟系统原生对话框。教学中的 AI、联网与跨设备步骤基于现有实现和验收记录。真实手机和新人试用仍待验证。

AI-27 实体手机三项、Windows 真实模型和搜索、两个桌面可信签名及 Mac 公证待补。未开展五人试用。Docker 限定站点检索成功 2/3 次，模型有局部重复。旧安装升级仅使用隔离镜像和合成数据。

AI-26 仍缺 Windows 真实模型与搜索、三个实体手机场景和两个桌面可信签名，另需 Mac 公证、系统隐私弹窗、Windows 人工向导及新人试用。Docker 限站检索三次无候选，直接读官网和 GitHub 搜索正文成功。模板发行暂用本地镜像模拟递增版本，正式附件联调待办。版本检查提示开发仓库历史含旧工作记忆，公开源码请使用核对过的独立导出。

AI-25 数值、时刻和比较条件检查只能识别一部分明确冲突，无法判断所有推理。短选段和小模型仍可能出现重复表述、过短或无效的 JSON，成稿需要人工审阅。双栈重试依赖可用的 IPv4 出口。暂无本轮 Windows、AMD64、真人或签名验收。

AI-24 极短材料及部分摄影输入仍可能触发小模型格式错误。校验可拒绝错误结构，无法判定所有释义和推理是否准确。页面读取仍取决于上游可用性和网络条件。此次开发实测不改变 AI-23 对原候选包的计数。

AI-23 候选 ca6d32a 的默认练习、摄影样稿事实一致性和容器双栈正文取证未通过。另缺可信签名与公证、真实手机、Windows 真实模型和搜索、干净 Mac 隐私提示、Windows 人工安装向导及五人试用。

AI-22 使用测试库、模拟模型和移动端浏览器视口。已检查 SearXNG 内网服务、JSON 输出配置和请求边界，未进行真实联网搜索。尚未验证 Windows、真实手机、Linux x86-64 和正式域名代理。构建保留既有大文件与依赖模块指令提示。

AI-21 采用测试库和模拟模型验收。批量目标用于引导逐篇核对，已有草稿不自动重新研究。语义冲突、未识别的旧项目布局和依赖项失败后的链接需人工复查。尚未验证大型真实库、Windows、干净 Mac 和真实触屏。构建仍提示大文件与依赖模块指令。

AI-20 使用本机模拟模型与虚构材料。个人经历识别、来源能否支持修改及未定位的附件仍需人工复核。复杂列表和含特殊语法的段落保守处理。未验证真实服务计费和语义质量、Windows 原生、干净 Mac 及真实触屏。构建仍有资源大小和第三方模块指令提示。

AI-19 写作验证使用模拟服务和示例材料。尚未以真实模型核对长文质量、引用语义、实际计费与模型上下文限制。桌面自检覆盖本机导出响应，保存对话框与系统文件权限需手测。当前任务数据保存在应用实例中，命令行运行记录和远程实例不互通。

AI-18 当前网络对示例网站及部分预设服务域名返回保留地址，应用已拒绝读取。真实网页、云端模型、自定义 HTTPS 服务与搜索源验收尚缺。小模型可能持续漏标来源，可通过「手动核对引用」修正。系统钥匙串与 Windows 凭据存储尚未实测。

AI-17 在本机开发环境测试，未连接私人笔记库。Windows 运行、正式签名、干净机器与真实触屏验收未执行。首次启动或换机请先用示例库核对工作环境。

AI-16 的 Windows 本机启动、干净机器安装及 Docker 真实模型调用仍缺证据。试装包只包含示例所需的代码，完整工作流与 Python 环境的打包成本尚不清楚。

本地生成验证没有阻塞。真实客户端授权、跨机器协作和退役资源清理见[问题记录](issues.md)。

## 下一步

AI-28 试用时将图文教程一并交给新人，记录首次打开、找到草稿、区分另存与写回时遇到的问题。若按钮或流程发生变化，同步更新截图和文字。

AI-27 按[新报告](../phase7-acceptance/379e123/README.md)补齐真机、签名、手工安装和试用记录，待真实稳定版附件可用时复验旧安装下载与接入。变更签名、构建或版本后重新核对对应包的指纹与证据。

AI-26 安排真实服务、设备、发行身份及五人试用，另查不同上游的限站检索可用性。正式模板请从独立导出制作新的稳定版附件，按旧版本实际来源试装。任何换包、签名或源码更改都要重新核对指纹，不复用旧回执。

AI-25 下次候选从已审阅提交重新导出，按新包指纹重测三轮默认练习、摄影对照和 Docker 真实取证。开发证据在本机 `packaging/candidates/ai25-dev/`，不得沿用为新候选的验收回执。

AI-24 已在 ca6d32a 候选包复测。开发环境开启练习时的成功结果未在安装副本复现，详见 AI-23。

AI-23 用三组练习回放和摄影对照材料核对关键数字、前提与复核结果。在可用双栈网络验证真实网页正文和引用，保持网络校验。按[交付说明](../phase7.md)补齐七项待验与五人试用，签名或换包后按新指纹验收。

AI-22 按[部署说明](../phase6.md)用独立测试库复测真实手机与 Windows 桌面切换、正式 HTTPS 域名和 Linux x86-64 容器。进入阶段 7 前核对发布范围与试用条件。

AI-21 在获准的库副本上核验同名图片、大型目录、异常断电及 Windows 文件占用，并观察新用户是否能独立区分另存和减少篇数。后续阶段按方案接入自部署和多设备。

AI-20 在获准使用的测试库副本上核验真实模型对过时命令、个人排错记录、同名图片和混合 Markdown 的处理。观察新用户能否独立完成预览、辨认冲突和恢复，再在 Windows 与干净 Mac 复测。

AI-19 用获准的真实模型与公开讲义对比两种开头、核对事实和逐段引文，观察新人首次从自己的讲义保存、重开与续写。再核验 Windows、干净 Mac 和触屏设备。跨设备与正式安装沿用后续阶段计划。

AI-18 在能正常解析公开地址的网络下，用已授权的测试服务逐项核验生成、内置搜索、Brave、SearXNG、指定网页与混合任务，补测可稳定标注来源的模型。按[资料研究复验说明](../phase2.md)核对发送范围、次数和回答与原文的对应关系。

AI-17 在 Windows 开发机和干净环境复测[阶段 1 工作台](../phase1.md)，重点检查原生目录选择、中文路径、文件占用、应用退出与任务恢复。

AI-16 先用 `.github/workflows/phase0.yml` 在获准的独立快照补齐原生 Windows 离线验收，再在干净电脑复测真实模型及恢复。保留平台差异、冷启动和失败记录，补测后再评估后续排期。

在 Obsidian 中手动打开专用 test-vault 后运行 `npm run obsidian:test` 并人工看图。核验三平台 CI 和准备公开的文件清单后再决定发布。开发仓库保留私人历史，禁止直接公开。

AI-07 可先对指定的小型测试库运行 scan 和 plan，复核目录和引用后再批量处理。留意插件专用语法、历史路径和人工复核清单。

AI-06 的发布前置见[分发指南](../distribution.md)。整理实际笔记时，按问题抽查分组误报和同义改写漏检，优先补充个人同义词，再判断是否需要语义检索。

AI-05 可在用户指定的 Obsidian 测试库试写一篇笔记，对照样稿复核重点与深度，查看阅读视图截图并记录静态检查遗漏的语法。

审阅[架构](architecture.md)和变更。已打开的客户端重新加载项目后，确认技能和角色可用。在其他旧工作副本按[升级说明](../../README.md)核对已退役技能的归属。下一项开发任务从[任务表](tasks.md)登记开始。
