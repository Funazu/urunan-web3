-- Urunan indexer schema. Idempotent: aman dijalankan ulang.
create table if not exists campaigns (
  id           bigint primary key,
  creator      text not null,
  title        text not null,
  description  text not null,
  image_url    text not null,
  goal         numeric(78,0) not null,
  deadline     bigint not null,
  block_number bigint not null,
  block_hash   text not null,
  tx_hash      text not null,
  log_index    int not null
);

create table if not exists donations (
  id           bigserial primary key,
  campaign_id  bigint not null references campaigns(id),
  donor        text not null,
  amount       numeric(78,0) not null,
  note         text not null default '',
  block_number bigint not null,
  block_hash   text not null,
  block_time   timestamptz not null,
  tx_hash      text not null,
  log_index    int not null,
  unique (tx_hash, log_index)
);
create index if not exists donations_campaign_idx on donations (campaign_id, id desc);

create table if not exists withdrawals (
  campaign_id  bigint primary key references campaigns(id),
  caller       text not null,
  amount       numeric(78,0) not null,
  block_number bigint not null,
  tx_hash      text not null,
  log_index    int not null
);

create table if not exists refunds (
  id           bigserial primary key,
  campaign_id  bigint not null references campaigns(id),
  donor        text not null,
  amount       numeric(78,0) not null,
  block_number bigint not null,
  tx_hash      text not null,
  log_index    int not null,
  unique (tx_hash, log_index)
);

create table if not exists indexer_state (
  id              int primary key default 1,
  last_block      bigint not null,
  last_block_hash text not null default '',
  updated_at      timestamptz not null default now()
);
