#!/usr/bin/env bash
# One-time GitHub setup for deploys (docs/deploy.md, steps 4 and 5).
# Run from the repo root after the first `cdk deploy` wrote cdk-outputs.json:
#   scripts/setup_github_env.sh
# It creates the `production` environment (main only), sets the role secret and the two origin variables from the
# outputs, and prompts for the alert email (so it stays out of your shell history).
set -euo pipefail

OUT="${1:-cdk-outputs.json}"
[ -f "$OUT" ] || { echo "$OUT not found: run the first cdk deploy from the repo root" >&2; exit 1; }

REPO="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
echo "Repository: $REPO"

# The environment, restricted to main (the deploy role trusts this environment only).
gh api -X PUT "repos/$REPO/environments/production" \
  -F 'deployment_branch_policy[protected_branches]=false' \
  -F 'deployment_branch_policy[custom_branch_policies]=true' >/dev/null
if gh api "repos/$REPO/environments/production/deployment-branch-policies" --jq '.branch_policies[].name' | grep -qx main; then
  echo "Branch policy for main already exists"
else
  gh api -X POST "repos/$REPO/environments/production/deployment-branch-policies" -f name=main -f type=branch >/dev/null
  echo "Restricted the production environment to main"
fi

# Secrets. The role ARN comes from the outputs; the email is prompted.
jq -er .Weather.GitHubDeployRoleArn "$OUT" | gh secret set AWS_DEPLOY_ROLE_ARN --env production --repo "$REPO"
gh secret set ALERT_EMAIL --env production --repo "$REPO"

# Variables (not secret). The API origin has no trailing slash.
gh variable set SITE_ORIGIN --env production --repo "$REPO" --body "$(jq -er .Weather.SiteOrigin "$OUT")"
gh variable set API_ORIGIN --env production --repo "$REPO" --body "$(jq -er .Weather.ApiUrl "$OUT" | sed 's:/*$::')"

echo
gh secret list --env production --repo "$REPO"
gh variable list --env production --repo "$REPO"
