CREATE TABLE admins (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  email VARCHAR(254) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_admins_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE admin_sessions (
  token_hash CHAR(64) NOT NULL,
  admin_id BIGINT UNSIGNED NOT NULL,
  csrf_token CHAR(64) NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  last_seen_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  ip_hash CHAR(64) NULL,
  user_agent VARCHAR(500) NULL,
  PRIMARY KEY (token_hash),
  KEY idx_admin_sessions_expiry (expires_at),
  CONSTRAINT fk_admin_sessions_admin FOREIGN KEY (admin_id) REFERENCES admins (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE clients (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  first_name VARCHAR(120) NULL,
  last_name VARCHAR(120) NULL,
  full_name_original VARCHAR(255) NULL,
  primary_email VARCHAR(254) NULL,
  primary_phone VARCHAR(40) NULL,
  issue_summary TEXT NULL,
  business_name VARCHAR(255) NULL,
  company_name VARCHAR(255) NULL,
  source VARCHAR(50) NOT NULL DEFAULT 'manual',
  priority VARCHAR(20) NOT NULL DEFAULT 'normal',
  status VARCHAR(40) NOT NULL DEFAULT 'New lead',
  is_legacy TINYINT(1) NOT NULL DEFAULT 0,
  do_not_contact TINYINT(1) NOT NULL DEFAULT 0,
  email_preference VARCHAR(20) NOT NULL DEFAULT 'unknown',
  sms_preference VARCHAR(20) NOT NULL DEFAULT 'unknown',
  consent_source VARCHAR(255) NULL,
  consent_recorded_at DATETIME(6) NULL,
  archived_at DATETIME(6) NULL,
  original_created_at DATETIME(6) NULL,
  original_last_activity_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_clients_list (archived_at, is_legacy, priority, updated_at),
  KEY idx_clients_status (status),
  KEY idx_clients_source (source),
  KEY idx_clients_email (primary_email),
  KEY idx_clients_phone (primary_phone),
  FULLTEXT KEY ft_clients_search (first_name, last_name, primary_email, primary_phone, business_name, company_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE client_contacts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id BIGINT UNSIGNED NOT NULL,
  contact_type VARCHAR(10) NOT NULL,
  original_value VARCHAR(500) NOT NULL,
  normalized_value VARCHAR(500) NULL,
  is_primary TINYINT(1) NOT NULL DEFAULT 0,
  is_valid TINYINT(1) NULL,
  permission_state VARCHAR(20) NOT NULL DEFAULT 'unknown',
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_client_contacts_client (client_id, contact_type),
  KEY idx_client_contacts_normalized (normalized_value(191)),
  CONSTRAINT fk_client_contacts_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE client_source_identities (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id BIGINT UNSIGNED NOT NULL,
  source_system VARCHAR(50) NOT NULL,
  external_contact_id VARCHAR(255) NOT NULL,
  source_row_reference VARCHAR(255) NULL,
  raw_metadata JSON NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_source_identity (source_system, external_contact_id),
  KEY idx_source_identity_client (client_id),
  CONSTRAINT fk_source_identity_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE tags (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  normalized_name VARCHAR(120) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tags_normalized (normalized_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE client_tags (
  client_id BIGINT UNSIGNED NOT NULL,
  tag_id BIGINT UNSIGNED NOT NULL,
  source VARCHAR(50) NOT NULL DEFAULT 'manual',
  original_text VARCHAR(255) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (client_id, tag_id),
  CONSTRAINT fk_client_tags_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_client_tags_tag FOREIGN KEY (tag_id) REFERENCES tags (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE appointments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id BIGINT UNSIGNED NOT NULL,
  appointment_type VARCHAR(30) NOT NULL,
  booking_source VARCHAR(30) NOT NULL DEFAULT 'manual',
  booked_at DATETIME(6) NULL,
  starts_at DATETIME(6) NOT NULL,
  ends_at DATETIME(6) NOT NULL,
  invitee_timezone VARCHAR(100) NULL,
  booking_state VARCHAR(20) NOT NULL DEFAULT 'scheduled',
  attendance_outcome VARCHAR(20) NOT NULL DEFAULT 'unknown',
  location VARCHAR(500) NULL,
  meeting_link VARCHAR(1000) NULL,
  notes TEXT NULL,
  issue_answer TEXT NULL,
  calendly_event_uri VARCHAR(500) NULL,
  calendly_invitee_uri VARCHAR(500) NULL,
  calendly_event_type_uri VARCHAR(500) NULL,
  calendly_cancel_url VARCHAR(1000) NULL,
  calendly_reschedule_url VARCHAR(1000) NULL,
  calendly_payload JSON NULL,
  superseded_by_id BIGINT UNSIGNED NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_appointments_calendly_invitee (calendly_invitee_uri),
  KEY idx_appointments_client (client_id, starts_at),
  KEY idx_appointments_upcoming (booking_state, starts_at),
  CONSTRAINT fk_appointments_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_appointments_superseded FOREIGN KEY (superseded_by_id) REFERENCES appointments (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE interactions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id BIGINT UNSIGNED NOT NULL,
  appointment_id BIGINT UNSIGNED NULL,
  occurred_at DATETIME(6) NOT NULL,
  recorded_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  activity_type VARCHAR(40) NOT NULL,
  channel VARCHAR(20) NULL,
  notes TEXT NULL,
  outcome VARCHAR(255) NULL,
  origin VARCHAR(20) NOT NULL DEFAULT 'admin',
  admin_id BIGINT UNSIGNED NULL,
  metadata JSON NULL,
  PRIMARY KEY (id),
  KEY idx_interactions_client (client_id, occurred_at),
  CONSTRAINT fk_interactions_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_interactions_appointment FOREIGN KEY (appointment_id) REFERENCES appointments (id) ON DELETE SET NULL,
  CONSTRAINT fk_interactions_admin FOREIGN KEY (admin_id) REFERENCES admins (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE client_status_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id BIGINT UNSIGNED NOT NULL,
  previous_status VARCHAR(40) NULL,
  new_status VARCHAR(40) NOT NULL,
  changed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  origin VARCHAR(20) NOT NULL DEFAULT 'admin',
  admin_id BIGINT UNSIGNED NULL,
  notes VARCHAR(500) NULL,
  PRIMARY KEY (id),
  KEY idx_status_history_client (client_id, changed_at),
  CONSTRAINT fk_status_history_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_status_history_admin FOREIGN KEY (admin_id) REFERENCES admins (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE follow_ups (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id BIGINT UNSIGNED NOT NULL,
  action VARCHAR(120) NOT NULL,
  due_at DATETIME(6) NOT NULL,
  notes TEXT NULL,
  state VARCHAR(20) NOT NULL DEFAULT 'open',
  completed_at DATETIME(6) NULL,
  created_by_admin_id BIGINT UNSIGNED NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_followups_due (state, due_at),
  KEY idx_followups_client (client_id),
  CONSTRAINT fk_followups_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_followups_admin FOREIGN KEY (created_by_admin_id) REFERENCES admins (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE message_templates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  template_key VARCHAR(80) NOT NULL,
  name VARCHAR(160) NOT NULL,
  channel VARCHAR(10) NOT NULL,
  subject_template VARCHAR(500) NULL,
  body_template TEXT NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_message_templates_key (template_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE automation_rules (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  rule_key VARCHAR(80) NOT NULL,
  name VARCHAR(160) NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  appointment_type VARCHAR(30) NOT NULL,
  trigger_type VARCHAR(40) NOT NULL,
  offset_minutes INT NOT NULL DEFAULT 0,
  channel VARCHAR(10) NOT NULL,
  template_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_automation_rules_key (rule_key),
  CONSTRAINT fk_automation_rules_template FOREIGN KEY (template_id) REFERENCES message_templates (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE message_jobs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  appointment_id BIGINT UNSIGNED NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  rule_id BIGINT UNSIGNED NOT NULL,
  channel VARCHAR(10) NOT NULL,
  recipient VARCHAR(500) NULL,
  scheduled_for DATETIME(6) NOT NULL,
  state VARCHAR(30) NOT NULL DEFAULT 'queued',
  attempt_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  locked_at DATETIME(6) NULL,
  lock_token CHAR(36) NULL,
  provider_message_id VARCHAR(255) NULL,
  last_error VARCHAR(1000) NULL,
  sent_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_message_jobs_once (appointment_id, rule_id),
  KEY idx_message_jobs_worker (state, scheduled_for),
  CONSTRAINT fk_message_jobs_appointment FOREIGN KEY (appointment_id) REFERENCES appointments (id) ON DELETE CASCADE,
  CONSTRAINT fk_message_jobs_client FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  CONSTRAINT fk_message_jobs_rule FOREIGN KEY (rule_id) REFERENCES automation_rules (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE message_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  message_job_id BIGINT UNSIGNED NOT NULL,
  event_type VARCHAR(30) NOT NULL,
  provider_message_id VARCHAR(255) NULL,
  details JSON NULL,
  occurred_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_message_events_job (message_job_id, occurred_at),
  CONSTRAINT fk_message_events_job FOREIGN KEY (message_job_id) REFERENCES message_jobs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sync_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  integration VARCHAR(30) NOT NULL,
  started_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  completed_at DATETIME(6) NULL,
  state VARCHAR(20) NOT NULL DEFAULT 'running',
  records_seen INT UNSIGNED NOT NULL DEFAULT 0,
  records_created INT UNSIGNED NOT NULL DEFAULT 0,
  records_updated INT UNSIGNED NOT NULL DEFAULT 0,
  records_flagged INT UNSIGNED NOT NULL DEFAULT 0,
  error_summary VARCHAR(1000) NULL,
  cursor_data JSON NULL,
  PRIMARY KEY (id),
  KEY idx_sync_runs_integration (integration, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sync_issues (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sync_run_id BIGINT UNSIGNED NULL,
  integration VARCHAR(30) NOT NULL,
  external_reference VARCHAR(500) NULL,
  issue_type VARCHAR(80) NOT NULL,
  details JSON NULL,
  resolved_at DATETIME(6) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY idx_sync_issues_open (resolved_at, created_at),
  CONSTRAINT fk_sync_issues_run FOREIGN KEY (sync_run_id) REFERENCES sync_runs (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE import_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  batch_reference CHAR(36) NOT NULL,
  source_system VARCHAR(50) NOT NULL,
  filename VARCHAR(500) NULL,
  state VARCHAR(20) NOT NULL DEFAULT 'staged',
  total_rows INT UNSIGNED NOT NULL DEFAULT 0,
  imported_rows INT UNSIGNED NOT NULL DEFAULT 0,
  updated_rows INT UNSIGNED NOT NULL DEFAULT 0,
  skipped_rows INT UNSIGNED NOT NULL DEFAULT 0,
  unresolved_rows INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  committed_at DATETIME(6) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_import_batches_reference (batch_reference)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE import_staging_rows (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  import_batch_id BIGINT UNSIGNED NOT NULL,
  source_row_reference VARCHAR(255) NOT NULL,
  raw_data JSON NOT NULL,
  mapped_data JSON NULL,
  state VARCHAR(30) NOT NULL DEFAULT 'pending_review',
  matched_client_id BIGINT UNSIGNED NULL,
  review_notes TEXT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_import_row (import_batch_id, source_row_reference),
  KEY idx_import_staging_state (import_batch_id, state),
  CONSTRAINT fk_import_staging_batch FOREIGN KEY (import_batch_id) REFERENCES import_batches (id) ON DELETE CASCADE,
  CONSTRAINT fk_import_staging_client FOREIGN KEY (matched_client_id) REFERENCES clients (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE app_settings (
  setting_key VARCHAR(100) NOT NULL,
  setting_value TEXT NULL,
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (setting_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO message_templates (template_key, name, channel, subject_template, body_template, active) VALUES
('intro_acknowledgement', 'Intro booking acknowledgement', 'email', 'Your Switch-Up appointment', 'Hi {{first_name}},\n\nYour {{appointment_type}} is booked for {{appointment_date}} at {{appointment_time}} ({{timezone}}).\n\nThis template is awaiting approval.', 0),
('appointment_email_reminder', '24-hour appointment reminder', 'email', 'Reminder: your Switch-Up appointment', 'Hi {{first_name}},\n\nThis is a reminder that your {{appointment_type}} is scheduled for {{appointment_date}} at {{appointment_time}} ({{timezone}}).\n\nThis template is awaiting approval.', 0),
('appointment_sms_reminder', 'One-hour appointment reminder', 'sms', NULL, 'Reminder: your Switch-Up {{appointment_type}} is at {{appointment_time}} ({{timezone}}). This template is awaiting approval.', 0);

INSERT INTO automation_rules (rule_key, name, enabled, appointment_type, trigger_type, offset_minutes, channel, template_id)
SELECT 'intro_acknowledgement', 'Intro acknowledgement after sync', 0, 'intro_call', 'booking_captured', 0, 'email', id FROM message_templates WHERE template_key = 'intro_acknowledgement';
INSERT INTO automation_rules (rule_key, name, enabled, appointment_type, trigger_type, offset_minutes, channel, template_id)
SELECT 'appointment_email_24h', 'Appointment email reminder 24 hours before', 0, 'all', 'before_appointment', -1440, 'email', id FROM message_templates WHERE template_key = 'appointment_email_reminder';
INSERT INTO automation_rules (rule_key, name, enabled, appointment_type, trigger_type, offset_minutes, channel, template_id)
SELECT 'appointment_sms_1h', 'Appointment SMS reminder one hour before', 0, 'all', 'before_appointment', -60, 'sms', id FROM message_templates WHERE template_key = 'appointment_sms_reminder';

INSERT INTO app_settings (setting_key, setting_value) VALUES
('business_timezone', 'Australia/Brisbane'),
('calendly_sync_interval_minutes', '5'),
('message_worker_interval_minutes', '1'),
('upcoming_dashboard_days', '7');
