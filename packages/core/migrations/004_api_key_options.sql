-- Keys carry their product's prefix (e.g. edp_live_...), so a leaked key can be traced to a product.
alter table products add column key_prefix text not null default 'sk';
-- Optional expiry; null means the key works until it is revoked.
alter table api_keys add column expires_at timestamptz;
