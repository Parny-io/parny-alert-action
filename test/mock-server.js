'use strict';

const http = require('node:http');

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function startMockServer(options = {}) {
  const state = {
    statusCode: options.statusCode ?? 200,
    body: options.body ?? { success: true, msg: 'Alert received' },
    delayMs: options.delayMs ?? 0,
    requests: [],
  };

  const server = http.createServer(async (req, res) => {
    const bodyText = await readBody(req);
    let parsedBody = null;
    try {
      parsedBody = bodyText ? JSON.parse(bodyText) : null;
    } catch {
      parsedBody = null;
    }

    state.requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      bodyText,
      body: parsedBody,
    });

    if (state.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    }

    const payload =
      typeof state.body === 'string' ? state.body : JSON.stringify(state.body);

    res.writeHead(state.statusCode, {
      'Content-Type': 'application/json',
    });
    res.end(payload);
  });

  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const token = options.token || 'test-service-token';
      resolve({
        token,
        url: `http://127.0.0.1:${address.port}/alert/${token}`,
        requests: state.requests,
        setResponse({ statusCode, body, delayMs } = {}) {
          if (statusCode != null) {
            state.statusCode = statusCode;
          }
          if (body != null) {
            state.body = body;
          }
          if (delayMs != null) {
            state.delayMs = delayMs;
          }
        },
        close() {
          return new Promise((closeResolve, closeReject) => {
            server.close((error) => {
              if (error) {
                closeReject(error);
                return;
              }
              closeResolve();
            });
          });
        },
      });
    });
    server.on('error', reject);
  });
}

module.exports = { startMockServer };
