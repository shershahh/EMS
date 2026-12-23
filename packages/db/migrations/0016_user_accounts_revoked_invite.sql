-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0016_user_accounts_revoked_invite.down.sql
-- D-05 / DEV-R0-I1 (Docs/decisions/R0-DELEGATED-DECISIONS.md): an INVITED account that is revoked becomes
-- DEACTIVATED without ever having linked an IdP subject or a person. 0008 (LLD-R0-DB-010) only allows
-- `status = 'INVITED' OR (idp_subject IS NOT NULL AND person_id IS NOT NULL)`; the relaxed form is
-- `status IN ('INVITED','DEACTIVATED') OR (...)`. Additive relaxation of a CHECK: no data changes, every existing row
-- still satisfies it. The unique e-mail index already excludes DEACTIVATED, so a revoked address can be re-invited.
-- The constraint is table-level and unnamed in 0008, so it is located by its definition rather than by an assumed name.
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c
    FROM pg_constraint
   WHERE conrelid = 'app.user_accounts'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%idp_subject IS NOT NULL%person_id IS NOT NULL%';
  IF c IS NULL THEN RAISE EXCEPTION '0016: user_accounts identity CHECK not found'; END IF;
  EXECUTE format('ALTER TABLE app.user_accounts DROP CONSTRAINT %I', c);
END $$;

ALTER TABLE app.user_accounts
  ADD CONSTRAINT user_accounts_identity_link_check
  CHECK (status IN ('INVITED','DEACTIVATED') OR (idp_subject IS NOT NULL AND person_id IS NOT NULL));
