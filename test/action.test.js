'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { startMockServer } = require('./mock-server');

const ACTION_PATH = path.join(__dirname, '..', 'index.js');

function githubEnv(overrides = {}) {
  return {
    GITHUB_REPOSITORY: 'Parny-io/parny-alert-action',
    GITHUB_WORKFLOW: 'Deploy',
    GITHUB_JOB: 'release',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF_NAME: 'main',
    GITHUB_SHA: '0123456789abcdef0123456789abcdef01234567',
    GITHUB_ACTOR: 'parny-bot',
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_RUN_ID: '4242',
    ...overrides,
  };
}

function parseOutputs(filePath) {
  const text = fs.readFileSync(filePath, 'utf8');
  const outputs = {};
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) {
      continue;
    }

    const delimiterMatch = line.match(/^([^=<]+)<<(.+)$/);
    if (delimiterMatch) {
      const name = delimiterMatch[1];
      const delimiter = delimiterMatch[2];
      const valueLines = [];
      i += 1;
      while (i < lines.length && lines[i] !== delimiter) {
        valueLines.push(lines[i]);
        i += 1;
      }
      outputs[name] = valueLines.join('\n');
      continue;
    }

    const separator = line.indexOf('=');
    if (separator !== -1) {
      outputs[line.slice(0, separator)] = line.slice(separator + 1);
    }
  }

  return outputs;
}

function runAction(env) {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'parny-action-'));
  const outputFile = path.join(outputDir, 'github-output.txt');
  fs.writeFileSync(outputFile, '');

  const childEnv = {
    PATH: process.env.PATH,
    SYSTEMROOT: process.env.SYSTEMROOT,
    TMPDIR: process.env.TMPDIR,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    GITHUB_OUTPUT: outputFile,
    ...githubEnv(),
    ...env,
  };

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ACTION_PATH], {
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        code,
        stdout,
        stderr,
        outputs: parseOutputs(outputFile),
      });
    });
  });
}

describe('Parny Alert Action', () => {
  let mock;

  before(async () => {
    mock = await startMockServer();
  });

  after(async () => {
    await mock.close();
  });

  it('sends a firing alert with defaults and GitHub context', async () => {
    mock.setResponse({
      statusCode: 200,
      body: { success: true, msg: 'Alert received' },
      delayMs: 0,
    });
    mock.requests.length = 0;

    const result = await runAction({
      INPUT_WEBHOOK_URL: mock.url,
      INPUT_ALERT_DESCRIPTION: 'Deploy failed in production',
    });

    assert.equal(result.code, 0);
    assert.equal(result.outputs.success, 'true');
    assert.equal(result.outputs.status_code, '200');
    assert.equal(result.outputs.response_message, 'Alert received');
    assert.equal(result.outputs.alert_status, 'firing');
    assert.equal(mock.requests.length, 1);

    const request = mock.requests[0];
    assert.equal(request.method, 'POST');
    assert.equal(request.headers['content-type'], 'application/json');
    assert.equal(request.body.alert_name, 'GitHub Actions: Deploy failed');
    assert.equal(request.body.alert_severity, 'HIGH');
    assert.equal(request.body.alert_service, 'GitHub Actions');
    assert.equal(request.body.alert_instance, 'Parny-io/parny-alert-action@main');
    assert.equal(request.body.alert_status, undefined);
    assert.match(request.body.alert_date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.match(request.body.alert_description, /Deploy failed in production/);
    assert.match(request.body.alert_description, /Repository: Parny-io\/parny-alert-action/);
    assert.match(request.body.alert_description, /Workflow: Deploy/);
    assert.match(request.body.alert_description, /Job: release/);
    assert.match(request.body.alert_description, /Event: push/);
    assert.match(request.body.alert_description, /Branch: main/);
    assert.match(request.body.alert_description, /Commit: 0123456789abcdef0123456789abcdef01234567/);
    assert.match(request.body.alert_description, /Actor: parny-bot/);
    assert.match(
      request.body.alert_description,
      /Run URL: https:\/\/github.com\/Parny-io\/parny-alert-action\/actions\/runs\/4242/,
    );
  });

  it('sends a resolved alert with alert_status and info severity', async () => {
    mock.setResponse({
      statusCode: 200,
      body: { success: true, msg: 'Alert resolved' },
      delayMs: 0,
    });
    mock.requests.length = 0;

    const result = await runAction({
      INPUT_WEBHOOK_URL: mock.url,
      INPUT_ALERT_NAME: 'Production deploy failed',
      INPUT_ALERT_STATUS: 'resolved',
      INPUT_INCLUDE_GITHUB_CONTEXT: 'false',
    });

    assert.equal(result.code, 0);
    assert.equal(result.outputs.success, 'true');
    assert.equal(result.outputs.alert_status, 'resolved');
    assert.equal(mock.requests.length, 1);
    assert.equal(mock.requests[0].body.alert_name, 'Production deploy failed');
    assert.equal(mock.requests[0].body.alert_status, 'resolved');
    assert.equal(mock.requests[0].body.alert_severity, 'info');
    assert.equal(mock.requests[0].body.alert_description, '');
  });

  it('appends GitHub context when include_github_context is true', async () => {
    mock.setResponse({
      statusCode: 200,
      body: { success: true, msg: 'Alert received' },
      delayMs: 0,
    });
    mock.requests.length = 0;

    const result = await runAction({
      INPUT_WEBHOOK_URL: mock.url,
      INPUT_ALERT_DESCRIPTION: 'Workflow failed',
      INPUT_INCLUDE_GITHUB_CONTEXT: 'true',
    });

    assert.equal(result.code, 0);
    const description = mock.requests[0].body.alert_description;
    assert.match(description, /^Workflow failed\n\nGitHub Actions context:/);
    assert.match(description, /Repository: Parny-io\/parny-alert-action/);
    assert.match(description, /Run URL: https:\/\/github.com\/Parny-io\/parny-alert-action\/actions\/runs\/4242/);
  });

  it('masks the webhook URL and token in logs', async () => {
    mock.setResponse({
      statusCode: 200,
      body: { success: true, msg: 'Alert received' },
      delayMs: 0,
    });

    const result = await runAction({
      INPUT_WEBHOOK_URL: mock.url,
      INPUT_INCLUDE_GITHUB_CONTEXT: 'false',
    });

    assert.equal(result.code, 0);
    assert.match(result.stdout, new RegExp(`::add-mask::${mock.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.match(result.stdout, new RegExp(`::add-mask::${mock.token}`));

    const unmaskedLog = result.stdout
      .split(/\r?\n/)
      .filter((line) => !line.startsWith('::add-mask::'))
      .join('\n');
    assert.equal(unmaskedLog.includes(mock.url), false);
    assert.equal(unmaskedLog.includes(mock.token), false);
  });

  it('fails when the webhook request times out', async () => {
    const slowMock = await startMockServer({ delayMs: 2500 });

    try {
      const result = await runAction({
        INPUT_WEBHOOK_URL: slowMock.url,
        INPUT_TIMEOUT_SECONDS: '1',
        INPUT_INCLUDE_GITHUB_CONTEXT: 'false',
      });

      assert.equal(result.code, 1);
      assert.equal(result.outputs.success, 'false');
      assert.equal(result.outputs.status_code, '');
      assert.match(result.outputs.response_message, /timed out after 1 seconds/);
      assert.match(result.stdout, /::error::/);
    } finally {
      await slowMock.close();
    }
  });

  it('continues after HTTP 401 when fail_on_error is false', async () => {
    mock.setResponse({
      statusCode: 401,
      body: { success: false, msg: 'Invalid or inactive integration token' },
      delayMs: 0,
    });

    const result = await runAction({
      INPUT_WEBHOOK_URL: mock.url,
      INPUT_FAIL_ON_ERROR: 'false',
      INPUT_INCLUDE_GITHUB_CONTEXT: 'false',
    });

    assert.equal(result.code, 0);
    assert.equal(result.outputs.success, 'false');
    assert.equal(result.outputs.status_code, '401');
    assert.equal(result.outputs.response_message, 'Invalid or inactive integration token');
    assert.match(result.stdout, /::warning::/);
  });

  it('fails after HTTP 401 when fail_on_error is true', async () => {
    mock.setResponse({
      statusCode: 401,
      body: { success: false, msg: 'Invalid or inactive integration token' },
      delayMs: 0,
    });

    const result = await runAction({
      INPUT_WEBHOOK_URL: mock.url,
      INPUT_FAIL_ON_ERROR: 'true',
      INPUT_INCLUDE_GITHUB_CONTEXT: 'false',
    });

    assert.equal(result.code, 1);
    assert.equal(result.outputs.success, 'false');
    assert.equal(result.outputs.status_code, '401');
    assert.equal(result.outputs.response_message, 'Invalid or inactive integration token');
    assert.match(result.stdout, /::error::/);
  });

  it('rejects invalid webhook URLs', async () => {
    const invalidUrls = [
      'not-a-url',
      'ftp://webhook.parny.io/alert/token',
      'http://example.com/alert/token',
    ];

    for (const webhookUrl of invalidUrls) {
      const result = await runAction({
        INPUT_WEBHOOK_URL: webhookUrl,
        INPUT_INCLUDE_GITHUB_CONTEXT: 'false',
      });

      assert.equal(result.code, 1, `expected failure for ${webhookUrl}`);
      assert.equal(result.outputs.success, 'false');
      assert.match(result.stdout, /::error::/);
    }
  });
});
