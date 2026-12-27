# API Documentation

This document describes the API for `@homeofthings/sqlite3`, a Node.js binding for SQLite3.

## Table of Contents

- [Installation](#installation)
- [Quick Start](#quick-start)
- [Module Systems (CJS & ESM)](#module-systems-cjs--esm)
- [Callback API](#callback-api)
  - [Database Class](#database-class-callback)
  - [Statement Class](#statement-class-callback)
  - [Backup Class](#backup-class-callback)
- [Promise API](#promise-api)
  - [SqliteDatabase Class](#sqlitedatabase-class-promise)
  - [SqliteStatement Class](#sqlitestatement-class-promise)
  - [SqliteBackup Class](#sqlitebackup-class-promise)
- [Errors](#errors)
- [Constants](#constants)
- [Numbers and Type Affinity](#numbers-and-type-affinity)
- [Events](#events)

## Installation

```bash
npm install @homeofthings/sqlite3
# or
yarn add @homeofthings/sqlite3
```

## Quick Start

### Callback-based API (Traditional)

```javascript
const sqlite3 = require('@homeofthings/sqlite3').verbose();
const db = new sqlite3.Database(':memory:');

db.serialize(() => {
    db.run("CREATE TABLE users (id INT, name TEXT)");
    db.run("INSERT INTO users VALUES (1, 'Alice')");
    
    db.each("SELECT * FROM users", (err, row) => {
        console.log(row.id, row.name);
    });
});

db.close();
```

### Promise-based API (Modern)

```javascript
const { SqliteDatabase } = require('@homeofthings/sqlite3');

async function main() {
    const db = await SqliteDatabase.open(':memory:');
    
    await db.run("CREATE TABLE users (id INT, name TEXT)");
    await db.run("INSERT INTO users VALUES (1, 'Alice')");
    
    const rows = await db.all("SELECT * FROM users");
    console.log(rows);
    
    await db.close();
}

main().catch(console.error);
```

---

## Module Systems (CJS & ESM)

This package supports both CommonJS (CJS) and ECMAScript Modules (ESM) via conditional exports in `package.json`.

### CJS (CommonJS) — Traditional

```javascript
// Default import
const sqlite3 = require('@homeofthings/sqlite3');

// Destructured import
const { Database, SqliteDatabase, OPEN_CREATE } = require('@homeofthings/sqlite3');

// Promise subpath import
const { SqliteDatabase } = require('@homeofthings/sqlite3/promise');
```

### ESM (ECMAScript Modules) — Modern

```javascript
// Default import
import sqlite3 from '@homeofthings/sqlite3';

// Named imports
import { Database, OPEN_CREATE, SqliteDatabase } from '@homeofthings/sqlite3';

// Promise subpath import
import { SqliteDatabase } from '@homeofthings/sqlite3/promise';
```

> **Note:** The ESM wrappers use native CJS→ESM interop (`import` from `.js` files), so ESM imports work seamlessly alongside CJS requires. Both module systems share the same underlying native addon instance.

---

## Callback API

The traditional callback-based API is compatible with the original `node-sqlite3` API.

> **Warning:** Do not throw out of an asynchronous callback (completion callbacks, row callbacks, event handlers). Such callbacks run later from the native event loop, outside any `try`/`catch` wrapping the API call, so a throw escaping the callback becomes an uncatchable exception (Node.js `uncaughtException`) and may leave the database, statement, or backup wedged. Handle errors inside the callback body itself (for example with its own `try`/`catch`) instead of letting them escape.

### Database Class (Callback)

#### Constructor

```javascript
const sqlite3 = require('@homeofthings/sqlite3');
const db = new sqlite3.Database(filename, [mode], [callback]);
```

**Parameters:**
- `filename` (string): Path to the database file, or `':memory:'` for an in-memory database
- `mode` (number, optional): Opening mode flags. Default is `OPEN_READWRITE | OPEN_CREATE`
- `callback` (function, optional): Called when the database is opened

**Example:**
```javascript
const db = new sqlite3.Database('mydb.sqlite', (err) => {
    if (err) console.error(err.message);
    else console.log('Connected to database');
});
```

#### Database.open

Opens a database connection. This is typically done via the constructor.

```javascript
db.open(filename, [mode], [callback]);
```

#### Database.close

Closes the database connection.

```javascript
db.close([callback]);
```

**Example:**
```javascript
db.close((err) => {
    if (err) console.error(err.message);
    else console.log('Database closed');
});
```

#### Database.run

Executes a SQL statement and returns the result.

```javascript
db.run(sql, [params...], [callback]);
```

**Parameters:**
- `sql` (string): SQL query to execute
- `params` (any, optional): Parameters to bind to the query
- `callback` (function, optional): Called with `this.lastID` and `this.changes`

**Example:**
```javascript
db.run("INSERT INTO users VALUES (?, ?)", [1, 'Alice'], function(err) {
    if (err) return console.error(err);
    console.log(`Inserted row with ID ${this.lastID}`);
    console.log(`Rows affected: ${this.changes}`);
});
```

#### Database.get

Executes a SQL query and returns the first row.

```javascript
db.get(sql, [params...], [callback]);
```

**Example:**
```javascript
db.get("SELECT * FROM users WHERE id = ?", [1], (err, row) => {
    if (err) return console.error(err);
    console.log(row);
});
```

#### Database.all

Executes a SQL query and returns all rows.

```javascript
db.all(sql, [params...], [callback]);
```

**Example:**
```javascript
db.all("SELECT * FROM users", (err, rows) => {
    if (err) return console.error(err);
    rows.forEach(row => console.log(row));
});
```

#### Database.each

Executes a SQL query and calls a callback for each row.

```javascript
db.each(sql, [params...], callback, [complete]);
```

**Parameters:**
- `sql` (string): SQL query to execute
- `params` (any, optional): Parameters to bind to the query
- `callback` (function): Called for each row with `(err, row)`
- `complete` (function, optional): Called when all rows have been processed with `(err, count)`

**Example:**
```javascript
db.each("SELECT * FROM users", (err, row) => {
    if (err) console.error(err);
    else console.log(row);
}, (err, count) => {
    console.log(`Processed ${count} rows`);
});
```

#### Database.map

Executes a SQL query and calls a callback with an object keyed by the first selected column.

```javascript
db.map(sql, [params...], callback);
```

**Parameters:**
- `sql` (string): SQL query to execute
- `params` (any, optional): Parameters to bind to the query
- `callback` (function): Called with `(err, map)`

**Result shape:**
- One selected column: `map[firstColumn] = undefined`
- Two selected columns: `map[firstColumn] = secondColumn`
- Three or more selected columns: `map[firstColumn] = row` (the full row object)
- No rows: `{}`

Duplicate first-column values overwrite earlier entries.

**Example:**
```javascript
db.map("SELECT id, name FROM users", (err, usersById) => {
    if (err) return console.error(err);
    console.log(usersById); // { 1: 'Alice', 2: 'Bob' }
});
```

#### Database.exec

Executes multiple SQL statements separated by semicolons.

```javascript
db.exec(sql, [callback]);
```

**Example:**
```javascript
db.exec(`
    CREATE TABLE users (id INT, name TEXT);
    INSERT INTO users VALUES (1, 'Alice');
    INSERT INTO users VALUES (2, 'Bob');
`, (err) => {
    if (err) console.error(err);
});
```

#### Database.prepare

Prepares a SQL statement for repeated execution.

```javascript
const stmt = db.prepare(sql, [params...], [callback]);
```

**Example:**
```javascript
const stmt = db.prepare("INSERT INTO users VALUES (?, ?)");
stmt.run(1, 'Alice');
stmt.run(2, 'Bob');
stmt.finalize();
```

#### Database.serialize

Runs operations in serialized mode (one at a time).

```javascript
db.serialize([callback]);
```

**Example:**
```javascript
db.serialize(() => {
    db.run("CREATE TABLE users (id INT, name TEXT)");
    db.run("INSERT INTO users VALUES (1, 'Alice')");
});
```

#### Database.parallelize

Runs operations in parallel mode.

```javascript
db.parallelize([callback]);
```

#### Database.backup

Creates a backup of the database.

```javascript
const backup = db.backup(filename, [callback]);
// or with full control:
const backup = db.backup(filename, destName, sourceName, filenameIsDest, [callback]);
```

**Parameters:**
- `filename` (string): Path to the backup file
- `destName` (string): Name of the destination database (default: 'main')
- `sourceName` (string): Name of the source database (default: 'main')
- `filenameIsDest` (boolean): Whether filename is the destination (default: true)
- `callback` (function, optional): Called when backup is initialized

#### Database.loadExtension

Loads a SQLite extension.

```javascript
db.loadExtension(filename, [callback]);
```

#### Database.interrupt

Interrupts the currently running SQL operation. An idle open transaction is not interrupted.

```javascript
db.interrupt();
```

#### Database.wait

Waits for the database to be ready.

```javascript
db.wait(callback);
```

#### Database.configure

Configures database options.

```javascript
db.configure(option, value);
db.configure('limit', id, value);
```

**Options:**
- `'trace'`: toggles SQL statement tracing; requires a second argument, which is ignored. Tracing events are emitted as `'trace'` (normally registered with `db.on('trace', listener)`).
- `'profile'`: toggles statement timing; requires a second argument, which is ignored. Profile events are emitted as `'profile'` with `(sql, time)`.
- `'busyTimeout'`: busy timeout in milliseconds (`number`).
- `'limit'`: `db.configure('limit', id, value)` sets a SQLite limit (`number`, `number`); requires three arguments.
- `'change'`: toggles row change events; requires a second argument, which is ignored. Change events are emitted as `'change'` (normally registered with `db.on('change', listener)`).

### Statement Class (Callback)

A prepared statement object returned by `db.prepare()`.

#### Statement.bind

Binds parameters to the prepared statement.

```javascript
stmt.bind([params...], [callback]);
```

**Example:**
```javascript
const stmt = db.prepare("SELECT * FROM users WHERE id = ?");
stmt.bind(1, (err) => {
    if (err) console.error(err);
});
```

#### Statement.reset

Resets the prepared statement cursor, preserving bound parameters.

```javascript
stmt.reset([callback]);
```

#### Statement.run

Executes the prepared statement.

```javascript
stmt.run([params...], [callback]);
```

**Example:**
```javascript
const stmt = db.prepare("INSERT INTO users VALUES (?, ?)");
stmt.run(1, 'Alice', function(err) {
    console.log(`Inserted ID: ${this.lastID}`);
});
```

#### Statement.get

Executes the prepared statement and returns the first row.

```javascript
stmt.get([params...], [callback]);
```

#### Statement.all

Executes the prepared statement and returns all rows.

```javascript
stmt.all([params...], [callback]);
```

#### Statement.each

Executes the prepared statement and calls a callback for each row.

```javascript
stmt.each([params...], callback, [complete]);
```

#### Statement.map

Executes the prepared statement and calls a callback with an object keyed by the first selected column, using the same result shape as [`Database.map`](#databasemap).

```javascript
stmt.map([params...], callback);
```

**Example:**
```javascript
const stmt = db.prepare("SELECT id, name FROM users");
stmt.map((err, usersById) => {
    if (err) return console.error(err);
    console.log(usersById); // { 1: 'Alice', 2: 'Bob' }
});
stmt.finalize();
```

`map()` is available only in the callback API; `SqliteDatabase` and `SqliteStatement` do not provide a `map()` method, and it is not declared in the TypeScript definitions.

#### Statement.finalize

Finalizes the prepared statement, freeing resources.

> **Important:** You MUST finalize all prepared statements before closing the database.
> If you attempt to close a database with unfinalized statements, you will get:
> `SQLITE_BUSY: unable to close due to unfinalised statements`

```javascript
stmt.finalize([callback]);
```

### Backup Class (Callback)

A backup object returned by `db.backup()`.

#### Backup.step

Copies the next page or all remaining pages.

```javascript
backup.step([pages], [callback]);
```

**Parameters:**
- `pages` (number, optional): Number of pages to copy. Default: -1 (all remaining)

#### Backup.finish

Finishes the backup operation.

```javascript
backup.finish([callback]);
```

**Properties:**
- `idle` (boolean): True if backup is idle
- `completed` (boolean): True if backup is completed
- `failed` (boolean): True if backup has failed
- `remaining` (number): Remaining pages to copy
- `pageCount` (number): Total number of pages

---

## Promise API

The Promise-based API provides a modern interface using async/await syntax.

### SqliteDatabase Class (Promise)

A Promise-based wrapper around the Database class.

#### SqliteDatabase.open (Static Factory Method)

Creates and opens a new database connection.

```javascript
const db = await SqliteDatabase.open(filename, [mode]);
```

**Parameters:**
- `filename` (string): Path to the database file, or `':memory:'` for in-memory
- `mode` (number, optional): Opening mode flags

**Returns:** `Promise<SqliteDatabase>`

**Example:**
```javascript
const { SqliteDatabase } = require('@homeofthings/sqlite3');

const db = await SqliteDatabase.open(':memory:');
// or with mode
const db = await SqliteDatabase.open('mydb.sqlite', sqlite3.OPEN_READONLY);
```

#### SqliteDatabase Constructor + open

Alternative way to create a database instance.

```javascript
const db = new SqliteDatabase();
await db.open(filename, [mode]);
```

#### SqliteDatabase.close

Closes the database connection.

```javascript
await db.close();
```

**Returns:** `Promise<void>`

#### SqliteDatabase.isOpen

Tests if the connection is open.

```javascript
const open = db.isOpen(); // boolean
```

#### SqliteDatabase.run

Executes a SQL statement.

```javascript
const result = await db.run(sql, [params]);
```

**Parameters:**
- `sql` (string): SQL statement
- `params` (any, optional): Parameters to bind

**Returns:** `Promise<{ lastID: number, changes: number }>`

`lastID` is the connection's last inserted rowid from `sqlite3_last_insert_rowid()` as a JS number, so it is lossy above `2^53 - 1` and is unchanged by UPDATE/DELETE. `changes` is the number of rows modified by the statement.

**Example:**
```javascript
const result = await db.run("INSERT INTO users VALUES (?, ?)", [1, 'Alice']);
console.log(`Inserted ID: ${result.lastID}, Changes: ${result.changes}`);
```

#### SqliteDatabase.get

Executes a query and returns the first row.

```javascript
const row = await db.get(sql, [params]);
```

**Returns:** `Promise<T | undefined>`

**Example:**
```javascript
const user = await db.get("SELECT * FROM users WHERE id = ?", [1]);
if (user) {
    console.log(user.name);
}
```

#### SqliteDatabase.all

Executes a query and returns all rows.

```javascript
const rows = await db.all(sql, [params]);
```

**Returns:** `Promise<T[]>`

**Example:**
```javascript
const users = await db.all("SELECT * FROM users");
users.forEach(user => console.log(user.name));
```

#### SqliteDatabase.each

Executes a query and calls a callback for each row.

```javascript
const count = await db.each(sql, [params], callback);
```

**Parameters:**
- `sql` (string): SQL query
- `params` (any, optional): Parameters to bind
- `callback` (function): Called for each row with `(err, row)`

**Returns:** `Promise<number>` - Number of rows processed

**Example:**
```javascript
const count = await db.each("SELECT * FROM users", (err, row) => {
    console.log(row.name);
});
console.log(`Processed ${count} rows`);
```

#### SqliteDatabase.exec

Executes multiple SQL statements.

```javascript
await db.exec(sql);
```

**Returns:** `Promise<void>`

#### SqliteDatabase.prepare

Prepares a SQL statement.

```javascript
const stmt = await db.prepare(sql, [params]);
```

**Returns:** `Promise<SqliteStatement>`

**Example:**
```javascript
const stmt = await db.prepare("INSERT INTO users VALUES (?, ?)");
await stmt.run([1, 'Alice']);
await stmt.run([2, 'Bob']);
await stmt.finalize();
```

#### SqliteDatabase.serialize

Runs operations in serialized mode.

```javascript
db.serialize([callback]);
```

#### SqliteDatabase.parallelize

Runs operations in parallel mode.

```javascript
db.parallelize([callback]);
```

#### SqliteDatabase.transactionalize

Runs a callback inside a transaction.

```javascript
const result = await db.transactionalize(async () => {
    await db.run("INSERT INTO users VALUES (?, ?)", [1, 'Alice']);
    await db.run("INSERT INTO logs VALUES (?, ?)", [1, 'created']);
    return 'done';
});
```

**Returns:** `Promise<T>` - The result of the callback

#### Transaction Methods

```javascript
await db.beginTransaction();    // BEGIN IMMEDIATE TRANSACTION
await db.commitTransaction();   // COMMIT TRANSACTION
await db.rollbackTransaction(); // ROLLBACK TRANSACTION
await db.endTransaction(commit); // COMMIT or ROLLBACK (ignores "no transaction" errors)
```

> **Important: Transaction Isolation Limitations**
>
> SQLite provides isolation between **different database connections**, but **NOT** between operations on the **same connection**.
>
> **Key behaviors:**
> - `beginTransaction()` uses `BEGIN IMMEDIATE TRANSACTION` which acquires a write lock immediately
> - If another connection tries to start a transaction while one is active, it will fail with `SQLITE_BUSY: database is locked`
> - This is expected SQLite behavior and prevents deadlocks
>
> **For concurrent transactions with isolation:**
> ```javascript
> // Option 1: Sequential on same connection (recommended)
> await db.transactionalize(async () => { /* ... */ });
> await db.transactionalize(async () => { /* ... */ });
>
> // Option 2: Separate connections with retry logic
> const db1 = await SqliteDatabase.open('my.db');
> const db2 = await SqliteDatabase.open('my.db');
>
> // Transactions on db1 and db2 are isolated from each other
> // But concurrent write transactions will fail with SQLITE_BUSY
> // You must handle this error in your application:
> try {
>     await db2.beginTransaction();
> } catch (err) {
>     if (err.message.includes('SQLITE_BUSY') || err.message.includes('database is locked')) {
>         // Wait and retry, or queue the operation
>         await new Promise(resolve => setTimeout(resolve, 100));
>         // retry...
>     }
> }
> ```
>
> See [SQLite Isolation Documentation](https://www.sqlite.org/isolation.html) for more details.

#### SqliteDatabase.backup

Creates a backup of the database.

```javascript
const backup = await db.backup(filename, [filenameIsDest], [destName], [sourceName]);
```

**Returns:** `Promise<SqliteBackup>`

#### SqliteDatabase.loadExtension

Loads a SQLite extension.

```javascript
await db.loadExtension(filename);
```

#### SqliteDatabase.wait

Waits for the database to be ready.

```javascript
await db.wait();
```

#### SqliteDatabase.interrupt

Interrupts the currently running SQL operation.

```javascript
db.interrupt();
```

#### SqliteDatabase.configure

Configures database options. See [`Database.configure`](#databaseconfigure) for the available options. This wrapper forwards only `option` and `value`, so the three-argument `'limit'` option is not supported here.

```javascript
db.configure(option, value);
```

#### Event Methods

```javascript
db.on(event, listener);        // Register event listener
db.off(event, listener);       // Remove event listener
db.removeAllListeners([event]); // Remove all listeners
```

### SqliteStatement Class (Promise)

A Promise-based wrapper around the Statement class.

#### SqliteStatement.bind

Binds parameters to the prepared statement.

```javascript
stmt.bind(param1, param2, ...); // Returns this for chaining
```

#### SqliteStatement.reset

Resets the statement cursor.

```javascript
await stmt.reset();
```

#### SqliteStatement.run

Executes the prepared statement.

```javascript
const result = await stmt.run([params]);
```

**Returns:** `Promise<{ lastID: number, changes: number }>`

#### SqliteStatement.get

Executes the statement and returns the first row.

```javascript
const row = await stmt.get([params]);
```

**Returns:** `Promise<T | undefined>`

#### SqliteStatement.all

Executes the statement and returns all rows.

```javascript
const rows = await stmt.all([params]);
```

**Returns:** `Promise<T[]>`

#### SqliteStatement.each

Executes the statement and calls a callback for each row.

```javascript
const count = await stmt.each([params], callback);
```

**Returns:** `Promise<number>`

#### SqliteStatement.finalize

Finalizes the statement.

> **Important:** You MUST finalize all prepared statements before closing the database.
> If you attempt to close a database with unfinalized statements, you will get:
> `SQLITE_BUSY: unable to close due to unfinalised statements`

```javascript
await stmt.finalize();
```

### SqliteBackup Class (Promise)

A Promise-based wrapper around the Backup class.

#### Properties

- `idle` (boolean): True if backup is idle
- `completed` (boolean): True if backup is completed
- `failed` (boolean): True if backup has failed
- `remaining` (number): Remaining pages to copy
- `pageCount` (number): Total number of pages
- `progress` (number): Progress as percentage (0-100)

#### SqliteBackup.step

Copies pages during backup.

```javascript
await backup.step([pages]);
```

**Parameters:**
- `pages` (number, optional): Number of pages to copy. Default: -1 (all remaining)

**Returns:** `Promise<void>`

#### SqliteBackup.finish

Finishes the backup.

```javascript
backup.finish(); // Synchronous
```

---

## Errors

Errors passed to callbacks, emitted via the `'error'` event, or used to reject promises are `Error` instances with additional properties:

```javascript
db.get('SELECT * FROM missing', (err) => {
    if (err) {
        console.log(err.message);       // "SQLITE_ERROR: no such table: missing"
        console.log(err.code);          // "SQLITE_ERROR"
        console.log(err.errno);         // 1 (sqlite3.ERROR)
        console.log(err.errnoExtended); // 1
    }
});
```

- `errno` — primary numeric SQLite result code, compare against the exported constants, e.g. `err.errno === sqlite3.BUSY`
- `errnoExtended` — extended numeric SQLite result code, e.g. `sqlite3.CONSTRAINT_UNIQUE` (`2067`, `SQLITE_CONSTRAINT_UNIQUE`) for a UNIQUE constraint violation while `errno` is `19` (`sqlite3.CONSTRAINT`). Equals `errno` when SQLite has no extended variant for the error.
- `code` — string name of the primary SQLite result code, e.g. `'SQLITE_ERROR'` or `'SQLITE_INTERRUPT'`
- `message` — `"<code>: <SQLite error message>"`

`errno` and `code` report the primary result code (see [Constants](#constants)). Constants for extended constraint result codes are exported as well; a constant is `undefined` if the linked SQLite version does not define it. Errors raised by the JavaScript layer itself or by the native layer for an already closed database, finalized statement or finished backup carry `errno`, `errnoExtended` and `code` set to `sqlite3.MISUSE` (`21`) and `'SQLITE_MISUSE'`.

---

## Constants

The following constants are available on the exported module:

```javascript
const sqlite3 = require('@homeofthings/sqlite3');

// Open flags
sqlite3.OPEN_READONLY;   // 0x00000001
sqlite3.OPEN_READWRITE;  // 0x00000002
sqlite3.OPEN_CREATE;     // 0x00000004
sqlite3.OPEN_URI;        // 0x00000040
sqlite3.OPEN_MEMORY;     // 0x00000080
sqlite3.OPEN_NOFOLLOW;   // 0x01000000

// Error codes
sqlite3.OK;              // 0
sqlite3.ERROR;           // 1
sqlite3.INTERNAL;        // 2
sqlite3.PERM;            // 3
sqlite3.ABORT;           // 4
sqlite3.BUSY;            // 5
sqlite3.LOCKED;          // 6
sqlite3.NOMEM;           // 7
sqlite3.READONLY;        // 8
sqlite3.INTERRUPT;       // 9
sqlite3.IOERR;           // 10
sqlite3.CORRUPT;         // 11
sqlite3.NOTFOUND;        // 12
sqlite3.FULL;            // 13
sqlite3.CANTOPEN;        // 14
sqlite3.PROTOCOL;        // 15
sqlite3.EMPTY;           // 16
sqlite3.SCHEMA;          // 17
sqlite3.TOOBIG;          // 18
sqlite3.CONSTRAINT;            // 19
sqlite3.CONSTRAINT_CHECK;      // 275  (SQLITE_CONSTRAINT | (1<<8))
sqlite3.CONSTRAINT_COMMITHOOK; // 531  (SQLITE_CONSTRAINT | (2<<8))
sqlite3.CONSTRAINT_FOREIGNKEY; // 787  (SQLITE_CONSTRAINT | (3<<8))
sqlite3.CONSTRAINT_FUNCTION;   // 1043 (SQLITE_CONSTRAINT | (4<<8))
sqlite3.CONSTRAINT_NOTNULL;    // 1299 (SQLITE_CONSTRAINT | (5<<8))
sqlite3.CONSTRAINT_PRIMARYKEY; // 1555 (SQLITE_CONSTRAINT | (6<<8))
sqlite3.CONSTRAINT_TRIGGER;    // 1811 (SQLITE_CONSTRAINT | (7<<8))
sqlite3.CONSTRAINT_UNIQUE;     // 2067 (SQLITE_CONSTRAINT | (8<<8))
sqlite3.CONSTRAINT_VTAB;       // 2323 (SQLITE_CONSTRAINT | (9<<8))
sqlite3.CONSTRAINT_ROWID;      // 2579 (SQLITE_CONSTRAINT |(10<<8))
sqlite3.CONSTRAINT_PINNED;     // 2835 (SQLITE_CONSTRAINT |(11<<8))
sqlite3.CONSTRAINT_DATATYPE;   // 3091 (SQLITE_CONSTRAINT |(12<<8))
sqlite3.MISMATCH;              // 20
sqlite3.MISUSE;                // 21
sqlite3.NOLFS;                 // 22
sqlite3.AUTH;                  // 23
sqlite3.FORMAT;                // 24
sqlite3.RANGE;                 // 25
sqlite3.NOTADB;                // 26
```

---

## Numbers and Type Affinity

When a JS `number` type (an IEEE 754 double) is bound as a statement parameter, SQLite stores it according to the column affinity:

| Column affinity | `42`      | `2147483648` | `1.5`  | `1e20` |
|-----------------|-----------|--------------|--------|--------|
| `INTEGER`       | `integer` | `integer`    | `real` | `real` |
| `NUMERIC`       | `integer` | `integer`    | `real` | `real` |
| `REAL`          | `real`    | `real`       | `real` | `real` |

`INTEGER` and `NUMERIC` affinity store a number as `integer` when it has no fractional part and fits in a signed 64-bit integer; a fractional value or one outside that range is stored as `real`. `REAL` affinity stores every number as `real`.

On read, SQLite `INTEGER` values are fetched as 64-bit integers and converted to JS numbers, and `REAL` values are fetched as doubles. Both are plain JS numbers and are not distinguishable in JavaScript. If an integer exceeds the precision of a JS number (2^53), it is returned with loss and no error is thrown:

```javascript
// value stored in the database: 9223372036854775807
const row = await db.get('SELECT v FROM t');
row.v; // 9223372036854776000
```

`typeof(v)` in SQL still reports `integer` for the stored 64-bit integer, regardless of the JS precision loss.

---

## Events

The Database class extends EventEmitter and emits the following events:

### 'open'

Emitted when the database is opened successfully.

```javascript
db.on('open', () => {
    console.log('Database opened');
});
```

### 'close'

Emitted when the database is closed.

```javascript
db.on('close', () => {
    console.log('Database closed');
});
```

### 'error'

Emitted when an error occurs.

```javascript
db.on('error', (err) => {
    console.error('Database error:', err);
});
```

### 'trace'

Emitted for each SQL statement executed (when tracing is enabled).

```javascript
db.on('trace', (sql) => {
    console.log('Executing:', sql);
});
```

### 'profile'

Emitted with timing information for each SQL statement (when profiling is enabled).

```javascript
db.on('profile', (sql, time) => {
    console.log(`Executed: ${sql} in ${time}ms`);
});
```

### 'change'

Emitted when data is modified (INSERT, UPDATE, DELETE).

```javascript
db.on('change', (type, database, table, rowid) => {
    console.log(`Change type: ${type}, Table: ${table}, RowID: ${rowid}`);
});
```

---

## Cached Database

For convenience, a cached version is available that reuses existing connections:

```javascript
const sqlite3 = require('@homeofthings/sqlite3');
const db = sqlite3.cached.Database('mydb.sqlite');
```

This returns the same Database instance for the same filename, useful for connection pooling.

---

## Verbose Mode

Enable verbose mode for better error messages with stack traces:

```javascript
const sqlite3 = require('@homeofthings/sqlite3').verbose();
```

---

## TypeScript Support

TypeScript definitions are included in the package. Both the main entry point and the `./promise` subpath resolve to `.d.ts` files (`lib/sqlite3.d.ts` and `lib/promise/index.d.ts`) for CJS and ESM consumers.

```typescript
// CJS style
const sqlite3 = require('@homeofthings/sqlite3');
const { Database, SqliteDatabase } = sqlite3;

// ESM style
import sqlite3 from '@homeofthings/sqlite3';
import { Database, Statement, Backup, SqliteDatabase, SqliteStatement, SqliteBackup } from '@homeofthings/sqlite3';
import type { RunResult, SqlRunResult } from '@homeofthings/sqlite3';

// Promise subpath
import { SqliteDatabase, SqliteStatement, SqliteBackup } from '@homeofthings/sqlite3/promise';
import type { SqlRunResult } from '@homeofthings/sqlite3/promise';
```

- Bind parameters are typed as `any` / `any[]`; there are no dedicated `BindValue` or `BindParams` types
- SQLite constants and error codes are typed as `number` (not literal types)
- `Statement.get` callbacks receive `row?: T`; `Database.get`, `Database.each`, and `Statement.each` callbacks receive `row: T`
- Promise return types default to `<T = any>`, and `get` resolves to `T | undefined`
- Database events are typed with overloaded `on(event, listener)` signatures for `trace`, `profile`, `change`, `error`, `open`, and `close`

---

## More Information

- [SQLite Documentation](https://www.sqlite.org/docs.html)
