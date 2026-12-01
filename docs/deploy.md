# Deploying

After one-time setup, every merge to `main` that changes code deploys itself (`.github/workflows/ci.yml`: `changes`, then `deploy`, then `alert-on-failure`). This page is the setup, in order, for a person with AWS credentials on their own machine. Placeholders are in `<angle brackets>`; nothing secret or account-specific belongs in the repo.

Everything stays in the free tier. The only new AWS resource this setup adds is an IAM role (free).

## How it works

- GitHub Actions signs in to AWS with OIDC (no stored access keys). The role is `GitHubDeployRole` (`infra/deploy_role.py`). It trusts one thing: this repository's `production` environment (`repo:<owner>@<id>/<repo>@<id>:environment:production`, set in `cdk.json` as `githubRepo`). It can do one thing: `sts:AssumeRole` on this account's CDK bootstrap roles, which hold the real deploy permissions.
- The role reuses the account's existing GitHub OIDC provider (`token.actions.githubusercontent.com`). This stack never creates or deletes it.
- The `production` environment is restricted to `main`, so only code on `main` can assume the role.
- A daily workflow (`aws-access-check.yml`) proves the sign-in still works and opens an issue if it does not.

## 1. Check the account

```sh
export AWS_REGION=us-east-2
aws sts get-caller-identity --query Arn --output text           # you are in the right account
aws cloudformation describe-stacks --stack-name CDKToolkit --query 'Stacks[0].StackStatus' --output text   # CREATE_COMPLETE or UPDATE_COMPLETE
aws iam list-open-id-connect-providers --query 'OpenIDConnectProviderList[].Arn' --output text   # ends in oidc-provider/token.actions.githubusercontent.com
```

If `CDKToolkit` is missing, run `npx --no-install cdk bootstrap` once (it needs your own credentials). If the OIDC provider is missing, create it once outside this repo (IAM, Identity providers, URL `https://token.actions.githubusercontent.com`, audience `sts.amazonaws.com`); the stack deliberately never does.

## 2. Create the Web Push key (once)

The alert poller and the API sign push messages with a VAPID key, read from SSM at run time.

```sh
uv run --with cryptography python scripts/gen_vapid_key.py
```

It prints the private key and the public key to your terminal only (nothing is written to a file or a log; `cryptography` is not a project dependency, hence `uv run --with`). Then:

```sh
aws ssm put-parameter --region us-east-2 --name /weather/vapid-private-key --type SecureString --value '<private key>'
```

Standard tier and the AWS-managed key (`alias/aws/ssm`): both free. Clear your terminal scrollback afterwards and never paste the private key anywhere else. The **public** key is not secret; keep it for the app, which subscribes to push with it (the frontend push step reads it; it is not stored in AWS). Rotating the key invalidates every existing push subscription.

## 3. First deploy, from your machine

The first deploy creates the deploy role, so it cannot come from CI.

```sh
make install
make layer                                  # the Lambda layer (build/layer)
npm --prefix frontend run build             # the site (frontend/dist)
. .venv/bin/activate
npx --no-install cdk deploy -c alertEmail='<alert email>' -c layerDir=build/layer --outputs-file cdk-outputs.json
```

Do not pass `siteOrigin` or `apiOrigin` yet (step 5 explains why). Then read the outputs:

```sh
jq '.Weather' cdk-outputs.json
```

You need `GitHubDeployRoleArn`, `SiteOrigin`, `SiteUrl` and `ApiUrl`. (`cdk-outputs.json` is git-ignored; it contains your account id, so do not share it.)

## 4. Configure GitHub

```sh
REPO="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"

# The environment, restricted to main (the role trusts this environment only).
gh api -X PUT "repos/$REPO/environments/production" --input - <<'JSON'
{"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
JSON
gh api -X POST "repos/$REPO/environments/production/deployment-branch-policies" -f name=main -f type=branch

# Secrets (prompted, so they stay out of your shell history), on the environment.
gh secret set AWS_DEPLOY_ROLE_ARN --env production --repo "$REPO"   # the GitHubDeployRoleArn output
gh secret set ALERT_EMAIL --env production --repo "$REPO"           # the same address as in step 3
```

Or run `scripts/setup_github_env.sh` from the repo root after the first deploy: it does this step and the variables in the next step from `cdk-outputs.json`, and prompts for the alert email.

Variables come after step 5 (they need the outputs of a second deploy to take effect). Repository-level secrets would also work; the workflows read `secrets.*` from the `production` environment first.

## 5. The two origins (why the second deploy)

The API's CORS needs the site's address, and the site's content security policy needs the API's address, and each address only exists once the other side is deployed. So the first deploy runs without either, and the next one applies both:

```sh
SITE_ORIGIN="$(jq -er .Weather.SiteOrigin cdk-outputs.json)"          # https://<id>.cloudfront.net
API_ORIGIN="$(jq -er .Weather.ApiUrl cdk-outputs.json | sed 's:/*$::')"   # https://<id>.lambda-url.us-east-2.on.aws, no trailing slash
gh variable set SITE_ORIGIN --env production --repo "$REPO" --body "$SITE_ORIGIN"
gh variable set API_ORIGIN --env production --repo "$REPO" --body "$API_ORIGIN"
```

Until they are set, deploys still succeed (with a notice in the log), but browsers are refused by the API and the site cannot call it. Both values are stable for the life of the stack.

### Optional: the CARTO basemap key

The Map tab's dark base map comes from CARTO, which expects an API key. Set it as a `production` environment variable (not a secret: it ends up in the public JavaScript bundle, so restrict it to the site's domain in the CARTO dashboard):

```sh
gh variable set CARTO_KEY --env production --repo "$REPO"   # prompts for the value
```

The deploy build passes it to Vite as `VITE_CARTO_KEY`. Without it the app uses the keyless tile URL, which is what dev and tests do. Never commit the key.

## 6. Confirm the alert email

The first deploy makes AWS send "AWS Notification - Subscription Confirmation" to the alert address. Click the link. **The poller alarm sends nothing until the subscription is confirmed.** (Check: `aws sns list-subscriptions-by-topic --topic-arn <topic arn>` shows a `SubscriptionArn`, not `PendingConfirmation`.)

## 7. Deploy from CI

```sh
gh workflow run ci.yml --ref main
gh run watch
```

This builds (`make audit`, `make layer`, the frontend), signs in with the role, runs `cdk deploy`, then the smoke test: the site returns 200, the API URL answers 400 (or 403) without a device id, and both Lambdas can be invoked without a function error. A failed deploy opens a "Deploy failed on main" issue once.

A merge made with `GITHUB_TOKEN` (for example `gh pr merge --auto`) does not start the push run. If a PR merged without a deploy run, run the command above.

## Verify

- Site: open `SiteUrl` on the phone and add it to the Home Screen.
- Role: `gh workflow run aws-access-check.yml` should pass.
- Alarm: `aws cloudwatch describe-alarms --alarm-name-prefix Weather --query 'MetricAlarms[].[AlarmName,StateValue]'`; it is `OK` once the poller has run for a few minutes.
- Logs: `aws logs tail --since 15m /aws/lambda/<function name>` (functions are in the stack outputs).

## Roll back

- A failed deploy rolls back by itself (CloudFormation restores the previous state); fix forward and re-run.
- A bad release that deployed: `git revert <merge commit>`, open a PR, merge it, and run `gh workflow run ci.yml --ref main` if no push run starts. The table and the site bucket are retained and `cdk destroy` is not part of any workflow.
- Deploys stuck or the role broken: run step 3's `cdk deploy` from your machine with your own credentials, which does not depend on GitHub.
