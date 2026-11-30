/**
 * IZITEACH — UNIFIED NOTIFICATION & MCP WORKER
 * Modular architecture:
 *  - routes/notifications.ts  → Notification gateway & preferences
 *  - routes/domains.ts        → Custom domain automation (Netlify API)
 *  - services/ai.ts           → Cloudflare Workers AI (Meta M2M100 translations)
 *  - services/email.ts        → Dual email provider (Resend + Brevo) & Inscriptions
 *  - services/r2.ts           → Cloudflare R2 file storage
 *  - services/vapid.ts        → Web Push RFC 8291 encryption & direct push
 *  - services/d1.ts           → Cloudflare D1 failover & sync reconciliation
 *  - mcp/gateway.ts           → MCP Protocol gateway & RPC
 *  - mcp/tools.ts             → MCP D1 school management tools
 *  - cron.ts                  → Scheduled background tasks & heartbeats
 */

import { Env } from './types';
import { CORS_HEADERS, jsonResponse, handleCors } from './lib/cors';
import {
    handleNotify,
    handleGetCount,
    handleMarkRead,
    handleMarkAllRead,
    handleList,
    handleGetPreferences,
    handleUpdatePreferences,
    handlePushRegister,
    handlePushUnregister,
} from './routes/notifications';
import { handleVapidKey, handlePushSend } from './services/vapid';
import { handleDomainRegister, handleDomainRemove } from './routes/domains';
import {
    handleHealthWithD1,
    requireD1Auth,
    handleD1Write,
    handleD1Read,
    handleD1Delete,
    processOutbox,
    reconcilePendingSyncs,
    purgeSyncResolved,
} from './services/d1';
import { handleEmailSend, handleEmailStatus, handleInscription } from './services/email';
import { handleR2Upload, handleR2Delete, handleR2List, handleR2Serve } from './services/r2';
import { handleMcpGateway } from './mcp/gateway';
import { syncToSupabase, fetchSupabaseRest, fetchSupabaseRestOrThrow } from './mcp/tools';
import { handleSkyAgentChat, handleSkyAgentClearSession } from './services/sky-agent';
import { triggerDailyExecutiveReport } from './services/autonomous-report';
import { createAutopilotSchool, interactWithAutopilotAdmin, runAutopilotCampusPulse } from './services/autopilot-school';
import {
    handleAiDeepResearch,
    handleAiGenerateCreatives,
    handleAiSmartReply,
    handleAiGenerateSequence
} from './services/marketing-ai';
import { handleCron, handleAgentWebhook } from './cron';
import { translateTextWithAi, IZITEACH_SUPPORTED_LANGUAGES } from './services/ai';

export * from './types';
export * from './lib/cors';
export * from './services/ai';
export * from './services/supabase';
export * from './services/messages';
export * from './services/vapid';
export * from './services/r2';
export * from './services/email';
export * from './services/d1';
export * from './mcp/tools';
export * from './mcp/gateway';
export * from './routes/notifications';
export * from './routes/domains';
export * from './cron';
export * from './services/sky-agent';

export default {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
        // CORS preflight
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: CORS_HEADERS });
        }

        const { pathname } = new URL(request.url);
        const method = request.method;

        try {
            // ── Notification Gateway ──
            if (pathname === '/notify' && method === 'POST') return handleNotify(request, env, ctx);
            if (pathname === '/notify/count' && method === 'GET') return handleGetCount(request, env);
            if (pathname === '/notify/read' && method === 'PATCH') return handleMarkRead(request, env);
            if (pathname === '/notify/read-all' && method === 'PATCH') return handleMarkAllRead(request, env);
            if (pathname === '/notify/list' && method === 'GET') return handleList(request, env);

            // ── Preferences ──
            if (pathname === '/notify/preferences' && method === 'GET') return handleGetPreferences(request, env);
            if (pathname === '/notify/preferences' && method === 'PATCH') return handleUpdatePreferences(request, env);

            // ── Push Registration ──
            if (pathname === '/api/push/register' && method === 'POST') return handlePushRegister(request, env);
            if (pathname === '/api/push/unregister' && method === 'POST') return handlePushUnregister(request, env);
            if (pathname === '/api/push/vapid-key' && method === 'GET') return handleVapidKey(env);
            if (pathname === '/api/push/send' && method === 'POST') return handlePushSend(request, env);

            // ── Custom Domain Automation (Netlify) ──
            if (pathname === '/api/domain/register' && method === 'POST') return handleDomainRegister(request, env);
            if (pathname === '/api/domain/remove' && method === 'POST') return handleDomainRemove(request, env);

            // ── Health (inclut status D1) ──
            if (pathname === '/health' || pathname === '/api/status') return handleHealthWithD1(request, env);

            // ── D1 Failover API ──
            if (pathname.startsWith('/api/d1/')) {
                const authError = await requireD1Auth(request, env);
                if (authError) return authError;
                if (method === 'POST')   return handleD1Write(request, env, pathname);
                if (method === 'GET')    return handleD1Read(request, env, pathname);
                if (method === 'DELETE') return handleD1Delete(request, env, pathname);
            }

            // ── Email (Resend API) ──
            if (pathname === '/api/email/send'   && method === 'POST') return handleEmailSend(request, env);
            if (pathname === '/api/email/status'  && method === 'GET')  return handleEmailStatus(request, env);

            // ── MCP IziTeach — Cloudflare D1 Primary Edge Gateway ──
            if (pathname === '/mcp-gateway' || pathname === '/api/mcp' || pathname === '/api/mcp-gateway' || pathname === '/mcp' || pathname === '/sse') {
                return handleMcpGateway(request, env);
            }

            // ── Sky Agent — Assistant IA contextuel (admin / prof / student) ──
            if (pathname === '/api/sky-agent/chat' && method === 'POST') return handleSkyAgentChat(request, env);
            if (pathname === '/api/sky-agent/session' && method === 'DELETE') return handleSkyAgentClearSession(request, env);

            // ── Dame SKY — Rapport Quotidien Autonome par Email ──
            if (pathname === '/api/sky-agent/trigger-report' && method === 'POST') {
                try {
                    const body = await request.json().catch(() => ({})) as any;
                    const res = await triggerDailyExecutiveReport(env, body?.email);
                    return jsonResponse(res);
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur génération rapport' }, 500);
                }
            }

            // ── Écoles en Pilote Automatique (Création & Gestion) ──
            if (pathname === '/api/sky-agent/autopilot-create' && method === 'POST') {
                try {
                    const body = await request.json() as any;
                    if (!body.name || !body.filieres || !Array.isArray(body.filieres) || body.filieres.length === 0) {
                        return jsonResponse({ error: 'Le nom et au moins une filière sont requis.' }, 400);
                    }
                    const res = await createAutopilotSchool(body, env);
                    return jsonResponse(res);
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur création école pilote auto' }, 500);
                }
            }

            if (pathname === '/api/sky-agent/autopilot-interact' && method === 'POST') {
                try {
                    const body = await request.json() as any;
                    if (!body.org_id || !body.instruction) {
                        return jsonResponse({ error: 'org_id et instruction requis' }, 400);
                    }
                    const res = await interactWithAutopilotAdmin(body.org_id, body.instruction, env);
                    return jsonResponse(res);
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur interaction admin virtuel' }, 500);
                }
            }

            // ── Données complètes d'une école autopilot (dashboard admin) ──
            if (pathname === '/api/sky-agent/autopilot-school-data' && method === 'GET') {
                try {
                    const { searchParams } = new URL(request.url);
                    const orgId = searchParams.get('org_id');
                    if (!orgId) return jsonResponse({ error: 'org_id requis' }, 400);

                    const { fetchSupabaseRest: fetchSupa } = await import('./mcp/tools');

                    const [classrooms, teachers, subjects, students, inscriptions, notifications, logs] = await Promise.all([
                        fetchSupa(env, `classrooms?organization_id=eq.${orgId}&select=*`).catch(() => []),
                        fetchSupa(env, `teacher_profiles?organization_id=eq.${orgId}&select=*`).catch(() => []),
                        fetchSupa(env, `subjects?organization_id=eq.${orgId}&select=*`).catch(() => []),
                        fetchSupa(env, `student_profiles?organization_id=eq.${orgId}&select=id,first_name,last_name,email,is_active,created_at&limit=100`).catch(() => []),
                        fetchSupa(env, `inscription_requests?organization_id=eq.${orgId}&select=*&order=created_at.desc&limit=50`).catch(() => []),
                        fetchSupa(env, `admin_notifications?organization_id=eq.${orgId}&select=*&order=created_at.desc&limit=20`).catch(() => []),
                        fetchSupa(env, `ai_agent_logs?organization_id=eq.${orgId}&select=*&order=executed_at.desc&limit=30`).catch(() => []),
                    ]);

                    return jsonResponse({
                        ok: true,
                        classrooms: classrooms || [],
                        teachers: teachers || [],
                        subjects: subjects || [],
                        students: students || [],
                        inscriptions: inscriptions || [],
                        notifications: notifications || [],
                        logs: logs || [],
                    });
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur récupération données école' }, 500);
                }
            }

            if (pathname === '/api/sky-agent/autopilot-toggle' && method === 'PATCH') {
                try {
                    const body = await request.json() as any;
                    const { org_id, is_active } = body;
                    if (!org_id) return jsonResponse({ error: 'org_id requis' }, 400);
                    const status = is_active ? 'active' : 'paused';
                    syncToSupabase(env, 'organizations', 'UPDATE', { id: org_id, is_autopilot: is_active, autopilot_status: status });
                    return jsonResponse({ ok: true, org_id, is_autopilot: is_active, autopilot_status: status });
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur toggle pilote auto' }, 500);
                }
            }

            if (pathname === '/api/sky-agent/autopilot-batch-connect' && method === 'POST') {
                try {
                    const body = await request.json() as any;
                    const { org_ids, filieres } = body;
                    if (!Array.isArray(org_ids) || org_ids.length === 0) {
                        return jsonResponse({ error: 'org_ids array requis' }, 400);
                    }
                    const nowIso = new Date().toISOString();
                    for (const org_id of org_ids) {
                        syncToSupabase(env, 'organizations', 'UPDATE', {
                            id: org_id,
                            is_autopilot: true,
                            autopilot_status: 'active',
                            ...(Array.isArray(filieres) && filieres.length > 0 ? { autopilot_filieres: filieres } : {}),
                            autopilot_last_pulse_at: nowIso,
                        });
                    }
                    runAutopilotCampusPulse(env).catch(() => null);
                    return jsonResponse({ ok: true, connected_count: org_ids.length, org_ids });
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur batch connect' }, 500);
                }
            }

            if (pathname === '/api/sky-agent/autopilot-batch-disconnect' && method === 'POST') {
                try {
                    const body = await request.json() as any;
                    const { org_ids } = body;
                    if (!Array.isArray(org_ids) || org_ids.length === 0) {
                        return jsonResponse({ error: 'org_ids array requis' }, 400);
                    }
                    for (const org_id of org_ids) {
                        syncToSupabase(env, 'organizations', 'UPDATE', {
                            id: org_id,
                            is_autopilot: false,
                            autopilot_status: 'paused',
                            other_phone_label: null
                        });
                    }
                    return jsonResponse({ ok: true, disconnected_count: org_ids.length, org_ids });
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur batch disconnect' }, 500);
                }
            }

            if (pathname === '/api/sky-agent/autopilot-pulse' && method === 'POST') {
                try {
                    const res = await runAutopilotCampusPulse(env);
                    return jsonResponse({ ok: true, ...res });
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur pulse autopilot' }, 500);
                }
            }

            // ── Agent IA Webhook Trigger (Option A - Temps Réel < 1s) ──
            if ((pathname === '/api/agent/webhook' || pathname === '/agent-webhook' || pathname === '/api/agent-events') && method === 'POST') {
                return handleAgentWebhook(request, env);
            }

            // ── Inscription (bypass RLS) ──
            if (pathname === '/api/inscription' && method === 'POST') return handleInscription(request, env);

            // ── Superadmin : Modification Fiable d'Organisation (Bypass RLS) ──
            if (pathname === '/api/superadmin/org/update' && method === 'POST') {
                try {
                    const body = await request.json() as any;
                    const {
                        org_id, name, slug, type, school_type, city, country, phone, email, custom_domain,
                        hero_template, landing_layout, template_config, unlocked_styles, sky_points,
                        gallery_images, motto, hero_title, hero_subtitle, brand_color, about_text, footer_text
                    } = body;
                    if (!org_id) return jsonResponse({ error: 'org_id requis' }, 400);

                    const sanitizeMotto = (text: string | null | undefined): string | null => {
                        if (!text || typeof text !== 'string') return text || null;
                        let c = text
                            .replace(/Établissement d['’]Élite piloté par Dame SKY\s*[·•-]?\s*/gi, '')
                            .replace(/Établissement d['’]Élite\s*[·•-]?\s*/gi, '')
                            .replace(/piloté par Dame SKY\s*[·•-]?\s*/gi, '')
                            .replace(/Dame SKY\s*[·•-]?\s*/gi, '')
                            .trim();
                        return c.replace(/^[·•\-\s|]+/, '').replace(/[·•\-\s|]+$/, '').trim() || null;
                    };

                    // ── Normalise le type affiché → valeur enum DB ──
                    const TYPE_MAP: Record<string, string> = {
                        'Lycée': 'lycee', 'lycee': 'lycee', 'lycée': 'lycee',
                        'Collège': 'college', 'college': 'college', 'collège': 'college',
                        'Université': 'universite', 'universite': 'universite', 'université': 'universite',
                        'Centre de formation': 'centre_formation', 'centre_formation': 'centre_formation',
                        'Institut': 'institut', 'institut': 'institut',
                        'Autre': 'autre', 'autre': 'autre',
                        // Pro types passés tels quels
                        'academie_en_ligne': 'centre_formation',
                        'k12_school': 'lycee',
                    };
                    const normalizeType = (t: string | undefined): string | undefined => {
                        if (!t) return undefined;
                        return TYPE_MAP[t] || TYPE_MAP[t.toLowerCase()] || t.toLowerCase();
                    };

                    const updatePayload: Record<string, any> = {};
                    if (name !== undefined) updatePayload.name = name.trim();
                    if (slug !== undefined) updatePayload.slug = slug.trim().toLowerCase();
                    // type (DB enum) est normalisé ; school_type (texte libre) est conservé tel quel
                    if (type !== undefined) updatePayload.type = normalizeType(type);
                    if (school_type !== undefined) updatePayload.school_type = school_type;
                    if (city !== undefined) updatePayload.city = city.trim();
                    if (country !== undefined) updatePayload.country = country.trim();
                    if (phone !== undefined) updatePayload.phone = phone.trim();
                    if (email !== undefined) updatePayload.email = email.trim();
                    if (custom_domain !== undefined) updatePayload.custom_domain = custom_domain ? custom_domain.trim() : null;
                    if (hero_template !== undefined) updatePayload.hero_template = hero_template;
                    if (landing_layout !== undefined) updatePayload.landing_layout = landing_layout;
                    if (template_config !== undefined) updatePayload.template_config = template_config;
                    if (unlocked_styles !== undefined) updatePayload.unlocked_styles = unlocked_styles;
                    if (sky_points !== undefined) updatePayload.sky_points = sky_points;
                    if (gallery_images !== undefined) updatePayload.gallery_images = gallery_images;
                    if (motto !== undefined) updatePayload.motto = sanitizeMotto(motto);
                    if (hero_title !== undefined) updatePayload.hero_title = hero_title;
                    if (hero_subtitle !== undefined) updatePayload.hero_subtitle = sanitizeMotto(hero_subtitle);
                    if (brand_color !== undefined) updatePayload.brand_color = brand_color;
                    if (about_text !== undefined) updatePayload.about_text = about_text;
                    if (footer_text !== undefined) updatePayload.footer_text = footer_text;

                    const updated = await fetchSupabaseRestOrThrow(env, `organizations?id=eq.${encodeURIComponent(org_id)}`, {
                        method: 'PATCH',
                        body: updatePayload,
                    });

                    // Cascade si le slug a changé
                    if (slug) {
                        const newSlug = slug.trim().toLowerCase();
                        await Promise.allSettled([
                            fetchSupabaseRest(env, `student_profiles?organization_id=eq.${encodeURIComponent(org_id)}`, { method: 'PATCH', body: { org_slug: newSlug } }),
                            fetchSupabaseRest(env, `teacher_profiles?organization_id=eq.${encodeURIComponent(org_id)}`, { method: 'PATCH', body: { org_slug: newSlug } }),
                            fetchSupabaseRest(env, `student_pending_registrations?organization_id=eq.${encodeURIComponent(org_id)}`, { method: 'PATCH', body: { org_slug: newSlug } }),
                            fetchSupabaseRest(env, `admin_recovery_requests?org_id=eq.${encodeURIComponent(org_id)}`, { method: 'PATCH', body: { org_slug: newSlug } }),
                        ]);
                    }

                    return jsonResponse({ success: true, org: updated?.[0] || updatePayload });
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur mise à jour organisation' }, 500);
                }
            }

            // ── Mise à Jour Fiable du Style & Personnalisation (Bypass RLS) ──
            if (pathname === '/api/org/update-style' && method === 'POST') {
                try {
                    const body = await request.json() as any;
                    const {
                        org_id, hero_template, landing_layout, template_config,
                        unlocked_styles, sky_points, gallery_images, motto,
                        hero_title, hero_subtitle, brand_color, about_text, footer_text
                    } = body;
                    if (!org_id) return jsonResponse({ error: 'org_id requis' }, 400);

                    const sanitizeMotto = (text: string | null | undefined): string | null => {
                        if (!text || typeof text !== 'string') return text || null;
                        let c = text
                            .replace(/Établissement d['’]Élite piloté par Dame SKY\s*[·•-]?\s*/gi, '')
                            .replace(/Établissement d['’]Élite\s*[·•-]?\s*/gi, '')
                            .replace(/piloté par Dame SKY\s*[·•-]?\s*/gi, '')
                            .replace(/Dame SKY\s*[·•-]?\s*/gi, '')
                            .trim();
                        return c.replace(/^[·•\-\s|]+/, '').replace(/[·•\-\s|]+$/, '').trim() || null;
                    };

                    const updatePayload: Record<string, any> = {
                        updated_at: new Date().toISOString()
                    };
                    if (hero_template !== undefined) updatePayload.hero_template = hero_template;
                    if (landing_layout !== undefined) updatePayload.landing_layout = landing_layout;
                    if (template_config !== undefined) updatePayload.template_config = template_config;
                    if (unlocked_styles !== undefined) updatePayload.unlocked_styles = unlocked_styles;
                    if (sky_points !== undefined) updatePayload.sky_points = sky_points;
                    if (gallery_images !== undefined) updatePayload.gallery_images = gallery_images;
                    if (motto !== undefined) updatePayload.motto = sanitizeMotto(motto);
                    if (hero_title !== undefined) updatePayload.hero_title = hero_title;
                    if (hero_subtitle !== undefined) updatePayload.hero_subtitle = sanitizeMotto(hero_subtitle);
                    if (brand_color !== undefined) updatePayload.brand_color = brand_color;
                    if (about_text !== undefined) updatePayload.about_text = about_text;
                    if (footer_text !== undefined) updatePayload.footer_text = footer_text;

                    const updated = await fetchSupabaseRestOrThrow(env, `organizations?id=eq.${encodeURIComponent(org_id)}`, {
                        method: 'PATCH',
                        body: updatePayload,
                    });

                    return jsonResponse({ success: true, org: updated?.[0] || { id: org_id, ...updatePayload } });
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur mise à jour style' }, 500);
                }
            }

            // ── Superadmin : Suppression Définitive d'Organisation en Cascade ──
            if (pathname === '/api/superadmin/org/delete' && method === 'POST') {
                try {
                    const body = await request.json() as any;
                    const { org_id } = body;
                    if (!org_id) return jsonResponse({ error: 'org_id requis' }, 400);

                    console.log(`[SuperadminDelete] 🗑️ Suppression définitive en cascade de l'organisation : ${org_id}`);

                    const tablesToClean = [
                        'grades',
                        'evaluations',
                        'attendance',
                        'timetable_slots',
                        'student_profiles',
                        'teacher_profiles',
                        'inscription_requests',
                        'student_pending_registrations',
                        'exercise_submissions',
                        'exercises',
                        'lessons',
                        'chapters',
                        'subjects',
                        'classrooms',
                        'announcements',
                        'admin_notifications',
                        'admin_recovery_requests',
                        'marketplace_orders',
                        'marketplace_products',
                        'library_items',
                        'ai_agent_logs',
                        'ai_pending_actions',
                        'dame_sky_config',
                        'sky_point_requests',
                        'filieres',
                    ];

                    for (const table of tablesToClean) {
                        try {
                            const col = (table === 'admin_recovery_requests' || table === 'filieres') ? 'org_id' : 'organization_id';
                            await fetchSupabaseRest(env, `${table}?${col}=eq.${encodeURIComponent(org_id)}`, {
                                method: 'DELETE',
                            });
                        } catch {}
                    }

                    // Suppression finale de la ligne organisation
                    await fetchSupabaseRest(env, `organizations?id=eq.${encodeURIComponent(org_id)}`, {
                        method: 'DELETE',
                    });

                    return jsonResponse({
                        success: true,
                        deleted_id: org_id,
                        message: 'Établissement et toutes ses données supprimés définitivement avec succès.'
                    });
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur suppression définitive' }, 500);
                }
            }

            // ── Admin : Révocation / Suppression sécurisée d'une clé MCP (Supabase + D1) ──
            if ((pathname === '/api/admin/mcp-key/revoke' || pathname === '/api/admin/mcp-key/delete') && method === 'POST') {
                try {
                    const authHeader = request.headers.get('Authorization') || '';
                    const userJwt = authHeader.replace(/^Bearer\s+/i, '').trim();
                    if (!userJwt) {
                        return jsonResponse({ error: 'Authentification requise' }, 401);
                    }

                    const body = await request.json().catch(() => ({})) as any;
                    const keyId = String(body?.key_id || '').trim();
                    if (!keyId) {
                        return jsonResponse({ error: 'key_id requis' }, 400);
                    }

                    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) {
                        return jsonResponse({ error: 'Configuration Supabase manquante sur le Worker' }, 500);
                    }

                    // 1. Vérifier le JWT utilisateur auprès de Supabase Auth
                    const userRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
                        headers: {
                            'apikey': env.SUPABASE_SERVICE_KEY,
                            'Authorization': `Bearer ${userJwt}`,
                        },
                        signal: AbortSignal.timeout(5000),
                    });
                    if (!userRes.ok) {
                        return jsonResponse({ error: 'Session expirée ou invalide' }, 401);
                    }
                    const authUser = await userRes.json() as { id?: string };
                    if (!authUser?.id) {
                        return jsonResponse({ error: 'Utilisateur non identifié' }, 401);
                    }

                    // 2. Récupérer la clé MCP cible
                    const keyRows = await fetchSupabaseRest(env, `ai_agent_keys?id=eq.${encodeURIComponent(keyId)}&select=id,organization_id,is_superadmin`);
                    const targetKey = keyRows?.[0];
                    if (!targetKey) {
                        return jsonResponse({ error: 'Clé introuvable' }, 404);
                    }

                    // 3. Vérifier les droits : platform_admin OU owner_id de l'organisation
                    const platformAdmins = await fetchSupabaseRest(env, `platform_admins?user_id=eq.${encodeURIComponent(authUser.id)}&select=id&limit=1`);
                    const isPlatformAdmin = Array.isArray(platformAdmins) && platformAdmins.length > 0;

                    let isAllowed = isPlatformAdmin;
                    if (!isAllowed && !targetKey.is_superadmin && targetKey.organization_id) {
                        const orgRows = await fetchSupabaseRest(env, `organizations?id=eq.${encodeURIComponent(targetKey.organization_id)}&owner_id=eq.${encodeURIComponent(authUser.id)}&select=id&limit=1`);
                        isAllowed = Array.isArray(orgRows) && orgRows.length > 0;
                    }

                    if (!isAllowed) {
                        return jsonResponse({ error: 'Accès refusé pour cette clé MCP' }, 403);
                    }

                    const isDelete = pathname.endsWith('/delete');
                    if (isDelete) {
                        await fetchSupabaseRest(env, `ai_pending_actions?agent_key_id=eq.${encodeURIComponent(keyId)}`, { method: 'DELETE' }).catch(() => null);
                        await fetchSupabaseRest(env, `ai_agent_logs?agent_key_id=eq.${encodeURIComponent(keyId)}`, { method: 'DELETE' }).catch(() => null);
                        await fetchSupabaseRestOrThrow(env, `ai_agent_keys?id=eq.${encodeURIComponent(keyId)}`, { method: 'DELETE' });

                        if (env.CAMPUSFLOW_DB) {
                            await env.CAMPUSFLOW_DB.prepare('DELETE FROM ai_pending_actions WHERE agent_key_id = ?1').bind(keyId).run().catch(() => {});
                            await env.CAMPUSFLOW_DB.prepare('DELETE FROM ai_agent_logs WHERE agent_key_id = ?1').bind(keyId).run().catch(() => {});
                            await env.CAMPUSFLOW_DB.prepare('DELETE FROM ai_agent_keys WHERE id = ?1').bind(keyId).run().catch(() => {});
                        }
                        return jsonResponse({ success: true, action: 'deleted', key_id: keyId });
                    } else {
                        await fetchSupabaseRestOrThrow(env, `ai_agent_keys?id=eq.${encodeURIComponent(keyId)}`, {
                            method: 'PATCH',
                            body: { is_active: false, updated_at: new Date().toISOString() },
                        });

                        if (env.CAMPUSFLOW_DB) {
                            await env.CAMPUSFLOW_DB.prepare('UPDATE ai_agent_keys SET is_active = 0 WHERE id = ?1').bind(keyId).run().catch(() => {});
                        }
                        return jsonResponse({ success: true, action: 'revoked', key_id: keyId });
                    }
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur gestion clé MCP' }, 500);
                }
            }

            // ── Marketing & IA (DeepSeek V4 Flash / Workers AI en Production) ──
            if (pathname === '/api/marketing/ai-deep-research' && method === 'POST') {
                return handleAiDeepResearch(request, env);
            }

            if (pathname === '/api/marketing/ai-generate-creatives' && method === 'POST') {
                return handleAiGenerateCreatives(request, env);
            }

            if (pathname === '/api/marketing/ai-smart-reply' && method === 'POST') {
                return handleAiSmartReply(request, env);
            }

            if (pathname === '/api/marketing/ai-generate-sequence' && method === 'POST') {
                return handleAiGenerateSequence(request, env);
            }

            // ── Marketing Email Tracking (Pixel 1x1 & Click Redirect) ──
            if (pathname.startsWith('/api/marketing/track-open/') || pathname.startsWith('/track-open/')) {
                const leadId = pathname.split('/').pop() || '';
                const now = new Date().toISOString();
                if (leadId) {
                    syncToSupabase(env, 'marketing_leads', 'UPDATE', { id: leadId, status: 'opened', opened_at: now });
                }
                const gifBuffer = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), c => c.charCodeAt(0));
                return new Response(gifBuffer, {
                    status: 200,
                    headers: {
                        'Content-Type': 'image/gif',
                        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
                        ...CORS_HEADERS,
                    },
                });
            }

            if (pathname.startsWith('/api/marketing/track-click/') || pathname.startsWith('/track-click/')) {
                const leadId = pathname.split('/').pop() || '';
                const targetUrl = new URL(request.url).searchParams.get('url') || 'https://iziteach.com';
                const now = new Date().toISOString();
                if (leadId) {
                    syncToSupabase(env, 'marketing_leads', 'UPDATE', { id: leadId, status: 'clicked', clicked_at: now });
                }
                return Response.redirect(targetUrl, 302);
            }

            // ── R2 File Storage ──
            if (pathname === '/api/r2/upload' && method === 'POST') return handleR2Upload(request, env);
            if (pathname === '/api/r2/delete' && method === 'POST') return handleR2Delete(request, env);
            if (pathname === '/api/r2/list' && method === 'GET') return handleR2List(request, env);
            if (pathname.startsWith('/r2/') && method === 'GET') return handleR2Serve(request, env);

            // ── AI Translation (Cloudflare Workers AI — gratuit) ──
            if (pathname === '/api/translate' && method === 'POST') {
                try {
                    const { text, target_lang, source_lang } = await request.json() as any;
                    if (!text || !target_lang) {
                        return jsonResponse({ error: 'text et target_lang sont requis' }, 400);
                    }
                    const result = await translateTextWithAi(env, String(text), String(target_lang), source_lang || 'fr');
                    return jsonResponse({ ok: true, ...result });
                } catch (e: any) {
                    return jsonResponse({ error: e.message || 'Erreur de traduction' }, 500);
                }
            }

            // ── Langues disponibles ──
            if (pathname === '/api/translate/languages' && method === 'GET') {
                return jsonResponse({ ok: true, languages: IZITEACH_SUPPORTED_LANGUAGES });
            }

            return jsonResponse({
                error: 'Not found',
                routes: [
                    'POST   /notify                → send notification event',
                    'GET    /notify/count           → unread count (KV)',
                    'PATCH  /notify/read            → mark one read',
                    'PATCH  /notify/read-all        → mark all read',
                    'GET    /notify/list            → cursor-based list',
                    'GET    /notify/preferences     → get user preferences',
                    'PATCH  /notify/preferences     → update preferences',
                    'POST   /api/push/register      → register push token',
                    'GET    /api/push/vapid-key     → VAPID public key',
                    'POST   /api/push/send          → direct push',
                    'POST   /api/r2/upload          → upload file to R2',
                    'POST   /api/r2/delete          → delete file from R2',
                    'GET    /r2/*                   → serve R2 file',
                    'GET    /health                 → health check (+ D1 status)',
                    'POST   /api/d1/:table          → D1 upsert (failover write)',
                    'GET    /api/d1/:table          → D1 read (failover read)',
                    'DELETE /api/d1/:table          → D1 delete (failover delete)',
                ],
            }, 404);
        } catch (e: any) {
            return jsonResponse({ error: 'Internal server error' }, 500);
        }
    },

    // Cron trigger (toutes les heures : notifications + outbox sync)
    async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
        ctx.waitUntil(Promise.all([
            handleCron(env),
            processOutbox(env),
            reconcilePendingSyncs(env),   // [SPEC 3] replay D1→Supabase avec circuit breaker
            purgeSyncResolved(env),        // [SPEC 3] purge des resolved > 7 jours
        ]));
    },
};
