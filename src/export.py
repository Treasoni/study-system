"""Export only reviewed paths from one immutable commit. No checkout, remotes or history."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import unicodedata

ROOT_FILES = set("""LICENSE THIRD_PARTY.md AGENTS.md CLAUDE.md README.md CHANGELOG.md
.gitattributes .gitignore .env.example .env.optional.example rulesync.jsonc package.json
package-lock.json .codex/hooks/post_conversation.py docs/distribution.md
docs/ai/architecture.md docs/ai/overview.md docs/phase0.md
apps/phase0/server.mjs apps/phase0/library.mjs apps/phase0/model.mjs apps/phase0/sample.mjs
apps/phase0/verify.mjs apps/phase0/web/index.html apps/phase0/web/app.js apps/phase0/web/style.css
docs/phase1.md apps/package.json apps/package-lock.json apps/tsconfig.json
apps/desktop/data-copy.mjs apps/desktop/data-menu.mjs
docs/phase7.md apps/desktop/journey.mjs apps/web/src/Onboarding.tsx apps/web/src/onboarding.css
apps/web/onboarding-e2e.mjs packaging/desktop/candidate.mjs packaging/desktop/package-app.mjs
packaging/desktop/StudySystem.nsi packaging/server/candidate.mjs packaging/server/compose.restore.yaml
docs/phase6.md apps/server/self-host.ts apps/server/owner.ts packages/contracts/session.ts packages/contracts/activity.ts
apps/web/src/Server.tsx apps/web/src/Activity.tsx apps/web/src/server.css apps/web/remote-e2e.mjs
apps/desktop/remote.mjs apps/desktop/connect.html apps/desktop/connect.cjs
packaging/server/Dockerfile packaging/server/Dockerfile.dockerignore packaging/server/compose.yaml
packaging/server/compose.notes.yaml packaging/server/searxng.yml packaging/server/smoke.mjs
docs/phase5.md packages/contracts/management.ts packages/storage/merging.ts
apps/server/management.ts apps/server/catalog.ts apps/server/importing.ts apps/server/merging.ts
apps/web/management-e2e.mjs apps/web/src/Management.tsx apps/web/src/ManagementForm.tsx
apps/web/src/ManagementPreview.tsx apps/web/src/management.css
docs/phase4.md packages/contracts/editing.ts apps/server/editing.ts apps/server/edit-advice.ts apps/server/edit-engine.ts
apps/shared/references.ts apps/web/editing-e2e.mjs apps/web/src/Editing.tsx apps/web/src/editing.css
apps/web/src/EditOptions.tsx apps/web/src/EditPreview.tsx apps/web/src/EditDiff.tsx apps/web/src/edit-diff.ts
docs/phase3.md packages/contracts/writing.ts packages/contracts/preferences.ts
apps/server/writing.ts apps/server/preferences.ts apps/server/composition.ts apps/server/grounding.ts
apps/web/writing-e2e.mjs apps/web/src/Writing.tsx apps/web/src/writing.css apps/web/src/WritingDraft.tsx apps/web/src/WritingReview.tsx
apps/web/src/Preferences.tsx apps/web/src/preferences.css apps/web/src/StartWriting.tsx
docs/phase2.md packages/contracts/research.ts
apps/server/connections.ts apps/server/materials.ts apps/server/pdf-worker.ts
apps/server/providers.ts apps/server/transport.ts apps/server/research-api.ts apps/server/research.ts
apps/web/research-e2e.mjs apps/web/src/Connections.tsx apps/web/src/ResearchForm.tsx
apps/web/src/Research.tsx apps/web/src/research.css
apps/desktop/main.mjs apps/desktop/package.json apps/desktop/smoke.mjs packaging/desktop/phase1.mjs
apps/server/access.ts apps/server/app.ts apps/server/database.ts apps/server/jobs.ts
apps/server/main.ts apps/server/package.json apps/worker/worker.ts
apps/web/e2e.mjs apps/web/index.html apps/web/package.json
apps/web/src/Library.tsx apps/web/src/Markdown.tsx apps/web/src/Tasks.tsx
apps/web/src/client.ts apps/web/src/main.tsx apps/web/src/markdown.css
apps/web/src/render.ts apps/web/src/style.css
packages/contracts/index.ts packages/package.json packages/storage/libraries.ts
apps/phase0/web/route.svg packaging/desktop/.gitignore packaging/desktop/package.json
packaging/desktop/package-lock.json packaging/desktop/build.mjs packaging/desktop/main.mjs
packaging/desktop/smoke.mjs packaging/desktop/README.md packaging/docker/Dockerfile
packaging/docker/Dockerfile.dockerignore packaging/docker/compose.yaml packaging/docker/smoke.mjs""".split())
TREES = (".ai/", ".github/workflows/", "src/", "tests/", "tools/agent-templates/", "examples/learning/")
# Supply functional public handoff documents without private task histories.
TEMPLATES = {
    "docs/ai/progress.md": """# 开发进度

## 已完成
版本功能见[版本记录](../../CHANGELOG.md)。
## 正在进行
暂无。
## 验证记录
请核对安装平台的 CI 结果。
## 当前问题
见[问题](issues.md)。
## 下一步
阅读 README 并执行环境诊断。
""",
    "docs/ai/tasks.md": """# 开发任务

## 任务表

| 编号 | 任务 | 负责人 | 状态 | 修改范围 |
| --- | --- | --- | --- | --- |
| PUBLIC-01 | 核对安装环境 | 使用者 | 待处理 | 本地工作区 |

## 交接约定
先核对 Git 状态，结束时记录进度和验证结果，不提交私人笔记。
""",
    "docs/ai/issues.md": "# 已知问题\n\n## 待验证\n真实渲染依赖客户端和独立测试库。\n## 已处理\n见版本记录。\n",
    "docs/ai/decisions.md": "# 技术决策\n\n## 已采纳\n项目使用 Rulesync 和独立个人工作区，详见[架构](architecture.md)。\n",
    "docs/ai/changelog.md": "# 重要变更\n\n## 发布记录\n见[版本记录](../../CHANGELOG.md)。\n",
    **{".learnings/"+file+".md": "# "+title+"\n\n---\n\n_最后更新：YYYY-MM-DD_\n"
       for file,title in (("ERRORS","错误日志"),("LEARNINGS","学习心得"),("RULES","铁律"))},
}


def git(*args):
    return subprocess.check_output(["git",*args])


def export(ref, output, *, preview=False):
    # Working files are available only for explicitly labelled local previews.
    # The public export CLI always uses the immutable commit path.
    commit = None if preview else git("rev-parse","--verify","--end-of-options",ref+"^{commit}").decode().strip()
    requested = Path(os.path.abspath(output))
    # macOS itself places TMPDIR under /var and maps /tmp to /private/tmp.
    # Permit just those system aliases, while still rejecting linked descendants.
    if sys.platform=="darwin" and requested.parts[1:2] in (("var",),("tmp",)):
        alias = Path("/",requested.parts[1])
        if alias.resolve()==Path("/private")/alias.name:
            requested = alias.resolve()/requested.relative_to(alias)
    if output.is_symlink() or requested!=output.resolve() or requested.is_relative_to(Path.cwd().resolve()):
        raise ValueError("请指定仓库外独立目录，不能使用链接")
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise ValueError("导出目录非空或已被占用")
    blobs, names = {}, set()
    entries = git("ls-files","-z","--cached","--others","--exclude-standard") if preview else git("ls-tree","-rz",commit)
    for item in entries.split(b"\0"):
        if not item:
            continue
        metadata,raw = (None,item) if preview else item.split(b"\t",1)
        path = raw.decode("utf-8")
        if path not in ROOT_FILES and not path.startswith(TREES):
            continue
        if preview:
            source = Path(path)
            if source.absolute()!=source.resolve() or not source.is_file() or source.stat().st_nlink!=1:
                raise ValueError("预览文件路径异常 "+path)
            mode,kind = ("100755" if source.stat().st_mode & 0o111 else "100644"),"blob"
        else:
            mode,kind,oid = metadata.decode().split()
        parts = PurePosixPath(path).parts
        if path not in ROOT_FILES and (any(part.startswith(".") for part in parts[1:])
                or path.lower().endswith((".pyc",".log",".sqlite",".sqlite3",".pem",".key",".env"))):
            raise ValueError("禁止导出隐藏文件或本地数据 "+path)
        if kind!="blob" or mode not in {"100644","100755"} or any(
            p.lower() in {".git",".workbuddy",".cache","workspace","study-data","node_modules",
                          "study.local.json","__pycache__",".env"} or "\\" in p or ":" in p or p in (".","..")
            for p in parts) or (parts[-1].startswith(".env.") and path not in ROOT_FILES):
            raise ValueError("禁止导出链接或私人路径 "+path)
        key = unicodedata.normalize("NFC",path).casefold()
        if key in names:
            raise ValueError("文件名冲突 "+path)
        names.add(key)
        blobs[path] = (source.read_bytes() if preview else git("cat-file","blob",oid), mode=="100755")
    for path,body in TEMPLATES.items():
        blobs[path] = (body.encode(),False)
    for path in ("LICENSE","THIRD_PARTY.md","README.md","AGENTS.md","CLAUDE.md","package.json",
                 "package-lock.json","CHANGELOG.md","src/study.py","docs/ai/architecture.md","docs/ai/overview.md"):
        if path not in blobs:
            raise ValueError("指定提交缺少发布文件 "+path)
    pkg = json.loads(blobs["package.json"][0])
    lock = json.loads(blobs["package-lock.json"][0])
    version = pkg["version"]
    if not (pkg.get("private") is True and pkg.get("license")==lock["packages"][""].get("license")=="MIT"
            and version==lock["version"]==lock["packages"][""]["version"]
            and b"MIT License" in blobs["LICENSE"][0]
            and "\n## v"+version+"\n" in blobs["CHANGELOG.md"][0].decode()):
        raise ValueError("版本或许可校验失败")
    output.mkdir(parents=True,exist_ok=True)
    listing = []
    for name,(data,executable) in sorted(blobs.items()):
        dest = output/name
        dest.parent.mkdir(parents=True,exist_ok=True)
        with dest.open("xb") as stream:
            stream.write(data)
        if executable and os.name!="nt":
            dest.chmod(0o755)
        if dest.read_bytes()!=data:
            raise ValueError("导出校验失败 "+name)
        listing.append(dict(path=name,sha256=hashlib.sha256(data).hexdigest(),executable=executable))
    return dict(version=version,count=len(listing),checks=["worktree" if preview else "commit","paths","license","version","bytes"],
                sha256=hashlib.sha256(json.dumps(listing,sort_keys=True).encode()).hexdigest(),files=listing)


if __name__=="__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--ref",default="HEAD")
    parser.add_argument("--output",required=True,type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(export(args.ref,args.output.expanduser()),ensure_ascii=False,indent=2))
    except (ValueError,OSError,KeyError,subprocess.CalledProcessError) as exc:
        sys.exit("study:export: "+str(exc))
