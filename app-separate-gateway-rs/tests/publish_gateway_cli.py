"""Offline tests for userscript compatibility asset and Latest promotion."""
import json
from pathlib import Path
import shutil
import sys
import tempfile
from types import SimpleNamespace
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from append_macos_release import (COMPAT, CORE, MANIFEST, digest, validate_assets)
from publish_gateway_cli import find_userscript, publish, promote

TAG = "llm-better-view-gateway-v0.3.2"


class FakeRelease:
    def __init__(self, root):
        self.tag, self.repo = TAG, "owner/repo"
        self.root = root
        self.remote = root / "remote"
        self.sources = root / "sources"
        self.sources.mkdir()
        self.tags = [TAG, "llm-better-view-gateway-v0.3.1"]
        self.releases = []
        self.actions = []
        self.add_userscript("0.5.1", b"source-051")
        self.add_userscript("0.5.2", b"prerelease", prerelease=True)
        self.add_userscript("0.5.0", b"source-050")

    def add_userscript(self, tag, content, prerelease=False):
        directory = self.sources / tag
        directory.mkdir()
        path = directory / COMPAT
        path.write_bytes(content)
        self.releases.append({"tag_name": tag, "draft": False, "prerelease": prerelease,
                              "assets": self.metadata(directory)})

    @staticmethod
    def metadata(directory):
        return [{"name": p.name, "digest": "sha256:" + digest(p), "state": "uploaded"}
                for p in directory.iterdir()]

    def check_tag(self):
        pass

    def gh(self, *args, **kwargs):
        if args[:2] == ("api", "--paginate"):
            if "/tags?" in args[2]:
                return SimpleNamespace(stdout=json.dumps([{"name": tag} for tag in self.tags]))
            releases = list(self.releases)
            if self.remote.exists():
                releases.append({"tag_name": TAG, "draft": False, "prerelease": False,
                                 "assets": self.metadata(self.remote)})
            return SimpleNamespace(stdout=json.dumps(releases[:2]) + "\n" + json.dumps(releases[2:]))
        if args[:2] == ("release", "download"):
            dest = Path(args[args.index("--dir") + 1])
            shutil.copyfile(self.sources / args[2] / COMPAT, dest / COMPAT)
            return SimpleNamespace(stdout="")
        if args[:2] == ("release", "create"):
            self.actions.append("create")
            self.remote.mkdir()
            for filename in args[3:args.index("--repo")]:
                shutil.copyfile(filename, self.remote / Path(filename).name)
            assert "--latest=false" in args
            return SimpleNamespace(stdout="")
        if args[:2] == ("release", "edit"):
            self.actions.append("latest")
            assert "--latest" in args
            return SimpleNamespace(stdout="")
        if args[0] == "api" and args[1].endswith("/releases/latest"):
            return SimpleNamespace(stdout=json.dumps({"tag_name": TAG, "assets": self.metadata(self.remote)}))
        raise AssertionError(args)

    def snapshot(self, directory):
        shutil.copytree(self.remote, directory)
        return directory, validate_assets(directory, self.metadata(self.remote))

    def upload(self, path):
        self.actions.append("upload")
        assert path.name == COMPAT and not (self.remote / path.name).exists()
        shutil.copyfile(path, self.remote / path.name)


class PublicationTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.release = FakeRelease(self.root)
        self.assets = self.root / "assets"
        self.assets.mkdir()
        for name in CORE:
            (self.assets / name).write_bytes(name.encode())
        (self.assets / MANIFEST).write_text("".join(f"{digest(self.assets / name)}  {name}\n" for name in sorted(CORE)))

    def work(self):
        return Path(tempfile.mkdtemp(dir=self.root))

    def test_newest_stable_numeric_tag(self):
        self.release.add_userscript("0.10.0", b"source-0100")
        self.release.add_userscript("0.9.9", b"source-099")
        self.assertEqual(find_userscript(self.release.releases)[0], "0.10.0")

    def test_publish_and_promote_verified_alias(self):
        publish(self.release, self.assets, self.work())
        self.assertEqual((self.release.remote / COMPAT).read_bytes(), b"source-051")
        self.assertNotIn(COMPAT, (self.release.remote / MANIFEST).read_text())
        promote(self.release, self.work())
        self.assertEqual(self.release.actions, ["create", "latest"])

    def test_existing_core_appends_once_and_retries_without_overwrite(self):
        shutil.copytree(self.assets, self.release.remote)
        publish(self.release, self.assets, self.work())
        publish(self.release, self.assets, self.work())
        self.assertEqual(self.release.actions, ["upload"])
        for name in CORE | {MANIFEST}:
            self.assertEqual((self.assets / name).read_bytes(), (self.release.remote / name).read_bytes())

    def test_old_tag_cannot_promote(self):
        publish(self.release, self.assets, self.work())
        self.release.tags.append("llm-better-view-gateway-v0.3.3")
        promote(self.release, self.work())
        self.assertEqual(self.release.actions, ["create"])

    def test_new_userscript_does_not_get_replaced_or_regress_on_retry(self):
        publish(self.release, self.assets, self.work())
        self.release.add_userscript("0.6.0", b"new")
        publish(self.release, self.assets, self.work())
        promote(self.release, self.work())
        self.assertEqual(self.release.actions, ["create"])
        self.assertEqual((self.release.remote / COMPAT).read_bytes(), b"source-051")

    def test_missing_or_corrupt_source_digest_blocks_publication(self):
        for item in self.release.releases:
            if item["tag_name"] == "0.5.1":
                item["assets"][0]["digest"] = None
        with self.assertRaisesRegex(RuntimeError, "No verified userscript digest"):
            publish(self.release, self.assets, self.work())
        self.assertEqual(self.release.actions, [])
        for item in self.release.releases:
            if item["tag_name"] == "0.5.1":
                item["assets"][0]["digest"] = "sha256:" + "0" * 64
        with self.assertRaisesRegex(RuntimeError, "Downloaded userscript checksum mismatch"):
            publish(self.release, self.assets, self.work())
        self.assertEqual(self.release.actions, [])


if __name__ == "__main__":
    unittest.main()
