export type Locale = "id" | "en";

const STORAGE_KEY = "open-fmcg.locale";

const messages: Record<Locale, Record<string, string>> = {
	id: {
		"app.title": "Open FMCG: Lensa Pasar",
		"brand.sub": "Lensa pasar Indonesia",
		"nav.lens": "Pilih lensa data",
		"nav.seriesList": "Daftar seri",
		"nav.views": "Navigasi utama",
		"nav.workspace": "Harga",
		"nav.demand": "Permintaan",
		"nav.analysis": "Lintas seri",
		"nav.analysisContext": "Ringkasan lintas seri",
		"nav.settings": "Pengaturan",
		"settings.title": "Pengaturan",
		"settings.subtitle": "Layanan serverless dan runtime lokal",
		"settings.serverlessTitle": "Layanan serverless",
		"settings.serverlessSubtitle":
			"Cloudflare Worker untuk MCP read-only, OAuth, dan sinkronisasi snapshot.",
		"settings.serviceStatus": "Status layanan",
		"settings.configured": "Terpasang",
		"settings.notConfigured": "Belum terpasang",
		"settings.workerName": "Nama Worker",
		"settings.accountId": "Account ID",
		"settings.databaseId": "Database D1",
		"settings.mcpUrl": "MCP URL",
		"settings.oauthUrl": "OAuth URL",
		"settings.ownerPassword": "Owner password",
		"settings.lastSync": "Sinkron terakhir",
		"settings.subdomain": "Subdomain workers.dev",
		"settings.redeploy": "Deploy ulang Worker",
		"settings.redeploying": "Men-deploy ulang Worker...",
		"settings.disconnect": "Putuskan Worker lokal",
		"settings.disconnectHint":
			"Menghapus konfigurasi Worker dari perangkat ini. Resource Cloudflare tidak dihapus.",
		"settings.disconnectConfirm":
			"Putuskan Worker lokal? Worker dan database di Cloudflare tetap ada.",
		"settings.deployDone": "Worker berhasil di-deploy ulang.",
		"settings.disconnected": "Konfigurasi Worker lokal dihapus.",
		"settings.localTitle": "Runtime lokal",
		"settings.version": "Versi aplikasi",
		"settings.dbPath": "Database DuckDB",
		"settings.modelPath": "Model TimesFM",
		"settings.modelReady": "Siap",
		"settings.modelMissing": "Belum diunduh",
		"settings.sidecar": "Mode sidecar",
		"settings.sidecarBundled": "Binary bawaan",
		"settings.sidecarDev": "uv dev",
		"settings.desktopId": "Desktop ID",
		"settings.language": "Bahasa",
		"settings.languageValue": "Indonesia",
		"settings.runtimePreviewHint":
			"Runtime lokal hanya tersedia di aplikasi desktop Tauri. Jalankan bash scripts/dev.sh tauri atau npm run tauri dev.",
		"settings.sidecarDevHint":
			"Mode dev memakai uv. Build rilis memakai binary sidecar bawaan sehingga field ini menampilkan binary bawaan.",
		"settings.previewHint":
			"Mode pratinjau web hanya menampilkan data statis. Deploy Worker, redeploy, dan unduh model aktif saat dijalankan sebagai aplikasi desktop Tauri.",
		"sync.manageService": "Kelola pengaturan layanan",
		"common.series": "{count} seri",
		"common.dataAsOf": "Data per",
		"common.retry": "Coba lagi",
		"common.unit": "satuan",
		"common.perDate": "per {date}",
		"common.dash": "-",
		"common.cancel": "Batal",
		"common.copy": "Salin",
		"common.copied": "Tersalin",
		"common.copyFailed": "Gagal menyalin",
		"language.label": "Bahasa",
		"language.toggle": "Ganti bahasa ke Inggris",
		"loading.dashboard": "Memuat snapshot DuckDB lokal...",
		"loading.seeding": "Menyiapkan data contoh lokal...",
		"error.loadTitle": "Data lokal belum bisa dibaca",
		"error.loadHint":
			"Data contoh lokal dibuat otomatis saat pertama dibuka. Jika masih gagal, coba lagi.",
		"error.webHint":
			"Jalankan open-fmcg-seed lalu open-fmcg-forecast dari sidecar, kemudian coba lagi.",
		"chart.selectSeries": "Pilih seri di panel kiri untuk melihat grafik.",
		"chart.noSeries": "Belum ada seri pada lensa ini.",
		"chart.srSummary":
			"Seri {title}, frekuensi {frequency}. Observasi terakhir {date}: {value}, perubahan {label}: {change}. Proyeksi tersimpan: {count} titik.",
		"chart.unavailable": "tidak tersedia",
		"lens.A.short": "Pangan & Makro",
		"lens.A.description": "Harga pangan, makro & komoditas",
		"lens.B.short": "Emiten FMCG",
		"lens.B.description": "Emiten FMCG BEI",
		"lens.C.short": "SKU Ritel",
		"lens.C.description": "Harga SKU ritel & marketplace",
		"forecast.done":
			"Forecast selesai: {series} seri, {points} titik proyeksi{skipped}.",
		"forecast.doneSkipped": "; {count} seri dilewati (<128 observasi)",
		"push.done":
			"Snapshot terkirim: {series} seri, {observations} observasi, {forecasts} forecast.",
		"model.done": "Model forecast siap dipakai.",
		"model.downloading": "Mengunduh model...",
		"model.downloadButton": "Unduh model forecast (509 MB)",
		"model.missing":
			"Model ONNX belum ada di {path}. Unduh langsung dari aplikasi ini.",
		"cloud.setupDone":
			"Worker Cloudflare siap di {url}. Snapshot awal berhasil dikirim.",
		"cloud.setupDonePushPending":
			"Worker Cloudflare siap di {url}. Klik Push snapshot untuk mengirim data; DNS workers.dev mungkin butuh beberapa detik.",
		"cloud.setupBusy": "Menyiapkan Worker Cloudflare...",
		"cloud.setupButton": "Deploy Worker ke Cloudflare",
		"cloud.setupTitle": "Pasang Cloudflare Worker",
		"cloud.setupDescription":
			"Pasang Worker, database D1, OAuth, dan MCP langsung dari aplikasi tanpa wrangler CLI. Token butuh izin Workers Scripts:Edit dan D1:Edit, plus Account Settings:Read untuk deteksi Account ID otomatis.",
		"cloud.tokenLabel": "Cloudflare API token",
		"cloud.tokenPlaceholder": "Tempel API token Cloudflare",
		"cloud.tokenPageButton": "Buat API token di Cloudflare",
		"cloud.tokenPageFailed":
			"Halaman token tidak bisa dibuka otomatis. Salin https://dash.cloudflare.com/profile/api-tokens ke browser.",
		"cloud.tokenPageHint":
			"Buat token dengan izin Workers Scripts:Edit, D1:Edit, dan Account Settings:Read, lalu tempel di bawah.",
		"cloud.accountLabel": "Account ID (opsional)",
		"cloud.accountPlaceholder": "Otomatis jika satu akun",
		"cloud.subdomainLabel": "workers.dev subdomain (opsional)",
		"cloud.subdomainPlaceholder": "Otomatis atau isi subdomain",
		"cloud.connectedTitle": "Worker terhubung",
		"cloud.mcpUrl": "MCP URL",
		"cloud.oauthUrl": "OAuth login",
		"cloud.ownerPassword": "Owner password",
		"cloud.setupAgain": "Setup ulang",
		"cloud.statusOffline": "Worker cloud belum aktif",
		"cloud.statusIdle": "Belum ada snapshot di cloud",
		"cloud.statusStale": "Perlu push (lokal lebih baru)",
		"cloud.statusSynced": "Tersinkron {time}",
		"cloud.counts":
			"{series} seri | {observations} observasi | {forecasts} forecast",
		"cloud.state.offline": "Worker offline",
		"cloud.state.stale": "Cloud perlu push",
		"cloud.state.online": "Cloud tersinkron",
		"cloud.state.idle": "Cloud belum sinkron",
		"sync.title": "Snapshot & sinkronisasi",
		"sync.modeTauri": "Tauri | lokal",
		"sync.modeWeb": "pratinjau web",
		"sync.database": "Database",
		"sync.dbCounts": "{series} seri | {points} titik",
		"sync.dataRange": "Rentang data",
		"sync.localForecast": "Forecast lokal",
		"sync.forecastCounts": "{points} titik | {forecasted}/{series} seri",
		"sync.notRun": "belum dijalankan",
		"sync.historyOnly": "{count} seri historis saja (<128 observasi)",
		"sync.cloudMcp": "Cloud MCP",
		"sync.model": "Model",
		"sync.runForecast": "Jalankan forecast",
		"sync.runningForecast": "Menghitung forecast...",
		"sync.pushSnapshot": "Push snapshot",
		"sync.pushing": "Mengunggah snapshot...",
		"sync.webHint":
			"Mode pratinjau web memakai dashboard.json statis. Aksi forecast dan push aktif saat dijalankan sebagai aplikasi desktop Tauri.",
		"sync.webDatabase": "DuckDB lokal",
		"forecast.title": "Proyeksi TimesFM 3.0",
		"forecast.created": "dibuat",
		"forecast.finalMedian": "Median akhir",
		"forecast.vsLast": "vs observasi terakhir",
		"forecast.bandWidth": "lebar q10-q90 {pct}",
		"forecast.ladderAria":
			"Sebaran kuantil akhir: q10 {q10}, q50 {q50}, q90 {q90}",
		"forecast.ladderTitle": "Sebaran kuantil akhir",
		"forecast.calendarLabel": "Kalender di horizon",
		"forecast.noEvents": "tidak ada event besar",
		"forecast.caveat":
			"Ekspor ONNX TimesFM saat ini hanya menerima deret target (tanpa input covariates), jadi kalender dipakai untuk anotasi grafik, belum menggeser angka proyeksi.",
		"forecast.tooShort":
			"Belum bisa diproyeksikan: butuh minimal 128 observasi.",
		"forecast.tooShortHint":
			"Seri ini baru {count} observasi ({frequency}). TimesFM ONNX memakai konteks tetap 128 langkah, jadi riwayat pendek tidak dipaksa dengan padding.",
		"forecast.empty": "Belum ada proyeksi untuk seri ini.",
		"forecast.emptyHint":
			"Jalankan forecast lokal dari panel Snapshot & sinkronisasi.",
		"series.title": "Seri dalam lensa",
		"series.others": "lainnya",
		"price.scrollHint": "Gulir untuk zoom | geser untuk menelusuri",
		"price.range": "Rentang grafik",
		"price.range10y": "10 tahun",
		"price.range5y": "5 tahun",
		"price.range1y": "1 tahun",
		"price.rangeForecast": "Fokus proyeksi",
		"price.chartAria": "Grafik {title}: observasi historis dan proyeksi",
		"chart.tooltipObservation": "Observasi",
		"chart.tooltipForecast": "Proyeksi | langkah +{horizon}",
		"chart.tooltipMedian": "Median (q50)",
		"chart.tooltipRange80": "Rentang 80% (q10-q90)",
		"chart.tooltipRange40": "Rentang 40% (q30-q70)",
		"chart.empty": "Belum ada observasi untuk seri ini",
		"chart.forecastSeries": "proyeksi",
		"chart.paydays": "{count}× gajian",
		"freq.daily": "harian",
		"freq.monthly": "bulanan",
		"freq.quarterly": "triwulanan",
		"window.daily": "30 hari",
		"window.monthly": "3 bulan",
		"window.quarterly": "4 kuartal",
		"horizon.daily": "{count} hari",
		"horizon.monthly": "{count} bulan",
		"horizon.quarterly": "{count} kuartal",
		"analysis.title": "Analisis lintas seri",
		"analysis.subtitle":
			"Ringkasan performa, risiko, proyeksi, margin emiten, dan ekspor data.",
		"analysis.factSeries": "{count} seri",
		"analysis.factForecast": "{covered}/{total} seri diproyeksikan",
		"analysis.factObservations": "{count} observasi",
		"analysis.factForecasts": "{count} titik forecast",
		"analysis.factAsOf": "Data per {date}",
		"analysis.lensTitle": "Ringkasan lensa",
		"analysis.lensSeries": "Seri",
		"analysis.lensCoverage": "Forecast",
		"analysis.lensMedianWindow": "Median Δ",
		"analysis.lensMedian1y": "Median 1 tahun",
		"analysis.lensBreadth": "{up} naik | {down} turun",
		"analysis.tableTitle": "Tabel seri",
		"analysis.tableCount": "{shown} dari {total} seri",
		"analysis.searchPlaceholder": "Cari seri, kategori, atau sumber",
		"analysis.filterLens": "Lensa",
		"analysis.filterFrequency": "Frekuensi",
		"analysis.filterAllLenses": "Semua lensa",
		"analysis.filterAllFrequencies": "Semua frekuensi",
		"analysis.sortAsc": "naik",
		"analysis.sortDesc": "turun",
		"analysis.col.series": "Seri",
		"analysis.col.last": "Terakhir",
		"analysis.col.window": "Perubahan",
		"analysis.col.year": "1 tahun",
		"analysis.col.volatility": "Volatilitas 1 tahun",
		"analysis.col.forecast": "Δ proyeksi",
		"analysis.col.band": "Lebar q10-q90",
		"analysis.hintWindow":
			"Perubahan 30 hari, 3 bulan, atau 4 kuartal sesuai frekuensi seri.",
		"analysis.hintVolatility":
			"Volatilitas tahunan dari return log 1 tahun terakhir, memakai 252 hari bursa atau 365 hari kalender.",
		"analysis.empty": "Tidak ada seri yang cocok dengan filter.",
		"analysis.openSeries": "Buka grafik {title}",
		"analysis.marginTitle": "Margin emiten FMCG (kuartalan)",
		"analysis.marginSubtitle":
			"Turunan seri pendapatan dan laba bersih lensa B | IDR miliar | margin %",
		"analysis.marginSource": "Sumber: {source}",
		"analysis.marginTicker": "Ticker",
		"analysis.marginQuarter": "Kuartal",
		"analysis.marginRevenue": "Pendapatan",
		"analysis.marginProfit": "Laba bersih",
		"analysis.marginNet": "Margin bersih",
		"analysis.marginDelta": "Δ margin YoY",
		"analysis.marginRevenueYoy": "Pendapatan YoY",
		"analysis.marginProfitYoy": "Laba YoY",
		"analysis.marginPrice": "Harga 1 tahun (IDR/share)",
		"analysis.marginEmpty":
			"Data pendapatan dan laba bersih lensa B belum lengkap.",
		"demand.title": "Analisis permintaan",
		"demand.subtitle":
			"Sinyal permintaan rumah tangga, pendapatan emiten FMCG, dan tekanan harga ritel.",
		"demand.factIndicators": "{count} indikator",
		"demand.factTickers": "{count} emiten",
		"demand.factSkus": "{count} SKU",
		"demand.signalIpr": "Penjualan riil (IPR)",
		"demand.signalConsumer": "Keyakinan konsumen (SK)",
		"demand.signalInflation": "Inflasi IHK (YoY)",
		"demand.signalFmcgRevenue": "Pendapatan emiten FMCG",
		"demand.signalRetailBasket": "Keranjang ritel SKU",
		"demand.median": "Median",
		"demand.seriesCount": "{count} seri",
		"demand.indicatorsTitle": "Indikator permintaan",
		"demand.indicatorsEmpty":
			"Belum ada seri indikator permintaan. Impor seri lensa A dengan kategori permintaan atau id makro yang dikenali.",
		"demand.pricePressureTitle": "Tekanan harga pangan",
		"demand.pricePressureSubtitle":
			"Perubahan harga komoditas pangan sesuai window frekuensi.",
		"demand.fmcgTitle": "Pendapatan emiten FMCG",
		"demand.fmcgSubtitle":
			"Turunan seri pendapatan dan laba bersih lensa B.",
		"demand.emptyTitle": "Belum ada data permintaan",
		"demand.emptyHint":
			"Jalankan ingest data nyata atau buka halaman Analisis untuk melihat seri yang tersedia.",
		"demand.forecast": "Proyeksi",
		"demand.noData": "Belum ada data",
		"demand.breadth": "{up} naik | {down} turun",
		"demand.col.series": "Seri",
		"demand.col.latest": "Terakhir",
		"demand.col.window": "Perubahan",
		"demand.col.year": "1 tahun",
		"demand.col.forecast": "Δ proyeksi",
		"demand.col.source": "Sumber",
		"export.summaryButton": "Ekspor ringkasan CSV",
		"export.observationsButton": "Ekspor observasi CSV",
		"export.forecastsButton": "Ekspor forecast CSV",
		"export.marginsButton": "Ekspor margin CSV",
		"export.seriesObservations": "Ekspor observasi CSV",
		"export.seriesForecast": "Ekspor forecast CSV",
		"export.working": "Mengekspor...",
		"export.done": "Ekspor selesai: {rows} baris | {path}",
		"export.failed": "Ekspor gagal: {message}",
		"export.seriesDone": "Tersimpan: {path}",
		"export.seriesFailed": "Ekspor gagal: {message}",
		"export.delimiter": "Pemisah CSV",
		"export.delimiterComma": "Koma",
		"export.delimiterSemicolon": "Titik koma",
	},
	en: {
		"app.title": "Open FMCG: Market Lens",
		"brand.sub": "Indonesian market lenses",
		"nav.lens": "Choose data lens",
		"nav.seriesList": "Series list",
		"nav.views": "Primary navigation",
		"nav.workspace": "Price",
		"nav.demand": "Demand",
		"nav.analysis": "Cross-series",
		"nav.analysisContext": "Cross-series overview",
		"nav.settings": "Settings",
		"settings.title": "Settings",
		"settings.subtitle": "Serverless services and local runtime",
		"settings.serverlessTitle": "Serverless service",
		"settings.serverlessSubtitle":
			"Cloudflare Worker for read-only MCP, OAuth, and snapshot sync.",
		"settings.serviceStatus": "Service status",
		"settings.configured": "Connected",
		"settings.notConfigured": "Not connected",
		"settings.workerName": "Worker name",
		"settings.accountId": "Account ID",
		"settings.databaseId": "D1 database",
		"settings.mcpUrl": "MCP URL",
		"settings.oauthUrl": "OAuth URL",
		"settings.ownerPassword": "Owner password",
		"settings.lastSync": "Last sync",
		"settings.subdomain": "workers.dev subdomain",
		"settings.redeploy": "Redeploy Worker",
		"settings.redeploying": "Redeploying Worker...",
		"settings.disconnect": "Disconnect local Worker",
		"settings.disconnectHint":
			"Removes the Worker configuration from this device. Cloudflare resources are not deleted.",
		"settings.disconnectConfirm":
			"Disconnect the local Worker? The Worker and database in Cloudflare stay intact.",
		"settings.deployDone": "Worker redeployed.",
		"settings.disconnected": "Local Worker configuration removed.",
		"settings.localTitle": "Local runtime",
		"settings.version": "App version",
		"settings.dbPath": "DuckDB database",
		"settings.modelPath": "TimesFM model",
		"settings.modelReady": "Ready",
		"settings.modelMissing": "Not downloaded",
		"settings.sidecar": "Sidecar mode",
		"settings.sidecarBundled": "Bundled binary",
		"settings.sidecarDev": "uv dev",
		"settings.desktopId": "Desktop ID",
		"settings.language": "Language",
		"settings.languageValue": "English",
		"settings.runtimePreviewHint":
			"Local runtime is only available in the Tauri desktop app. Run bash scripts/dev.sh tauri or npm run tauri dev.",
		"settings.sidecarDevHint":
			"Dev mode uses uv. Release builds ship the bundled sidecar binary, so this field reads bundled binary.",
		"settings.previewHint":
			"Web preview shows static data only. Worker deploy, redeploy, and model download run in the Tauri desktop app.",
		"sync.manageService": "Manage service settings",
		"common.series": "{count} series",
		"common.dataAsOf": "Data as of",
		"common.retry": "Retry",
		"common.unit": "unit",
		"common.perDate": "on {date}",
		"common.dash": "-",
		"common.cancel": "Cancel",
		"common.copy": "Copy",
		"common.copied": "Copied",
		"common.copyFailed": "Copy failed",
		"language.label": "Language",
		"language.toggle": "Switch language to Indonesian",
		"loading.dashboard": "Loading local DuckDB snapshot...",
		"loading.seeding": "Preparing local sample data...",
		"error.loadTitle": "Local data could not be read",
		"error.loadHint":
			"Sample data is created automatically on first launch. If this still fails, try again.",
		"error.webHint":
			"Run open-fmcg-seed then open-fmcg-forecast from the sidecar, then retry.",
		"chart.selectSeries":
			"Select a series in the left panel to view the chart.",
		"chart.noSeries": "No series in this lens yet.",
		"chart.srSummary":
			"Series {title}, frequency {frequency}. Last observation {date}: {value}, change {label}: {change}. Stored forecast: {count} points.",
		"chart.unavailable": "unavailable",
		"lens.A.short": "Food & Macro",
		"lens.A.description": "Food prices, macro & commodities",
		"lens.B.short": "FMCG Equities",
		"lens.B.description": "IDX FMCG equities",
		"lens.C.short": "Retail SKUs",
		"lens.C.description": "Retail & marketplace SKU prices",
		"forecast.done":
			"Forecast complete: {series} series, {points} forecast points{skipped}.",
		"forecast.doneSkipped": "; {count} series skipped (<128 observations)",
		"push.done":
			"Snapshot uploaded: {series} series, {observations} observations, {forecasts} forecasts.",
		"model.done": "Forecast model is ready.",
		"model.downloading": "Downloading model...",
		"model.downloadButton": "Download forecast model (509 MB)",
		"model.missing":
			"ONNX model is missing at {path}. Download it directly from this app.",
		"cloud.setupDone":
			"Cloudflare Worker is ready at {url}. Initial snapshot uploaded.",
		"cloud.setupDonePushPending":
			"Cloudflare Worker is ready at {url}. Click Push snapshot to upload data; workers.dev DNS may take a few seconds.",
		"cloud.setupBusy": "Provisioning Cloudflare Worker...",
		"cloud.setupButton": "Deploy Worker to Cloudflare",
		"cloud.setupTitle": "Install Cloudflare Worker",
		"cloud.setupDescription":
			"Install the Worker, D1 database, OAuth, and MCP directly from this app without the wrangler CLI. The token needs Workers Scripts:Edit and D1:Edit permissions, plus Account Settings:Read for automatic Account ID detection.",
		"cloud.tokenLabel": "Cloudflare API token",
		"cloud.tokenPlaceholder": "Paste a Cloudflare API token",
		"cloud.tokenPageButton": "Create an API token on Cloudflare",
		"cloud.tokenPageFailed":
			"The token page could not open automatically. Copy https://dash.cloudflare.com/profile/api-tokens into your browser.",
		"cloud.tokenPageHint":
			"Create a token with Workers Scripts:Edit, D1:Edit, and Account Settings:Read permissions, then paste it below.",
		"cloud.accountLabel": "Account ID (optional)",
		"cloud.accountPlaceholder": "Auto-detected for one account",
		"cloud.subdomainLabel": "workers.dev subdomain (optional)",
		"cloud.subdomainPlaceholder": "Auto-generate or enter a subdomain",
		"cloud.connectedTitle": "Worker connected",
		"cloud.mcpUrl": "MCP URL",
		"cloud.oauthUrl": "OAuth login",
		"cloud.ownerPassword": "Owner password",
		"cloud.setupAgain": "Run setup again",
		"cloud.statusOffline": "Cloud Worker is not active",
		"cloud.statusIdle": "No snapshot in cloud yet",
		"cloud.statusStale": "Push needed (local is newer)",
		"cloud.statusSynced": "Synced {time}",
		"cloud.counts":
			"{series} series | {observations} observations | {forecasts} forecasts",
		"cloud.state.offline": "Worker offline",
		"cloud.state.stale": "Cloud needs push",
		"cloud.state.online": "Cloud synced",
		"cloud.state.idle": "Cloud not synced",
		"sync.title": "Snapshot & sync",
		"sync.modeTauri": "Tauri | local",
		"sync.modeWeb": "web preview",
		"sync.database": "Database",
		"sync.dbCounts": "{series} series | {points} points",
		"sync.dataRange": "Data range",
		"sync.localForecast": "Local forecast",
		"sync.forecastCounts": "{points} points | {forecasted}/{series} series",
		"sync.notRun": "not run yet",
		"sync.historyOnly": "{count} history-only series (<128 observations)",
		"sync.cloudMcp": "Cloud MCP",
		"sync.model": "Model",
		"sync.runForecast": "Run forecast",
		"sync.runningForecast": "Running forecast...",
		"sync.pushSnapshot": "Push snapshot",
		"sync.pushing": "Uploading snapshot...",
		"sync.webHint":
			"Web preview mode uses a static dashboard.json. Forecast and push actions are available when running as a Tauri desktop app.",
		"sync.webDatabase": "Local DuckDB",
		"forecast.title": "TimesFM 3.0 forecast",
		"forecast.created": "created",
		"forecast.finalMedian": "Final median",
		"forecast.vsLast": "vs last observation",
		"forecast.bandWidth": "q10-q90 width {pct}",
		"forecast.ladderAria":
			"Final quantile spread: q10 {q10}, q50 {q50}, q90 {q90}",
		"forecast.ladderTitle": "Final quantile spread",
		"forecast.calendarLabel": "Calendar in horizon",
		"forecast.noEvents": "no major events",
		"forecast.caveat":
			"The current TimesFM ONNX export accepts only the target series (no covariates), so the calendar is used for chart annotations and does not shift forecast values yet.",
		"forecast.tooShort":
			"Cannot forecast yet: at least 128 observations required.",
		"forecast.tooShortHint":
			"This series has only {count} observations ({frequency}). TimesFM ONNX uses a fixed 128-step context, so short history is not padded.",
		"forecast.empty": "No forecast for this series yet.",
		"forecast.emptyHint":
			"Run a local forecast from the Snapshot & sync panel.",
		"series.title": "Series in lens",
		"series.others": "others",
		"price.scrollHint": "Scroll to zoom | drag to pan",
		"price.range": "Chart range",
		"price.range10y": "10 years",
		"price.range5y": "5 years",
		"price.range1y": "1 year",
		"price.rangeForecast": "Forecast focus",
		"price.chartAria": "Chart {title}: historical observations and forecast",
		"chart.tooltipObservation": "Observation",
		"chart.tooltipForecast": "Forecast | step +{horizon}",
		"chart.tooltipMedian": "Median (q50)",
		"chart.tooltipRange80": "80% range (q10-q90)",
		"chart.tooltipRange40": "40% range (q30-q70)",
		"chart.empty": "No observations for this series yet",
		"chart.forecastSeries": "forecast",
		"chart.paydays": "{count}× payday",
		"freq.daily": "daily",
		"freq.monthly": "monthly",
		"freq.quarterly": "quarterly",
		"window.daily": "30 days",
		"window.monthly": "3 months",
		"window.quarterly": "4 quarters",
		"horizon.daily": "{count} days",
		"horizon.monthly": "{count} months",
		"horizon.quarterly": "{count} quarters",
		"analysis.title": "Cross-series analysis",
		"analysis.subtitle":
			"Performance, risk, forecast, ticker margin, and data export overview.",
		"analysis.factSeries": "{count} series",
		"analysis.factForecast": "{covered}/{total} series forecasted",
		"analysis.factObservations": "{count} observations",
		"analysis.factForecasts": "{count} forecast points",
		"analysis.factAsOf": "Data as of {date}",
		"analysis.lensTitle": "Lens summary",
		"analysis.lensSeries": "Series",
		"analysis.lensCoverage": "Forecast",
		"analysis.lensMedianWindow": "Median Δ",
		"analysis.lensMedian1y": "Median 1Y",
		"analysis.lensBreadth": "{up} up | {down} down",
		"analysis.tableTitle": "Series table",
		"analysis.tableCount": "{shown} of {total} series",
		"analysis.searchPlaceholder": "Search series, category, or source",
		"analysis.filterLens": "Lens",
		"analysis.filterFrequency": "Frequency",
		"analysis.filterAllLenses": "All lenses",
		"analysis.filterAllFrequencies": "All frequencies",
		"analysis.sortAsc": "asc",
		"analysis.sortDesc": "desc",
		"analysis.col.series": "Series",
		"analysis.col.last": "Latest",
		"analysis.col.window": "Change",
		"analysis.col.year": "1 year",
		"analysis.col.volatility": "1-year volatility",
		"analysis.col.forecast": "Forecast Δ",
		"analysis.col.band": "q10-q90 width",
		"analysis.hintWindow":
			"Change over 30 days, 3 months, or 4 quarters according to series frequency.",
		"analysis.hintVolatility":
			"Annualized volatility from log returns over the last year, using 252 trading days or 365 calendar days.",
		"analysis.empty": "No series match the filters.",
		"analysis.openSeries": "Open chart for {title}",
		"analysis.marginTitle": "FMCG ticker margins (quarterly)",
		"analysis.marginSubtitle":
			"Derived from lens B revenue and net profit series | IDR billion | margin %",
		"analysis.marginSource": "Source: {source}",
		"analysis.marginTicker": "Ticker",
		"analysis.marginQuarter": "Quarter",
		"analysis.marginRevenue": "Revenue",
		"analysis.marginProfit": "Net profit",
		"analysis.marginNet": "Net margin",
		"analysis.marginDelta": "YoY margin Δ",
		"analysis.marginRevenueYoy": "Revenue YoY",
		"analysis.marginProfitYoy": "Profit YoY",
		"analysis.marginPrice": "1-year price (IDR/share)",
		"analysis.marginEmpty":
			"Lens B revenue and net profit series are incomplete.",
		"demand.title": "Demand analysis",
		"demand.subtitle":
			"Household demand signals, FMCG revenue growth, and retail price pressure.",
		"demand.factIndicators": "{count} indicators",
		"demand.factTickers": "{count} tickers",
		"demand.factSkus": "{count} SKUs",
		"demand.signalIpr": "Real sales (IPR)",
		"demand.signalConsumer": "Consumer confidence (SK)",
		"demand.signalInflation": "CPI inflation (YoY)",
		"demand.signalFmcgRevenue": "FMCG revenue growth",
		"demand.signalRetailBasket": "Retail SKU basket",
		"demand.median": "Median",
		"demand.seriesCount": "{count} series",
		"demand.indicatorsTitle": "Demand indicators",
		"demand.indicatorsEmpty":
			"No demand indicator series yet. Ingest lens A series with category demand or recognized macro IDs.",
		"demand.pricePressureTitle": "Food price pressure",
		"demand.pricePressureSubtitle":
			"Food commodity price changes over each series window.",
		"demand.fmcgTitle": "FMCG revenue growth",
		"demand.fmcgSubtitle":
			"Derived from lens B revenue and net profit series.",
		"demand.emptyTitle": "No demand data yet",
		"demand.emptyHint":
			"Ingest real data or open Analysis to inspect available series.",
		"demand.forecast": "Forecast",
		"demand.noData": "No data yet",
		"demand.breadth": "{up} up | {down} down",
		"demand.col.series": "Series",
		"demand.col.latest": "Latest",
		"demand.col.window": "Change",
		"demand.col.year": "1 year",
		"demand.col.forecast": "Forecast Δ",
		"demand.col.source": "Source",
		"export.summaryButton": "Export summary CSV",
		"export.observationsButton": "Export observations CSV",
		"export.forecastsButton": "Export forecasts CSV",
		"export.marginsButton": "Export margins CSV",
		"export.seriesObservations": "Export observations CSV",
		"export.seriesForecast": "Export forecast CSV",
		"export.working": "Exporting...",
		"export.done": "Export complete: {rows} rows | {path}",
		"export.failed": "Export failed: {message}",
		"export.seriesDone": "Saved: {path}",
		"export.seriesFailed": "Export failed: {message}",
		"export.delimiter": "CSV delimiter",
		"export.delimiterComma": "Comma",
		"export.delimiterSemicolon": "Semicolon",
	},
};

const CATEGORY_EN: Record<string, string> = {
	"harga pangan": "food prices",
	"komoditas global & kurs": "global commodities & FX",
	makro: "macro",
	saham: "equities",
	"laporan keuangan": "financial statements",
	"SKU ritel": "retail SKUs",
	permintaan: "demand",
	demand: "demand",
	lainnya: "others",
};

const CATEGORY_ID: Record<string, string> = {
	"food prices": "harga pangan",
	"global commodities & FX": "komoditas global & kurs",
	macro: "makro",
	equities: "saham",
	"financial statements": "laporan keuangan",
	"retail SKUs": "SKU ritel",
	demand: "permintaan",
	others: "lainnya",
};

export function categoryLabel(category: string, locale: Locale): string {
	if (!category) return "";
	if (locale === "en") return CATEGORY_EN[category] ?? category;
	return CATEGORY_ID[category] ?? category;
}

const SOURCE_EN: Record<string, string> = {
	"Laporan keuangan BEI (sample)": "BEI financial statements (sample)",
	"Laporan keuangan BEI": "BEI financial statements",
	"Bursa global (sample)": "Global exchange (sample)",
	"Bursa global": "Global exchange",
	"Watchlist marketplace (seed demo)": "Marketplace watchlist (seed demo)",
	"PIHPS BI | Pasar Tradisional": "PIHPS BI | Traditional market",
	"PIHPS BI (sample)": "PIHPS BI (sample)",
	"BI JISDOR (sample)": "BI JISDOR (sample)",
	"BI (sample)": "BI (sample)",
	"BPS (sample)": "BPS (sample)",
	"BEI (sample)": "BEI (sample)",
};

export function sourceLabel(source: string, locale: Locale): string {
	if (locale !== "en") return source;
	return SOURCE_EN[source] ?? source;
}

const TITLE_EN: Record<string, string> = {
	"Beras medium": "Medium rice",
	"Cabai merah keriting": "Curly red chili",
	"Minyak goreng curah": "Bulk cooking oil",
	"Telur ayam ras": "Chicken egg",
	"Bawang merah": "Shallot",
	"Bawang putih": "Garlic",
	"Gula pasir lokal": "Local granulated sugar",
	"Cabai rawit merah": "Red bird's eye chili",
	"CPO (minyak sawit mentah)": "CPO (crude palm oil)",
	"Gandum (wheat)": "Wheat",
	"Gula mentah (sugar #11)": "Raw sugar (#11)",
	"Kopi arabika": "Arabica coffee",
	"Kurs USD/IDR (JISDOR)": "USD/IDR rate (JISDOR)",
	"Kurs USD/IDR (Yahoo)": "USD/IDR rate (Yahoo)",
	"Indeks Penjualan Riil (IPR)": "Real sales index (IPR)",
	"Inflasi IHK (YoY)": "CPI inflation (YoY)",
	"Survei Konsumen (SK)": "Consumer confidence (SK)",
};

export function seriesTitle(title: string, locale: Locale): string {
	if (locale !== "en") return title;
	const direct = TITLE_EN[title];
	if (direct) return direct;
	const stock = /^(.+) - harga saham$/.exec(title);
	if (stock) return `${stock[1]} - share price`;
	const revenue = /^(.+) - Pendapatan kuartalan$/.exec(title);
	if (revenue) return `${revenue[1]} - quarterly revenue`;
	const profit = /^(.+) - Laba bersih kuartalan$/.exec(title);
	if (profit) return `${profit[1]} - quarterly net profit`;
	return title;
}

export function t(
	locale: Locale,
	key: string,
	vars?: Record<string, string | number>,
): string {
	const template = messages[locale][key] ?? messages.id[key] ?? key;
	if (!vars) return template;
	return template.replace(/\{(\w+)\}/g, (_, name: string) =>
		name in vars ? String(vars[name]) : `{${name}}`,
	);
}

export function detectInitialLocale(): Locale {
	if (typeof window === "undefined") return "id";
	try {
		const stored = window.localStorage.getItem(STORAGE_KEY);
		if (stored === "id" || stored === "en") return stored;
	} catch {
		return "id";
	}
	const language = window.navigator?.language?.toLowerCase() ?? "";
	return language.startsWith("id") ? "id" : "en";
}

export function applyLocale(locale: Locale): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(STORAGE_KEY, locale);
	} catch {
		return;
	}
	document.documentElement.lang = locale;
	document.title = t(locale, "app.title");
}
