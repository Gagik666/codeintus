# Releasing a CodeIntus Beta

The [native workflow](.github/workflows/native.yml) runs the same eight builds, package checks and eight installed CLI jobs for every mode. Pushes to `master`, pull requests and default manual runs only verify. No Git tag or GitHub release is involved.

| Manual mode | Version input | Result after all CI jobs succeed |
| --- | --- | --- |
| `verify` | Leave empty | Reviewable artifact, no deployment |
| `register` | Exact Beta version | Owner approval for the one-time manual first publication. Checks for an npm 404 and publishes nothing. |
| `publish` | Exact unpublished Beta version | Owner approval followed by OIDC publication of the tested tarball to `beta` |

Only `Gagik666/codeintus` on `refs/heads/master` can release. The owner must approve the specific run in the protected environment. The workflow checks the approval record and the current branch head. If the head changes, dispatch a fresh run.

## GitHub configuration

1. In **Settings → Environments**, create or open [npm-release](https://github.com/Gagik666/codeintus/settings/environments).
2. Enable **Required reviewers**, select **Gagik666** and save. Leave **Prevent self-review** off so the owner can manually approve an owner-triggered run. Disable administrator bypass. The workflow also checks the reviewer's numeric GitHub ID.
3. Under **Deployment branches and tags**, choose **Selected branches and tags**. Allow only a **Branch** rule for `master`. Add no tag rule.
4. In **Settings → Actions → General**, allow the pinned GitHub-owned actions and keep the default workflow token read-only. Leave npm credentials out of GitHub. Only the publishing job requests `id-token: write`. Protect changes to `master` and the workflow through repository review rules.
5. The reviewed workflow must be present on the default branch before manual dispatch. See [GitHub environment protection](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments).

## First publication only

[npm requires an existing package](https://docs.npmjs.com/cli/v11/commands/npm-trust/) for a trust relationship. Use the intended npm maintainer account with two-factor authentication enabled. Check the public registry from a trusted terminal.

```bash
npm view codeintus versions dist-tags --json --registry=https://registry.npmjs.org/
```

If the package exists, verify ownership and skip to trusted publishing. If the version exists, stop. Only proceed with registration on a confirmed package 404. A 404 does not reserve the name. Stop on registry, connectivity or account errors.

### Request registration approval

After explicit release authorization, dispatch from the reviewed commit on `master`.

```bash
gh workflow run native.yml --repo Gagik666/codeintus --ref master \
  -f mode=register -f version=1.0.6-beta.1
```

Open [Native distribution](https://github.com/Gagik666/codeintus/actions/workflows/native.yml). Review the commit, eight build results, package summary and all eight installed CLI results. Select **Review deployments → npm-release → Approve and deploy** only for the intended release. The registration job requires an unregistered name. It records the approved digest without writing to npm.

### Publish the approved first tarball interactively

This step is the actual public release. Use Bash with `gh`, `jq`, `curl`, `shasum`, Node.js 24 and npm 11.5.1 or newer. Enter the successful registration run ID and its independently displayed SHA-256 from the run summary. Keep control of the terminal for npm login and 2FA.

```bash
(
  set -euo pipefail
  repo=Gagik666/codeintus
  read -r -p 'Approved registration run ID? ' run
  read -r -p 'SHA-256 from the approved summary? ' sha
  [[ "$run" =~ ^[0-9]+$ && "$sha" =~ ^[0-9a-f]{64}$ ]]
  head=$(gh api "repos/$repo/git/ref/heads/master" --jq .object.sha)
  gh run view "$run" --repo "$repo" --json conclusion,event,headBranch,headSha,jobs |
    jq -e --arg head "$head" '
      .conclusion == "success" and .event == "workflow_dispatch" and
      .headBranch == "master" and .headSha == $head and
      any(.jobs[]; .name == "Approve one-time npm registration (manual publication)" and .conclusion == "success")'
  umask 077
  cd "$(mktemp -d)"
  gh run download "$run" --repo "$repo" --name codeintus-npm --dir artifact
  file=codeintus-1.0.6-beta.1.tgz
  test "$(cat artifact/SHA256SUMS)" = "$sha  $file"
  printf '%s  artifact/%s\n' "$sha" "$file" | shasum -a 256 -c -
  tar -xOzf "artifact/$file" package/package.json |
    jq -e '.name == "codeintus" and .version == "1.0.6-beta.1" and .publishConfig == {"tag":"beta"}'

  unset NPM_TOKEN NODE_AUTH_TOKEN
  export NPM_CONFIG_USERCONFIG="$PWD/session.npmrc"
  export NPM_CONFIG_REGISTRY=https://registry.npmjs.org/
  trap 'rm -f "$NPM_CONFIG_USERCONFIG"' EXIT
  npm login --auth-type=web
  npm whoami
  read -r -p 'Confirm the maintainer account by typing codeintus@1.0.6-beta.1 to publish. ' confirm
  test "$confirm" = codeintus@1.0.6-beta.1
  test "$(curl -sS -o registry.json -w '%{http_code}' https://registry.npmjs.org/codeintus)" = 404
  jq -e '.error == "Not found"' registry.json
  npm publish "./artifact/$file" --tag beta --access public --ignore-scripts
  npm logout
  curl -fsS https://registry.npmjs.org/codeintus |
    jq -e '."dist-tags".beta == "1.0.6-beta.1" and ."dist-tags".latest == null and
      .versions["1.0.6-beta.1"].version == "1.0.6-beta.1"'
  curl -fsS "https://registry.npmjs.org/codeintus/-/$file" -o public.tgz
  printf '%s  public.tgz\n' "$sha" | shasum -a 256 -c -
)
```

After a successful first release, never dispatch `publish` for that same version. If verification fails after a write, check the registry and allow time for propagation before taking further action.

## Configure npm Trusted Publishing

In [npm package settings](https://www.npmjs.com/package/codeintus/access), go to **Settings → Trusted publishing → Add trusted publisher → GitHub Actions**. Configure these exact values.

| Field | Value |
| --- | --- |
| Organization or user | `Gagik666` |
| Repository | `codeintus` |
| Workflow filename | `native.yml` |
| Environment | `npm-release` |
| Allowed actions | Enable direct `npm publish`. Leave separate dist-tag management disabled. |

Save and confirm with 2FA. Set **Publishing access** to **Require two-factor authentication and disallow tokens**. No npm secret or permanent access token is needed. The publishing runner uses Node 24 and checks for npm 11.5.1 or newer. Public OIDC releases request provenance.

Create the configuration close to the next authorized, unpublished version. [npm's trusted publisher policy](https://docs.npmjs.com/trusted-publishers/) requires the first successful trusted publication within two days. Recreate an expired configuration instead of republishing an existing version.

## Subsequent OIDC releases

Follow the [Beta policy](AGENTS.md#beta-release-policy). Check registry versions and tags first. The reviewed version must be an unused `MAJOR.MINOR.PATCH-beta.N` and match the manifest and lockfile on `master`.

```bash
npm view codeintus versions dist-tags --json --registry=https://registry.npmjs.org/
version=$(node -p "require('./package.json').version")
gh workflow run native.yml --repo Gagik666/codeintus --ref master \
  -f mode=publish -f version="$version"
```

Review the run and approve `npm-release` as above. The publishing job downloads the immutable artifact ID tested by the runtime matrix, checks its SHA-256 and manifest, rejects duplicate versions and publishes only that tarball. It performs no checkout, dependency install or rebuild. It verifies the registry version, `beta`, the previous value of `latest` and the public tarball's SHA-256. Inspect the [run summary](https://github.com/Gagik666/codeintus/actions/workflows/native.yml) and independently check `npm view codeintus dist-tags --json`.

If the post-publication check fails, inspect the published version and checksums first. Never retry blindly, retag `latest` or issue a replacement version automatically.
