# builds.pifinder.eu

A static page that lists the PiFinder software builds that a PiFinder with the
NixOS software can install. It shows the stable, beta and unstable channels.

It also lists the SD card images for a new card. A NixOS image is an asset of
its GitHub release. A Raspberry Pi OS image (version 2 and older) is a link in
the text of its release. The newest stable image is shown as the recommended one.

The PiFinder screen has little space for each build. This page shows more:

- the build time in the local time zone of the reader, and the age,
- the full release notes or the full pull request description,
- the list of changes. For a release, the list holds the commits since the
  previous release in the same channel. For a test build, the list holds the
  last 30 commits of the branch up to the build.
- the open pull requests with the `testable` label that have no build yet.

At the top, a copy of the rev 4 PiFinder screen (176 x 176) shows the same
list as Tools > Software Upd. Click a row to select it, click it again to open
it, click the title bar to go back. The arrow keys, Enter and Esc work too. It
follows `PiFinder/ui/software.py`: the browse view, the confirm view and the
notes view. Each tab shows one channel. The screen and the tabs follow each
other.

The **PRs** tab shows the open pull requests of brickbots/PiFinder and
mrosseel/PiFinder as stacks. A PR is under another PR when it targets the
branch of that PR, when it holds commits of that PR that its base branch does
not have, or when its description says so ("stacked on #566"). The tab also
lists the builds in the update list whose PR is closed.

The **Releases** tab is a table of merged PRs against the branches `main`,
`release` and `nixos` and the releases. A filter shows the gaps, for example
the PRs on `nixos` that are not in a release yet, or what is new in a release.
A NixOS release column uses the commit that the update manifest gives for that
build. The early `v3.*-beta` tags are on a different commit.

## How it works

There is no build step and no server code. The browser of the reader loads:

1. `update-manifest.json` from the `nixos-manifest` branch of
   brickbots/PiFinder. The PiFinder reads the same file.
2. The GitHub releases and the `testable` pull requests from the GitHub API.
3. The change list of a build, only when the reader opens it.

So the page is always current. It needs no deploy when a new build comes out.

The PRs and Releases tabs read `data/prs.json` from the same server. A
systemd timer on general-server writes it every 15 minutes:
`machines/general-server/pifinder-prs.py` and `pifinder-prs.nix` in
`mrosseel/nixos-config`. The script keeps a git mirror of both repositories
with commits only (a few MB) and asks git which branch or release holds which
PR. It uses about 2 GitHub API requests per run and needs no token.
`deploy.sh` does not touch `data/`.

The Raspberry Pi OS images are on CloudFront, which sends no CORS header. The
vhost has a `/img-size/` route that passes only HEAD requests to CloudFront, so
the page can read the image size. A 403 or 404 there marks the image as
removed. The page keeps each size in `localStorage` and checks it again
in the background once a week, a "removed" result once a day.

GitHub allows 60 API requests per hour for each IP address without a login.
A page load uses 2 requests. Each opened change list uses 1. The page keeps API
answers for 10 minutes in `sessionStorage`. If GitHub refuses, the page still
shows the manifest data and tells the reader why the notes are missing.

## Test coverage page

`coverage.html` shows which lines of the PiFinder software the tests run. It
has the newest figures, a trend chart for each commit, a table of the source
files and a list of the runs. A click on a file name opens the file line by
line: green ran, red did not run.

The data comes from two workflows of mrosseel/PiFinder, `coverage` and
`ui-fuzz-nightly`. Each run keeps its figures as an artifact. The download of
an artifact needs a GitHub login, so the server cannot get the data itself.
Run this on a machine with a `gh` login:

```bash
./deploy-coverage.sh
```

It runs `collect-coverage.py`, which writes `site/data/coverage.json` and the
line by line report in `site/data/coverage-html/`. Then it copies both to
`data/` on the server. The report holds only the newest commit.

## Deploy

```bash
./deploy.sh
```

This copies `site/` with rsync to general-server. The page is on
https://builds.pifinder.eu and on https://builds.miker.be. The vhost is in
`mrosseel/nixos-config`, `machines/general-server/caddy-service.nix`.

## Local test

```bash
cd site && python3 -m http.server 8765
```

## Licence of the fonts

`site/fonts/` holds Atkinson Hyperlegible Next and Roboto Mono under the SIL
Open Font License 1.1. See `site/fonts/README.md`.
