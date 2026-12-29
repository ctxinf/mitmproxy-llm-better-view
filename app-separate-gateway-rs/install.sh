#!/usr/bin/env bash
# The release job stamps the tag and repository here before uploading this file.
# Download the install.sh asset of the gateway release you want, not /releases/latest.
set -euo pipefail

die() { printf 'llm-better-view-gateway: %s\n' "$*" >&2; exit 1; }

install_gateway() (
    tag='@RELEASE_TAG@'
    repo='@RELEASE_REPO@'
    [[ "$tag" =~ ^llm-better-view-gateway-v[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
        die 'Use install.sh from a published llm-better-view-gateway-vX.Y.Z release.'
    case "$(uname -s):$(uname -m)" in
        Linux:x86_64) target=linux-x86_64 ;;
        Linux:aarch64|Linux:arm64) target=linux-aarch64 ;;
        Darwin:arm64) target=macos-aarch64 ;;
        *) die 'Unsupported OS/CPU. Use a supported release asset or build from source.' ;;
    esac

    dest=${LLMV_INSTALL_DIR:-${HOME:?HOME is unset; set LLMV_INSTALL_DIR}/.local/bin}
    [[ "$dest" = /* ]] || die 'LLMV_INSTALL_DIR must be an absolute path.'
    binary="$dest/llm-better-view-gateway"
    [[ ! -d "$binary" ]] || die "$binary is a directory."

    tmp=$(mktemp -d "${TMPDIR:-/tmp}/llmv-install.XXXXXXXX")
    staged=''
    trap 'rm -rf -- "$tmp"; if [[ -n "$staged" ]]; then rm -f -- "$staged"; fi' EXIT
    asset="llm-better-view-gateway-$target.tar.gz"
    base="https://github.com/$repo/releases/download/$tag"
    fetch() {
        curl --proto '=https' --proto-redir '=https' --tlsv1.2 --fail --silent --show-error --location \
            --retry 2 --connect-timeout 15 --max-time 300 --output "$2" "$1"
    }
    printf 'Downloading %s (%s)…\n' "$tag" "$target"
    fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS"
    fetch "$base/$asset" "$tmp/$asset"
    expected=$(awk -v file="$asset" '$2 == file { print $1 }' "$tmp/SHA256SUMS")
    [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || die "Missing, duplicate, or invalid checksum for $asset"
    if command -v sha256sum >/dev/null 2>&1; then
        actual=$(sha256sum < "$tmp/$asset")
    elif command -v shasum >/dev/null 2>&1; then
        actual=$(shasum -a 256 < "$tmp/$asset")
    else
        die 'A SHA-256 tool is required (sha256sum or shasum).'
    fi
    [[ "${actual%% *}" = "$expected" ]] || die "Checksum mismatch for $asset; nothing installed."

    mkdir -p -- "$dest"
    staged=$(mktemp "$dest/.llm-better-view-gateway.XXXXXXXX")
    # Stream ONLY the named binary to the staging file; no archive path is extracted.
    tar -xOzf "$tmp/$asset" llm-better-view-gateway > "$staged"
    chmod 0755 "$staged"
    # Ensure the local loader/architecture can run it before replacing an existing install.
    version=$("$staged" --version) || die 'Binary does not run on this system; existing install kept.'
    [[ "$version" = "llm-better-view-gateway ${tag#llm-better-view-gateway-v}" ]] || die "Unexpected version: $version"
    mv -f -- "$staged" "$binary"
    staged=''
    printf 'Installed %s at %s\nRun: %s\n' "$version" "$binary" "$binary"
)
# Last line intentionally invokes the function only after bash has parsed its full body.
install_gateway
