# ASAN / LSan Test Runner

Runs the existing mocha test suite against a Debug build of the native addon
instrumented with AddressSanitizer and LeakSanitizer.

## Requirements

- Linux
- An uninstrumented Node.js binary (the addon is loaded with `LD_PRELOAD` of
  the ASAN runtime)
- GCC or Clang with the ASAN runtime (`libasan.so`)
- `nm` and `ldd` available for build verification

## Usage

```sh
yarn test:asan
```

The runner:

1. Resolves `libasan.so` (or uses `ASAN_LIBRARY` when set).
2. Configures and builds the addon as Debug with Node's built-in `asan` gyp
   variable:

   ```sh
   node-gyp configure --debug --asan=1
   node-gyp build --debug --asan=1
   ```

   No repository gyp files need to be modified. Node's `common.gypi` applies
   `-fsanitize=address` to both the addon and the bundled SQLite target.
3. Verifies that `build/Debug/node_sqlite3.node` contains `__asan` symbols and
   links `libasan`.
4. Temporarily renames `build/Release/*.node` to `*.asan-hidden` so
   `node-gyp-build` selects the Debug ASAN addon, and verifies the resolved
   build path.
5. Runs `test/support/createdb.js` when `test/support/big.db` is missing.
6. Runs mocha directly (without `nyc`) with `LD_PRELOAD`, `ASAN_OPTIONS` and
   `LSAN_OPTIONS`.
7. Restores the Release addon and resets the node-gyp configuration to its
   default Release/non-ASAN state.

### Options

```text
--skip-build           Reuse the existing build/Debug ASAN binary
--grep <pattern>       Only run tests whose title matches the pattern
--include-known-slow   Include the timing-sensitive serialization test
--help                 Show help
```

Examples:

```sh
yarn test:asan
yarn test:asan --grep open_close
yarn test:asan --skip-build --grep "open_close"
```

## Known timing-sensitive test

`test/serialization.test.js` contains a test that runs a 1,000,000-row
recursive CTE and asserts completion within a hardcoded 2000 ms timeout. At
`-O0` with ASAN it takes slightly over 2 seconds, so the runner excludes this
test by default:

```text
serialize() queue processing with synchronous operations
  should process queued operations after configure in serialized mode
```

This is a timing failure, not a sanitizer report. Pass
`--include-known-slow` to include it.

## LSan suppressions

`lsan.supp` is passed via `LSAN_OPTIONS=suppressions=<path>`. If a confirmed
Node.js/V8/libuv/OpenSSL false positive appears, add a narrow `leak:` pattern
and document it here. Avoid broad patterns that could mask allocations from
node_sqlite3 or SQLite.

Current suppressions:

- `leak:ossl_load_builtin_compressions` — in Node.js 26.13.x (OpenSSL startup),
  a 24-byte `CRYPTO_malloc` allocation in `ossl_load_builtin_compressions` is
  not freed before exit. The reported stack contains only Node.js/OpenSSL
  frames, no `node_sqlite3` or SQLite frames. Also caused the
  `uncatchable-exceptions` child scenario to exit with code 1 instead of 0,
  because the child inherits `ASAN_OPTIONS=detect_leaks=1`; the LSan report at
  process exit changed its exit status.

## Cleanup and interrupted runs

On normal completion, errors, `SIGINT` and `SIGTERM`, the runner restores
`build/Release/*.node` and resets node-gyp configuration. If the process is
killed with `SIGKILL` while Release files are hidden, restore them manually:

```sh
mv build/Release/node_sqlite3.node.asan-hidden build/Release/node_sqlite3.node
```

The Debug ASAN binary remains in `build/Debug/node_sqlite3.node`, so
`--skip-build` can be used for subsequent runs without rebuilding.
