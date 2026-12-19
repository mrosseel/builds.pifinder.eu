"use strict";

// The PiFinder reads this same manifest (PiFinder/ui/software.py, UPDATE_MANIFEST_URL).
const MANIFEST_URL =
  "https://raw.githubusercontent.com/brickbots/PiFinder/nixos-manifest/update-manifest.json";
const API = "https://api.github.com";
const MANIFEST_REPO = "brickbots/PiFinder";
// The update list has PRs of brickbots/PiFinder. Their code is often on a
// branch of the mrosseel/PiFinder fork. Labels name the owner of both.
const MANIFEST_OWNER = MANIFEST_REPO.split("/")[0];
const CACHE_SECONDS = 600;
const BRANCH_COMMITS = 30;
const CHANNELS = ["stable", "beta", "unstable"];
const TABS = [...CHANNELS, "images", "prs", "releases"];
const RECENT_COUNT = 8;

const KIND_NAMES = { release: "Release", pr: "Test build", trunk: "Branch" };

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

async function getJSON(url, accept, fresh = false) {
  const key = `v1:${accept || ""}:${url}`;
  const cached = fresh ? null : cacheGet(key);
  if (cached) return cached;
  const res = await fetch(url, {
    headers: accept ? { Accept: accept } : {},
    cache: fresh ? "no-cache" : "default",
  });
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
const colFmt = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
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

function validDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function when(iso) {
  const d = validDate(iso);
  if (!d) return null;
  return `<time datetime="${esc(d.toISOString())}" title="${esc(d.toISOString())}">${esc(absFmt.format(d))}</time>`
    + ` <span class="rel">(${esc(relative(d))})</span>`;
}

// A short date for a table column, with the age under it.
function cell(iso) {
  const d = validDate(iso);
  if (!d) return `<span class="rel">no date</span>`;
  return `<time datetime="${esc(d.toISOString())}" title="${esc(absFmt.format(d))}">${esc(colFmt.format(d))}</time>`
    + `<span class="rel">${esc(relative(d))}</span>`;
}

function shortDate(iso) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

// --- Text --------------------------------------------------------------------

// What the PiFinder screen shows for an entry (software.py _entry_row_parts).
function deviceLabel(entry) {
  if (entry.kind === "pr") return `${entry.number} ${entry.title || entry.label}`;
  if (entry.kind === "trunk") return entry.source_ref || entry.label;
  return entry.label;
}

function buildName(entry, pr) {
  if (entry.kind === "pr") return pr?.title || entry.title || entry.label;
  if (entry.kind === "trunk") return `${entry.source_ref || entry.label} branch`;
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

// --- Build rows --------------------------------------------------------------

function prState(pr) {
  if (!pr) return "";
  if (pr.pull_request?.merged_at) return `<span class="pill merged">merged</span>`;
  if (pr.state === "closed") return `<span class="pill closed">closed</span>`;
  if (pr.draft) return `<span class="pill draft">draft</span>`;
  return `<span class="pill open">open</span>`;
}

function buildRow(entry, previous, channel, ctx) {
  const release = entry.kind === "release" ? ctx.releases.get(entry.label) : null;
  const pr = entry.kind === "pr" ? ctx.prs.get(entry.number) : null;
  const repo = entry.source_repo;
  const built = entry.built_at || release?.published_at;
  const sha = entry.source_sha || "";

  let sourceLink;
  if (entry.kind === "pr") {
    sourceLink = `<a href="https://github.com/${MANIFEST_REPO}/pull/${entry.number}">pull request ${MANIFEST_OWNER}#${entry.number}</a>`
      + ` from the branch <a href="https://github.com/${esc(repo)}/tree/${esc(entry.source_ref)}"><code>${esc(repoOwner(repo))}:${esc(entry.source_ref)}</code></a>`;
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
    ["Version", entry.version && esc(entry.version)],
    ["Commit", sha && `<a href="https://github.com/${esc(repo)}/commit/${esc(sha)}"><code>${esc(sha)}</code></a>`],
    ["System", entry.store_path && `<code>${esc(entry.store_path)}</code>`],
    ["Migration image", entry.migration_v2_url && `<a href="${esc(entry.migration_v2_url)}">tarball</a>`
      + (entry.migration_v2_sha256_url ? `, <a href="${esc(entry.migration_v2_sha256_url)}">SHA-256</a>` : "")],
  ].filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");

  const img = release ? imageOf(release) : null;
  const imgCell = img
    ? `<a class="img-link" href="${esc(img.url)}" title="Download the SD card image">${img.size ? esc(formatSize(img.size)) : "image"}</a>`
    : "";
  const sub = entry.kind === "pr" ? `${MANIFEST_OWNER}#${entry.number} · ${repoOwner(repo)}:${entry.source_ref}` : entry.kind === "trunk" ? entry.label : entry.title || "";
  const node = el(`
    <details class="row${entry.available === false ? " gone" : ""}" id="${esc(anchor(entry))}" data-tab="${channel}">
      <summary>
        <span class="c-kind"><span class="kind ${esc(entry.kind)}">${esc(KIND_NAMES[entry.kind] || entry.kind)}</span></span>
        <span class="c-name"><span class="name">${esc(buildName(entry, pr))}</span><span class="sub">${esc(sub)}</span></span>
        <span class="c-built">${cell(built)}</span>
        <span class="c-src">${esc(entry.source_ref || "")}${sha ? ` @ ${esc(sha.slice(0, 7))}` : ""}</span>
        <span class="c-img">${imgCell}</span>
      </summary>
      <div class="row-body">
        <dl class="meta">
          <dt>On the PiFinder</dt><dd><span class="device-label">${esc(deviceLabel(entry))}</span>
            ${prState(pr)} ${entry.available === false ? `<span class="pill closed">not installable</span>` : ""}</dd>
          <dt>Built</dt><dd>${when(built) || "Time not known"}</dd>
          <dt>Source</dt><dd>${sourceLink}${sha ? ` at <a href="https://github.com/${esc(repo)}/commit/${esc(sha)}"><code>${esc(sha.slice(0, 7))}</code></a>` : ""}</dd>
          ${img ? `<dt>SD card image</dt><dd><a href="${esc(img.url)}">Download</a>${img.size ? ` (${esc(formatSize(img.size))})` : ""}${img.sha ? `, <a href="${esc(img.sha)}">SHA-256</a>` : ""}</dd>` : ""}
          ${pr ? `<dt>Author</dt><dd><a href="${esc(pr.user.html_url)}">${esc(pr.user.login)}</a>, last update ${when(pr.updated_at)}</dd>` : ""}
        </dl>
        ${shortText ? `<p class="summary">${esc(shortText)}</p>` : ""}
        ${notesBlock ? `<details class="section"><summary>${notesTitle}</summary>${notesBlock}</details>` : ""}
        ${sha ? `<details class="section changes"><summary>Changes</summary><div class="box"><p>Loading…</p></div></details>` : ""}
        <details class="section"><summary>Technical details</summary><dl class="tech">${tech}</dl></details>
      </div>
    </details>`);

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
  document.querySelector(`[data-count="${name}"]`).textContent = entries.length ? String(entries.length) : "";
  list.replaceChildren();
  if (!entries.length) {
    list.append(el(`<p class="empty">${name === "stable"
      ? "No stable release of the NixOS software yet. The first one is 3.1.3. Until then, the Beta tab has the latest release."
      : "No builds in this channel."}</p>`));
    return;
  }
  list.append(el(`<div class="thead"><span>Kind</span><span>Build</span><span>Built</span><span>Source</span><span>SD image</span></div>`));
  const releases = entries.filter((e) => e.kind === "release");
  for (const entry of entries) {
    const previous = entry.kind === "release" ? releases[releases.indexOf(entry) + 1] : null;
    list.append(buildRow(entry, previous, name, ctx));
  }
}

function renderPending(manifestPrs, ctx) {
  const waiting = [...ctx.prs.values()]
    .filter((pr) => pr.state === "open" && !manifestPrs.has(pr.number));
  if (!waiting.length) return;
  document.querySelector('.list[data-channel="unstable"]').append(el(`
    <div class="pending">
      <h3>Testable pull requests without a build yet</h3>
      <p>These have the <code>testable</code> label, but the update list has no build of them. The build still runs, or it failed.</p>
      <ul>${waiting.map((pr) => `<li><a href="${esc(pr.html_url)}">#${pr.number} ${esc(pr.title)}</a>
        <span class="who">${esc(pr.user.login)}, ${when(pr.updated_at)}</span></li>`).join("")}</ul>
    </div>`));
}

// --- SD card images ----------------------------------------------------------

const IMAGE_RE = /\.img(\.(zst|xz|gz|zip))?$/i;
const SHOWN_PER_SYSTEM = 4;
const SYSTEMS = [
  { name: "Raspberry Pi OS", note: "Raspbian, version 2" },
  { name: "NixOS", note: "version 3 and later" },
];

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
    return { url: asset.browser_download_url, size: asset.size, sha: sha?.browser_download_url };
  }
  // A regular expression, not a DOM parse: the release HTML has inline styles that the CSP blocks.
  const href = (release.body_html || "").match(/href="(https:\/\/[^"]+?\.img(?:\.(?:zst|xz|gz|zip))?)"/i);
  if (!href) return null;
  return { url: href[1].replace(/&amp;/g, "&"), size: null, sha: null };
}

// CloudFront sends no CORS header. The site's /img-size/ route passes a HEAD
// request through, so the page can read Content-Length (see the Caddy vhost).
const SIZE_PROXY = { "ddbeeedxfpnp0.cloudfront.net": "/img-size" };

function sizeCell(img) {
  if (img.size) return esc(formatSize(img.size));
  const u = new URL(img.url);
  const proxy = SIZE_PROXY[u.host];
  return proxy ? `<span data-size-url="${esc(proxy + u.pathname)}">…</span>` : "—";
}

// Image sizes stay in localStorage: { url: { b: bytes, at: time of the check } }.
// The version is in the file name, so a published image does not change. A
// stored size is checked again in the background once a week, a "removed"
// result once a day. A change shows on the next visit.
const SIZE_STORE = "image-sizes-v1";
const SIZE_RECHECK = { size: 7 * 86400e3, removed: 86400e3 };

function readSizes() {
  try {
    return JSON.parse(localStorage.getItem(SIZE_STORE)) || {};
  } catch {
    return {};
  }
}

function saveSize(url, bytes) {
  try {
    const all = readSizes();
    all[url] = { b: bytes, at: Date.now() };
    localStorage.setItem(SIZE_STORE, JSON.stringify(all));
  } catch {
    // Storage is blocked. The page asks again on the next visit.
  }
}

// The size in bytes, -1 when the file no longer exists, or 0 when it is not known.
async function headSize(url) {
  try {
    const res = await fetch(url, { method: "HEAD" });
    let bytes = 0;
    if (res.ok) bytes = Number(res.headers.get("content-length")) || 0;
    else if (res.status === 403 || res.status === 404) bytes = -1;
    if (bytes) saveSize(url, bytes);
    return bytes;
  } catch {
    return 0;
  }
}

async function sizeOf(url) {
  const known = readSizes()[url];
  if (!known?.b) return headSize(url);
  const age = Date.now() - known.at;
  if (age > (known.b > 0 ? SIZE_RECHECK.size : SIZE_RECHECK.removed)) headSize(url);
  return known.b;
}

// Fill the sizes of the rows that show, four requests at a time. Rows in a
// closed "older images" list wait until the reader opens it.
async function fillSizes(root) {
  const spans = [...root.querySelectorAll("[data-size-url]")].filter((s) => !s.closest("details:not([open])"));
  const next = async () => {
    for (let span = spans.shift(); span; span = spans.shift()) {
      const url = span.dataset.sizeUrl;
      span.removeAttribute("data-size-url");
      const bytes = await sizeOf(url);
      if (bytes < 0) {
        span.textContent = "removed";
        const row = span.closest(".img-row");
        row?.classList.add("gone");
        row?.querySelector(".button")?.replaceWith(el(`<span class="button off" title="The file no longer exists">Download</span>`));
      } else {
        span.textContent = bytes ? formatSize(bytes) : "—";
      }
    }
  };
  await Promise.all([next(), next(), next(), next()]);
}

function imageRow(img, recommended) {
  const r = img.release;
  const badge = recommended
    ? `<span class="kind release">Recommended</span>`
    : `<span class="kind ${r.prerelease ? "pr" : ""}">${r.prerelease ? "Beta" : "Stable"}</span>`;
  return `<div class="img-row${recommended ? " recommended" : ""}" id="image-${esc(slug(r.tag_name))}">
    <span>${badge}</span>
    <span class="img-name"><a href="${esc(r.html_url)}">${esc(r.tag_name)}</a><span class="img-sys">${esc(img.system)}</span></span>
    <span class="img-date">${cell(r.published_at)}</span>
    <span class="img-size">${sizeCell(img)}</span>
    <span class="img-get">
      <a class="button" href="${esc(img.url)}">Download</a>
      ${img.sha ? `<a href="${esc(img.sha)}">SHA-256</a>` : ""}
      <a href="${esc(r.html_url)}">Notes</a>
    </span>
  </div>`;
}

function renderImages(releases) {
  const list = document.querySelector('[data-list="images"]');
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
      return { ...img, release: r, system: major >= 3 ? "NixOS" : "Raspberry Pi OS" };
    })
    .filter(Boolean)
    .sort((a, b) => Date.parse(b.release.published_at) - Date.parse(a.release.published_at));
  document.querySelector('[data-count="images"]').textContent = images.length ? String(images.length) : "";
  if (!images.length) {
    list.replaceChildren(el(`<p class="empty">No images found.</p>`));
    return;
  }

  // One table per system. The system of the recommended image comes first.
  const recommended = images.find((i) => !i.release.prerelease) || images[0];
  const systems = SYSTEMS.slice().sort((a, b) => (b.name === recommended.system) - (a.name === recommended.system));
  list.replaceChildren(el(`<div>${systems.map((sys) => {
    const own = images.filter((i) => i.system === sys.name);
    if (!own.length) return "";
    const shown = own.slice(0, SHOWN_PER_SYSTEM);
    const older = own.slice(SHOWN_PER_SYSTEM);
    return `<div class="img-group">
      <h3>${esc(sys.name)} <span>${esc(sys.note)} · ${own.length} images</span></h3>
      <div class="img-head"><span></span><span>Image</span><span>Published</span><span>Size</span><span></span></div>
      ${shown.map((i) => imageRow(i, i === recommended)).join("")}
      ${older.length ? `<details class="older"><summary>${older.length} older images</summary>
        ${older.map((i) => imageRow(i, false)).join("")}</details>` : ""}
    </div>`;
  }).join("")}</div>`));
  fillSizes(list);
  list.querySelectorAll("details.older").forEach((d) => d.addEventListener("toggle", () => {
    if (d.open) fillSizes(d);
  }));
}

// --- Side columns ------------------------------------------------------------

function renderLatest(channels, manifest) {
  const all = CHANNELS.flatMap((c) => channels[c].map((e) => ({ ...e, channel: c })));
  const newest = (kind) => all.filter((e) => e.kind === kind && e.built_at)
    .sort((a, b) => Date.parse(b.built_at) - Date.parse(a.built_at))[0];
  const item = (what, e, name) => e ? `<div class="latest-item">
      <span class="what">${what}</span>
      <a class="name" href="#${esc(anchor(e))}">${esc(name)}</a>
      <span class="date">${esc(colFmt.format(new Date(e.built_at)))}</span> <span class="rel">${esc(relative(new Date(e.built_at)))}</span>
      ${summary(e.notes) ? `<p class="note">${esc(summary(e.notes))}</p>` : ""}
    </div>` : "";
  const rel = newest("release");
  const test = newest("pr");
  const gen = validDate(manifest.generated_at);
  document.getElementById("latest").innerHTML = [
    item(`Latest release · ${rel?.channel || ""}`, rel, rel?.label),
    item("Latest test build", test, test && `${MANIFEST_OWNER}#${test.number} ${test.title || ""}`),
    gen ? `<div class="latest-item"><span class="what">Update list changed</span>
      <span class="date">${esc(colFmt.format(gen))}</span> <span class="rel">${esc(relative(gen))}</span></div>` : "",
  ].join("");
}

function renderRecent(channels) {
  const all = CHANNELS.flatMap((c) => channels[c].map((e) => ({ e, c })))
    .filter(({ e }) => e.built_at)
    .sort((a, b) => Date.parse(b.e.built_at) - Date.parse(a.e.built_at))
    .slice(0, RECENT_COUNT);
  document.getElementById("recent").innerHTML = all.map(({ e, c }) => `<li><a href="#${esc(anchor(e))}">
      <span class="r-name">${esc(e.kind === "pr" ? `${MANIFEST_OWNER}#${e.number} ${e.title || ""}` : e.label)}</span>
      <span class="r-age">${esc(relative(new Date(e.built_at)))}</span>
      <span class="r-meta">${esc(KIND_NAMES[e.kind] || e.kind)} · ${c}${e.source_sha ? ` · ${esc(e.source_sha.slice(0, 7))}` : ""}</span>
    </a></li>`).join("");
}

// --- PR data (data/prs.json) ---------------------------------------------------
// A timer on the server writes the file every 15 minutes from a git mirror and
// the GitHub API (pifinder-prs.py in mrosseel/nixos-config). The browser cannot
// ask git which commits a branch holds, and the API limit is too low for it.

const PRS_URL = "data/prs.json";
const EDGE_ORDER = { base: 0, contains: 1, text: 2 };

function prHref(k) {
  const [repo, n] = k.split("#");
  return `https://github.com/${repo}/pull/${n}`;
}

// "mrosseel/PiFinder" -> "mrosseel"
function repoOwner(repo) {
  return String(repo || "").split("/")[0];
}

// "brickbots/PiFinder#379" -> "brickbots#379"
function prShort(k) {
  return k.replace("/PiFinder", "");
}

function prLink(k) {
  return `<a class="pr-key" href="${esc(prHref(k))}">${esc(prShort(k))}</a>`;
}

// An edge of a twin names the twin.
function edgeText(e) {
  const text = edgeKindText(e);
  return e.by ? `${text} (from ${prShort(e.by)})` : text;
}

function edgeKindText(e) {
  if (e.kind === "base") return `merges into the branch of ${prShort(e.to)}`;
  if (e.kind === "contains") {
    return e.behind
      ? `holds the commits of ${prShort(e.to)} (${e.behind} behind)`
      : `holds the commits of ${prShort(e.to)}`;
  }
  return `the description says: “${e.note}”`;
}

const RUN_URL = `https://github.com/${MANIFEST_REPO}/actions/runs/`;

// The build pill of a brickbots PR. It links to the failed or running build,
// else to the build in the update list.
function buildState(k, pr, builds) {
  const st = nodeState(pr, builds);
  if (!BUILD_STATES.has(st)) return "";
  const b = builds.get(pr.number);
  const href = pr.ci && (st !== "built" || !b) ? RUN_URL + pr.ci.run : `#${anchor(b)}`;
  return `<a class="pill ${PILL_CLASS[st]}" href="${esc(href)}" title="${esc(stateTitle(st, pr))}">${STATE_TEXT[st]}</a>`;
}

// The docs preview of a testable brickbots PR. The server builds the Sphinx
// docs of the head commit (pr.docs in data/prs.json). A failed build keeps the
// docs of an older commit.
function docsPill(pr) {
  const d = pr.docs;
  if (!d) return "";
  const short = (sha) => sha.slice(0, 7);
  const failed = d.failed_sha === pr.head_sha
    ? `<span class="pill failed" title="${esc(`The docs build of ${short(d.failed_sha)} failed: ${d.error || ""}`)}">docs failed</span>`
    : "";
  if (!d.url) return failed;
  const title = d.sha === pr.head_sha
    ? `The docs of the newest commit (${short(d.sha)}), built ${shortDate(d.at)}.`
    : `The docs of an older commit (${short(d.sha)}). The newest commit has no docs yet.`;
  const cls = d.sha === pr.head_sha ? "open" : "old";
  return [failed, `<a class="pill ${cls}" href="${esc(d.url)}" title="${esc(title)}">docs</a>`].filter(Boolean).join(" ");
}

function prRow(k, pr, depth, via, also, builds) {
  const pills = [
    pr.draft ? `<span class="pill draft">draft</span>` : "",
    pr.labels.includes("testable") ? `<span class="pill">testable</span>` : "",
    buildState(k, pr, builds),
    docsPill(pr),
  ].join(" ");
  const counts = pr.ahead == null ? ""
    : `<span title="Commits that the base branch does not have">+${pr.ahead}</span>`
      + ` <span class="${pr.behind > 50 ? "behind" : ""}" title="Commits of the base branch that the PR does not have">−${pr.behind}</span>`;
  const notes = [
    via ? esc(edgeText(via)) : `into <code>${esc(pr.repo.split("/")[0])}:${esc(pr.base)}</code>`,
    ...also.map((e) => `also ${esc(edgeText(e))}`),
  ];
  return `<div class="pr-row${depth ? " child" : ""}" id="pr-${esc(slug(k))}">
    <span class="pr-name d${Math.min(depth, 5)}">
      ${prLink(k)} <span class="pr-title">${esc(pr.title)}</span>
      <span class="sub">${notes.join(" · ")} · by ${esc(pr.author || "unknown")}</span>
    </span>
    <span class="pr-pills">${pills}</span>
    <span class="pr-counts">${counts}</span>
    <span class="pr-date">${cell(pr.updated_at)}</span>
  </div>${forkText(pr)}${mergedText(pr)}${bodyBlock(pr)}`;
}

// Where the PR branched off, and how far its base branch moved since.
function forkText(pr) {
  if (!pr.fork_at) return "";
  const behind = pr.behind ? `, which has ${pr.behind} newer commits` : "";
  return `<p class="pr-fact">Branched off <code>${esc(pr.repo.split("/")[0])}:${esc(pr.base)}</code>
    on ${esc(shortDate(pr.fork_at))} (${esc(relative(new Date(pr.fork_at)))})${behind}.
    The PR has ${pr.ahead ?? "?"} commits of its own.</p>`;
}

// The main branches that already hold the work of the PR.
function mergedText(pr) {
  const m = pr.merged_in || [];
  if (!m.length) return "";
  const where = m.map((x) => `<code>${esc(x.branch)}</code>`).join(", ");
  const how = m.every((x) => x.how === "commit")
    ? "hold the newest commit of this PR"
    : `have the message of each commit of this PR (${m.find((x) => x.commits)?.commits} commits), so a squash merge or a cherry-pick took them`;
  return `<p class="pr-fact can-close">Can close: ${where} ${how}. Check, then close the PR.</p>`;
}

// The description of an open PR: the first line shows, a click shows all.
function bodyBlock(pr) {
  const body = (pr.body || "").replace(/\r/g, "").trim();
  if (!body) return "";
  // The first line of text: no heading, table or comment, and no list mark.
  const text = body
    .replace(/^\s*(#.*|\|.*|<!--.*|.*Generated with.*)$/gm, "")
    .replace(/^\s*([-*>]|\d+\.)\s+/gm, "");
  const first = cut(plainNotes(text).split("\n").find((l) => l.trim()) || "Description", 140);
  return `<details class="pr-body"><summary>${esc(first)}</summary><pre>${esc(body)}</pre></details>`;
}

// "3d", "5w", "4mo", "2y": the age of an update, short enough for a graph node.
function shortAge(iso) {
  const days = Math.max(0, (Date.now() - Date.parse(iso)) / 86400e3);
  if (days < 1) return `${Math.max(1, Math.round(days * 24))}h`;
  if (days < 14) return `${Math.round(days)}d`;
  if (days < 60) return `${Math.round(days / 7)}w`;
  if (days < 730) return `${Math.round(days / 30.4)}mo`;
  return `${Math.round(days / 365)}y`;
}

function cut(text, n) {
  return text.length > n ? `${text.slice(0, n - 1)}…` : text;
}

// The PR is "old" when it had no update for this many days.
const STALE_DAYS = 90;

function isStale(pr) {
  return Date.now() - Date.parse(pr.updated_at) > STALE_DAYS * 86400e3;
}

// The newest commit of a PR with a build must have its own build after this
// many hours. A running build shows as "building". prs.json is up to 15
// minutes old, so a new commit can show no run for a short time.
const BUILD_GRACE_HOURS = 1;

// The state of a node: the build of the PR, else draft or stale. pr.ci is the
// newest build run of the head commit (from data/prs.json).
function nodeState(pr, builds) {
  if (pr.merged_in?.length) return "canclose";
  const b = pr.repo === MANIFEST_REPO ? builds.get(pr.number) : null;
  const ci = pr.ci?.state;
  if (ci === "failed") return "failed";
  if (b && b.source_sha === pr.head_sha) return "built";
  if (ci === "running") return "building";
  // The update list on the page can be older than data/prs.json.
  if (ci === "passed") return "built";
  if (b) {
    const since = Date.parse(pr.head_at || pr.updated_at);
    return Date.now() - since < BUILD_GRACE_HOURS * 3600e3 ? "built" : "failed";
  }
  if (pr.draft) return "draft";
  return isStale(pr) ? "stale" : "plain";
}

const STATE_TEXT = {
  built: "built", failed: "build failed", building: "building", canclose: "can close",
  draft: "draft", stale: "", plain: "",
};
const BUILD_STATES = new Set(["built", "failed", "building"]);
const PILL_CLASS = { built: "open", failed: "failed", building: "building" };

// "build failed" has three causes. The title gives the cause.
function stateTitle(st, pr) {
  if (st === "building") return "The newest commit is building now.";
  if (st === "built") return "The update list has the newest commit, or will have it soon.";
  const older = pr.ci?.state === "failed" ? "" : " The update list has an older commit.";
  if (pr.ci?.state === "failed") return "The build of the newest commit failed.";
  if (pr.ci?.state === "cancelled") return `The build of the newest commit was cancelled.${older}`;
  return `The newest commit has no build after ${BUILD_GRACE_HOURS} hour.${older}`;
}

// The stacks as a tree: one column for each level, the base branch on the
// left. A PR is on the same line as its first child. One vertical line joins
// a PR to all its children. An edge from a second parent is a thin curve.
// A twin card sits under the card of its brickbots PR and shows one line.
const G = { branchW: 100, nodeW: 212, gap: 36, nodeH: 36, rowH: 44, groupGap: 16, twinH: 17, r: 6, monoW: 6.3 };

function stackGraph(stacks, open, parents, children, builds, order, twins) {
  const pos = {};
  const groups = new Map();
  for (const k of stacks) {
    const target = `${open[k].repo.split("/")[0]}:${open[k].base}`;
    if (!groups.has(target)) groups.set(target, []);
    groups.get(target).push(k);
  }
  const colX = (depth) => G.branchW + G.gap + depth * (G.nodeW + G.gap);
  const height = (k) => G.nodeH + (twins[k] || []).length * G.twinH;
  const kidsOf = {};
  let y = 0;
  let maxDepth = 0;
  const place = (k, depth) => {
    const top = y;
    pos[k] = { x: colX(depth), y };
    maxDepth = Math.max(maxDepth, depth);
    const kids = (children[k] || []).filter((c) => !pos[c]).sort(order);
    kidsOf[k] = kids;
    if (!kids.length) y += G.rowH;
    kids.forEach((c) => place(c, depth + 1));
    // The twin cards make the node taller.
    y = Math.max(y, top + height(k) + G.rowH - G.nodeH);
  };
  const branches = [];
  for (const [target, roots] of groups.entries()) {
    branches.push({ target, y, roots: [...roots].sort(order) });
    branches.at(-1).roots.forEach((k) => place(k, 0));
    y += G.groupGap;
  }

  const mid = (p) => p.y + G.nodeH / 2;
  const lines = [];
  // A vertical line in the middle of the gap, and a short line to each child.
  // The short line has the style of the edge kind.
  const tree = (x1, y1, kids, edgeOf) => {
    if (!kids.length) return;
    const tx = x1 + G.gap / 2;
    const last = Math.max(...kids.map((c) => mid(pos[c])));
    lines.push(`<path class="edge trunk" d="M${x1} ${y1} H${tx}${last > y1 ? ` V${last - G.r}` : ""}"/>`);
    for (const c of kids) {
      const cy = mid(pos[c]);
      const d = cy > y1
        ? `M${tx} ${cy - G.r} Q${tx} ${cy} ${tx + G.r} ${cy} H${pos[c].x}`
        : `M${tx} ${cy} H${pos[c].x}`;
      const e = edgeOf(c);
      lines.push(`<path class="edge ${e ? e.kind : "base"}" d="${d}">${e ? `<title>${esc(`${prShort(c)} ${edgeText(e)}`)}</title>` : ""}</path>`);
    }
  };
  for (const b of branches) tree(G.branchW, b.y + G.nodeH / 2, b.roots, () => null);
  for (const [k, kids] of Object.entries(kidsOf)) {
    tree(pos[k].x + G.nodeW, mid(pos[k]), kids, (c) => parents[c][0]);
  }
  for (const [k, es] of Object.entries(parents)) {
    if (!pos[k]) continue;
    for (const e of es.slice(1)) {
      const p = pos[e.to];
      if (!p) continue;
      const [x1, y1, x2, y2] = [p.x + G.nodeW, mid(p), pos[k].x, mid(pos[k])];
      lines.push(`<path class="edge ${e.kind} second" d="M${x1} ${y1} C${x1 + G.gap} ${y1}, ${x2 - G.gap} ${y2}, ${x2} ${y2}"><title>${esc(`${prShort(k)} ${edgeText(e)}`)}</title></path>`);
    }
  }

  const rightText = (pr, st) => [STATE_TEXT[st], shortAge(pr.updated_at)].filter(Boolean).join(" · ");
  // A node is a link to the PR on GitHub. The click also shows the PR under the graph.
  const link = (k, cls, inner) => `<a class="node ${cls}" data-k="${esc(k)}" href="${esc(prHref(k))}" target="_blank" rel="noopener">
      <title>${esc(prShort(k))} ${esc(open[k].title)}</title>${inner}</a>`;
  const nodes = Object.entries(pos).map(([k, p]) => {
    const pr = open[k];
    const st = nodeState(pr, builds);
    // Each twin card starts under the card above it, so only its last line shows.
    const twinCards = (twins[k] || []).map((t, i) => {
      const tst = nodeState(open[t], builds);
      const h = G.twinH + G.r;
      const right = rightText(open[t], tst);
      // The base branch gets the room that the key and the right text leave.
      const room = Math.floor((G.nodeW - 26) / G.monoW) - prShort(t).length - right.length - 7;
      return `<g transform="translate(0 ${G.nodeH - G.r + i * G.twinH})">${link(t, `twin st-${tst}`, `
        <rect x="5" width="${G.nodeW - 10}" height="${h}" rx="4"/>
        <text class="nk" x="13" y="${h - 5}">${esc(prShort(t))} <tspan class="ns">into ${esc(cut(open[t].base, Math.max(room, 4)))}</tspan></text>
        <text class="ns" x="${G.nodeW - 13}" y="${h - 5}" text-anchor="end">${esc(right)}</text>`)}</g>`;
    }).reverse();
    return `<g transform="translate(${p.x} ${p.y})">${twinCards.join("")}${link(k, `st-${st}`, `
      <rect width="${G.nodeW}" height="${G.nodeH}" rx="4"/>
      <text class="nk" x="8" y="14">${esc(prShort(k))}</text>
      <text class="ns" x="${G.nodeW - 8}" y="14" text-anchor="end">${esc(rightText(pr, st))}</text>
      <text class="nt" x="8" y="29">${esc(cut(pr.title, 31))}</text>`)}</g>`;
  });
  const branchNodes = branches.map((b) => `<g class="branch" transform="translate(0 ${b.y})">
      <rect width="${G.branchW}" height="${G.nodeH}" rx="4"/>
      <text x="${G.branchW / 2}" y="${G.nodeH / 2 + 4}" text-anchor="middle">${esc(b.target)}</text>
    </g>`);

  const w = colX(maxDepth) + G.nodeW + 2;
  const h = Math.max(y - G.groupGap, G.nodeH) + 2;
  return `<div class="graph-wrap"><svg class="graph" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="PR stacks">
    ${lines.join("")}${branchNodes.join("")}${nodes.join("")}
  </svg></div>`;
}

// The PRs that the text of a PR names with their repo: "brickbots#12",
// "mrosseel/PiFinder#12" or a pull request URL. A bare "#12" does not count,
// because it can mean either repo.
function namedPrs(pr) {
  const re = /github\.com\/(\w+)\/PiFinder\/pull\/(\d+)|\b(brickbots|mrosseel)(?:\/PiFinder)?#(\d+)/gi;
  const out = new Set();
  for (const m of (pr.body || "").matchAll(re)) out.add(`${(m[1] || m[3]).toLowerCase()}/PiFinder#${m[2] || m[4]}`);
  return out;
}

// The legend of the graph. Each sample is a small copy of a graph part.
function graphLegend() {
  const line = (kind, text) => `<span class="lg-item"><svg class="graph" width="26" height="10">
    <path class="edge ${kind}" d="M0 5 H26"/></svg>${text}</span>`;
  const card = (st, text) => `<span class="lg-item"><svg class="graph" width="26" height="16">
    <g class="node st-${st}"><rect x="1.5" y="1.5" width="23" height="13" rx="3"/></g></svg>${text}</span>`;
  const twin = `<span class="lg-item"><svg class="graph" width="26" height="22">
    <g class="node twin"><rect x="4" y="10" width="18" height="10.5" rx="3"/></g>
    <g class="node"><rect x="1.5" y="1.5" width="23" height="13" rx="3"/></g></svg>a mrosseel PR for the same work</span>`;
  return `<div class="legend">
    <p><b>Line to a PR</b>${line("base", "merges into the branch on the left")}${line("contains", "has the commits of the PR on the left")}${line("text", "names the PR on the left in its text")}</p>
    <p><b>Card</b>${card("built", "build is current")}${card("building", "building")}${card("failed", "build failed")}${card("canclose", "can close")}${card("draft", "draft")}${card("stale", `no update in ${STALE_DAYS} days`)}${twin}</p>
  </div>`;
}

function prChip(k, pr, builds, twins = []) {
  const st = nodeState(pr, builds);
  return `<button type="button" class="chip st-${st}" data-k="${esc(k)}" title="${esc(prShort(k))} ${esc(pr.title)}">
    <span class="ck">${esc(prShort(k))}</span>
    <span class="ct">${esc(cut(pr.title, 46))}</span>
    <span class="ca">${esc([STATE_TEXT[st], shortAge(pr.updated_at)].filter(Boolean).join(" · "))}</span>
    ${pr.behind > 50 ? `<span class="cb" title="Its base branch has ${pr.behind} newer commits">−${pr.behind}</span>` : ""}
    ${twins.map((t) => `<span class="ca" title="The same branch">+ ${esc(prShort(t))}</span>`).join("")}
  </button>`;
}

function renderPrs(data, channels) {
  const list = document.querySelector('[data-list="prs"]');
  if (!data) {
    list.replaceChildren(el(`<p class="empty">The PR data did not load. The server writes it every 15 minutes.</p>`));
    return;
  }
  const open = Object.fromEntries(Object.entries(data.prs).filter(([, pr]) => pr.state === "open"));
  document.querySelector('[data-count="prs"]').textContent = String(Object.keys(open).length);

  const builds = new Map();
  for (const c of CHANNELS) {
    for (const e of channels[c]) if (e.kind === "pr" && !builds.has(e.number)) builds.set(e.number, e);
  }

  // A fork PR is the twin of a brickbots PR when both come from the same
  // branch, or when the text of each PR names the other. A twin shows as one
  // line under the brickbots PR, and its edges go to that PR.
  const twinOf = {};
  const twins = {};
  const sameBranch = {};
  const headKey = (pr) => pr.head_ref && `${pr.head_repo}:${pr.head_ref}`;
  const byHead = new Map(Object.entries(open)
    .filter(([, pr]) => pr.repo === MANIFEST_REPO && headKey(pr)).map(([k, pr]) => [headKey(pr), k]));
  const named = Object.fromEntries(Object.entries(open).map(([k, pr]) => [k, namedPrs(pr)]));
  const forks = Object.keys(open).filter((k) => open[k].repo !== MANIFEST_REPO);
  for (const k of forks) {
    const p = byHead.get(headKey(open[k]));
    if (!p) continue;
    twinOf[k] = p;
    sameBranch[k] = true;
  }
  for (const k of forks) {
    if (twinOf[k]) continue;
    const p = [...named[k]].find((n) => open[n]?.repo === MANIFEST_REPO && named[n].has(k));
    if (p) twinOf[k] = p;
  }
  for (const [k, p] of Object.entries(twinOf)) (twins[p] ||= []).push(k);
  const lead = (k) => twinOf[k] || k;
  const nodes = Object.keys(open).filter((k) => !twinOf[k]);

  const parents = {};
  const children = {};
  for (const e of data.edges) {
    if (!open[e.from] || !open[e.to]) continue;
    const from = lead(e.from);
    const to = lead(e.to);
    if (from === to) continue;
    (parents[from] ||= []).push({ ...e, from, to, by: from === e.from ? undefined : e.from });
  }
  // A PR with more than one parent shows after the first: base, then contains
  // (up-to-date before behind), then text.
  for (const [k, es] of Object.entries(parents)) {
    es.sort((a, b) => (EDGE_ORDER[a.kind] - EDGE_ORDER[b.kind]) || ((a.behind || 0) - (b.behind || 0)));
    // A twin can bring a second edge to the same parent. Keep the first.
    parents[k] = es.filter((e, i) => es.findIndex((x) => x.to === e.to) === i);
    (children[es[0].to] ||= []).push(k);
  }
  const byUpdate = (a, b) => Date.parse(open[b].updated_at) - Date.parse(open[a].updated_at);
  // In the graph a PR with no children comes before a PR with children, so
  // the line from the parent stays short.
  const leavesFirst = (a, b) => (Number(!!children[a]) - Number(!!children[b])) || byUpdate(a, b);
  const roots = nodes.filter((k) => !parents[k]);
  const stacks = roots.filter((k) => children[k]).sort(byUpdate);
  const single = roots.filter((k) => !children[k]).sort(byUpdate);
  const canClose = nodes.filter((k) => open[k].merged_in?.length).sort(byUpdate);
  const loose = single.filter((k) => !open[k].merged_in?.length);
  // The loose PRs by target branch, the biggest group first.
  const targets = new Map();
  for (const k of loose) {
    const t = `${open[k].repo.split("/")[0]}:${open[k].base}`;
    if (!targets.has(t)) targets.set(t, []);
    targets.get(t).push(k);
  }
  const looseGroups = [...targets].sort((a, b) => b[1].length - a[1].length);
  const looseHtml = looseGroups.map(([t, ks]) => {
    const recent = ks.filter((k) => !isStale(open[k]));
    const stale = ks.filter((k) => isStale(open[k]));
    return `<div class="target"><h4 class="target-h">into <code>${esc(t)}</code> <span>${ks.length}</span></h4>
      <div class="chips">${recent.map((k) => prChip(k, open[k], builds, twins[k])).join("")}</div>
      ${stale.length ? `<details class="older"><summary>${stale.length} PRs with no update in ${STALE_DAYS} days</summary>
        <div class="chips">${stale.map((k) => prChip(k, open[k], builds, twins[k])).join("")}</div></details>` : ""}</div>`;
  }).join("");

  // Builds in the update list whose PR is closed or merged.
  const closed = [];
  for (const c of CHANNELS) {
    for (const e of channels[c]) {
      if (e.kind !== "pr") continue;
      const pr = data.prs[`${MANIFEST_REPO}#${e.number}`];
      if (pr && pr.state !== "open") closed.push({ e, pr });
    }
  }

  list.replaceChildren(el(`<div>
    <h3 class="group-h">Stacks <span>${stacks.length} stacks, ${nodes.length - single.length} PRs</span></h3>
    ${graphLegend()}
    ${stackGraph(stacks, open, parents, children, builds, leavesFirst, twins)}
    <div class="pr-detail" hidden></div>
    ${canClose.length ? `<h3 class="group-h">Can close <span>${canClose.length} PRs whose work is already on a main branch</span></h3>
      <div class="chips">${canClose.map((k) => prChip(k, open[k], builds, twins[k])).join("")}</div>` : ""}
    <h3 class="group-h">Other open PRs <span>${loose.length} PRs that no other PR depends on, by target branch</span></h3>
    ${looseHtml}
    ${closed.length ? `<h3 class="group-h">Builds of closed PRs <span>${closed.length} still in the update list</span></h3>
      <div class="chips">${closed.map(({ e, pr }) => `<a class="chip st-${pr.state}" href="#${esc(anchor(e))}" title="${esc(pr.title)}">
        <span class="ck">${MANIFEST_OWNER}#${e.number}</span><span class="ct">${esc(cut(pr.title, 46))}</span>
        <span class="ca">${esc(pr.state)} ${esc(shortAge(pr.merged_at || pr.closed_at))}</span></a>`).join("")}</div>` : ""}
  </div>`));

  // A click on a node or a chip shows the PR under the graph.
  const detail = list.querySelector(".pr-detail");
  const show = (k) => {
    list.querySelectorAll(".sel").forEach((n) => n.classList.remove("sel"));
    list.querySelectorAll(`[data-k="${CSS.escape(k)}"]`).forEach((n) => n.classList.add("sel"));
    const [via, ...also] = parents[k] || [];
    const kids = Object.entries(parents).filter(([, es]) => es.some((e) => e.to === k)).map(([c]) => c);
    detail.hidden = false;
    detail.innerHTML = prRow(k, open[k], 0, via, also, builds)
      + (twins[k] || []).map((t) => `<p class="sub-list">${sameBranch[t] ? "Same branch" : "Each text names the other"}: ${prLink(t)} ${esc(open[t].title)}
        · into <code>${esc(repoOwner(open[t].repo))}:${esc(open[t].base)}</code></p>`).join("")
      + (kids.length ? `<p class="sub-list">Dependent PRs: ${kids.map(prLink).join(", ")}</p>` : "");
    // Under the chips of the PR, or under the graph.
    const chip = list.querySelector(`.chip[data-k="${CSS.escape(k)}"]`);
    (chip ? chip.parentElement : list.querySelector(".graph-wrap")).after(detail);
  };
  list.onclick = (ev) => {
    const hit = ev.target.closest("[data-k]");
    if (hit && open[hit.dataset.k]) show(lead(hit.dataset.k));
  };
}

// The filters of the Releases tab: the gaps between branches and releases,
// and one "new in" filter for each release.
function releaseFilters(cols) {
  const byId = Object.fromEntries(cols.map((c) => [c.id, c]));
  const newest = (line) => cols.find((c) => c.kind === "release" && c.line === line);
  const lines = [...new Set(cols.filter((c) => c.kind === "release").map((c) => c.line))];
  const filters = [{ id: "all", label: "All PRs that not every column holds", test: () => true }];
  const nixos = byId["mrosseel/nixos"];
  const main = byId["brickbots/main"];
  const v3 = newest(lines[0]);
  const v2 = newest(lines[1]);
  if (nixos && v3) {
    filters.push({ id: "nixos-unreleased", label: `On nixos, not in ${v3.label}`, test: (s) => s.has(nixos.id) && !s.has(v3.id) });
  }
  if (main && v2) {
    filters.push({ id: "main-unreleased", label: `On main, not in ${v2.label}`, test: (s) => s.has(main.id) && !s.has(v2.id) });
  }
  if (main && nixos) {
    filters.push({ id: "main-not-nixos", label: "On main, not on nixos", test: (s) => s.has(main.id) && !s.has(nixos.id) });
    filters.push({ id: "nixos-not-main", label: "On nixos, not on main", test: (s) => s.has(nixos.id) && !s.has(main.id) });
  }
  cols.forEach((c, i) => {
    if (c.kind !== "release") return;
    const prev = cols.slice(i + 1).find((p) => p.kind === "release" && p.line === c.line);
    filters.push({
      id: `new-${c.id}`, col: c.id, prev, label: `New in ${c.label}${prev ? ` (since ${prev.label})` : ""}`,
      test: (s) => s.has(c.id) && !(prev && s.has(prev.id)),
    });
  });
  return filters;
}

function colLabel(c) {
  return c.kind === "branch" ? c.label : c.label.replace(/^v/, "").replace(/-beta$/, "β");
}

function renderReleases(data) {
  const list = document.querySelector('[data-list="releases"]');
  if (!data) {
    list.replaceChildren(el(`<p class="empty">The PR data did not load. The server writes it every 15 minutes.</p>`));
    return;
  }
  const cols = data.columns;
  const rows = Object.entries(data.placement)
    .map(([k, hits]) => ({ k, pr: data.prs[k], set: new Set(hits) }))
    .filter((r) => r.pr)
    .sort((a, b) => Date.parse(b.pr.merged_at) - Date.parse(a.pr.merged_at));
  const filters = releaseFilters(cols);
  const select = document.getElementById("rel-filter");
  const find = document.getElementById("rel-find");
  select.innerHTML = filters.map((f) => `<option value="${esc(f.id)}">${esc(f.label)}</option>`).join("");
  const counts = Object.fromEntries(filters.map((f) => [f.id, rows.filter((r) => f.test(r.set)).length]));

  // The summary: the gaps as numbers, and each release line from old to new
  // with the number of PRs that each release added.
  const gaps = filters.filter((f) => !f.col && f.id !== "all");
  const lines = [...new Set(cols.filter((c) => c.kind === "release").map((c) => c.line))];
  const summary = document.getElementById("rel-summary");
  summary.innerHTML = `<div class="gaps">${gaps.map((f) => `<button type="button" class="gap" data-f="${esc(f.id)}">
      <span class="gn${counts[f.id] ? "" : " zero"}">${counts[f.id]}</span><span class="gl">${esc(f.label)}</span></button>`).join("")}</div>
    ${lines.map((line) => `<div class="line"><span class="line-name">${esc(line)}</span>${cols
      .filter((c) => c.kind === "release" && c.line === line).reverse()
      .map((c) => `<button type="button" class="step" data-f="new-${esc(c.id)}" title="${esc(c.label)}, ${esc(shortDate(c.date))}">
        <span class="sl">${esc(colLabel(c))}</span>${filters.find((f) => f.col === c.id).prev
          ? `<span class="sn">+${counts[`new-${c.id}`]}</span>` : ""}</button>`)
      .join(`<span class="arrow">›</span>`)}</div>`).join("")}`;
  summary.onclick = (ev) => {
    const b = ev.target.closest("[data-f]");
    if (!b) return;
    select.value = b.dataset.f;
    draw();
  };
  // Start with the first gap that has PRs.
  select.value = (gaps.find((f) => counts[f.id]) || filters[0]).id;

  // Group headers: the branches, then one group per major version.
  const groups = [];
  for (const c of cols) {
    const name = c.kind === "branch" ? "Branches" : `${c.line} releases`;
    if (groups.at(-1)?.name === name) groups.at(-1).n += 1;
    else groups.push({ name, n: 1 });
  }

  const draw = () => {
    const f = filters.find((x) => x.id === select.value) || filters[0];
    summary.querySelectorAll("[data-f]").forEach((b) => b.classList.toggle("on", b.dataset.f === f.id));
    const q = find.value.trim().toLowerCase();
    const shown = rows.filter((r) => f.test(r.set)
      && (!q || r.pr.title.toLowerCase().includes(q) || prShort(r.k).includes(q) || `#${r.pr.number}` === q || String(r.pr.number) === q));
    document.getElementById("rel-count").textContent = `${shown.length} of ${rows.length} PRs`;
    const th = cols.map((c) => `<th class="col${c.id === f.col ? " hl" : ""}${c.kind === "release" ? " rel-col" : ""}"
      data-col="${esc(c.id)}" title="${esc(c.label)} · ${esc(c.sha.slice(0, 7))} · ${esc(shortDate(c.date))}">${esc(colLabel(c))}</th>`).join("");
    list.replaceChildren(el(`<div class="matrix-wrap"><table class="matrix">
      <thead>
        <tr><th></th><th></th>${groups.map((g) => `<th class="grp" colspan="${g.n}">${esc(g.name)}</th>`).join("")}</tr>
        <tr><th class="pr-col">Pull request</th><th class="pr-col">Merged</th>${th}</tr>
      </thead>
      <tbody>${shown.map((r) => `<tr>
        <td class="pr-col"><div class="one-line" title="${esc(r.pr.title)}">${prLink(r.k)} <span class="pr-title">${esc(r.pr.title)}</span></div></td>
        <td class="when">${esc(shortDate(r.pr.merged_at))}</td>
        ${cols.map((c) => `<td class="${r.set.has(c.id) ? "in" : ""}${c.id === f.col ? " hl" : ""}">${r.set.has(c.id) ? "●" : ""}</td>`).join("")}
      </tr>`).join("")}</tbody>
    </table></div>`));
    if (!shown.length) list.append(el(`<p class="empty">No PRs match.</p>`));
  };

  select.onchange = draw;
  find.oninput = draw;
  list.onclick = (ev) => {
    const th = ev.target.closest("th.rel-col");
    if (!th) return;
    const id = `new-${th.dataset.col}`;
    select.value = select.value === id ? "all" : id;
    draw();
  };
  draw();
}

async function loadPrs(channels) {
  let data = null;
  try {
    // A small file that changes every 15 minutes: always ask the server.
    const res = await fetch(PRS_URL, { cache: "no-cache" });
    if (res.ok) data = await res.json();
  } catch {
    // The tabs say that the data is missing.
  }
  const age = data ? `The data is from ${when(data.generated_at)}.` : "";
  document.querySelectorAll(".data-age").forEach((s) => { s.innerHTML = age; });
  renderPrs(data, channels);
  renderReleases(data);
  markBuildRows(data, channels);
}

// A pill on each PR build row whose newest commit failed, is building, or has
// no build: the row itself shows an older commit.
function markBuildRows(data, channels) {
  if (!data) return;
  const builds = new Map();
  for (const c of CHANNELS) {
    for (const e of channels[c]) if (e.kind === "pr" && !builds.has(e.number)) builds.set(e.number, e);
  }
  for (const [n, e] of builds) {
    const pr = data.prs[`${MANIFEST_REPO}#${n}`];
    const row = document.getElementById(anchor(e));
    if (!pr || pr.state !== "open" || !row) continue;
    // The docs of the PR, in the right column of the row and in its details.
    const docs = docsPill(pr);
    if (docs) {
      row.querySelector(".c-img")?.replaceChildren(el(`<span class="row-docs">${docs}</span>`));
      row.querySelector("dl.meta")?.append(el(`<dt>Docs</dt>`), el(`<dd>${docs}</dd>`));
    }
    const st = nodeState(pr, builds);
    if (st === "built") continue;
    row.querySelector(".pill-ci")?.remove();
    const pill = el(`<span class="pill-ci">${buildState(`${MANIFEST_REPO}#${n}`, pr, builds)}</span>`);
    row.querySelector(".c-name .sub")?.after(pill);
  }
}

// --- Tabs ----------------------------------------------------------------------

let defaultTab = "beta";

function showTab(name) {
  screen.showChannel(name);
  document.querySelectorAll(".tabs [data-tab]").forEach((a) => {
    a.setAttribute("aria-selected", String(a.dataset.tab === name));
  });
  document.querySelectorAll(".panel").forEach((p) => { p.hidden = p.dataset.panel !== name; });
}

// Open the row of a build in its tab, and scroll to it when asked.
function revealRow(id, scroll) {
  const row = document.getElementById(id);
  if (!row?.classList.contains("row")) return false;
  showTab(row.dataset.tab);
  document.querySelectorAll(".row.mark").forEach((r) => r.classList.remove("mark"));
  row.classList.add("mark");
  row.open = true;
  if (scroll) row.scrollIntoView({ block: scroll });
  return true;
}

// Scroll so the tab bar locks at the top and the panel starts under it.
function scrollToTabs() {
  const top = document.querySelector(".console").getBoundingClientRect().bottom + window.scrollY;
  window.scrollTo({ top, behavior: "smooth" });
}

function setupTabs() {
  document.querySelectorAll(".tabs [data-tab]").forEach((a) => a.addEventListener("click", (ev) => {
    ev.preventDefault();
    history.pushState(null, "", `#${a.dataset.tab}`);
    showTab(a.dataset.tab);
    scrollToTabs();
  }));
}

function route() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (TABS.includes(id)) {
    showTab(id);
  } else if (!id || !revealRow(id, "start")) {
    showTab(defaultTab);
  }
}

// --- The PiFinder screen ---------------------------------------------------------
// A copy of the browse, confirm and notes views of PiFinder/ui/software.py on the
// rev 4 panel: 176 x 176, title bar 20 px, base font 12 px, bold font 14 px.

const SCR = { w: 176, h: 176, title: 20, row: 14, chars: 24 };
const FONT_BASE = '12px "Roboto Mono", monospace';
const FONT_BOLD = 'bold 14px "Roboto Mono", monospace';
const ARROW = "›";

function deviceAge(iso) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

function screenRow(e) {
  if (e.kind === "pr" && e.number) return [`${e.number} `, e.title || e.label];
  if (e.kind === "trunk") return ["• ", e.source_ref || e.label];
  return ["", e.label];
}

function plainNotes(notes) {
  return notes
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\r/g, "");
}

function wrap(text, width) {
  const lines = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if (line.length + 1 + word.length <= width) line += ` ${word}`;
      else { lines.push(line); line = word; }
      while (line.length > width) { lines.push(line.slice(0, width)); line = line.slice(width); }
    }
    lines.push(line);
  }
  return lines;
}

const screen = {
  g: null,
  channels: { stable: [], beta: [], unstable: [] },
  phase: "browse",
  focus: "channel",
  ci: 0,
  li: 0,
  off: 0,
  selected: null,
  options: [],
  oi: 0,
  lines: [],
  loff: 0,
  checking: false,
  onSelect: null,
  onChannel: null,
  onRefresh: null,

  entries() { return this.channels[CHANNELS[this.ci]] || []; },

  text(str, x, y, font, v) {
    this.g.font = font;
    this.g.fillStyle = `rgb(${v},0,0)`;
    this.g.fillText(str, x, y);
  },

  // Split text into lines that fit width pixels in font. The PiFinder cuts or scrolls
  // a long row; the web copy wraps it, because here a row can take more room.
  wrapPx(text, font, width, max = Infinity) {
    this.g.font = font;
    const lines = [];
    let line = "";
    for (const word of String(text).split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (this.g.measureText(next).width <= width) { line = next; continue; }
      if (line) lines.push(line);
      line = word;
      while (this.g.measureText(line).width > width) {
        let n = line.length - 1;
        while (n > 1 && this.g.measureText(line.slice(0, n)).width > width) n -= 1;
        lines.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    if (line) lines.push(line);
    if (lines.length > max) {
      lines.length = max;
      lines[max - 1] = `${lines[max - 1].replace(/.$/, "")}…`;
    }
    return lines;
  },

  // The lines of one list row. The selected row is bold and has a detail line.
  rowLayout(e, focused) {
    const [prefix, text] = screenRow(e);
    const width = SCR.w - 13;
    if (!focused) {
      const trunk = e.kind === "trunk";
      const font = trunk ? FONT_BOLD : FONT_BASE;
      const lines = this.wrapPx(prefix + text, font, width, 3);
      return { lines, font, v: trunk ? 192 : 128, lineH: SCR.row, detail: [], h: lines.length * SCR.row };
    }
    const lines = this.wrapPx(prefix + text, FONT_BOLD, width, 6);
    const info = e.available === false
      ? "not available"
      : [e.built_at && `built ${deviceAge(e.built_at)}`, e.source_sha?.slice(0, 7)].filter(Boolean).join(" · ");
    const detail = info ? this.wrapPx(info, FONT_BASE, width, 2) : [];
    return { lines, font: FONT_BOLD, v: 255, lineH: 15, detail, h: lines.length * 15 + detail.length * SCR.row };
  },

  separator(y) {
    this.g.fillStyle = "rgb(64,0,0)";
    this.g.fillRect(0, y, SCR.w, 1);
  },

  titlebar(title) {
    this.g.fillStyle = "rgb(64,0,0)";
    this.g.fillRect(0, 0, SCR.w, SCR.title);
    this.text(title, 6, 2, FONT_BOLD, 0);
  },

  // Click areas of the last frame, in screen pixels: { y0, y1, act, i }.
  hits: [],

  hit(y0, y1, act, i) { this.hits.push({ y0, y1, act, i }); },

  draw() {
    this.hits = [];
    const g = this.g;
    g.fillStyle = "#000";
    g.fillRect(0, 0, SCR.w, SCR.h);
    g.textBaseline = "top";
    if (this.phase === "notes") return this.drawNotes();
    this.titlebar("SOFTWARE");
    if (this.phase === "confirm") return this.drawConfirm();
    if (this.phase === "message") return this.drawMessage();
    return this.drawBrowse();
  },

  drawBrowse() {
    let y = SCR.title + 3;
    const name = CHANNELS[this.ci];
    const label = name[0].toUpperCase() + name.slice(1);
    this.hit(SCR.title, y + 17, "channel");
    if (this.focus === "channel") {
      this.text(ARROW, 0, y, FONT_BOLD, 255);
      this.text(label, 12, y, FONT_BOLD, 255);
    } else {
      this.text(label, 12, y, FONT_BASE, 128);
    }
    y += 17;
    this.separator(y);
    y += 4;

    const entries = this.entries();
    const bottom = this.checking ? SCR.h - SCR.row - 2 : SCR.h;
    if (!entries.length) {
      this.text("No versions", 12, y + 12, FONT_BASE, 128);
      this.text("available", 12, y + 26, FONT_BASE, 128);
    }
    // Rows have different heights, so the scroll offset follows the selected row here.
    const focused = this.focus === "list";
    const rows = entries.map((e, i) => this.rowLayout(e, focused && i === this.li));
    if (focused) {
      if (this.li < this.off) this.off = this.li;
      const height = (from) => rows.slice(from, this.li + 1).reduce((n, r) => n + r.h, 0);
      while (this.off < this.li && height(this.off) > bottom - y) this.off += 1;
    }
    for (let i = this.off; i < entries.length; i++) {
      const r = rows[i];
      if (y + r.lineH > bottom) break;
      this.hit(y, y + r.h, "row", i);
      if (focused && i === this.li) this.text(ARROW, 0, y, FONT_BOLD, 255);
      for (const line of r.lines) {
        this.text(line, 12, y, r.font, r.v);
        y += r.lineH;
      }
      for (const line of r.detail) {
        this.text(line, 12, y, FONT_BASE, 255);
        y += SCR.row;
      }
    }
    if (this.checking) this.text("Checking…", 12, SCR.h - SCR.row, FONT_BASE, 128);
  },

  drawConfirm() {
    const e = this.selected;
    let y = SCR.title + 3;
    this.text("Update to:", 0, y, FONT_BASE, 128);
    y += 16;
    for (const line of this.wrapPx(e.version || e.label, FONT_BOLD, SCR.w, 2)) {
      this.text(line, 0, y, FONT_BOLD, 255);
      y += 15;
    }
    for (const line of this.wrapPx(e.title || e.label, FONT_BASE, SCR.w, 3)) {
      this.text(line, 0, y, FONT_BASE, 128);
      y += SCR.row;
    }
    y += 2;
    if (e.built_at) {
      this.text(`built ${deviceAge(e.built_at)}`, 0, y, FONT_BASE, 128);
      y += 14;
    }
    this.separator(y);
    y += 5;
    this.options.forEach((opt, i) => {
      const yy = y + i * SCR.row;
      this.hit(yy, yy + SCR.row, "option", i);
      if (i === this.oi) {
        this.text(ARROW, 0, yy, FONT_BOLD, 255);
        this.text(opt, 12, yy, FONT_BOLD, 255);
      } else {
        this.text(opt, 12, yy, FONT_BASE, 128);
      }
    });
  },

  drawNotes() {
    this.titlebar("NOTES");
    const rows = Math.floor((SCR.h - SCR.title - 4) / SCR.row);
    this.lines.slice(this.loff, this.loff + rows).forEach((line, i) => {
      this.text(line, 2, SCR.title + 3 + i * SCR.row, FONT_BASE, 255);
    });
    if (this.lines.length > rows) {
      const bar = Math.max(8, ((SCR.h - SCR.title) * rows) / this.lines.length);
      const top = SCR.title + ((SCR.h - SCR.title - bar) * this.loff) / Math.max(1, this.lines.length - rows);
      this.g.fillStyle = "rgb(96,0,0)";
      this.g.fillRect(SCR.w - 2, top, 2, bar);
    }
  },

  drawMessage() {
    const lines = ["This is a web page.", "", "Install the build", "on your PiFinder:", "Tools > Software Upd", "", "◀ back"];
    lines.forEach((line, i) => this.text(line, 4, SCR.title + 14 + i * SCR.row, FONT_BASE, i === lines.length - 1 ? 128 : 255));
  },

  key(name) {
    const entries = this.entries();
    if (this.phase === "browse") {
      if (name === "up" && this.focus === "list") {
        if (this.li === 0) this.focus = "channel";
        else { this.li -= 1; if (this.li < this.off) this.off = this.li; }
      } else if (name === "down") {
        if (this.focus === "channel" && entries.length) { this.focus = "list"; this.li = 0; this.off = 0; }
        else if (this.focus === "list" && this.li < entries.length - 1) this.li += 1;
      } else if (name === "left" && this.focus === "list") {
        // The PiFinder leaves the menu here. The web copy goes back to the channel line.
        this.focus = "channel";
      } else if (name === "right" || name === "left") {
        if (this.focus === "channel") {
          const step = name === "right" ? 1 : CHANNELS.length - 1;
          this.ci = (this.ci + step) % CHANNELS.length;
          this.li = 0;
          this.off = 0;
          this.onChannel?.(CHANNELS[this.ci]);
        }
        else if (entries.length) {
          this.selected = entries[this.li];
          this.options = [...(this.selected.available === false ? [] : ["Install"]), ...(this.selected.notes ? ["Notes"] : []), "Cancel"];
          this.oi = 0;
          this.phase = "confirm";
          this.onSelect?.(this.selected);
        }
      } else if (name === "square" && !this.checking) {
        this.checking = true;
        Promise.resolve(this.onRefresh?.()).finally(() => {
          this.checking = false;
          this.paint();
        });
      }
    } else if (this.phase === "confirm") {
      if (name === "up" && this.oi > 0) this.oi -= 1;
      else if (name === "down" && this.oi < this.options.length - 1) this.oi += 1;
      else if (name === "left") this.phase = "browse";
      else if (name === "right") {
        const opt = this.options[this.oi];
        if (opt === "Install") this.phase = "message";
        else if (opt === "Notes") {
          this.lines = wrap(plainNotes(this.selected.notes), SCR.chars);
          this.loff = 0;
          this.phase = "notes";
        } else this.phase = "browse";
      }
    } else if (this.phase === "notes") {
      const rows = Math.floor((SCR.h - SCR.title - 4) / SCR.row);
      if (name === "up") this.loff = Math.max(0, this.loff - 1);
      else if (name === "down") this.loff = Math.min(Math.max(0, this.lines.length - rows), this.loff + 1);
      else if (name === "left") this.phase = "confirm";
    } else if (this.phase === "message") {
      if (name === "left" || name === "right") this.phase = "confirm";
    }
  },

  // A tab click moves the screen to the same channel.
  showChannel(name) {
    const i = CHANNELS.indexOf(name);
    if (i < 0 || i === this.ci || this.phase !== "browse") return;
    this.ci = i;
    this.focus = "channel";
    this.li = 0;
    this.off = 0;
    this.paint();
  },

  // A click or tap at screen row y: the first click selects, a second click on the same row opens it.
  click(y) {
    if (y < SCR.title) return this.key("left");
    if (this.phase === "notes") {
      const rows = Math.floor((SCR.h - SCR.title - 4) / SCR.row);
      for (let n = 0; n < rows - 1; n++) this.key(y < (SCR.h + SCR.title) / 2 ? "up" : "down");
      return undefined;
    }
    if (this.phase === "message") return this.key("left");
    const h = this.hits.find((a) => y >= a.y0 && y < a.y1);
    if (!h) return undefined;
    if (h.act === "channel") {
      if (this.focus === "channel") return this.key("right");
      this.focus = "channel";
    } else if (h.act === "row") {
      if (this.focus === "list" && this.li === h.i) return this.key("right");
      this.focus = "list";
      this.li = h.i;
    } else if (h.act === "option") {
      if (this.oi === h.i) return this.key("right");
      this.oi = h.i;
    }
    return undefined;
  },

  setChannels(channels) {
    this.channels = channels;
    if (this.li >= this.entries().length) { this.li = 0; this.off = 0; }
    this.paint();
  },

  // Set by startScreen() once the canvas is ready.
  paint() {},
};

async function startScreen() {
  const canvas = document.getElementById("oled");
  screen.g = canvas.getContext("2d");
  try {
    await Promise.all([document.fonts.load(FONT_BASE), document.fonts.load(FONT_BOLD)]);
  } catch {
    // The fallback monospace font is good enough.
  }
  // Draw only after a change, and each minute for the "built 5m ago" text.
  let pending = false;
  screen.paint = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      screen.draw();
    });
  };
  setInterval(screen.paint, 60000);
  screen.paint();

  const device = document.getElementById("device");
  const press = (name) => {
    screen.key(name);
    screen.paint();
  };
  for (const button of device.querySelectorAll(".keypad button")) {
    button.addEventListener("click", () => press(button.dataset.key));
  }
  canvas.addEventListener("click", (ev) => {
    device.focus({ preventScroll: true });
    screen.click((ev.offsetY / canvas.clientHeight) * SCR.h);
    screen.paint();
  });
  // The wheel moves the selection only while the screen has focus, so it does not take over page scrolling.
  let lastWheel = 0;
  canvas.addEventListener("wheel", (ev) => {
    if (document.activeElement !== device) return;
    ev.preventDefault();
    if (ev.timeStamp - lastWheel < 90 || Math.abs(ev.deltaY) < 1) return;
    lastWheel = ev.timeStamp;
    press(ev.deltaY > 0 ? "down" : "up");
  }, { passive: false });
  const keys = {
    ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
    Enter: "right", Escape: "left", Backspace: "left", s: "square", S: "square",
  };
  device.addEventListener("keydown", (ev) => {
    const name = keys[ev.key];
    if (!name || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    ev.preventDefault();
    press(name);
  });
}

// --- Night mode ----------------------------------------------------------------

function setupNight() {
  const button = document.getElementById("night");
  const apply = (on) => {
    document.documentElement.dataset.mode = on ? "night" : "";
    button.setAttribute("aria-pressed", String(on));
    document.querySelector('meta[name="theme-color"]').content = on ? "#000000" : "#0b0707";
  };
  let saved = false;
  try {
    saved = localStorage.getItem("mode") === "night";
  } catch {
    // Storage is blocked. Night mode then lasts until the page closes.
  }
  apply(saved);
  button.addEventListener("click", () => {
    const on = button.getAttribute("aria-pressed") !== "true";
    apply(on);
    try {
      localStorage.setItem("mode", on ? "night" : "day");
    } catch {
      // See above.
    }
  });
}

// --- Start ---------------------------------------------------------------------

function sortedChannels(manifest) {
  const raw = manifest.channels || {};
  return Object.fromEntries(CHANNELS.map((c) => [c, sortEntries((raw[c] || []).filter((e) => e && e.label))]));
}

async function load(fresh) {
  const status = document.getElementById("status");
  let manifest;
  try {
    manifest = await getJSON(MANIFEST_URL, null, fresh);
  } catch (err) {
    status.hidden = false;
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

  const channels = sortedChannels(manifest);
  screen.setChannels(channels);
  renderLatest(channels, manifest);
  renderRecent(channels);
  renderImages(releases.status === "fulfilled" ? releases.value : null);
  const manifestPrs = new Set();
  for (const name of CHANNELS) {
    channels[name].filter((e) => e.kind === "pr").forEach((e) => manifestPrs.add(e.number));
    renderChannel(name, channels[name], ctx);
  }
  renderPending(manifestPrs, ctx);
  loadPrs(channels);
  defaultTab = channels.stable.length ? "stable" : "beta";
  if (!fresh) {
    screen.ci = CHANNELS.indexOf(defaultTab);
    screen.paint();
  }

  const failed = [releases, prs].find((r) => r.status === "rejected");
  if (failed) {
    status.innerHTML = `Some notes are missing. ${apiErrorText(failed.reason)}`;
    status.classList.add("warn");
  } else {
    status.hidden = true;
  }
  const gen = when(manifest.generated_at);
  if (gen) document.getElementById("generated").innerHTML = `The update list changed last on ${gen}.`;
}

async function main() {
  setupNight();
  // The screen and the tabs follow each other. Neither scrolls the page.
  screen.onSelect = (entry) => {
    revealRow(anchor(entry), null);
    history.replaceState(null, "", `#${anchor(entry)}`);
  };
  screen.onChannel = (name) => {
    showTab(name);
    history.replaceState(null, "", `#${name}`);
  };
  screen.onRefresh = () => load(true);
  startScreen();
  setupTabs();
  window.addEventListener("hashchange", route);
  window.addEventListener("popstate", route);
  await load(false);
  route();
}

main();
