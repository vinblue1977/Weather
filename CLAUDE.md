# Working in this repo

## Pull requests

- Before starting new work, run `gh pr list`. If a PR of ours is open (Dependabot PRs merge themselves, see below), get it merged first (fix conflicts or failing checks, `gh pr update-branch <n>`, wait for the merge), then `git pull` main.
- Don't open a second PR while one of ours is open, unless it's docs-only. If two are open, run `gh pr update-branch` on the other as soon as one merges, without waiting to be told.
- `git pull` main before branching. Use a conventional title (`feat:`, `fix:`, `ci:`, `docs:`).
- **Code review:** every PR with code changes gets `/code-review` on the local changes before the first push. Fix the findings, then push and open the PR once, so CI runs once. If a PR already exists without a review, run it right away. Show the findings in the chat in full, as a table: #, file:line, finding, failure scenario, action taken (fixed, or skipped and why). Docs-only PRs skip it.
- Run `make check` before pushing.
- After `gh pr create`, run `gh pr merge --auto --squash` yourself. Merges made with `GITHUB_TOKEN` don't start the push run, so a deploy would be skipped: if a PR merges without a push run, run `gh workflow run ci.yml --ref main` (setup and rollback in `docs/deploy.md`).
- Dependabot PRs merge themselves (`dependabot-automerge.yml`, using the `AUTOMERGE_TOKEN` PAT) and the workflow comments `@dependabot rebase` on the ones still open. Never `gh pr update-branch` a Dependabot PR: Dependabot then refuses to rebase it (fix: comment `@dependabot recreate`). If the token expires, merges stop; renew the secret.
- When an earlier PR merges, run `gh pr update-branch <n>` on your own PRs still open (branch protection needs them up to date).
- After a PR merges, delete its branches: `git fetch --prune`, then `git branch -D` every local branch marked `gone` (and any remote branch of a merged PR that GitHub left behind). Never delete a branch with an open PR.

## Dependabot and the Lambda layer

- `layer/requirements-layer.txt` must only hold what `layer/requirements-layer.in` needs (`tests/test_layer_lock.py` checks it). A Dependabot run that overwrites it with the CDK packages leaves the deployed Lambdas without `cryptography`.
- `layer/requirements-layer.in`/`requirements-layer.txt` have unique names so Dependabot's root run can't mistake them for `requirements.in`/`.txt`, and the `restore-layer` job in `dependabot-automerge.yml` puts main's `layer/requirements-layer.txt` back on any non-layer Dependabot PR.
- Layer packages are ignored in the root pip entry of `.github/dependabot.yml`; the `/layer` entry owns them. Add any new layer package to that ignore list.
- Review every Dependabot PR that touches `layer/`: the diff should be small pin bumps, never a different package set. These PRs are not auto-merged. After merging a layer PR by hand, run `make lock` and push the dev-lock bump (moto pulls `cryptography` into `requirements-dev.txt`, which Dependabot's root run ignores; `tests/test_layer_lock.py` fails until they match).
- `make layer` builds `build/layer` (arm64, Python 3.14 wheels, no Docker); `cdk deploy` needs it. Tests and CI synth use the stand-in `tests/fixtures/layer` (`-c layerDir=...`).

## Tags

- Every AWS resource is tagged. The tag set lives in `infra/tags.py` and is applied to the whole CDK app, so new resources inherit it. `tests/test_infra.py` fails if a taggable resource lacks a required tag.
- Activate new tag keys as cost allocation tags in the Billing console.

## Design

- The approved mock is `docs/design/mock/`: dark mode, Outfit as the only font, text-only tab bar (Today, Map, Cities, Alerts). Keep severe-weather alert wording serious. Bundle the font with the app; never load it from a CDN.
