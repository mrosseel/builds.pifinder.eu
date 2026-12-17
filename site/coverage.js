// Coverage page. Reads data/coverage.json, which collect-coverage.py writes.
"use strict";

const DATA_URL = "data/coverage.json";
const PAGES_URL = "data/coverage-html/";
// The order gives each test set its colour and its place in each list.
const SETS = ["all", "unit", "ui-modules", "integration", "fuzz", "fuzz-nightly"];
const FILE_SETS = ["unit", "ui-modules", "integration", "fuzz"];
const TABS = ["trend", "files", "runs", "words"];

const state = { repo: "", records: [], branch: "", sort: { key: "missed", down: true } };

const $ = (id) => document.getElementById(id);
const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pct = (value) => (value == null ? "" : value.toFixed(1) + "%");
const ratio = (covered, lines) => (lines ? (100 * covered) / lines : 0);
const shortSha = (sha) => sha.slice(0, 7);
const commitUrl = (sha) => `https://github.com/${state.repo}/commit/${sha}`;
const runUrl = (id) => `https://github.com/${state.repo}/actions/runs/${id}`;
const key = (name) => `<span class="key s-${name}"></span>`;
// An SVG bar: the security policy of the site refuses a style attribute.
const bar = (value) =>
  `<svg class="track" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect width="${Math.max(0, Math.min(100, value)).toFixed(1)}" height="6"/></svg>`;

function when(iso) {
  return new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function shown() {
  return state.branch ? state.records.filter((r) => r.branch === state.branch) : state.records;
}

// --- Newest figures --------------------------------------------------------------

function delta(now, before) {
  if (before == null) return "";
  const change = now - before;
  if (Math.abs(change) < 0.05) return "=";
  return (change > 0 ? "+" : "−") + Math.abs(change).toFixed(1);
}

function renderNewest() {
  const records = shown();
  const newest = records[records.length - 1];
  if (!newest) {
    $("newest-meta").textContent = "No record.";
    $("newest").innerHTML = "";
    return;
  }
  $("newest-meta").innerHTML =
    `<a href="${commitUrl(newest.commit)}">${shortSha(newest.commit)}</a> on ${esc(newest.branch)}, ${esc(when(newest.date))}. ` +
    `The small figure is the change from the commit before.`;
  const tiles = SETS.filter((name) => newest.sets[name]).map((name) => {
    const figures = newest.sets[name];
    // The commit before that has this test set.
    const before = records.slice(0, -1).reverse().find((r) => r.sets[name]);
    const row = (what, value, old) =>
      `<div class="fig"><span class="what">${what}</span><span class="val">${pct(value)}</span>${bar(value)}` +
      `<span class="delta">${delta(value, old)}</span></div>`;
    return (
      `<div class="tile${name === "all" ? " total" : ""}"><h3>${key(name)}${esc(name)}</h3>` +
      row("all", figures.percent, before && before.sets[name].percent) +
      row("ui", figures.ui_percent, before && before.sets[name].ui_percent) +
      `<div class="counts">${figures.covered.toLocaleString()} of ${figures.lines.toLocaleString()} lines</div></div>`
    );
  });
  $("newest").innerHTML = `<div class="tiles">${tiles.join("")}</div>`;
}

// --- Trend -----------------------------------------------------------------------

const SVG = "http://www.w3.org/2000/svg";

function svgEl(name, attrs, text) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}

function renderChart(holder, field) {
  const records = shown();
  holder.textContent = "";
  if (!records.length) return;
  const width = Math.max(320, holder.clientWidth);
  const height = 300;
  const m = { left: 34, right: 118, top: 12, bottom: 24 };
  const plotW = width - m.left - m.right;
  const plotH = height - m.top - m.bottom;
  const x = (i) => m.left + (records.length === 1 ? plotW / 2 : (i * plotW) / (records.length - 1));
  const y = (value) => m.top + plotH * (1 - value / 100);
  const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, height, role: "img", "aria-label": "Line chart of the coverage percentage for each commit" });

  for (let tick = 0; tick <= 100; tick += 20) {
    svg.append(svgEl("line", { class: tick ? "grid" : "axis", x1: m.left, x2: m.left + plotW, y1: y(tick), y2: y(tick) }));
    svg.append(svgEl("text", { x: m.left - 6, y: y(tick) + 4, "text-anchor": "end" }, tick));
  }
  // The date of the first and the last commit.
  const day = (r) => new Date(r.date).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  svg.append(svgEl("text", { x: x(0), y: height - 7, "text-anchor": records.length === 1 ? "middle" : "start" }, day(records[0])));
  if (records.length > 1) {
    svg.append(svgEl("text", { x: x(records.length - 1), y: height - 7, "text-anchor": "end" }, day(records[records.length - 1])));
  }

  const cross = svgEl("line", { class: "cross", y1: m.top, y2: m.top + plotH, visibility: "hidden" });
  svg.append(cross);

  const ends = [];
  for (const name of [...SETS].reverse()) {
    const points = records.map((r, i) => (r.sets[name] ? [x(i), y(r.sets[name][field]), r.sets[name][field]] : null)).filter(Boolean);
    if (!points.length) continue;
    svg.append(svgEl("path", { class: `line s-${name}`, d: points.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("") }));
    // A commit count this low shows each point. A long series shows the line only.
    if (records.length <= 40) {
      for (const p of points) svg.append(svgEl("circle", { class: `dot s-${name}`, cx: p[0], cy: p[1], r: 4 }));
    }
    const last = points[points.length - 1];
    ends.push({ name, y: last[1], at: last[1], value: last[2] });
  }
  // The labels at the right end must not overlap.
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 13);
  const over = ends.length ? ends[ends.length - 1].y - (m.top + plotH + 4) : 0;
  if (over > 0) {
    ends[ends.length - 1].y -= over;
    for (let i = ends.length - 2; i >= 0; i--) ends[i].y = Math.min(ends[i].y, ends[i + 1].y - 13);
  }
  const labelX = m.left + plotW + 22;
  for (const end of ends) {
    svg.append(svgEl("line", { class: `line s-${end.name}`, x1: m.left + plotW + 6, x2: labelX - 4, y1: end.at, y2: end.y }));
    svg.append(svgEl("text", { class: "end", x: labelX, y: end.y + 4 }, `${end.name} ${end.value.toFixed(1)}`));
  }

  const hit = svgEl("rect", { x: m.left - 10, y: m.top, width: plotW + 20, height: plotH, fill: "transparent" });
  svg.append(hit);
  const tip = $("tip");
  hit.addEventListener("pointermove", (event) => {
    const box = svg.getBoundingClientRect();
    const px = ((event.clientX - box.left) * width) / box.width;
    const i = records.length === 1 ? 0 : Math.max(0, Math.min(records.length - 1, Math.round(((px - m.left) * (records.length - 1)) / plotW)));
    const r = records[i];
    cross.setAttribute("x1", x(i));
    cross.setAttribute("x2", x(i));
    cross.setAttribute("visibility", "visible");
    const rows = SETS.filter((name) => r.sets[name])
      .sort((a, b) => r.sets[b][field] - r.sets[a][field])
      .map((name) => `<div class="t-row">${key(name)}<span>${esc(name)}</span><b>${pct(r.sets[name][field])}</b></div>`);
    tip.innerHTML = `<div class="t-head">${shortSha(r.commit)} · ${esc(r.branch)}<br>${esc(when(r.date))}</div>${rows.join("")}`;
    tip.hidden = false;
    const tipBox = tip.getBoundingClientRect();
    const left = event.clientX + 14 + tipBox.width > window.innerWidth ? event.clientX - 14 - tipBox.width : event.clientX + 14;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${Math.max(4, Math.min(window.innerHeight - tipBox.height - 4, event.clientY + 12))}px`;
  });
  hit.addEventListener("pointerleave", () => {
    cross.setAttribute("visibility", "hidden");
    tip.hidden = true;
  });
  holder.append(svg);
}

function renderTrend() {
  const records = shown();
  const present = SETS.filter((name) => records.some((r) => r.sets[name]));
  $("legend").innerHTML = present.map((name) => `<span>${key(name)}${esc(name)}</span>`).join("");
  for (const holder of document.querySelectorAll(".plot")) renderChart(holder, holder.dataset.chart);
  document.querySelector('[data-count="trend"]').textContent = records.length;
}

// --- Files -----------------------------------------------------------------------

function fileRecord() {
  return [...state.records].reverse().find((r) => r.files);
}

const folderOf = (path) => path.slice(0, path.lastIndexOf("/"));

function fileRows(record) {
  const rows = Object.entries(record.files)
    .filter(([, f]) => f.lines > 0)
    .map(([path, f]) => ({ name: path, folder: folderOf(path), lines: f.lines, covered: f.covered }));
  if ($("files-rows").value === "file") return rows;
  const folders = new Map();
  for (const row of rows) {
    const sum = folders.get(row.folder) || { name: row.folder + "/", folder: row.folder, lines: 0, covered: {}, files: 0 };
    sum.lines += row.lines;
    sum.files += 1;
    for (const [name, n] of Object.entries(row.covered)) sum.covered[name] = (sum.covered[name] || 0) + n;
    folders.set(row.folder, sum);
  }
  return [...folders.values()];
}

function renderFiles() {
  const record = fileRecord();
  const table = $("files-table");
  if (!record) {
    table.innerHTML = "";
    $("files-meta").textContent = "No record has file figures yet.";
    document.querySelector('[data-count="files"]').textContent = "";
    return;
  }
  $("files-meta").innerHTML = `Commit <a href="${commitUrl(record.commit)}">${shortSha(record.commit)}</a> on ${esc(record.branch)}.`;
  const folder = $("files-folder").value;
  const find = $("files-find").value.trim().toLowerCase();
  const byFolder = $("files-rows").value === "folder";
  let rows = fileRows(record).map((row) => {
    const all = row.covered.all ?? Math.max(0, ...Object.values(row.covered));
    return { ...row, all: ratio(all, row.lines), missed: row.lines - all };
  });
  rows = rows.filter((row) => (!folder || row.folder === folder || row.folder.startsWith(folder + "/")) && (!find || row.name.toLowerCase().includes(find)));
  const { key: sortKey, down } = state.sort;
  const value = (row) => (sortKey === "name" ? row.name : sortKey in row ? row[sortKey] : ratio(row.covered[sortKey] || 0, row.lines));
  rows.sort((a, b) => {
    const [va, vb] = [value(a), value(b)];
    const order = typeof va === "string" ? va.localeCompare(vb) : va - vb;
    return (down ? -order : order) || a.name.localeCompare(b.name);
  });

  const head = [["name", byFolder ? "Folder" : "File"], ["lines", "Lines"], ["missed", "Not run"], ["all", "All sets"], [null, ""]]
    .concat(FILE_SETS.map((name) => [name, name]))
    .map(([k, label]) => (k ? `<th data-sort="${k}"${k === sortKey ? ` aria-sort="${down ? "descending" : "ascending"}"` : ""}>${esc(label)}${k === sortKey ? (down ? " ↓" : " ↑") : ""}</th>` : "<th></th>"))
    .join("");
  const body = rows
    .map((row) => {
      // The line by line page of coverage.py, when the data has it.
      const page = record.pages && record.pages[row.name];
      const href = page ? `${PAGES_URL}${esc(page)}` : `https://github.com/${state.repo}/blob/${record.commit}/python/${esc(row.name)}`;
      const link = byFolder ? esc(row.name) : `<a href="${href}">${esc(row.name)}</a>`;
      const sets = FILE_SETS.map((name) => {
        const p = ratio(row.covered[name] || 0, row.lines);
        return `<td class="${p ? "" : "zero"}">${p.toFixed(0)}%</td>`;
      }).join("");
      return (
        `<tr><td class="name" title="${esc(row.name)}">${link}</td><td>${row.lines.toLocaleString()}</td>` +
        `<td class="${row.missed ? "" : "zero"}">${row.missed.toLocaleString()}</td><td>${row.all.toFixed(1)}%</td><td class="barcell">${bar(row.all)}</td>${sets}</tr>`
      );
    })
    .join("");
  table.innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
  const lines = rows.reduce((sum, row) => sum + row.lines, 0);
  const missed = rows.reduce((sum, row) => sum + row.missed, 0);
  $("files-count").textContent = `${rows.length} rows, ${lines.toLocaleString()} lines, ${missed.toLocaleString()} not run (${pct(ratio(lines - missed, lines))} run)`;
  document.querySelector('[data-count="files"]').textContent = Object.keys(record.files).length;
}

function setupFiles() {
  const record = fileRecord();
  const folders = record ? [...new Set(Object.keys(record.files).map(folderOf))].sort() : [];
  $("files-folder").innerHTML = `<option value="">all</option>` + folders.map((f) => `<option>${esc(f)}</option>`).join("");
  for (const id of ["files-rows", "files-folder", "files-find"]) $(id).addEventListener("input", renderFiles);
  $("files-table").addEventListener("click", (event) => {
    const th = event.target.closest("th[data-sort]");
    if (!th) return;
    const sortKey = th.dataset.sort;
    state.sort = { key: sortKey, down: state.sort.key === sortKey ? !state.sort.down : sortKey !== "name" };
    renderFiles();
  });
}

// --- Runs ------------------------------------------------------------------------

function renderRuns() {
  const records = [...shown()].reverse();
  const head = ["Commit", "Date", "Branch", "Reports"].concat(SETS.flatMap((name) => [name, "ui"])).map((label) => `<th>${esc(label)}</th>`).join("");
  const body = records
    .map((r) => {
      const runs = Object.entries(r.runs).map(([name, id]) => `<a href="${runUrl(id)}">${esc(name)}</a>`).join(" ");
      const sets = SETS.map((name) => (r.sets[name] ? `<td>${pct(r.sets[name].percent)}</td><td>${pct(r.sets[name].ui_percent)}</td>` : `<td class="zero">·</td><td class="zero">·</td>`)).join("");
      return `<tr><td><a href="${commitUrl(r.commit)}">${shortSha(r.commit)}</a></td><td class="txt">${esc(when(r.date))}</td><td class="txt">${esc(r.branch)}</td><td class="txt">${runs}</td>${sets}</tr>`;
    })
    .join("");
  $("runs-table").innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
  document.querySelector('[data-count="runs"]').textContent = records.length;
}

// --- Tabs, night mode, start -----------------------------------------------------

function showTab() {
  const wanted = location.hash.slice(1);
  const tab = TABS.includes(wanted) ? wanted : TABS[0];
  for (const link of document.querySelectorAll("[data-tab]")) link.setAttribute("aria-selected", String(link.dataset.tab === tab));
  for (const panel of document.querySelectorAll("[data-panel]")) panel.hidden = panel.dataset.panel !== tab;
  // A hidden chart has no width, so draw the charts when their tab opens.
  if (tab === "trend") renderTrend();
}

function setupNight() {
  const button = $("night");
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

function renderAll() {
  renderNewest();
  renderRuns();
  renderFiles();
  showTab();
}

async function start() {
  setupNight();
  window.addEventListener("hashchange", showTab);
  try {
    const res = await fetch(DATA_URL, { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.repo = data.repo;
    state.records = data.records;
  } catch (error) {
    $("status").textContent = `The coverage data did not load (${error.message}).`;
    $("status").classList.add("error");
    $("newest-meta").textContent = "";
    return;
  }
  $("status").hidden = true;
  const branches = [...new Set(state.records.map((r) => r.branch))].sort();
  $("branch").innerHTML = `<option value="">all</option>` + branches.map((b) => `<option>${esc(b)}</option>`).join("");
  $("branch").addEventListener("input", () => {
    state.branch = $("branch").value;
    renderAll();
  });
  setupFiles();
  renderAll();
  let timer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(timer);
    timer = setTimeout(showTab, 150);
  });
}

start();
