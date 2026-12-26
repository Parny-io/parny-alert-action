'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startMockServer } = require('./mock-server');

async function runAction(env) {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'parny-smoke-'));
  const outputFile = path.join(outputDir, 'github-output.txt');
  fs.writeFileSync(outputFile, '');

  const child = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], {
    env: {
      PATH: process.env.PATH,
      SYSTEMROOT: process.env.SYSTEMROOT,
      TMPDIR: process.env.TMPDIR,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      GITHUB_OUTPUT: outputFile,
      GITHUB_REPOSITORY: 'Parny-io/parny-alert-action',
      GITHUB_WORKFLOW: 'Smoke',
      GITHUB_JOB: 'smoke',
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF_NAME: 'main',
      GITHUB_SHA: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      GITHUB_ACTOR: 'parny-bot',
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_RUN_ID: '1',
      ...env,
    },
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

  const code = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });

  return {
    code,
    stdout,
    stderr,
    output: fs.readFileSync(outputFile, 'utf8'),
  };
}

async function main() {
  const mock = await startMockServer({
    body: { success: true, msg: 'Smoke alert accepted' },
  });

  try {
    const firing = await runAction({
      INPUT_WEBHOOK_URL: mock.url,
      INPUT_ALERT_NAME: 'Smoke deploy failed',
    });

    if (firing.code !== 0) {
      throw new Error(`Firing smoke run failed: ${firing.stderr || firing.stdout}`);
    }
    if (!firing.output.includes('success=true') || !firing.output.includes('alert_status=firing')) {
      throw new Error(`Unexpected firing outputs:\n${firing.output}`);
    }
    if (mock.requests.length !== 1 || mock.requests[0].body.alert_status) {
      throw new Error('Firing smoke request did not match the expected payload');
    }

    const resolved = await runAction({
      INPUT_WEBHOOK_URL: mock.url,
      INPUT_ALERT_NAME: 'Smoke deploy failed',
      INPUT_ALERT_STATUS: 'resolved',
    });

    if (resolved.code !== 0) {
      throw new Error(`Resolved smoke run failed: ${resolved.stderr || resolved.stdout}`);
    }
    if (!resolved.output.includes('alert_status=resolved')) {
      throw new Error(`Unexpected resolved outputs:\n${resolved.output}`);
    }
    if (mock.requests.length !== 2 || mock.requests[1].body.alert_status !== 'resolved') {
      throw new Error('Resolved smoke request did not include alert_status=resolved');
    }

    process.stdout.write('Smoke test passed against the mock Parny webhook server.\n');
  } finally {
    await mock.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error && error.stack ? error.stack : error}\n`);
    process.exitCode = 1;
  });
}
