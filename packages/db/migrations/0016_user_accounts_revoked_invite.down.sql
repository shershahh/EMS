-- Restores the 0008 CHECK. Fails (by design) while a never-linked DEACTIVATED account exists: those rows are revoked
-- invitations and must not be silently rewritten or deleted.
ALTER TABLE app.user_accounts DROP CONSTRAINT user_accounts_identity_link_check;
ALTER TABLE app.user_accounts
  ADD CONSTRAINT user_accounts_check
  CHECK (status = 'INVITED' OR (idp_subject IS NOT NULL AND person_id IS NOT NULL));
