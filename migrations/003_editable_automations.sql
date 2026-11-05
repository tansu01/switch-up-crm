INSERT INTO app_settings (setting_key,setting_value)
VALUES ('email_signature','')
ON DUPLICATE KEY UPDATE setting_key=VALUES(setting_key);

ALTER TABLE automation_rules
  ADD UNIQUE KEY uq_automation_rules_schedule
  (appointment_type,trigger_type,offset_minutes,channel);
