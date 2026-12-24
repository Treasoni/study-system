from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/"src/research"))
import fetch

PAGE = """<html><head><title>心跳机制</title></head><body><nav>navigation</nav>
<article><h1>超时检测</h1><p>MQTT 心跳机制用于判断连接是否有效，本文讨论客户端的心跳时间和服务器端的检测策略。</p>
<pre><code>print("heartbeat")</code></pre><table><tr><th>interval</th></tr><tr><td>60</td></tr></table></article></body></html>"""
URL = "https://docs.example.org/guide"
BODY = "# 心跳机制\n" + "客户端的心跳间隔和超时检测策略需要结合网络条件考虑。" * 3


class ResearchTests(unittest.TestCase):
    def setUp(self):
        cache = tempfile.TemporaryDirectory()
        self.addCleanup(cache.cleanup)
        self.cache = Path(cache.name)
        setting = patch.object(fetch,"CACHE",self.cache)
        setting.start()
        self.addCleanup(setting.stop)

    def test_structure_dedup_coverage_and_cache(self):
        with patch.object(fetch,"download",return_value=(PAGE,"text/html","v1")) as get, \
             patch.object(fetch,"trafilatura_text",return_value=BODY), \
             patch.object(fetch,"browser",side_effect=AssertionError("unexpected browser")):
            report = fetch.research([URL,URL+"#h",URL+"2"],["心跳","重连"])
            self.assertEqual(len(report["duplicates"]),1)
            self.assertEqual(report["sources"][1]["status"],"duplicate")
            self.assertEqual(report["gaps"],["重连"])
            self.assertEqual(report["keyword_coverage"]["心跳"][0]["source"],"S1")
            first = report["sources"][0]
            self.assertEqual(first["method"],"html-structure")
            self.assertEqual(first["title"],"心跳机制")
            self.assertIn("代码块",first["failures"][0])
            meta, content = fetch.fetch(URL,reuse=True)
            self.assertIn('print("heartbeat")',content)
            self.assertIn("interval",content)
            self.assertIn("| --- |",content)
            self.assertTrue(meta["cached"])
            self.assertEqual(get.call_count,2)
            self.assertRaises(fetch.InvalidPage,fetch.quality,BODY,0,1)

    def test_source_fallback_dynamic_and_empty(self):
        with patch.object(fetch,"download",return_value=("<div>Loading</div>","text/html",None)), \
             patch.object(fetch,"trafilatura_text",return_value=""), \
             patch.object(fetch,"browser",side_effect=[BODY,"",BODY]) as render:
            self.assertEqual(fetch.fetch(URL)[0]["method"],"crawl4ai")
            failed = fetch.research([URL],[])["sources"][0]
            self.assertEqual(failed["status"],"failed")
            self.assertEqual(failed["method"],"crawl4ai")
            self.assertTrue(failed["failures"])
            self.assertEqual(fetch.fetch(URL,selector="#loaded")[1],BODY)
            render.assert_called_with(URL,"#loaded")
        with patch.object(fetch,"download",return_value=(PAGE,"text/html",None)), \
             patch.object(fetch,"trafilatura_text",return_value=BODY+'\n```js\n1\n```\n|a|b|'):
            self.assertEqual(fetch.fetch(URL)[0]["method"],"trafilatura")

    def test_retry_bound_and_no_retry_on_access_denial(self):
        with patch.object(fetch,"download",side_effect=TimeoutError("timeout")) as get, \
             patch.object(fetch.time,"sleep"), patch.object(fetch,"browser",return_value=BODY) as render:
            self.assertEqual(fetch.fetch(URL)[0]["method"],"crawl4ai")
            self.assertEqual(get.call_count,3)
            self.assertEqual(render.call_count,1)
        with patch.object(fetch,"download",side_effect=HTTPError(URL,403,"denied",{},None)) as get, \
             patch.object(fetch,"browser") as render:
            self.assertEqual(fetch.fetch(URL)[1],"")
            self.assertEqual(get.call_count,1)
            render.assert_not_called()

    def test_github_and_plain_markdown(self):
        with patch.object(fetch,"download",return_value=(BODY,"text/plain","etag")) as get:
            item,_ = fetch.fetch("https://github.com/org/repo/blob/v1/docs/readme.md")
            self.assertEqual(item["method"],"github-api")
            self.assertEqual(item["version"],"v1")
            get.assert_called_once_with("https://api.github.com/repos/org/repo/contents/docs/readme.md?ref=v1", True)
            self.assertEqual(fetch.fetch(URL)[0]["method"],"http")
            self.assertRaises(ValueError,fetch.canonical,"file:///tmp/test")

    def test_legacy_browser_entry_is_preserved(self):
        result = subprocess.CompletedProcess([],0,BODY+"\n<!-- 来源: url -->","")
        with patch.object(fetch,"crawler_python",return_value=Path(sys.executable)), patch.object(fetch.subprocess,"run",return_value=result) as invoke:
            self.assertEqual(fetch.browser(URL,"article"),BODY)
            command = invoke.call_args.args[0]
            self.assertTrue(Path(command[1]).is_file())
            self.assertEqual(command[2:],["--url",URL,"--raw","--wait-for","article"])
