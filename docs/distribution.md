# 安装、升级与发布

## 个人安装

从可信的稳定仓库克隆，保留 main 跟踪 origin/main。在仓库根目录运行 `npm run study:init`。安装要求见 [README](../README.md)，可选采集环境另行安装。初始化不会打开任何 Obsidian 库。

无配置时会在工具目录旁新建 study-data，并创建 Git 忽略的 study.local.json。首次初始化复制原有默认 workspace 中的文件，原件保留。指定过 WORKSPACE_PATH 时继续用该路径，不自动复制。若新目录已有不同版本，检查两份内容后另选空目录。个人经验目录为空时用仓库 .learnings 的内容初始化。不要在共享电脑上复用别人的数据目录。

下面的本地配置展示可选字段。相对路径以仓库为起点。

```json
{
  "dataVersion": 1,
  "dataDir": "../study-data",
  "vault": "../ObsidianVault",
  "preferences": {
    "style": "先给结论，再给一个实例",
    "synonyms": [["连接保活", "心跳", "keepalive"], ["消息代理", "broker"]]
  }
}
```

- 仓库外 `preferences/writing.json` 是私人偏好对象。当前任务的要求优先，然后依次为本地配置 preferences 和 writing.json。同义词用于候选分组，普通搜索保留原有查询含义。
- 显式工作区参数优先，其次为 WORKSPACE_PATH 环境变量、配置中的 workspace、dataDir/workspace。未初始化的开发副本继续读仓库内的 workspace 和 .learnings。使用 `npm run --silent study:paths` 检查，输出可能包含私人信息。
- vault 只作位置建议。仅从用户指定的目录读取笔记，不因配置过路径自动扫描。旧的绝对链接和自定义工作区不会被自动改写。
- 正式库、工作区、偏好及经验需要自行定期备份。外部 cache 可以重建，升级备份不能代替整库备份。外部目录需要客户端拥有相应的读写权限。

## 从旧项目迁入

建议在独立的新安装中执行 `npm run study:migrate -- plan --source "../旧项目" --type legacy-project`。按[迁移指南](../.ai/guides/migration.md)确认后分批写入新目录，核对工作区、旧运行、经验和笔记库副本。不会替换当前使用者的数据或自动启用旧配置。迁移记录位于个人目录的 migrations，升级前备份该目录和另选的迁移目标。不要把私人迁移计划放入 Git。

## 接收更新

```bash
npm run study:update -- --preview
npm run study:update
```

更新器检查 Git 状态，从 origin 选择最高的稳定 vX.Y.Z 标签，忽略预发布标签。目标必须在远端 main 历史中并能从本地快进，包含版本说明和兼容的运行版本。预览只获取 Git 对象并显示摘要，不切换代码。当前没有标签时保持原版本。早于此命令的版本请参阅[兼容说明](../CHANGELOG.md)。

更新器先检查当前客户端配置，在独立克隆安装目标版本，遇到个人扩展同名时停止。切换前备份本地配置、经验、偏好、运行文件和原提交号到 dataDir/backups。只快进工具仓库，重新执行 ai:setup 和校验，并比对未结束的运行。数据格式不兼容时停止，等对应迁移工具和说明发布后再升级。已安装的可选采集环境仅在版本说明要求时手动更新。

若工作区有改动，先保存自己的开发工作，检查手改的生成文件和个人扩展。若预检安装失败，原检出不切换。快进后的本机安装失败，可检查环境后重试 `npm run ai:setup`。需要恢复时，在另一目录克隆可信仓库并检出备份 upgrade.json 的 previous 提交，保留当前数据和备份，先用独立副本核对运行。禁止强制重置或用旧备份覆盖新笔记。重新打开客户端后按运行文件恢复。

## 维护者发布清单

1. 在开发分支更新 package.json、锁文件和 CHANGELOG.md。修复提升修订号，兼容新能力提升次版本，不兼容变更提升主版本并写明迁移方法。仓库保持 private npm 包设置，使用 Git 分发。
2. 在干净副本运行 `npm run ai:setup`、`npm test`、`bash tests/distribution.sh`。最后一项针对当前提交的归档在隔离仓库模拟安装和升级，不使用私人数据。
3. 运行 `npm run study:release -- --tag v1.0.0` 核对待发布版本。公开前追加 `--public`，并执行 `.ai/scripts/audit-secrets.sh --history`，人工审阅所有分支、标签、个人目录和第三方材料。检查命令不会上传内容。
4. 旧仓库已跟踪 .workbuddy/memory。现在的导出规则排除该目录，但 Git 克隆仍包含历史记录。首次公开建议从审查过的归档建立独立干净的发布仓库，后续版本沿用发布仓库历史。不要直接公开含个人记忆的旧仓库。
5. 确认授权后再选择许可证。[MIT](https://opensource.org/license/mit) 的文本简短，要求保留许可和版权声明。[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) 有明确的专利许可、修改标记和通知条款。项目未替维护者选择许可证。
6. 由维护者决定合入 main 的时机。仅在验证通过后为目标提交创建稳定标签，按[版本记录](../CHANGELOG.md)发布 GitHub Release。更新器按标签取版本，推送标签前应完成检查。CI 只验证，不合并、不发版。
