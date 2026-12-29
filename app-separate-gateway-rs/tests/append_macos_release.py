"""Exercise optional macOS publication using local release fixtures (no GitHub calls)."""
import io
from pathlib import Path
import shutil
import struct
import sys
import tarfile
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from append_macos_release import (append_mac, COMPAT, CORE, MAC, MANIFEST, MEMBERS, PREFIX,
                                  digest, inspect_mac, read_manifest, validate_assets)


class FakeRelease:
    def __init__(self, directory):
        self.directory = directory
        self.uploads = []
        self.fail_replacement = False
        self.api_digests = None

    def snapshot(self, destination):
        shutil.copytree(self.directory, destination)
        assets = [{"name": p.name, "digest": self.api_digests.get(p.name) if self.api_digests else None}
                  for p in self.directory.iterdir()]
        return destination, validate_assets(destination, assets)

    def upload(self, path, replace=False):
        self.uploads.append((path.name, replace))
        target = self.directory / path.name
        if replace:
            if self.fail_replacement:
                self.fail_replacement = False
                target.unlink()
                raise RuntimeError("simulated upload failure after deletion")
        elif target.exists():
            raise RuntimeError("would overwrite existing binary")
        shutil.copyfile(path, target)


def mac_archive(path, binary=b"fixture", extra=False):
    with tarfile.open(path, "w:gz") as tar:
        for member in sorted(MEMBERS | ({"unexpected"} if extra else set())):
            data = (struct.pack("<II", 0xFEEDFACF, 0x0100000C) + binary
                    if member == PREFIX else member.encode())
            item = tarfile.TarInfo(member)
            item.size = len(data)
            item.mode = 0o755 if member == PREFIX else 0o644
            tar.addfile(item, io.BytesIO(data))


class AppendMac(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.remote = self.root / "release"
        self.remote.mkdir()
        for member in CORE:
            (self.remote / member).write_bytes(member.encode())
        self.core_manifest = "".join(f"{digest(self.remote / name)}  {name}\n" for name in sorted(CORE)).encode()
        (self.remote / MANIFEST).write_bytes(self.core_manifest)
        self.original_core = {name: (self.remote / name).read_bytes() for name in CORE}
        self.release = FakeRelease(self.remote)
        self.archive = self.root / MAC
        mac_archive(self.archive)

    def append(self):
        work = Path(tempfile.mkdtemp(dir=self.root))
        append_mac(self.release, self.archive, work)
        for member, data in self.original_core.items():
            self.assertEqual((self.remote / member).read_bytes(), data)
        return read_manifest(self.remote)[1]

    def test_append_and_completed_retry(self):
        self.assertEqual(self.append()[MAC], digest(self.archive))
        self.assertEqual(self.release.uploads, [(MAC, False), (MANIFEST, True)])
        self.release.uploads.clear()
        mac_archive(self.archive, binary=b"new build bytes")
        self.assertEqual(self.append()[MAC], digest(self.remote / MAC))
        self.assertEqual(self.release.uploads, [])

    def test_interrupted_archive_only_retry(self):
        mac_archive(self.remote / MAC, binary=b"previous build bytes")
        self.assertNotEqual(digest(self.archive), digest(self.remote / MAC))
        result = self.append()
        self.assertEqual(result[MAC], digest(self.remote / MAC))
        self.assertEqual(self.release.uploads, [(MANIFEST, True)])

    def test_manifest_upload_failure_restores_old_manifest_and_retry(self):
        self.release.fail_replacement = True
        with self.assertRaisesRegex(RuntimeError, "simulated"):
            self.append()
        self.assertEqual((self.remote / MANIFEST).read_bytes(), self.core_manifest)
        self.assertTrue((self.remote / MAC).is_file())
        self.release.uploads.clear()
        self.append()
        self.assertEqual(self.release.uploads, [(MANIFEST, True)])

    def missing_manifest_fixture(self):
        shutil.copyfile(self.archive, self.remote / MAC)
        (self.remote / MANIFEST).unlink()
        self.release.api_digests = {p.name: "sha256:" + digest(p) for p in self.remote.iterdir()}

    def test_missing_manifest_recovers_from_trusted_server_digests(self):
        self.missing_manifest_fixture()
        entries = self.append()
        self.assertEqual(entries, {name: value.removeprefix("sha256:") for name, value in self.release.api_digests.items()})
        self.assertEqual(self.release.uploads, [(MANIFEST, False)])
        self.release.uploads.clear()
        self.append()
        self.assertEqual(self.release.uploads, [])

    def test_missing_manifest_without_trusted_digest_fails_without_mutation(self):
        self.missing_manifest_fixture()
        del self.release.api_digests["install.sh"]
        with self.assertRaisesRegex(RuntimeError, "Trusted GitHub asset digest missing"):
            self.append()
        self.assertEqual(self.release.uploads, [])
        self.assertFalse((self.remote / MANIFEST).exists())

    def test_missing_manifest_with_mismatched_digest_fails_without_mutation(self):
        self.missing_manifest_fixture()
        (self.remote / "install.sh").write_bytes(b"corrupt")
        with self.assertRaisesRegex(RuntimeError, "GitHub asset digest mismatch"):
            self.append()
        self.assertEqual(self.release.uploads, [])

    def test_missing_manifest_and_missing_mac_fails_without_mutation(self):
        (self.remote / MANIFEST).unlink()
        with self.assertRaisesRegex(RuntimeError, "Unexpected or incomplete release assets"):
            self.append()
        self.assertEqual(self.release.uploads, [])

    def test_compat_alias_stays_outside_gateway_checksum_manifest(self):
        (self.remote / COMPAT).write_bytes(b"verified-userscript")
        self.release.api_digests = {COMPAT: "sha256:" + digest(self.remote / COMPAT)}
        entries = self.append()
        self.assertNotIn(COMPAT, entries)
        self.assertEqual((self.remote / COMPAT).read_bytes(), b"verified-userscript")
        self.release.uploads.clear()
        (self.remote / MANIFEST).unlink()
        self.release.api_digests = {p.name: "sha256:" + digest(p) for p in self.remote.iterdir()}
        self.assertNotIn(COMPAT, self.append())
        self.assertEqual(self.release.uploads, [(MANIFEST, False)])

    def test_unverified_compat_alias_prevents_mac_mutation(self):
        (self.remote / COMPAT).write_bytes(b"unverified-userscript")
        with self.assertRaisesRegex(RuntimeError, "Trusted GitHub asset digest missing"):
            self.append()
        self.assertEqual(self.release.uploads, [])

    def test_corrupt_core_asset_blocks_every_mutation(self):
        (self.remote / "install.sh").write_bytes(b"corrupt")
        with self.assertRaisesRegex(RuntimeError, "Checksum mismatch"):
            self.append()
        self.assertEqual(self.release.uploads, [])

    def test_duplicate_or_extra_checksum_blocks_every_mutation(self):
        for line in [self.core_manifest, b"0" * 64 + b"  other-file\n"]:
            (self.remote / MANIFEST).write_bytes(self.core_manifest + line)
            with self.assertRaises(RuntimeError):
                self.append()
            self.assertEqual(self.release.uploads, [])

    def test_invalid_existing_archive_never_replaced(self):
        mac_archive(self.remote / MAC, extra=True)
        with self.assertRaisesRegex(RuntimeError, "Unexpected macOS archive entries"):
            self.append()
        self.assertEqual(self.release.uploads, [])

    def test_wrong_architecture_archive_rejected(self):
        with tarfile.open(self.archive, "w:gz") as tar:
            for member in MEMBERS:
                data = b"wrong" if member == PREFIX else member.encode()
                item = tarfile.TarInfo(member)
                item.size = len(data)
                tar.addfile(item, io.BytesIO(data))
        with self.assertRaisesRegex(RuntimeError, "not native arm64"):
            inspect_mac(self.archive)


if __name__ == "__main__":
    unittest.main()
