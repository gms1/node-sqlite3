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
        markdown: false,
        output: null,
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
        else if (arg === '--markdown') {
            options.markdown = true;
        }
        else if (arg === '--output') {
            options.output = argv[++i];
            if (!options.output) throw usageError('--output requires a file path');
        }
        else if (arg.startsWith('--output=')) {
            options.output = arg.slice('--output='.length);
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
    console.log('  --markdown            Print the comparison as a markdown report');
    console.log('  --output <file>       Write the markdown report to a file (implies --markdown)');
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

function collectComparison(currentResults, baseResults) {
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

    const rows = [];
    const errors = [];

    for (const name of names) {
        const base = baseByName.get(name);
        const current = currentByName.get(name);
        const baseOk = base && base.state !== 'errored' && typeof base.throughput === 'number';
        const currentOk = current && current.state !== 'errored' && typeof current.throughput === 'number';

        rows.push({
            name,
            baseOps: baseOk ? base.throughput : null,
            currentOps: currentOk ? current.throughput : null,
            baseRme: baseOk ? base.rme : null,
            currentRme: currentOk ? current.rme : null,
            baseSamples: baseOk ? base.samples : null,
            currentSamples: currentOk ? current.samples : null,
        });

        if (!baseOk) {
            errors.push(`base ${name}: ${base ? base.error || base.state : 'missing'}`);
        }
        if (!currentOk) {
            errors.push(`current ${name}: ${current ? current.error || current.state : 'missing'}`);
        }
    }

    return { rows, errors };
}

function printComparison(currentInfo, baseInfo, currentResults, baseResults, rounds) {
    const { rows, errors } = collectComparison(currentResults, baseResults);

    console.log(`Current: ${currentInfo.path}${currentInfo.version ? ` (${currentInfo.version})` : ''}`);
    console.log(`Base:    ${baseInfo.path}${baseInfo.version ? ` (${baseInfo.version})` : ''}`);
    console.log(`Rounds:  ${rounds} (median ops/sec)`);
    console.log('Columns: ratio = current / base ops/sec (> 1.00x means current is faster)');
    console.log('         rme   = relative margin of error of latency, lower is better');
    console.log('         n     = number of measured samples');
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

    for (const row of rows) {
        console.log([
            row.name.padEnd(columns[0].width),
            formatOps(row.baseOps).padStart(columns[1].width),
            formatOps(row.currentOps).padStart(columns[2].width),
            formatRatio(row.baseOps, row.currentOps).padStart(columns[3].width),
            formatRme(row.baseRme).padStart(columns[4].width),
            formatRme(row.currentRme).padStart(columns[5].width),
            (row.baseSamples === null ? 'n/a' : String(row.baseSamples)).padStart(columns[6].width),
            (row.currentSamples === null ? 'n/a' : String(row.currentSamples)).padStart(columns[7].width),
        ].join(''));
    }

    if (errors.length > 0) {
        console.log('\n=== SKIPPED / ERRORS ===\n');
        for (const error of errors) {
            console.log(error);
        }
    }
}

function escapeTableCell(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

function formatLocalDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function formatMarkdownComparison(currentInfo, baseInfo, currentResults, baseResults, rounds, filter) {
    const { rows, errors } = collectComparison(currentResults, baseResults);
    const currentLabel = currentInfo.version || currentInfo.path;
    const baseLabel = baseInfo.version || baseInfo.path;

    const lines = [];
    lines.push('# Internal Benchmark Comparison');
    lines.push('');
    lines.push('| Field | Value |');
    lines.push('| --- | --- |');
    lines.push(`| Date | ${formatLocalDate(new Date())} |`);
    lines.push(`| Current | ${escapeTableCell(currentLabel)} |`);
    lines.push(`| Base | ${escapeTableCell(baseLabel)} |`);
    lines.push(`| Rounds | ${rounds} (median ops/sec) |`);
    lines.push(`| Node | ${process.version} |`);
    lines.push(`| Platform | ${process.platform} ${process.arch} |`);
    if (filter) {
        lines.push(`| Filter | ${escapeTableCell(filter)} |`);
    }
    lines.push('');
    lines.push('Columns:');
    lines.push('- `ratio` = current / base ops/sec (> 1.00x means current is faster)');
    lines.push('- `rme` = relative margin of error of latency (lower is better)');
    lines.push('- `n` = number of measured samples');
    lines.push('');
    lines.push('| Task Name | base ops/s | current ops/s | ratio | base rme | current rme | base n | current n |');
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const row of rows) {
        lines.push('| ' + [
            escapeTableCell(row.name),
            formatOps(row.baseOps),
            formatOps(row.currentOps),
            formatRatio(row.baseOps, row.currentOps),
            formatRme(row.baseRme),
            formatRme(row.currentRme),
            row.baseSamples === null ? 'n/a' : String(row.baseSamples),
            row.currentSamples === null ? 'n/a' : String(row.currentSamples),
        ].join(' | ') + ' |');
    }

    if (errors.length > 0) {
        lines.push('');
        lines.push('## Skipped / Errors');
        lines.push('');
        for (const error of errors) {
            lines.push(`- ${escapeTableCell(error)}`);
        }
    }

    lines.push('');
    return lines.join('\n');
}

function emitMarkdownComparison(markdown, outputPath) {
    if (!outputPath) {
        console.log(markdown.trimEnd());
        return;
    }
    const resolved = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, markdown);
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        printHelp();
        return;
    }

    const markdown = args.markdown || Boolean(args.output);
    const progress = markdown && !args.output ? console.error : console.log;

    const baseVersion = resolveBaseVersion(args.base);
    progress(`Resolving base ${PACKAGE_NAME}@${args.base} -> ${baseVersion}`);
    const baseInstall = ensureBaseModule(baseVersion);
    if (baseInstall.reused) {
        progress(`Using cached base module at ${baseInstall.moduleDir}`);
    }
    else {
        progress(`Installed base module at ${baseInstall.moduleDir}`);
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

    if (markdown) {
        const report = formatMarkdownComparison(
            currentPayloads[0].module,
            basePayloads[0].module,
            currentResults,
            baseResults,
            args.rounds,
            args.filter,
        );
        emitMarkdownComparison(report, args.output);
        if (args.output) {
            progress(`Wrote markdown report to ${path.resolve(args.output)}`);
        }
        return;
    }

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
