const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const DEBUG_BINARY = path.join(REPO_ROOT, 'build/Debug/node_sqlite3.node');
const RELEASE_DIR = path.join(REPO_ROOT, 'build/Release');
const HIDDEN_SUFFIX = '.asan-hidden';
const BIG_DB = path.join(REPO_ROOT, 'test/support/big.db');
const KNOWN_SLOW_TEST = 'should process queued operations after configure in serialized mode';

const state = {
    hiddenBuilds: [],
    didConfigure: false,
    nodeGypBin: null,
};

function usageError(message) {
    const err = new Error(message);
    err.showUsage = true;
    return err;
}

function parseArgs(argv) {
    const options = {
        skipBuild: false,
        includeKnownSlow: false,
        grep: null,
        help: false,
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') {
            options.help = true;
        }
        else if (arg === '--skip-build') {
            options.skipBuild = true;
        }
        else if (arg === '--include-known-slow') {
            options.includeKnownSlow = true;
        }
        else if (arg === '--grep') {
            options.grep = argv[++i];
            if (!options.grep) throw usageError('--grep requires a pattern');
        }
        else if (arg.startsWith('--grep=')) {
            options.grep = arg.slice('--grep='.length);
            if (!options.grep) throw usageError('--grep requires a pattern');
        }
        else {
            throw usageError(`Unknown argument: ${arg}`);
        }
    }

    return options;
}

function printHelp() {
    console.log('Usage: node tools/asan/run.js [options]');
    console.log('');
    console.log('Build the native addon with AddressSanitizer/LeakSanitizer and run the mocha suite.');
    console.log('Linux only; requires an uninstrumented Node.js and GCC/Clang libasan.');
    console.log('');
    console.log('Options:');
    console.log('  --skip-build           Reuse the existing build/Debug ASAN binary');
    console.log('  --grep <pattern>       Only run tests whose title matches the pattern');
    console.log('  --include-known-slow   Include the timing-sensitive serialization test');
    console.log('  --help                 Show this help');
}

function resolveBin(modulePath, label) {
    try {
        return require.resolve(modulePath);
    }
    catch (err) {
        throw new Error(`Unable to resolve ${label} (${modulePath}): ${err.message}`, { cause: err });
    }
}

function resolveLibasan() {
    const candidates = [];

    if (process.env.ASAN_LIBRARY) {
        candidates.push(process.env.ASAN_LIBRARY);
    }

    for (const compiler of ['gcc', 'cc', 'clang']) {
        const result = spawnSync(compiler, ['-print-file-name=libasan.so'], { encoding: 'utf8' });
        if (result.status !== 0) continue;
        const candidate = result.stdout.trim();
        if (path.isAbsolute(candidate)) {
            candidates.push(candidate);
        }
    }

    for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
            return candidate;
        }
    }

    throw new Error('Unable to locate libasan.so. Install GCC/Clang ASAN runtime or set ASAN_LIBRARY.');
}

function runSync(command, args, options = {}) {
    const result = spawnSync(command, args, {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        ...options,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error(`${command} ${args.join(' ')} exited with status ${result.status}`);
    }
    return result;
}

function hideReleaseBuilds() {
    if (!fs.existsSync(RELEASE_DIR)) return;

    for (const entry of fs.readdirSync(RELEASE_DIR)) {
        if (!entry.endsWith(HIDDEN_SUFFIX)) continue;
        const original = path.join(RELEASE_DIR, entry.slice(0, -HIDDEN_SUFFIX.length));
        if (!fs.existsSync(original)) {
            fs.renameSync(path.join(RELEASE_DIR, entry), original);
            console.log(`Restored stale hidden build: ${path.relative(REPO_ROOT, original)}`);
        }
    }

    const hidden = [];
    for (const entry of fs.readdirSync(RELEASE_DIR)) {
        if (!entry.endsWith('.node')) continue;
        const from = path.join(RELEASE_DIR, entry);
        const to = from + HIDDEN_SUFFIX;
        if (fs.existsSync(to)) {
            throw new Error(`Cannot hide ${from}: ${to} already exists`);
        }
        fs.renameSync(from, to);
        hidden.push({ from, to });
    }

    state.hiddenBuilds = hidden;
    if (hidden.length > 0) {
        console.log(`Temporarily hiding ${hidden.map((item) => path.relative(REPO_ROOT, item.from)).join(', ')}`);
    }
}

function restoreReleaseBuilds() {
    for (const item of state.hiddenBuilds) {
        if (fs.existsSync(item.to) && !fs.existsSync(item.from)) {
            fs.renameSync(item.to, item.from);
        }
    }
    state.hiddenBuilds = [];
}

function resetGypConfig() {
    if (!state.didConfigure || !state.nodeGypBin) return;
    state.didConfigure = false;
    console.log('Restoring default node-gyp configuration...');
    const result = spawnSync(process.execPath, [state.nodeGypBin, 'configure'], {
        cwd: REPO_ROOT,
        stdio: 'ignore',
    });
    if (result.error || result.status !== 0) {
        console.warn('Warning: failed to reset node-gyp configuration to defaults');
    }
}

function cleanup() {
    restoreReleaseBuilds();
    resetGypConfig();
}

function installSignalHandlers() {
    for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
        process.on(signal, () => {
            cleanup();
            process.exit(code);
        });
    }
}

function buildAsanAddon(nodeGypBin) {
    console.log('Configuring Debug ASAN build...');
    runSync(process.execPath, [nodeGypBin, 'configure', '--debug', '--asan=1']);
    console.log('Building Debug ASAN addon...');
    runSync(process.execPath, [nodeGypBin, 'build', '--debug', '--asan=1']);
}

function verifyDebugBuild() {
    if (!fs.existsSync(DEBUG_BINARY)) {
        throw new Error(`ASAN addon not found: ${path.relative(REPO_ROOT, DEBUG_BINARY)}. Run without --skip-build.`);
    }

    const nm = spawnSync('nm', ['-D', DEBUG_BINARY], { encoding: 'utf8' });
    if (nm.error) throw new Error(`Failed to run nm: ${nm.error.message}`);
    if (nm.status !== 0) throw new Error(`nm failed: ${nm.stderr.trim()}`);
    if (!nm.stdout.includes('__asan_')) {
        throw new Error(`${path.relative(REPO_ROOT, DEBUG_BINARY)} is not instrumented with ASAN (no __asan symbols)`);
    }

    const ldd = spawnSync('ldd', [DEBUG_BINARY], { encoding: 'utf8' });
    if (ldd.error) throw new Error(`Failed to run ldd: ${ldd.error.message}`);
    if (ldd.status !== 0) throw new Error(`ldd failed: ${ldd.stderr.trim()}`);
    if (!/libasan/.test(ldd.stdout)) {
        throw new Error(`${path.relative(REPO_ROOT, DEBUG_BINARY)} does not link libasan`);
    }

    console.log(`Verified ASAN-instrumented addon: ${path.relative(REPO_ROOT, DEBUG_BINARY)}`);
}

function verifyBuildSelection() {
    const loader = require('node-gyp-build');
    const resolved = path.resolve(loader.path(REPO_ROOT));
    if (resolved !== DEBUG_BINARY) {
        throw new Error(`node-gyp-build resolved ${resolved}, expected ${DEBUG_BINARY}`);
    }
    console.log('Confirmed node-gyp-build loads the Debug ASAN addon');
}

function mergeFlags(existing, overrides) {
    const keys = Object.keys(overrides);
    const parts = existing
        ? existing.split(':').filter((part) => part && !keys.some((key) => part === key || part.startsWith(`${key}=`)))
        : [];
    for (const key of keys) {
        parts.push(`${key}=${overrides[key]}`);
    }
    return parts.join(':');
}

function buildTestEnv(libasan, suppressionsPath) {
    const env = { ...process.env };

    env.LD_PRELOAD = env.LD_PRELOAD ? `${libasan}:${env.LD_PRELOAD}` : libasan;
    env.ASAN_OPTIONS = mergeFlags(env.ASAN_OPTIONS, { detect_leaks: '1' });
    env.LSAN_OPTIONS = mergeFlags(env.LSAN_OPTIONS, { suppressions: suppressionsPath });

    return env;
}

function ensureTestDatabase(env) {
    if (fs.existsSync(BIG_DB) && fs.statSync(BIG_DB).size !== 0) return;
    console.log('Creating test database (test/support/big.db)...');
    runSync(process.execPath, [path.join(REPO_ROOT, 'test/support/createdb.js')], { env });
}

function runMocha(options, env, mochaBin) {
    const args = [mochaBin, '-R', 'spec', '--timeout', '480000'];

    if (options.grep) {
        args.push('--grep', options.grep);
    }
    else if (!options.includeKnownSlow) {
        args.push('--grep', KNOWN_SLOW_TEST, '--invert');
        console.log(`Excluding timing-sensitive test (use --include-known-slow to include): ${KNOWN_SLOW_TEST}`);
    }

    args.push('test/*.test.js', 'test/*.test.mjs');

    const result = spawnSync(process.execPath, args, {
        cwd: REPO_ROOT,
        env,
        stdio: 'inherit',
    });
    if (result.error) throw result.error;
    return result.status === null ? 1 : result.status;
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        printHelp();
        return 0;
    }

    if (process.platform !== 'linux') {
        throw new Error('ASAN runner is only supported on Linux');
    }

    const nodeGypBin = resolveBin('node-gyp/bin/node-gyp.js', 'node-gyp');
    const mochaBin = resolveBin('mocha/bin/mocha.js', 'mocha');
    state.nodeGypBin = nodeGypBin;

    const libasan = resolveLibasan();
    const suppressionsPath = path.join(__dirname, 'lsan.supp');
    if (!fs.existsSync(suppressionsPath)) {
        throw new Error(`LSan suppressions file not found: ${suppressionsPath}`);
    }
    const env = buildTestEnv(libasan, suppressionsPath);

    console.log(`libasan: ${libasan}`);
    installSignalHandlers();

    try {
        if (!options.skipBuild) {
            state.didConfigure = true;
            buildAsanAddon(nodeGypBin);
        }
        hideReleaseBuilds();
        verifyDebugBuild();
        verifyBuildSelection();
        ensureTestDatabase(env);
        return runMocha(options, env, mochaBin);
    }
    finally {
        cleanup();
    }
}

try {
    const status = main();
    process.exitCode = status;
    if (status !== 0) {
        console.error(`ASAN/LSan test run failed with exit code ${status}`);
    }
    else {
        console.log('ASAN/LSan test run passed');
    }
}
catch (err) {
    if (err && err.showUsage) {
        console.error(err.message);
        console.error('Run with --help for usage.');
    }
    else {
        console.error(err && err.stack ? err.stack : String(err));
    }
    process.exitCode = 1;
}
