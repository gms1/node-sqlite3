# issues

## Uncatchable Native Addon Exceptions (C++ → Napi::Error) — FIXED

**Status**: Fixed as of 2026-04-25. Switched from `node_addon_api_except` to `node_addon_api` (NAPI_DISABLE_CPP_EXCEPTIONS mode), removed dead `TRY_CATCH_CALL` try/catch and `g_env_shutting_down`, and initialized `retryErrors` in the C++ Backup constructor.

### Previously uncatchable scenarios (now catchable)

#### 1. `Backup.step()` after `Backup.finish()` — FIXED

Previously crashed with `FATAL ERROR: Error::New napi_get_last_error_info` in `GetRetryErrors()` because `retryErrors` (`Napi::Reference<Array>`) was never initialized in the C++ constructor — it was only set by the JS wrapper in `Database.prototype.backup()`. Calling `retryErrors.Value()` on an empty reference caused a N-API fatal error.

**Fix**: Initialize `retryErrors` in the C++ `Backup::Backup()` constructor with default values `[SQLITE_BUSY, SQLITE_LOCKED]`, matching what the JS wrapper sets. Now `Backup.step()` after `Backup.finish()` returns a normal JS error: `SQLITE_MISUSE: Backup is already finished`.

**Test**: `test/uncatchable-scenarios/backup-step-after-finish.js` — exit code 0 with "OK: got expected error".

#### 2. JS callback throw inside Work_After* async callback — FIXED

Previously, `TRY_CATCH_CALL`'s `try { callback.Call() } catch (Napi::Error& e) { throw; }` re-threw C++ exceptions from within async `Work_After*` callbacks where there was no C++ catch handler on the stack, causing `std::terminate()` → `abort()`.

**Fix**: Switched to `NAPI_DISABLE_CPP_EXCEPTIONS=1` (via `node_addon_api` dependency). With exceptions disabled, `Napi::Error` is never thrown as a C++ exception — it's just a JavaScript value. Also removed the dead `try/catch` and `throw;` from `TRY_CATCH_CALL` macro.

**Test**: `test/uncatchable-scenarios/stmt-callback-throws.js` — exit code 1 (normal JS uncaught exception) instead of 134 (SIGABRT).

#### 3. Statement operations after `Database.close()` — Already catchable

`Statement::Schedule()` calls `CleanQueue()` synchronously on the main JS thread, where `InstanceMethodCallbackWrapper` catches the `Napi::Error` and converts it to a JS exception. This scenario returns a normal JS error: `SQLITE_MISUSE: Statement is already finalized`.

#### 4. `verbose.test.js` assertion failure after `verbose()` called

When `sqlite3.verbose()` has been called globally (setting `isVerbose = true`), the test "Should not add trace info to error when verbose is not called" in `verbose.test.js` will fail because the error stack DOES contain trace info. The `resetVerbose()` function restores original methods but does NOT reset the `isVerbose` flag.

**Workaround**: The `verbose()` idempotency test was placed as the LAST test in `verbose.test.js` to avoid contaminating the "not called" test. Test ordering matters for this file.

### Root cause (historical)

With `NAPI_CPP_EXCEPTIONS` enabled, `Napi::Error` was thrown as a C++ exception. The `TRY_CATCH_CALL` macro caught it and re-threw with `throw;`, but from within async `Work_After*` callbacks where there was no C++ catch handler on the stack → `std::terminate()` → `abort()`. Additionally, `Backup::GetRetryErrors()` crashed on an uninitialized `Napi::Reference<Array>`.

### Changes made

1. **`binding.gyp`**: Changed dependency from `node_addon_api_except` to `node_addon_api` (includes `noexcept.gypi` which defines `NODE_ADDON_API_DISABLE_CPP_EXCEPTIONS` and `-fno-exceptions`)
2. **`src/macros.h`**: Removed `#include <atomic>`, `extern std::atomic<bool> g_env_shutting_down`, and the `try/catch` + `throw;` from `TRY_CATCH_CALL`
3. **`src/node_sqlite3.cc`**: Removed `#include <atomic>`, `g_env_shutting_down` variable, `EnvCleanupHook`, and `napi_add_env_cleanup_hook` call
4. **`src/backup.cc`**: Initialize `retryErrors` in `Backup::Backup()` constructor with `[SQLITE_BUSY, SQLITE_LOCKED]`
5. **`test/uncatchable-exceptions.test.js`**: Integration tests that verify both scenarios now produce catchable JS errors
6. **`test/uncatchable-scenarios/`**: Child process scripts for crash reproduction

---

## async hook stack corruption

> **Note (2026-10-31)**: The last observed occurrence was on **2026-04-23**. No crashes have been seen since, so a newer Node.js version (or another environmental change) may have resolved this issue. The analysis below is retained for reference.

within CI workflow on macOS we got an async hook stack corruption as race condition in native addon
This error has appeared from time to time in the CI workflow, but was not reproducible by the test/sync_hooks_stress.test.js

```bash
Run yarn test
yarn run v1.22.22
(node:6034) [DEP0169] DeprecationWarning: `url.parse()` behavior is not standardized and prone to errors that have security implications. Use the WHATWG URL API instead. CVEs are not issued for this URL parsing vulnerabilities that have security implications. Use the WHATWG URL API instead.
$ node test/support/createdb.js && nyc mocha -R spec --timeout 480000 "test/*.test.js" "test/*.test.mjs"
Creating test database... This may take several minutes.
Error: async hook stack has become corrupted (actual: 573357, expected: 573357)
----- Native stack trace -----

 1: 0x104f0dfb8 node::AsyncHooks::FailWithCorruptedAsyncStack(double) [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
 2: 0x104f0df79 node::AsyncHooks::pop_async_context(double) [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
 3: 0x104ebad39 node::InternalCallbackScope::Close() [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
 4: 0x104eba771 node::CallbackScope::~CallbackScope() [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
 5: 0x104fa07fc (anonymous namespace)::uvimpl::Work::AfterThreadPoolWork(int) [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
 6: 0x104fa0c6f node::ThreadPoolWork::ScheduleWork()::'lambda'(uv_work_s*, int)::operator()(uv_work_s*, int) const [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
 7: 0x104fa0b36 node::ThreadPoolWork::ScheduleWork()::'lambda'(uv_work_s*, int)::__invoke(uv_work_s*, int) [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
 8: 0x105fbce49 uv__work_done [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
 9: 0x105fc1691 uv__async_io [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
10: 0x105fd6876 uv__io_poll [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
11: 0x105fc1c10 uv_run [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
12: 0x104ebc435 node::SpinEventLoopInternal(node::Environment*) [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
13: 0x1050554ae node::NodeMainInstance::Run() [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
14: 0x104f98d1e node::Start(int, char**) [/Users/runner/hostedtoolcache/node/24.15.0/x64/bin/node]
15: 0x20c462530
error Command failed with exit code 1.
info Visit https://yarnpkg.com/en/docs/cli/run for documentation about this yarn command.
```

Also seen with Node.js v20.20.2 on macOS x64:
```
Error: async hook stack has become corrupted (actual: 315540, expected: 315540)
```

### Also observed during `yarn prebuild` (2026-04-25)

The same async hook stack corruption now also occurs during `yarn prebuild` (which runs `node-gyp rebuild` via `prebuildify`) on macOS x64 CI runners:

```
Error: async hook stack has become corrupted (actual: 71600, expected: 71600)
----- Native stack trace -----
 1: node::AsyncHooks::FailWithCorruptedAsyncStack(double)
 2: node::AsyncHooks::pop_async_context(double)
 3: node::InternalCallbackScope::Close()
 4: node::InternalMakeCallback(...)
 5: node::AsyncWrap::MakeCallback(...)
 6: node::fs::FSReqCallback::Resolve(v8::Local<v8::Value>)
 7: node::fs::AfterNoArgs(uv_fs_s*)
 8: node::MakeLibuvRequestCallback<...>::Wrapper(uv_fs_s*)
 9: uv__work_done
10: uv__async_io
11: uv__io_poll
12: uv_run
13: node::SpinEventLoopInternal(node::Environment*)
14: node::NodeMainInstance::Run()
15: node::Start(int, char**)
```

**Key observation**: This crash happens during `node-gyp rebuild` (inside `prebuildify`), NOT during our test suite. The stack trace shows `FSReqCallback::Resolve` and `AfterNoArgs` — this is Node.js's own `fs` module async work completing, not our addon's code. This confirms the bug is in Node.js's async hook stack management on macOS x64, not specific to our addon.

**Impact**: This makes the CI build itself unreliable on macOS x64, not just the tests. The crash is intermittent and non-deterministic.

### Root Cause Analysis (2026-04-23)

**Status**: Root cause not definitively identified. Extensive static analysis of Node.js source code and Amazon Q analysis completed.

**Key findings**:

1. The error `(actual: N, expected: N)` shows identical displayed values but the `!=` check triggered — `%.f` format rounds to 0 decimal places, masking the actual difference. Either non-integer doubles rounding identically, or a race condition.

2. The crash occurs in `pop_async_context()` when `kExecutionAsyncId != async_id` at the time `InternalCallbackScope::Close()` is called.

3. **Only on macOS x64** — never on Linux x64 or macOS arm64. macOS x64 CI runners may be running via Rosetta 2 on Apple Silicon.

4. **`createdb.js` does NOT use async_hooks** — `kInit == 0`, `kBefore == 0`, `kAfter == 0`. So `EmitBefore`/`EmitAfter` are no-ops.

5. **DeferredDelete fix is WRONG** — `napi_delete_async_work` → `delete work` → `~AsyncResource()` → `EmitDestroy` does NOT call `pop_async_context`. Deferring deletion doesn't affect the async hook stack. Calling `napi_delete_async_work` from within the complete callback is the documented correct N-API pattern.

6. **What does NOT modify async context between push and pop**:
   - `CallIntoModule` — simply calls `call(this)`, no async context manipulation
   - `EmitBefore`/`EmitAfter` — no-ops when no hooks registered
   - `napi_create_async_work` — fires `init` hook (no-op) but does NOT push async context
   - `napi_delete_async_work` — fires `EmitDestroy` (deferred) but does NOT pop
   - `TRY_CATCH_CALL` — uses `napi_call_function` (NOT `napi_make_callback`), no CallbackScope
   - `CallbackScope` copies `async_context_` by value — even if Work is deleted, values preserved

7. **HandleScope accumulation**: With 1M operations, the outer `HandleScope` in `AfterThreadPoolWork` accumulates ~2M `Local<>` handles (one per `napi_create_async_work` call). This is because `CREATE_WORK` is called from within the complete callback, which is inside the `InternalCallbackScope`'s outer `HandleScope`.

8. **Amazon Q analysis explored many hypotheses** including:
   - `native_execution_async_resources_` use-after-free (ruled out — `CallbackScope` copies by value)
   - Floating-point precision issue (possible but unproven)
   - Race condition with concurrent access to `async_id_fields_` (ruled out — single-threaded)
   - V8 GC or handle block management interaction (possible)
   - macOS x86_64-specific V8 JIT or memory behavior (possible)

**Remaining hypotheses**:
1. **HandleScope accumulation** causing V8 issues on macOS x64
2. **V8/compiler bug** on macOS x64 specific to `async_id_fields_` Float64Array handling
3. **Promise hooks** pushing/popping async contexts during the complete callback

**Next steps**: Try HandleScope fix (add `Napi::HandleScope` in `CREATE_WORK`), reorder CI to capture debug output, and if needed use `--no-force-async-hooks-checks` workaround.

---

## Statement.each row-callback throw hangs/swallows exception — FIXED

**Status**: Fixed in `src/statement.cc`, `src/statement.h`, and `src/async.h`.

### Symptom

A throw from the `Statement.each` row callback (before the final row) was silently swallowed and the process hung forever without firing `completed` or exiting. Throwing on the last row surfaced normally.

### Root cause

`Statement::AsyncEach` invoked the row `item` callback in a loop via `TRY_CATCH_CALL`, which does `if (res.IsEmpty()) return;` when a JS exception is pending. That early return left `AsyncEach` with a pending exception and skipped `uv_close`; subsequent N-API calls in the same/after loop cleared or consumed the pending exception, so it was lost and the handle never closed.

### Fix

- `Async` (`src/statement.h:163-208`) creates a real `napi_async_context` via `napi_async_init` (`sqlite3.Statement.Each`) and destroys it in its destructor; tracks `failed`.
- `AsyncEach` (`src/statement.cc:756-824`) opens an `AsyncCallbackScopeGuard` callback scope around user callbacks, calls them with `napi_call_function`, and on failure clears the pending exception and rethrows via `napi_fatal_exception` (`ReportCallbackException`, `src/statement.cc:700-718`), with a synthetic `Error` fallback when no exception is pending; latches `failed`, drains remaining rows, skips `completed`, always closes the scope and calls `uv_close`.
- `AsyncCallbackScopeGuard::EnsureOpened` (`src/statement.cc:726-742`) refuses a null `async_context` instead of passing it to `napi_open_callback_scope`.
- `Async<Item, Parent>::listener` (`src/async.h:31-58`) opens a handle scope only when the batch is non-empty, reports a pending callback exception via `napi_fatal_exception`, and drains the remaining rows.
- `Work_AfterEach` still runs `STATEMENT_END()`, so the statement lock is released (verified with a subsequent `stmt.get()`).

### Verification

- Regression scenario `test/uncatchable-scenarios/stmt-each-throws.js` (row 2 of 3 throws) and its case in `test/uncatchable-exceptions.test.js`: exits 1, no signal/hang, stderr contains the thrown message.
- `test/async_calls.test.js`: `sqlite3.Statement.Each` async_hooks init/destroy pairs balanced.
- `trace`, `profile`, and `change` handler throws: each exits 1 with the original error, no abort or hang.
- `Async::listener` early-returns on an empty batch, preserving `finish()`/destructor behavior.
- Focused tests: `uncatchable-exceptions`, `async_calls`, `each`, `trace`, `profile`, `update_hook`, `async_hooks_stress` — 19 passing.

### Related hazards found while verifying (fixed)

1. **Null `async_context` in `AsyncCallbackScopeGuard`** (`src/statement.cc:720-752`): if `napi_async_init` or resource creation fails, `async_context` stays `nullptr`; passing a null context to `napi_open_callback_scope` segfaults on Node v26.15.1 (exit 139). `EnsureOpened` now returns `false` for a null context, which triggers `ReportCallbackException` and the failed path.
2. **Throw in `trace`/`profile`/`change` handler** (`Async<Item, Parent>::listener`, `src/async.h:31-58`): previously the loop had no exception handling, so multiple queued events in a batch left a pending exception that caused `FATAL ERROR: Error::New napi_get_last_error_info` / SIGABRT (exit 134) on the next event. The listener now clears and re-raises a pending exception via `napi_fatal_exception` once per batch and deletes the remaining queued rows. Both events do fire (the earlier "did not fire" observation was caused by SQLite legacy `sqlite3_trace`/`sqlite3_profile` cancelling each other when registered together).

---

## Throwing completion callback wedges the connection/queue — OPEN

**Status**: Open (not fixed).

### Symptom

A throw from an asynchronous completion callback (e.g. `db.open`, `db.close`, `db.exec`, `db.loadExtension`, `db.wait`, `Statement.prepare/bind/get/run/all/reset`, `Backup.step/finish`, `Statement.finalize`) skips the trailing native bookkeeping of the operation. Operations queued behind it never run and the process hangs forever (no callback fires, no exit).

Reproduced wedge scenarios:

- `db.exec` completion callback throws with a `db.get` queued behind it → the queued query never runs.
- `db.open` callback throws with a query queued → hang.
- `stmt.get` callback throws with `db.close()` queued → close never completes.
- `db.close` callback throws → hang.
- `db.loadExtension` callback throws with a query queued → hang.
- `Statement.get` callback throws on one statement with a second `stmt.get` queued on the same statement → hang.
- `backup.step` callback throws with another `backup.step` queued → hang.
- `db.serialize` / `db.parallelize` callback throws → this one is JS-catchable (called synchronously from the method), but skips restoring `db->serialize = before` (stuck `true`) and skips `db->Process()`.

### Expected behaviour

The throw should be delivered as an uncatchable exception (Node `uncaughtException`, same as any normal JS throw from an async callback), but the native cleanup must still run so the database, statement, or backup is not wedged. Queued operations behind the throwing callback must still settle (complete or fail normally), and locks/pending counters/state must be restored.

### Root cause

`TRY_CATCH_CALL` (`src/macros.h:128-135`) does an early return when the callback call leaves a pending JS exception:

```c
Napi::Value res = (callback).Call(Napi::Value(context), args);
if (res.IsEmpty()) return __VA_ARGS__;
```

With exceptions disabled, a JS throw yields an empty result and returns from the enclosing C++ function before the trailing cleanup runs, skipping `db->Process()`, `STATEMENT_END()`, and `BACKUP_END()`.

### Affected call sites

- `src/database.cc`:
  - `Database::Process()` line 60 (closed-DB callback loop; early return also leaves remaining queue entries unprocessed)
  - `Database::Schedule()` line 115 (closed-DB callback; baton already deleted)
  - `Work_AfterOpen()` line 214 (skips `'open'` emit and `db->Process()`)
  - `Work_AfterClose()` line 301 (skips `'close'` emit and `db->Process()`)
  - `Serialize()` line 324 / `Parallelize()` line 342 (skip `db->serialize` restore and `db->Process()`)
  - `Work_AfterExec()` lines 633 and 642 (skip `db->Process()`)
  - `Work_Wait()` line 674 (skip `baton->db->Process()`)
  - `Work_AfterLoadExtension()` lines 744 and 753 (skip `db->Process()`)
- `src/statement.cc`:
  - `Statement::Error()` line 82
  - `Work_AfterPrepare()` line 172 (skips `STATEMENT_END()`)
  - `Work_AfterBind()` line 377 (skips `STATEMENT_END()`)
  - `Work_AfterGet()` lines 447 and 451 (skip `STATEMENT_END()`)
  - `Work_AfterRun()` line 523 (skips `STATEMENT_END()`)
  - `Work_AfterAll()` lines 600 and 608 (skip `STATEMENT_END()`)
  - `Work_AfterReset()` line 875 (skips `STATEMENT_END()`)
  - `Finalize_()` line 973
  - `CleanQueue()` line 1009 (early return leaves remaining queue entries unprocessed)
- `src/backup.cc`:
  - `Backup::Error()` line 70
  - `CleanQueue()` line 100 (early return leaves remaining queue entries unprocessed)
  - `Work_AfterInitialize()` line 243 (skips `BACKUP_END()`)
  - `Work_AfterStep()` line 312 (skips `BACKUP_END()`)
  - `Work_AfterFinish()` line 351 (skips `BACKUP_END()`)

`Work_AfterEach` already still reaches `STATEMENT_END()` because its exception path is handled inside `Statement::AsyncEach`.

---

## Non-exclusive call can overtake a queued exclusive call — OPEN

**Status**: Open (not fixed).

### Symptom

While an operation is in flight (`pending > 0`), an exclusive call (`exec`, `close`, `wait`, `loadExtension`) may be queued. A later non-exclusive call can then dispatch immediately instead of waiting behind the queued exclusive call, violating call order and allowing work to overtake the exclusive operation.

### Expected behaviour

Database scheduling should be strictly FIFO. Calls must execute in the order they were scheduled. Once an exclusive call has been queued, no later call (non-exclusive or exclusive) may dispatch ahead of it; the exclusive call must act as a barrier until it completes.

### Root cause

`Database::Schedule()` only sets `locked` when an exclusive call is dispatched immediately (`locked = exclusive;`). Enqueueing a call keeps its `exclusive` flag in `Call`, but does not set `locked` or otherwise block subsequent immediate dispatch:

```cpp
if (!open || ((locked || exclusive || serialize) && pending > 0)) {
    queue.emplace(new Call(callback, baton, exclusive || serialize));
}
else {
    locked = exclusive;
    callback(baton);
}
```

When an exclusive call is queued because `pending > 0`, `locked` remains `false`. A subsequent non-exclusive call then evaluates `((locked || exclusive || serialize) && pending > 0)` as false and takes the immediate-dispatch branch, bypassing the already queued exclusive call.

`Database::Process()` checks the exclusive barrier while draining the queue (`if (c->exclusive && pending > 0) break;`), but the immediate-dispatch path in `Database::Schedule()` never checks for queued exclusive calls.

Affected exclusive call sites:

- `src/database.cc` line 244: `close`
- `src/database.cc` line 619: `exec`
- `src/database.cc` line 694: `wait`
- `src/database.cc` line 727: `loadExtension`

