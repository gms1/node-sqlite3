const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const TEMP_DIR = path.resolve(REPO_ROOT, 'tools/temp/benchmark-versions');
const RUN_SCRIPT = path.resolve(__dirname, 'run.js');
const PACKAGE_NAME = '@homeofthings/sqlite3';
const DEFAULT_BASE = '7.0.3';
const DEFAULT_ROUNDS = 10;

function usageError(message) {
    const err = new Error(message);
    err.showUsage = true;
    return err;
}

function parseRounds(value) {
    const rounds = Number(value);
    if (!Number.isInteger(rounds) || rounds < 1) {
        throw usageError('--rounds must be a positive integer');
    }
    return rounds;
}

function parseArgs(argv) {
    const options = {
        base: DEFAULT_BASE,
        filter: null,
        rounds: DEFAULT_ROUNDS,
        help: false,
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') {
            options.help = true;
        }
        else if (arg === '--base') {
            options.base = argv[++i];
            if (!options.base) throw usageError('--base requires a version or dist-tag');
        }
        else if (arg.startsWith('--base=')) {
            options.base = arg.slice('--base='.length);
        }
        else if (arg === '--filter') {
            options.filter = argv[++i];
            if (!options.filter) throw usageError('--filter requires a pattern');
        }
        else if (arg.startsWith('--filter=')) {
            options.filter = arg.slice('--filter='.length);
        }
        else if (arg === '--rounds') {
            options.rounds = parseRounds(argv[++i]);
        }
        else if (arg.startsWith('--rounds=')) {
            options.rounds = parseRounds(arg.slice('--rounds='.length));
        }
        else {
            throw usageError(`Unknown argument: ${arg}`);
        }
    }

    return options;
}

function printHelp() {
    console.log('Usage: node tools/benchmark-internal/compare.js [options]');
    console.log('');
    console.log('Compares the local repository build against a published npm version.');
    console.log('');
    console.log('Options:');
    console.log(`  --base <version|tag>  Published version to compare against (default: ${DEFAULT_BASE})`);
    console.log('  --filter <text>       Only run benchmarks whose full name contains text');
    console.log(`  --rounds <n>          Run n comparison rounds and report median ops/sec (default: ${DEFAULT_ROUNDS})`);
    console.log('  --help                Show this help');
}

function resolveBaseVersion(spec) {
    const output = execFileSync('yarn', ['info', `${PACKAGE_NAME}@${spec}`, '--json'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const parsed = JSON.parse(output);
    const data = parsed.data;
    if (!data || typeof data !== 'object') {
        throw new Error(`Could not resolve ${PACKAGE_NAME}@${spec}`);
    }
    const tags = data['dist-tags'] || {};
    if (tags[spec]) {
        return tags[spec];
    }
    const versions = Array.isArray(data.versions) ? data.versions : [];
    if (versions.includes(spec)) {
        return spec;
    }
    if (typeof data.version === 'string' && data.version) {
        return data.version;
    }
    throw new Error(`Unknown version or dist-tag "${spec}" for ${PACKAGE_NAME}`);
}

function ensureBaseModule(version) {
    const installDir = path.join(TEMP_DIR, version);
    const moduleDir = path.join(installDir, 'node_modules', PACKAGE_NAME);
    const packageJsonPath = path.join(moduleDir, 'package.json');

    if (fs.existsSync(packageJsonPath)) {
        try {
            const installed = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
            if (installed.version === version) {
                return { moduleDir, reused: true };
            }
        }
        catch (err) {
            // fall through to reinstall
        }
    }

    fs.mkdirSync(installDir, { recursive: true });
    const installPackageJson = path.join(installDir, 'package.json');
    if (!fs.existsSync(installPackageJson)) {
        fs.writeFileSync(installPackageJson, JSON.stringify({
            name: `benchmark-base-${version.replace(/[^0-9A-Za-z.-]/g, '-')}`,
            version: '1.0.0',
            private: true,
        }, null, 2) + '\n');
    }

    execFileSync('yarn', ['add', '--exact', `${PACKAGE_NAME}@${version}`], {
        cwd: installDir,
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (!fs.existsSync(packageJsonPath)) {
        throw new Error(`Base version ${version} was not installed at ${moduleDir}`);
    }
    return { moduleDir, reused: false };
}

function runBenchmarks(modulePath, filter) {
    const args = [RUN_SCRIPT, '--json'];
    if (filter) {
        args.push('--filter', filter);
    }
    const result = spawnSync(process.execPath, args, {
        cwd: REPO_ROOT,
        env: {
            ...process.env,
            BENCHMARK_SQLITE3_PATH: modulePath,
        },
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024,
    });

    if (result.error) {
        throw result.error;
    }
    if (result.status !== 0) {
        const stderr = (result.stderr || '').trim();
        const stdout = (result.stdout || '').trim();
        throw new Error(`Benchmark run failed for ${modulePath}:\n${stderr || stdout}`);
    }

    let payload;
    try {
        payload = JSON.parse(result.stdout);
    }
    catch (err) {
        throw new Error(`Invalid benchmark output for ${modulePath}:\n${result.stdout}`, { cause: err });
    }
    return payload;
}

function formatOps(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 'n/a';
    return value.toFixed(2);
}

function formatRme(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 'n/a';
    return value.toFixed(2) + '%';
}

function formatRatio(baseValue, currentValue) {
    if (typeof baseValue !== 'number' || typeof currentValue !== 'number') return 'n/a';
    if (baseValue === 0) return 'n/a';
    return (currentValue / baseValue).toFixed(2) + 'x';
}

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
        ? (sorted[mid - 1] + sorted[mid]) / 2
        : sorted[mid];
}

function aggregateResults(roundPayloads) {
    const order = [];
    const byName = new Map();

    for (const payload of roundPayloads) {
        for (const result of payload.results) {
            if (!byName.has(result.name)) {
                byName.set(result.name, { successes: [], errors: [] });
                order.push(result.name);
            }
            const entry = byName.get(result.name);
            if (result.state === 'errored' || typeof result.throughput !== 'number') {
                entry.errors.push(result.error || result.state || 'missing');
            }
            else {
                entry.successes.push(result);
            }
        }
    }

    return order.map((name) => {
        const entry = byName.get(name);
        if (entry.successes.length === 0) {
            return {
                name,
                state: 'errored',
                error: entry.errors[0] || 'missing',
            };
        }
        return {
            name,
            state: 'completed',
            throughput: median(entry.successes.map((result) => result.throughput)),
            latency: median(entry.successes.map((result) => result.latency)),
            rme: median(entry.successes.map((result) => result.rme)),
            samples: Math.round(median(entry.successes.map((result) => result.samples))),
        };
    });
}

function printComparison(currentInfo, baseInfo, currentResults, baseResults, rounds) {
    const baseByName = new Map(baseResults.map((r) => [r.name, r]));
    const currentByName = new Map(currentResults.map((r) => [r.name, r]));
    const names = [];
    for (const result of currentResults) {
        names.push(result.name);
    }
    for (const result of baseResults) {
        if (!currentByName.has(result.name)) {
            names.push(result.name);
        }
    }

    console.log(`Current: ${currentInfo.path}${currentInfo.version ? ` (${currentInfo.version})` : ''}`);
    console.log(`Base:    ${baseInfo.path}${baseInfo.version ? ` (${baseInfo.version})` : ''}`);
    console.log('Ratio:   current / base ops/sec (> 1.00x means current is faster)');
    console.log(`Rounds:  ${rounds} (median ops/sec)`);
    console.log('Columns: rme = relative margin of error of latency, lower is better');
    console.log('         n   = number of measured samples');
    console.log('');

    const columns = [
        { title: 'Task Name', width: 40 },
        { title: 'base ops/s', width: 14 },
        { title: 'current ops/s', width: 16 },
        { title: 'ratio', width: 9 },
        { title: 'base rme', width: 10 },
        { title: 'current rme', width: 12 },
        { title: 'base n', width: 8 },
        { title: 'current n', width: 10 },
    ];

    console.log(columns.map((col, i) => i === 0 ? col.title.padEnd(col.width) : col.title.padStart(col.width)).join(''));
    console.log('-'.repeat(columns.reduce((sum, col) => sum + col.width, 0)));

    const errors = [];

    for (const name of names) {
        const base = baseByName.get(name);
        const current = currentByName.get(name);
        const baseOk = base && base.state !== 'errored' && typeof base.throughput === 'number';
        const currentOk = current && current.state !== 'errored' && typeof current.throughput === 'number';

        const row = [
            name.padEnd(columns[0].width),
            formatOps(baseOk ? base.throughput : null).padStart(columns[1].width),
            formatOps(currentOk ? current.throughput : null).padStart(columns[2].width),
            formatRatio(baseOk ? base.throughput : null, currentOk ? current.throughput : null).padStart(columns[3].width),
            formatRme(baseOk ? base.rme : null).padStart(columns[4].width),
            formatRme(currentOk ? current.rme : null).padStart(columns[5].width),
            (baseOk ? String(base.samples) : 'n/a').padStart(columns[6].width),
            (currentOk ? String(current.samples) : 'n/a').padStart(columns[7].width),
        ].join('');
        console.log(row);

        if (!baseOk) {
            errors.push(`base ${name}: ${base ? base.error || base.state : 'missing'}`);
        }
        if (!currentOk) {
            errors.push(`current ${name}: ${current ? current.error || current.state : 'missing'}`);
        }
    }

    if (errors.length > 0) {
        console.log('\n=== SKIPPED / ERRORS ===\n');
        for (const error of errors) {
            console.log(error);
        }
    }
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        printHelp();
        return;
    }

    const baseVersion = resolveBaseVersion(args.base);
    console.log(`Resolving base ${PACKAGE_NAME}@${args.base} -> ${baseVersion}`);
    const baseInstall = ensureBaseModule(baseVersion);
    if (baseInstall.reused) {
        console.log(`Using cached base module at ${baseInstall.moduleDir}`);
    }
    else {
        console.log(`Installed base module at ${baseInstall.moduleDir}`);
    }

    const currentModulePath = REPO_ROOT;
    const currentPayloads = [];
    const basePayloads = [];

    for (let round = 1; round <= args.rounds; round++) {
        currentPayloads.push(runBenchmarks(currentModulePath, args.filter));
        basePayloads.push(runBenchmarks(baseInstall.moduleDir, args.filter));
    }

    const currentResults = aggregateResults(currentPayloads);
    const baseResults = aggregateResults(basePayloads);

    console.log('');
    printComparison(
        currentPayloads[0].module,
        basePayloads[0].module,
        currentResults,
        baseResults,
        args.rounds,
    );
}

try {
    main();
}
catch (err) {
    console.error('Comparison failed:', err.message);
    if (err.showUsage) {
        console.error('');
        printHelp();
    }
    process.exit(1);
}
