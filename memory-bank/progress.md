# Progress


### Benchmark markdown reports and maintenance integration (2026-12-24)
- `tools/benchmark-internal/compare.js` gained `--markdown` (print a markdown report) and `--output <file>` (write the report to a file, implies `--markdown`); existing text output is unchanged
- Markdown report contains a metadata table (date, current version, base version, rounds, Node, platform, optional filter), a results table (base/current ops/s, ratio, rme, sample counts) and a Skipped/Errors list
- New `tools/bin/benchmark-report.sh` runs `compare.js --output …` with default settings (`--base 7.0.3`, 10 rounds) and writes `docs/benchmarks/bench-<YYYY-MM-DD>-post-<version>.md`
- `tools/bin/maintenance.sh` now runs the report as step 2, after `step1_upgrade` and before PR creation, only on `feature/*` branches; the report is committed separately (`docs: add benchmark report for post<version>`), pushed unless `--no-push`, skipped on `--dry-run`, and failure aborts the maintenance cycle; `--skip-benchmark` skips the step; subsequent steps renumbered 3–6
- `compare.js` refactored so text and markdown output share `collectComparison()`
- Docs updated: `README.md`, `docs/DEVELOP.md`, `tools/benchmark-internal/README.md`; eslint clean

### ASAN/LSan step added to CI (2026-12-24)
- Added a `Run ASAN/LSan tests` step to the `build` job in `.github/workflows/ci.yml`, after the Codecov upload and only for `matrix.platform == 'linux-x64' && matrix.node == env.DEFAULT_NODE_VERSION` (Ubuntu amd64, Node 26)
- Step clears `CFLAGS`/`CXXFLAGS` so the Debug ASAN build does not inherit the release-only `-include ../src/gcc-preinclude.h` preinclude set for the job's prebuilds, then runs `yarn test:asan`
- Local run: 338 passing under ASAN/LSan, no sanitizer reports, `ASAN/LSan test run passed`
- Release/commit artifact and GitHub Release uploads happen before the ASAN step, so uploads are unaffected

### ASAN/LSan memory-leak test runner (2026-12-23)
- Added `tools/asan/run.js`, `tools/asan/lsan.supp`, `tools/asan/README.md` and the `yarn test:asan` package script
- Uses Node's built-in `asan` gyp variable: `node-gyp configure --debug --asan=1` and `node-gyp build --debug --asan=1`; no repository gyp edits
- `build/config.gypi` records `"asan": "1"` and Node's `common.gypi` applies `-fsanitize=address` to both the addon and bundled SQLite targets
- Runner resolves `libasan.so` (or `ASAN_LIBRARY`), hides `build/Release/*.node` while running so `node-gyp-build` loads `build/Debug/node_sqlite3.node`, verifies `__asan` symbols and `libasan` linkage, then restores Release and resets node-gyp configuration on exit/signals
- Runs mocha directly (without `nyc`) with `LD_PRELOAD`, `ASAN_OPTIONS=detect_leaks=1` and `LSAN_OPTIONS=suppressions=tools/asan/lsan.supp`; `createdb.js` runs only when `test/support/big.db` is absent
- Full suite: 338 passing under ASAN/LSan with no sanitizer reports. The `serialize()` queue test with a 1,000,000-row recursive CTE is excluded by default because its hardcoded 2000 ms deadline is exceeded at `-O0` with ASAN (still passes in the Release suite, which remains 339 passing)
- `lsan.supp` starts with no active suppressions; add only narrow confirmed false positives

### CI version-pins check added to maintenance workflow (2026-10-04)
- New `tools/bin/check-versions.sh`: warning-only, read-only check reporting newer versions for the values pinned in the GitHub Actions workflows — Node.js default/prebuild, Electron, Alpine variant, Ubuntu runner labels
- Integrated as step 5 of `maintenance.sh`, skippable with `--skip-version-check`; never fails the maintenance cycle (missing/broken script degrades to a warning)
- Output modes: compact actionable summary by default; full per-item table via `--verbose`; `--no-network` lists pinned values only (implies `--verbose`)
- Node prebuild policy: a supported LTS line is fine (v22 pin is OK even though 24 is the newest LTS); EOL warning ~1 month before the pinned major's end date (Node release schedule); the newest LTS major is reported as the available prebuild version only after EOL
- Data sources (curl fetch + node JSON parsing, per-item "skipped" degradation): nodejs.org index.json, nodejs/release schedule.json, npm registry electron dist-tags, alpinelinux.org releases.json, actions/runner-images README, endoflife.date ubuntu API
- Pinned values are read live from the workflow files (never hardcoded); shellcheck clean; both EOL branches verified with simulated schedules
- Dependabot: added `github-actions` ecosystem for `actions/*` pin updates; fixed pre-existing invalid `"yarn"` ecosystem (not in the Dependabot schema, so updates silently never ran) → `"npm"` (yarn.lock is covered — it is an npm-registry lockfile)
- Fixed `maintenance.sh` SC2155 issues (readonly+assignment masking exit status); updated `docs/DEVELOP.md`

### CI premature-merge fix in maintenance.sh (2026-10-03)
- Fixed `step3_merge_pr()` in `maintenance.sh`: PRs #39, #41, #43 were all merged before CI completed. Root cause across all attempts: `statusCheckRollup` only contains check runs for jobs that have already STARTED — jobs queued behind a busy runner (the 12-job build matrix) are invisible to it, so any rollup-based polling (empty-check wait, conclusion-poll, count-stabilization) can be fooled.
- Fix: poll the workflow RUN objects (`gh run list --commit <head_sha>`) instead. A run stays queued/in_progress until ALL its jobs are done, making it a reliable completion signal. Two phases: wait for ≥1 run to appear (5-min timeout), then wait until no run has status != completed (60-min timeout), failing fast on any non-success/skipped/neutral conclusion.
- Verified live: for PR #43's head SHA, run list showed `in_progress` while rollup-based checks had already claimed "all passed."
- Earlier attempts (PR #40 empty-rollup wait, 2026-09-19 count-stabilization) were insufficient; both removed in favor of the run-based approach.

### CI checks false-negative fix in maintenance.sh (2026-08-22)
- Fixed `step3_merge_pr()` in `maintenance.sh`: `gh pr checks --watch` returns non-zero when any check is not "pass", including skipped/neutral checks (e.g., `create-release`, `musl` that only run on tag events)
- Replaced the `gh pr checks --watch` exit-code check with: (1) run `gh pr checks --watch` ignoring exit code, then (2) query GitHub API for `statusCheckRollup` with `conclusion == "failure"` to detect actual failures
- Merged as PR #36

### Dependency upgrade (2026-08-22)
- Upgraded eslint from `^10.8.1` to `^10.9.0` (devDependencies)
- Merged as PR #36

### Maintenance script restructuring and fixes (2026-08-18)
- Renamed `maintenance.sh` → `upgrade-deps.sh`, `bump-sqlite.sh` → `upgrade-sqlite.sh`
- Created new `maintenance.sh` as full-cycle orchestrator: upgrade → PR → merge → release
- Added preflight checks (SSH key, `gh` auth) to `maintenance.sh`
- Fixed `step3_check_deps` in `upgrade-deps.sh`: replaced `yarn outdated` with `npx npm-check-updates` to avoid false positives from transitive/sub-project deps
- Fixed `gh` commands in `maintenance.sh` to use `--repo "$GH_REPO"` targeting our fork (`gms1/node-sqlite3`) instead of archived upstream (`TryGhost/node-sqlite3`)
- Added AI co-author rule to `AGENTS.md` and `memory-bank/custom-instructions.md`
- Updated `docs/DEVELOP.md` maintenance workflow section

### CI `gh release upload` glob pattern fix (2026-04-25)

- Changed `prebuilds/*` to `prebuilds/*/*.node` in both `build` and `build-musl` upload steps
- Added `shell: bash` to the `build` job's upload step for consistent glob expansion across platforms (especially Windows)
- The `prebuilds/*` pattern matched directories like `prebuilds/linux-x64/` causing "is a directory" error
- `prebuilds/*/*.node` correctly matches only `.node` files one level deep

### CI "release not found" fix
- Added `create-release` job to `.github/workflows/ci.yml` that creates a draft GitHub Release on tag events
- `build` and `build-musl` jobs now depend on `create-release` to ensure the release exists before uploading
- `build` job depends on `[verify-version, lint, create-release]` with conditional execution
- `build-musl` job depends on `[verify-version, create-release]` with conditional execution

### macOS async hook corruption during prebuild (2026-04-25)
- Same async hook stack corruption bug now observed during `yarn prebuild` (node-gyp rebuild) on macOS x64
- Stack trace shows `FSReqCallback::Resolve` — Node.js's own `fs` module, not our addon code
- Confirms the bug is a Node.js/macOS x64 issue, not specific to our test suite
- Documented in `issues.md`

### Memory Bank CI/CD Documentation Update
- Added CI/CD Workflows section to `build-system.md` documenting all three GitHub Actions workflows (ci.yml, publish.yml, test-npm-package.yml)
- Added CI/CD section to `development.md` with CI pipeline summary, release process, and debugging CI failures
- Added CI/CD Pipeline Design decision entry to `decisionLog.md`
- Added CI/CD section and updated related file references in `project-overview.md`

### async hook stack corruption on macOS CI
- **Status**: Root cause not yet definitively identified. HandleScope fix is next hypothesis to test.
- Original error: `Error: async hook stack has become corrupted (actual: 573357, expected: 573357)`
- Extensive static analysis of Node.js source code completed
- Key finding: `napi_delete_async_work` from within complete callback is the documented correct pattern
- Key finding: `EmitAsyncDestroy` is DEFERRED (via SetImmediate), does NOT pop async context
- Key finding: `CallbackScope` copies `async_context_` by value, so Work deletion doesn't affect values
- Key finding: `actual == expected` pattern (same integer displayed with `%.f`) suggests non-integer doubles or race condition
- Key finding: Only crashes on macOS x64 (never on Linux x64 or macOS arm64)
- Key finding: HandleScope accumulation — each `CREATE_WORK` call inside a complete callback creates `Local<>` handles that accumulate in the outer `HandleScope`
- Added `SQLITE3_DEBUG_ASYNC_HOOKS=1` env var for diagnostic logging in stress test
- Added macOS debug step in CI workflow
- **Next steps**: Try HandleScope fix, file Node.js bug report if needed

### SQLite Build Pipeline using sqlite-amalgamation-*.zip
- Switched from `sqlite-autoconf-*.tar.gz` to `sqlite-amalgamation-*.zip`
- Removed `tar` npm dependency
- Restored `action_before_build` target in `deps/sqlite3.gyp`
- Extraction now goes to `<(SHARED_INTERMEDIATE_DIR)` (build intermediate directory)
- `deps/extract.js` — pure Node.js zip extractor, accepts CLI arguments
- Updated `tools/bin/upgrade-sqlite.sh`

### ESM + CJS Dual Support Implementation
- CJS: `lib/sqlite3.js` → `lib/sqlite3-callback.js` + `lib/sqlite3-binding.js`
- ESM: `lib/sqlite3.mjs` → `lib/promise/` (SqliteDatabase, SqliteStatement, SqliteBackup)
- TypeScript definitions updated
- All 339 tests passing (277 CJS + 62 ESM)

### SQLite Version Bump Script
- `tools/bin/upgrade-sqlite.sh` downloads amalgamation zip, extracts, commits
- Version driven by `sqlite_version` in `deps/common-sqlite.gypi`

### fixed: queue processing deadlock in serialized mode
- Database::Process() now tracks `pending` counter before/after callback
- If `pending` unchanged and `locked` is true, operation was synchronous → reset `locked` and continue
- This prevents the queue from stalling when a synchronous operation (like `db.run()`) is queued in serialized mode

### Security Hardening Documentation
- Documented hardening flags in `memory-bank/build-system.md`
- Linux: RELRO, stack protector, FORTIFY_SOURCE, PIE, -fno-omit-frame-pointer
- macOS: PIE, hardened runtime
- Windows: CFG, CET compat

### NAPI Exception Handling
- `TRY_CATCH_CALL` macro handles `Napi::Error` exceptions from `napi_call_function`
- During Node.js/Electron shutdown, `g_env_shutting_down` flag prevents re-throwing exceptions

### Memory Bank Update
- Updated project-overview.md, build-system.md, decisionLog.md, progress.md

### Memory Bank Setup
- Created initial memory bank files

### Promisification Implementation (VERIFIED COMPLETE)
- `lib/promise/database.js` - SqliteDatabase class with all async methods returning Promises
- `lib/promise/statement.js` - SqliteStatement class with all async methods returning Promises
- `lib/promise/backup.js` - SqliteBackup class with step/finish returning Promises
- `lib/promise/index.js` - CommonJS entry point
- `lib/promise/index.mjs` - ESM entry point
- `lib/promise/index.d.ts` - TypeScript declarations
- All promise tests passing

### Project Setup
- Initial project structure and configuration

### Build System
- node-gyp based build with prebuildify
- SQLite amalgamation downloaded and extracted at build time

### Testing Infrastructure
- Mocha test framework with nyc coverage
- 339 tests passing (277 CJS + 62 ESM)
