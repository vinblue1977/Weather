#!/usr/bin/env bash
# One-time GitHub setup for deploys (docs/deploy.md, steps 4 and 5).
# Run from the repo root after the first `cdk deploy` wrote cdk-outputs.json:
#   scripts/setup_github_env.sh
# It creates the `production` environment (main only), sets the role secret and the two origin variables from the
# outputs, and prompts for the alert email (so it stays out of your shell history). Re-running keeps existing
# protection rules and an existing ALERT_EMAIL.
set -euo pipefail

OUT="${1:-cdk-outputs.json}"
[ -f "$OUT" ] || { echo "$OUT not found: run the first cdk deploy from the repo root" >&2; exit 1; }
[ -t 0 ] || { echo "Run this from a terminal: it prompts for the alert email" >&2; exit 1; }

REPO="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
echo "Repository: $REPO"

# Read every output first, so a missing key aborts before anything is changed.
role_arn="$(jq -er .Weather.GitHubDeployRoleArn "$OUT")"
site_origin="$(jq -er .Weather.SiteOrigin "$OUT")"
api_url="$(jq -er .Weather.ApiUrl "$OUT")"
api_origin="${api_url%/}"

# The environment, restricted to main (the deploy role trusts this environment only). Create it only when it is
# missing: a PUT replaces the settings, which would drop reviewers or wait timers added later.
if gh api "repos/$REPO/environments/production" >/dev/null 2>&1; then
  echo "Environment production already exists"
else
  gh api -X PUT "repos/$REPO/environments/production" --input - >/dev/null <<'JSON'
{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
JSON
  echo "Created the production environment"
fi
names="$(gh api "repos/$REPO/environments/production/deployment-branch-policies" --jq '.branch_policies[].name')"
if grep -qx main <<<"$names"; then
  echo "Branch policy for main already exists"
else
  gh api -X POST "repos/$REPO/environments/production/deployment-branch-policies" -f name=main -f type=branch >/dev/null
  echo "Restricted the production environment to main"
fi

# Secrets. The role ARN comes from the outputs; the email is prompted, and kept if it is already set.
gh secret set AWS_DEPLOY_ROLE_ARN --env production --repo "$REPO" --body "$role_arn"
if gh secret list --env production --repo "$REPO" | grep -q '^ALERT_EMAIL'; then
  echo "ALERT_EMAIL already set (kept)"
else
  gh secret set ALERT_EMAIL --env production --repo "$REPO"
fi

# Variables (not secret). The API origin has no trailing slash.
gh variable set SITE_ORIGIN --env production --repo "$REPO" --body "$site_origin"
gh variable set API_ORIGIN --env production --repo "$REPO" --body "$api_origin"

echo
gh secret list --env production --repo "$REPO"
gh variable list --env production --repo "$REPO"
