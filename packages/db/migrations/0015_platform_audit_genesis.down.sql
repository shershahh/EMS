-- Reverses 0015 only while the chain is still at genesis (never deletes a head that has chained events).
DELETE FROM control.platform_audit_head WHERE id = 1 AND last_seq = 0;
