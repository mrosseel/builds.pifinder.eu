"use strict";

// The PiFinder reads this same manifest (PiFinder/ui/software.py, UPDATE_MANIFEST_URL).
const MANIFEST_URL =
  "https://raw.githubusercontent.com/brickbots/PiFinder/nixos-manifest/update-manifest.json";
const API = "https://api.github.com";
const MANIFEST_REPO = "brickbots/PiFinder";
const CACHE_SECONDS = 600;
const BRANCH_COMMITS = 30;

const KIND_NAMES = { release: "Release", pr: "Test build", trunk: "Branch build" };

// --- Helpers -----------------------------------------------------------------

function esc(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function slug(text) {
  return String(text).replace(/[^A-Za-z0-9.]+/g, "-").replace(/^-|-$/g, "");
}

// An anchor that stays the same when a new build of the same PR or branch replaces the old one.
function anchor(entry) {
  if (entry.kind === "pr") return `pr${entry.number}`;
  if (entry.kind === "trunk") return `branch-${slug(entry.source_ref || entry.label)}`;
  return slug(entry.label);
}

function htmlText(html) {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div.textContent.replace(/\s+/g, " ").trim();
}

function cacheGet(key) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const { at, data } = JSON.parse(raw);
    return Date.now() - at < CACHE_SECONDS * 1000 ? data : null;
  } catch {
    return null;
  }
}

function cachePut(key, data) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // Storage is full or blocked. The page works without it.
  }
}

class FetchError extends Error {
  constructor(message, rateLimited) {
    super(message);
    this.rateLimited = rateLimited;
  }
}

async function getJSON(url, accept) {
  const key = `v1:${accept || ""}:${url}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const res = await fetch(url, accept ? { headers: { Accept: accept } } : {});
  if (!res.ok) {
    const limited = (res.status === 403 || res.status === 429)
      && res.headers.get("x-ratelimit-remaining") === "0";
    throw new FetchError(`${res.status} ${res.statusText}`, limited);
  }
  const data = await res.json();
  cachePut(key, data);
  return data;
}

const gh = (path, html) => getJSON(API + path, html ? "application/vnd.github.html+json" : "application/vnd.github+json");

function apiErrorText(err) {
  if (err.rateLimited) {
    return "GitHub limits how often one address can ask for data. Try again in an hour.";
  }
  return `GitHub did not answer (${esc(err.message)}).`;
}

// --- Dates -------------------------------------------------------------------

const absFmt = new Intl.DateTimeFormat(undefined, {
  weekday: "short", year: "numeric", month: "short", day: "numeric",
  hour: "2-digit", minute: "2-digit", timeZoneName: "short",
});
const relFmt = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

function relative(date) {
  const seconds = (date.getTime() - Date.now()) / 1000;
  const steps = [
    [60, "second"], [60, "minute"], [24, "hour"], [7, "day"], [4.345, "week"], [12, "month"], [Infinity, "year"],
  ];
  let value = seconds;
  for (const [size, unit] of steps) {
    if (Math.abs(value) < size) return relFmt.format(Math.round(value), unit);
    value /= size;
  }
  return "";
}

function when(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `<time datetime="${esc(d.toISOString())}" title="${esc(d.toISOString())}">${esc(absFmt.format(d))}</time>`
    + ` <span class="rel">(${esc(relative(d))})</span>`;
}

function shortDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

// --- Text --------------------------------------------------------------------

// What the PiFinder screen shows for an entry (software.py _entry_display).
function deviceLabel(entry) {
  if (entry.kind === "pr") return `${entry.number} ${entry.title || entry.label}`;
  if (entry.kind === "trunk") return entry.source_ref || entry.label;
  return entry.label;
}

function summary(notes) {
  if (!notes) return "";
  const plain = notes
    .replace(/```[\s\S]*?```/g, "")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/^#+\s.*$/gm, "").replace(/\*\*|__|`/g, "").trim())
    .find((p) => p.length > 0) || "";
  return plain.length > 320 ? `${plain.slice(0, 317)}…` : plain;
}

function linkRefs(text, repo) {
  return esc(text).replace(/\(#(\d+)\)/g,
    (_, n) => `(<a href="https://github.com/${esc(repo)}/pull/${n}">#${n}</a>)`);
}

function commitRow(c, repo) {
  const [first, ...rest] = c.commit.message.split("\n");
  const body = rest.join("\n").trim();
  const author = c.author?.login || c.commit.author?.name || "";
  const date = c.commit.committer?.date || c.commit.author?.date;
  return `<li>
    <a class="sha" href="${esc(c.html_url)}">${esc(c.sha.slice(0, 7))}</a>
    <span class="msg">${linkRefs(first, repo)}</span>
    <span class="who">${esc(author)}${date ? `, ${esc(shortDate(date))}` : ""}</span>
    ${body ? `<details class="body"><summary>more</summary><pre>${linkRefs(body, repo)}</pre></details>` : ""}
  </li>`;
}

// --- Changes (loaded when the reader opens them) -----------------------------

async function loadChanges(entry, previous, box) {
  const repo = entry.source_repo;
  try {
    if (entry.kind === "release" && previous?.source_sha) {
      const data = await gh(`/repos/${repo}/compare/${previous.source_sha}...${entry.source_sha}`);
      const commits = data.commits.slice().reverse();
      const more = data.total_commits > commits.length
        ? `<p class="note">GitHub shows ${commits.length} of ${data.total_commits} changes here.</p>` : "";
      box.innerHTML = `
        <p>${data.total_commits} changes since <a href="#${esc(anchor(previous))}">${esc(previous.label)}</a>.
        <a href="${esc(data.html_url)}">Compare on GitHub</a></p>
        ${more}<ol class="commits">${commits.map((c) => commitRow(c, repo)).join("")}</ol>`;
      return;
    }
    const commits = await gh(`/repos/${repo}/commits?sha=${entry.source_sha}&per_page=${BRANCH_COMMITS}`);
    const what = entry.kind === "release"
      ? "This is the first release in this channel. These are the latest changes before it."
      : `The last ${commits.length} changes on <code>${esc(entry.source_ref)}</code> up to this build.`;
    const prLink = entry.kind === "pr"
      ? ` <a href="https://github.com/${MANIFEST_REPO}/pull/${entry.number}/commits">All commits of the pull request</a>` : "";
    box.innerHTML = `<p>${what}${prLink}</p>
      <ol class="commits">${commits.map((c) => commitRow(c, repo)).join("")}</ol>`;
  } catch (err) {
    box.innerHTML = `<p class="error">${apiErrorText(err)}</p>`;
    box.dataset.loaded = "";
  }
}

// --- Cards -------------------------------------------------------------------

function prState(pr) {
  if (!pr) return "";
  if (pr.pull_request?.merged_at) return `<span class="pill merged">merged</span>`;
  if (pr.state === "closed") return `<span class="pill closed">closed</span>`;
  if (pr.draft) return `<span class="pill draft">draft</span>`;
  return `<span class="pill open">open</span>`;
}

function card(entry, previous, ctx) {
  const release = entry.kind === "release" ? ctx.releases.get(entry.label) : null;
  const pr = entry.kind === "pr" ? ctx.prs.get(entry.number) : null;
  const repo = entry.source_repo;
  const built = entry.built_at || release?.published_at;
  const sha = entry.source_sha || "";

  let sourceLink;
  if (entry.kind === "pr") {
    sourceLink = `<a href="https://github.com/${MANIFEST_REPO}/pull/${entry.number}">pull request #${entry.number}</a>`
      + ` from <a href="https://github.com/${esc(repo)}/tree/${esc(entry.source_ref)}"><code>${esc(entry.source_ref)}</code></a>`;
  } else if (entry.kind === "release") {
    const page = release?.html_url || `https://github.com/${MANIFEST_REPO}/releases/tag/${encodeURIComponent(entry.label)}`;
    sourceLink = `<a href="${esc(page)}">release ${esc(entry.label)}</a> from <code>${esc(repo)}</code>`;
  } else {
    sourceLink = `<a href="https://github.com/${esc(repo)}/tree/${esc(entry.source_ref)}"><code>${esc(repo)}:${esc(entry.source_ref)}</code></a>`;
  }

  // A release body often repeats the manifest notes. Show it only when it adds text.
  let notesHtml = release?.body_html || pr?.body_html;
  const shortText = summary(entry.notes || "");
  if (notesHtml && entry.kind === "release" && htmlText(notesHtml).length <= shortText.length + 40) {
    notesHtml = null;
  }
  const notesBlock = notesHtml
    ? `<div class="markdown">${notesHtml}</div>`
    : entry.notes && entry.notes.trim().length > shortText.length + 40 ? `<pre class="plain">${esc(entry.notes)}</pre>` : "";
  const notesTitle = entry.kind === "pr" ? "Description" : "Release notes";

  const tech = [
    ["Version", entry.version],
    ["Commit", sha && `<a href="https://github.com/${esc(repo)}/commit/${esc(sha)}"><code>${esc(sha)}</code></a>`],
    ["System", entry.store_path && `<code>${esc(entry.store_path)}</code>`],
    ["Migration image", entry.migration_v2_url && `<a href="${esc(entry.migration_v2_url)}">tarball</a>`
      + (entry.migration_v2_sha256_url ? `, <a href="${esc(entry.migration_v2_sha256_url)}">SHA-256</a>` : "")],
  ].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${k === "Version" ? esc(v) : v}</dd>`).join("");

  const node = el(`
    <article class="card${entry.available === false ? " gone" : ""}" id="${esc(anchor(entry))}">
      <header>
        <span class="kind ${esc(entry.kind)}">${esc(KIND_NAMES[entry.kind] || entry.kind)}</span>
        ${prState(pr)}
        ${entry.available === false ? `<span class="pill closed">not installable</span>` : ""}
        <h3>${esc(entry.kind === "pr" ? (pr?.title || entry.title) : entry.title || entry.label)}</h3>
      </header>
      <dl class="meta">
        <dt>On the PiFinder</dt><dd><span class="device">${esc(deviceLabel(entry))}</span></dd>
        <dt>Built</dt><dd>${when(built) || "Time not known"}</dd>
        <dt>Source</dt><dd>${sourceLink}${sha ? ` at <a href="https://github.com/${esc(repo)}/commit/${esc(sha)}"><code>${esc(sha.slice(0, 7))}</code></a>` : ""}</dd>
        ${pr ? `<dt>Author</dt><dd><a href="${esc(pr.user.html_url)}">${esc(pr.user.login)}</a>, last update ${when(pr.updated_at)}</dd>` : ""}
      </dl>
      ${shortText ? `<p class="summary">${esc(shortText)}</p>` : ""}
      ${notesBlock ? `<details class="section"><summary>${notesTitle}</summary>${notesBlock}</details>` : ""}
      ${sha ? `<details class="section changes"><summary>Changes</summary><div class="box"><p>Loading…</p></div></details>` : ""}
      <details class="section"><summary>Technical details</summary><dl class="tech">${tech}</dl></details>
      <a class="anchor" href="#${esc(anchor(entry))}" aria-label="Link to this build">#</a>
    </article>`);

  const changes = node.querySelector("details.changes");
  if (changes) {
    changes.addEventListener("toggle", () => {
      const box = changes.querySelector(".box");
      if (changes.open && !box.dataset.loaded) {
        box.dataset.loaded = "1";
        loadChanges(entry, previous, box);
      }
    });
  }
  return node;
}

function sortEntries(entries) {
  // Newest build first. Entries without a build time go last, in manifest order.
  return entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => {
      const ta = a.e.built_at ? Date.parse(a.e.built_at) : -Infinity;
      const tb = b.e.built_at ? Date.parse(b.e.built_at) : -Infinity;
      return tb - ta || a.i - b.i;
    })
    .map(({ e }) => e);
}

function renderChannel(name, entries, ctx) {
  const list = document.querySelector(`.list[data-channel="${name}"]`);
  const count = document.querySelector(`[data-count="${name}"]`);
  count.textContent = entries.length ? String(entries.length) : "";
  list.replaceChildren();
  if (!entries.length) {
    list.append(el(`<p class="empty">${name === "stable"
      ? "There is no stable release of the NixOS software yet. The first one is version 3.1.3. Until then, the beta channel has the latest release."
      : "No builds in this channel."}</p>`));
    return;
  }
  const releases = entries.filter((e) => e.kind === "release");
  entries.forEach((entry) => {
    const previous = entry.kind === "release" ? releases[releases.indexOf(entry) + 1] : null;
    list.append(card(entry, previous, ctx));
  });
}

function renderPending(manifestPrs, ctx) {
  const waiting = [...ctx.prs.values()]
    .filter((pr) => pr.state === "open" && !manifestPrs.has(pr.number));
  if (!waiting.length) return;
  const list = document.querySelector('.list[data-channel="unstable"]');
  list.append(el(`
    <div class="pending">
      <h3>Testable pull requests without a build yet</h3>
      <p>These pull requests have the <code>testable</code> label, but the update list has no build of them yet.
      The build can still run, or it failed.</p>
      <ul>${waiting.map((pr) => `<li><a href="${esc(pr.html_url)}">#${pr.number} ${esc(pr.title)}</a>
        <span class="who">${esc(pr.user.login)}, ${when(pr.updated_at)}</span></li>`).join("")}</ul>
    </div>`));
}

// --- SD card images ----------------------------------------------------------

const IMAGE_RE = /\.img(\.(zst|xz|gz|zip))?$/i;
const SHOWN_PER_SYSTEM = 3;

function formatSize(bytes) {
  if (!bytes) return "";
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

// A NixOS release has the image as a release asset. A Raspberry Pi OS release
// (version 2) has a link to the image in the release text.
function imageOf(release) {
  const asset = release.assets?.find((a) => IMAGE_RE.test(a.name));
  if (asset) {
    const sha = release.assets.find((a) => a.name === `${asset.name}.sha256`);
    return { url: asset.browser_download_url, name: asset.name, size: asset.size, sha: sha?.browser_download_url };
  }
  // A regular expression, not a DOM parse: the release HTML has inline styles that the CSP blocks.
  const href = (release.body_html || "").match(/href="(https:\/\/[^"]+?\.img(?:\.(?:zst|xz|gz|zip))?)"/i);
  if (!href) return null;
  const url = href[1].replace(/&amp;/g, "&");
  return { url, name: new URL(url).pathname.split("/").pop(), size: null, sha: null };
}

function imageRow(img) {
  const r = img.release;
  return `<li class="image" id="image-${esc(slug(r.tag_name))}">
    <div class="image-main">
      <a class="image-title" href="${esc(r.html_url)}">${esc(r.tag_name)}</a>
      <span class="kind ${r.prerelease ? "pr" : "release"}">${r.prerelease ? "Beta" : "Stable"}</span>
      <span class="who">${esc(img.system)}</span>
    </div>
    <div class="image-meta">${when(r.published_at)}</div>
    <div class="image-get">
      <a class="button" href="${esc(img.url)}">Download${img.size ? ` <span>${esc(formatSize(img.size))}</span>` : ""}</a>
      ${img.sha ? `<a href="${esc(img.sha)}">SHA-256</a>` : ""}
      <a href="${esc(r.html_url)}">Release notes</a>
    </div>
  </li>`;
}

function renderImages(releases) {
  const list = document.querySelector('[data-list="images"]');
  const count = document.querySelector('[data-count="images"]');
  if (!releases) {
    list.replaceChildren(el(`<p class="empty">The image list did not load. The
      <a href="https://github.com/${MANIFEST_REPO}/releases">releases page</a> has all images.</p>`));
    return;
  }
  const images = releases
    .filter((r) => !r.draft)
    .map((r) => {
      const img = imageOf(r);
      if (!img) return null;
      const major = parseInt(r.tag_name.replace(/^v/, ""), 10);
      return { ...img, release: r, system: major >= 3 ? "NixOS software" : "Raspberry Pi OS software" };
    })
    .filter(Boolean)
    .sort((a, b) => Date.parse(b.release.published_at) - Date.parse(a.release.published_at));
  count.textContent = images.length ? String(images.length) : "";
  if (!images.length) {
    list.replaceChildren(el(`<p class="empty">No images found.</p>`));
    return;
  }

  const recommended = images.find((i) => !i.release.prerelease) || images[0];
  const shown = [];
  const older = [];
  const perSystem = {};
  for (const img of images.filter((i) => i !== recommended)) {
    perSystem[img.system] = (perSystem[img.system] || 0) + 1;
    (perSystem[img.system] <= SHOWN_PER_SYSTEM ? shown : older).push(img);
  }

  list.replaceChildren(el(`<div>
    <div class="card recommended">
      <header><span class="kind release">Recommended</span></header>
      <p class="summary">The newest stable image. Use this one for a new SD card.</p>
      <ul class="images">${imageRow(recommended)}</ul>
    </div>
    <ul class="images all">${shown.map(imageRow).join("")}</ul>
    ${older.length ? `<details class="section"><summary>Older images (${older.length})</summary>
      <ul class="images all">${older.map(imageRow).join("")}</ul></details>` : ""}
  </div>`));
}

// --- Start -------------------------------------------------------------------

async function main() {
  const status = document.getElementById("status");
  let manifest;
  try {
    manifest = await getJSON(MANIFEST_URL);
  } catch (err) {
    status.textContent = `The update list did not load (${err.message}). Reload the page to try again.`;
    status.classList.add("error");
    return;
  }

  const ctx = { releases: new Map(), prs: new Map() };
  const [releases, prs] = await Promise.allSettled([
    gh(`/repos/${MANIFEST_REPO}/releases?per_page=50`, true),
    gh(`/search/issues?q=${encodeURIComponent(`repo:${MANIFEST_REPO} label:testable is:pr`)}&per_page=100`, true),
  ]);
  if (releases.status === "fulfilled") releases.value.forEach((r) => ctx.releases.set(r.tag_name, r));
  if (prs.status === "fulfilled") prs.value.items.forEach((p) => ctx.prs.set(p.number, p));

  renderImages(releases.status === "fulfilled" ? releases.value : null);

  const channels = manifest.channels || {};
  const manifestPrs = new Set();
  for (const name of ["stable", "beta", "unstable"]) {
    const entries = sortEntries((channels[name] || []).filter((e) => e && e.label));
    entries.filter((e) => e.kind === "pr").forEach((e) => manifestPrs.add(e.number));
    renderChannel(name, entries, ctx);
  }
  renderPending(manifestPrs, ctx);

  const failed = [releases, prs].find((r) => r.status === "rejected");
  if (failed) {
    status.innerHTML = `The list is complete, but some notes are missing. ${apiErrorText(failed.reason)}`;
    status.classList.add("warn");
  } else {
    status.hidden = true;
  }
  const gen = when(manifest.generated_at);
  if (gen) document.getElementById("generated").innerHTML = `The update list changed last on ${gen}.`;

  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
}

main();
