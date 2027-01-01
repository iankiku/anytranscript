# Releasing

Publishing is driven by a version tag. CI builds, tests, verifies the tarball,
and publishes with npm provenance, so the released artifact is traceable to the
exact commit and workflow run that produced it.

## One-time setup

1. **npm trusted publisher.** The workflow publishes without a stored token;
   npm has to be told to trust it. Signed in as a package owner, run:

   ```bash
   npx npm@11.21.3 login
   npx npm@11.21.3 trust github @iankiku/anytranscript --repo iankiku/anytranscript \
     --file release.yml --env release --allow-publish
   ```

   Keep the exact version: `npx npm@11` reuses an installed npm 11, and
   `--allow-publish` needs 11.15 or newer.

   Or on npmjs.com: the package → Settings → Trusted publishing. Publish within
   2 days, or npm expires the setup and it has to be created again. If a
   release stops with `ENEEDAUTH`, this is the setting to check.
2. **A `release` environment** in repo settings. Add yourself as a required
   reviewer so a publish needs a human click even if a tag is pushed by mistake.

## Cutting a release

```bash
# 1. Move the Unreleased entries into a new version section, dated today.
$EDITOR CHANGELOG.md

# 2. Set the same version in plugin/.claude-plugin/plugin.json and the exact
#    pin in plugin/.mcp.json (`@iankiku/anytranscript@X.Y.Z`; Anthropic's
#    plugin directory refuses ranges). `npm test` fails until they match.
$EDITOR plugin/.claude-plugin/plugin.json plugin/.mcp.json

# 3. Bump the version. This commits and tags in one step.
npm version patch        # or minor / major

# 4. Push the commit and the tag.
git push --follow-tags
```

The tag push triggers `.github/workflows/release.yml`, which refuses to publish
if the tag disagrees with `package.json`, or if `CHANGELOG.md` has no section
for the version being released.

To rehearse without publishing, run the workflow manually from the Actions tab
with **dry run** left checked.

## Choosing the number

- **patch** — a fix, no behaviour change for anyone already using it correctly.
- **minor** — a new flag, backend, or export. Nothing existing breaks.
- **major** — a removed or renamed flag, a changed default, a changed return
  shape, or a raised minimum Node version.

Treat the **exit codes, the stdout/stderr split, and the `--json` shape** as
public API. Agents parse them, and breaking any of the three silently breaks
callers that never see a deprecation warning.

## After publishing

```bash
npm view @iankiku/anytranscript version
npx @iankiku/anytranscript@latest --version
```

The second one matters more — it's the path an actual user takes, and it
catches a tarball that published but doesn't run.
