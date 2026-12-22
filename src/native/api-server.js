const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const API_VERSION = 'v1';
const DEFAULT_PORT = 17890;
const MAX_BODY_BYTES = 1024 * 1024;

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function success(data, requestId) {
  return { success: true, data, error: null, requestId };
}

function failure(error, requestId, code = 'request_failed') {
  return { success: false, data: null, error: { code, message: String(error || '请求失败') }, requestId };
}

function requestId() {
  return crypto.randomBytes(8).toString('hex');
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (_) { reject(new Error('请求体不是有效 JSON')); }
    });
    req.on('error', reject);
  });
}

function bearerToken(req) {
  const value = String(req.headers.authorization || '');
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function safeTask(task) {
  if (!task) return null;
  const copy = { ...task };
  delete copy.cancelSource;
  delete copy.writer;
  delete copy.providerInfo?.episode?.raw;
  return copy;
}

function createApiServer(options = {}) {
  const userDataDir = options.userDataDir || process.cwd();
  const tokenPath = path.join(userDataDir, 'api-token.json');
  const descriptorPath = path.join(userDataDir, 'api.json');
  const handlers = options.handlers || {};
  const clients = new Set();
  let server = null;
  let descriptor = null;
  let token = '';
  let configuredPort = Number(options.port) || DEFAULT_PORT;

  function loadToken() {
    try {
      const saved = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
      if (typeof saved.token === 'string' && saved.token.length >= 32) token = saved.token;
    } catch (_) {}
    if (!token) {
      token = crypto.randomBytes(32).toString('hex');
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.writeFileSync(tokenPath, JSON.stringify({ token }, null, 2), { encoding: 'utf8', mode: 0o600 });
    }
  }

  function writeDescriptor() {
    descriptor = {
      host: '127.0.0.1',
      port: server.address().port,
      baseUrl: `http://127.0.0.1:${server.address().port}/api/${API_VERSION}`,
      token,
      descriptorPath,
      pid: process.pid,
      version: options.version || '',
    };
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(descriptorPath, JSON.stringify(descriptor, null, 2), { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(descriptorPath, 0o600); } catch (_) {}
  }

  function removeDescriptor() {
    try { fs.unlinkSync(descriptorPath); } catch (_) {}
  }

  function publish(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data || {})}\n\n`;
    for (const client of clients) {
      try { client.write(payload); } catch (_) { clients.delete(client); }
    }
  }

  function authorized(req) {
    return bearerToken(req) === token;
  }

  async function getTasks() {
    const value = await handlers.listTasks?.();
    return Array.isArray(value) ? value.map(safeTask) : [];
  }

  async function route(req, res, url, id) {
    const method = req.method || 'GET';
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const base = `/api/${API_VERSION}`;

    if (method === 'GET' && pathname === `${base}/health`) {
      return json(res, 200, success({ status: 'ok', version: options.version || '', pid: process.pid, port: server.address().port }, id));
    }
    if (!authorized(req)) return json(res, 401, failure('需要 API Token', id, 'unauthorized'));

    if (method === 'GET' && pathname === `${base}/events`) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`event: ready\ndata: ${JSON.stringify({ version: options.version || '', pid: process.pid })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    try {
      if (method === 'GET' && pathname === `${base}/sources`) {
        return json(res, 200, success(await handlers.sources?.(), id));
      }
      if (method === 'GET' && pathname === `${base}/downloads`) {
        let tasks = await getTasks();
        const status = url.searchParams.get('status');
        if (status) tasks = tasks.filter((task) => task.status === status);
        return json(res, 200, success(tasks, id));
      }
      if (method === 'GET' && pathname.startsWith(`${base}/downloads/`)) {
        const taskId = decodeURIComponent(pathname.slice(`${base}/downloads/`.length));
        const tasks = await getTasks();
        const task = tasks.find((item) => String(item.id) === taskId);
        if (!task) return json(res, 404, failure('任务不存在', id, 'task_not_found'));
        return json(res, 200, success(task, id));
      }
      if (method === 'GET' && pathname === `${base}/queue`) {
        return json(res, 200, success(await handlers.queueStatus?.(), id));
      }
      if (method === 'GET' && pathname === `${base}/auth/status`) {
        return json(res, 200, success(await handlers.authStatus?.(), id));
      }
      if (method !== 'POST') return json(res, 405, failure('不支持的请求方法', id, 'method_not_allowed'));

      const body = await readJson(req);
      if (pathname === `${base}/search`) return json(res, 200, success(await handlers.search?.(body), id));
      if (pathname === `${base}/series/resolve`) return json(res, 200, success(await handlers.resolve?.(body.item || body), id));
      if (pathname === `${base}/downloads`) return json(res, 200, success(await handlers.download?.(body), id));
      if (pathname === `${base}/hongguo/resolve`) return json(res, 200, success(await handlers.hongguoResolve?.(body), id));
      if (pathname === `${base}/hongguo/download`) return json(res, 200, success(await handlers.hongguoDownload?.(body), id));
      if (pathname === `${base}/queue/pause`) return json(res, 200, success(await handlers.pauseQueue?.(), id));
      if (pathname === `${base}/queue/resume`) return json(res, 200, success(await handlers.resumeQueue?.(), id));
      if (pathname === `${base}/dramadunyam/verification/open`) return json(res, 200, success(await handlers.openDramaDunyam?.(), id));
      if (pathname.startsWith(`${base}/auth/`) && pathname.endsWith('/open')) {
        const provider = decodeURIComponent(pathname.slice(`${base}/auth/`.length, -'/open'.length));
        return json(res, 200, success(await handlers.authOpen?.(provider), id));
      }
      const taskAction = pathname.match(new RegExp(`^${base}/downloads/([^/]+)/(stop|retry)$`));
      if (taskAction) {
        const taskId = decodeURIComponent(taskAction[1]);
        const result = taskAction[2] === 'stop'
          ? await handlers.stopTask?.(taskId)
          : await handlers.retryTask?.(taskId);
        return json(res, result?.success === false ? 400 : 200, success(result, id));
      }
      return json(res, 404, failure('接口不存在', id, 'not_found'));
    } catch (error) {
      return json(res, 500, failure(error.message || error, id));
    }
  }

  async function start() {
    if (server) return descriptor;
    loadToken();
    server = http.createServer((req, res) => {
      const url = new URL(req.url || '/', `http://127.0.0.1:${configuredPort}`);
      route(req, res, url, requestId());
    });
    const listen = (port) => new Promise((resolve, reject) => {
      const onError = (error) => { server.off('listening', onListening); reject(error); };
      const onListening = () => { server.off('error', onError); resolve(); };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
    try { await listen(configuredPort); }
    catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      await listen(0);
    }
    writeDescriptor();
    return descriptor;
  }

  async function stop() {
    for (const client of clients) {
      try { client.end(); } catch (_) {}
    }
    clients.clear();
    if (!server) return;
    await new Promise((resolve) => server.close(() => resolve()));
    server = null;
    removeDescriptor();
  }

  return {
    start,
    stop,
    publish,
    getStatus: () => descriptor ? { ...descriptor, running: !!server } : { running: false },
  };
}

module.exports = { createApiServer };
