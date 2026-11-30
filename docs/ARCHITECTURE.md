# Architecture Complète du Projet — IziTeach / CampusFlow (`school app`)

> **Nom du package** : `iziteach` (`v1.0.0`) — anciennement *CampusFlow / CentreFormation Pro*  
> **Type** : Plateforme SaaS EdTech Multi-Tenant & PWA (SPA statique + Edge Workers + Serverless + BaaS)  
> **Cibles** : Écoles physiques (Collèges, Lycées), Universités & Grandes Écoles, Centres de Formation Professionnelle, Académies en ligne et Formateurs indépendants  

---

## Table des Matières

1. [Vue d'ensemble](#1-vue-densemble)
2. [Architecture Globale du Système](#2-architecture-globale-du-système)
3. [Stack Technologique](#3-stack-technologique)
4. [Arborescence Complète du Dépôt](#4-arborescence-complète-du-dépôt)
5. [Architecture Frontend & Routage Multi-Tenant](#5-architecture-frontend--routage-multi-tenant)
6. [Architecture Résiliente Dual-Write & Failover (Supabase ↔ D1)](#6-architecture-résiliente-dual-write--failover-supabase--d1)
7. [Authentification, Rôles, Permissions & Sécurité](#7-authentification-rôles-permissions--sécurité)
8. [Cloudflare Worker Unifié (`campusflow-worker`)](#8-cloudflare-worker-unifié-campusflow-worker)
9. [Intelligence Artificielle, Dame SKY, Autopilot & Passerelles MCP](#9-intelligence-artificielle-dame-sky-autopilot--passerelles-mcp)
10. [Paiements CamerPay, Documents PDF, Modules Métier & Standalone Studio](#10-paiements-camerpay-documents-pdf-modules-métier--standalone-studio)
11. [Modèle de Données (Supabase PostgreSQL & Cloudflare D1)](#11-modèle-de-données-supabase-postgresql--cloudflare-d1)
12. [Infrastructure de Déploiement & Variables d'Environnement](#12-infrastructure-de-déploiement--variables-denvironnement)
13. [Notes sur l'Historique & Dette Technique](#13-notes-sur-lhistorique--dette-technique)

---

## 1. Vue d'ensemble

**IziTeach** (connu également dans le code sous le nom **CampusFlow**) est une application web progressive (**PWA**) multi-tenant conçue pour digitaliser l'ensemble des opérations d'un établissement d'enseignement ou d'une académie de formation :

- **Vitrine & Acquisition** : Landing page par établissement personnalisable via un studio visuel temps réel (11 modèles de layout côté app, 10 modèles dans le module autonome `standalone-landing-studio`), formulaires d'inscription en ligne multi-étapes, convertisseur multi-devises (`XAF`, `EUR`, `USD`), formulaires et sondages publics (`/[orgSlug]/f/[slug]`), vérification publique de certificats (`/verify`).
- **Campus Social & Pédagogique** : Fil d'actualités (`school_posts`), stories éphémères, messagerie directe (DM) et groupes d'étude, forum d'entraide, bibliothèque numérique offline-first, boutique / marketplace interne, salle d'évaluation sécurisée (anti-triche et mode PDF), cursus progressif (*Drip Content*) et gamification via **Sky Points**.
- **Administration & Pilotage** : Backoffice établissement (`/[orgSlug]/admin`) adapté dynamiquement à la typologie de l'établissement (`school-type-adapter.ts`), génération de documents officiels (bulletins, reçus, certificats, manuels de cours), gestion des paiements Mobile Money (**CamerPay** avec reversement automatique *Mass Payout*), file d'attente **WhatsApp**, et console **SuperAdmin** (`/superadmin`) incluant un CRM Marketing IA et le pilotage autonome **Dame SKY**.
- **Écosystème IA & Automatisation** : Assistant contextuel multimodal **Dame SKY**, création et gestion d'écoles en **Pilote Automatique**, déclenchement autonome sur événements DB, traduction automatique multilingue (36 langues dont 27 langues africaines) et **passerelles MCP (JSON-RPC 2.0)** pour pilotage par des agents externes (Claude, MANUS, GPT, Cursor, Windsurf).

---

## 2. Architecture Globale du Système

L'application repose sur un export statique Next.js (`output: "export"`) servi par CDN (Netlify ou Cloudflare Pages), découplant totalement le rendu client de la logique serveur distribuée sur trois plans backend : **Supabase** (source de vérité principale), **Cloudflare Worker** (passerelle unifiée, fail-over D1, stockage R2, Push, IA, MCP, Cron) et **Netlify Functions / Edge Functions** (routage de domaines personnalisés, manifests PWA dynamiques et orchestration financière CamerPay).

```mermaid
flowchart TB
    subgraph Client["Navigateur / PWA Client (React 19 + Next.js 16 Static Export)"]
        SPA["SPA Multi-Tenant (Zustand + SessionManager + DataProvider v5)"]
        SW["Service Worker (public/sw.js)\nPush RFC 8291, Deep-Link, Cache Livres"]
        IDB["IndexedDB & Cache API\n(mdp-media, CampusFlowDB, Google Drive Backup)"]
    end

    subgraph EdgeRouting["Couche Edge & CDN (Netlify / Cloudflare Pages)"]
        DR["Netlify Edge: domain-router.ts\nDétection Custom Domain -> rewrite /_/*"]
        OM["Netlify Edge: org-manifest.ts\nManifest PWA dynamique par orgSlug"]
        NF["Netlify Functions (/api/camerpay/*, /api/inscription)"]
        RED["Redirects SPA (netlify.toml & public/_redirects)\n/:orgSlug/* -> /_/*/index.html"]
    end

    subgraph PrimaryBackend["Backend Principal — Supabase"]
        PG["PostgreSQL + RLS + Triggers + RPCs SECURITY DEFINER"]
        SA["Supabase Auth (Admins / Fondateurs / SuperAdmin)"]
        SS["Supabase Storage (organization-assets, campus_assets)"]
        SMCP["Supabase Edge Function: mcp-gateway (74 outils MCP)"]
    end

    subgraph CFWorker["Cloudflare Worker Unifié — campusflow-worker"]
        API["Routeur HTTP (/notify, /api/d1/*, /api/r2/*, /api/sky-agent/*, /api/marketing/*)"]
        CRON["Cron Trigger (*/5 * * * *)\nOutbox, Circuit Breaker, Autopilot Pulse, Rapport Dame SKY"]
        WMCP["Worker MCP Gateway (/mcp-gateway, /mcp, /sse)\n87 outils JSON-RPC 2.0"]
        D1[("Cloudflare D1 (campusflow-db)\nMiroir 102 tables + pending_supabase_sync")]
        KV[("4 KV Namespaces\nNOTIFICATION_CACHE, PUSH_TOKEN_CACHE,\nUNREAD_COUNTERS, USER_PREFERENCES")]
        R2[("Cloudflare R2\n(campusflow-actifs)")]
        WAI["Cloudflare Workers AI\n(M2M100, LLaMA 3.3 70B, DeepSeek R1, Qwen 2.5)"]
    end

    subgraph ExternalServices["Services Externes & Workers Déportés"]
        CP["CamerPay API (Orange Money, MTN MoMo, Stripe, PayPal + Mass Payout)"]
        LLM["LLMs Externes\n(DeepSeek V4 Flash / Vision, Anthropic Claude, OpenAI / MANUS)"]
        MAIL["Email Dual-Provider (Resend -> failover Brevo)"]
        WA["Worker WhatsApp Baileys (scripts/whatsapp-worker)\nNode.js / Termux Android"]
    end

    Client --> EdgeRouting
    Client -->|"Requêtes directes & RPCs"| PG
    Client -->|"Auth Admins"| SA
    Client -->|"Fallback Storage"| SS
    Client -->|"Double écriture / Failover / IA / R2 / Push"| CFWorker
    EdgeRouting -->|"Proxy domaine & manifest"| SPA
    NF -->|"Initiation, Webhook HMAC, Mass Payout"| CP
    NF -->|"Service Role Key"| PG
    CFWorker --> D1
    CFWorker --> KV
    CFWorker --> R2
    CFWorker --> WAI
    CFWorker -->|"REST Service Role & Outbox sync"| PG
    CFWorker -->|"Inférence IA"| LLM
    CFWorker -->|"Envoi Emails"| MAIL
    WA -->|"Poll whatsapp_queue"| PG
    SW <-->|"VAPID Web Push"| CFWorker
```

---

## 3. Stack Technologique

| Couche | Technologies & Bibliothèques Vérifiées |
|---|---|
| **Framework Frontend** | Next.js `16.1.6` (`output: "export"`, `trailingSlash: true`), React `19.2.3`, TypeScript `5` |
| **Styling & UI** | Tailwind CSS v4 (`@tailwindcss/postcss`), `tw-animate-css`, Radix UI (`radix-ui`, `@radix-ui/react-label`, `@radix-ui/react-popover`), Lucide React (`lucide-react`), Framer Motion (`framer-motion`), Sonner (`sonner`), `next-themes`, `class-variance-authority`, `clsx`, `tailwind-merge` |
| **État & Utilitaires Client** | Zustand `5.0.11` (`persist`), `date-fns`, `html-react-parser`, `canvas-confetti`, `pdfjs-dist` (`5.7.284`), `hls.js` (`1.6.15`) |
| **Génération PDF & Médias** | Générateurs HTML-to-Print dédiés (`bulletin-pdf.ts`, `certificate-pdf.ts`, `receipt-pdf.ts`, `curriculum-book-pdf.ts`), compression d'images HTML5 Canvas (`compress.ts`, `image-compressor.ts`), stockage local `IndexedDB` + Cache API + Google Drive OAuth (`media-storage.ts`, `local-storage-service.ts`) |
| **Backend Principal (BaaS)** | Supabase (`@supabase/supabase-js ^2.94.0`) — PostgreSQL, Auth, Storage, Edge Functions Deno (`mcp-gateway`) |
| **Edge Computing & Failover** | Cloudflare Workers (`campusflow-worker`, Wrangler `3.0.0` / `4.78.0`, `@opennextjs/cloudflare`), Cloudflare D1 (SQLite serverless), Cloudflare R2, Cloudflare KV (4 namespaces), Cloudflare Workers AI |
| **Hébergement & Serverless** | Netlify (`netlify.toml`, `@netlify/plugin-nextjs`, Netlify Edge Functions Deno, Netlify Functions) + compatibilité Cloudflare Pages (`public/_redirects`, `wrangler.jsonc`, `open-next.config.ts`) |
| **Paiements** | CamerPay (`camerpay.biz`) — Orange Money, MTN MoMo, Stripe, PayPal + Mass Payout |
| **Email & Messaging** | Resend + Brevo (failover automatique via compteurs KV), Web Push VAPID RFC 8291, Worker WhatsApp `@whiskeysockets/baileys` |
| **IA & Protocole Agent** | DeepSeek (`deepseek-v4-flash`, `deepseek-v4-flash-vision-exp`, `deepseek-chat`), Cloudflare Workers AI (Meta `m2m100-1.2b`, `llama-3.3-70b-instruct-fp8-fast`, `deepseek-r1-distill-qwen-32b`, `qwen2.5-72b-instruct`), connecteurs Anthropic Claude & OpenAI-compatible (MANUS, GPT-4o), Model Context Protocol (MCP JSON-RPC 2.0 + pont Stdio) |

---

## 4. Arborescence Complète du Dépôt

```text
school app/
├── src/
│   ├── app/                          # Routes Next.js App Router (export statique)
│   │   ├── [orgSlug]/                # Espace multi-tenant (paramètre statique '_')
│   │   │   ├── page.tsx              # Vitrine publique établissement (11 templates)
│   │   │   ├── login/page.tsx        # Connexion hybride (Admin Supabase Auth vs Code+PIN)
│   │   │   ├── campus/page.tsx       # Campus étudiant/prof (Actus, Contacts, Chat, MySpace, Shop, Profil)
│   │   │   ├── admin/                # Backoffice établissement + Gestionnaire clés MCP (/admin/agents)
│   │   │   ├── agent/page.tsx        # Interface plein écran dédiée à Dame SKY
│   │   │   ├── prof/                 # Redirection + Dashboard Professeur (/prof/dashboard)
│   │   │   ├── student/              # Redirection + Dashboard Étudiant (/student/dashboard) + /pending
│   │   │   ├── library/page.tsx      # Bibliothèque numérique d'établissement
│   │   │   ├── shop/page.tsx         # Marketplace / Boutique établissement
│   │   │   ├── messages/page.tsx     # Messagerie DM & Groupes dédiée
│   │   │   └── f/[slug]/             # Formulaires, quiz et sondages publics
│   │   ├── superadmin/page.tsx       # Console SuperAdmin globale (17 onglets dont Dame SKY & Marketing)
│   │   ├── onboarding/page.tsx       # Wizard de création d'établissement en 6 étapes
│   │   ├── demo/page.tsx             # Visite guidée interactive
│   │   ├── library/ & bibliotheque/  # Bibliothèque publique globale inter-écoles
│   │   ├── news/ & actualites/       # Portail global d'actualités réseau
│   │   ├── verify/ & verify/[code]/  # Vérification d'authenticité des certificats
│   │   ├── dame-sky/confiance/       # Charte de confidentialité et conformité RGPD Dame SKY
│   │   ├── login/page.tsx            # Connexion globale Admin/SuperAdmin
│   │   ├── layout.tsx, globals.css, robots.ts, sitemap.ts
│   ├── components/
│   │   ├── admin/                    # Backoffice: AiAgentsManager, AdminNotificationBell, pricing/, pro/, tabs/ (17 onglets)
│   │   ├── campus/                   # Composants Campus, cursus/ (11 modules), exam-room/ (8 modules), landing-templates/ (11 fichiers), TemplateCustomizerStudio
│   │   ├── sky-agent/                # SkyAgentBubble, SkyAgentChat, DameSkyTrustPage
│   │   ├── superadmin/               # DameSkySuperadminManager, SkyAgentSuperadminManager, SuperadminPaymentsTab, marketing/ (11 fichiers CRM & IA)
│   │   ├── payment/                  # PaymentButton, PaymentModal, PayoutConfigCard
│   │   ├── filieres/                 # FiliereSelector, FiliereCard
│   │   ├── shared/, brand/, navigation/, seo/, ui/ (27 primitives shadcn/Radix)
│   │   └── CustomDomainResolver, DomTranslatePatch, PushNotificationManager, NotificationListener
│   ├── hooks/                        # 13 hooks React (useOrgSlug, useSkyAgent, useR2Upload, usePushNotifications, usePresence, etc.)
│   ├── lib/                          # 35+ services métier, DataProvider v5, SessionManager, PDF, CamerPay, repositories/
│   └── middleware.ts                 # Inactif volontairement en mode static export
├── standalone-landing-studio/        # Module autonome extrait (Studio + 10 templates + adaptateur Cloudflare D1/R2)
├── notification-worker/              # Cloudflare Worker unifié (`campusflow-worker`)
│   ├── wrangler.toml                 # Bindings KV, R2, D1, AI, Cron
│   ├── d1-schema*.sql / d1-lot*.sql  # Schémas SQLite D1 + migrations
│   └── src/
│       ├── index.ts, cron.ts, types.ts
│       ├── lib/cors.ts
│       ├── routes/                   # notifications.ts, domains.ts
│       ├── mcp/                      # gateway.ts (87 outils), tools.ts
│       └── services/                 # d1.ts, r2.ts, vapid.ts, email.ts, ai.ts, sky-agent.ts, autopilot-school.ts, autopilot-actions.ts, autonomous-agent.ts, autonomous-report.ts, marketing-ai.ts, messages.ts, supabase.ts
├── netlify/
│   ├── edge-functions/               # domain-router.ts, org-manifest.ts
│   └── functions/                    # inscription.ts, camerpay-initiate.ts, camerpay-webhook.ts, camerpay-status.ts, camerpay-config.ts, camerpay-payout-retry.ts
├── supabase/
│   ├── config.json
│   ├── functions/mcp-gateway/        # Edge Function Deno MCP (74 outils JSON-RPC 2.0)
│   └── migrations/                   # Patches SQL & FULL_DATABASE_SYNC_ALL_FEATURES.sql
├── supabase-migrations/              # 80+ migrations SQL séquentielles (002 → 081) + MIGRATION_ORDER.md
├── scripts/
│   ├── mcp-stdio.js                  # Pont MCP Stdio local vers Worker
│   ├── whatsapp-worker/              # Microservice autonome Node.js + Baileys (PC / Termux Android)
│   └── seed-db.ts, generate-icons.mjs, test-mcp-expert.mjs, utilitaires encodage
├── public/                           # sw.js, manifest.json, _redirects, pdf.worker.min.mjs, vignettes templates, bible/ (legacy)
├── docs/                             # Manuels MCP, Marketing & IA, Audit sécurité, Feature mapping
├── netlify.toml, wrangler.jsonc, open-next.config.ts, next.config.ts, package.json
```

---

## 5. Architecture Frontend & Routage Multi-Tenant

### 5.1 Export Statique & Résolution Dynamique des Slugs

Dans `next.config.ts`, l'application est configurée avec `output: "export"`, `images: { unoptimized: true }` et `trailingSlash: true`. Pour supporter des milliers d'organisations (`/:orgSlug/...`) et de formulaires (`/:orgSlug/f/:slug`) sans rebuild :

1. **Paramètre statique unique** : `src/app/[orgSlug]/layout.tsx` et `src/app/[orgSlug]/f/[slug]/layout.tsx` (ainsi que `src/app/verify/[code]/page.tsx`) exportent `generateStaticParams()` retournant un unique placeholder (`[{ orgSlug: '_' }]`, `[{ slug: '_' }]`, `[{ code: '_' }]`).
2. **Réécriture côté CDN / Edge** : `netlify.toml` et `public/_redirects` réécrivent en HTTP `200` toute URL `/:orgSlug/<route>/*` vers `/_/<route>/index.html`.
3. **Résolution client (`useOrgSlug`)** : Le hook `src/hooks/use-org-slug.ts` extrait le véritable `orgSlug` depuis `window.location.pathname` sur le domaine plateforme, ou écoute l'événement custom `campusflow:domain-resolved` émis par `CustomDomainResolver` sur un domaine personnalisé.
4. **Middleware Next.js inactif** : `src/middleware.ts` est explicitement un *no-op* documenté car Next.js ignore `middleware.ts` en mode `output: "export"`.

### 5.2 Routage des Domaines Personnalisés (White-Label) & PWA par Tenant

```mermaid
sequenceDiagram
    participant U as Navigateur (ecole.exemple.com/campus)
    participant Edge as Netlify Edge: domain-router.ts
    participant Redirect as Netlify Redirects (netlify.toml)
    participant App as SPA (_/campus/index.html)
    participant CDR as CustomDomainResolver
    participant Supa as Supabase (organizations)

    U->>Edge: GET https://ecole.exemple.com/campus
    Edge->>Edge: Hostname absent de PLATFORM_DOMAINS
    Edge->>Redirect: Rewrite interne -> /_/campus
    Redirect->>App: Sert /_/campus/index.html (200)
    App->>CDR: Mount -> isCustomDomain() == true
    CDR->>CDR: Vérifie cache localStorage (campusflow_custom_domain_v2, TTL 24h)
    alt Cache absent ou expiré
        CDR->>Supa: SELECT slug FROM organizations WHERE custom_domain = ...
        Supa-->>CDR: { slug: "mon-ecole" }
    end
    CDR-->>App: Dispatch Event "campusflow:domain-resolved"
    App->>App: useOrgSlug() reçoit "mon-ecole" & orgPath() génère /campus sans slug
```

- **Manifest PWA dynamique** : `netlify/edge-functions/org-manifest.ts` intercepte `/:orgSlug/manifest.webmanifest` (avant `domain-router`), interroge Supabase pour récupérer le nom et le logo de l'école, et génère un manifest PWA isolé (`start_url: "/<orgSlug>/campus"`, `scope: "/<orgSlug>/"`).
- **Domaines plateforme reconnus** (`src/lib/custom-domain.ts` & `domain-router.ts`) : `netlify.app`, `netlify.live`, `iziteach.com`, `iziteach.app`, `campusflow.app`, `readsgreat.site`, `localhost`, `127.0.0.1` (+ `NEXT_PUBLIC_PLATFORM_DOMAIN`).
- **Automatisation DNS / Alias Netlify** : Le Worker expose `POST /api/domain/register` et `POST /api/domain/remove` (`notification-worker/src/routes/domains.ts`), qui appellent l'API Netlify (`PATCH /api/v1/sites/{siteId}`) pour ajouter ou retirer `domain` et `www.domain` et déclencher le SSL.

### 5.3 Cartographie Complète des Routes

| Segment URL | Fichier Source | Rôle & Fonctionnalités |
|---|---|---|
| `/` | `src/app/page.tsx` | Vitrine SaaS IziTeach (présentation Écoles Physiques & Académies en Ligne, liste des établissements actifs, avis plateforme, bulle Dame SKY) |
| `/onboarding` | `src/app/onboarding/page.tsx` | Assistant de création d'établissement en 6 étapes (identité, rôle, type d'école, localisation, contact/mot de passe Supabase Auth, logo & justificatifs R2) |
| `/demo` | `src/app/demo/page.tsx` | Visite guidée interactive |
| `/login` | `src/app/login/page.tsx` | Connexion globale Admin / SuperAdmin |
| `/superadmin` | `src/app/superadmin/page.tsx` | Console SuperAdmin (17 onglets : overview, library, news, payments, orgs, users, points, pricing, requests, bugs, ads, marketing, email, domains, announcements, sky_agent, compte) |
| `/library`, `/bibliotheque` | `src/app/library/page.tsx` | Bibliothèque numérique publique inter-établissements |
| `/news`, `/actualites` | `src/app/news/page.tsx` | Journal & actualités réseau de la plateforme |
| `/verify`, `/verify/[code]` | `src/app/verify/page.tsx` | Portail public de vérification d'authenticité des certificats (`verify_pro_certificate` RPC) |
| `/dame-sky/confiance` | `src/app/dame-sky/confiance/page.tsx` | Page publique d'architecture souveraine et confidentialité RGPD de Dame SKY |
| `/[orgSlug]` | `src/app/[orgSlug]/page.tsx` | Landing page publique de l'établissement avec sélecteur de 11 templates, inscription multi-étapes et modal d'identifiants générés |
| `/[orgSlug]/login` | `src/app/[orgSlug]/login/page.tsx` | Connexion double mode : Admin (Email/Mot de passe Supabase Auth + procédure de récupération avec pièce d'identité) et Étudiant/Prof (Code d'accès 12 chars + PIN 4 chiffres) |
| `/[orgSlug]/campus` | `src/app/[orgSlug]/campus/page.tsx` | Espace communautaire & pédagogique unifié (navigation basse 5 onglets + FAB : `actus`, `contacts`, `chatdm`, `myspace`, `shop`, `profile`, `library`, `marketplace`, `forms`, `exam_room`) |
| `/[orgSlug]/admin` | `src/app/[orgSlug]/admin/page.tsx` | Backoffice complet de l'établissement (27 onglets typés dans `Tab`, protégé par `AdminErrorBoundary`, adapté via `getSchoolTypeConfig`) |
| `/[orgSlug]/admin/agents` | `src/app/[orgSlug]/admin/agents/page.tsx` | Gestion autonome des clés API MCP (`AiAgentsManager`, quota gratuit de 2 clés + extension à 350 Sky Points) |
| `/[orgSlug]/agent` | `src/app/[orgSlug]/agent/page.tsx` | Workspace plein écran dédié à Dame SKY (dossiers thématiques, STT/TTS vocal, compression d'images Vision, historique) |
| `/[orgSlug]/student/dashboard` | `src/app/[orgSlug]/student/dashboard/page.tsx` | Dashboard étudiant dédié (Accueil, Horaires, Cursus, Notes, Paiements Mobile Money, Épreuves, Profil) |
| `/[orgSlug]/student/pending` | `src/app/[orgSlug]/student/pending/page.tsx` | Écran d'attente de validation d'inscription |
| `/[orgSlug]/prof/dashboard` | `src/app/[orgSlug]/prof/dashboard/page.tsx` | Dashboard professeur dédié (Accueil, Horaires, Cursus, Notes, Salle d'examen, Profil) |
| `/[orgSlug]/library` | `src/app/[orgSlug]/library/page.tsx` | Bibliothèque numérique isolée par organisation |
| `/[orgSlug]/shop` | `src/app/[orgSlug]/shop/page.tsx` | Marketplace / Boutique interne de l'école (`shop_products` / `shop_orders`) |
| `/[orgSlug]/messages` | `src/app/[orgSlug]/messages/page.tsx` | Messagerie directe (DM) & Groupes |
| `/[orgSlug]/f/[slug]` | `src/app/[orgSlug]/f/[slug]/page.tsx` | Remplissage public de formulaires, quiz et sondages avec aide contextuelle Dame SKY |

### 5.4 État Applicatif & Persistance Locale

- **Zustand Store (`src/lib/store.ts` — `useAppStore`)** : État global persisté sous la clé `iziteach-storage` (thème, `isHydrated`, `user`, `currentFiliere`, `currentEnrollment`, `userRole`, `activeTab`, `pendingNavigation` pour deep-linking des notifications, `dmRefreshSignal`, `appSettings`, `supportRequests`, `experienceFeedbacks`).
- **SessionManager (`src/lib/session.ts`)** : Gère la session opaque dans `localStorage` sous `iziteach_session` (avec migration automatique depuis `campusflow_session`) : `session_token` (64 caractères hexadécimaux), `profile_id`, `role` (`teacher | student | admin`), `org_id`, `expires_at` (8h), et cache profil (`sky_points`, `approval_status`, `classroom_id`).
- **Repositories (`src/lib/repositories/`)** : `PostRepository` (RPCs `get_school_posts`, `create_school_post`, `update_school_post`, `delete_school_post`, `toggle_like_post`) et `ChatRepository` (RPCs `get_chat_messages`, `send_chat_message`, `delete_chat_message`).
- **Patch DOM Traduction (`src/components/DomTranslatePatch.tsx` & `translate="no"`)** : Empêche Google Translate de corrompre l'arbre React 19 lors des mutations DOM dynamiques.

---

## 6. Architecture Résiliente Dual-Write & Failover (Supabase ↔ D1)

Pour garantir la haute disponibilité en cas d'indisponibilité ou de redémarrage de Supabase, le projet implémente **`DataProvider` v5** (`src/lib/data-provider.ts`) couplé au Worker Cloudflare et à la base SQLite **Cloudflare D1** (`campusflow-db`).

### 6.1 Principe du Dual-Write (`DataProvider.write`)

1. **Contrat d'idempotence** : L'appelant génère l'UUID côté client (`crypto.randomUUID()`) et le passe à la fois dans `payload.id` et `idempotencyKey`.
2. **Validation applicative préalable** : `validate()` s'exécute avant tout appel réseau (`validatePaiement`, `validateNote`, `validatePost`). Aucune donnée invalide n'est écrite nulle part.
3. **Exécution parallèle** : `Promise.allSettled([primaryOp(), writeToMirror()])` avec timeouts stricts (`PRIMARY_TIMEOUT_MS = 6000 ms`, `MIRROR_TIMEOUT_MS = 5000 ms`).

```mermaid
flowchart LR
    V["1. validate()"] -->|"Valide"| P["2. Promise.allSettled"]
    V -->|"Invalide"| ERR0["Exception immédiate (0 écriture)"]
    P --> S["Supabase Primary (6s timeout)"]
    P --> D["D1 Mirror via Worker /api/d1/:table (5s timeout)"]
    S -->|"OK"| C1{"Mirror OK ?"}
    C1 -->|"Oui"| R1["source: both"]
    C1 -->|"Non"| R2["source: primary_only\n(Alerte Admin + Cron Outbox sync D1)"]
    S -->|"Échec"| C2{"Mirror OK ?"}
    C2 -->|"Oui"| R3["source: mirror_only\n+ POST pending_supabase_sync\n(Replay Cron avec Circuit Breaker)"]
    C2 -->|"Non"| R4["BOTH_SYSTEMS_WRITE_FAILED\nAlerte critique + Erreur UI"]
```

### 6.2 Réplication Bidirectionnelle & Circuit Breaker (`notification-worker/src/services/d1.ts`)

Le Cron Cloudflare (`*/5 * * * *`) exécute à chaque passage :
1. **`processOutbox`** : Lit `sync_outbox` sur Supabase (`synced_at IS NULL`, batch de 100), applique `INSERT OR REPLACE` ou `DELETE` sur les **102 tables autorisées** (`D1_ALLOWED_TABLES`) dans D1, puis marque `synced_at` côté Supabase.
2. **`reconcilePendingSyncs`** : Vérifie la santé de Supabase avec un **Circuit Breaker anti-flapping** stocké en KV (`circuit_breaker_ok_count`, seuil `CIRCUIT_BREAKER_THRESHOLD = 3` checks positifs consécutifs). Une fois Supabase confirmé stable, rejoue par batch de 50 les écritures enregistrées dans `pending_supabase_sync` en mode UPSERT (`Prefer: resolution=merge-duplicates,return=minimal`) avec un maximum de `MAX_RETRY_COUNT = 5` tentatives avant passage en statut `abandoned` et alerte admin.
3. **`purgeSyncResolved`** : Purge les entrées `resolved` de plus de 7 jours.
4. **`DataProvider.read`** : Lit Supabase en priorité (timeout 6s), bascule sur `mirrorFallback` (D1) en cas de panne, et retourne explicitement `source: 'unavailable'` en cas de panne totale afin que l'UI distingue *panne système* et *enregistrement inexistant*.

### 6.3 Stockage Médias Hybride & Offline-First

- **Upload distant 3 niveaux (`src/lib/r2.ts` — `uploadToR2`)** :
  1. **Cloudflare R2** via `POST /api/r2/upload` sur le Worker (max 50 Mo, MIME whitelistés incluant `audio/webm`, `audio/mp4`, `audio/aac` pour les notes vocales, cache CDN 1 an `/r2/*`).
  2. **Repli Supabase Storage** sur le bucket `organization-assets`, puis `campus_assets`.
  3. **Dernier repli local** en Data URL Base64 pour les images `< 3 Mo` afin de ne jamais bloquer l'utilisateur.
- **Stockage appareil façon WhatsApp (`src/lib/media-storage.ts`, `src/lib/local-storage-service.ts`, `src/hooks/use-media-auto-backup.ts`)** :
  - `IndexedDB` (`mdp-media` v2 avec stores `images`, `audio`, `video`, `documents`, `thumbnails`, `meta` ; et `CampusFlowDB` avec `messages`, `mediaFiles`, `conversations`), couplé au Cache API (`mdp-media-v1`, éviction 30 jours) et à une sauvegarde optionnelle vers le **Google Drive personnel** de l'utilisateur via OAuth.

---

## 7. Authentification, Rôles, Permissions & Sécurité

### 7.1 Double Flux d'Authentification

| Profil | Mécanisme d'Authentification | Stockage & Vérification |
|---|---|---|
| **Fondateur / Admin / Directeur / SuperAdmin** | **Supabase Auth** (Email + Mot de passe). Vérification via `organizations.owner_id` ou table `platform_admins` (`is_platform_admin()`). Récupération de compte assistée via `admin_recovery_requests` + pièce d'identité. | JWT Supabase Auth dans `localStorage` (`persistSession: true`, timeout global 10s dans `src/lib/supabase.ts`). |
| **Étudiant / Professeur** | **Code d'accès (12 caractères) + Code PIN (4 chiffres)**. Au premier login, création du PIN via `set_pin` (hashé côté DB). Connexions suivantes via `verify_pin_and_create_session`. | Token opaque 64 hex chars (`session_tokens`, validité 8h) géré par `SessionManager` (`localStorage` `iziteach_session`). Sert aussi à authentifier D1 (`X-CampusFlow-Token`). |

- **Anti-bruteforce PIN** : Table `pin_attempts` + `cleanup_pin_attempts()` limitant les tentatives erronées.
- **Failover session D1** : `requireD1Auth` valide `X-CampusFlow-Token` localement contre la table miroir `session_tokens` de D1 même lorsque Supabase est hors-ligne.

### 7.2 Matrice des 5 Rôles (`src/lib/roles.ts`) & Adaptation Typologique (`src/lib/school-type-adapter.ts`)

`src/lib/roles.ts` définit 5 rôles normalisés (`normalizeRole`) :
- `student` : consultation notes, présences, emploi du temps, inscriptions, paiements, forum, boutique, ressources.
- `teacher` : édition notes et appels, gestion ressources/cours, modération forum, rapports de classe.
- `secretary` (anciennement `staff`) : accès backoffice admin (`canAccessAdmin`), gestion plannings, inscriptions, paiements, étudiants, boutique.
- `director` (anciennement `admin`) : droits complets sur l'établissement incluant professeurs, rôles (`canManageRoles`) et filières (`canManageFilieres`).
- `superadmin` : gouvernance transversale multi-organisations.

En parallèle, `getSchoolTypeConfig(school_type)` (`src/lib/school-type-adapter.ts`) adapte dynamiquement toute la terminologie et les onglets visibles selon 5 catégories : `training_center`, `independent_trainer`, `online_academy`, `higher_education`, `k12_school` (ex : *Classe* → *Session / Cohorte* ou *Offre de Formation* ; *Élève* → *Stagiaire / Apprenant* ; masquage automatique des onglets de discipline scolaire pour les formations adultes).

### 7.3 Garde-Fous Applicatifs & Sécurité

- **Garde anti-bot (`src/lib/anti-bot-guard.ts`)** : `checkHumanActionRateLimit()` bloque la création automatisée de contenus (délai minimal 2,5s entre deux actions, max 8 actions/min par session web) et redirige les scripts vers la passerelle MCP authentifiée.
- **Protection vitrine publique (`src/lib/clean-motto.ts`)** : Assainit automatiquement les slogans et sous-titres publics pour supprimer toute mention interne (`Dame SKY`, `Établissement d'Élite piloté par Dame SKY`) avant affichage ou sauvegarde.
- **Note RLS documentée (`supabase-migrations/MIGRATION_ORDER.md`)** : Comme les étudiants et professeurs utilisent des sessions opaques `localStorage` (hors JWT `auth.uid()` Supabase), plusieurs tables de contenu utilisent des RPCs `SECURITY DEFINER` (`031_secure_posts_rpcs.sql`, `032_secure_chat_rpcs.sql`, `080_fix_classrooms_rls_trainers_and_admins.sql`) ou des policies permissives encadrées par validation applicative et clés Service Role côté Workers.

---

## 8. Cloudflare Worker Unifié (`campusflow-worker`)

Déployé depuis `notification-worker/` (`wrangler.toml`), ce Worker constitue l'épine dorsale Edge du projet.

### 8.1 Bindings & Ressources Cloudflare

| Binding | Type | Nom / Identifiant | Rôle |
|---|---|---|---|
| `CAMPUSFLOW_DB` | D1 Database | `campusflow-db` (`18ca6cd1-0f43-41f1-a3a3-4dffd5998e58`) | Base miroir failover (102 tables), outbox replay, cache MCP |
| `LIBRARY_BUCKET` | R2 Bucket | `campusflow-actifs` | Stockage haute vitesse PDF, images, vidéos, notes vocales |
| `NOTIFICATION_CACHE` | KV Namespace | `993474323b2f4d3ca34a03b56df98713` | Agrégation notifs, dédup cron, compteurs email/jour, circuit breaker, sessions Dame SKY (TTL 30m) |
| `PUSH_TOKEN_CACHE` | KV Namespace | `8a56cb5cc94642cebf2ffbbdb3a2326c` | Cache des tokens/abonnements Web Push |
| `UNREAD_COUNTERS` | KV Namespace | `317732e686984fcaa7fce3ed7d61cc57` | Compteurs non-lus temps réel par utilisateur |
| `USER_PREFERENCES` | KV Namespace | `a69d6d564ebf4137802f80d4bbb72a87` | Préférences in-app/push par utilisateur et type |
| `AI` | Workers AI | Binding natif Cloudflare | Traduction M2M100 + LLM de repli (LLaMA 3.3, DeepSeek R1, Qwen 2.5) |
| Cron Trigger | Scheduled | `*/5 * * * *` | Heartbeat toutes les 5 min : rappels, actions IA, Autopilot Pulse, rapport Dame SKY, sync D1 ↔ Supabase |

### 8.2 Cartographie des Endpoints du Worker (`notification-worker/src/index.ts`)

- **Notifications & Web Push VAPID (RFC 8291)** :
  - `POST /notify`, `GET /notify/count`, `PATCH /notify/read`, `PATCH /notify/read-all`, `GET /notify/list`, `GET|PATCH /notify/preferences`
  - `POST /api/push/register`, `POST /api/push/unregister`, `GET /api/push/vapid-key`, `POST /api/push/send`
  - Inclut agrégation temporelle KV, rate-limiting (`10s` min entre pushes, `50/heure`), anti-doublon client/worker sur 30s, et routage deep-link dans `public/sw.js` (complété côté client par `src/lib/daily-engagement.ts` pour les rappels quotidiens 07h30 / 13h00 / 19h00).
- **Failover D1 & Santé** :
  - `GET /health` & `/api/status` (latences Supabase + D1 + compteur `pending_syncs`)
  - `POST|GET|DELETE /api/d1/:table` (protégé par `requireD1Auth` + whitelist 102 tables)
- **Stockage R2** :
  - `POST /api/r2/upload`, `POST /api/r2/delete` (auth `ADMIN_KEY`), `GET /api/r2/list`, `GET /r2/*`
- **Email Dual-Provider (`services/email.ts`) & Inscription (`POST /api/inscription`)** :
  - `POST /api/email/send`, `GET /api/email/status`
  - Envoi prioritaire via **Resend** (100/jour) avec bascule automatique sur **Brevo** (300/jour) en cas de code 429/quota dépassé (compteurs suivis en KV).
- **Traduction Multilingue IA (`services/ai.ts`)** :
  - `POST /api/translate`, `GET /api/translate/languages`
  - Supporte **36 langues** dans `IZITEACH_SUPPORTED_LANGUAGES` (9 internationales + 9 langues africaines Tier 1 + 18 langues africaines Tier 2 comme Lingala, Fulfulde, Bambara, Wolof, Swahili, Ewondo, Duala, Beti-Fang, etc.), avec découpage sémantique par phrases, détection de boucles répétitives (`hasRepetitiveLoop`) et détection de fuite française (`hasFrenchLeakage`). Côté client, `src/lib/course-translation-service.ts` gère la file asynchrone multi-tâches et le cache `localStorage`.
- **Gestion SuperAdmin & Styles (Bypass RLS sécurisé Service Role)** :
  - `POST /api/superadmin/org/update` (mise à jour + cascade du `slug`), `POST /api/superadmin/org/delete` (suppression en cascade sur 25 tables), `POST /api/org/update-style`
- **Domaines Personnalisés** :
  - `POST /api/domain/register`, `POST /api/domain/remove`
- **IA, Dame SKY, Autopilot, MCP & Marketing** :
  - `POST /api/sky-agent/chat`, `DELETE /api/sky-agent/session`, `POST /api/sky-agent/trigger-report`
  - `POST /api/sky-agent/autopilot-create`, `POST /api/sky-agent/autopilot-interact`, `GET /api/sky-agent/autopilot-school-data`, `PATCH /api/sky-agent/autopilot-toggle`, `POST /api/sky-agent/autopilot-batch-connect`, `POST /api/sky-agent/autopilot-batch-disconnect`, `POST /api/sky-agent/autopilot-pulse`
  - `POST /api/agent/webhook` (`/agent-webhook`, `/api/agent-events`)
  - `/mcp-gateway`, `/api/mcp`, `/api/mcp-gateway`, `/mcp`, `/sse`
  - `POST /api/marketing/ai-deep-research`, `ai-generate-creatives`, `ai-smart-reply`, `ai-generate-sequence`
  - `GET /api/marketing/track-open/:leadId` (pixel GIF 1x1) & `GET /api/marketing/track-click/:leadId` (redirection 302)

---

## 9. Intelligence Artificielle, Dame SKY, Autopilot & Passerelles MCP

### 9.1 Architecture de Dame SKY (`services/sky-agent.ts` & `src/hooks/use-sky-agent.ts`)

Dame SKY est l'assistante IA contextuelle intégrée aux trois rôles (`admin`, `prof`, `student`), accessible soit via la bulle flottante (`SkyAgentBubble` / `SkyAgentChat`), soit en plein écran (`/[orgSlug]/agent`).

- **Cascade d'inférence côté serveur** :
  1. **Agent Externe configuré** (`get_active_chat_agent` RPC) : Anthropic Claude (`claude-opus-4-5` ou modèle configuré) ou provider OpenAI-compatible (OpenAI, MANUS, Groq, Mistral) avec clé API stockée exclusivement côté serveur.
  2. **DeepSeek calibré économique** : `deepseek-v4-flash` (plafonné à `max_tokens: 450`, fenêtre glissante 4 derniers messages de 600 chars) ou `deepseek-v4-flash-vision-exp` (`max_tokens: 500`) pour l'analyse de photos de devoirs pré-compressées côté client par `compressImageForVision` (`800px`, JPEG ~35-60 Ko).
  3. **Cloudflare Workers AI (Fallback gratuit multi-modèles)** : Cascade `@cf/meta/llama-3.3-70b-instruct-fp8-fast` → `@cf/deepseek-ai/deepseek-r1-distill-qwen-32b` → `@cf/qwen/qwen2.5-72b-instruct` → `@cf/meta/llama-3.1-70b-instruct` → `@cf/mistral/mistral-7b-instruct-v0.2` → `@cf/meta/llama-3.1-8b-instruct`.
- **Ancrage Curriculum & Mémoire** : Injecte le référentiel officiel de l'école (`get_public_courses_for_agent`, filières, classes, matières, leçon active), les `dame_sky_skills` activés, un des 4 tempéraments (`caring`, `strict_pedagogue`, `uncompromising`, `strategic_mentor`) et maintient l'historique en KV (`damesky:session:<id>`, TTL 30 min) + dossiers thématiques (`dame_sky_projects`, `dame_sky_conversations`).
- **Balises d'action détectées en sortie** :
  - `[REWARD_POINT: motif]` → attribution de Sky Points de révision (`reward_student_revision_point`)
  - `[FRAUD_DETECTED: motif]` → refus anti-triche examens
  - `[BUG_DETECTED: titre | desc]` → remontée technique automatique
  - `[SAFETY_ALERT: type | détails]` → journalisation dans `dame_sky_safety_alerts`

### 9.2 Pilote Automatique, Agents Événementiels & Rapport Exécutif

- **Autopilot School (`autopilot-school.ts` & `autopilot-actions.ts`)** : À partir d'un nom, d'une typologie et d'une liste de filières, génère automatiquement via DeepSeek l'organisation, les filières, les classes, les professeurs référents, les matières, chapitres, leçons, quiz d'auto-évaluation et annonces de bienvenue, puis anime périodiquement le campus (`runAutopilotCampusPulse`) et interprète les ordres en langage naturel du SuperAdmin (`create_classroom`, `grade_all_submissions`, `accept_all_inscriptions`, `create_exam`, etc.).
- **Moteur Autonome Événementiel (`autonomous-agent.ts`)** : Reçoit les webhooks DB (`059` / `068`) sur `/api/agent/webhook`, enrichit le contexte (soumission d'exercice, absence répétée, chapitre publié) et déclenche les outils MCP appropriés en journalisant dans `ai_agent_logs`.
- **Rapport Quotidien Exécutif (`autonomous-report.ts`)** : À l'heure UTC paramétrée dans `dame_sky_config`, collecte **uniquement des compteurs anonymisés** (aucun nom, email ou identifiant élève ne quitte Supabase), génère une synthèse via DeepSeek et l'envoie par email au SuperAdmin.

### 9.3 Passerelles MCP (Model Context Protocol — JSON-RPC 2.0)

Le projet expose **deux passerelles MCP** ainsi qu'un **pont Stdio local** :

| Passerelle | Fichier Source | Nombre d'outils | Mécanisme |
|---|---|---|---|
| **Cloudflare Worker MCP Gateway** (Primaire Edge) | `notification-worker/src/mcp/gateway.ts` & `tools.ts` | **87 outils** | Exécution edge sur D1 + synchronisation asynchrone Supabase REST |
| **Supabase Edge Function MCP Gateway** | `supabase/functions/mcp-gateway/index.ts` | **74 outils** | Exécution directe PostgreSQL Deno |
| **Pont Stdio Local (IDE / Desktop)** | `scripts/mcp-stdio.js` | Relais vers Worker | Lit `stdin` JSON-RPC 2.0 et relaye vers `/mcp-gateway` avec `IZITEACH_MCP_KEY` |

- **Authentification & Contrôle d'accès** : Clé API préfixée `cf_live_*` vérifiée via `verify_ai_agent_key` (`ai_agent_keys`), rate-limiting par minute, permissions granulaires (`read:curriculum`, `write:curriculum`, `read:students`, `write:students`, `read:grades`, `write:grades`, `write:schedule`, `write:library`, `write:exams`, `write:forms`, `superadmin:*`, `marketing:*`), journalisation systématique (`ai_agent_logs`) et mise en file d'approbation humaine (`ai_pending_actions`) au-delà de `bulk_action_threshold`.
- **Domaines couverts par les outils MCP** : Cursus & Drip Content (`schedule_chapter`, `publish_scheduled_chapter`, `unlock_chapter`, `bulk_create`), Traduction & Synthèse vocale TTS (`generate_lesson_audio`), Étudiants & Profs, Notes & Présences, Emploi du temps & Plans de formation, Bibliothèque & Compilation en livre (`compile_curriculum_to_book`), Examens & Sessions, Formulaires, Chat, Support & Bugs, SuperAdmin & Sky Points, Marketing & Campagnes.

### 9.4 Hub Marketing & CRM IA (`src/components/superadmin/marketing/` & `marketing-ai.ts`)

Accessible dans le panneau SuperAdmin (`MarketingHub`), il combine 7 sous-modules :
1. **Deep Research & Lead Scraper IA** (`POST /api/marketing/ai-deep-research`) → `marketing_leads`
2. **Campagnes Email** (`marketing_campaigns`) avec variables dynamiques, tracking d'ouverture 1x1 (`/api/marketing/track-open/:id`) et tracking de clics (`/api/marketing/track-click/:id`)
3. **Séquences Drip Automatisées** (`POST /api/marketing/ai-generate-sequence`)
4. **Studio Publicitaire & Remix IA** (`POST /api/marketing/ai-generate-creatives`)
5. **Boîte de Réception & IA Closer** (`POST /api/marketing/ai-smart-reply`)
6. **CRM & Analytics Temps Réel**
7. **Calendrier Marketing**

---

## 10. Paiements CamerPay, Documents PDF, Modules Métier & Standalone Studio

### 10.1 Architecture Financière CamerPay (`src/lib/payment-service.ts`, `camerpay.ts`, `netlify/functions/camerpay-*.ts`)

Le modèle repose sur **un compte marchand CamerPay unique appartenant au SuperAdmin** avec reversement automatisé vers chaque école :

```mermaid
sequenceDiagram
    participant E as Étudiant (PaymentModal)
    participant NF as Netlify Function (/api/camerpay/initiate)
    participant CP as CamerPay API (camerpay.biz)
    participant WH as Netlify Webhook (/api/camerpay/webhook)
    participant DB as Supabase (payment_transactions, platform_commissions, mass_payouts)

    E->>NF: POST { organizationId, paymentType, amount, method }
    NF->>CP: initiatePayment() (idempotency_key = invoiceId)
    CP-->>NF: { uuid, pay_url }
    NF->>DB: INSERT payment_transactions (status: 'pending')
    NF-->>E: Redirection vers pay_url (Orange Money / MTN MoMo / Stripe / PayPal)
    CP->>WH: POST Webhook + signature HMAC (x-camerpay-signature)
    WH->>WH: verifyCamerPayWebhookSignature()
    WH->>DB: UPDATE payment_transactions ('completed') + MAJ school_payments/enrollments
    WH->>DB: RPC create_commission_and_queue_payout()
    WH->>CP: executeMassPayout() vers org_payout_config (Mobile Money / Virement de l'école)
    CP-->>WH: { payout_id, status }
```

- **Endpoints Netlify Functions** : `/api/camerpay/initiate`, `/api/camerpay/webhook`, `/api/camerpay/status/:uuid`, `/api/camerpay/config` (GET/POST `org_payout_config`), `/api/camerpay/payout/retry` (relance réservée SuperAdmin).
- **Convertisseur Multi-Devises (`src/lib/currency-converter.ts`)** : Devise pivot `XAF` (`FCFA`), parité fixe légale `EUR` (`1 EUR = 655,957 FCFA`), et `USD` actualisé en direct via API de change avec cache `localStorage` de 12h (fallback `600 FCFA`).

### 10.2 Génération de Documents Officiels & Vérification

Tous les documents officiels sont générés côté client en HTML typographié haute précision avec impression/export PDF navigateur, cachet et signature de l'établissement :
- **Bulletins de notes (`src/lib/bulletin-pdf.ts`)** : 5 gabarits (*Classique Camerounais*, *Universitaire LMD*, *Formation Professionnelle*, *Bilingue FR/EN*, *Moderne Minimaliste*) + calcul des moyennes pondérées et rangs.
- **Certificats & Attestations PRO (`src/lib/certificate-pdf.ts`)** : 5 gabarits dont *Métier & Compétences PRO* avec code de vérification (`CF-PRO-...`), volume horaire, accréditation et lien `/verify/[code]`.
- **Reçus de paiement (`src/lib/receipt-pdf.ts`)** : 5 gabarits avec numérotation unique.
- **Manuels de cours (`src/lib/curriculum-book-pdf.ts`)** : Compilation d'une matière, ses chapitres, leçons et exercices en livre structuré imprimable.

### 10.3 Modules Métier Spécifiques

- **Cursus & Drip Content (`src/lib/cursus-drip-service.ts` & `src/components/campus/cursus/`)** : Gestionnaire de déverrouillage temporel (`unlock_date`, `lock_date`, `is_drip_locked`, `period_name`), avec **accélération adaptative** pour les cohortes courtes (1 ou 3 mois vs cursus standard 6 mois). Éditeur riche multi-blocs (`rich-content-editor.tsx`), lecteur de leçons (`lesson-reader.tsx`), prise de notes (`lesson_reader_notes`), exercices interactifs et suivi de progression (`lesson_progress`).
- **Duplication Profonde de Formation (`src/lib/formation-duplication-service.ts`)** : Clone une `classroom` (tarifs, affiches, rythmes, `schedule_config`, compétences) ainsi que l'intégralité de son arbre `subjects` → `chapters` → `lessons` → `exercises`, avec boucle de résilience sur erreur `PGRST204` et fallback RPC `create_classroom_secure`.
- **Salle d'Évaluation Sécurisée (`src/components/campus/exam-room/`)** : Mode structuré (`qcm`, `vrai_faux`, `redaction`, `texte_a_trou`) et mode PDF interactif annotable (`pdf-exam-builder.tsx` + `pdfjs-dist`), surveillance de session en direct (`exam_sessions`, `exam_participants`, `exam_permission_requests`), correction et rapport.
- **Worker WhatsApp (`scripts/whatsapp-worker/index.js`)** : Microservice Node.js autonome basé sur `@whiskeysockets/baileys`, déployable sur PC secrétariat ou smartphone Android via **Termux**, qui dépile `whatsapp_queue` sur Supabase avec délai anti-ban configurable (`MESSAGE_DELAY_MS=3000`).

### 10.4 Module Autonome `standalone-landing-studio/`

Ce répertoire extrait les composants de personnalisation et **10 templates de landing page** en un package TypeScript autonome 100% compatible **Cloudflare native** (sans dépendance Supabase/Next.js) :
- **Composants** : `TemplateCustomizerStudio`, `TemplateCustomizerModal`, `TemplateRenderer`, `template-data-adapter.ts`, `ProgramCardSessionSelector`, et les 10 templates (`bento_grid`, `bento_box`, `glass_showcase`, `segmented_hub`, `hub_onglets`, `coach_pastelle`, `creative_studio`, `tech_mentor`, `product_mastery`, `nexis_studio` — la plateforme principale y ajoute un 11e identifiant `classic`).
- **Backend Cloudflare inclus** : `cloudflare/schema-d1.sql`, `cloudflare/worker-landing-api.ts` (`/api/landing/*` sur D1 + R2), `cloudflare/cloudflare-client.ts`.

---

## 11. Modèle de Données (Supabase PostgreSQL & Cloudflare D1)

Les schémas SQL sont répartis entre `supabase-migrations/` (`002` à `081`, exécutées manuellement selon `MIGRATION_ORDER.md`), `supabase/migrations/` (patches et `FULL_DATABASE_SYNC_ALL_FEATURES.sql`), et `notification-worker/d1-*.sql` (102 tables autorisées en miroir D1).

### 11.1 Domaines Fonctionnels & Tables Principales

| Domaine | Tables Principales | RPCs / Fonctions Clés |
|---|---|---|
| **Multi-Tenant & Configuration** | `organizations`, `platform_admins`, `platform_settings`, `platform_config`, `app_settings`, `admin_recovery_requests` | `is_platform_admin`, `superadmin_get_stats`, `superadmin_get_orgs`, `superadmin_update_org`, `claim_org_ownership` |
| **Auth & Sécurité Sessions** | `session_tokens`, `pin_attempts`, `security_audit_log` | `set_pin`, `verify_pin`, `verify_pin_and_create_session`, `resolve_session`, `invalidate_session` |
| **Académique & Scolarité** | `filieres`, `promotions`, `enrollments`, `classrooms`, `subjects`, `rooms`, `teacher_profiles`, `student_profiles`, `student_documents`, `inscription_requests`, `timetable_slots`, `attendance`, `disciplines`, `evaluations`, `grades`, `grade_disputes` | `generate_matricule`, `create_classroom_secure`, `upsert_student_from_inscription`, `notify_admin_on_inscription`, `verify_pro_certificate` |
| **Cursus & E-Learning** | `chapters`, `lessons`, `exercises`, `exercise_submissions`, `lesson_progress`, `lesson_reader_notes`, `lesson_video_views`, `cursus_periods`, `teacher_curricula`, `subject_programs` | `iziteach_languages`, `content_translations` (support multilingue `060`) |
| **Examens & Formulaires** | `exam_papers`, `exam_sessions`, `exam_participants`, `exam_permission_requests`, `forms`, `form_fields`, `form_responses`, `form_answers` | — |
| **Paiements & Commissions** | `school_payments`, `payment_transactions`, `org_payout_config`, `platform_commissions`, `mass_payouts`, `pro_session_milestones` | `create_commission_and_queue_payout`, `get_platform_payment_stats` |
| **Social, Chat & Communauté** | `school_posts`, `post_comments`, `stories`, `story_comments`, `tutoring_requests`, `experience_feedbacks`, `chat_conversations`, `chat_participants`, `chat_messages`, `direct_messages`, `message_reactions`, `study_groups`, `study_group_members`, `study_group_join_requests`, `study_group_messages`, `forum_threads`, `forum_replies` | `get_school_posts`, `create_school_post`, `update_school_post`, `delete_school_post`, `toggle_like_post`, `get_chat_messages`, `send_chat_message`, `delete_chat_message`, `join_or_create_topic_group` |
| **Bibliothèque, Shop & Pubs** | `library_items`, `library_favorites`, `library_reading_history`, `library_ads`, `shop_products`, `shop_orders`, `marketplace_products`, `marketplace_orders`, `marketplace_favorites`, `advertisements`, `ad_views`, `school_reviews`, `platform_reviews`, `org_reviews` | `submit_platform_review`, `award_review_sky_points` |
| **Gamification Sky Points** | `sky_points`, `sky_transactions`, `sky_points_history`, `sky_points_transactions`, `sky_point_packs`, `sky_point_requests`, `sky_points_log` | `spend_sky_point`, `claim_daily_sky_point`, `use_chat_credit`, `superadmin_credit_org_sky_points`, `reward_student_revision_point` |
| **Notifications & Queues** | `notifications`, `admin_notifications`, `notification_preferences`, `notification_queue`, `push_tokens`, `push_subscriptions`, `whatsapp_queue`, `email_dispatch_logs`, `announcements`, `superadmin_announcements` | `get_unread_notification_count`, `mark_all_notifications_read`, `queue_whatsapp_message`, `broadcast_notification` |
| **IA, Dame SKY, MCP & CRM** | `ai_agent_keys`, `ai_agent_logs`, `ai_pending_actions`, `ai_permission_catalog`, `ai_agent_webhook_config`, `dame_sky_config`, `dame_sky_safety_alerts`, `dame_sky_projects`, `dame_sky_conversations`, `dame_sky_skills`, `marketing_leads`, `marketing_campaigns`, `bug_reports`, `feature_suggestions` | `create_ai_agent_key`, `verify_ai_agent_key`, `revoke_ai_agent_key`, `log_ai_action`, `review_ai_pending_action`, `get_active_chat_agent`, `get_public_courses_for_agent`, `dispatch_autonomous_ai_event`, `get_marketing_leads`, `bulk_save_marketing_leads` |
| **Réplication & Failover** | `sync_outbox` (Supabase), `pending_supabase_sync` (D1), `system_alerts` (D1), `system_health` | `fn_sync_outbox`, `cleanup_sync_outbox` |

---

## 12. Infrastructure de Déploiement & Variables d'Environnement

### 12.1 Cibles de Déploiement

- **Frontend + Edge + Functions sur Netlify (`netlify.toml`)** :
  - Build : `npm run build` → export statique dans `out/` (Node `20`, `SECRETS_SCAN_ENABLED = "false"`).
  - Edge Functions : `org-manifest` (`/:orgSlug/manifest.webmanifest`) puis `domain-router` (`/*`).
  - Serverless Functions : `/api/camerpay/*` et `/api/inscription`.
- **Support alternatif Cloudflare Pages (`package.json`, `wrangler.jsonc`, `open-next.config.ts`, `public/_redirects`)** :
  - Scripts `cf:build`, `cf:deploy` (`npx wrangler pages deploy out/ --project-name iziteach`), `cf:preview`.
- **Cloudflare Worker (`notification-worker/wrangler.toml`)** :
  - Déployé séparément via `npx wrangler deploy src/index.ts --config wrangler.toml` (Cron `*/5 * * * *`).

### 12.2 Variables d'Environnement & Secrets

| Scope | Variables |
|---|---|
| **Frontend Public (`NEXT_PUBLIC_*`)** | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_WORKER_URL`, `NEXT_PUBLIC_NOTIFICATION_WORKER_URL`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_API_KEY`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_PLATFORM_DOMAIN`, `NEXT_PUBLIC_SUPERADMIN_ID` |
| **Netlify Serverless Secrets** | `SUPABASE_SERVICE_ROLE_KEY`, `CAMERPAY_BEARER_TOKEN`, `CAMERPAY_WEBHOOK_SECRET` |
| **Cloudflare Worker Secrets / Vars** | `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_EMAIL`, `ADMIN_KEY`, `SUPERADMIN_PROFILE_ID`, `DEEPSEEK_API_KEY`, `NETLIFY_AUTH_TOKEN`, `NETLIFY_SITE_ID`, `RATE_LIMIT_PUSH_INTERVAL_MS`, `RATE_LIMIT_HOURLY_MAX`, `BROADCAST_RATE_LIMIT_MS` |
| **Worker WhatsApp (`scripts/whatsapp-worker/.env`)** | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `MESSAGE_DELAY_MS`, `AUTO_STOP_WHEN_EMPTY` |

---

## 13. Notes sur l'Historique & Dette Technique

1. **Héritage du fork *Maison de Prière* → *CampusFlow* → *IziTeach*** :
   - Certains artefacts hérités coexistent dans le dépôt sans impacter le cœur SaaS : `public/bible/` (fichiers texte), `generate_audiobook.py`, `chapitre_1_*.mp3`, ainsi que certaines colonnes/noms historiques en base (`tutoring_requests` avec `prayer_count`/`prayed_by` mappées vers `supportCount`/`supportedBy` dans `src/lib/store.ts`, et le handler cron `prayer_no_response` dans `notification-worker/src/cron.ts`).
   - De même, l'ancienne documentation racine `PROJECT_DOCUMENTATION.md` (datée du 23 mars 2026) décrit encore l'état initial du fork avant le passage à IziTeach, Dame SKY, CamerPay, Autopilot et `standalone-landing-studio`.
2. **Double schéma académique (Université vs École)** :
   - D1 (`d1-lot1.sql`) et Supabase contiennent à la fois des tables historiques typées université (`filieres`, `promotions`, `enrollments`, `matieres`, `notes`, `paiements`, `presences`) et le schéma multi-tenant unifié (`classrooms`, `subjects`, `evaluations`, `grades`, `school_payments`, `attendance`). Le champ `shop_products.tenant_id` stocke en pratique `organization_id` (noté dans `MIGRATION_ORDER.md`).
3. **Coexistence `marketplace_*` et `shop_*`** :
   - La boutique utilise activement `shop_products` / `shop_orders` côté pages (`src/app/[orgSlug]/shop/page.tsx`) tout en conservant `marketplace_*` dans les schémas D1 et scripts de nettoyage SuperAdmin.
