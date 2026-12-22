# 短漫剧下载器

Windows 和 macOS 桌面端短剧搜索、选集与批量下载工具，保留红果视频搜索下载，并接入多个公开资源来源。

![平台](https://img.shields.io/badge/平台-Windows%2010%2F11%20%7C%20macOS%20ARM64%2Fx64-blue)
![技术栈](https://img.shields.io/badge/技术栈-Electron%20%2B%20React%20%2B%20Node.js-47848F)
![协议](https://img.shields.io/badge/开源协议-GPL--3.0-orange)

## 当前版本做什么

- 按剧名搜索多个来源，并把结果按来源、名称和可用状态展示
- 打开剧集详情，选择指定分集后批量下载
- 保留红果视频的浏览、搜索、详情解析和下载功能
- 提供下载队列、暂停、重试、打开文件夹和文件清理
- 支持 FreeDrama.ai、Gcrush 的站点登录授权
- DramaDunyam 遇到 Cloudflare Turnstile 时提供独立的人工验证窗口
- 支持设置下载目录、命名格式、并发数和网络代理

本版本只保留搜索和下载流程，不提供内置视频播放器、在线播放和播放进度功能。

## 来源能力

| 来源 | 搜索与详情 | 客户端下载 | 说明 |
| --- | --- | --- | --- |
| 红果视频 | 浏览、搜索、详情解析 | 支持 | 原有红果视频功能继续保留 |
| FreeDrama.ai | 公开搜索、剧集详情 | 免费分集支持 | 受限分集需要站点授权 |
| Gcrush | 公开作品和分集接口 | 免费分集支持 | 受限分集需要站点授权 |
| 久久看剧 Souju5 | HTML 搜索和详情 | 展示网盘外链 | 需要在夸克或百度网盘中完成后续操作 |
| Narto Drama | 公开搜索、详情和集数 | 支持短时媒体地址 | 源站不可用时需要稍后重试 |
| DramaDunyam | 需要人工验证 | 由站点页面处理 | 点击“打开人工验证窗口”，在窗口中完成 Cloudflare 验证或直接操作站点 |

下载目录默认位于设置中的下载目录下。

```text
全平台短剧/<来源>/<剧名>/
```

受限分集、付费内容和网盘分享链接不会被伪装成可直接下载的资源。短时签名地址只在任务开始时获取，不长期保存到项目配置中。

## 使用方式

### 搜索和下载

1. 打开“全平台搜索”或“红果浏览”。
2. 输入剧名并搜索。
3. 点击结果打开详情侧边栏。
4. 选择可下载分集，点击“下载选中”。
5. 在“下载管理”查看进度、暂停、重试或打开文件夹。

### DramaDunyam 人工验证

1. 先执行一次全平台搜索。
2. 来源状态出现 DramaDunyam 的 Cloudflare 提示后，点击“打开人工验证窗口”。
3. 在独立窗口中完成站点要求的人工验证，或直接使用站点页面搜索。
4. 回到客户端重新执行搜索。

客户端不会代替用户完成验证码，也不会绕过站点验证。

### 站点登录

FreeDrama.ai 和 Gcrush 的登录入口位于搜索页的授权区域。登录窗口使用独立的持久化会话，授权状态会在客户端中刷新显示。

## 开发和构建

### 环境

- Node.js 18 或更高版本
- npm 9 或更高版本
- macOS 12 或更高版本，支持 Apple Silicon 和 Intel
- Windows 10 或 11 x64

### 本地运行

```bash
git clone https://github.com/CemaniY/DramaDownloader.git
cd DramaDownloader
npm install
npm run dev
```

### 准备 FFmpeg

合并功能和部分文件处理依赖 FFmpeg。打包前执行：

```bash
node scripts/setup-ffmpeg.js
```

脚本会在 macOS 下准备 arm64 和 x64 版本，并把运行时许可证文件一并保留。

### 构建发布包

```bash
# macOS，生成 arm64 和 x64 DMG
npm run build:mac

# Windows x64，生成便携版 EXE
npm run build:portable

# Windows x64，生成 NSIS 安装包
npm run build:installer
```

产物输出到 `dist/`。GitHub Release 使用 ASCII 文件名时，可运行：

```bash
node scripts/prepare-release-assets.js
```

当前版本的发布资产命名示例：

```text
DramaDownloader-1.2.0-mac-arm64.dmg
DramaDownloader-1.2.0-windows-x64-portable.exe
```

Windows 交叉构建是否能直接生成安装包取决于本机的 Wine 和 electron-builder 环境。便携版通常更适合在 macOS 上先生成并测试。

## 本地 API 和 MCP

桌面客户端启动后默认开启本地 API，只监听 `127.0.0.1`。端口默认为 `17890`，如果端口被占用会自动选择可用端口。服务描述文件位于应用数据目录的 `api.json`，其中包含 `baseUrl` 和 Bearer Token。

主要接口如下：

```text
GET  /api/v1/health
GET  /api/v1/sources
POST /api/v1/search
POST /api/v1/series/resolve
POST /api/v1/downloads
GET  /api/v1/downloads
GET  /api/v1/downloads/:id
POST /api/v1/downloads/:id/stop
POST /api/v1/downloads/:id/retry
GET  /api/v1/events
POST /api/v1/dramadunyam/verification/open
```

除健康检查外的接口都需要：

```http
Authorization: Bearer <token>
```

例如，其他项目可以读取 `api.json` 后调用：

```bash
curl -X POST "$BASE_URL/search" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"keyword":"霸道"}'
```

仓库内还提供 MCP stdio bridge。它会自动读取 API 描述文件，并把 MCP 工具转换成本地 API 调用：

```bash
npm install
npm run mcp
```

MCP 工具包括 `drama_search`、`drama_get_series`、`drama_download`、`drama_list_downloads`、`drama_task_status`、`drama_stop`、`drama_retry` 和 `drama_open_verification`。

MCP 客户端配置示例：

```json
{
  "mcpServers": {
    "short-drama-downloader": {
      "command": "node",
      "args": ["/path/to/DramaDownloader/scripts/mcp-server.js"]
    }
  }
}
```

API 不提供播放接口，只覆盖当前版本的搜索、详情、下载和任务管理。DramaDunyam 的人工验证仍需用户在客户端窗口中完成。

## 来源与许可证

本项目直接基于 [zhenyong97/hongguo-downloader](https://github.com/zhenyong97/hongguo-downloader) 改造，该项目的上游为 [327044572/hongguo-downloader](https://github.com/327044572/hongguo-downloader)。来源、修改范围和许可证要求见 [NOTICE](NOTICE)。

本项目整体使用 [GNU General Public License v3.0](LICENSE) 发布。第三方组件和 FFmpeg 许可证见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

公开仓库地址为 [CemaniY/DramaDownloader](https://github.com/CemaniY/DramaDownloader)。
