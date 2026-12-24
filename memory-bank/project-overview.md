# Project Overview

## Project: @homeofthings/sqlite3

**Description**: Asynchronous, non-blocking SQLite3 bindings for Node.js

**Repository**: https://github.com/gms1/node-sqlite3 (forked from TryGhost/node-sqlite3)

**Package Name**: `@homeofthings/sqlite3`

**Node.js Version**: >=22.22.2

## Architecture

```
node-sqlite3/
├── lib/                        # JavaScript API layer
│   ├── sqlite3.js              # Main CJS entry point (thin wrapper)
│   ├── sqlite3-callback.js     # Callback API (Database, Statement, Backup classes)
│   ├── sqlite3.mjs             # ESM entry point (wraps CJS via native import)
│   ├── sqlite3-binding.js      # Native binding loader
│   ├── sqlite3.d.ts            # TypeScript declarations (main module)
│   ├── trace.js                # Stack trace augmentation for verbose mode
│   └── promise/                # Promise-based API wrappers
│       ├── index.js            # Promise CJS exports
│       ├── index.mjs           # Promise ESM entry point
│       ├── index.d.ts          # TypeScript declarations (promise subpath)
│       ├── database.js         # SqliteDatabase class
│       ├── statement.js        # SqliteStatement class
│       └── backup.js           # SqliteBackup class
├── src/                        # C++ native addon
│   ├── node_sqlite3.cc         # Main addon entry
│   ├── database.cc/h           # Database class
│   ├── statement.cc/h          # Statement class
│   ├── backup.cc/h             # Backup class
│   ├── async.h                 # Async work utilities
│   ├── macros.h                # Helper macros (ASSERT_STATUS, etc.)
│   └── threading.h             # Threading utilities
├── deps/                       # SQLite dependency
│   ├── sqlite3.gyp             # SQLite build config
│   ├── common-sqlite.gypi      # Common build config
│   ├── extract.js              # Pure Node.js zip extractor
│   └── sqlite-amalgamation-*.zip  # SQLite amalgamation zip (extracted at build time)
├── prebuilds/                  # Bundled prebuilt binaries (not in git, included in npm package)
├── test/                       # Test suite (mocha)
│   ├── esm.test.mjs            # ESM-specific tests
│   └── *.test.js               # CJS tests
├── docs/                       # Documentation
│   ├── API.md                  # API reference
│   ├── DEVELOP.md              # Development and release workflow
│   └── benchmarks/             # Committed internal benchmark reports
├── tools/                      # Development tools
│   ├── bin/                    # Utility scripts
│   │   ├── maintenance.sh      # Full maintenance cycle orchestrator
│   │   ├── benchmark-report.sh # Run internal comparison and write markdown report
│   │   ├── check-versions.sh   # Check pinned CI versions
│   │   ├── upgrade-deps.sh     # Dependency upgrade automation
│   │   └── upgrade-sqlite.sh   # SQLite version upgrade automation
│   ├── benchmark-drivers/      # Driver comparison benchmarks
│   └── benchmark-internal/     # Internal performance benchmarks
└── binding.gyp                 # node-gyp build configuration
```

## Key Components

### JavaScript Layer (lib/)

- **sqlite3-callback.js**: Callback API (Database, Statement, Backup classes, cached Database, verbose mode)
  - `Database` class with methods: `prepare`, `run`, `get`, `all`, `each`, `map`, `exec`, `close`
  - `Statement` class with methods: `bind`, `get`, `run`, `all`, `each`, `map`, `reset`, `finalize`
  - `Backup` class for database backup operations
  - Cached database support via `sqlite3.cached.Database`
  - Event emitter integration for `trace`, `profile`, `change` events

- **sqlite3.js**: Thin CJS wrapper that re-exports callback API and adds promise classes
  - Imports `sqlite3-callback.js` and attaches `SqliteDatabase`, `SqliteStatement`, `SqliteBackup`

- **sqlite3.mjs**: ESM entry point using native CJS→ESM interop
  - Imports CJS module directly and re-exports as default + named exports
  - Enables `import sqlite3 from '@homeofthings/sqlite3'` syntax

- **sqlite3-binding.js**: Loads the native addon using `node-gyp-build`
  - Passes project root (`path.join(__dirname, "..")`) since `node-gyp-build` looks for `prebuilds/` and `build/` relative to the passed directory
  - Resolves prebuilt binary from `prebuilds/` directory, falling back to `build/` directory
  - Local builds in `build/` take precedence over prebuilts; `npx node-gyp rebuild` forces a local build

- **trace.js**: Stack trace augmentation for verbose mode
  - Extends error stack traces to include operation context

- **promise/**: Promise-based API wrappers (modern async/await support)
  - `SqliteDatabase` class: `open()`, `close()`, `run()`, `get()`, `all()`, `each()`, `exec()`, `prepare()`, `backup()`
  - `SqliteStatement` class: `bind()`, `reset()`, `finalize()`, `run()`, `get()`, `all()`, `each()`
  - `SqliteBackup` class: `step()`, `finish()`
  - Transaction support: `beginTransaction()`, `commitTransaction()`, `rollbackTransaction()`
  - Static factory: `SqliteDatabase.open(filename, mode)`
  - `database.js` requires `sqlite3-callback.js` (not `sqlite3.js`) to avoid circular dependency

### Module System (CJS & ESM)

The package supports both CommonJS and ECMAScript Modules:

**CJS (CommonJS)**:
```javascript
const sqlite3 = require('@homeofthings/sqlite3');
const { SqliteDatabase } = require('@homeofthings/sqlite3/promise');
```

**ESM (ECMAScript Modules)**:
```javascript
import sqlite3 from '@homeofthings/sqlite3';
import { SqliteDatabase } from '@homeofthings/sqlite3/promise';
```

**Conditional exports** in `package.json` route to the appropriate entry point:
- `.` → `sqlite3.mjs` (ESM), `sqlite3.js` (CJS), `sqlite3.d.ts` (types)
- `./promise` → `promise/index.mjs` (ESM), `promise/index.js` (CJS), `promise/index.d.ts` (types)

### Native Layer (src/)

- **node_sqlite3.cc**: Module initialization, exports `Database`, `Statement`, `Backup` classes
- **database.cc/h**: Database implementation with async operations
- **statement.cc/h**: Prepared statement implementation
- **backup.cc/h**: Database backup implementation
- **macros.h**: Contains `ASSERT_STATUS` macro (enabled in DEBUG mode)

### Build System

- **binding.gyp**: node-gyp configuration
  - Builds `node_sqlite3` target
  - Links against SQLite (internal or external)
  - Defines `NAPI_VERSION` based on the target Node.js version

- **deps/common-sqlite.gypi**: Common build configurations
  - `Debug` configuration: disables `NDEBUG`, enables debug symbols
  - `Release` configuration: enables `NDEBUG`, optimizations

## Dependencies

### Runtime
- `node-addon-api`: ^8.7.0 - C++ NAPI wrapper
- `node-gyp-build`: ^4.8.4 - Native addon binary loader (resolves prebuilt or falls back to source build)

### Development
- `mocha`: 11.7.5 - Test framework
- `eslint`: ^10.2.0 - Linting
- `prebuildify`: ^6.0.1 - Prebuilt binary builder
- `tinybench`: ^6.0.0 - Benchmarking

### Peer
- `node-gyp`: 12.x - Native addon build tool

## SQLite Configuration

The SQLite build includes these extensions:
- `SQLITE_THREADSAFE=1` - Thread-safe
- `SQLITE_ENABLE_FTS3/4/5` - Full-text search
- `SQLITE_ENABLE_RTREE` - R-Tree index
- `SQLITE_ENABLE_DBSTAT_VTAB=1` - Database stats virtual table
- `SQLITE_ENABLE_MATH_FUNCTIONS` - Math functions

## Debug Mode

### JavaScript Debug Mode

```javascript
const sqlite3 = require('@homeofthings/sqlite3').verbose();
```

Enables extended stack traces for better error messages.

### Native Debug Build

```bash
# Build with debug configuration
node-gyp rebuild --debug

# Output: build/Debug/node_sqlite3.node
```

This enables:
- `DEBUG` and `_DEBUG` preprocessor macros
- `ASSERT_STATUS()` macro checks (see src/macros.h:140)
- Debug symbols
- No optimizations

## Module Resolution

The `node-gyp-build` package resolves the native addon in this order:
1. `build/Release/node_sqlite3.node` — local release build
2. `build/Debug/node_sqlite3.node` — local debug build
3. `prebuilds/<platform>-<arch>/@homeofthings+sqlite3.<libc>.node` — bundled prebuilt binary

Local builds take precedence over prebuilt binaries. To force a source build (which creates `build/Release/` and takes precedence), use `npx node-gyp rebuild`.

## Common Commands

```bash
# Install dependencies
yarn install

# Build native addon (uses prebuilt binary or falls back to node-gyp)
yarn install

# Rebuild native addon
yarn rebuild

# Build with debug configuration
node-gyp rebuild --debug

# Run tests (CJS + ESM)
yarn test

# Run only CJS tests
npx mocha -R spec --timeout 480000

# Run only ESM tests
node --experimental-vm-modules test/esm.test.mjs

# Build prebuilt binaries
yarn prebuild

# Run driver comparison benchmarks
cd tools/benchmark-drivers && npm install && node index.js

# Run internal benchmarks
yarn benchmark-internal

# Compare local build against a published version (default base: 7.0.3, 10 rounds)
yarn benchmark-compare

# Write a markdown comparison report to docs/benchmarks/
tools/bin/benchmark-report.sh
```

## CI/CD

The project uses three GitHub Actions workflows:

- **CI** (`.github/workflows/ci.yml`) — Build, test, and package across 12 targets (macOS x64/arm64, Linux x64/arm64, Windows x64/arm64 x Node 22/26) plus musl builds, packaging, and smoke tests
- **Publish** (`.github/workflows/publish.yml`) — Manual workflow to publish npm tarball from GitHub Release using OIDC/trusted publishing
- **Test npm Package** (`.github/workflows/test-npm-package.yml`) — Reusable workflow that smoke-tests the npm tarball on 4 platforms with CJS, ESM, and Promise API tests

See [Build System](build-system.md) for detailed CI/CD workflow documentation.

## Related Files

- [Build System](build-system.md) - Detailed build configuration and CI/CD workflows
- [Development Workflow](development.md) - Testing, contributing, and CI/CD pipeline
- [Decision Log](decisionLog.md) - Technical decisions including CI/CD pipeline design
