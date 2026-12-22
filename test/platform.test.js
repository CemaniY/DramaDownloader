const test = require('node:test');
const assert = require('node:assert/strict');

const {
  getFfmpegCandidates,
  getFfmprobeCandidates,
  getElectronBuilderConfig,
} = require('../src/platform');

test('macOS uses extensionless bundled ffmpeg binaries and skips Windows paths', () => {
  assert.deepEqual(
    getFfmpegCandidates({
      platform: 'darwin',
      resourcesPath: '/Applications/Hongguo.app/Contents/Resources',
      appDir: '/workspace/hongguo-downloader',
    }),
    [
      '/Applications/Hongguo.app/Contents/Resources/bin/ffmpeg',
      '/workspace/hongguo-downloader/build/ffmpeg/ffmpeg',
      'ffmpeg',
    ],
  );
});

test('Windows keeps .exe bundled binary names', () => {
  assert.deepEqual(
    getFfmpegCandidates({
      platform: 'win32',
      resourcesPath: 'C:\\Program Files\\Hongguo\\resources',
      appDir: 'C:\\workspace\\hongguo-downloader',
    }),
    [
      'C:\\Program Files\\Hongguo\\resources\\bin\\ffmpeg.exe',
      'C:\\workspace\\hongguo-downloader\\build\\ffmpeg\\ffmpeg.exe',
      'ffmpeg.exe',
    ],
  );
});

test('macOS uses extensionless bundled ffprobe binaries', () => {
  assert.deepEqual(
    getFfmprobeCandidates({
      platform: 'darwin',
      resourcesPath: '/Applications/Hongguo.app/Contents/Resources',
      appDir: '/workspace/hongguo-downloader',
    }),
    [
      '/Applications/Hongguo.app/Contents/Resources/bin/ffprobe',
      '/workspace/hongguo-downloader/build/ffmpeg/ffprobe',
      'ffprobe',
    ],
  );
});

test('builder config exposes macOS arm64 and x64 dmg targets', () => {
  const config = getElectronBuilderConfig();
  assert.deepEqual(config.mac.target, [
    { target: 'dmg', arch: ['arm64', 'x64'] },
  ]);
  assert.equal(config.mac.category, 'public.app-category.video');
  assert.equal(config.afterPack, 'scripts/after-pack.js');
  assert.equal(config.win.target[0].target, 'nsis');
});
