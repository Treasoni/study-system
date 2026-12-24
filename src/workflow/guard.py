"""Serialize project mutations. Only the final successful state replaces the live file."""
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
TOOL = HERE.parents[1] / ".ai/scripts/todo-state.sh"
OWNER = ".workflow-owner.json"


def require(value, message):
    if not value:
        raise ValueError(message)


@contextmanager
def exclusive(folder):
    # Directory descriptors survive atomic state replacement. The OS releases
    # the lock on exit, including after a crashed agent.
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("项目正在写入，请重新读取运行状态后重试") from None
        yield
    finally:
        os.close(fd)


def field(raw, key):
    header = raw.partition("\n---")[0]
    line = re.search(r"^"+key+r":[ \t]*(.*)$",header,re.M)
    return line[1].strip().strip("'\"") if line else ""


def check_claim(runs, slug, state):
    for other in runs.glob("*.workflow.md"):
        if other == state:
            continue
        require(other.is_file() and not other.is_symlink(), "无效的命名运行文件")
        owner = field(other.read_text(encoding="utf-8"), "project_slug")
        require(owner.casefold()!=slug.casefold(), f"项目已有运行 {other.name}，请恢复原运行或另选项目标识")


def create(state, body):
    runs = state.parent
    slug = field(body,"project_slug")
    require(re.fullmatch(r"[\w-]+",slug) and slug.casefold()!="workflow-runs","项目标识无效")
    project = runs.parent / slug
    owner = project / OWNER
    with exclusive(runs):
        require(not state.exists() and not state.is_symlink(), "已有同名运行")
        check_claim(runs,slug,state)
        require(not project.is_symlink(), "项目目录不能是链接")
        project.mkdir(mode=0o700,exist_ok=True)
        with exclusive(project):
            require(not any(project.iterdir()), "项目目录已被占用，请使用独立项目标识")
            record = {k:field(body,k) for k in ("run_id","project_slug","workflow_id","created_at")}
            record["state"] = state.name
            with owner.open("x",encoding="utf-8") as stream:
                json.dump(record,stream,ensure_ascii=False,indent=2)
            try:
                with tempfile.NamedTemporaryFile(dir=runs,mode="w",encoding="utf-8") as tmp:
                    tmp.write(body)
                    tmp.flush()
                    os.link(tmp.name,state)
            except BaseException:
                owner.unlink()
                raise


def validate_owner(state, project, text, slug):
    runs = state.parent
    owner = project / OWNER
    require(not owner.is_symlink(), "归属记录不能是链接")
    if owner.exists():
        record = json.loads(owner.read_text(encoding="utf-8"))
        require(record.get("state")==state.name and all(
            record.get(k)==field(text,k) for k in ("run_id","project_slug","workflow_id")),
            "状态文件与项目归属不符，拒绝更新")
    else:
        check_claim(runs,slug,state)


def acquire(state):
    # fd 3 is the caller's open directory. flock stays held by that open
    # file description until the Node caller releases it or exits.
    require(state.is_file() and not state.is_symlink(),"需要普通运行文件")
    text = state.read_text(encoding="utf-8")
    slug = field(text,"project_slug")
    require(re.fullmatch(r"[\w-]+",slug),"项目标识无效")
    project = state.parent.parent/slug
    require(not project.is_symlink() and os.path.samestat(project.stat(),os.fstat(3)),
            "工作区归属已变化")
    try:
        fcntl.flock(3,fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise ValueError("项目正在写入，请重试") from None
    validate_owner(state, project, text, slug)
    require(state.read_text(encoding="utf-8")==text, "状态已变化，请重新读取")


def transition(state, args):
    require(state.is_file() and not state.is_symlink(), "状态文件缺失或为链接")
    runs = state.parent
    data = state.read_bytes()
    text = data.decode("utf-8")
    slug = field(text,"project_slug")
    named = runs.name=="workflow-runs" and re.fullmatch(r"[\w-]+",slug)
    project = runs.parent/slug if named else runs
    require(not project.is_symlink(), "项目目录不能是链接")
    # Standalone v1 states may predate the creation of the project directory.
    with exclusive(project if project.is_dir() else runs):
        if named:
            validate_owner(state, project, text, slug)
        require(state.read_bytes()==data, "状态已变化，请重新读取")
        with tempfile.TemporaryDirectory(dir=runs,prefix=".transition-") as folder:
            copy = Path(folder)/state.name
            copy.write_bytes(data)
            env = dict(os.environ, _STUDY_LIVE_STATE=str(state), _STUDY_STATE_COPY=str(copy))
            result = subprocess.run(["bash",TOOL,copy,*args],env=env)
            if result.returncode:
                sys.exit(result.returncode)
            require(not state.is_symlink() and state.read_bytes()==data,"运行状态在写入期间变化，已停止")
            copy.chmod(state.stat().st_mode & 0o777)
            os.replace(copy,state)


if __name__ == "__main__":
    try:
        action, name, *params = sys.argv[1:]
        path = Path(name).absolute()
        require(not path.parent.is_symlink(),"运行目录不能是链接")
        if action=="create":
            create(path,sys.stdin.read())
        elif action=="acquire":
            acquire(path)
        elif action=="transition":
            transition(path,params)
        else:
            raise ValueError("未知操作")
    except (ValueError,OSError) as err:
        sys.exit(f"workflow: {err}")
