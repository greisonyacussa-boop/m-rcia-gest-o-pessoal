-- Permit Gemini as an explicit provider; preserve current active configuration.
ALTER TABLE public.ai_provider_config DROP CONSTRAINT IF EXISTS ai_provider_config_mode_check;
ALTER TABLE public.ai_provider_config ADD CONSTRAINT ai_provider_config_mode_check CHECK (mode IN ('openrouter', 'openai', 'anthropic', 'gemini'));
