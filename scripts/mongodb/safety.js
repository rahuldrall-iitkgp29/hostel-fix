const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('dotenv');
const { TEST_PORT } = require('../../backend/src/config/testDatabase');
const { projectRoot, executable, pathsForPort } = require('./paths');
const { assertProcess, ownsListener } = require('./linux-process');
const { dataDirectory, configPath, statePath, logPath } =
  pathsForPort(TEST_PORT);
const member = `127.0.0.1:${TEST_PORT}`;
const expectedUris = Object.freeze({
  MONGODB_URI: `mongodb://${member}/hostelfix?replicaSet=rs0`,
  TEST_MONGODB_URI: `mongodb://${member}/hostelfix_test?replicaSet=rs0`,
});

class SetupError extends Error {}
function ensure(condition, message) {
  if (!condition) throw new SetupError(message);
}

function validateUris(values) {
  for (const key of Object.keys(expectedUris)) {
    ensure(
      values[key] === expectedUris[key],
      `${key} must be the exact documented local target; refusing missing, remote, credentialed, or alternate database/options.`
    );
  }
  return {
    MONGODB_URI: values.MONGODB_URI,
    TEST_MONGODB_URI: values.TEST_MONGODB_URI,
  };
}

function loadLocalUris(source = process.env) {
  const envFile = path.join(projectRoot, 'backend/.env');
  const file = fs.existsSync(envFile) ? parse(fs.readFileSync(envFile)) : {};
  const values = {};
  for (const key of Object.keys(expectedUris))
    values[key] = source[key] === undefined ? file[key] : source[key];
  return validateUris(values);
}

function validateState(state) {
  ensure(
    state?.projectRoot === projectRoot &&
      state.executable === executable &&
      state.configPath === configPath &&
      Number.isSafeInteger(state.pid) &&
      state.pid > 0 &&
      typeof state.start === 'string' &&
      /^\d+$/.test(state.start) &&
      typeof state.bootId === 'string' &&
      /^[a-f\d-]{36}$/.test(state.bootId),
    'Ownership record does not belong to this checkout.'
  );
}

function readOwnership() {
  let entry;
  try {
    entry = fs.lstatSync(statePath);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  ensure(
    entry.isFile() && fs.realpathSync(statePath) === statePath,
    'MongoDB ownership record must be a regular file inside this checkout.'
  );
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  validateState(state);
  return state;
}

function validateOwnership(state, parsed, serverStatus) {
  validateState(state);
  ensure(
    serverStatus.pid === state.pid,
    'MongoDB PID does not match the project ownership record.'
  );
  ensure(
    parsed.storage?.dbPath === dataDirectory,
    'MongoDB data directory does not belong to this checkout.'
  );
  ensure(
    parsed.systemLog?.path === logPath,
    'MongoDB log path does not belong to this checkout.'
  );
  ensure(
    parsed.net?.bindIp === '127.0.0.1' &&
      parsed.net.port === Number(TEST_PORT) &&
      parsed.net.unixDomainSocket?.enabled === false,
    'MongoDB is not bound exclusively to the configured loopback endpoint.'
  );
  // getCmdLineOpts reports --replSet as replSet, and YAML as replSetName.
  const replication = parsed.replication;
  ensure(
    replication &&
      (replication.replSetName ?? replication.replSet) === 'rs0' &&
      (replication.replSet === undefined || replication.replSet === 'rs0'),
    'MongoDB was not started as replica set rs0.'
  );
}

function validateReplicaConfig(config) {
  ensure(
    config._id === 'rs0' &&
      config.members?.length === 1 &&
      config.members[0].host === member,
    'Unexpected replica-set configuration; no automatic reconfiguration is permitted.'
  );
}

async function verifyServer(client, { primary = true } = {}) {
  const state = readOwnership();
  ensure(state, 'Project ownership record is missing. Run npm run db:start.');
  for (const file of [executable, configPath, dataDirectory, logPath])
    ensure(fs.realpathSync(file) === file, 'Unexpected MongoDB path.');
  assertProcess(state, configPath);
  ensure(
    ownsListener(state, TEST_PORT),
    'The project does not own the MongoDB listener.'
  );
  const admin = client.db('admin');
  const [{ parsed }, serverStatus] = await Promise.all([
    admin.command({ getCmdLineOpts: 1 }),
    admin.command({ serverStatus: 1 }),
  ]);
  validateOwnership(state, parsed, serverStatus);
  if (primary) {
    const { config } = await admin.command({ replSetGetConfig: 1 });
    validateReplicaConfig(config);
    const hello = await admin.command({ hello: 1 });
    ensure(
      hello.setName === 'rs0' && hello.isWritablePrimary === true,
      `rs0 PRIMARY is not available. Run npm run db:init or inspect ${logPath}.`
    );
  }
  return { parsed, serverStatus };
}

module.exports = {
  SetupError,
  ensure,
  projectRoot,
  dataDirectory,
  configPath,
  statePath,
  executable,
  expectedUris,
  member,
  validateUris,
  loadLocalUris,
  readOwnership,
  validateOwnership,
  validateReplicaConfig,
  verifyServer,
};
