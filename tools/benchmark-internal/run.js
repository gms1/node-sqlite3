const { Bench } = require('tinybench');
const path = require('path');
const { describeModule } = require('./module');

const DEFAULT_OPTIONS = {
    iterations: 5,
    warmupIterations: 1,
    warmupTime: 100,
    time: 1000,
};

function usageError(message) {
    const err = new Error(message);
    err.showUsage = true;
    return err;
}

function parseArgs(argv) {
    const options = {
        json: false,
        filter: null,
        modulePath: null,
        help: false,
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--json') {
            options.json = true;
        }
        else if (arg === '--help' || arg === '-h') {
            options.help = true;
        }
        else if (arg === '--module') {
            options.modulePath = argv[++i];
            if (!options.modulePath) throw usageError('--module requires a path');
        }
        else if (arg.startsWith('--module=')) {
            options.modulePath = arg.slice('--module='.length);
        }
        else if (arg === '--filter') {
            options.filter = argv[++i];
            if (!options.filter) throw usageError('--filter requires a pattern');
        }
        else if (arg.startsWith('--filter=')) {
            options.filter = arg.slice('--filter='.length);
        }
        else {
            throw usageError(`Unknown argument: ${arg}`);
        }
    }

    return options;
}

function printHelp() {
    console.log('Usage: node tools/benchmark-internal/run.js [options]');
    console.log('');
    console.log('Options:');
    console.log('  --module <path>    Load sqlite3 from the specified module directory');
    console.log('                     (default: repository root, or BENCHMARK_SQLITE3_PATH)');
    console.log('  --filter <text>    Only run benchmarks whose full name contains text');
    console.log('  --json             Print results as JSON instead of a table');
    console.log('  --help             Show this help');
}

function loadSuites() {
    return [
        require('./insert'),
        require('./operations'),
    ];
}

function resultFromTask(task) {
    const result = task.result;
    if (!result) {
        return { state: 'not-started', error: 'No result' };
    }
    if (result.state === 'errored') {
        return {
            state: 'errored',
            error: result.error ? result.error.message : String(result.error),
        };
    }
    if (!result.latency || !result.throughput) {
        return {
            state: result.state || 'unknown',
            error: 'No statistics available',
        };
    }
    return {
        state: result.state,
        throughput: result.throughput.mean,
        latency: result.latency.mean,
        rme: result.latency.rme,
        samples: result.latency.samplesCount,
    };
}

async function runBenchmarks() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        printHelp();
        return;
    }

    if (args.modulePath) {
        process.env.BENCHMARK_SQLITE3_PATH = path.resolve(args.modulePath);
    }
    else if (process.env.BENCHMARK_SQLITE3_PATH) {
        process.env.BENCHMARK_SQLITE3_PATH = path.resolve(process.env.BENCHMARK_SQLITE3_PATH);
    }

    process.chdir(__dirname);

    const moduleInfo = describeModule();
    const suites = loadSuites();
    const results = [];

    if (!args.json) {
        console.log(`Running sqlite3 benchmarks (${moduleInfo.path}${moduleInfo.version ? `, version ${moduleInfo.version}` : ''})...\n`);
    }

    for (const suite of suites) {
        const prefix = suite.prefix || 'benchmark';
        const entries = Object.entries(suite.benchmarks).filter(([name]) => {
            if (!args.filter) return true;
            const fullName = `${prefix}: ${name}`;
            return fullName.toLowerCase().includes(args.filter.toLowerCase());
        });
        if (entries.length === 0) continue;

        if (!args.json) {
            console.log(`=== ${prefix.toUpperCase()} BENCHMARKS ===\n`);
        }

        for (const [name, benchmark] of entries) {
            const fullName = `${prefix}: ${name}`;
            if (!args.json) {
                console.log(`Running: ${fullName}`);
            }

            const benchOptions = { ...DEFAULT_OPTIONS, ...(benchmark.options || {}) };
            const suiteRunner = new Bench(benchOptions);
            suiteRunner.add(fullName, benchmark.fn, {
                beforeAll: benchmark.beforeAll,
                afterAll: benchmark.afterAll,
                beforeEach: benchmark.beforeEach,
                afterEach: benchmark.afterEach,
            });

            await suiteRunner.run();
            const task = suiteRunner.tasks[0];
            const result = resultFromTask(task);
            results.push({ name: fullName, ...result });

            if (!args.json && result.state === 'errored') {
                console.log(`  errored: ${result.error}`);
            }
        }
    }

    if (args.json) {
        console.log(JSON.stringify({
            module: moduleInfo,
            results,
        }, null, 2));
        return;
    }

    console.log('\n=== RESULTS ===\n');

    const header = [
        'Task Name'.padEnd(45),
        'ops/sec'.padStart(15),
        'Average Time (ns)'.padStart(20),
        'Margin'.padStart(12),
        'Samples'.padStart(10),
    ].join('');
    console.log(header);
    console.log('-'.repeat(102));

    for (const result of results) {
        if (result.state === 'errored') {
            const row = [
                result.name.padEnd(45),
                'n/a'.padStart(15),
                'n/a'.padStart(20),
                'n/a'.padStart(12),
                '0'.padStart(10),
            ].join('');
            console.log(row);
            continue;
        }

        const opsSec = result.throughput.toFixed(2);
        const avgTime = (result.latency * 1e6).toFixed(2);
        const margin = result.rme.toFixed(2);

        const row = [
            result.name.padEnd(45),
            opsSec.padStart(15),
            avgTime.padStart(20),
            (margin + '%').padStart(12),
            result.samples.toString().padStart(10),
        ].join('');
        console.log(row);
    }

    const errors = results.filter((result) => result.state === 'errored');
    if (errors.length > 0) {
        console.log('\n=== ERRORS ===\n');
        for (const result of errors) {
            console.log(`${result.name}: ${result.error}`);
        }
    }
}

runBenchmarks()
    .catch((err) => {
        if (err.showUsage) {
            console.error('Benchmark failed:', err.message);
            console.error('');
            printHelp();
        }
        else {
            console.error('Benchmark failed:', err);
        }
        process.exit(1);
    });
