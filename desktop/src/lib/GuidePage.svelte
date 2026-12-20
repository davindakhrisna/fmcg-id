<script lang="ts">
import { openExternalUrl } from "../lib/backend";
import type { Locale } from "../lib/i18n";

let {
	locale = "id",
	onOpenSettings,
	onOpenDashboard,
}: {
	locale?: Locale;
	onOpenSettings?: () => void;
	onOpenDashboard?: () => void;
} = $props();

const copy = {
	id: {
		title: "Panduan lengkap",
		subtitle:
			"Langkah mudah menyiapkan Cloudflare dan menghubungkan data Open FMCG ke ChatGPT. Tidak perlu pengalaman programming.",
		localTitle: "1. Data di komputer kamu",
		localBody:
			"Open FMCG menyimpan data utama di komputer kamu. Semua proses impor data, forecast, dan ekspor berjalan di perangkat sendiri.",
		cloudTitle: "2. Salinan online",
		cloudBody:
			"Supaya ChatGPT bisa membaca data, Open FMCG membuat salinan ringkas di Cloudflare. Ini seperti menyimpan salinan di brankas online.",
		chatTitle: "3. Dibaca ChatGPT",
		chatBody:
			"ChatGPT membaca salinan online tersebut dan bisa mengelola SKU Watchlist. Data asli di komputer tetap aman dan tidak diubah oleh ChatGPT.",
		calloutTitle: "Bedakan alamat lokal dan alamat online",
		calloutBody:
			"Kalau MCP URL berisi 127.0.0.1 atau localhost, itu hanya bisa dibuka dari komputer kamu sendiri. ChatGPT tidak bisa mengakses alamat itu. Setelah setup Cloudflare berhasil, alamatnya akan berubah menjadi https://...workers.dev/mcp dan bisa dipakai ChatGPT.",
		step1Title: "1. Siapkan akun dan kunci Cloudflare",
		step1Intro:
			"Cloudflare dipakai sebagai tempat salinan online dan server kecil yang menghubungkan ChatGPT. Kamu perlu membuat satu kunci akses agar aplikasi bisa menyiapkan semuanya otomatis.",
		openToken: "Buka halaman kunci Cloudflare",
		step1Steps: [
			"Buka halaman kunci Cloudflare lewat tombol di bawah. Login ke akun Cloudflare kamu. Akun gratis sudah cukup.",
			"Klik Create Token, lalu pilih Create Custom Token. Beri nama bebas, misalnya open-fmcg.",
			"Di bagian izin, tambahkan tiga izin berikut: Workers Scripts Edit, D1 Edit, dan Account Settings Read. Tiga izin ini dipakai untuk membuat server, database online, dan membaca nama akun.",
			"Di bagian Account Resources, pilih Include lalu pilih akun Cloudflare kamu.",
			"Klik Continue to summary, lalu Create Token. Salin kunci yang muncul dan simpan sementara di tempat aman. Kunci ini hanya ditampilkan sekali.",
		],
		accountTitle: "Apa itu Account ID dan subdomain?",
		accountBody:
			"Account ID adalah nomor identitas akun Cloudflare kamu. Biasanya aplikasi bisa menemukannya otomatis. Kalau kamu punya lebih dari satu akun, isi Account ID secara manual. Subdomain adalah alamat gratis bawaan Cloudflare dengan akhiran workers.dev. Kolom ini boleh dikosongkan; aplikasi akan memakai alamat yang sudah ada atau membuatkan otomatis.",
		step2Title: "2. Masukkan kunci di Pengaturan",
		step2Steps: [
			"Buka halaman Pengaturan, lalu cari bagian Layanan serverless.",
			"Tempel kunci Cloudflare yang tadi kamu salin. Kolom Account ID dan subdomain boleh dikosongkan kecuali diminta.",
			"Klik Deploy Worker ke Cloudflare. Tunggu beberapa saat; aplikasi akan membuat server, database online, dan pengaturan login secara otomatis.",
			"Kalau berhasil, akan muncul nama Worker, Account ID, database D1, alamat MCP URL yang diawali https://, dan Owner password. Simpan Owner password karena dipakai saat login di ChatGPT.",
			"Aplikasi juga otomatis mengirim salinan data pertama. Jika belum, klik Push snapshot.",
		],
		tokenNote:
			"Kunci Cloudflare tidak disimpan di komputer. Setelah aplikasi ditutup, kamu perlu memasukkannya lagi hanya jika ingin mengubah server. Jangan pernah mengirim kunci atau file config ke orang lain atau ke git.",
		devNote:
			"Kalau kamu memakai scripts/dev.sh, aplikasi menjalankan server lokal untuk pengembangan. Setelah setup Cloudflare berhasil, buka aplikasi lewat installer atau jalankan npm run tauri dev dari folder desktop agar memakai server online.",
		step3Title: "3. Kirim data ke salinan online",
		step3Steps: [
			"Pastikan data sudah masuk di aplikasi, misalnya harga pangan, tren pencarian, harga saham, dan laporan keuangan.",
			"Buka Pengaturan lalu klik Push snapshot setiap kali data di komputer berubah.",
			"Lihat jumlah seri, observasi, dan forecast di bagian Snapshot & sync untuk memastikan data sudah terkirim.",
			"ChatGPT bisa membaca salinan online dan mengelola SKU Watchlist. Data utama di komputer tidak bisa diubah oleh ChatGPT.",
		],
		step4Title: "4. Hubungkan ke ChatGPT",
		step4Steps: [
			"Salin MCP URL dari Pengaturan. Pastikan alamatnya diawali https:// dan berakhiran /mcp, bukan localhost.",
			"Buka ChatGPT, masuk ke Settings, lalu cari Connectors atau Apps. Pilih Advanced settings dan Add custom connector. Nama menu bisa sedikit berbeda tergantung versi ChatGPT.",
			"Tempel MCP URL di kolom server URL. Jika ChatGPT meminta autentikasi, pilih OAuth atau Discover.",
			"Browser akan terbuka dan menampilkan halaman login Open FMCG.",
			"Masukkan Owner password yang tertera di Pengaturan, lalu klik setujui. ChatGPT bisa membaca data dan mengelola SKU Watchlist.",
			"Aktifkan konektor, lalu coba kirim pertanyaan seperti: Tampilkan status sinkronisasi data Open FMCG dan daftar serinya.",
		],
		mcpToolsTitle: "Yang bisa dilakukan ChatGPT",
		mcpToolsBody:
			"ChatGPT bisa melihat daftar seri, membaca data satu seri, melihat forecast, mengecek status data terbaru, serta melihat, menambah, menghapus, dan mereset SKU Watchlist. Perubahan SKU Watchlist diambil aplikasi desktop saat dibuka atau sync berikutnya. ChatGPT tidak bisa menjalankan ingest atau mengubah data lokal.",
		step5Title: "5. Update aplikasi dengan mudah",
		step5Steps: [
			"Buka Pengaturan, lalu klik Cek update.",
			"Kalau ada versi baru, klik tombol unduh untuk membuka halaman rilis atau mengunduh installer.",
			"Pasang installer baru seperti biasa di atas aplikasi lama. Database dan pengaturan lama tidak dihapus.",
			"Saat aplikasi baru dibuka, data lama otomatis disesuaikan dengan versi terbaru.",
		],
		step6Title: "6. Tambah produk ke SKU Watchlist",
		step6Body:
			"Buka halaman Data bagian SKU Watchlist. Isi nama produk, tempel link halaman produk publik yang menampilkan harga, pilih satuan dan kategori, lalu klik Tambah SKU. Sudah ada 12 produk awal di empat kategori: makanan & minuman, kecantikan, kesehatan, dan ibu & bayi. Semua entri bisa dihapus dan watchlist bisa direset. Setelah itu klik Ambil harga SKU untuk mengambil harga terbaru.",
		step7Title: "7. Bersihkan penyimpanan",
		step7Body:
			"Bagian Cache dan penyimpanan menunjukkan berapa ruang yang dipakai database, model, log, dan file sementara. Tombol Bersihkan cache dan log menghapus file yang tidak diperlukan tanpa menghapus data utama atau pengaturan. Tombol Hapus model membebaskan sekitar 509 MB dan model bisa diunduh ulang nanti. Tombol Rapikan database merapikan file database agar lebih hemat ruang.",
		openSettings: "Buka Pengaturan",
		openDashboard: "Kembali ke Harga",
		openRelease: "Buka halaman rilis",
		openTokenPageFailed: "Halaman kunci Cloudflare tidak bisa dibuka otomatis. Salin alamat dash.cloudflare.com/profile/api-tokens ke browser.",
	},
	en: {
		title: "Complete guide",
		subtitle:
			"Simple steps to set up Cloudflare and connect Open FMCG data to ChatGPT. No programming experience needed.",
		localTitle: "1. Data on your computer",
		localBody:
			"Open FMCG keeps the main data on your computer. Importing data, forecasting, and exporting all run on this device.",
		cloudTitle: "2. Online copy",
		cloudBody:
			"To let ChatGPT read the data, Open FMCG makes a small online copy on Cloudflare. Think of it as a safe deposit box on the internet.",
		chatTitle: "3. Read by ChatGPT",
		chatBody:
			"ChatGPT reads that online copy and can manage the SKU watchlist. The original data on your computer stays safe and ChatGPT cannot change it.",
		calloutTitle: "Local address versus online address",
		calloutBody:
			"If the MCP URL contains 127.0.0.1 or localhost, it only works on your own computer. ChatGPT cannot reach that address. After Cloudflare setup succeeds, the address changes to https://...workers.dev/mcp and works with ChatGPT.",
		step1Title: "1. Prepare your Cloudflare account and access key",
		step1Intro:
			"Cloudflare stores the online copy and runs a small server that connects ChatGPT. You need one access key so the app can set everything up for you.",
		openToken: "Open Cloudflare key page",
		step1Steps: [
			"Open the Cloudflare key page with the button below and sign in. A free Cloudflare account is enough.",
			"Click Create Token, then choose Create Custom Token. Give it any name, for example open-fmcg.",
			"Add three permissions: Workers Scripts Edit, D1 Edit, and Account Settings Read. These let the app create the server, online database, and read your account name.",
			"Under Account Resources, choose Include and select your Cloudflare account.",
			"Click Continue to summary, then Create Token. Copy the key shown and keep it somewhere safe for a moment. It is shown only once.",
		],
		accountTitle: "What are Account ID and subdomain?",
		accountBody:
			"Account ID is your Cloudflare account number. The app usually finds it automatically. If you have more than one account, enter Account ID manually. Subdomain is the free Cloudflare address ending in workers.dev. You can leave it empty; the app uses an existing address or creates one automatically.",
		step2Title: "2. Enter the key in Settings",
		step2Steps: [
			"Open Settings and find the Serverless service section.",
			"Paste the Cloudflare key. Account ID and subdomain can stay empty unless requested.",
			"Click Deploy Worker to Cloudflare and wait a moment. The app creates the server, online database, and login settings automatically.",
			"When it succeeds, you will see the Worker name, Account ID, D1 database, a secure MCP URL starting with https://, and the Owner password. Keep the Owner password; you will use it to log in from ChatGPT.",
			"The app also sends the first data copy automatically. If not, click Push snapshot.",
		],
		tokenNote:
			"Your Cloudflare key is not saved on the computer. After closing the app, you only need to enter it again if you want to change the server. Never share keys or local config files, and never commit them to git.",
		devNote:
			"When using scripts/dev.sh, the app runs a local development server. After Cloudflare setup succeeds, open the installed app or run npm run tauri dev from the desktop folder to use the online server.",
		step3Title: "3. Send data to the online copy",
		step3Steps: [
			"Make sure data is already loaded in the app, such as food prices, search trends, stock prices, and financial reports.",
			"Open Settings and click Push snapshot whenever data on your computer changes.",
			"Check the series, observation, and forecast counts in Snapshot & sync to confirm the upload.",
			"ChatGPT can read the online copy and manage the SKU watchlist. Your main data on this computer cannot be changed by ChatGPT.",
		],
		step4Title: "4. Connect to ChatGPT",
		step4Steps: [
			"Copy the MCP URL from Settings. Make sure it starts with https:// and ends with /mcp, not localhost.",
			"Open ChatGPT, go to Settings, then find Connectors or Apps. Choose Advanced settings and Add custom connector. Menu names may vary slightly by ChatGPT version.",
			"Paste the MCP URL as the server URL. If ChatGPT asks for authentication, choose OAuth or Discover.",
			"Your browser opens the Open FMCG login page.",
			"Enter the Owner password shown in Settings and approve. ChatGPT can read data and manage the SKU watchlist.",
			"Enable the connector, then try asking: Show the Open FMCG sync status and list of series.",
		],
		mcpToolsTitle: "What ChatGPT can do",
		mcpToolsBody:
			"ChatGPT can list series, read one series, view forecasts, check data freshness, and view, add, remove, or reset SKU watchlist items. The desktop app pulls SKU watchlist changes on the next launch or sync. ChatGPT cannot run ingestion or change local data.",
		step5Title: "5. Update the app easily",
		step5Steps: [
			"Open Settings and click Check update.",
			"If a new version exists, click the download button to open the release page or download the installer.",
			"Install the new version over the old app as usual. Existing data and settings are not deleted.",
			"When the new version opens, your old data is adjusted to the latest version automatically.",
		],
		step6Title: "6. Add products to the SKU Watchlist",
		step6Body:
			"Open the Data page and go to SKU Watchlist. Enter a product name, paste a public product page link that shows a price, pick a unit and category, then click Add SKU. Twelve starter products cover four categories: food & beverage, beauty, health, and mother & baby. Every entry can be removed and the watchlist can be reset. Then click Fetch SKU prices to collect current prices.",
		step7Title: "7. Clean up storage",
		step7Body:
			"The Cache and storage section shows how much space the database, model, logs, and temporary files use. Clean cache and logs removes unneeded files without deleting your main data or settings. Remove model frees about 509 MB and the model can be downloaded again later. Compact database tidies the database file to save space.",
		openSettings: "Open Settings",
		openDashboard: "Back to Price",
		openRelease: "Open release page",
		openTokenPageFailed: "The Cloudflare key page could not be opened automatically. Copy dash.cloudflare.com/profile/api-tokens into your browser.",
	},
} as const;


let content = $derived(copy[locale]);

async function openUrl(url: string) {
	const opened = await openExternalUrl(url);
	if (!opened) window.alert(content.openTokenPageFailed);
}
</script>

<div class="guide-page">
	<header class="guide-head">
		<div>
			<h1>{content.title}</h1>
			<p>{content.subtitle}</p>
		</div>
		<div class="guide-actions">
			<button type="button" class="btn ghost" onclick={() => onOpenDashboard?.()}>
				{content.openDashboard}
			</button>
			<button type="button" class="btn primary" onclick={() => onOpenSettings?.()}>
				{content.openSettings}
			</button>
		</div>
	</header>

	<section class="flow" aria-label="Data flow">
		<div class="flow-cell">
			<span class="flow-step mono">01</span>
			<h2>{content.localTitle}</h2>
			<p>{content.localBody}</p>
		</div>
		<div class="flow-cell">
			<span class="flow-step mono">02</span>
			<h2>{content.cloudTitle}</h2>
			<p>{content.cloudBody}</p>
		</div>
		<div class="flow-cell">
			<span class="flow-step mono">03</span>
			<h2>{content.chatTitle}</h2>
			<p>{content.chatBody}</p>
		</div>
	</section>

	<aside class="callout">
		<h2>{content.calloutTitle}</h2>
		<p>{content.calloutBody}</p>
	</aside>

	<section class="guide-section">
		<h2>{content.step1Title}</h2>
		<p>{content.step1Intro}</p>
		<ol class="step-list">
			{#each content.step1Steps as step (step)}
				<li>{step}</li>
			{/each}
		</ol>
		<div class="guide-tools">
			<button
				type="button"
				class="btn"
				onclick={() => void openUrl("https://dash.cloudflare.com/profile/api-tokens")}
			>
				{content.openToken}
			</button>
		</div>
		<div class="permissions">
			<h3>{content.accountTitle}</h3>
			<p>{content.accountBody}</p>
			<table>
				<thead>
					<tr>
						<th>Scope</th>
						<th>Permission</th>
					</tr>
				</thead>
				<tbody>
					<tr>
						<td class="mono">Account</td>
						<td class="mono">Workers Scripts: Edit</td>
					</tr>
					<tr>
						<td class="mono">Account</td>
						<td class="mono">D1: Edit</td>
					</tr>
					<tr>
						<td class="mono">Account</td>
						<td class="mono">Account Settings: Read</td>
					</tr>
				</tbody>
			</table>
		</div>
	</section>

	<section class="guide-section">
		<h2>{content.step2Title}</h2>
		<ol class="step-list">
			{#each content.step2Steps as step (step)}
				<li>{step}</li>
			{/each}
		</ol>
		<p class="warning">{content.tokenNote}</p>
		<p class="note">{content.devNote}</p>
	</section>

	<section class="guide-section">
		<h2>{content.step3Title}</h2>
		<ol class="step-list">
			{#each content.step3Steps as step (step)}
				<li>{step}</li>
			{/each}
		</ol>
	</section>

	<section class="guide-section">
		<h2>{content.step4Title}</h2>
		<ol class="step-list">
			{#each content.step4Steps as step (step)}
				<li>{step}</li>
			{/each}
		</ol>
		<p class="note"><strong>{content.mcpToolsTitle}.</strong> {content.mcpToolsBody}</p>
	</section>

	<section class="guide-section split">
		<div>
			<h2>{content.step5Title}</h2>
			<ol class="step-list">
				{#each content.step5Steps as step (step)}
					<li>{step}</li>
				{/each}
			</ol>
		</div>
		<div>
			<h2>{content.step6Title}</h2>
			<p>{content.step6Body}</p>
			<h2 class="second">{content.step7Title}</h2>
			<p>{content.step7Body}</p>
		</div>
	</section>
</div>

<style>
	.guide-page {
		width: 100%;
		max-width: 1280px;
		margin: 0 auto;
		padding: 24px 32px 40px;
		display: flex;
		flex-direction: column;
		gap: 0;
	}

	.guide-head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px 24px;
		padding-bottom: 20px;
		border-bottom: 1px solid var(--line);
	}

	.guide-head h1 {
		font-family: var(--display);
		font-size: clamp(24px, 2.2vw, 30px);
		font-weight: 600;
		line-height: 1.1;
		letter-spacing: -0.02em;
	}

	.guide-head p {
		margin-top: 8px;
		max-width: 680px;
		font-size: 13px;
		line-height: 1.5;
		color: var(--muted);
	}

	.guide-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.flow {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		border-bottom: 1px solid var(--line);
	}

	.flow-cell {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 20px 24px;
		min-width: 0;
	}

	.flow-cell:first-child {
		padding-left: 0;
	}

	.flow-cell + .flow-cell {
		border-left: 1px solid var(--line);
	}

	.flow-step {
		font-size: 11px;
		color: var(--amber);
	}

	.flow-cell h2,
	.guide-section h2,
	.callout h2 {
		font-family: var(--display);
		font-size: 16px;
		font-weight: 600;
		line-height: 1.25;
	}

	.flow-cell p,
	.guide-section p,
	.callout p {
		font-size: 13px;
		line-height: 1.55;
		color: var(--text-2);
	}

	.callout {
		margin: 20px 0 0;
		padding: 14px 16px;
		border-left: 2px solid var(--amber);
		background: var(--surface);
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.guide-section {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 24px 0;
		border-bottom: 1px solid var(--line);
	}

	.guide-section.split {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 32px;
		border-bottom: 0;
	}

	.guide-section.split > div {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.guide-section .second {
		margin-top: 12px;
	}

	.step-list {
		margin: 0;
		padding-left: 20px;
		display: flex;
		flex-direction: column;
		gap: 8px;
		font-size: 13px;
		line-height: 1.5;
		color: var(--text-2);
	}

	.step-list li::marker {
		font-family: var(--mono);
		font-size: 11px;
		color: var(--amber);
	}

	.guide-tools {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.permissions {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-top: 16px;
		border-top: 1px solid var(--line-soft);
	}

	.permissions h3 {
		font-family: var(--display);
		font-size: 14px;
		font-weight: 600;
	}

	.permissions table {
		width: 100%;
		border-collapse: collapse;
		font-size: 12px;
	}

	.permissions th,
	.permissions td {
		padding: 8px 10px;
		border-top: 1px solid var(--line);
		text-align: left;
	}

	.permissions th {
		font-family: var(--mono);
		font-size: 11px;
		font-weight: 500;
		color: var(--muted);
	}

	.warning,
	.note {
		padding: 10px 12px;
		border-left: 2px solid var(--line-strong);
		background: var(--surface);
	}

	.warning {
		border-left-color: var(--orange);
	}

	.warning::before {
		content: "Penting: ";
		color: var(--orange);
	}

	:global([lang="en"]) .warning::before {
		content: "Important: ";
	}

	@media (max-width: 900px) {
		.guide-page {
			padding: 20px 16px 32px;
		}

		.flow,
		.guide-section.split {
			grid-template-columns: minmax(0, 1fr);
		}

		.flow-cell,
		.flow-cell:first-child {
			padding: 16px 0;
		}

		.flow-cell + .flow-cell {
			border-left: 0;
			border-top: 1px solid var(--line);
		}

		.guide-section.split {
			gap: 20px;
		}
	}
</style>
