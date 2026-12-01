const fs = require('node:fs');
const path = require('node:path');
const { executable, projectRoot } = require('./paths');

const bootId = () =>
  fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();

function processStart(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return fields[0] === 'Z' || fields[0] === 'X' ? null : fields[19];
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function matchesProcess(state) {
  return bootId() === state.bootId && processStart(state.pid) === state.start;
}

function assertProcess(state, configPath) {
  const directory = `/proc/${state.pid}`;
  const args = fs.readFileSync(`${directory}/cmdline`, 'utf8').split('\0');
  if (
    !matchesProcess(state) ||
    fs.readlinkSync(`${directory}/exe`) !== executable ||
    args.length !== 4 ||
    args[0] !== executable ||
    args[1] !== '--config' ||
    args[2] !== configPath
  )
    throw new Error(
      'Linux process does not match the MongoDB ownership record.'
    );
}

function listeningSockets(directory) {
  return ['tcp', 'tcp6'].flatMap((table) =>
    fs
      .readFileSync(`${directory}/${table}`, 'utf8')
      .split('\n')
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter((fields) => fields[3] === '0A')
      .map((fields) => ({ address: fields[1], inode: fields[9] }))
  );
}

const portHex = (port) =>
  Number(port).toString(16).toUpperCase().padStart(4, '0');

function portOccupied(port) {
  return listeningSockets('/proc/net').some(({ address }) =>
    address.endsWith(`:${portHex(port)}`)
  );
}

function ownsListener(state, port) {
  const directory = `/proc/${state.pid}`;
  const sockets = new Set();
  for (const fd of fs.readdirSync(`${directory}/fd`)) {
    try {
      const link = fs.readlinkSync(`${directory}/fd/${fd}`);
      const socket = /^socket:\[(\d+)\]$/.exec(link);
      if (socket) sockets.add(socket[1]);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const listeners = listeningSockets(`${directory}/net`).filter(({ inode }) =>
    sockets.has(inode)
  );
  if (listeners.length === 0) return false;
  if (
    listeners.length !== 1 ||
    listeners[0].address !== `0100007F:${portHex(port)}`
  )
    throw new Error(
      'MongoDB is listening outside the expected loopback endpoint.'
    );
  return matchesProcess(state);
}

function createPrivateDirectory(directory) {
  const relative = path.relative(projectRoot, directory);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative))
    throw new Error('Expected a directory inside the project checkout.');
  let current = projectRoot;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    try {
      fs.mkdirSync(current, { mode: 0o700 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    if (!fs.lstatSync(current).isDirectory())
      throw new Error(`Expected a real checkout directory at ${current}.`);
  }
}

module.exports = {
  bootId,
  processStart,
  matchesProcess,
  assertProcess,
  ownsListener,
  portOccupied,
  createPrivateDirectory,
};
