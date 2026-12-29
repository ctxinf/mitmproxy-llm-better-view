"""Pipe the shipped installer into bash; use local fixtures instead of contacting GitHub."""
import hashlib
import io
import os
import platform
import shutil
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "install.sh"
TAG = "llm-better-view-gateway-v0.2.2"
BIN = "llm-better-view-gateway"


class Installer(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.home = self.root / "home with spaces"
        self.home.mkdir()
        self.tools = self.root / "tools"
        self.tools.mkdir()
        self.assets = self.root / "assets"
        self.assets.mkdir()
        self.dest = self.home / ".local" / "bin" / BIN
        self.env = dict(os.environ, HOME=str(self.home), PATH=f"{self.tools}:{os.environ['PATH']}",
                        FIXTURES=str(self.assets), OS="Linux", CPU="x86_64", TMPDIR=str(self.root))
        self.env.pop("LLMV_INSTALL_DIR", None)
        self.script = SCRIPT.read_text().replace("@RELEASE_TAG@", TAG).replace("@RELEASE_REPO@", "owner/repo")
        self.tool("uname", 'case "$1" in -s) echo "$OS";; -m) echo "$CPU";; *) exit 2;; esac')
        self.tool("curl", '''
while [ "$1" != --output ]; do shift; done
out=$2
url=$3
case "$url" in
    https://github.com/owner/repo/releases/download/llm-better-view-gateway-v0.2.2/*) ;;
    *) echo "wrong download URL" >&2; exit 1 ;;
esac
cp "$FIXTURES/${url##*/}" "$out"
''')

    def tool(self, name, body):
        path = self.tools / name
        path.write_text("#!/bin/sh\nset -eu\n" + body)
        path.chmod(0o755)

    def fixture(self, target, payload=None):
        filename = f"llm-better-view-gateway-{target}.tar.gz"
        archive = self.assets / filename
        content = payload if payload is not None else b'#!/bin/sh\necho "llm-better-view-gateway 0.2.2"\n'
        with tarfile.open(archive, "w:gz") as tar:
            info = tarfile.TarInfo(BIN)
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))
        self.manifest = self.assets / "SHA256SUMS"
        self.manifest.write_text(f"{hashlib.sha256(archive.read_bytes()).hexdigest()}  {filename}\n")
        return archive

    def run_script(self, success=True):
        p = subprocess.run(["bash"], input=self.script, env=self.env, capture_output=True, text=True)
        self.assertEqual(p.returncode == 0, success, (p.stdout, p.stderr))
        self.assertFalse(list(self.root.glob("llmv-install.*")))
        return p

    def test_detects_platforms_and_installs(self):
        for os_name, cpu, target in [("Linux", "x86_64", "linux-x86_64"),
                                      ("Linux", "aarch64", "linux-aarch64"),
                                      ("Darwin", "arm64", "macos-aarch64")]:
            with self.subTest(target=target):
                self.env.update(OS=os_name, CPU=cpu)
                self.fixture(target)
                self.run_script()
                self.assertEqual(subprocess.check_output([self.dest, "--version"], text=True).strip(),
                                 "llm-better-view-gateway 0.2.2")
                self.dest.unlink()

    @unittest.skipUnless(os.environ.get("LLMV_TEST_ARCHIVE"), "no native build supplied")
    def test_real_packaged_binary(self):
        archive = Path(os.environ["LLMV_TEST_ARCHIVE"]).resolve()
        version = os.environ["LLMV_TEST_VERSION"]
        actual_tag = f"llm-better-view-gateway-v{version}"
        self.env.update(OS=platform.system(), CPU=platform.machine())
        self.script = self.script.replace(TAG, actual_tag)
        curl = self.tools / "curl"
        curl.write_text(curl.read_text().replace(TAG, actual_tag))
        with tarfile.open(archive, 'r:gz') as tar:
            self.assertEqual(set(tar.getnames()), {BIN, 'README.md', 'README_CN.md', 'compose.yml', 'LICENSE'})
        shutil.copyfile(archive, self.assets / archive.name)
        (self.assets / "SHA256SUMS").write_text(
            f"{hashlib.sha256(archive.read_bytes()).hexdigest()}  {archive.name}\n")
        self.run_script()
        installed = subprocess.check_output([self.dest, "--version"], text=True).strip()
        self.assertEqual(installed, f"llm-better-view-gateway {version}")

    def test_missing_download_corrupt_archive_and_checksum_preserve_install(self):
        self.dest.parent.mkdir(parents=True)
        self.dest.write_text("old")
        archive = self.fixture("linux-x86_64")
        self.manifest.unlink()
        self.run_script(False)
        archive = self.fixture("linux-x86_64")
        self.manifest.write_text(self.manifest.read_text() * 2)
        self.run_script(False)
        archive = self.fixture("linux-x86_64")
        archive.write_bytes(archive.read_bytes() + b"corrupted")
        self.run_script(False)
        self.fixture("linux-x86_64", b'#!/bin/sh\necho wrong-version\n')
        self.run_script(False)
        self.assertEqual(self.dest.read_text(), "old")
        self.assertFalse(list(self.dest.parent.glob(".llm-better-view-gateway.*")))

    def test_install_does_not_replace_legacy_binary(self):
        self.dest.parent.mkdir(parents=True)
        legacy = self.dest.with_name("llm-better-view")
        legacy.write_text("legacy")
        self.fixture("linux-x86_64")
        self.run_script()
        self.assertTrue(self.dest.is_file())
        self.assertEqual(legacy.read_text(), "legacy")

    def test_unsupported_platform_and_custom_destination(self):
        self.env.update(OS="Darwin", CPU="x86_64")
        self.run_script(False)
        self.assertFalse(self.dest.exists())
        dest = self.root / "another path"
        self.env.update(OS="Linux", CPU="x86_64", LLMV_INSTALL_DIR=str(dest))
        self.fixture("linux-x86_64")
        self.run_script()
        self.assertTrue((dest / BIN).is_file())
        self.assertFalse(self.dest.exists())

if __name__ == "__main__":
    unittest.main()
