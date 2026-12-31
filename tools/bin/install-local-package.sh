#!/usr/bin/env bash
#
# install-local-package.sh — Copy the current repository package into a project's node_modules
#
# Usage: install-local-package.sh <project-dir>
#
# Replaces <project-dir>/node_modules/@homeofthings/sqlite3 with the package
# contents from this repository, including the current Release native addon.
#
set -euo pipefail

# ─── Constants ────────────────────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
readonly PROJECT_ROOT
readonly PACKAGE_NAME="@homeofthings/sqlite3"
readonly PACKAGE_RELATIVE_DIR="node_modules/@homeofthings/sqlite3"
readonly NATIVE_ADDON="${PROJECT_ROOT}/build/Release/node_sqlite3.node"
readonly NODE_GYP_BUILD="${PROJECT_ROOT}/node_modules/node-gyp-build"

# ─── Helper Functions ────────────────────────────────────────────────────────

usage() {
    cat <<EOF
Usage: $(basename "$0") <project-dir>

Replaces <project-dir>/node_modules/@homeofthings/sqlite3 with the package
contents from this repository, including the current Release native addon.

Prerequisites:
  yarn install && yarn rebuild

Examples:
  $(basename "$0") ../my-app
  $(basename "$0") /path/to/my-app
EOF
}

# ─── Argument Parsing ────────────────────────────────────────────────────────

case "${1:-}" in
    -h|--help)
        usage
        exit 0
        ;;
esac

if [[ $# -ne 1 ]]; then
    echo "ERROR: Expected exactly one project directory" >&2
    usage >&2
    exit 1
fi

TARGET_ROOT="$1"
if [[ ! -d "$TARGET_ROOT" ]]; then
    echo "ERROR: Target directory does not exist: $TARGET_ROOT" >&2
    exit 1
fi
TARGET_ROOT="$(cd "$TARGET_ROOT" && pwd)"

if [[ ! -f "$NATIVE_ADDON" ]]; then
    echo "ERROR: Native addon not found: $NATIVE_ADDON" >&2
    echo "Run 'yarn rebuild' in ${PROJECT_ROOT} first." >&2
    exit 1
fi

# ─── Copy Package ────────────────────────────────────────────────────────────

TARGET_NODE_MODULES="${TARGET_ROOT}/node_modules"
PACKAGE_DEST="${TARGET_ROOT}/${PACKAGE_RELATIVE_DIR}"

mkdir -p "$(dirname "$PACKAGE_DEST")"
rm -rf "$PACKAGE_DEST"
mkdir -p "${PACKAGE_DEST}/build/Release"

cp -a "${PROJECT_ROOT}/package.json" "$PACKAGE_DEST/"
for path in LICENSE README.md binding.gyp deps lib src; do
    if [[ -e "${PROJECT_ROOT}/${path}" ]]; then
        cp -a "${PROJECT_ROOT}/${path}" "$PACKAGE_DEST/"
    fi
done
if [[ -d "${PROJECT_ROOT}/prebuilds" ]]; then
    cp -a "${PROJECT_ROOT}/prebuilds" "$PACKAGE_DEST/"
fi
cp -a "$NATIVE_ADDON" "${PACKAGE_DEST}/build/Release/"

if [[ ! -d "${TARGET_NODE_MODULES}/node-gyp-build" ]]; then
    if [[ ! -d "$NODE_GYP_BUILD" ]]; then
        echo "ERROR: node-gyp-build not found: $NODE_GYP_BUILD" >&2
        echo "Run 'yarn install' in ${PROJECT_ROOT} first." >&2
        exit 1
    fi
    cp -a "$NODE_GYP_BUILD" "${TARGET_NODE_MODULES}/node-gyp-build"
fi

echo "Installed ${PACKAGE_NAME} from ${PROJECT_ROOT} into ${PACKAGE_DEST}"
