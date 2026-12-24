"""Exercise the updater against a disposable local Git origin with no network."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class DistributionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.upstream = self.base/"source"
        self.local = self.base/"study system"
        self.data = self.base/"study-data"
        self.env = {k:v for k,v in os.environ.items() if k!="WORKSPACE_PATH"}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
                        GIT_AUTHOR_NAME="Fixture", GIT_COMMITTER_NAME="Fixture",
                        GIT_AUTHOR_EMAIL="test@example.invalid", GIT_COMMITTER_EMAIL="test@example.invalid")
        self.upstream.mkdir()
        self.git("init","-q","-b","main")
        (self.upstream/"src").mkdir()
        for name in ("study.py","study_paths.py"):
            shutil.copy2(ROOT/"src"/name,self.upstream/"src"/name)
        shutil.copy2(ROOT/".gitignore",self.upstream/".gitignore")
        (self.upstream/".learnings").mkdir()
        (self.upstream/".learnings/LEARNINGS.md").write_text("# Template")
        self.release("1.0.0")
        self.git("clone","-q",self.upstream,self.local)
        self.config = self.local/"study.local.json"

    def git(self,*args,cwd=None):
        return subprocess.check_output(["git",*args],cwd=cwd or self.upstream,
                                       text=True,env=self.env).strip()

    def release(self,version,setup="node --version",versions=(1,2)):
        pkg = dict(name="fixture",version=version,private=True,
                   study=dict(workflowVersions=versions,dataVersion=1),
                   scripts={"ai:setup":setup,"ai:check":"node --version"})
        (self.upstream/"package.json").write_text(json.dumps(pkg))
        (self.upstream/"CHANGELOG.md").write_text("# Releases\n\n## v"+version+"\n\nChanges\n")
        self.git("add",".")
        self.git("commit","-qm","release "+version)
        self.git("tag","-a","v"+version,"-m","fixture")

    def call(self,*args,fail=False):
        result = subprocess.run([sys.executable,"-B","src/study.py",*args],cwd=self.local,
                                capture_output=True,text=True,env=self.env)
        message = result.stdout+result.stderr
        self.assertEqual(result.returncode!=0,fail,message)
        return message

    def test_init_paths_and_private_learnings(self):
        old = self.local/"workspace/old/output"
        old.mkdir(parents=True)
        (old/"final_note.md").write_text("旧成稿")
        self.call("init")
        self.assertEqual((self.data/"workspace/old/output/final_note.md").read_text(),"旧成稿")
        conf = json.loads(self.config.read_text())
        conf.update(vault=str(self.base/"private vault"),preferences={"depth":"简明"})
        self.config.write_text(json.dumps(conf))
        log = self.data/"learnings/LEARNINGS.md"
        log.write_text("个人复盘")
        (self.data/"preferences/writing.json").write_text('{"depth":"深入","style":"先给结论"}')
        self.call("init")
        self.assertEqual(json.loads(self.config.read_text()),conf)
        self.assertEqual(log.read_text(),"个人复盘")
        self.assertFalse((self.base/"private vault").exists())
        def python(file,*args):
            return subprocess.check_output([sys.executable,"-B",ROOT/file,*args],cwd=self.local,
                                           env=self.env,text=True)
        self.assertIn("个人复盘",python(".ai/hooks/read_learnings.py","--project-root",self.local))
        paths = json.loads(python("src/study_paths.py"))
        self.assertEqual(paths["workspace"],str(self.data/"workspace"))
        self.assertEqual(paths["migrations"],str(self.data/"migrations"))
        self.assertTrue((self.data/"migrations").is_dir())
        self.assertEqual(paths["preferences"],{"depth":"简明","style":"先给结论"})
        self.assertIn("旧成稿",python("src/knowledge/index.py","search","成稿"))
        self.assertTrue((self.data/"cache/knowledge/notes.sqlite").is_file())
        self.assertFalse(self.git("status","--porcelain",cwd=self.local))

    def test_init_preserves_preexisting_migrations_by_id(self):
        source = self.base/"旧资料"
        source.mkdir()
        (source/"a.md").write_bytes(b"# A\n![](img.png)")
        (source/"img.png").write_bytes(b"image")
        def migrate(*args, fail=False):
            result = subprocess.run(["node",ROOT/"src/migration/cli.mjs",*args],cwd=self.local,
                                    capture_output=True,text=True,env=self.env)
            self.assertEqual(result.returncode!=0,fail,result.stderr)
            return result.stderr if fail else json.loads(result.stdout)
        plan = migrate("plan","--source",source)
        run = plan["run"]
        migrate("apply","--run",run,"--confirm",plan["confirm"],"--batch-size","1")
        self.call("init")
        self.call("init")
        self.assertFalse((self.data/"workspace/.migrations").exists())
        self.assertEqual(migrate("status")[0]["plan"],plan["plan"])
        self.assertEqual(migrate("status","--run",run)["completed"],1)
        first = self.data/"migrations"/run
        first.mkdir()
        self.assertIn("多个记录",migrate("resume","--run",run,fail=True))
        first.rmdir()
        self.assertEqual(migrate("resume","--run",run)["phase"],"verified")
        self.assertEqual(migrate("verify","--run",run)["verified"],plan["total"])
        undo = migrate("rollback","--run",run)
        self.assertEqual(migrate("rollback","--run",run,"--confirm",undo["rollbackConfirm"])["phase"],"rolled-back")
        self.assertEqual((source/"img.png").read_bytes(),b"image")
        fresh = migrate("plan","--source",source)
        self.assertEqual(Path(fresh["plan"]).parent.parent,self.data/"migrations")
        self.assertEqual(len(migrate("status")),2)

    def test_workflow_migration_keeps_original_workspace(self):
        workspace = self.local/"workspace"
        journal = workspace/".migrations"/("a"*32)
        journal.mkdir(parents=True)
        (journal/"migration-plan.json").write_text(json.dumps({"workflow":str(workspace/"workflow-runs/a.workflow.md")}))
        self.call("init")
        config = json.loads(self.config.read_text())
        self.assertEqual(Path(config["workspace"]),workspace)
        self.assertEqual(config["migrationRoots"],[str(workspace/".migrations")])

    def test_first_install_distinguishes_custom_and_managed_names(self):
        source = self.local/".ai/skills/core/SKILL.md"
        source.parent.mkdir(parents=True)
        source.write_text("managed")
        personal = self.local/".agents/skills/mine/SKILL.md"
        personal.parent.mkdir(parents=True)
        personal.write_text("keep")
        package = self.local/"package.json"
        data = json.loads(package.read_text())
        data["scripts"]["ai:check"] = "node -e \"process.exit(1)\""
        package.write_text(json.dumps(data))
        dep = self.local/"node_modules/rulesync/package.json"
        dep.parent.mkdir(parents=True)
        dep.write_text("{}")
        self.call("init")
        self.assertEqual(personal.read_text(),"keep")
        conflict = self.local/".claude/skills/core/SKILL.md"
        conflict.parent.mkdir(parents=True)
        conflict.write_text("my own")
        self.call("init",fail=True)
        self.assertEqual(conflict.read_text(),"my own")

    def test_tag_upgrade_preserves_private_data_and_runs(self):
        self.call("init")
        original = self.config.read_bytes()
        run = self.data/"workspace/workflow-runs/test.workflow.md"
        run.parent.mkdir()
        run.write_text("---\nworkflow_version: 2\ncurrent_phase: P2\ncurrent_status: in_progress\n---\n")
        self.release("1.1.0")
        self.git("tag","v3.0.0-rc.1")
        old = self.git("rev-parse","HEAD",cwd=self.local)
        self.assertIn("仅预览",self.call("update","--preview"))
        self.assertEqual(old,self.git("rev-parse","HEAD",cwd=self.local))
        self.assertIn("升级完成",self.call("update"))
        self.assertEqual(self.git("rev-parse","HEAD"),self.git("rev-parse","HEAD",cwd=self.local))
        self.assertEqual(original,self.config.read_bytes())
        backup = next((self.data/"backups").iterdir())
        self.assertEqual((backup/"workflow-runs"/run.name).read_bytes(),run.read_bytes())
        self.assertIn("最新稳定版",self.call("update"))
        self.release("1.2.0",versions=[1])
        self.assertIn("不兼容",self.call("update",fail=True))

    def test_failures_leave_original_checkout_intact(self):
        self.call("init")
        self.release("1.1.0",setup='node -e "process.exit(1)"')
        before = self.git("rev-parse","HEAD",cwd=self.local)
        self.call("update",fail=True)
        self.assertEqual(before,self.git("rev-parse","HEAD",cwd=self.local))
        self.release("1.2.0")
        (self.local/"local.md").write_text("uncommitted")
        self.assertIn("本地改动",self.call("update",fail=True))
        self.git("add","local.md",cwd=self.local)
        self.git("commit","-qm","local edit",cwd=self.local)
        self.assertIn("快进",self.call("update",fail=True))
        self.assertEqual((self.local/"local.md").read_text(),"uncommitted")

    def test_new_skill_is_never_allowed_to_take_a_private_name(self):
        self.call("init")
        path = self.local/".agents/skills/extra/SKILL.md"
        path.parent.mkdir(parents=True)
        path.write_text("my own")
        self.release("1.0.1",setup="node -e \"require('fs').mkdirSync('.agents/skills/extra',{recursive:true})\"" )
        self.assertIn("个人扩展同名",self.call("update",fail=True))
        self.assertEqual(path.read_text(),"my own")
