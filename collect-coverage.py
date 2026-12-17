#!/usr/bin/env python3
"""Write site/data/coverage.json from the coverage records of the CI runs.

Two workflows of mrosseel/PiFinder make a record for each run:

- ``coverage`` (artifact ``coverage-record``): the unit tests, the UI module
  tests, the integration tests and a fixed fuzzer run.
- ``ui-fuzz-nightly`` (artifact ``ui-fuzz-coverage``): the fuzz campaign.

The script gets the records with the ``gh`` command, which needs a GitHub
login. It keeps each record in ``.coverage-cache/``, so a run is downloaded
one time only. Records of the same commit become one entry. Only the newest
entry keeps the figures for each source file.

For that newest entry the script also gets the line by line report of
coverage.py (artifact ``coverage-html``) and puts it in
``site/data/coverage-html/``. The entry then has the page of each source file.

``deploy-coverage.sh`` runs this script and copies the data to the server.

Usage::

    ./collect-coverage.py
"""

import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

REPO = "mrosseel/PiFinder"
WORKFLOWS = {
    "coverage.yml": "coverage-record",
    "ui-fuzz-nightly.yml": "ui-fuzz-coverage",
}
ROOT = pathlib.Path(__file__).resolve().parent
CACHE = ROOT / ".coverage-cache"
OUTPUT = ROOT / "site" / "data" / "coverage.json"
HTML = ROOT / "site" / "data" / "coverage-html"
INLINE_SCRIPT = re.compile(r'<script type="text/javascript">(.*?)</script>', re.S)


def gh(*args: str) -> str:
    return subprocess.run(
        ["gh", *args], check=True, capture_output=True, text=True
    ).stdout


def runs(workflow: str) -> list:
    fields = "databaseId,headSha,headBranch,event,createdAt,conclusion"
    listed = gh(
        "run", "list", "-R", REPO, "--workflow", workflow,
        "--status", "completed", "--limit", "500", "--json", fields,
    )  # fmt: skip
    return json.loads(listed)


def record(run_id: int, artifact: str):
    """Returns the record of one run, or None when the run has no record."""
    cached = CACHE / f"{run_id}.json"
    if cached.exists():
        return json.loads(cached.read_text() or "null")
    with tempfile.TemporaryDirectory() as folder:
        result = subprocess.run(
            ["gh", "run", "download", str(run_id), "-R", REPO, "-n", artifact,
             "-D", folder],
            capture_output=True, text=True,
        )  # fmt: skip
        found = list(pathlib.Path(folder).rglob("coverage-record.json"))
        if result.returncode == 0 and found:
            shutil.copy(found[0], cached)
        else:
            # An empty file marks a run with no record.
            cached.write_text("")
    return json.loads(cached.read_text() or "null")


def move_inline_scripts(folder: pathlib.Path) -> None:
    """Puts the inline script of each page in a file next to the page.

    The security policy of the site refuses an inline script.
    """
    for page in folder.glob("*.html"):
        text = page.read_text()
        found = INLINE_SCRIPT.search(text)
        if not found:
            continue
        script = page.with_suffix(".js")
        script.write_text(found.group(1))
        tag = f'<script src="{script.name}"></script>'
        page.write_text(text[: found.start()] + tag + text[found.end() :])


def html_pages(run_id: int) -> dict:
    """Gets the line by line report of one run. Returns the page of each file."""
    marker = HTML / "run-id"
    if not (marker.exists() and marker.read_text() == str(run_id)):
        shutil.rmtree(HTML, ignore_errors=True)
        HTML.mkdir(parents=True)
        result = subprocess.run(
            ["gh", "run", "download", str(run_id), "-R", REPO, "-n",
             "coverage-html", "-D", str(HTML)],
            capture_output=True, text=True,
        )  # fmt: skip
        if result.returncode != 0:
            shutil.rmtree(HTML, ignore_errors=True)
            return {}
        move_inline_scripts(HTML)
        marker.write_text(str(run_id))
    status = json.loads((HTML / "status.json").read_text())
    return {
        page["index"]["file"]: page["index"]["url"]
        for page in status["files"].values()
    }


def main() -> None:
    CACHE.mkdir(exist_ok=True)
    entries: dict = {}
    for workflow, artifact in WORKFLOWS.items():
        for run in runs(workflow):
            data = record(run["databaseId"], artifact)
            if not data:
                continue
            entry = entries.setdefault(
                run["headSha"],
                {
                    "commit": run["headSha"],
                    "date": run["createdAt"],
                    "branch": run["headBranch"],
                    "event": run["event"],
                    "runs": {},
                    "sets": {},
                },
            )
            name = workflow.removesuffix(".yml")
            # The newest run of a workflow gives the figures of a commit.
            if name in entry["runs"] and entry["runs"][name] > run["databaseId"]:
                continue
            entry["runs"][name] = run["databaseId"]
            entry["date"] = min(entry["date"], run["createdAt"])
            entry["sets"].update(data["sets"])
            if "files" in data:
                files = entry.setdefault("files", {})
                for path, figures in data["files"].items():
                    item = files.setdefault(
                        path, {"lines": figures["lines"], "covered": {}}
                    )
                    item["covered"].update(figures["covered"])

    records = sorted(entries.values(), key=lambda entry: entry["date"])
    with_files = [entry for entry in records if "files" in entry]
    for entry in with_files[:-1]:
        del entry["files"]
    if with_files and "coverage" in with_files[-1]["runs"]:
        with_files[-1]["pages"] = html_pages(with_files[-1]["runs"]["coverage"])

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps({"repo": REPO, "records": records}) + "\n")
    print(f"{len(records)} records in {OUTPUT}", file=sys.stderr)


if __name__ == "__main__":
    main()
