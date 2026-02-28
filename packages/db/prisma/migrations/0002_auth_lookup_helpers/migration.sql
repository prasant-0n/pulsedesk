-- Minimal SECURITY DEFINER helpers for unauthenticated login / refresh-cookie tenant resolution
-- so FORCE ROW LEVEL SECURITY remains intact on refresh_tokens and tenant_memberships.

CREATE OR REPLACE FUNCTION lookup_refresh_token_tenant(p_token_hash TEXT)
RETURNS UUID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT tenant_id FROM refresh_tokens WHERE token_hash = p_token_hash LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION lookup_default_user_tenant(p_user_id UUID)
RETURNS UUID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT tenant_id FROM tenant_memberships WHERE user_id = p_user_id ORDER BY created_at ASC LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION lookup_oauth_client_tenant(p_client_id TEXT)
RETURNS UUID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT tenant_id FROM oauth_clients WHERE client_id = p_client_id AND active = TRUE LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION lookup_refresh_token_tenant(TEXT) TO pulsedesk_app;
GRANT EXECUTE ON FUNCTION lookup_default_user_tenant(UUID) TO pulsedesk_app;
GRANT EXECUTE ON FUNCTION lookup_oauth_client_tenant(TEXT) TO pulsedesk_app;
