-- Kapso: intermediario para conectar WhatsApp sin app de Meta propia. Con la
-- llave guardada, los enlaces de conexión pasan por él. El secreto firma sus
-- avisos y lo genera Radamantis al guardar la llave.
ALTER TABLE platform_settings ADD COLUMN kapso_api_key TEXT;
ALTER TABLE platform_settings ADD COLUMN kapso_webhook_secret TEXT;
