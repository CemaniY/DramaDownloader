#!/usr/bin/env node
const fs = require('fs');
const os = require('os');
const path = require('path');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');

function descriptorCandidates() {
  const candidates = [];
  if (process.env.DRAMA_DOWNLOADER_API_FILE) candidates.push(process.env.DRAMA_DOWNLOADER_API_FILE);
  if (process.platform === 'darwin') {
    candidates.push(path.join(os.homedir(), 'Library', 'Application Support', '短漫剧下载器', 'api.json'));
    candidates.push(path.join(os.homedir(), 'Library', 'Application Support', 'hongguo-downloader', 'api.json'));
  } else if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    candidates.push(path.join(appData, '短漫剧下载器', 'api.json'));
    candidates.push(path.join(appData, 'hongguo-downloader', 'api.json'));
  } else {
    candidates.push(path.join(os.homedir(), '.config', '短漫剧下载器', 'api.json'));
    candidates.push(path.join(os.homedir(), '.config', 'hongguo-downloader', 'api.json'));
  }
  return [...new Set(candidates.filter(Boolean))];
}

async function readDescriptor() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    for (const file of descriptorCandidates()) {
      try {
        const descriptor = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (descriptor.baseUrl && descriptor.token) return descriptor;
      } catch (_) {}
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`找不到短漫剧下载器 API。请先启动客户端，或设置 DRAMA_DOWNLOADER_API_FILE。搜索路径：${descriptorCandidates().join(', ')}`);
}

function textResult(value, isError = false) {
  return {
    isError,
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  };
}

async function main() {
  const descriptor = await readDescriptor();
  const request = async (method, route, body) => {
    const response = await fetch(`${descriptor.baseUrl}${route}`, {
      method,
      headers: { Authorization: `Bearer ${descriptor.token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json();
    if (!response.ok || payload.success === false) throw new Error(payload.error?.message || payload.error || `HTTP ${response.status}`);
    return payload.data;
  };

  const server = new McpServer({ name: 'short-drama-downloader', version: descriptor.version || '1.0.0' });

  server.registerTool('drama_search', {
    description: '搜索短剧来源，返回可解析的剧集结果。',
    inputSchema: { keyword: z.string().min(1), source: z.string().optional() },
  }, async ({ keyword, source }) => textResult(await request('POST', '/search', { keyword, source })));

  server.registerTool('drama_sources', {
    description: '列出当前客户端可用的短剧来源。',
    inputSchema: {},
  }, async () => textResult(await request('GET', '/sources')));

  server.registerTool('drama_auth_status', {
    description: '查询受限来源的登录授权状态。',
    inputSchema: {},
  }, async () => textResult(await request('GET', '/auth/status')));

  server.registerTool('drama_get_series', {
    description: '获取一个搜索结果的剧集详情和可下载分集。',
    inputSchema: { item: z.record(z.any()) },
  }, async ({ item }) => textResult(await request('POST', '/series/resolve', { item })));

  server.registerTool('drama_download', {
    description: '提交已选分集下载任务。',
    inputSchema: {
      provider: z.string(),
      seriesId: z.union([z.string(), z.number()]),
      seriesTitle: z.string(),
      cover: z.string().optional(),
      episodes: z.array(z.record(z.any())).min(1),
    },
  }, async (payload) => textResult(await request('POST', '/downloads', payload)));

  server.registerTool('drama_list_downloads', {
    description: '查询下载任务列表，可按状态筛选。',
    inputSchema: { status: z.string().optional() },
  }, async ({ status }) => textResult(await request('GET', `/downloads${status ? `?status=${encodeURIComponent(status)}` : ''}`)));

  server.registerTool('drama_queue_status', {
    description: '查询下载队列的运行和等待数量。',
    inputSchema: {},
  }, async () => textResult(await request('GET', '/queue')));

  server.registerTool('drama_pause_queue', {
    description: '暂停下载队列中尚未完成的任务。',
    inputSchema: {},
  }, async () => textResult(await request('POST', '/queue/pause', {})));

  server.registerTool('drama_resume_queue', {
    description: '恢复已暂停的下载任务。',
    inputSchema: {},
  }, async () => textResult(await request('POST', '/queue/resume', {})));

  server.registerTool('drama_hongguo_resolve', {
    description: '解析红果视频剧集并获取分集列表。',
    inputSchema: { input: z.union([z.string(), z.number()]) },
  }, async ({ input }) => textResult(await request('POST', '/hongguo/resolve', { input })));

  server.registerTool('drama_hongguo_download', {
    description: '提交红果视频分集下载任务。',
    inputSchema: {
      seriesId: z.union([z.string(), z.number()]),
      seriesTitle: z.string(),
      cover: z.string().optional(),
      episodes: z.array(z.record(z.any())).min(1),
    },
  }, async (payload) => textResult(await request('POST', '/hongguo/download', payload)));

  server.registerTool('drama_task_status', {
    description: '查询单个下载任务状态。',
    inputSchema: { taskId: z.string() },
  }, async ({ taskId }) => textResult(await request('GET', `/downloads/${encodeURIComponent(taskId)}`)));

  server.registerTool('drama_stop', {
    description: '停止下载任务。',
    inputSchema: { taskId: z.string() },
  }, async ({ taskId }) => textResult(await request('POST', `/downloads/${encodeURIComponent(taskId)}/stop`, {})));

  server.registerTool('drama_retry', {
    description: '重试下载任务。',
    inputSchema: { taskId: z.string() },
  }, async ({ taskId }) => textResult(await request('POST', `/downloads/${encodeURIComponent(taskId)}/retry`, {})));

  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
