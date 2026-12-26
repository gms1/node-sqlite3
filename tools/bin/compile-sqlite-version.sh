#!/usr/bin/env bash
#
# compile-sqlite-version.sh — Download a SQLite version and compile the addon against it
#
# Usage: compile-sqlite-version.sh <version>
#
# Arguments:
#   <version>    SQLite version in numeric format (e.g. 3550000) or dotted format
#                (e.g. 3.55.0, 3.6.23, 3.6.23.1)
#
# Downloads the SQLite amalgamation for the given version from sqlite.org, builds
# a prefix (include/sqlite3.h and lib/libsqlite3.*) from it, and compiles the
# native addon against that prefix in an isolated sandbox under tools/temp/.
#
# This is a compile-only check: no tests are built or run, and the repository's
# own build/ directory is not touched.
#
# Sandbox layout after a run:
#   tools/temp/compile-sqlite-<version>/
#     download/     downloaded amalgamation archive (reused on re-runs)
#     source/       extracted sqlite3.c / sqlite3.h
#     prefix/       include/sqlite3.h + lib/libsqlite3.*
#     build-tree/   isolated copy of binding.gyp, deps/, src/ + node-gyp build
#
set -euo pipefail

# ─── Constants ────────────────────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
readonly PROJECT_ROOT
readonly TEMP_ROOT="${PROJECT_ROOT}/tools/temp"
readonly NODE_GYP="${PROJECT_ROOT}/node_modules/node-gyp/bin/node-gyp.js"
readonly DOWNLOAD_PAGE_URL="https://sqlite.org/download.html"
readonly CHRONOLOGY_URL="https://sqlite.org/chronology.html"

# Exit codes
readonly EXIT_SUCCESS=0
readonly EXIT_USAGE_ERROR=1
readonly EXIT_DOWNLOAD_FAIL=2
readonly EXIT_SQLITE_BUILD_FAIL=3
readonly EXIT_ADDON_BUILD_FAIL=4

# ─── Defaults ─────────────────────────────────────────────────────────────────

VERSION_INPUT=""
VERSION_NUM=""
VERSION_HUMAN=""
SANDBOX=""
DOWNLOAD_HTML=""
ARCHIVE_URL=""
ARCHIVE_PATH=""
SQLITE_C=""
SQLITE_H=""

# ─── Helper Functions ────────────────────────────────────────────────────────

usage() {
    cat <<EOF
Usage: $(basename "$0") <version>

Download a SQLite amalgamation and compile the native addon against it in an
isolated sandbox under tools/temp/. No tests are built or run and the
repository's own build/ directory is not modified.

Arguments:
  <version>    SQLite version in numeric format (e.g. 3550000) or dotted format
               (e.g. 3.55.0, 3.6.23, 3.6.23.1)

Options:
  -h, --help   Show this help message

Examples:
  $(basename "$0") 3550000     # bundled SQLite version (numeric)
  $(basename "$0") 3.55.0      # same version (dotted)
  $(basename "$0") 3.6.23      # legacy amalgamation tarball

Exit Codes:
  0  Addon compiled successfully
  1  Usage error or missing prerequisite
  2  Download, extraction or version check failed
  3  Building the SQLite library failed
  4  Building the addon failed
EOF
}

log() {
    echo "[compile-sqlite] $*"
}

# Convert SQLite numeric version to human-readable format
# e.g., 3510300 -> 3.51.3, 3071401 -> 3.7.14.1
numeric_to_human() {
    local ver="$1"
    local major=$((ver / 1000000))
    local minor=$(( (ver % 1000000) / 10000 ))
    local patch=$(( (ver % 10000) / 100 ))
    local extra=$(( ver % 100 ))
    if [[ "$extra" -ne 0 ]]; then
        printf "%d.%d.%d.%d" "$major" "$minor" "$patch" "$extra"
    else
        printf "%d.%d.%d" "$major" "$minor" "$patch"
    fi
}

# Convert dotted SQLite version to numeric format
# e.g., 3.51.3 -> 3510300, 3.6.23 -> 3062300, 3.7.14.1 -> 3071401
human_to_numeric() {
    local major minor patch extra
    IFS=. read -r major minor patch extra <<< "$1"
    local num=$(( major * 1000000 + minor * 10000 + patch * 100 ))
    if [[ -n "${extra:-}" ]]; then
        num=$(( num + extra ))
    fi
    printf "%d" "$num"
}

normalize_version() {
    VERSION_INPUT="$1"
    if [[ "$VERSION_INPUT" =~ ^3[0-9]{6}$ ]]; then
        VERSION_NUM="$VERSION_INPUT"
        VERSION_HUMAN="$(numeric_to_human "$VERSION_NUM")"
    elif [[ "$VERSION_INPUT" =~ ^3\.[0-9]+\.[0-9]+(\.[0-9]+)?$ ]]; then
        VERSION_HUMAN="$VERSION_INPUT"
        VERSION_NUM="$(human_to_numeric "$VERSION_HUMAN")"
    else
        echo "ERROR: Invalid SQLite version: ${VERSION_INPUT}" >&2
        echo "       Expected numeric format (e.g. 3550000) or dotted format (e.g. 3.55.0)" >&2
        exit "$EXIT_USAGE_ERROR"
    fi
}

# Find the release year for a numeric SQLite version from the chronology page.
# The chronology table rows look like:
#   <tr><td ...><a ...>2026-12-07</a></td>
#   <td ... data-sortkey='3550000'><a ...>3.55.0</a></td></tr>
find_release_year() {
    local numeric="$1"
    local html
    html="$(curl -fsSL --max-time 30 --retry 3 --retry-all-errors "$CHRONOLOGY_URL" 2>/dev/null || true)"
    if [[ -z "$html" ]]; then
        return 0
    fi
    printf '%s' "$html" | awk -v key="data-sortkey='${numeric}'" '
        /<tr>/ { year = "" }
        {
            if (match($0, /20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]/)) {
                year = substr($0, RSTART, 4)
            }
            if (index($0, key) > 0 && year != "") {
                print year
                exit
            }
        }'
}

# Probe a download URL with a HEAD request; sets ARCHIVE_URL on success
try_download_url() {
    local url="$1"
    log "Trying: ${url}"
    if curl -fsIL --max-time 20 --retry 3 --retry-all-errors "$url" >/dev/null 2>&1; then
        ARCHIVE_URL="$url"
        return 0
    fi
    return 1
}

# Resolve the download URL for a version; sets ARCHIVE_URL
resolve_download_url() {
    local relative year

    # 1. Current release entry on the download page (relative URL like 2026/sqlite-amalgamation-3550000.zip)
    relative="$(printf '%s' "$DOWNLOAD_HTML" | \
        grep -oE "[0-9]{4}/sqlite-amalgamation-${VERSION_NUM}\.zip" | \
        head -n 1 || true)"
    if [[ -n "$relative" ]] && try_download_url "https://sqlite.org/${relative}"; then
        return 0
    fi

    # 2. Year directory zip (sqlite.org/<year>/sqlite-amalgamation-<numeric>.zip)
    year="$(find_release_year "$VERSION_NUM")"
    if [[ -n "$year" ]] && try_download_url "https://sqlite.org/${year}/sqlite-amalgamation-${VERSION_NUM}.zip"; then
        return 0
    fi

    # 3. Top-level zip (sqlite-amalgamation-<numeric>.zip, used for e.g. 3.7.4 - 3.7.15)
    if try_download_url "https://sqlite.org/sqlite-amalgamation-${VERSION_NUM}.zip"; then
        return 0
    fi

    # 4. Legacy top-level tarball (sqlite-amalgamation-<dotted>.tar.gz, used for e.g. 3.6.16 - 3.7.3)
    if try_download_url "https://sqlite.org/sqlite-amalgamation-${VERSION_HUMAN}.tar.gz"; then
        return 0
    fi

    return 1
}

# Best-effort SHA3-256 verification against the checksum on the download page
verify_checksum() {
    local archive="$1"
    local filename="$2"

    [[ -n "$DOWNLOAD_HTML" ]] || return 0

    local expected
    expected="$(printf '%s' "$DOWNLOAD_HTML" | \
        grep -oE "${filename},[0-9]+,[a-f0-9]{64}" | \
        head -n 1 | cut -d, -f3 || true)"
    if [[ -z "$expected" ]]; then
        return 0
    fi

    log "Expected SHA3-256: ${expected}"

    local actual=""
    if command -v openssl >/dev/null 2>&1; then
        actual="$(openssl dgst -sha3-256 "$archive" 2>/dev/null | awk '{print $NF}' || true)"
    fi
    if [[ -z "$actual" ]] && command -v keccak-256sum >/dev/null 2>&1; then
        actual="$(keccak-256sum "$archive" 2>/dev/null | awk '{print $1}' || true)"
    fi

    if [[ -z "$actual" ]]; then
        log "WARNING: No SHA3-256 tool available; skipping checksum verification"
        return 0
    fi

    if [[ "$actual" != "$expected" ]]; then
        echo "ERROR: Checksum verification failed for ${filename}" >&2
        echo "  Expected: ${expected}" >&2
        echo "  Actual:   ${actual}" >&2
        exit "$EXIT_DOWNLOAD_FAIL"
    fi

    log "Checksum verified"
}

download_archive() {
    local url="$1"
    local dest="$2"
    local filename
    filename="$(basename "$url")"
    local archive="${dest}/${filename}"

    if [[ -s "$archive" ]]; then
        log "Reusing existing archive: ${archive}"
        ARCHIVE_PATH="$archive"
        return 0
    fi

    mkdir -p "$dest"

    log "Downloading ${url}"
    if ! curl -fSL --max-time 300 --retry 3 --retry-all-errors -o "$archive" "$url"; then
        rm -f "$archive"
        echo "ERROR: Download failed: ${url}" >&2
        exit "$EXIT_DOWNLOAD_FAIL"
    fi

    verify_checksum "$archive" "$filename"

    ARCHIVE_PATH="$archive"
}

# Extract the amalgamation archive; sets SQLITE_C and SQLITE_H
extract_archive() {
    local archive="$1"
    local dest="$2"

    rm -rf "$dest"
    mkdir -p "$dest"

    case "$archive" in
        *.zip)
            if ! node "${PROJECT_ROOT}/deps/extract.js" "$archive" "$dest"; then
                echo "ERROR: Failed to extract ${archive}" >&2
                exit "$EXIT_DOWNLOAD_FAIL"
            fi
            ;;
        *.tar.gz|*.tgz)
            if ! tar -xzf "$archive" --strip-components=1 -C "$dest"; then
                echo "ERROR: Failed to extract ${archive}" >&2
                exit "$EXIT_DOWNLOAD_FAIL"
            fi
            ;;
        *)
            echo "ERROR: Unsupported archive type: ${archive}" >&2
            exit "$EXIT_DOWNLOAD_FAIL"
            ;;
    esac

    SQLITE_C="$(find "$dest" -type f -name sqlite3.c | head -n 1 || true)"
    SQLITE_H="$(find "$dest" -type f -name sqlite3.h | head -n 1 || true)"

    if [[ -z "$SQLITE_C" || -z "$SQLITE_H" ]]; then
        echo "ERROR: sqlite3.c / sqlite3.h not found in ${archive}" >&2
        exit "$EXIT_DOWNLOAD_FAIL"
    fi
}

# Verify that the extracted header matches the requested version
verify_archive_version() {
    local sqlite_h="$1"
    local actual
    actual="$(grep -m1 -oE '^#define[[:space:]]+SQLITE_VERSION[[:space:]]+"[^"]+"' "$sqlite_h" | \
        sed 's/.*"\(.*\)"/\1/' || true)"
    if [[ "$actual" != "$VERSION_HUMAN" ]]; then
        echo "ERROR: Archive contains SQLite '${actual:-unknown}', expected '${VERSION_HUMAN}'" >&2
        exit "$EXIT_DOWNLOAD_FAIL"
    fi
    log "Verified SQLite version: ${actual}"
}

# Build include/sqlite3.h and lib/libsqlite3.* under prefix
build_sqlite_library() {
    local sqlite_c="$1"
    local sqlite_h="$2"
    local prefix="$3"

    mkdir -p "${prefix}/include" "${prefix}/lib"
    cp "$sqlite_h" "${prefix}/include/sqlite3.h"

    local cc="${CC:-cc}"
    local platform
    platform="$(uname -s)"

    local libname lib_flags=() link_flags=()
    case "$platform" in
        Linux*)
            libname="libsqlite3.so"
            lib_flags=(-shared)
            link_flags=(-lm -lpthread -ldl)
            ;;
        Darwin*)
            libname="libsqlite3.dylib"
            lib_flags=(-dynamiclib)
            link_flags=(-lm -lpthread)
            ;;
        *)
            echo "ERROR: Unsupported platform for prefix build: ${platform}" >&2
            exit "$EXIT_SQLITE_BUILD_FAIL"
            ;;
    esac

    # Same compile-time options as deps/sqlite3.gyp; unknown options are
    # harmless for older SQLite versions
    local defines=(
        -D_REENTRANT=1
        -DSQLITE_THREADSAFE=1
        -DHAVE_USLEEP=1
        -DSQLITE_ENABLE_FTS3
        -DSQLITE_ENABLE_FTS4
        -DSQLITE_ENABLE_FTS5
        -DSQLITE_ENABLE_RTREE
        -DSQLITE_ENABLE_DBSTAT_VTAB=1
        -DSQLITE_ENABLE_MATH_FUNCTIONS
    )

    log "Compiling ${libname} from sqlite3.c..."
    if ! "$cc" -O2 -fPIC -std=c99 "${lib_flags[@]}" "${defines[@]}" \
        -I "$(dirname "$sqlite_c")" -o "${prefix}/lib/${libname}" \
        "$sqlite_c" "${link_flags[@]}"; then
        echo "ERROR: Failed to compile SQLite library" >&2
        exit "$EXIT_SQLITE_BUILD_FAIL"
    fi

    log "Built ${prefix}/lib/${libname}"
}

# Copy the addon build files into the sandbox and run node-gyp there
build_addon() {
    local build_tree="$1"
    local prefix="$2"

    rm -rf "$build_tree"
    mkdir -p "${build_tree}/deps"
    cp "${PROJECT_ROOT}/binding.gyp" "${build_tree}/binding.gyp"
    cp "${PROJECT_ROOT}/deps/common-sqlite.gypi" "${build_tree}/deps/common-sqlite.gypi"
    cp -R "${PROJECT_ROOT}/src" "${build_tree}/src"
    ln -s "${PROJECT_ROOT}/node_modules" "${build_tree}/node_modules"

    log "Building addon against SQLite ${VERSION_HUMAN}..."
    if ! (cd "$build_tree" && node "$NODE_GYP" rebuild --sqlite="$prefix"); then
        echo "ERROR: Failed to compile addon against SQLite ${VERSION_HUMAN}" >&2
        exit "$EXIT_ADDON_BUILD_FAIL"
    fi
}

# ─── Main ────────────────────────────────────────────────────────────────────

main() {
    if [[ $# -ne 1 ]]; then
        usage >&2
        exit "$EXIT_USAGE_ERROR"
    fi

    case "$1" in
        -h|--help)
            usage
            exit "$EXIT_SUCCESS"
            ;;
        -*)
            echo "ERROR: Unknown option: $1" >&2
            usage >&2
            exit "$EXIT_USAGE_ERROR"
            ;;
    esac

    normalize_version "$1"

    if [[ ! -x "$(command -v node 2>/dev/null || true)" ]]; then
        echo "ERROR: node not found in PATH" >&2
        exit "$EXIT_USAGE_ERROR"
    fi
    if [[ ! -f "$NODE_GYP" ]]; then
        echo "ERROR: node-gyp not found at ${NODE_GYP} — run 'yarn install' first" >&2
        exit "$EXIT_USAGE_ERROR"
    fi

    SANDBOX="${TEMP_ROOT}/compile-sqlite-${VERSION_HUMAN}"
    log "SQLite version: ${VERSION_HUMAN} (${VERSION_NUM})"
    log "Sandbox: ${SANDBOX}"

    mkdir -p "${SANDBOX}/download"

    DOWNLOAD_HTML="$(curl -fsSL --max-time 30 --retry 3 --retry-all-errors "$DOWNLOAD_PAGE_URL" 2>/dev/null || true)"

    if ! resolve_download_url; then
        echo "ERROR: Could not find a download URL for SQLite ${VERSION_HUMAN}" >&2
        echo "       Check https://sqlite.org/download.html manually" >&2
        exit "$EXIT_DOWNLOAD_FAIL"
    fi

    log "Download URL: ${ARCHIVE_URL}"
    download_archive "$ARCHIVE_URL" "${SANDBOX}/download"

    extract_archive "$ARCHIVE_PATH" "${SANDBOX}/source"
    verify_archive_version "$SQLITE_H"

    build_sqlite_library "$SQLITE_C" "$SQLITE_H" "${SANDBOX}/prefix"
    build_addon "${SANDBOX}/build-tree" "${SANDBOX}/prefix"

    log "Compiled successfully: ${SANDBOX}/build-tree/build/Release/node_sqlite3.node"
}

main "$@"
