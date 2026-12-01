const { configuration } = require('./project-config');
const { pathsForPort } = require('./mongodb/paths');
async function inspect(settings) {
  if (settings.production) {
    const { createDatabase } = require('../backend/src/config/database');
    const db = createDatabase(settings.config);
    try {
      await db.connect();
      await db.check();
      return {
        running: true,
        owned: false,
        external: true,
        database: db.connection.name,
      };
    } finally {
      await db.disconnect();
    }
  }
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(
    `mongodb://127.0.0.1:${settings.mongoPort}/admin?directConnection=true`,
    { serverSelectionTimeoutMS: 1000, socketTimeoutMS: 1000 }
  );
  try {
    await client.connect();
    const safety = require('./mongodb/safety');
    const { serverStatus } = await safety.verifyServer(client);
    await client.db('hostelfix').command({ ping: 1 });
    return {
      running: true,
      owned: true,
      port: settings.mongoPort,
      replicaSet: 'rs0',
      database: 'hostelfix',
      pid: serverStatus.pid,
      version: serverStatus.version,
    };
  } catch (error) {
    if (
      error.name === 'MongoServerSelectionError' &&
      error.message.includes('ECONNREFUSED') &&
      !require('./mongodb/linux-process').portOccupied(settings.mongoPort)
    )
      return { running: false, owned: false, port: settings.mongoPort };
    throw new Error(
      `Database is unavailable or ownership could not be verified. Inspect ${pathsForPort(settings.mongoPort).logPath}.`,
      { cause: error }
    );
  } finally {
    await client.close();
  }
}
async function manage(action, settings) {
  if (settings.production)
    throw new Error(
      'Project-local MongoDB management is unavailable in production.'
    );
  return require('./mongodb/manage').manage(action);
}
async function ensure(settings) {
  if (settings.production) return false;
  return manage('start', settings);
}
async function main(action) {
  const settings = configuration();
  // All tools must resolve the same explicit owned port before loading guards.
  process.env.HOSTELFIX_TEST_PORT = String(settings.mongoPort);
  if (action === 'status' || action === 'health') {
    const status = await inspect(settings);
    console.log(JSON.stringify(status, null, 2));
    if (action === 'health' && !status.running) process.exitCode = 1;
  } else await manage(action, settings);
}
if (require.main === module)
  main(process.argv[2] || 'status').catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { inspect, ensure, manage, main };
