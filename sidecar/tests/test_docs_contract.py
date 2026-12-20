from __future__ import annotations

import json
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
UI_FILES = [
    *sorted((REPO_ROOT / "desktop" / "src").rglob("*.svelte")),
    *sorted((REPO_ROOT / "desktop" / "src").rglob("*.css")),
    REPO_ROOT / "desktop" / "index.html",
    REPO_ROOT / "worker" / "src" / "oauth.ts",
]
BANNED_CHARS = ("\u2014", "\u2013", "\u00b7")


def test_agents_doc_keeps_six_focus_areas() -> None:
    text = (REPO_ROOT / "AGENTS.md").read_text(encoding="utf-8")
    for number in range(1, 7):
        assert re.search(rf"^## {number}\. ", text, flags=re.MULTILINE)


def test_design_doc_removes_ai_slop_markers() -> None:
    text = (REPO_ROOT / "DESIGN.md").read_text(encoding="utf-8")
    for char in BANNED_CHARS:
        assert char not in text
    assert "sparkle" in text.lower()
    assert "999px" in text
    assert "4px" in text


def test_ui_copy_and_styles_have_no_ai_slop_markers() -> None:
    for path in UI_FILES:
        text = path.read_text(encoding="utf-8")
        for char in BANNED_CHARS:
            assert char not in text, f"{path} contains {char!r}"
        assert "cloud-pill" not in text
        assert "mode-pill" not in text
        assert "dot-sep" not in text
        assert "median-dot" not in text
        for match in re.finditer(r"border-radius:\s*(\d+)px", text):
            assert int(match.group(1)) <= 4, f"{path} has round radius {match.group(0)}"


def test_branding_is_open_fmcg() -> None:
    tauri = json.loads(
        (REPO_ROOT / "desktop" / "src-tauri" / "tauri.conf.json").read_text(
            encoding="utf-8"
        )
    )
    assert tauri["productName"] == "Open FMCG"
    assert tauri["identifier"] == "id.openfmcg.desktop"
    assert tauri["app"]["windows"][0]["title"].startswith("Open FMCG:")
    worker_config = (REPO_ROOT / "worker" / "wrangler.jsonc").read_text(
        encoding="utf-8"
    )
    assert '"name": "open-fmcg"' in worker_config
    assert '"database_name": "open-fmcg"' in worker_config
    i18n = (REPO_ROOT / "desktop" / "src" / "lib" / "i18n.ts").read_text(
        encoding="utf-8"
    )
    assert "Open FMCG: Lensa Pasar" in i18n
    assert "Open FMCG: Market Lens" in i18n
    assert 'STORAGE_KEY = "open-fmcg.locale"' in i18n


def test_readme_and_english_docs_layout() -> None:
    readme = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
    assert "docs/assets/logo.svg" in readme
    assert "docs/README.md" in readme
    assert "## Cara membuka aplikasi" in readme
    assert "## Setup Cloudflare" in readme
    assert "## Setup BPS" in readme
    assert "> [!" in readme
    assert "docs/GUIDE.md" in readme
    assert "docs/DEVELOPMENT.md" in readme
    for char in BANNED_CHARS:
        assert char not in readme

    docs = REPO_ROOT / "docs"
    for name in (
        "README.md",
        "GUIDE.md",
        "DEVELOPMENT.md",
        "CLOUD.md",
        "DATA.md",
        "FEATURE.md",
    ):
        text = (docs / name).read_text(encoding="utf-8")
        assert text.strip()
        for char in BANNED_CHARS:
            assert char not in text, f"docs/{name} contains {char!r}"

    assert (docs / "assets" / "logo.svg").is_file()
    feature = (docs / "FEATURE.md").read_text(encoding="utf-8")
    assert feature.startswith("# Open FMCG Feature Map")
    assert "desktop/src/lib/Skeleton.svelte" in feature
    assert "open-fmcg-ingest financials" in feature
    assert (
        (docs / "README.md")
        .read_text(encoding="utf-8")
        .startswith("# Open FMCG documentation")
    )
