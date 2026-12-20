# Open FMCG design system

Open FMCG is a market price ledger, not a card dashboard. Every workspace is one ruled sheet: black field, 1px rules, tabular numbers, and amber reserved for action and positive signal. Regions are separated by rules and alignment, never by floating boxes.

This file is the single source of truth for the interface. Read it before touching `desktop/src`, the OAuth pages, or user-facing copy.

## Direction: amber ledger

- Black is the paper, white is the data, amber is the signal. Gray is only for secondary metadata.
- Surfaces are flat and ruled. Do not wrap content in rounded cards, nested borders, or drop shadows.
- Amber marks primary actions, focus, active rules, positive values, and the forecast series. Do not flood large areas with amber.
- Orange marks negative values, warnings, stale cloud state, and errors. If something means down or broken, it is orange.
- One accent per screen. Lens identity never introduces a new hue: every lens uses the same amber accent, and lens context is carried by its letter, name, and data.
- Information density is deliberate. Show source, unit, frequency, and as-of date next to the value without adding decorative chips.

### Hard bans

Forbidden in `DESIGN.md`, UI code, OAuth pages, and user-facing copy:

- Em dash (U+2014) and en dash (U+2013). Use a colon, comma, hyphen, or parentheses.
- Sparkle icons and decorative emoji.
- Status dots, middle-dot separators (U+00B7), and bullet dots.
- Pill shapes and fully rounded controls (`border-radius: 999px`). The only exception is the loading spinner.
- Any radius above `4px`.
- Gradients, glassmorphism, `backdrop-filter: blur`, glows, and drop shadows.
- Entrance animations on cards, sections, charts, or page load. Motion answers user action or shows loading.

## Color

| Token | Value | Role |
| --- | --- | --- |
| `--ink` | `#000000` | App field and chart ground |
| `--surface` | `#0A0A0A` | Rail, inputs, hover wells, select rows |
| `--surface-2` | `#111111` | Tooltips, confirm bars, secondary wells |
| `--line` | `#262626` | Structural rules and default borders |
| `--line-soft` | `rgba(255, 255, 255, 0.10)` | Table row and definition-row separators |
| `--line-strong` | `#3D3D3D` | Input borders and hover borders |
| `--text` | `#FFFFFF` | Primary text and values |
| `--text-2` | `#D4D4D4` | Supporting copy |
| `--muted` | `#A3A3A3` | Metadata, units, axis labels, secondary labels |
| `--faint` | `#8A8A8A` | Hints and disabled text, never primary values |
| `--amber` | `#FFB000` | Primary action, focus, active rule, positive value, forecast |
| `--orange` | `#FF6B00` | Negative value, warning, stale state, error |
| `--amber-tint` | `rgba(255, 176, 0, 0.10)` | Active row tint and band fills |
| `--hover` | `rgba(255, 255, 255, 0.04)` | Row and control hover |

Rules:

- Do not introduce blue, green, purple, or pastel surfaces.
- Body text stays at `--text`; muted grays are for metadata, never for primary values.
- Sign and text carry direction. Amber and orange reinforce it; color is never the only signal.
- Contrast: body text is at least 4.5:1 on `--ink` and `--surface`. Do not render text below `11px`.

## Typography

```css
--display: "Bricolage Grotesque Variable", "Instrument Sans Variable", sans-serif;
--sans: "Instrument Sans Variable", ui-sans-serif, system-ui, sans-serif;
--mono: "IBM Plex Mono", ui-monospace, monospace;
```

Roles:

- `--display` is the editorial voice: brand name, page titles, series titles, and section titles only.
- `--sans` is the working voice: navigation, buttons, body copy, labels, and controls.
- `--mono` is the data voice: every number, quote, delta, date, unit, URL, code, table header, status tag, axis label, and compact metadata. Enable tabular numerals.

Scale:

| Element | Size | Weight | Line height | Family |
| --- | --- | --- | --- | --- |
| Quote value | `clamp(28px, 2.4vw, 34px)` | 500 | 1.05 | mono |
| Page title | `clamp(24px, 2.2vw, 30px)` | 600 | 1.1 | display |
| Series title | `clamp(22px, 2.1vw, 28px)` | 600 | 1.12 | display |
| Section title | `15px` | 600 | 1.2 | display |
| Body | `13.5px` | 400 | 1.45 | sans |
| Control | `12.5px` | 500 to 600 | 1.2 | sans |
| Data body | `12.5px` | 400 | 1.45 | mono |
| Metadata | `11px` | 400 | 1.4 | mono |

Rules:

- Use sentence case for headings, buttons, and labels. Short codes such as `A`, `B`, `C`, `ID`, `EN`, `q10`, `q50`, and `q90` stay as written.
- Do not add eyebrow labels above headings, italic emphasis inside headings, or all-caps paragraphs.
- Long titles wrap; do not truncate page, series, or lens names where the name is the primary identifier.

## Shape, spacing, and motion

Radius scale:

| Token | Value | Usage |
| --- | --- | --- |
| `--radius-none` | `0` | Panels, sheets, rows, tables, bars, chart bands |
| `--radius-control` | `2px` | Buttons, inputs, tags, tooltips |

No other radius values are allowed. `50%` is allowed only for the loading spinner.

Spacing scale: `4px`, `8px`, `12px`, `16px`, `24px`, `32px`. Sheet sections use `20px 24px` padding on desktop and `16px` below `900px`. Separate regions with 1px rules, not margins between cards.

Motion:

- Allowed: hover, focus, pressed, and loading feedback.
- Transitions are `120ms` on color, border-color, and background-color only.
- No entrance animation on cards, sheets, pages, or charts. Charts render their data immediately.
- Respect `prefers-reduced-motion: reduce`.

## Loading states

- Initial bootstrap keeps the top bar visible and fills the workspace with a ruled price skeleton that matches the loaded rail, sheet, chart, and lower panels.
- Demand, Cross-series, Settings, and the ECharts chart load as separate lazy chunks. Each wait uses its own ruled skeleton, never a blank screen.
- Skeleton blocks use flat `--surface-2` fill, 1px `--line` rules, and a subtle opacity pulse. No gradients, shimmer sweeps, shadows, pills, or entrance animations.
- Skeletons expose `role="status"` with a localized label and a visually hidden text equivalent.
- Lazy chunk failures show a centered error state with a retry button instead of leaving a permanent skeleton.
- Under `prefers-reduced-motion: reduce`, skeleton pulses stop and blocks remain at a static opacity.

## Shell and navigation

### Top bar

- Single flat `54px` strip with a bottom 1px `--line` rule. No filled amber tabs.
- Left: `F` monogram in amber on a black square with a 1px `--line` border, then `Open FMCG` in 18px display weight 700 and the subtitle in 11px mono `--muted`. Never abbreviate the brand with a slash.
- Middle: primary view links `Price`, `Demand`, `Cross-series`, and `Settings` in sentence case, sans 13px weight 500. The active view is white with a 2px amber underline on the bar's bottom edge; inactive links are `--muted` and turn white on hover.
- Right: `Data as of` label and date in mono 11px, a rectangular `ID` or `EN` language button showing the current locale, and a rectangular cloud status tag. The language button's accessible label states the target language, and the choice persists in `localStorage` under `open-fmcg.locale`.
- Cloud tag shows text (`online`, `offline`, `stale`, or not configured) plus a 1px border. Online uses amber text and border; offline, stale, and idle use orange; unconfigured uses `--muted`. No dot, glow, or fill.
- Do not repeat the view subtitle in the top bar. The page heading owns that copy.

### Narrow widths

- At `860px` and below the top bar becomes two rows: brand and status cluster first, view links second. Nothing overlaps and the page never scrolls horizontally.
- The terminal workspace collapses to one column. The lens switcher becomes a three-column strip above the series list, and the series list gets a bounded scroll region.
- Series header, chart toolbar, filters, and sheet actions stack without clipping. Data tables scroll horizontally inside their own wrapper.

## Price workspace

Desktop layout is a `288px` rail plus the main sheet. Both panes scroll independently inside the viewport; the top bar stays fixed.

### Lens switcher and series rail

- The rail owns lens selection. Three stacked cells list code, lens name, and series count. The active cell has a 2px amber left rule, amber title, and `--amber-tint` fill. Inactive cells use `--muted` and turn white on hover.
- Below the switcher, series are grouped by category with an 11px mono `--muted` heading. Rows are flat list items with a transparent 2px left rule; no boxes between rows.
- A selected row uses the amber left rule, amber title, and `--amber-tint` fill. Each row shows title in 13px sans, frequency and unit in 11px mono `--muted`, a 48x16px sparkline (gray inactive, amber active), and a right-aligned signed percentage in 11px mono (amber up, orange down).
- The sparkline is a reading aid, not decoration: same baseline per row group, no axis, no fill.

### Series sheet

The main sheet is one ruled surface. Do not wrap the header, chart, forecast, and sync regions in separate rounded cards.

Series header:

- Left block: a single mono context line with lens code, lens name, category, and frequency separated by `|`; the series title in display 600; then `source | <unit>` in 11px mono `--muted`.
- Right block: the last value in mono 500 at quote scale; below it the signed change, change window, and as-of date in 11px mono, separated by `|`; then two quiet export buttons (`Export observations CSV`, `Export forecast CSV`) with accessible labels and disabled state when forecast export is unavailable.
- The value and the title are the two anchors. Do not add tag chips above the title or repeat category text elsewhere.

Chart strip:

- Toolbar is a thin row: range buttons on the left, zoom hint on the right in 11px mono `--muted`. Range buttons are flat text tabs with an active amber text and 2px amber underline; no segmented container, no pills.
- Chart height is `340px` on desktop and `280px` below `900px`.
- Observation line is white, `1.5px`. Forecast median is dashed amber `2px`. Confidence bands are flat amber fills (`0.10` for 80%, `0.16` for 40%). Forecast start is a solid amber rule at `0.45` with a `forecast` label. Calendar events are dashed amber rules at `0.25`.
- Gridlines are solid `rgba(255, 255, 255, 0.07)`. Axis lines are `--line`; axis labels are 11px mono `--muted`. No dashed bright gridlines, no chart entry animation, and no slider handle bar. Pan and scroll zoom stay available through the chart's inside zoom.
- Tooltip: `--ink` ground, 1px `--line` border, 2px radius, mono 11px, no shadow. Event labels are amber; values are white; row labels are `--muted`.

Lower split:

- Forecast and sync sit below a 1px rule in two columns separated by a 1px vertical rule. They stack below `1200px` viewport width.
- Each section has `20px 24px` padding, a 15px display title, and a plain mono status or horizon label. No card border, no rounded well.

Forecast section:

- Header: title, model file and creation time in 11px mono `--muted`, horizon label on the right in 11px mono `--muted` (no chip).
- Body: final median label and date in 11px mono `--muted`; value in 30px mono; delta vs last observation and q10-q90 width in 11px mono. Next to it the quantile ladder: outer q10-q90 band amber `0.16`, inner q30-q70 band amber `0.32`, median 2px amber rule, and `q10`, `q50`, `q90` labels with values in 11px mono. The ladder uses a flat track with no border radius.
- Footer: calendar events in 11px mono, then the caveat in 11.5px sans `--muted`. Short-history and empty states explain the requirement in plain copy and offer no fake forecast.

Sync section:

- Header: title and mode label in 11px mono `--muted` (`web preview` or `Tauri | local`), no tag box.
- Facts are definition rows with 1px `--line` top rules: label left in 11px mono `--muted`, value right in 12px mono `--text`. Long values wrap or break; never clip a URL, model name, or path.
- Actions: `Run forecast` is the primary amber button; `Push snapshot` and `Manage service settings` are secondary ghost buttons. In web preview they are visibly disabled with the disabled token set and the hint explains why. On Tauri, show the service shortcut.
- Notice and error blocks are flat `--surface` blocks with a 2px left rule: amber for status, orange for errors, padding `8px 12px`, no rounded box.

## Demand workspace

The Demand workspace is the counterpart to price analysis and uses the same ledger shell.

- Header: title, subtitle, a short proxy note (Google Trends indices are public search interest, not sales), and a fact strip with indicator count, ticker count, SKU count, and data as of date.
- Signal band: five ruled cells in one row on desktop (three columns below `1080px`, two columns below `760px`): Real sales (IPR), Consumer confidence (SK), CPI inflation (YoY), FMCG revenue growth (median), and Retail SKU basket (median). Each cell shows its value, change context, source, and a link to the source series when one exists. A missing signal renders `-`, never a fabricated value.
- Category summary: four ruled cells for food & beverage, beauty, health, and mother & baby. The section header includes start and end month selects over available monthly demand data; default is the latest four months. Each cell shows median growth against the previous equal-length period, breadth, and top riser/faller links.
- Theme signals: ruled cells for themes parsed from trend series IDs (`masak-rumah`, `makan-luar`, `lipstick-effect`, `kebutuhan-pokok`, `kemasan-hemat`, `perawatan-diri`, `konsumsi-harian`, `kesehatan-dasar`, `tumbuh-kembang`). Cells use the same period comparison and show median growth, breadth, and top riser/faller.
- Demand indicators table: every series that matches demand metadata (lens A with category `permintaan`, `demand`, `makanan & minuman`, `kecantikan`, `kesehatan`, or `ibu & bayi`; id prefix `a:demand:`, `a:permintaan:`, or `a:trends:`; or recognized IPR/SK ids/titles). Clicking a title opens Price.
- Food price pressure table: lens A food price series ordered by absolute window change, with the series unit in the latest value cell.
- FMCG revenue growth table: quarterly margins derived from lens B revenue and net profit series, with source column.
- Tables reuse the Cross-series scroll region, sticky header, numeric alignment, and mono styling. Empty data renders a plain empty state explaining how to ingest demand series.

## Cross-series workspace

- Page container max width `1280px` with `24px 32px` padding. Header has title and subtitle left, export buttons right. Export buttons are secondary ghost buttons and keep their action names through the flow.
- Fact strip is a ruled row with top and bottom 1px rules, mono 11px `--muted`, facts separated by `|`.
- Lens summary is one ruled three-column band, not a grid of floating cards. Each column is a clickable cell: lens code in amber mono, lens name in display 600, description in 11px mono `--muted`, then a 2x2 definition grid for series, forecast coverage, median window change, and median 1Y change, plus a breadth line. Cells share 1px vertical rules and show `--hover` on hover and amber focus outline.
- Series table is not wrapped in a card. Header row holds section title and count left, then search input and two labeled select filters right. Inputs are 34px tall on `--surface` with 1px `--line-strong` and 2px radius.
- Export actions include a `CSV delimiter` select (comma or semicolon) stored in `localStorage` under `open-fmcg.csv-delimiter`. All CSV exports follow the active delimiter.
- Both the Series table and the margin table use a bounded scroll region when rows are long: roughly 10 visible rows, `overflow: auto`, sticky table header on `--ink`, and `tabindex="0"` plus `role="region"` with an accessible label for keyboard scrolling.
- Series latest value cells include the unit suffix when the series is quoted per unit (`Rp 62,260/kg`, `Rp 20,600/share`). Margin revenue uses locale-aware `miliar` or `billion`, and the margin price header states `IDR/share`. The margin section shows its source line, including `(sample)` when sample data is present.
- Table rules: full width, 1px `--line` header rule and `--line-soft` row rules, no zebra striping, no outer border. Header labels are 11px mono `--muted`; numeric columns right-align with tabular mono. The first cell carries series title in 13px sans, then lens, category, frequency, and source in 11px mono `--muted`. The latest value cell keeps the series unit in its metadata line so bare `Rp` values never lose `IDR/kg`, `IDR/liter`, or `IDR/USD`, and the margin price header states `IDR/share`. Sort buttons use an amber label plus ascending or descending marker when active. Row hover uses `--hover`; opening a series keeps its title as the click target. Empty filter results use one full-width row with plain copy.
- Margin table repeats the same section header and table rules. It never introduces a new card style.

## Settings workspace

- Page container max width `1180px` with `24px 32px` padding. Header has title and subtitle left. Right shows `Open FMCG Desktop` and the version only when `appInfo.version` exists; otherwise show the runtime mode label, never a dangling `v-`.
- Two-column ruled grid: serverless service at `1.35fr`, local runtime at `1fr`, separated by a 1px vertical rule. No rounded panels.
- Serverless service section:
  - Header shows title, subtitle, and a rectangular status tag (`Connected`, `Not connected`, `online`, `offline`, `stale`, or `idle`).
  - Configured facts are definition rows with 1px `--line-soft` rules. Long URLs, IDs, and passwords are selectable mono with a small `Copy` ghost button; copy feedback swaps the label to `Copied` for 1.4 seconds.
  - Actions: `Redeploy Worker` primary, `Push snapshot`, `Run setup again`, and `Disconnect local Worker` ghost/danger. Disconnect opens an inline confirmation bar with a 2px orange left rule; the copy states that Cloudflare resources are not deleted.
- The Cloudflare API token is never written to disk. It stays in process memory for the session; after restart, `Run setup again` asks for it again. D1 database names include a desktop id suffix so setup never reuses an unrelated database with the same name.
  - Empty or setup state shows the install explanation, a link button to the Cloudflare token page, and the form directly: password input for the token, account ID and subdomain side by side (stacked below `700px`), then the amber primary deploy button. Disabled submit uses the disabled token set, not faded amber on black.
- Local runtime section lists version, DuckDB path, TimesFM model path with a `Ready` amber tag or `Not downloaded` orange tag, download button when the model is missing, sidecar mode, desktop ID, and language.
- In web preview (`isTauri` false), the local runtime section shows a single preview hint with the command to run the Tauri desktop app instead of dangling `-` values. Dev-mode sidecar shows a hint that release builds use the bundled binary.
- Model download shows an amber progress bar, percentage in the button label, and downloaded MB over the pinned 509 MB total. Incomplete downloads resume from the persistent cache.
- Notices and errors use the same left-rule pattern as the terminal. Never hide the actionable backend message.

## Shared components

Buttons:

```css
.btn {
  min-height: 34px;
  padding: 0 14px;
  border: 1px solid var(--line-strong);
  border-radius: 2px;
  background: transparent;
  color: var(--text);
  font: 500 12.5px/1 "Instrument Sans Variable", sans-serif;
}
.btn.primary {
  border-color: var(--amber);
  background: var(--amber);
  color: #000000;
  font-weight: 600;
}
.btn.ghost:hover:not(:disabled) {
  border-color: #555555;
  background: var(--hover);
}
.btn.danger {
  border-color: rgba(255, 107, 0, 0.45);
  color: var(--orange);
}
```

- Quiet export buttons are `30px` tall, mono 11px, 1px `--line` border, 2px radius, `--muted` text turning white on hover.
- Disabled controls use `background: #141414`, `border-color: var(--line)`, `color: var(--faint)`, and `cursor: not-allowed`. Do not rely on opacity over amber.
- Focus state is a 2px amber outline with `2px` offset. Never remove focus visibility.
- One label per intent across the app. Do not invent a second verb for the same action.

Inputs and selects:

- Height `34px`, padding `0 10px`, `--surface` fill, 1px `--line-strong` border, 2px radius, mono 12px text, placeholder `--faint`. Search inputs use sans 12.5px.
- Labels sit above the field in 11px mono `--muted` or are provided as accessible labels. Do not float placeholders as labels.
- Focus is a 2px amber outline with `1px` offset. Disabled fields use the disabled token set.

Tags and status labels are rectangular, 2px radius, 1px border, mono 11px. Use them only for state (cloud, model, service) and mode. Do not turn categories, frequencies, or horizons into chip rows; render them as one mono context line.

Tooltips and confirm bars reuse `--surface`, `--surface-2`, or `--ink`, a 1px `--line` border, and 2px radius.

## OAuth pages

OAuth pages use the same ledger shell: a centered column, not a floating rounded card.

- Centered column max width `420px` on `--ink`, with 1px `--line` top and bottom rules and flat padding, no panel radius.
- Brand line `Open FMCG | Serverless MCP` (or `Open FMCG | OAuth`) in 11px mono amber.
- Title in 26px sans weight 600, body copy in sans 13.5px `--text-2`, metadata in 11px mono. Worker OAuth pages use system sans and mono stacks because the response is a single HTML document with no app font assets.
- Redirect target well uses `--surface`, 1px `--line`, 2px radius. Warning and error blocks use flat `--surface` with a 2px amber or orange left rule.
- Password input and amber submit button follow the shared control specs. No radial gradients, blur, glow, or pill buttons.

## Copy rules

- Write plain, active language. Buttons name the action and keep the same verb through the flow: `Run forecast`, `Push snapshot`, `Deploy Worker to Cloudflare`, `Copy`.
- Errors state what failed and what to do next. No apology, hype, filler, emoji, or decorative punctuation.
- Titles use a colon: `Open FMCG: Market Lens`, `Open FMCG: Authorize`.
- Metadata separators: `|` for dense inline context, comma for prose. Missing values use `-` or `not available`; forecast quantiles use `q10-q90` with a hyphen.
- Indonesian copy uses `kamu` consistently. English copy avoids contractions that add noise.
- Every visible number keeps its unit, period, and source in the same region. Calendar events are annotations and must not imply they shift model output.
