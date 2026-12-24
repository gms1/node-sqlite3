#!/usr/bin/env bash
#
# benchmark-report.sh — Run internal benchmark comparison and write a markdown report
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
readonly PROJECT_ROOT
readonly COMPARE_SCRIPT="${PROJECT_ROOT}/tools/benchmark-internal/compare.js"
readonly PACKAGE_JSON="${PROJECT_ROOT}/package.json"
readonly REPORT_DIR="${PROJECT_ROOT}/docs/benchmarks"

log() {
    echo "[benchmark-report] $*"
}

main() {
    cd "$PROJECT_ROOT"

    if [[ ! -f "$COMPARE_SCRIPT" ]]; then
        echo "ERROR: Benchmark compare script not found: ${COMPARE_SCRIPT}" >&2
        exit 1
    fi

    local version
    version="$(node -p "require('${PACKAGE_JSON}').version")"
    if [[ -z "$version" ]]; then
        echo "ERROR: Could not read package version from ${PACKAGE_JSON}" >&2
        exit 1
    fi

    local date_string
    date_string="$(date +%Y-%m-%d)"
    local output_path="${REPORT_DIR}/bench-${date_string}-post-${version}.md"

    log "Running benchmark comparison for post${version}..."
    log "Output: ${output_path}"

    if ! node "$COMPARE_SCRIPT" --output "$output_path"; then
        echo "ERROR: Benchmark comparison failed." >&2
        exit 1
    fi

    if [[ ! -f "$output_path" ]]; then
        echo "ERROR: Benchmark report was not created: ${output_path}" >&2
        exit 1
    fi

    log "Wrote benchmark report: ${output_path}"
}

main "$@"
