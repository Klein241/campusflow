-- ============================================================
-- MIGRATION 082 — Correction Révocation & Suppression Clés MCP Admin
-- ============================================================
-- Problèmes corrigés :
--   1. revoke_ai_agent_key() échouait pour un SuperAdmin (platform_admins)
--      intervenant dans l'espace admin d'une organisation dont owner_id != auth.uid().
--   2. Aucune RPC delete_ai_agent_key() n'existait pour supprimer définitivement
--      une clé d'organisation (contrainte FK ai_pending_actions.log_id).
--   3. GRANT UPDATE, DELETE manquants sur public.ai_agent_keys pour authenticated,
--      et anciennes policies bloquantes (049) pouvant provoquer un update silencieux à 0 lignes.
-- ============================================================

-- 1. Grants complets nécessaires sur ai_agent_keys (protégés par RLS)
GRANT SELECT, UPDATE, DELETE ON public.ai_agent_keys TO authenticated;

-- 2. Nettoyer les anciennes policies bloquantes (migration 049)
DROP POLICY IF EXISTS "ai_agent_keys_no_direct_update" ON public.ai_agent_keys;
DROP POLICY IF EXISTS "ai_agent_keys_no_direct_delete" ON public.ai_agent_keys;

-- 3. Autoriser les owners ET les platform_admins sur les clés d'organisations
DROP POLICY IF EXISTS "ai_agent_keys_admin_select" ON public.ai_agent_keys;
CREATE POLICY "ai_agent_keys_admin_select"
    ON public.ai_agent_keys FOR SELECT
    USING (
        auth.uid() IS NOT NULL
        AND (
            organization_id IN (
                SELECT id FROM public.organizations WHERE owner_id = auth.uid()
            )
            OR public.is_platform_admin()
        )
    );

DROP POLICY IF EXISTS "ai_agent_keys_admin_update" ON public.ai_agent_keys;
CREATE POLICY "ai_agent_keys_admin_update"
    ON public.ai_agent_keys FOR UPDATE
    USING (
        auth.uid() IS NOT NULL
        AND (
            organization_id IN (
                SELECT id FROM public.organizations WHERE owner_id = auth.uid()
            )
            OR public.is_platform_admin()
        )
    )
    WITH CHECK (
        auth.uid() IS NOT NULL
        AND (
            organization_id IN (
                SELECT id FROM public.organizations WHERE owner_id = auth.uid()
            )
            OR public.is_platform_admin()
        )
    );

DROP POLICY IF EXISTS "ai_agent_keys_admin_delete" ON public.ai_agent_keys;
CREATE POLICY "ai_agent_keys_admin_delete"
    ON public.ai_agent_keys FOR DELETE
    USING (
        auth.uid() IS NOT NULL
        AND (
            organization_id IN (
                SELECT id FROM public.organizations WHERE owner_id = auth.uid()
            )
            OR public.is_platform_admin()
        )
    );

-- 4. Mettre à jour revoke_ai_agent_key pour autoriser aussi is_platform_admin() sur les clés d'org
CREATE OR REPLACE FUNCTION public.revoke_ai_agent_key(
    p_key_id UUID
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
    v_user_id       UUID := auth.uid();
    v_org_id        UUID;
    v_is_superadmin BOOLEAN := FALSE;
    v_is_admin      BOOLEAN := FALSE;
BEGIN
    SELECT organization_id, is_superadmin INTO v_org_id, v_is_superadmin
    FROM public.ai_agent_keys WHERE id = p_key_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Clé introuvable' USING ERRCODE = 'P0001';
    END IF;

    IF public.is_platform_admin() THEN
        v_is_admin := TRUE;
    ELSIF NOT v_is_superadmin AND v_org_id IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM public.organizations
            WHERE id = v_org_id AND owner_id = v_user_id
        ) INTO v_is_admin;
    END IF;

    IF NOT v_is_admin THEN
        RAISE EXCEPTION 'Accès refusé' USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.ai_agent_keys
    SET is_active  = FALSE,
        updated_at = NOW()
    WHERE id = p_key_id;

    RETURN TRUE;
END;
$$;

GRANT EXECUTE ON FUNCTION public.revoke_ai_agent_key(UUID) TO authenticated;

-- 5. Créer delete_ai_agent_key pour supprimer définitivement une clé MCP d'organisation
CREATE OR REPLACE FUNCTION public.delete_ai_agent_key(
    p_key_id UUID
) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
    v_user_id       UUID := auth.uid();
    v_org_id        UUID;
    v_is_superadmin BOOLEAN := FALSE;
    v_is_admin      BOOLEAN := FALSE;
BEGIN
    SELECT organization_id, is_superadmin INTO v_org_id, v_is_superadmin
    FROM public.ai_agent_keys WHERE id = p_key_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Clé introuvable' USING ERRCODE = 'P0001';
    END IF;

    IF public.is_platform_admin() THEN
        v_is_admin := TRUE;
    ELSIF NOT v_is_superadmin AND v_org_id IS NOT NULL THEN
        SELECT EXISTS (
            SELECT 1 FROM public.organizations
            WHERE id = v_org_id AND owner_id = v_user_id
        ) INTO v_is_admin;
    END IF;

    IF NOT v_is_admin THEN
        RAISE EXCEPTION 'Accès refusé' USING ERRCODE = 'P0002';
    END IF;

    -- Supprimer d'abord les actions en attente (FK log_id -> ai_agent_logs), puis les logs, puis la clé
    DELETE FROM public.ai_pending_actions WHERE agent_key_id = p_key_id;
    DELETE FROM public.ai_agent_logs WHERE agent_key_id = p_key_id;
    DELETE FROM public.ai_agent_keys WHERE id = p_key_id;

    RETURN TRUE;
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_ai_agent_key(UUID) TO authenticated;

SELECT 'Migration 082 OK — revoke_ai_agent_key et delete_ai_agent_key corrigés' AS status;
