# Benchmark Tools

This directory contains benchmark scripts to measure the performance of SQLite operations in `@homeofthings/sqlite3` using [tinybench](https://github.com/tinylibs/tinybench), and to compare the local build against a published npm version.

## Key Features

- **Proper setup/teardown separation**: Database creation, table creation, and data population happen in `beforeAll`/`beforeEach` (not measured)
- **Only actual operations measured**: The benchmark functions contain only the INSERT/SELECT operations
- **Prepared vs unprepared matrix**: Covers insert, get, all, each, and map using both a reused prepared `Statement` and one-shot `db.*` calls
- **Version comparison**: Installs a published `@homeofthings/sqlite3` version into `tools/temp` and runs current and base builds in isolated child processes
- **Warmup support**: tinybench includes warmup iterations to allow V8 optimization
- **Statistical accuracy**: Multiple iterations with mean, margin of error, and sample count

## Running Benchmarks

### Quick Start

Install dependencies (from project root):

```bash
yarn install
```

Run all benchmarks:

```bash
yarn benchmark-internal
# or
node tools/benchmark-internal/run.js
```

Run a subset by filtering on the full benchmark name:

```bash
node tools/benchmark-internal/run.js --filter "operations: get"
node tools/benchmark-internal/run.js --filter "insert:"
```

Show the available options:

```bash
node tools/benchmark-internal/run.js --help
```

### Comparing Against a Published Version

Compare the local build against a published npm version (default: `7.0.3`):

```bash
yarn benchmark-compare
# or
node tools/benchmark-internal/compare.js --base 7.0.3
```

The base package is installed with yarn into `tools/temp/benchmark-versions/<version>/` and reused on later runs. `--base` accepts either an exact version or a dist-tag such as `latest`. The comparison runner starts separate `run.js --json` child processes for the current build and for the base module so the two native modules never share a process.

By default, comparison runs 10 rounds in fixed current-then-base order and reports the median ops/sec for each benchmark. Use `--rounds <n>` to change the number of rounds.

Filter both runs:

```bash
node tools/benchmark-internal/compare.js --base 7.0.3 --filter "operations: all"
```

Run more rounds to reduce run-to-run variance:

```bash
node tools/benchmark-internal/compare.js --base 7.0.3 --rounds 10
```

Example comparison output:

```
Current: /path/to/node-sqlite3 (7.0.8)
Base:    /path/to/tools/temp/benchmark-versions/7.0.3/node_modules/@homeofthings/sqlite3 (7.0.3)
Ratio:   current / base ops/sec (> 1.00x means current is faster)
Rounds:  10 (median ops/sec)

Task Name                                   base ops/s   current ops/s    ratio  base rme current rme  base n current n
-----------------------------------------------------------------------------------------------------------------------
operations: stmt.get                         98252.94        92871.67    0.95x     1.43%       1.30%   23795     23019
operations: db.get                           46471.40        46804.70    1.01x     2.04%       8.38%   11364     11344
```

`rme` is the relative margin of error of the latency measurement (lower is better); `n` is the number of measured samples. Values shown in the table are medians across rounds.

Errors and missing APIs in the base version are shown as `n/a` and listed under `=== SKIPPED / ERRORS ===`.

### Markdown Reports

`compare.js` can also render the comparison as a markdown report:

```bash
node tools/benchmark-internal/compare.js --markdown
node tools/benchmark-internal/compare.js --output docs/benchmarks/report.md
```

`--output <file>` writes the report to a file and implies `--markdown`. The report includes a metadata table (date, current/base versions, rounds, Node version, platform, optional filter) followed by the benchmark results table and a skipped/errors section.

To run the comparison with the default settings and write it to `docs/benchmarks/bench-<YYYY-MM-DD>-post-<version>.md`, use the wrapper script:

```bash
tools/bin/benchmark-report.sh
```

The wrapper is called automatically by `tools/bin/maintenance.sh` before the PR is created and commits the generated report separately. Run it manually after significant changes to the native addon (`src/`).

### Options for run.js

- `--module <path>`: Load sqlite3 from the specified module directory instead of the repository root. The `BENCHMARK_SQLITE3_PATH` environment variable is also supported.
- `--filter <text>`: Only run benchmarks whose full name (`<prefix>: <name>`) contains the text (case-insensitive).
- `--json`: Print machine-readable results (used by `compare.js`).
- `--help`: Show usage.

## Benchmark Suites

### insert.js

Measures performance of different data insertion approaches (10,000 rows):

- `insert: literal file`: Executes SQL from `insert-transaction.sql` using `db.exec()` (table is created in `beforeEach`)
- `insert: transaction with two statements`: Uses parallelized statements within a transaction
- `insert: with transaction`: Uses a single prepared statement within a transaction
- `insert: without transaction`: Uses a prepared statement without an explicit transaction

### operations.js

Core operations matrix for insert, get, all, each, and map, using `db.*` for unprepared database calls and `stmt.*` for prepared statements:

- `operations: db.insert` / `operations: stmt.insert`: Inserts 10,000 rows inside a transaction; `db.insert` uses `db.run()` per row, `stmt.insert` reuses one `Statement`
- `operations: db.get` / `operations: stmt.get`: `SELECT id, txt FROM foo WHERE id = ?` using an indexed column while rotating through ids
- `operations: db.all` / `operations: stmt.all`: `SELECT id, txt FROM foo LIMIT 10000`
- `operations: db.each` / `operations: stmt.each`: Streaming `LIMIT 10000` rows via `each`
- `operations: db.map` / `operations: stmt.map`: `LIMIT 10000` rows converted via `map`

Prepared `stmt.*` benchmarks create the `Statement` once in `beforeAll` and reuse it across iterations. All select benchmarks use the 1,000,000-row database from `select-data.sql` plus an index on `foo(id)` for `get`.

## Benchmark Data Files

### insert-transaction.sql

Contains 10,000 INSERT statements wrapped in a transaction for the `insert: literal file` benchmark.

### select-data.sql

Populates an in-memory database with 1,000,000 rows (`foo(id INT, txt TEXT)`) using 1,000 bulk `INSERT ... SELECT` statements over a power-of-two numbers table, followed by `COMMIT`.

## Architecture

### Suite Module Format

Each suite module exports a `prefix` and a `benchmarks` object. Each benchmark has `fn` plus optional `options` and lifecycle hooks:

```javascript
const { loadSqlite3 } = require('./module');
const sqlite3 = loadSqlite3();

module.exports = {
    prefix: 'example',
    benchmarks: {
        'benchmark name': (() => {
            let db = null;

            return {
                options: { iterations: 5, time: 300 },
                async beforeEach() {
                    // Setup - NOT measured
                    db = new sqlite3.Database(':memory:');
                },
                async fn() {
                    // Operation - MEASURED
                },
                async afterEach() {
                    // Teardown - NOT measured
                    await promisifyClose(db);
                },
            };
        })(),
    },
};
```

### Module Loading

`module.js` resolves the module path from `--module`, `BENCHMARK_SQLITE3_PATH`, or the repository root, and loads the sqlite3 package once per process. This allows the same benchmark code to run against the local build or a published package installed under `tools/temp`.

### Per-Benchmark Options

tinybench options are merged per benchmark in `run.js`:

```javascript
const benchOptions = { ...DEFAULT_OPTIONS, ...(benchmark.options || {}) };
```

Suites use tighter `iterations`/`time` budgets for expensive operations (transactions and 10k/1M row queries) and higher sample counts for fast lookup operations.

## Adding New Benchmarks

1. Create a new JavaScript file in this directory (e.g., `update.js`) using `loadSqlite3()` from `./module`
2. Export a `prefix` and a `benchmarks` object as shown above
3. Register the suite in `loadSuites()` in `run.js`
4. Add documentation for the benchmark in this README

## Notes

- Benchmarks run in-memory (`:memory:`) by default for faster execution
- Results may vary based on your hardware and system configuration
- tinybench runs until both the time budget and minimum iteration count are satisfied
- Warmup iterations allow V8 to optimize the code before measurement
- For meaningful comparisons, run benchmarks multiple times and compare the results

## Dependencies

- `tinybench`: ^6.0.0 - Modern benchmark library with proper setup/teardown support
