# Development Workflow

## Setup

### Prerequisites

- Node.js >=22.22.2
- Python 3 (for node-gyp)
- C++ compiler (gcc, clang, or MSVC)
- yarn or npm

### Installation

```bash
# Clone repository
git clone https://github.com/gms1/node-sqlite3.git
cd node-sqlite3

# Install dependencies
yarn install

# Build native addon (automatic during install, or manual)
yarn rebuild
```

## Testing

### Run All Tests

```bash
yarn test
```

This runs:
1. `node test/support/createdb.js` - Creates test database
2. `mocha -R spec --timeout 480000` - Runs CJS test suite
3. `node --experimental-vm-modules test/esm.test.mjs` - Runs ESM test suite

### Test Structure

```
test/
├── support/
│   ├── createdb.js      # Test database setup
│   ├── helper.js        # Test utilities
│   └── prepare.db       # Pre-populated test database
├── affected.test.js     # Affected rows tests
├── async_calls.test.js  # Async call tests
├── backup.test.js       # Backup API tests
├── blob.test.js         # BLOB handling tests
├── cache.test.js        # Cached database tests
├── constants.test.js    # Constants tests
├── database_fail.test.js # Database failure tests
├── each.test.js         # each() method tests
├── esm.test.mjs         # ESM-specific tests
├── exec.test.js         # exec() method tests
├── extension.test.js    # Extension loading tests
├── fts-content.test.js  # Full-text search tests
├── interrupt.test.js    # Interrupt tests
├── issue-108.test.js    # Regression tests
├── json.test.js         # JSON handling tests
├── limit.test.js        # LIMIT tests
├── map.test.js          # map() method tests
├── named_columns.test.js # Named columns tests
├── named_params.test.js  # Named parameters tests
├── null_error.test.js   # NULL error handling tests
├── open_close.test.js   # Open/close tests
├── other_objects.test.js # Other object tests
├── parallel_insert.test.js # Parallel insert tests
├── patching.test.js     # Patching tests
├── prepare.test.js      # prepare() method tests
├── profile.test.js      # Profile API tests
├── promise.test.js      # Promise API tests
├── rerun.test.js        # Rerun tests
├── scheduling.test.js   # Scheduling tests
├── serialization.test.js # Serialization tests
├── trace.test.js        # Trace API tests
├── unicode.test.js      # Unicode handling tests
├── update_hook.test.js  # Update hook tests
├── upsert.test.js       # UPSERT tests
└── verbose.test.js      # Verbose mode tests
```

### Running Specific Tests

```bash
# Run specific CJS test file
npx mocha test/verbose.test.js

# Run with specific reporter
npx mocha -R spec test/each.test.js

# Run with increased timeout
npx mocha --timeout 10000 test/blob.test.js

# Run ESM tests
node --experimental-vm-modules test/esm.test.mjs
```

## Debugging

### JavaScript Debug Mode

Enable extended stack traces:

```javascript
const sqlite3 = require('@homeofthings/sqlite3').verbose();
```

This adds context to error stack traces (see lib/trace.js).

### Native Debug Build

```bash
# Build with debug symbols
node-gyp rebuild --debug

# Output: build/Debug/node_sqlite3.node
```

### Debugging with LLDB/GDB

```bash
# Run Node with debugger
lldb -- node test/verbose.test.js

# Set breakpoint on native function
(lldb) b Database::Open
```

### Verbose Logging

The native addon supports trace and profile events:

```javascript
const db = new sqlite3.Database(':memory:');

db.on('trace', (sql) => {
  console.log('SQL:', sql);
});

db.on('profile', (sql, time) => {
  console.log('SQL:', sql, 'Time:', time, 'ms');
});
```

## Module Systems (CJS & ESM)

The package supports both CommonJS and ECMAScript Modules.

### CJS (CommonJS) — Traditional

```javascript
const sqlite3 = require('@homeofthings/sqlite3');
const { SqliteDatabase } = require('@homeofthings/sqlite3/promise');
```

### ESM (ECMAScript Modules) — Modern

```javascript
import sqlite3 from '@homeofthings/sqlite3';
import { SqliteDatabase } from '@homeofthings/sqlite3/promise';
```

ESM support uses the wrapper pattern: `.mjs` files use native CJS→ESM interop to import CJS modules directly, then re-export as ESM. 

### Architecture

- `lib/sqlite3-callback.js` — Callback API (core implementation)
- `lib/sqlite3.js` — CJS entry point (re-exports callback API + promise classes)
- `lib/sqlite3.mjs` — ESM entry point (wraps CJS via native import)
- `lib/promise/index.js` — Promise CJS exports
- `lib/promise/index.mjs` — Promise ESM entry point

The callback API was extracted into `sqlite3-callback.js` to avoid circular dependencies: `promise/database.js` requires `sqlite3-callback.js` (not `sqlite3.js`), breaking the cycle.

## Promise API

The project includes Promise-based wrappers for modern async/await support:

### Using Promise API

```javascript
const { SqliteDatabase } = require('@homeofthings/sqlite3/promise');

// Static factory method
const db = await SqliteDatabase.open(':memory:');

// Run queries
const result = await db.run('CREATE TABLE foo (id INT, name TEXT)');
const row = await db.get('SELECT * FROM foo WHERE id = ?', [1]);
const rows = await db.all('SELECT * FROM foo');

// Transactions
await db.beginTransaction();
await db.run('INSERT INTO foo VALUES (1, "test")');
await db.commitTransaction();

// Prepared statements
const stmt = await db.prepare('INSERT INTO foo VALUES (?, ?)');
await stmt.run(1, 'test');
await stmt.finalize();

// Close
await db.close();
```

### Promise Classes

| Class             | Description                     |
|-------------------|---------------------------------|
| `SqliteDatabase`  | Promise wrapper for `Database`  |
| `SqliteStatement` | Promise wrapper for `Statement` |
| `SqliteBackup`    | Promise wrapper for `Backup`    |

See [`lib/promise/`](../lib/promise/) for implementation details.

## Code Style

### Linting

```bash
yarn lint
```

Uses ESLint with configuration in `eslint.config.mjs`. Lints both `.js` and `.mjs` files.

### Code Style Guidelines

- Use `const` and `let` (not `var`)
- Use arrow functions for callbacks
- Use async/await where possible
- Follow existing naming conventions
- Add JSDoc comments for public APIs

## Tools

### SQLite Version Bump

The `tools/bin/upgrade-sqlite.sh` script automates upgrading the bundled SQLite version:

```bash
# Show usage
tools/bin/upgrade-sqlite.sh --help

# Preview without making changes
tools/bin/upgrade-sqlite.sh --dry-run

# Commit but don't push
tools/bin/upgrade-sqlite.sh --no-push

# Specify version explicitly
tools/bin/upgrade-sqlite.sh 3510400

# Skip cooldown period check
tools/bin/upgrade-sqlite.sh --force 3510400
```

## Benchmarks

### Driver Comparison Benchmarks

The `tools/benchmark-drivers` directory contains a comprehensive benchmark suite comparing different SQLite drivers:

```bash
cd tools/benchmark-drivers
npm install
node index.js
```

This compares `@homeofthings/sqlite3` against:
- `better-sqlite3` - Synchronous, high-performance
- `node:sqlite` - Built-in Node.js SQLite (v22.6.0+)

**Event Loop Utilization**: The benchmarks measure event loop availability:
- Sync drivers (`better-sqlite3`, `node:sqlite`): 0% - blocks completely
- Async drivers (`@homeofthings/sqlite3`): 100% - non-blocking

### Internal Benchmarks

Internal performance benchmarks are in `tools/benchmark-internal`:

```bash
yarn benchmark-internal
# or
node tools/benchmark-internal/run.js
```

The matrix covers `insert`, `get`, `all`, `each`, and `map` with prepared and unprepared variants. To compare the local build against a published npm version (default base: `7.0.3`, default 10 rounds with median aggregation):

```bash
yarn benchmark-compare
# or
node tools/benchmark-internal/compare.js --base 7.0.3
```

The base package is installed into `tools/temp/benchmark-versions/<version>` and reused on later runs. Both versions run in isolated child processes. Use `--filter <text>` on either runner to select a subset of benchmarks, and `--rounds <n>` on `compare.js` to change the number of rounds.

For a markdown report, run:

```bash
tools/bin/benchmark-report.sh
```

It runs `compare.js` with the default settings (`--base 7.0.3`, 10 rounds) and writes `docs/benchmarks/bench-<YYYY-MM-DD>-post-<version>.md`. `compare.js` itself supports `--markdown` (print to stdout) and `--output <file>` (write to a file, implies `--markdown`). `maintenance.sh` runs this automatically as step 2 (before the PR is created) on feature branches and commits the report separately; use `--skip-benchmark` to skip it. Run it manually after significant changes to the native addon in `src/`.

See [Project Overview](project-overview.md) and `tools/benchmark-internal/README.md` for details.

## Memory Leak Testing

Run the mocha suite against an ASAN/LSan-instrumented Debug build:

```bash
yarn test:asan
# or
node tools/asan/run.js
```

The runner builds `build/Debug/node_sqlite3.node` with Node's built-in `asan`
gyp variable (`node-gyp configure/build --debug --asan=1`), verifies the
`__asan` symbols and `libasan` dependency, temporarily hides
`build/Release/*.node` so `node-gyp-build` loads the Debug addon, and runs
mocha with `LD_PRELOAD` of `libasan.so`, `ASAN_OPTIONS=detect_leaks=1` and
`LSAN_OPTIONS=suppressions=tools/asan/lsan.supp`. The Release addon and default
node-gyp configuration are restored on exit or on `SIGINT`/`SIGTERM`.

Options:

- `--skip-build` — reuse the existing `build/Debug` ASAN binary
- `--grep <pattern>` — run matching tests only
- `--include-known-slow` — include the timing-sensitive serialization test
  (excluded by default because its hardcoded 2000 ms deadline is exceeded at
  `-O0` with ASAN; this is not a sanitizer failure)

The suite currently passes 338 tests under ASAN/LSan (the one excluded test
passes in the normal Release suite) with no LSan reports. Add narrow
suppressions to `tools/asan/lsan.supp` only for confirmed Node/V8/libuv false
positives. See `tools/asan/README.md` for details and cleanup behavior.

### Critical: Statement.finalize() Requires Callback

**IMPORTANT**: When using `stmt.finalize()` with queued operations (e.g., multiple `stmt.run()` calls inside `db.serialize()`), you **must** provide a callback to wait for operations to complete.

**Without callback (WRONG):**
```javascript
db.serialize(() => {
    const stmt = db.prepare('INSERT INTO foo VALUES (?, ?)');
    for (let i = 0; i < 10000; i++) {
        stmt.run(i, 'Row ' + i);
    }
    stmt.finalize(); // Returns immediately, cancels queued operations!
});
// Result: Only 1 row inserted, operations cancelled
```

**With callback (CORRECT):**
```javascript
db.serialize(() => {
    const stmt = db.prepare('INSERT INTO foo VALUES (?, ?)');
    for (let i = 0; i < 10000; i++) {
        stmt.run(i, 'Row ' + i);
    }
    stmt.finalize((err) => {
        if (err) throw err;
        // All 10,000 rows now inserted
    });
});
// Result: All 10,000 rows inserted
```

**Why this matters:**
- `finalize()` without a callback returns immediately
- Queued operations (`stmt.run()` calls) are cancelled when the statement is finalized
- This caused benchmark results to appear ~10x faster than reality because operations never completed
- Always use callbacks with `finalize()` when operations are queued

## Making Changes

**IMPORTANT**: After making any code changes, always run:
```bash
yarn lint --fix
yarn test
```

### Native Code Changes

1. Modify files in `src/`
2. Rebuild: `yarn rebuild`
3. Run lint: `yarn lint --fix`
4. Run tests: `yarn test`
5. For performance-relevant changes, run `tools/bin/benchmark-report.sh` and commit the report in `docs/benchmarks/`

### JavaScript Code Changes

1. Modify files in `lib/`
2. No rebuild needed
3. Run lint: `yarn lint --fix`
4. Run tests: `yarn test`

### Adding New Tests

1. Create `test/your-feature.test.js` (CJS) or `test/your-feature.test.mjs` (ESM)
2. Follow existing test patterns
3. Import helper from `./support/helper.js`
4. Run: `yarn test`

## Pull Request Guidelines

1. Fork the repository
2. Create a feature branch
3. Make changes with tests
4. Run linting: `yarn lint --fix`
5. Run tests: `yarn test`
6. Submit pull request

## CI/CD

The project uses GitHub Actions for continuous integration and release automation. See [Build System](build-system.md) for detailed CI/CD workflow documentation.

### CI Pipeline

On every PR and push to `main`, the CI workflow:

1. **Verifies version** — Tag version must match `package.json` version
2. **Lints** — `yarn lint` on ubuntu-latest with Node 26
3. **Builds & tests** — 12-target matrix across 6 OS/arch combos x 2 Node versions (22, 26)
   - On linux-x64 with Node 26, a final step after the artifact/release/Codecov uploads runs `yarn test:asan` (ASAN/LSan Debug build; 338 tests, timing-sensitive serialization test excluded)
4. **Builds musl binaries** — Docker-based Alpine builds for Linux musl (tag events only)
5. **Packages** — Merges all prebuilt binaries, creates npm tarball
6. **Smoke-tests** — Tests the npm tarball on 4 platforms with ESM + CJS + Promise API tests

### Release Process

1. `npm version <major|minor|patch>` — bumps version and creates git tag
2. `git push origin main --tags` — triggers CI to build all platforms and upload binaries to GitHub Release
3. Review the pre-release on GitHub
4. Manually trigger **Publish to npm** workflow with the tag

See [Development and Release Guide](../docs/DEVELOP.md) for the full release process.

### Debugging CI Failures

- **macOS async hook stack corruption**: The CI runs `async_hooks_stress.test.js` with `SQLITE3_DEBUG_ASYNC_HOOKS=1` on macOS to capture diagnostic output. See [Issues](issues.md) for root cause analysis.
- **Musl builds**: Use `tools/BinaryBuilder.Dockerfile` with Alpine. Check Docker build logs for compilation errors.
- **Version mismatch**: The `verify-version` job fails if the git tag doesn't match `package.json` version.

## Common Issues

### Build Fails on macOS

Ensure Xcode Command Line Tools are installed:

```bash
xcode-select --install
```

### Build Fails on Linux

Ensure build tools are installed:

```bash
# Ubuntu/Debian
sudo apt-get install build-essential python3

# Fedora
sudo dnf install gcc-c++ make python3
```

### Build Fails on Windows

Ensure Visual Studio Build Tools are installed with:
- Desktop development with C++
- Windows SDK

### Tests Fail with "database is locked"

Tests use in-memory databases by default. If using file-based databases, ensure proper cleanup.

### Native Module Version Mismatch

Rebuild for your Node.js version:

```bash
yarn rebuild
```

## Related Files

- [Project Overview](project-overview.md) - Architecture and components
- [Build System](build-system.md) - Build configuration and options
