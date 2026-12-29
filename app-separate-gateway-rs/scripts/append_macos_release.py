"""Append the optional macOS release archive under the shared per-tag publication lock."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import tarfile
import tempfile

PREFIX = "llm-better-view-gateway"
MAC = f"{PREFIX}-macos-aarch64.tar.gz"
CORE = {
    f"{PREFIX}-linux-x86_64.tar.gz",
    f"{PREFIX}-linux-aarch64.tar.gz",
    f"{PREFIX}-windows-x86_64.zip",
    "install.sh",
}
MANIFEST = "SHA256SUMS"
COMPAT = "dist-latest.js"
ALLOWED = CORE | {MAC, MANIFEST, COMPAT}
MEMBERS = {PREFIX, "README.md", "README_CN.md", "compose.yml", "LICENSE"}


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def read_manifest(directory):
    """Reject unknown/missing names, duplicates, malformed lines and all checksum mismatches."""
    raw = (directory / MANIFEST).read_bytes()
    entries = {}
    for line in raw.decode("ascii").splitlines():
        m = re.fullmatch(r"([0-9a-f]{64}) [ *]([^\r\n]+)", line)
        require(m, f"Malformed manifest entry: {line!r}")
        sha, name = m.groups()
        require(name in CORE | {MAC}, f"Unexpected manifest entry: {name}")
        require(name not in entries, f"Duplicate manifest entry: {name}")
        entries[name] = sha
    require(CORE <= entries.keys(), "Core checksum manifest is incomplete")
    require(CORE | {MANIFEST} <= {p.name for p in directory.iterdir()}, "Core release assets missing")
    for name, sha in entries.items():
        path = directory / name
        require(path.is_file() and digest(path) == sha, f"Checksum mismatch: {name}")
    return raw, entries


def inspect_mac(path):
    """Check the archive layout and native arm64 Mach-O header without extracting any paths."""
    with tarfile.open(path, "r:gz") as tar:
        entries = tar.getmembers()
        require(len(entries) == len(MEMBERS) and {item.name for item in entries} == MEMBERS,
                "Unexpected macOS archive entries")
        require(all(member.isfile() for member in entries), "macOS archive contains non-regular files")
        with tar.extractfile(PREFIX) as binary:
            header = binary.read(8)
        require(len(header) == 8 and struct.unpack("<II", header) == (0xFEEDFACF, 0x0100000C),
                "macOS archive is not native arm64 Mach-O")
        return {name: hashlib.sha256(tar.extractfile(name).read()).hexdigest()
                for name in MEMBERS - {PREFIX}}


def valid_names(names):
    names = list(names)
    actual = set(names)
    return len(names) == len(actual) and (
        CORE | {MANIFEST} <= actual <= ALLOWED or actual - {COMPAT} == CORE | {MAC}
    )


def validate_assets(directory, assets):
    """Trust server-recorded digests only after matching them against downloaded bytes."""
    names = [asset["name"] for asset in assets]
    expected = set(names)
    recover_missing_manifest = MANIFEST not in expected
    require(valid_names(names), f"Unexpected or incomplete release assets: {names}")
    require({p.name for p in directory.iterdir()} == expected, "Downloaded assets do not match release listing")
    trusted = {}
    for asset in assets:
        name = asset["name"]
        api_digest = asset.get("digest")
        if recover_missing_manifest or name == COMPAT:
            require(isinstance(api_digest, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", api_digest),
                    f"Trusted GitHub asset digest missing for {name}")
        if api_digest:
            require(api_digest == "sha256:" + digest(directory / name), f"GitHub asset digest mismatch: {name}")
            trusted[name] = api_digest.removeprefix("sha256:")
    return trusted


class Release:
    def __init__(self, repo, tag, commit):
        self.repo, self.tag, self.commit = repo, tag, commit

    def gh(self, *args, **kwargs):
        return subprocess.run(["gh", *args], check=True, text=True, **kwargs)

    def check_tag(self):
        sha = self.gh("api", f"repos/{self.repo}/commits/{self.tag}", "--jq", ".sha",
                      capture_output=True).stdout.strip()
        require(sha == self.commit, "Release tag moved; refusing mutation")

    def snapshot(self, directory):
        self.check_tag()
        metadata = json.loads(self.gh("release", "view", self.tag, "--repo", self.repo,
                                      "--json", "tagName,isDraft,isPrerelease,assets",
                                      capture_output=True).stdout)
        require(metadata["tagName"] == self.tag and not metadata["isDraft"] and not metadata["isPrerelease"],
                "Core release is not a stable published release")
        names = [asset["name"] for asset in metadata["assets"]]
        require(valid_names(names), f"Unexpected or incomplete release assets: {names}")
        # Fetch authoritative asset digests using REST. gh release view's assets
        # GraphQL projection may omit digest even when REST records it.
        if MANIFEST not in names or COMPAT in names:
            release = json.loads(self.gh("api", f"repos/{self.repo}/releases/tags/{self.tag}",
                                         capture_output=True).stdout)
            require(release["tag_name"] == self.tag and not release["draft"] and not release["prerelease"],
                    "Core release is not a stable published release")
            assets = release["assets"]
            require({asset["name"] for asset in assets} == set(names), "Release assets changed during lookup")
        else:
            assets = metadata["assets"]
        directory.mkdir()
        self.gh("release", "download", self.tag, "--repo", self.repo, "--dir", str(directory))
        return directory, validate_assets(directory, assets)

    def upload(self, path, replace=False):
        self.check_tag()
        args = ["release", "upload", self.tag, str(path), "--repo", self.repo]
        if replace:
            require(path.name == MANIFEST, "Only the checksum manifest may be replaced")
            args.append("--clobber")
        self.gh(*args)


def append_mac(release, archive, working):
    require(archive.name == MAC, "Unexpected local archive name")
    source_docs = inspect_mac(archive)
    before, trusted = release.snapshot(working / "before")
    if not (before / MANIFEST).exists():
        # A previous --clobber and rollback can both fail during an outage.
        # Only reconstruct when every published binary is still present and
        # GitHub's own asset digests independently authenticate its bytes.
        require(set(trusted) - {COMPAT} == CORE | {MAC}, "Cannot recover missing SHA256SUMS without every GitHub asset digest")
        gateway_digests = {name: sha for name, sha in trusted.items() if name != COMPAT}
        require(inspect_mac(before / MAC) == source_docs, "Published Mac archive documentation differs from tagged build")
        recovered = "".join(f"{trusted[name]}  {name}\n" for name in sorted(gateway_digests)).encode("ascii")
        replacement = working / MANIFEST
        replacement.write_bytes(recovered)
        release.upload(replacement, replace=False)
        final, _ = release.snapshot(working / "final")
        actual, entries = read_manifest(final)
        require(actual == recovered and entries == gateway_digests, "Recovered SHA256SUMS failed verification")
        print("Recovered missing SHA256SUMS using verified GitHub asset digests.")
        return
    original, original_entries = read_manifest(before)
    if MAC in original_entries:
        require(inspect_mac(before / MAC) == source_docs, "Published Mac archive documentation differs from tagged build")
        print("Published macOS archive and manifest already valid; nothing overwritten.")
        return

    if not (before / MAC).exists():
        release.upload(archive)
        upload_expected = digest(archive)
    else:
        upload_expected = digest(before / MAC)
        print("Reusing already-uploaded archive without checksum; never replacing binary asset.")

    # Validate the actual, downloaded bytes against what was published before replacing the manifest.
    after, _ = release.snapshot(working / "after")
    old, entries = read_manifest(after)
    require(old == original and entries == original_entries, "Core manifest changed while appending")
    require((after / MAC).is_file() and digest(after / MAC) == upload_expected, "Uploaded Mac archive checksum mismatch")
    require(inspect_mac(after / MAC) == source_docs, "Published Mac archive documentation differs from tagged build")
    new = original.rstrip(b"\r\n") + f"\n{upload_expected}  {MAC}\n".encode("ascii")

    replacement = working / MANIFEST
    replacement.write_bytes(new)
    try:
        release.upload(replacement, replace=True)
        final, _ = release.snapshot(working / "final")
        final_manifest, final_entries = read_manifest(final)
        require(final_manifest == new and final_entries == {**original_entries, MAC: upload_expected},
                "Final release checksum manifest mismatch")
    except Exception:
        # gh --clobber can delete the original asset before a failed upload.
        # Restore the verified original manifest for core clients, leaving any Mac
        # archive untouched so another run can finish independently.
        print("Manifest update failed; attempting to restore the original core checksums.")
        release.upload(before / MANIFEST, replace=True)
        raise
    print("Appended macOS archive and verified every release checksum.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", required=True)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--archive", type=Path, required=True)
    args = parser.parse_args()
    require(re.fullmatch(r"[\w.-]+/[\w.-]+", args.repo), "Invalid repo")
    require(re.fullmatch(r"llm-better-view-gateway-v[0-9]+\.[0-9]+\.[0-9]+", args.tag), "Invalid release tag")
    require(re.fullmatch(r"[0-9a-f]{40}", args.commit), "Invalid source commit")
    with tempfile.TemporaryDirectory(prefix="gateway-macos-release-") as temp:
        append_mac(Release(args.repo, args.tag, args.commit), args.archive.resolve(), Path(temp))


if __name__ == "__main__":
    main()
