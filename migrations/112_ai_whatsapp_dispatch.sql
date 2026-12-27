-- Additive, opt-in only. Does not grant any agent scope, enable provider flags,
-- approve Meta templates, send external traffic, or modify existing routing.
INSERT INTO public.ai_capabilities(capability_key,business_title,business_description,department,permission_key,risk_level,lifecycle,execution_enabled,last_verified_at)
VALUES ('comm.whatsapp.dispatch','Scoped WhatsApp messaging','Preview and prepare bounded WhatsApp audiences for owner approval','Communications','comm.worker.manage','high','available',TRUE,clock_timestamp())
ON CONFLICT(capability_key) DO NOTHING;

INSERT INTO public.communication_message_types(message_type,display_name,description,message_category,is_security_critical,retry_budget,default_channels,requires_consent,respects_marketing_opt_out)
VALUES
('ai.whatsapp.payment_reminder','AI WhatsApp payment reminder','Issued receivables and verified receiving account','reminder',FALSE,2,ARRAY['whatsapp'],TRUE,FALSE),
('ai.whatsapp.payment_thanks','AI WhatsApp payment receipt notice','Confirmed payment and receipt reference','transactional',FALSE,2,ARRAY['whatsapp'],TRUE,FALSE),
('ai.whatsapp.wash_completed','AI WhatsApp completed wash notice','Canonical completed vehicle wash','transactional',FALSE,2,ARRAY['whatsapp'],TRUE,FALSE),
('ai.whatsapp.service_offer','AI WhatsApp service offer','Explicitly consented audience and approved marketing template','marketing',FALSE,1,ARRAY['whatsapp'],TRUE,TRUE)
ON CONFLICT(message_type) DO NOTHING;

INSERT INTO public.communication_routing_rules(message_type,scope_level,whatsapp_enabled,updated_by,reason)
SELECT message_type,'global',TRUE,'system_migration_112','New explicitly WhatsApp-only AI message types; independent live flags and approved templates required'
FROM public.communication_message_types mt
WHERE mt.message_type IN ('ai.whatsapp.payment_reminder','ai.whatsapp.payment_thanks','ai.whatsapp.wash_completed','ai.whatsapp.service_offer')
AND NOT EXISTS(SELECT 1 FROM public.communication_routing_rules r WHERE r.message_type=mt.message_type AND r.scope_level='global' AND r.is_active=TRUE)
ON CONFLICT DO NOTHING;

-- Drafts are NOT provider approved. Set the actual approved Meta template NAME
-- and exact language/body parameter order in a separately approved version.
INSERT INTO public.communication_templates(template_key,message_type,channel,language,version,body_template,variables_schema,approval_status,created_by)
VALUES
('ai_wa_payment_reminder','ai.whatsapp.payment_reminder','whatsapp','en',1,'Hello {{customerName}}, your outstanding CWP billed balance is INR {{amount}}. Please pay to verified UPI {{upiId}} using the attached QR. Ignore if already paid.','["customerName","amount","upiId"]','draft','system_migration_112'),
('ai_wa_payment_reminder','ai.whatsapp.payment_reminder','whatsapp','hi',1,'नमस्ते {{customerName}}, आपका CWP बिल बकाया ₹{{amount}} है। अधिकृत UPI {{upiId}} या संलग्न QR से भुगतान करें। भुगतान हो चुका है तो कृपया अनदेखा करें।','["customerName","amount","upiId"]','draft','system_migration_112'),
('ai_wa_payment_thanks','ai.whatsapp.payment_thanks','whatsapp','en',1,'Thank you {{customerName}}. CWP received INR {{amount}} on {{paymentDate}}. Receipt reference: {{receiptNo}}.','["customerName","amount","paymentDate","receiptNo"]','draft','system_migration_112'),
('ai_wa_payment_thanks','ai.whatsapp.payment_thanks','whatsapp','hi',1,'धन्यवाद {{customerName}}। CWP को ₹{{amount}} दिनांक {{paymentDate}} को प्राप्त हुए। रसीद संख्या: {{receiptNo}}।','["customerName","amount","paymentDate","receiptNo"]','draft','system_migration_112'),
('ai_wa_wash_completed','ai.whatsapp.wash_completed','whatsapp','en',1,'Hello {{customerName}}, CWP completed {{serviceName}} for vehicle {{vehicleRegistration}} on {{serviceDate}}. Thank you!','["customerName","serviceName","vehicleRegistration","serviceDate"]','draft','system_migration_112'),
('ai_wa_wash_completed','ai.whatsapp.wash_completed','whatsapp','hi',1,'नमस्ते {{customerName}}, CWP ने वाहन {{vehicleRegistration}} की {{serviceName}} दिनांक {{serviceDate}} को पूरी कर दी है। धन्यवाद!','["customerName","vehicleRegistration","serviceName","serviceDate"]','draft','system_migration_112'),
('ai_wa_service_offer','ai.whatsapp.service_offer','whatsapp','en',1,'Hello {{customerName}}, CWP has a service update: {{offerTitle}}. Reply STOP to opt out of promotional messages.','["customerName","offerTitle"]','draft','system_migration_112'),
('ai_wa_service_offer','ai.whatsapp.service_offer','whatsapp','hi',1,'नमस्ते {{customerName}}, CWP सेवा अपडेट: {{offerTitle}}। प्रचार संदेश बंद करने के लिए STOP लिखें।','["customerName","offerTitle"]','draft','system_migration_112')
ON CONFLICT(template_key,channel,language,version) DO NOTHING;
