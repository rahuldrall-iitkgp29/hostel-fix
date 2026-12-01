const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { TEST_PORT } = require('../../backend/src/config/testDatabase');
const { runAdmin } = require('./admin');
const {
  bootId,
  processStart,
  matchesProcess,
  assertProcess,
  ownsListener,
  portOccupied,
  createPrivateDirectory,
} = require('./linux-process');
const {
  archiveBase,
  executable,
  pathsForPort,
  projectRoot,
  toolsDirectory,
} = require('./paths');
const { ensure, readOwnership } = require('./safety');

const archiveHash =
  '3e55cdcf7013fbc805d29d8195230df4b23c7688733ee15ad58ac6bc2a416611';
const {
  runtimeDirectory,
  logDirectory,
  logPath,
  dataDirectory,
  configPath,
  statePath,
} = pathsForPort(TEST_PORT);

async function run(command, args, options) {
  const [code, signal] = await once(
    spawn(command, args, { stdio: 'inherit', ...options }),
    'exit'
  );
  ensure(code === 0, `${command} exited with ${signal ?? code}.`);
}

function openPrivate(file) {
  const descriptor = fs.openSync(
    file,
    fs.constants.O_WRONLY |
      fs.constants.O_CREAT |
      fs.constants.O_APPEND |
      fs.constants.O_NOFOLLOW |
      fs.constants.O_NONBLOCK,
    0o600
  );
  try {
    ensure(
      fs.fstatSync(descriptor).isFile(),
      `Expected a regular file at ${file}.`
    );
    return descriptor;
  } catch (error) {
    fs.closeSync(descriptor);
    throw error;
  }
}

async function withLock(directory, operation) {
  createPrivateDirectory(directory);
  const lock = openPrivate(path.join(directory, 'management.lock'));
  try {
    // flock locks the shared open file description inherited as descriptor 3.
    await run('flock', ['--exclusive', '--timeout', '90', '3'], {
      stdio: ['ignore', 'inherit', 'inherit', lock],
    });
    return await operation();
  } finally {
    fs.closeSync(lock);
  }
}

function writeJson(file, data) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(data, null, 2), {
      flag: 'wx',
      mode: 0o600,
    });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

async function install() {
  if (fs.existsSync(executable)) {
    ensure(
      fs.realpathSync(executable) === executable,
      'Unexpected mongod path.'
    );
    await run(executable, ['--version']);
    console.log('Existing project-local MongoDB installation retained.');
    return;
  }

  const staging = fs.mkdtempSync(path.join(toolsDirectory, '.install-'));
  try {
    const archive = path.join(staging, `${archiveBase}.tgz`);
    await run('curl', [
      '--fail',
      '--location',
      '--silent',
      '--show-error',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--retry',
      '2',
      '--connect-timeout',
      '15',
      '--max-time',
      '300',
      '--output',
      archive,
      `https://fastdl.mongodb.org/linux/${archiveBase}.tgz`,
    ]);
    const hash = createHash('sha256');
    for await (const buffer of fs.createReadStream(archive))
      hash.update(buffer);
    ensure(
      hash.digest('hex') === archiveHash,
      'MongoDB archive SHA-256 mismatch.'
    );
    await run('tar', ['-xzf', archive, '-C', staging, '--no-same-owner']);
    const extracted = path.join(staging, archiveBase);
    await run(path.join(extracted, 'bin/mongod'), ['--version']);
    fs.renameSync(extracted, path.dirname(path.dirname(executable)));
    console.log('MongoDB installed under tools/mongodb/.');
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function requireFreePort() {
  ensure(
    !portOccupied(TEST_PORT),
    `MongoDB port ${TEST_PORT} is occupied by another listener. Select a free HOSTELFIX_TEST_PORT.`
  );
}

async function launch() {
  ensure(fs.existsSync(executable), 'Run npm run db:install first.');
  ensure(fs.realpathSync(executable) === executable, 'Unexpected mongod path.');
  createPrivateDirectory(dataDirectory);
  createPrivateDirectory(logDirectory);
  fs.closeSync(openPrivate(logPath));
  writeJson(configPath, {
    storage: {
      dbPath: dataDirectory,
      wiredTiger: { engineConfig: { cacheSizeGB: 0.25 } },
    },
    systemLog: { destination: 'file', path: logPath, logAppend: true },
    net: {
      bindIp: '127.0.0.1',
      port: Number(TEST_PORT),
      unixDomainSocket: { enabled: false },
    },
    replication: { replSetName: 'rs0' },
  });
  const output = openPrivate(path.join(logDirectory, 'startup.log'));
  try {
    const child = spawn(executable, ['--config', configPath], {
      detached: true,
      cwd: projectRoot,
      stdio: ['ignore', output, output],
    });
    await once(child, 'spawn');
    child.unref();
    try {
      const start = processStart(child.pid);
      ensure(start, `mongod exited during startup. Inspect ${logDirectory}.`);
      const state = {
        pid: child.pid,
        bootId: bootId(),
        start,
        projectRoot,
        executable,
        configPath,
      };
      writeJson(statePath, state);
      return state;
    } catch (error) {
      child.kill('SIGTERM');
      throw error;
    }
  } finally {
    fs.closeSync(output);
  }
}

async function start(state) {
  const started = !state;
  if (started) {
    requireFreePort();
    state = await launch();
  }
  const deadline = Date.now() + 30000;
  for (;;) {
    ensure(
      matchesProcess(state),
      `mongod exited during startup. Inspect ${logDirectory}.`
    );
    assertProcess(state, configPath);
    if (ownsListener(state, TEST_PORT)) break;
    ensure(
      Date.now() < deadline,
      `MongoDB startup timed out. Inspect ${logDirectory}.`
    );
    await delay(250);
  }
  await runAdmin('init');
  return started;
}

async function stop(state) {
  if (!state) {
    requireFreePort();
    fs.rmSync(statePath, { force: true });
    console.log('Project MongoDB is stopped. Data retained.');
    return;
  }
  await runAdmin('stop');
  const deadline = Date.now() + 30000;
  while (matchesProcess(state)) {
    ensure(
      Date.now() < deadline,
      `MongoDB shutdown timed out. Inspect ${logPath}.`
    );
    await delay(250);
  }
  fs.unlinkSync(statePath);
  console.log('Project MongoDB stopped. Data retained.');
}

async function manage(action) {
  ensure(
    process.platform === 'linux' && process.arch === 'x64',
    'The project MongoDB manager requires Ubuntu on x86_64.'
  );
  if (action === 'install') return withLock(toolsDirectory, install);
  ensure(
    ['start', 'stop', 'init', 'verify'].includes(action),
    'Unknown database action.'
  );
  return withLock(runtimeDirectory, async () => {
    const recorded = readOwnership();
    const state = recorded && matchesProcess(recorded) ? recorded : null;
    if (action === 'start') return start(state);
    if (action === 'stop') return stop(state);
    ensure(state, 'Project MongoDB is stopped. Run npm run db:start.');
    return runAdmin(action);
  });
}

module.exports = { manage };
