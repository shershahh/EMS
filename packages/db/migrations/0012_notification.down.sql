-- Rollback of 0012_notification.sql (R0 LLD §6.4: "drop"). RESTRICT, so it fails rather than
-- cascading if a later migration still references these tables. Reverse creation order.
DROP TABLE app.push_subscriptions RESTRICT;
DROP TABLE app.notifications RESTRICT;
DROP TABLE app.notification_template_overrides RESTRICT;
DROP TABLE app.notification_channel_configs RESTRICT;
