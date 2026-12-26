'use strict';

const fs = require('node:fs');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function getInput(name) {
  const upper = name.replace(/ /g, '_').toUpperCase();
  const candidates = [
    `INPUT_${upper}`,
    `INPUT_${upper.replace(/_/g, '-')}`,
  ];

  for (const key of candidates) {
    if (Object.prototype.hasOwnProperty.call(process.env, key)) {
      const value = process.env[key];
      return value == null ? '' : String(value).trim();
    }
  }

  return '';
}

function parseBoolean(value, defaultValue, inputName) {
  if (value === '') {
    return defaultValue;
  }

  const normalized = value.toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return false;
  }

  throw new Error(`${inputName} must be true or false`);
}

function parseTimeoutSeconds(value) {
  const raw = value === '' ? '15' : value;
  if (!/^[0-9]+$/.test(raw)) {
    throw new Error('timeout_seconds must be an integer between 1 and 300');
  }

  const timeoutSeconds = Number(raw);
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 300) {
    throw new Error('timeout_seconds must be an integer between 1 and 300');
  }

  return timeoutSeconds;
}

function maskValue(value) {
  if (!value) {
    return;
  }
  process.stdout.write(`::add-mask::${value}\n`);
}

function collectSecretValues(webhookUrl) {
  const secrets = [];
  if (webhookUrl) {
    secrets.push(webhookUrl);
  }

  try {
    const parsed = new URL(webhookUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const token = segments[segments.length - 1];
    if (token) {
      secrets.push(token);
      try {
        const decoded = decodeURIComponent(token);
        if (decoded !== token) {
          secrets.push(decoded);
        }
      } catch {
        // Keep the raw token even if it is not valid URI encoding.
      }
    }

    for (const value of parsed.searchParams.values()) {
      if (value) {
        secrets.push(value);
      }
    }
  } catch {
    // The raw webhook URL is still treated as a secret.
  }

  return [...new Set(secrets.filter(Boolean))].sort((a, b) => b.length - a.length);
}

function redactSecrets(text, webhookUrl) {
  let redacted = text == null ? '' : String(text);
  for (const secret of collectSecretValues(webhookUrl)) {
    redacted = redacted.split(secret).join('***');
  }
  return redacted;
}

function maskWebhookSecrets(webhookUrl) {
  maskValue(webhookUrl);

  try {
    const parsed = new URL(webhookUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const token = segments[segments.length - 1];
    if (token && token !== webhookUrl) {
      maskValue(token);
      try {
        const decoded = decodeURIComponent(token);
        if (decoded !== token) {
          maskValue(decoded);
        }
      } catch {
        // Keep the raw token masked even if it is not valid URI encoding.
      }
    }

    for (const value of parsed.searchParams.values()) {
      maskValue(value);
    }
  } catch {
    // The raw webhook URL is already masked when parsing fails.
  }
}

function validateWebhookUrl(webhookUrl, allowInsecureUrl) {
  if (!webhookUrl) {
    throw new Error('webhook_url is required');
  }

  let parsed;
  try {
    parsed = new URL(webhookUrl);
  } catch {
    throw new Error('webhook_url must be a valid URL');
  }

  if (!parsed.hostname) {
    throw new Error('webhook_url must include a hostname');
  }

  if (parsed.protocol === 'https:') {
    return parsed;
  }

  if (parsed.protocol === 'http:') {
    const hostname = parsed.hostname.toLowerCase();
    if (LOCAL_HOSTS.has(hostname) || allowInsecureUrl) {
      return parsed;
    }
    throw new Error(
      'webhook_url must use https://. http:// is allowed for localhost unless allow_insecure_url is true',
    );
  }

  throw new Error('webhook_url must use http:// or https://');
}

function githubContextLines() {
  const repository = process.env.GITHUB_REPOSITORY || '';
  const workflow = process.env.GITHUB_WORKFLOW || '';
  const job = process.env.GITHUB_JOB || '';
  const eventName = process.env.GITHUB_EVENT_NAME || '';
  const branch = process.env.GITHUB_REF_NAME || process.env.GITHUB_HEAD_REF || '';
  const sha = process.env.GITHUB_SHA || '';
  const actor = process.env.GITHUB_ACTOR || '';
  const serverUrl = (process.env.GITHUB_SERVER_URL || 'https://github.com').replace(/\/$/, '');
  const runId = process.env.GITHUB_RUN_ID || '';
  const runUrl = repository && runId ? `${serverUrl}/${repository}/actions/runs/${runId}` : '';

  return [
    'GitHub Actions context:',
    repository ? `Repository: ${repository}` : '',
    workflow ? `Workflow: ${workflow}` : '',
    job ? `Job: ${job}` : '',
    eventName ? `Event: ${eventName}` : '',
    branch ? `Branch: ${branch}` : '',
    sha ? `Commit: ${sha}` : '',
    actor ? `Actor: ${actor}` : '',
    runUrl ? `Run URL: ${runUrl}` : '',
  ].filter(Boolean);
}

function defaultAlertName() {
  const workflow = process.env.GITHUB_WORKFLOW || 'workflow';
  return `GitHub Actions: ${workflow} failed`;
}

function defaultAlertInstance() {
  const repository = process.env.GITHUB_REPOSITORY || 'unknown/repository';
  const refName = process.env.GITHUB_REF_NAME || process.env.GITHUB_HEAD_REF || 'unknown';
  return `${repository}@${refName}`;
}

function normalizeAlertStatus(value) {
  const status = (value === '' ? 'firing' : value).toLowerCase();
  if (status !== 'firing' && status !== 'resolved') {
    throw new Error('alert_status must be firing or resolved');
  }
  return status;
}

function buildPayload(inputs) {
  const alertStatus = normalizeAlertStatus(inputs.alertStatus);
  const alertName = inputs.alertName || defaultAlertName();
  const alertService = inputs.alertService || 'GitHub Actions';
  const alertInstance = inputs.alertInstance || defaultAlertInstance();
  const alertDate = inputs.alertDate || new Date().toISOString();
  const alertSeverity = inputs.alertSeverity || (alertStatus === 'resolved' ? 'info' : 'HIGH');

  let alertDescription = inputs.alertDescription;
  if (inputs.includeGithubContext) {
    const context = githubContextLines().join('\n');
    alertDescription = alertDescription ? `${alertDescription}\n\n${context}` : context;
  }

  const payload = {
    alert_name: alertName,
    alert_date: alertDate,
    alert_severity: alertSeverity,
    alert_instance: alertInstance,
    alert_description: alertDescription,
    alert_service: alertService,
  };

  if (alertStatus === 'resolved') {
    payload.alert_status = 'resolved';
  }

  return { payload, alertStatus };
}

function setOutput(name, value) {
  const outputFile = process.env.GITHUB_OUTPUT;
  if (!outputFile) {
    return;
  }

  const serialized = value == null ? '' : String(value);
  if (serialized.includes('\n') || serialized.includes('\r')) {
    const delimiter = `parny_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    fs.appendFileSync(outputFile, `${name}<<${delimiter}\n${serialized}\n${delimiter}\n`);
    return;
  }

  fs.appendFileSync(outputFile, `${name}=${serialized}\n`);
}

function writeOutputs({ success, statusCode, responseMessage, alertStatus }) {
  setOutput('success', success ? 'true' : 'false');
  setOutput('status_code', statusCode == null ? '' : String(statusCode));
  setOutput('response_message', responseMessage == null ? '' : String(responseMessage));
  setOutput('alert_status', alertStatus || '');
}

function extractResponseMessage(bodyText, parsedBody, fallback) {
  if (parsedBody && typeof parsedBody === 'object') {
    if (typeof parsedBody.msg === 'string' && parsedBody.msg.trim()) {
      return parsedBody.msg.trim();
    }
    if (typeof parsedBody.message === 'string' && parsedBody.message.trim()) {
      return parsedBody.message.trim();
    }
  }

  if (bodyText && bodyText.trim()) {
    return bodyText.trim();
  }

  return fallback;
}

function parseJsonBody(bodyText) {
  if (!bodyText) {
    return null;
  }

  try {
    return JSON.parse(bodyText);
  } catch {
    return null;
  }
}

async function postAlert(webhookUrl, payload, timeoutSeconds) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);

  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'parny-alert-action',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const bodyText = await response.text();
    return {
      statusCode: response.status,
      ok: response.ok,
      bodyText,
      parsedBody: parseJsonBody(bodyText),
    };
  } catch (error) {
    if (error && (error.name === 'AbortError' || error.code === 'ABORT_ERR')) {
      const timeoutError = new Error(`Request timed out after ${timeoutSeconds} seconds`);
      timeoutError.code = 'ETIMEDOUT';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function logFailure(message, failOnError) {
  const command = failOnError ? 'error' : 'warning';
  process.stdout.write(`::${command}::${message}\n`);
}

async function run() {
  const webhookUrl = getInput('webhook_url');
  maskWebhookSecrets(webhookUrl);

  let failOnError = true;
  let alertStatus = 'firing';

  const safeLogFailure = (message) => {
    logFailure(redactSecrets(message, webhookUrl), failOnError);
  };

  try {
    failOnError = parseBoolean(getInput('fail_on_error'), true, 'fail_on_error');
    const allowInsecureUrl = parseBoolean(getInput('allow_insecure_url'), false, 'allow_insecure_url');
    const includeGithubContext = parseBoolean(
      getInput('include_github_context'),
      true,
      'include_github_context',
    );
    const timeoutSeconds = parseTimeoutSeconds(getInput('timeout_seconds'));

    validateWebhookUrl(webhookUrl, allowInsecureUrl);

    const built = buildPayload({
      alertName: getInput('alert_name'),
      alertDescription: getInput('alert_description'),
      alertSeverity: getInput('alert_severity'),
      alertService: getInput('alert_service'),
      alertInstance: getInput('alert_instance'),
      alertStatus: getInput('alert_status'),
      alertDate: getInput('alert_date'),
      includeGithubContext,
    });
    alertStatus = built.alertStatus;

    const result = await postAlert(webhookUrl, built.payload, timeoutSeconds);
    const responseMessage = extractResponseMessage(
      result.bodyText,
      result.parsedBody,
      result.ok ? 'Alert accepted' : `HTTP ${result.statusCode}`,
    );
    const apiRejected = Boolean(
      result.parsedBody &&
        typeof result.parsedBody === 'object' &&
        result.parsedBody.success === false,
    );
    const success = result.ok && !apiRejected;

    const safeResponseMessage = redactSecrets(responseMessage, webhookUrl);

    writeOutputs({
      success,
      statusCode: result.statusCode,
      responseMessage: safeResponseMessage,
      alertStatus,
    });

    if (!success) {
      const message = `Parny webhook request failed with HTTP ${result.statusCode}: ${safeResponseMessage}`;
      safeLogFailure(message);
      if (failOnError) {
        process.exitCode = 1;
      }
      return;
    }

    process.stdout.write(
      `Parny alert ${alertStatus === 'resolved' ? 'resolved' : 'sent'} successfully (HTTP ${result.statusCode}).\n`,
    );
  } catch (error) {
    const message = redactSecrets(error && error.message ? error.message : String(error), webhookUrl);
    writeOutputs({
      success: false,
      statusCode: '',
      responseMessage: message,
      alertStatus,
    });
    safeLogFailure(`Parny Alert Action failed: ${message}`);
    if (failOnError) {
      process.exitCode = 1;
    }
  }
}

run();
