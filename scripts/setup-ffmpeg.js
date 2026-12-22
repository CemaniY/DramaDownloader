/**
 * setup-ffmpeg.js —— 打包前置：下载并放置内置 ffmpeg
 *
 * 为什么需要：
 *   一键合并功能依赖 ffmpeg，但它体积较大，不纳入版本管理。
 *   clone 仓库后执行一次本脚本，即可把 ffmpeg / ffprobe（Windows 为 .exe）放到
 *   build/ffmpeg/，之后 `npm run build` 会通过 extraResources 打进安装包。
 *
 * Windows 从 Gyan essentials 包下载；macOS 自动准备 arm64 与 x64 的可分发版本，
 * Linux 从 PATH 复制本机已安装的 ffmpeg/ffprobe。
 *
 * 用法：node scripts/setup-ffmpeg.js
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DEST = path.join(ROOT, 'build', 'ffmpeg');
const ZIP = path.join(ROOT, 'build', 'ffmpeg-essentials.zip');
const TMP = path.join(ROOT, 'build', '_ffmpeg_tmp');

const URL =
  process.env.FFMPEG_ZIP_URL ||
  'https://github.com/GyanD/codexffmpeg/releases/download/7.1/ffmpeg-7.1-essentials_build.zip';
const MAC_STATIC_BASE_URL = process.env.MAC_FFMPEG_BASE_URL || 'https://www.osxexperts.net';
const MAC_ARCHES = ['arm64', 'x64'];
const MAC_ARCH_SUFFIX = { arm64: 'arm', x64: 'intel' };

function exists(p) {
  try { return fs.existsSync(p) && fs.statSync(p).size > 1024 * 1024; } catch (_) { return false; }
}

function findOnPath(name) {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      if (fs.existsSync(candidate) && (fs.statSync(candidate).mode & 0o111)) return candidate;
    } catch (_) {}
  }
  return null;
}

function copyPair(ffmpegSrc, ffprobeSrc, destDir) {
  if (!ffmpegSrc || !ffprobeSrc) throw new Error('未找到完整的 ffmpeg/ffprobe 二进制对');
  fs.mkdirSync(destDir, { recursive: true });
  const ffmpegDest = path.join(destDir, 'ffmpeg');
  const ffprobeDest = path.join(destDir, 'ffprobe');
  fs.copyFileSync(ffmpegSrc, ffmpegDest);
  fs.copyFileSync(ffprobeSrc, ffprobeDest);
  fs.chmodSync(ffmpegDest, 0o755);
  fs.chmodSync(ffprobeDest, 0o755);
  return { ffmpegDest, ffprobeDest };
}

function find(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return p;
    if (e.isDirectory()) {
      const result = find(p, name);
      if (result) return result;
    }
  }
  return null;
}

function downloadWithCurl(url, dest) {
  execFileSync('curl', [
    '-L', '--fail', '--retry', '3', '--retry-delay', '2',
    '--connect-timeout', '20', '--output', dest, url,
  ], { stdio: 'inherit' });
}

function prepareMacBinaries() {
  fs.mkdirSync(DEST, { recursive: true });
  for (const arch of MAC_ARCHES) {
    const archDir = path.join(DEST, arch);
    const ready = exists(path.join(archDir, 'ffmpeg')) && exists(path.join(archDir, 'ffprobe'));
    if (!ready) {
      const suffix = MAC_ARCH_SUFFIX[arch];
      const ffmpegOverride = process.env[`FFMPEG_BIN_${arch.toUpperCase()}`];
      const ffprobeOverride = process.env[`FFPROBE_BIN_${arch.toUpperCase()}`];
      let ffmpegSrc = ffmpegOverride;
      let ffprobeSrc = ffprobeOverride;
      if (!ffmpegSrc || !ffprobeSrc) {
        const tmpDir = path.join(ROOT, 'build', `_ffmpeg_tmp_${arch}`);
        fs.rmSync(tmpDir, { recursive: true, force: true });
        fs.mkdirSync(tmpDir, { recursive: true });
        const ffmpegZip = path.join(tmpDir, 'ffmpeg.zip');
        const ffprobeZip = path.join(tmpDir, 'ffprobe.zip');
        console.log(`正在下载 macOS ${arch} FFmpeg…`);
        downloadWithCurl(`${MAC_STATIC_BASE_URL}/ffmpeg80${suffix}.zip`, ffmpegZip);
        downloadWithCurl(`${MAC_STATIC_BASE_URL}/ffprobe80${suffix}.zip`, ffprobeZip);
        execFileSync('unzip', ['-q', '-o', ffmpegZip, '-d', tmpDir], { stdio: 'inherit' });
        execFileSync('unzip', ['-q', '-o', ffprobeZip, '-d', tmpDir], { stdio: 'inherit' });
        if (!ffmpegSrc) ffmpegSrc = find(tmpDir, 'ffmpeg');
        if (!ffprobeSrc) ffprobeSrc = find(tmpDir, 'ffprobe');
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      if (!ffmpegSrc || !ffprobeSrc) throw new Error(`macOS ${arch} 压缩包中缺少 ffmpeg/ffprobe`);
      copyPair(ffmpegSrc, ffprobeSrc, archDir);
    }
    console.log(`macOS ${arch} FFmpeg 已就绪：${archDir}`);
  }

  // 开发态仍从 build/ffmpeg/ 根目录解析，使用当前机器对应架构的版本。
  const hostArch = process.arch === 'x64' ? 'x64' : 'arm64';
  const hostDir = path.join(DEST, hostArch);
  const rootPair = copyPair(path.join(hostDir, 'ffmpeg'), path.join(hostDir, 'ffprobe'), DEST);
  console.log('开发态 FFmpeg 已就绪：');
  console.log(`  ${rootPair.ffmpegDest}  ${(fs.statSync(rootPair.ffmpegDest).size / 1048576).toFixed(1)}MB`);
  console.log(`  ${rootPair.ffprobeDest}  ${(fs.statSync(rootPair.ffprobeDest).size / 1048576).toFixed(1)}MB`);
}

function copyUnixBinaries() {
  const ffmpegSrc = process.env.FFMPEG_BIN || findOnPath('ffmpeg');
  const ffprobeSrc = process.env.FFPROBE_BIN || findOnPath('ffprobe');
  if (!ffmpegSrc || !ffprobeSrc) {
    throw new Error('未找到 ffmpeg/ffprobe。Linux 请先安装 ffmpeg，或设置 FFMPEG_BIN 和 FFPROBE_BIN。');
  }
  fs.mkdirSync(DEST, { recursive: true });
  const pair = copyPair(ffmpegSrc, ffprobeSrc, DEST);
  console.log('已从系统 PATH 准备 Linux FFmpeg：');
  console.log(`  ${pair.ffmpegDest}  ${(fs.statSync(pair.ffmpegDest).size / 1048576).toFixed(1)}MB`);
  console.log(`  ${pair.ffprobeDest}  ${(fs.statSync(pair.ffprobeDest).size / 1048576).toFixed(1)}MB`);
}

function download(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 8) return reject(new Error('重定向过多'));
    https
      .get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return download(res.headers.location, dest, redirects + 1).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error('HTTP ' + res.statusCode));
        }
        const total = parseInt(res.headers['content-length'] || '0', 10);
        let got = 0;
        let lastPct = -1;
        const ws = fs.createWriteStream(dest);
        res.on('data', (c) => {
          got += c.length;
          if (total) {
            const pct = Math.floor((got / total) * 100);
            if (pct >= lastPct + 10) { lastPct = pct; console.log(`  下载中 ${pct}%`); }
          }
        });
        res.pipe(ws);
        ws.on('finish', () => resolve());
        ws.on('error', reject);
      })
      .on('error', reject);
  });
}

(async () => {
  if (process.platform === 'darwin') {
    prepareMacBinaries();
    return;
  }
  if (process.platform !== 'win32') {
    copyUnixBinaries();
    return;
  }

  const ffmpegExe = path.join(DEST, 'ffmpeg.exe');
  const ffprobeExe = path.join(DEST, 'ffprobe.exe');

  // 许可证文本随源码入库，这里只做一次存在性校验（合规需要）
  const requiredLicenses = ['COPYING.GPLv3', 'COPYING.GPLv2', 'COPYING.LGPLv2.1', 'LICENSE.md', 'FFMPEG-NOTICE.txt'];
  const missing = requiredLicenses.filter((f) => !fs.existsSync(path.join(DEST, f)));
  if (missing.length) {
    console.warn('警告：build/ffmpeg/ 缺少以下许可文件，分发前请补回：');
    missing.forEach((f) => console.warn('  - ' + f));
  }

  if (exists(ffmpegExe) && exists(ffprobeExe)) {
    console.log('ffmpeg 已就绪：' + DEST);
    return;
  }

  fs.mkdirSync(DEST, { recursive: true });
  fs.mkdirSync(path.dirname(ZIP), { recursive: true });

  console.log('正在下载 ffmpeg essentials（约 88MB）…');
  await download(URL, ZIP);
  console.log('下载完成：' + (fs.statSync(ZIP).size / 1048576).toFixed(1) + 'MB');

  console.log('正在解压…');
  fs.rmSync(TMP, { recursive: true, force: true });
  // 用 PowerShell 解压（Windows 自带，无需额外依赖）
  execFileSync('powershell', [
    '-NoProfile', '-Command',
    `Expand-Archive -LiteralPath '${ZIP}' -DestinationPath '${TMP}' -Force`,
  ], { stdio: 'inherit' });

  const srcFf = find(TMP, 'ffmpeg.exe');
  const srcFp = find(TMP, 'ffprobe.exe');
  if (!srcFf || !srcFp) throw new Error('压缩包里没找到 ffmpeg.exe / ffprobe.exe');

  fs.copyFileSync(srcFf, ffmpegExe);
  fs.copyFileSync(srcFp, ffprobeExe);

  fs.rmSync(TMP, { recursive: true, force: true });
  fs.rmSync(ZIP, { force: true });

  console.log('完成：');
  console.log('  ' + ffmpegExe + '  ' + (fs.statSync(ffmpegExe).size / 1048576).toFixed(1) + 'MB');
  console.log('  ' + ffprobeExe + '  ' + (fs.statSync(ffprobeExe).size / 1048576).toFixed(1) + 'MB');
})().catch((e) => {
  console.error('失败：' + e.message);
  if (process.platform === 'darwin') {
    console.error('可设置 FFMPEG_BIN_ARM64、FFPROBE_BIN_ARM64、FFMPEG_BIN_X64、FFPROBE_BIN_X64 后重试。');
  } else if (process.platform === 'win32') {
    console.error('可手动下载 ffmpeg essentials 并把 ffmpeg.exe / ffprobe.exe 放进 build/ffmpeg/。');
  } else {
    console.error('可安装系统 ffmpeg/ffprobe，或设置 FFMPEG_BIN 和 FFPROBE_BIN。');
  }
  process.exit(1);
});
