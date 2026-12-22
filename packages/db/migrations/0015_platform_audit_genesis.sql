-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0015_platform_audit_genesis.down.sql
-- S04-C3 / CONF-IMPL-R0-12: seed the platform audit chain genesis head (decision "genesis").
-- control_rw holds only SELECT, UPDATE on control.platform_audit_head (0003), so the single head row
-- must be created by the migrator. Genesis = seq 0, last_hash = 32 zero bytes (same convention as the
-- tenant chain, canonical.ts GENESIS_HASH). Additive; no frozen migration is edited.
INSERT INTO control.platform_audit_head (id, last_seq, last_hash)
VALUES (1, 0, decode(repeat('00', 32), 'hex'))
ON CONFLICT (id) DO NOTHING;
