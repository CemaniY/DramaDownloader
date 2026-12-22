/**
 * after-pack.js —— 把与目标架构匹配的 macOS FFmpeg 注入 .app。
 *
 * electron-builder 在同一次构建中会分别打包 arm64 与 x64。仓库里的
 * build/ffmpeg/ 根目录仍兼容 Windows 和开发态；macOS 产物则从
 * build/ffmpeg/<arch>/ 选择对应的二进制，避免 Intel 包误带 arm64 文件。
 */
const fs = require('fs');
const path = require('path');
const { Arch } = require('builder-util');

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const arch = Arch[context.arch];
  if (arch !== 'arm64' && arch !== 'x64') {
    throw new Error(`不支持的 macOS FFmpeg 架构：${arch || context.arch}`);
  }

  const projectDir = context.packager.projectDir;
  const sourceDir = path.join(projectDir, 'build', 'ffmpeg', arch);
  const appPath = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
  );
  const targetDir = path.join(appPath, 'Contents', 'Resources', 'bin');
  const binaries = ['ffmpeg', 'ffprobe'];

  for (const name of binaries) {
    const source = path.join(sourceDir, name);
    const target = path.join(targetDir, name);
    if (!fs.existsSync(source)) {
      throw new Error(`缺少 macOS ${arch} ${name}：${source}。请先运行 node scripts/setup-ffmpeg.js`);
    }
    fs.copyFileSync(source, target);
    fs.chmodSync(target, 0o755);
  }

  console.log(`[after-pack] 已注入 macOS ${arch} FFmpeg：${targetDir}`);
};
