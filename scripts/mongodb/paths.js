const fs = require('node:fs');
const path = require('node:path');

const projectRoot = fs.realpathSync(path.resolve(__dirname, '../..'));
const toolsDirectory = path.join(projectRoot, 'tools/mongodb');
const archiveBase = 'mongodb-linux-x86_64-ubuntu2404-8.0.34';
const executable = path.join(toolsDirectory, archiveBase, 'bin/mongod');

function pathsForPort(port) {
  const directory = path.join(
    projectRoot,
    Number(port) === 27017 ? '.local' : `.local/mongodb-test-${port}`
  );
  const runtimeDirectory = path.join(directory, 'mongodb-runtime');
  const logDirectory = path.join(directory, 'mongodb-logs');
  return {
    runtimeDirectory,
    logDirectory,
    logPath: path.join(logDirectory, 'mongod.log'),
    dataDirectory: path.join(directory, 'mongodb-data'),
    configPath: path.join(runtimeDirectory, 'mongod.cfg'),
    statePath: path.join(runtimeDirectory, 'instance.json'),
  };
}

module.exports = {
  projectRoot,
  toolsDirectory,
  archiveBase,
  executable,
  pathsForPort,
};
