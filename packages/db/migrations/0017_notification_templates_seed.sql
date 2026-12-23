-- ems:phase expand
-- ems:reversible yes
-- ems:rollback 0017_notification_templates_seed.down.sql
-- 0017 — ref.notification_templates seed N1 (R0 LLD §17 S11 "templates EN/HI"; decision D-04,
-- Docs/decisions/R0-DELEGATED-DECISIONS.md). Seed only the template keys the LLD flows reference:
--   * invite.admin  — first Tenant Admin invitation (PV-06 inviteFirstAdmin);
--   * security.lock — tenant entered SECURITY_LOCK (TL transition).
-- EN neutral transactional text; HI translation with the same meaning. DRAFT COPY: final user-facing and
-- legal wording is a product decision (BLOCKERS N1-copy). Channel EMAIL (HTML; variables are HTML-escaped
-- by the renderer). [DERIVED, CONF-IMPL-R0-S11-06] both templates are `critical = true`: the first-admin
-- invite is sent while the tenant is still PROVISIONED/TRIAL and a security-lock notice is sent while the
-- tenant is SECURITY_LOCK; the capability matrix (0003) would suppress non-critical mail in those states
-- (R0 LLD §11.2 "critical templates ignore preferences"; dispatcher: critical bypasses
-- OUTBOUND_NOTIFY_NONCRITICAL). Categories: invite.admin SYSTEM, security.lock SECURITY (CHECK in 0002).

INSERT INTO ref.notification_templates (key, version, channel, locale, subject, body, category, critical, variables) VALUES
('invite.admin', 1, 'EMAIL', 'en',
 'You have been invited to {{tenantName}}',
 '<p>You have been invited as an administrator of {{tenantName}}.</p><p>Use this link to accept the invitation: <a href="{{inviteLink}}">{{inviteLink}}</a></p><p>The link expires on {{expiresAt}}.</p>',
 'SYSTEM', true, ARRAY['tenantName','inviteLink','expiresAt']),
('invite.admin', 1, 'EMAIL', 'hi',
 'आपको {{tenantName}} में आमंत्रित किया गया है',
 '<p>आपको {{tenantName}} के प्रशासक के रूप में आमंत्रित किया गया है।</p><p>आमंत्रण स्वीकार करने के लिए इस लिंक का उपयोग करें: <a href="{{inviteLink}}">{{inviteLink}}</a></p><p>यह लिंक {{expiresAt}} को समाप्त हो जाएगा।</p>',
 'SYSTEM', true, ARRAY['tenantName','inviteLink','expiresAt']),
('security.lock', 1, 'EMAIL', 'en',
 'Security lock on {{tenantName}}',
 '<p>The account {{tenantName}} has been placed under a security lock. Most actions are unavailable until the lock is lifted.</p><p>Contact your platform administrator for details.</p>',
 'SECURITY', true, ARRAY['tenantName']),
('security.lock', 1, 'EMAIL', 'hi',
 '{{tenantName}} पर सुरक्षा लॉक',
 '<p>{{tenantName}} खाते पर सुरक्षा लॉक लगा दिया गया है। लॉक हटाए जाने तक अधिकांश क्रियाएँ उपलब्ध नहीं हैं।</p><p>विवरण के लिए अपने प्लेटफ़ॉर्म प्रशासक से संपर्क करें।</p>',
 'SECURITY', true, ARRAY['tenantName']);
