"""Prepare, inspect and rebuild one approved source snapshot. No upload or signing credentials."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from export import ROOT_FILES, export, git


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(file):
    sha = hashlib.sha256()
    with file.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024*1024), b''):
            sha.update(chunk)
    return sha.hexdigest()


def save(file, data):
    with file.open('x', encoding='utf-8', newline='\n') as stream:
        json.dump(data, stream, sort_keys=True, ensure_ascii=False, indent=2)
        stream.write('\n')


def prepare(args):
    # A pre-existing output (even an empty directory) may belong to another build.
    target = args.out.expanduser().resolve()
    require(not target.is_relative_to(Path.cwd().resolve()), '请使用仓库外的全新快照目录。')
    target.mkdir(parents=True, exist_ok=False)
    commit = git('rev-parse','--verify','--end-of-options',(args.ref or 'HEAD')+'^{commit}').decode().strip()
    result = export(commit, target/'source', preview=args.worktree)
    require(ROOT_FILES <= {row['path'] for row in result['files']}, '缺少导出清单内的文件，请核对版本。')
    result.update(commit=commit, source='preview' if args.worktree else 'commit')
    manifest = target/'manifest.json'
    save(manifest, result)
    print(json.dumps(dict(sha256=digest(manifest), count=result['count'], source=result['source'], commit=commit)))
    print('请独立审阅 source 目录和 manifest.json。工作副本预览仅供本机测试。')


def verified(root, expected, destination=None):
    root = root.resolve(strict=True)
    manifest = root/'manifest.json'
    tree = root/'source'
    require(not manifest.is_symlink() and digest(manifest) == expected, '快照清单与已审阅摘要不一致。')
    record = json.loads(manifest.read_text(encoding='utf-8'))
    rows = {item['path']:item for item in record['files']}
    require(len(rows) == record['count'] == len(record['files']) and ROOT_FILES <= rows.keys(),
            '快照清单有重复或缺失。')
    require(tree.is_dir() and not tree.is_symlink(), '快照根目录无效。')
    remaining = set(rows)
    # Enumerate on disk, never create a destination using an unchecked manifest path.
    for file in tree.rglob('*'):
        require(not file.is_symlink() and file.absolute()==file.resolve(), '快照中存在链接。')
        if file.is_dir():
            continue
        name = file.relative_to(tree).as_posix()
        require(name in remaining and file.is_file() and file.stat().st_nlink==1, '快照含清单外或异常文件。')
        remaining.remove(name)
        check = file
        if destination:
            check = destination/name
            check.parent.mkdir(parents=True, exist_ok=True)
            with file.open('rb') as src, check.open('xb') as dst:
                shutil.copyfileobj(src,dst)
            if rows[name]['executable'] and os.name!='nt':
                check.chmod(0o755)
        require(digest(check)==rows[name]['sha256'], '文件已变化 '+name)
    require(not remaining, '快照不完整。')
    return record


def build(args):
    out = args.out.expanduser().resolve()
    require(not out.is_relative_to(args.snapshot.resolve()), '产物须保存在快照之外。')
    require(not out.exists(), '请指定没有使用过的输出目录。')
    require(not args.search or args.target=='docker', '搜索测试只用于容器。')
    node = os.environ.get('STUDY_NODE','node')
    with tempfile.TemporaryDirectory(prefix='study-candidate-') as tmp:
        work = Path(tmp).resolve()
        root = work/'source'
        root.mkdir()
        meta = verified(args.snapshot, args.sha256, root)
        env = {k:v for k,v in os.environ.items() if not k.upper().startswith(('STUDY_','NODE_OPTIONS','ELECTRON_RUN_AS_NODE'))}

        def run(*cmd):
            subprocess.run([node,*cmd], check=True, cwd=root, env=env)

        stage = work/'output'
        if args.target=='docker':
            run('packaging/server/candidate.mjs','--out',str(stage),*(['--search'] if args.search else []))
        else:
            npm = os.environ.get('npm_execpath')
            require(npm and Path(npm).is_file(), '请通过 npm run app:candidate 调用。')
            for package in ['apps','packaging/desktop']:
                run(npm,'--prefix',package,'ci','--ignore-scripts','--no-fund','--no-audit')
            run('packaging/desktop/candidate.mjs','--platform',
                'darwin' if args.target=='macos' else 'win32','--out',str(stage))
        files = []
        for item in sorted(stage.iterdir()):
            require(item.is_file() and not item.is_symlink() and not any(c in item.name for c in '\r\n\\'),
                    '候选产物路径异常。')
            files.append(dict(name=item.name,bytes=item.stat().st_size,sha256=digest(item)))
        require(files and any(f['name'].endswith({'macos':'.dmg','windows':'.exe','docker':'.tar.gz'}[args.target])
                              for f in files), '未生成指定平台产物。')
        receipt = dict(target=args.target, source=meta['source'], commit=meta['commit'], snapshot=args.sha256,
                       files=files, version=json.loads((root/'apps/desktop/package.json').read_text())['version'])
        save(stage/'candidate.json', receipt)
        with (stage/'SHA256SUMS').open('x', encoding='utf-8', newline='\n') as stream:
            for item in files:
                stream.write(item['sha256']+'  '+item['name']+'\n')
            stream.write(digest(stage/'candidate.json')+'  candidate.json\n')
        out.mkdir(parents=True,exist_ok=False)
        # A partial copy is never reported as complete. Write the receipt last.
        for item in [*(f['name'] for f in files),'SHA256SUMS','candidate.json']:
            with (stage/item).open('rb') as src, (out/item).open('xb') as dst:
                shutil.copyfileobj(src,dst)
            require(digest(out/item)==digest(stage/item),'产物回读不一致。')
        print(json.dumps(receipt,ensure_ascii=False))


def main():
    cli = argparse.ArgumentParser()
    commands = cli.add_subparsers(dest='action',required=True)
    prep = commands.add_parser('prepare')
    choice = prep.add_mutually_exclusive_group()
    choice.add_argument('--ref')
    choice.add_argument('--worktree', action='store_true')
    prep.add_argument('--out',type=Path,required=True)
    for name in ['verify','build']:
        parser = commands.add_parser(name)
        parser.add_argument('--snapshot',type=Path,required=True)
        parser.add_argument('--sha256',required=True)
    parser.add_argument('--target',choices=['macos','windows','docker'],required=True)
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--search',action='store_true')
    args = cli.parse_args()
    if args.action=='prepare':
        prepare(args)
    elif args.action=='build':
        build(args)
    else:
        record = verified(args.snapshot,args.sha256)
        print('快照逐文件核对通过', record['source'], record['count'])


if __name__=='__main__':
    try:
        main()
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError) as exc:
        sys.exit('候选包构建停止。'+str(exc))
