-- Down for 0017: remove exactly the rows the up migration inserted.
DELETE FROM ref.notification_templates
 WHERE version = 1 AND channel = 'EMAIL' AND locale IN ('en','hi') AND key IN ('invite.admin','security.lock');
