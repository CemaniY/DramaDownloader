const path = require('path');

function getBinaryName(name, platform = process.platform) {
  return platform === 'win32' ? `${name}.exe` : name;
}

function getFfmpegCandidates({
  platform = process.platform,
  resourcesPath = process.resourcesPath,
  appDir = __dirname,
} = {}) {
  const pathApi = platform === 'win32' ? path.win32 : path;
  const binary = getBinaryName('ffmpeg', platform);
  const candidates = [];
  if (resourcesPath) candidates.push(pathApi.join(resourcesPath, 'bin', binary));
  candidates.push(pathApi.join(appDir, 'build', 'ffmpeg', binary));
  candidates.push(binary);
  return candidates;
}

function getFfmprobeCandidates({
  platform = process.platform,
  resourcesPath = process.resourcesPath,
  appDir = __dirname,
} = {}) {
  const pathApi = platform === 'win32' ? path.win32 : path;
  const binary = getBinaryName('ffprobe', platform);
  const candidates = [];
  if (resourcesPath) candidates.push(pathApi.join(resourcesPath, 'bin', binary));
  candidates.push(pathApi.join(appDir, 'build', 'ffmpeg', binary));
  candidates.push(binary);
  return candidates;
}

function getElectronBuilderConfig() {
  return require('../package.json').build;
}

module.exports = {
  getBinaryName,
  getFfmpegCandidates,
  getFfmprobeCandidates,
  getElectronBuilderConfig,
};
