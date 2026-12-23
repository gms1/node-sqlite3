const path = require('path');

const DEFAULT_MODULE_PATH = path.resolve(__dirname, '../..');

function getModulePath() {
    const configured = process.env.BENCHMARK_SQLITE3_PATH;
    return configured ? path.resolve(configured) : DEFAULT_MODULE_PATH;
}

let cachedPath = null;
let cachedModule = null;

function loadSqlite3() {
    const modulePath = getModulePath();
    if (cachedModule === null || cachedPath !== modulePath) {
        cachedModule = require(modulePath);
        cachedPath = modulePath;
    }
    return cachedModule;
}

function describeModule() {
    const modulePath = getModulePath();
    let version;
    try {
        const pkg = require(path.join(modulePath, 'package.json'));
        version = pkg.version || null;
    }
    catch (err) {
        version = null;
    }
    return { path: modulePath, version };
}

module.exports = {
    DEFAULT_MODULE_PATH,
    getModulePath,
    loadSqlite3,
    describeModule,
};
