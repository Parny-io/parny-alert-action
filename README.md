# Parny Alert Action

Send alerts from GitHub Actions to [Parny](https://parny.io) when a deploy, build, or workflow fails, and resolve them when the next run recovers.

Start a **[14-day free full-feature trial](https://portal.parny.io/register?utm_source=github-marketplace&utm_medium=action&utm_campaign=parny-alert-action)**. No credit card required.

## Setup

1. Sign in to [Parny](https://portal.parny.io).
2. Open **Services**, create or select a service, and choose the **Webhook** integration.
3. Copy the service **Webhook URL**.
4. In the GitHub repository, open **Settings → Secrets and variables → Actions** and create a secret named `PARNY_WEBHOOK_URL` with that URL.

Supported webhook hosts:

- `https://webhook.parny.io/alert/<service_token>`
- `https://api.parny.io/alert/<service_token>`

## Alert on failure

Add this step after the deploy, build, or test steps. `if: failure()` sends the alert only when an earlier step failed.

```yaml
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Deploy
        run: ./deploy.sh

      - name: Alert Parny on failure
        if: failure()
        uses: Parny-io/parny-alert-action@v1
        with:
          webhook_url: ${{ secrets.PARNY_WEBHOOK_URL }}
          alert_name: Production deploy failed
```

If `alert_name` is omitted, the action uses `GitHub Actions: <workflow> failed`.

## Auto-resolve on recovery

On a later successful run, send `alert_status: resolved`. Parny closes the matching open alert when `alert_name`, `alert_instance`, and `alert_service` are the same as the firing alert.

```yaml
      - name: Resolve Parny alert on recovery
        if: success()
        uses: Parny-io/parny-alert-action@v1
        with:
          webhook_url: ${{ secrets.PARNY_WEBHOOK_URL }}
          alert_name: Production deploy failed
          alert_status: resolved
```

Keep `alert_name`, `alert_instance`, and `alert_service` identical in the failure and recovery steps. The defaults already match when both steps omit those inputs: `alert_instance` is `<owner>/<repo>@<ref_name>` and `alert_service` is `GitHub Actions`.

A full workflow:

```yaml
name: Deploy

on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Deploy
        run: ./deploy.sh

      - name: Alert Parny on failure
        if: failure()
        uses: Parny-io/parny-alert-action@v1
        with:
          webhook_url: ${{ secrets.PARNY_WEBHOOK_URL }}
          alert_name: Production deploy failed

      - name: Resolve Parny alert on recovery
        if: success()
        uses: Parny-io/parny-alert-action@v1
        with:
          webhook_url: ${{ secrets.PARNY_WEBHOOK_URL }}
          alert_name: Production deploy failed
          alert_status: resolved
```

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `webhook_url` | yes | | Full Parny Webhook URL. Store it in a GitHub secret. |
| `alert_name` | no | `GitHub Actions: <workflow> failed` | Alert title. Use the same value to fire and resolve. |
| `alert_description` | no | `''` | Alert details. GitHub context is appended by default. |
| `alert_severity` | no | `HIGH` when firing, `info` when resolved | Severity sent to Parny. |
| `alert_service` | no | `GitHub Actions` | Service name. Use the same value to fire and resolve. |
| `alert_instance` | no | `<owner>/<repo>@<ref_name>` | Instance identifier. Use the same value to fire and resolve. |
| `alert_status` | no | `firing` | `firing` opens an alert. `resolved` auto-resolves the matching open alert. |
| `alert_date` | no | current ISO 8601 UTC timestamp | Alert timestamp. |
| `include_github_context` | no | `true` | Append repository, workflow, job, event, branch, commit SHA, actor, and run URL to `alert_description`. |
| `fail_on_error` | no | `true` | Fail the step when the webhook request fails. |
| `timeout_seconds` | no | `15` | HTTP timeout from 1 to 300 seconds. |
| `allow_insecure_url` | no | `false` | Allow `http://` URLs other than localhost. |

## Outputs

| Output | Description |
| --- | --- |
| `success` | `true` when Parny accepted the alert, otherwise `false`. |
| `status_code` | HTTP status code from the webhook, or empty if no response was received. |
| `response_message` | Message returned by Parny, or the error message. |
| `alert_status` | `firing` or `resolved`. |

## Payload

The action sends `POST` to `webhook_url` with `Content-Type: application/json`:

```json
{
  "alert_name": "Production deploy failed",
  "alert_date": "2026-12-26T22:00:00.000Z",
  "alert_severity": "HIGH",
  "alert_instance": "Parny-io/parny-alert-action@main",
  "alert_description": "Deploy failed in production",
  "alert_service": "GitHub Actions"
}
```

Resolved alerts include `"alert_status": "resolved"`.

The webhook URL and service token are masked in GitHub Actions logs.

## Development

```bash
node --test
node test/smoke.js
```

The action uses the Node 24 runtime and built-in `fetch`. It has no npm dependencies.

## License

[MIT](LICENSE) © Parny
