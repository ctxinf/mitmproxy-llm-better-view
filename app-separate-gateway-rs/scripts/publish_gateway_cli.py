"""Publish immutable Gateway CLI assets and preserve the userscript's Latest URL."""
import argparse
import json
from pathlib import Path
import re
import tempfile

from append_macos_release import (
    COMPAT, CORE, MANIFEST, Release, digest, read_manifest, require,
)

GATEWAY_TAG = re.compile(r"llm-better-view-gateway-v([0-9]+)\.([0-9]+)\.([0-9]+)")
USERSCRIPT_TAG = re.compile(r"([0-9]+)\.([0-9]+)\.([0-9]+)")


def version(tag, pattern):
    match = pattern.fullmatch(tag)
    return tuple(map(int, match.groups())) if match else None


def newest_tag(items, pattern):
    matches = [(version(tag, pattern), tag) for tag in items if version(tag, pattern) is not None]
    require(matches, "No matching stable release tag")
    return max(matches)[1]


def stable(release):
    return not release["draft"] and not release["prerelease"]


def find_userscript(releases):
    tag = newest_tag([item["tag_name"] for item in releases if stable(item)], USERSCRIPT_TAG)
    matches = [item for item in releases if item["tag_name"] == tag and stable(item)]
    require(len(matches) == 1, "Ambiguous numeric userscript release")
    assets = [asset for asset in matches[0]["assets"] if asset["name"] == COMPAT]
    require(len(assets) == 1, f"Newest userscript release {tag} lacks {COMPAT}")
    asset = assets[0]
    sha = asset.get("digest")
    require(asset.get("state") == "uploaded" and isinstance(sha, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", sha),
            f"No verified userscript digest on {tag}")
    return tag, sha.removeprefix("sha256:")


def list_paginated(release, endpoint):
    # Older GitHub CLI versions don't expose --slurp; parse the stream of
    # JSON arrays emitted by --paginate, with no dependency on line breaks.
    output = release.gh("api", "--paginate",
                        f"repos/{release.repo}/{endpoint}?per_page=100", capture_output=True).stdout
    decoder = json.JSONDecoder()
    items = []
    while output.strip():
        page, end = decoder.raw_decode(output.lstrip())
        require(isinstance(page, list), "Unexpected paginated API response")
        items.extend(page)
        output = output.lstrip()[end:]
    return items


def fetch_compat(release, releases, directory):
    tag, expected = find_userscript(releases)
    directory.mkdir()
    release.gh("release", "download", tag, "--repo", release.repo, "--pattern", COMPAT, "--dir", str(directory))
    target = directory / COMPAT
    require(target.is_file() and digest(target) == expected, f"Downloaded userscript checksum mismatch from {tag}")
    print(f"Verified {COMPAT} from userscript {tag}: {expected}")
    return target, expected


def publish(release, assets, working):
    release.check_tag()
    releases = list_paginated(release, "releases")
    exists = [item for item in releases if item["tag_name"] == release.tag]
    if exists:
        require(len(exists) == 1 and stable(exists[0]), "Existing Gateway release is not stable")
        prior, trusted = release.snapshot(working / "prior")
        _, entries = read_manifest(prior)
        if COMPAT in trusted:
            print("Existing release core and userscript compatibility assets verified; nothing overwritten.")
            return
        alias, expected = fetch_compat(release, releases, working / "compat")
        release.upload(alias)
    else:
        require({p.name for p in assets.iterdir()} == CORE | {MANIFEST}, "Unexpected local core assets")
        read_manifest(assets)
        alias, expected = fetch_compat(release, releases, working / "compat")
        release.check_tag()
        release.gh("release", "create", release.tag,
                   *(str(p) for p in sorted(assets.iterdir())), str(alias),
                   "--repo", release.repo, "--verify-tag", "--latest=false", "--generate-notes",
                   "--title", f"llm-better-view-gateway {release.tag.removeprefix('llm-better-view-gateway-v')}")
    final, trusted = release.snapshot(working / "verified")
    read_manifest(final)
    require(trusted.get(COMPAT) == expected, "Published compatibility alias did not match source userscript digest")
    print("Verified Gateway core release, including byte-identical userscript compatibility asset.")


def promote(release, working):
    release.check_tag()
    # Global promotion job is serialized; select the highest canonical tag
    # again under the lock. Manual retries of older releases cannot move Latest.
    tags = list_paginated(release, "tags")
    newest_gateway = newest_tag([tag["name"] for tag in tags], GATEWAY_TAG)
    if newest_gateway != release.tag:
        print(f"Leaving Latest unchanged: newer Gateway tag {newest_gateway} exists.")
        return
    releases = list_paginated(release, "releases")
    _, expected = find_userscript(releases)
    current, trusted = release.snapshot(working / "candidate")
    read_manifest(current)
    if trusted.get(COMPAT) != expected:
        print("Leaving Latest unchanged: Gateway's existing compatibility asset is not the newest userscript.")
        return
    # Detect newly published userscript versions and newer Gateway tags again
    # immediately before switching the public Latest pointer.
    if newest_tag([tag["name"] for tag in list_paginated(release, "tags")], GATEWAY_TAG) != release.tag:
        print("Leaving Latest unchanged: another Gateway tag appeared.")
        return
    if find_userscript(list_paginated(release, "releases"))[1] != expected:
        print("Leaving Latest unchanged: a newer userscript appeared.")
        return
    release.check_tag()
    release.gh("release", "edit", release.tag, "--repo", release.repo, "--latest")
    latest = json.loads(release.gh("api", f"repos/{release.repo}/releases/latest", capture_output=True).stdout)
    require(latest["tag_name"] == release.tag, "Latest pointer changed before verification")
    aliases = [asset for asset in latest["assets"] if asset["name"] == COMPAT]
    require(len(aliases) == 1 and aliases[0].get("digest") == "sha256:" + expected,
            "Latest compatibility asset failed verification")
    print(f"Latest Gateway release {release.tag} preserves the userscript download URL.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("publish", "promote"))
    parser.add_argument("--repo", required=True)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--assets", type=Path)
    args = parser.parse_args()
    require(re.fullmatch(r"[\w.-]+/[\w.-]+", args.repo), "Invalid repo")
    require(version(args.tag, GATEWAY_TAG) is not None, "Invalid gateway tag")
    require(re.fullmatch(r"[0-9a-f]{40}", args.commit), "Invalid source commit")
    with tempfile.TemporaryDirectory(prefix="gateway-cli-release-") as temp:
        release = Release(args.repo, args.tag, args.commit)
        if args.action == "publish":
            require(args.assets is not None, "Assets directory required")
            publish(release, args.assets.resolve(), Path(temp))
        else:
            promote(release, Path(temp))


if __name__ == "__main__":
    main()
