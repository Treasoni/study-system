# 系统架构

## 交付与恢复

[阶段 7](../phase7.md)的入门指南沿用建库、笔记和模型连接接口。桌面原生菜单在本机服务正常退出后才执行备份或恢复。离线工具按清单核对文件和 SQLite 完整性，恢复时重新登记独立库目录身份，撤销外接授权并清空设备会话。服务器把副本放进新项目的数据卷，旧卷留存。

公开源码和候选包共用 `src/export.py` 的导出清单。候选构建先比对独立审阅的清单摘要和全部文件，再在临时目录构建。工作树预览、跨平台解包和原生运行分别记账。`src/acceptance.mjs` 将平台记录绑定到快照和产物摘要，缺少原生验证或复核记录时不能通过正式检查。

## 单用户服务器与设备

[阶段 6](../phase6.md)提供独立的 `apps/server/self-host.ts`。Compose 在容器内监听服务，宿主端口只映射到回环地址。远端通过保留 Host 的 HTTPS 反向代理访问。协议 1 的 `/api/v1/handshake` 返回模式、实例、协议和当前登录状态。桌面端以单独的沙盒窗口和会话分区打开服务器页面。地址输入窗只负责选择目标。浏览器不会收到本机文件选择器或凭据存储的权限。

SQLite 第 11 版增加所有者验证值和设备会话。登录从部署密钥文件校验密码，会话只存令牌摘要。服务端验证请求来源和实例，设备撤销后中断事件流。进度页按库聚合最近 60 条写作、资料研究、改稿与批量管理摘要，原模块负责正文和版本化操作。容器的 `/data` 保留数据库、独立库与备份。外接库需同时符合本次部署挂载和入库时登记的目录身份。

`packaging/server/` 定义构建清单与可选搜索服务。启用后服务器提供固定搜索配置，原连接记录保留，搜索沿用逐次授权，公开网页抓取仍走独立的公网校验。服务器不使用桌面凭据存储，用户填写的服务密钥仅保留至本次服务进程结束。

## 本机应用

[阶段 1 工作台](../phase1.md)在 `apps/` 下使用独立锁文件。桌面通过 Electron 启动单独的 Node 进程，浏览器模式直接启动同一个 Fastify 服务。两者加载同一份 React 页面，使用 CodeMirror 6 编辑原文，markdown-it 和 DOMPurify 处理预览，Mermaid 按需生成图片。接口版本和数据类型定义在 `packages/contracts/`。

服务只监听回环地址，启动凭证单次兑换会话。原生选择器或启动参数限定可连接目录，网页只持服务签发的标识。`packages/storage/libraries.ts` 核验真实路径、目录身份和写权限，保存前按原件摘要检查版本，复用 `src/publishing/atomic.mjs` 建立备份、替换并回读。SQLite 保存实例、最近阅读位置、库、文件标识和历史引用，Markdown 文件始终是正文来源。

`apps/server/database.ts` 独占本地数据库，按版本迁移。`jobs.ts` 持久化示例任务、事件、请求键与检查点，按序调度独立的 `apps/worker/worker.ts`。重启复用原任务编号，SSE 依事件序号续传。

### 资料研究

[阶段 2](../phase2.md)的桌面与网页在同一工作台使用 `/api/v1/providers`、`/api/v1/providers/test` 和 `/api/v1/research`。连接与任务的类型见 `packages/contracts/research.ts`。数据库第 6、7 版依次加入连接表、研究记录和幂等请求表。服务端的 `research.ts` 同时运行至多两项研究，界面按记录版本轮询。每次请求前持久化用量和待执行步骤，完成后移除该步输入。断点恢复需要用户操作，已成功的步骤不会重复调用。

`materials.ts` 在授权的库、文件夹或文件中先过滤再匹配。PDF 通过独立线程读取。证据保存来源编号、标题、位置、原文片段、版本摘要和时间。材料变化会阻止继续使用旧证据。`providers.ts` 将模型、搜索、页面读取拆开，`transport.ts` 逐跳检查并固定解析出的地址。搜索只使用公开检索词，生成只传问题、带编号的摘录和格式要求。未通过引用检查的回复单独作为草稿保留。

搜索步骤保存用户授权的候选页数量。未声明时上限为 1，最多为 5。后续页面由服务端从候选列表选取，读取失败时保留当前进度。只有 HTTPS 域名的系统解析全部落在 `198.18.0.0/15` 时，才提供单页加密 DNS 重试。研究任务的重试权限绑定失败网址和任务版本，只在当次运行的内存中使用。解析器独立于模型、搜索服务和目标站点，返回的别名链和所有 IPv4 地址通过检查后才连接原站。

`connections.ts` 仅把连接信息、密钥状态和配置标识返回页面。桌面通过私有 IPC 调用操作系统加密能力，不能加密时只在服务进程内保存密钥。连接身份绑定服务类型、端点和型号，密钥更新不改变身份，目标变化会阻止旧授权继续。

### 智能写作和个人写法

[阶段 3](../phase3.md)使用数据库第 8 版。`apps/server/writing.ts` 管理 `/api/v1/writing`，保存状态、摘要、事件和幂等回执。同一实例同时生成一篇。研究编号、所属库和版本必须匹配。暂存后的快照只保存所选原文，草稿界面可从同一版本的研究加载其他候选段落。草稿独立于研究清理。模型调用前后检查连接标识与所选库内原文版本。暂停或取消会中止请求，重启后用户主动继续。

`composition.ts` 从已授权字段组装提示，用 markdown-it 检查每段、列表项和表格行的引用，按锁定的大纲检验章节顺序，单独生成复核意见与练习，再在本机合成 Markdown。本地模型生成短单段笔记时，可为整组回答明确指定唯一来源，再逐段校验。手动修改沿用逐段显式引用。重写仅发送当前目标的旧稿和相应步骤所需材料。通过检查前原稿保持可用。输出经版本化下载接口导出，或由 `Libraries.createNote` 确认后新建。

`preferences.ts` 保存有限选项、作用范围、版本和可选的候选记录。写作任务只引用规则版本并保存本篇覆盖。规则修改不自动影响旧任务，停用、移出范围和删除会在继续调用前重新检查。断开目录前检查影响清单版本。断开后只能通过留存清单查看汇总和确认清理，原文件继续受目录权限限制。

### 单篇笔记工作台

[阶段 4](../phase4.md)使用数据库第 9 版。编辑器把选区换算为原文件的 UTF-16 偏移，保留原有换行。网页通过 `/api/v1/edits` 创建和查询任务。服务端将库、笔记、原件版本和范围绑定在一起，按任务版本保存原稿、操作方案、证据、草稿和回执。记录可在原笔记上重开，也可在断开外接目录后单独清理。

`apps/server/edit-engine.ts` 根据 Markdown 结构定位原文片段。整理只接受完整的段落顺序，更新逐项保存结论、依据和适用版本，美化仅应用本机规则。`edit-advice.ts` 只向已确认的模型发送可调整片段、选中依据、要求与写法。模型给出的修改和保留建议需逐项匹配已选来源和适用版本或发布日期，经本机验证后才进入草稿。服务端按版本生成预览和下载，写回前从原稿与操作方案再次计算结果。

`apps/shared/references.ts` 为阅读预览与存储共用的引用解析器。写回或同目录另存时，存储层重新定位附件和链接，并将可核验的文件与所选库内依据列为写入依赖。复用 `src/publishing/atomic.mjs` 完成写入前检查。恢复同时核对写回版本、历史备份和原稿。未完成的写入请求保留标记，重启不自动重放。

### 知识库管理

[阶段 5](../phase5.md)使用数据库第 10 版。网页和桌面共用 `/api/v1/management`。服务端按来源库和目标库核对权限，用服务端签发的文件标识解析路径。数据库保存任务版本、输入清单、预览、每次尝试、写入回执和请求编号。页面只能提交操作与选择，不能提供写入正文、绝对路径或回执。断开任一关联库会撤销访问。

`apps/server/management.ts` 分开发起、执行、暂停、继续和重试。普通任务每次处理一项，写入前先记下进行中的条目，完成后持久化结果。重启后等待主动继续，未能确认写入结果的条目只提示人工核实。批量更新复用 `editing.ts` 中的版本、依据和附件核验及备份流程。目录收录由 `catalog.ts` 按阅读器的同库链接规则判断，排除代码和注释，生成相对链接后再解析核验。

`importing.ts` 复用 `src/migration/notes.mjs` 的属性整理和引用处理，按所选清单和附件版本生成副本。普通整合由 `merging.ts` 按组整理来源、标出异同并另存。选择减少篇数时，`packages/storage/merging.ts` 复用 `src/knowledge/links.mjs` 和 `archive.mjs`，将所有组的受影响链接、原件、归档及版本校验放在同一份计划中。库外归档与数据库审阅摘要互相核对，恢复需独立预览和确认。

## 独立图形应用试验

[阶段 0](../phase0.md) 的桌面窗口和浏览器共用 `apps/phase0/web/`。服务入口 `server.mjs` 只接受预设操作和当前任务版本。桌面端嵌入 Electron，通过本机临时端口加载页面。Docker 使用同一 HTTP 服务，在独立卷中保存状态。试验先用 Node 内置 HTTP、SQLite 和原生网页验证最短路径。

`sample.mjs` 定义公开示例与核查材料，`model.mjs` 只把练习句和材料发送到执行端配置的模型。未配置模型时显示离线演示。模型没有写文件、确定目标或批准操作的接口。`library.mjs` 使用单一测试目录，SQLite 独占写入，任务版本约束预览确认。用户看到的正文取自 Markdown，插图取自随包示例。

命令行与应用共用 `src/publishing/atomic.mjs`。应用在写入前保存操作意图，校验原稿、附件与备份，再同目录替换文件，按实际摘要在 SQLite 事务中记录回执和最终状态。若中断时文件已变且回执未知，转入人工核对，不自动重放。

桌面和 Docker 分别通过 `packaging/desktop/` 和 `packaging/docker/` 构建，只复制明确列出的文件。试验路径没有加载整套工作流、个人配置、Python 采集器或 Markdown 质量检查器。原方案的通用应用层和完整工具打包仍需单独验证。

## 配置生成

`rulesync.jsonc` 指向 `.ai/`。运行 `npm run ai:sync` 时，脚本检查可移植性，更新技能索引和工作流路由，然后调用项目锁定的 Rulesync。入口的正文只有一份，客户端生成物不参与反向同步。

| 公共源 | Codex | Claude Code |
| --- | --- | --- |
| `.ai/rules/00-project.md` | `AGENTS.md` | `CLAUDE.md` |
| `.ai/skills/<name>/` | `.agents/skills/` | `.claude/skills/` |
| `.ai/subagents/<name>.md` | `.codex/agents/*.toml` | `.claude/agents/*.md` |
| `.ai/hooks.jsonc` | `.codex/hooks.json` | `.claude/settings.json` |
| `.ai/mcp.jsonc` | `.codex/config.toml`（有服务时） | `.mcp.json` |

仅两个生成入口随 Git 提交。角色展示与工具参数写在对应客户端的前置元数据中。两端直接读取详细指南，共用 Python Hook 脚本。SessionStart 读取经验库，Codex Stop 只报告 Git 状态。两个客户端各自的 Hook 锁文件用于区分 Rulesync 和本地配置。

## 技能与模板

Rulesync 仅加载 [9 个项目技能](../../.ai/guides/common/skill-invocation.md)。新主题启动与恢复由 research-planner 接收，经验审计和修复由 digest 按需加载。研究工具盘点由指南提供，索引和提交前检查分别使用 `.ai/scripts/sync-skill-registry.py`、`.ai/scripts/audit-secrets.sh`。

`tools/agent-templates/` 存放可导出到其他项目的模板。状态、缓存和技能索引安装器共用 [profiles](../../tools/agent-templates/profiles/README.md) 的 12 份布局。只有显式导出时才在目标项目附带快照。当前仓库依然只生成 Codex 和 Claude Code 两端。

## 工作流与状态

1. 入口根据 `.ai/workflows/*/routing.yaml` 生成的[路由表](../../.ai/guides/workflow-routing.md)选择 planner。
2. workflow-orchestrator 读取工作流模板，创建或恢复命名运行。每个运行写入 `<workspace>/workflow-runs/<run-id>.workflow.md`。
3. 主 Agent 使用 `npm run workflow:state` 管理开始、自动审阅、用户确认、完成、阻塞、恢复、跳过与模式切换。写作角色返回产物和待确认项，主 Agent 管理清单。运行旧记录时按 workflow_id 查找当前定义，保留 created_from 的历史值。
4. 新主题按确认的模式完成收集、大纲、逐章写作与组装，随性模式可跳过大纲和逐章写作。发布和 MOC 同步均需确认。

`src/workflow/guard.py` 将项目标识与命名运行关联。锁文件在 `workflow-runs/.locks/` 中，以统一的项目名称定位。Windows 使用 msvcrt，Unix 使用 fcntl。关联迁移写入、带状态的发布与阶段变更共用项目锁。`src/workflow/state.py` 处理确认、恢复和审计记录，通过校验后原子替换状态。旧 Shell 脚本转发给同一入口。

旧导入的 `migrate` 模式复用这套状态机。`src/migration/` 管理私有目录中的计划、逐文件写入记录和静态验证报告。P2 绑定清单和路径映射，P3 及后续阶段复验结果。文件恢复和工作流确认分别记录，复用步骤见[迁移指南](../../.ai/guides/migration.md)。

## 笔记质量与知识复用

`src/workflow` 读取状态文件所在工作区的产物，新版 review 与 confirm 分别记录自动审阅及用户确认的摘要，complete 再次核对。`src/quality` 为新建、导入、更新和发布共用的静态检查器，支持在测试库内调用 Obsidian CLI 截图。`src/markdown` 供迁移和发布共用，识别本地引用并跳过代码示例。`src/publishing` 默认预览，审阅码绑定正文、目标、附件和引用。正式写入前可用 --baseline 对照编辑前副本。覆盖前自动备份并核验原文，校验附件后写入正文。用户意愿和语义验收仍由主 Agent 负责。

新运行的 `review_mode` 独立于写作或导入模式。自动模式累计 auto_reviewed_phases 并读取 reviewed.md，逐步模式和旧运行采用 confirmed_phases 和 confirmed.md。学习 P6 外发只接受真实确认，P5/P7 仍需交付回执。

新 v2 状态用 `review_contract: 1` 启用章节摘要、批次清单和交付复查。`src/workflow/batch.mjs` 将 CSV、计划动作和分阶段结果按 ID 对齐。`src/publishing/receipt.mjs` 将实际文件与获批审阅码关联，明确保留工作区时只核对成稿。历史运行沿用原产物要求。

`delivery_contract: 1` 同时固定大纲和样稿。`src/publishing/delivery.mjs` 将批次输出关联到唯一交付决策，批量 P5 和学习 P7 在工作流锁内重查前置产物，成功写入后分别保留回执。大纲模式的 P5、P6 允许在阻塞状态逐章复核，只有 resume 才能解除阻塞。迁移通过解析后的渲染引用复查文件去向，旧项目仅提升成稿实际引用的附件。

`src/knowledge` 使用 Python SQLite FTS5，按段落建立标题、标签、正文和中文单字与双字索引。无正文的标题也可检索，围栏代码标识符用独立 FTS 表并按需启用。`src/research` 优先使用原始文档和 GitHub 内容接口，HTML 走 Trafilatura 与结构提取，动态页面复用 Crawl4AI。数据仅写入项目本地缓存和用户工作区。参见[产物约定](../../.ai/guides/note-quality.md)。

## 整合与个人安装

旧笔记导入保留 standard 兼容，新运行默认 normalize，在 P0 选择 consolidate 可按问题整合。每个候选组以来源路径和内容指纹标识。P2 绑定提案和证据，P3 逐组保存映射、草稿、差异及审阅记录，P5 再次核对原件。程序只能识别词项线索和结构问题，主 Agent 逐组核实语义。新学习运行用 learning_review 标记开启独立的 P5 验收，未标记的历史运行保持原契约。

`src/study_paths.py` 统一解析个人路径，供工作流、经验 Hook、审计、检索与采集共用。`study:init` 创建仓库外数据目录并在本机记录初始摘要。`study:update` 只在手动请求时读取正式发布记录。见[分发约定](../distribution.md)。项目进度与个人笔记的阶段进度分别存放，Git 交接不包含个人工作区。

### 文件夹整理

同一个 `consolidate` 运行可先交付工作区稿，再由 [knowledge:organize](../../.ai/guides/consolidation.md#整理文件夹并减少笔记数量) 检查原址写回。P3 的 `sources.json` 记录主笔记、归档来源和标题映射。P5 完成后仍按其审阅摘要核对原文和草稿。旧版独立交付和批量发布约束不变。

`src/knowledge/organize.mjs` 使用现有项目锁，限制主笔记和归档来源所在的目录。`links.mjs` 复用 Markdown 解析器，按整个库生成受影响的反向链接清单，核对主稿目标、标题、块和附件。`archive.mjs` 在库外先保留原件和回执，写回后复查引用，再移出已合并的文件。写入后用独立回执验收和恢复，避免依赖已移出的原件。

## 运行环境与分发

`src/cli.mjs` 和 `src/runtime.mjs` 统一探测 Python 版本、设置 UTF-8 并调用本地 Rulesync。`study:doctor` 在数据盘用临时目录实测文件锁及硬链接，`study:init` 在安装前运行诊断。`src/research/environment.py` 区分 Windows、Unix 虚拟环境路径与 Conda。磁盘使用本机路径，Markdown 引用及计划内的相对文件名使用 `/`。

`study:export` 按允许清单读取已提交版本，交接历史替换为公共模板。生产分发沿用独立公开仓库的历史。Rulesync 的版本升级、扩展和回退策略见[维护者指南](../distribution.md)。

### 模板更新与恢复

`src/updates/releases.py` 从独立发布仓库的已审阅提交生成 ZIP 和清单。客户端只读取正式稳定版，逐项验证附件和标签。`plan.py` 按安装路径隔离预览和官方原文，`merge.py` 比对原版、本地和目标版本。预览编号关联实际候选内容及本地状态。

`cli.py` 提供交互和 JSON 入口。`apply.py` 在安装锁下复查预览、试装、备份并验证结果。合格的官方克隆快进，其他安装按清单写入。恢复按文件复查后续修改。`adopt.py` 将缺少可信原版或配置的旧安装接入独立副本，保留工作区绑定。

## 扩展与验证

- 新增技能需提供 SKILL.md 和 manifest.yaml，角色正文位于 subagents，相邻同名目录保存 manifest.yaml。工作流和 Hook 也须登记。项目策略见[注册表](../../.ai/platform/registry.yaml)。
- `.ai/platform/` 由 manifest-platform 安装，校验器与[可分发模板](../../tools/agent-templates/README.md)一起核验。项目状态脚本有额外的用户确认和模式约束，保留其独立实现。
- 新客户端先在临时目录运行 `npm exec --offline -- rulesync generate --targets antigravity-cli --features rules,skills --output-roots .tmp/extra-client --strict`。Rulesync 53.1.0 已通过 antigravity-cli 的隔离预演，未启用该客户端。该版本无法直接使用 geminicli 目标。核对支持范围、共享路径与工具专用字段，再更新 targets、忽略项和集成测试。
- 运行状态只在工作区维护，项目交接摘要放在 docs/ai，复发错误和经验放在 .learnings。请勿在交接文档中复制私人笔记或完整会话。
