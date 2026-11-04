INSERT INTO message_templates
  (template_key,name,channel,subject_template,body_template,active)
VALUES
  ('manual_appointment_confirmation','Manual appointment confirmation','email',
   'Your Switch-Up {{appointment_type}}',
   'Hi {{first_name}},\n\nYour {{appointment_type}} is scheduled for {{appointment_date}} at {{appointment_time}} ({{timezone}}).\n\nLocation: {{location}}\nMeeting link: {{meeting_link}}\n\nThis template is awaiting approval.',0)
ON DUPLICATE KEY UPDATE name=VALUES(name),subject_template=VALUES(subject_template),body_template=VALUES(body_template);

INSERT INTO automation_rules
  (rule_key,name,enabled,appointment_type,trigger_type,offset_minutes,channel,template_id)
SELECT
  'manual_appointment_confirmation','Manual appointment confirmation',0,'all',
  'manual_appointment_created',0,'email',id
FROM message_templates WHERE template_key='manual_appointment_confirmation'
ON DUPLICATE KEY UPDATE name=VALUES(name),template_id=VALUES(template_id);
