# Urunan — donasi yang dananya dipegang kontrak

Penggalangan dana on-chain di Sepolia. Dana donatur masuk ke kontrak, bukan ke
rekening pembuat. Target dan tenggat ditegakkan kode.

## Masalah

Platform donasi biasa meminta kepercayaan penuh ke operator: dana bisa dipakai
sebelum target tercapai, campaign bisa dihapus, dan tidak ada yang tahu ke mana
uang pergi. Di sini kontrak memegang dua janji yang bisa dicek siapa pun:

1. Dana tidak bisa dipakai pembuat sebelum target tercapai.
2. Kalau target tidak tercapai, donatur bisa menarik dananya kembali.

## Aturan kontrak (`src/Urunan.sol`)

| aturan | nilai |
|---|---|
| buat campaign | `createCampaign(title, description, imageUrl, goal, duration)` |
| durasi | 60 detik – 30 hari |
| judul / deskripsi / URL gambar | maks 100 / 500 / 300 karakter |
| donasi | sebelum `deadline`, `msg.value > 0`, maks 200 karakter catatan |
| pembuat tidak bisa donasi | `creator cannot donate` |
| target tercapai, setelah deadline | `withdraw(id)` — **siapa pun boleh memanggil**, uang tetap ke pembuat, sekali saja |
| payout gagal (creator kontrak menolak ETH) | dicatat di `pendingProceeds`, pembuat tarik lewat `claimProceeds(id)` |
| target tidak tercapai, setelah deadline | tiap donatur `claimRefund(id)` — jumlahkan semua donasinya ke campaign itu |
| withdraw saat gagal | ditolak (`goal not reached`) |
| refund saat target tercapai | ditolak (`goal reached`) |
| admin / owner | **tidak ada**. Tidak ada fungsi sweep atau upgrade |
| reentrancy | `nonReentrant` + checks-effects-interactions di `withdraw`, `claimProceeds`, `claimRefund` |

## Keputusan desain (dan pelajaran dari auction)

| keputusan | alasan |
|---|---|
| **Satu kontrak + mapping**, bukan factory | `createCampaign` hanya ±200k gas, bukan 12 juta seperti `createAuction` |
| `withdraw` boleh siapa pun | memperbaiki `onlySeller` di Auction: dana tidak telantar kalau pembuat hilang |
| Refund pola **pull** | refund otomatis (push) untuk banyak donatur = O(n) gas → bisa gagal / di-DoS. Satu donatur, satu transaksi |
| Pembuat tidak bisa donasi | menutup trik "donasi ke diri sendiri untuk memicu target". (Catatan jujur: wallet lain masih bisa; pencegahan sungguhan butuh biaya/verifikasi) |
| Tanpa admin | tidak ada yang bisa mengambil dana, termasuk pembuat |

## Arsitektur

```
create/donate/withdraw/refund  →  Urunan.sol (Sepolia)
                                       │ events
                                       ▼
                        NestJS indexer ─► Postgres
                                       │
                                       ▼
  `/`  ← API: daftar, filter, urutan, donor wall, statistik
  `/c/[id]` ← status uang (raised, refundable, withdrawable) dibaca LANGSUNG dari chain
```

Aturan: **daftar & agregasi dari indexer; keputusan uang dari chain.**
Tombol Donasi / Tarik donasi / Cairkan selalu memeriksa chain, bukan cache.

## Event

| event | isi |
|---|---|
| `CampaignCreated(indexed id, indexed creator, title, goal, deadline)` | satu per campaign |
| `Donated(indexed id, indexed donor, amount, raised, note)` | `note` di log, bukan storage |
| `Withdrawn(indexed id, indexed creator, amount)` | finalisasi |
| `ProceedsClaimed(indexed id, amount)` | payout fallback |
| `Refunded(indexed id, indexed donor, amount)` | refund |

## Backend (NestJS + Postgres)

Skema:

```sql
create table campaigns (
  id           bigint primary key,
  creator      text not null,
  title        text not null,
  description  text not null,
  image_url    text not null,
  goal         numeric(78,0) not null,
  deadline     bigint not null,        -- unix seconds
  block_number bigint not null,
  block_hash   text not null,
  tx_hash      text not null,
  log_index    int not null
);

create table donations (
  id           bigserial primary key,
  campaign_id  bigint not null references campaigns(id),
  donor        text not null,
  amount       numeric(78,0) not null,
  note         text not null default '',
  block_number bigint not null,
  block_hash   text not null,
  tx_hash      text not null,
  log_index    int not null,
  unique (tx_hash, log_index)
);

create table withdrawals (
  campaign_id  bigint primary key references campaigns(id),
  caller       text not null,
  amount       numeric(78,0) not null,
  block_number bigint not null,
  tx_hash      text not null,
  log_index    int not null
);

create table refunds (
  id           bigserial primary key,
  campaign_id  bigint not null references campaigns(id),
  donor        text not null,
  amount       numeric(78,0) not null,
  block_number bigint not null,
  tx_hash      text not null,
  log_index    int not null,
  unique (tx_hash, log_index)
);

create table indexer_state (
  id             int primary key default 1,
  last_block     bigint not null,
  last_block_hash text not null,
  updated_at     timestamptz not null default now()
);
```

Semua nominal wei disimpan `numeric(78,0)` (bigint tidak cukup untuk 2^256).
Indexer menyalin pola guestbook: batch `getLogs`, insert idempoten, rewind reorg.

Endpoint:

| route | isi |
|---|---|
| `GET /campaigns?status=active\|success\|failed&sort=newest\|ending\|most-funded&limit&offset` | daftar dari Postgres |
| `GET /campaigns/:id` | detail + statistik (raised, donor count, total catatan) |
| `GET /campaigns/:id/donations?limit=` | donor wall terbaru |
| `GET /health` | `{ ok, lastIndexedBlock, chainHead, lag }` |

Status dihitung di query: `active` jika `now < deadline`, `success` jika lewat
deadline dan `raised >= goal`, `failed` jika lewat deadline dan `raised < goal`.

## Frontend (Next.js + wagmi + viem)

| route | isi |
|---|---|
| `/` | grid campaign: gambar (fallback kalau rusak), progress bar, `terkumpul / target`, countdown, badge status; tab filter; empty state |
| `/create` | form: judul, deskripsi, URL gambar (https saja), target ETH, durasi → satu transaksi → redirect ke detail |
| `/c/[id]` | detail: progress besar, countdown, form donasi + catatan, donor wall (dari API), tombol **Cairkan** (semua orang, setelah deadline, target tercapai) atau **Tarik donasi** (donatur, campaign gagal) |

Status uang (`getCampaign`, `refundable`, `pendingProceeds`) dibaca langsung dari
kontrak lewat RPC; daftar & donor wall dari API.

## Demo (90 detik, 2 akun)

Persiapan: buat dua campaign sebelum presentasi.

- **Aktif**: "Buku untuk Perpustakaan SD" — target `0.01 ETH`, 30 menit.
- **Gagal**: "Bantuan Banjir" — target `0.05 ETH`, donasi hanya `0.001 ETH`, sudah lewat deadline.

1. Buka campaign aktif: progress 40%, sisa waktu, donor wall berisi.
2. Donasi `0.001 ETH` + catatan "Semoga bermanfaat" → progress naik, donor wall
   bertambah (dari indexer), tunjukkan tx.
3. Buka campaign gagal → tombol **Tarik donasi** muncul untuk donatur → klik →
   saldo kontrak turun, saldo wallet naik (lihat *Internal Txns* di Etherscan).
4. Buka campaign yang tercapai setelah deadline → tunjukkan tombol **Cairkan**
   muncul untuk siapa pun: "Saya tidak perlu ada untuk mencairkan."
5. Penutup: "Saya tidak bisa pakai dana sebelum target tercapai, tidak bisa
   menghapus campaign. Kalau saya kabur, donatur tetap bisa menarik dananya."

## Batasan yang diakui

- Refund yang tidak di-claim tetap menganggur di kontrak; tanpa admin tidak ada
  yang bisa menyapu. Itu konsekuensi dari "tidak ada yang bisa mengambil dana".
- Target tercapai ≠ dana dipakai benar. Kontrak menjamin target, bukan penggunaan.
  Perbaikan produk: pencairan bertahap (milestone).
- Donatur bisa donasi dari wallet lain milik pembuat untuk memicu target (Sybil
  self-funding). Pencegahan sungguhan butuh biaya platform/verifikasi.
- Payout ke creator contract yang selalu menolak ETH akan tertahan di
  `pendingProceeds` sampai kontrak itu bisa menerima.
- Hanya ETH native. Di mainnet perlu stablecoin (ERC-20) dan fiat on-ramp.
- Belum diaudit. Tanpa moderasi: siapa pun bisa membuat campaign.
