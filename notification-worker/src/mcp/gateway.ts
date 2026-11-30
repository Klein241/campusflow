/**
 * MCP Gateway & JSON-RPC Protocol Dispatcher
 */
import { Env } from '../types';
import { json, jsonResponse, errorResponse, CORS_HEADERS } from '../lib/cors';
import { executeMcpToolD1, logMcpAction } from './tools';

// ══════════════════════════════════════════════════════════
// MCP IZITEACH — CLOUDFLARE D1 PRIMARY ENGINE
// ══════════════════════════════════════════════════════════

const WORKER_MCP_TOOLS = [
    {
        name: 'list_subjects',
        description: 'Lister toutes les matières de l\'organisation',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: { class_id: { type: 'string' } } },
    },
    {
        name: 'list_chapters',
        description: 'Lister les chapitres d\'une matière',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: { subject_id: { type: 'string' } }, required: ['subject_id'] },
    },
    {
        name: 'list_lessons',
        description: 'Lister les leçons d\'un chapitre avec le nombre et détails des exercices associés',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: { chapter_id: { type: 'string' } }, required: ['chapter_id'] },
    },
    {
        name: 'get_lesson',
        description: 'Obtenir le contenu textuel complet, le résumé et les notions d\'une leçon publiée dans l\'école pour expliquer aux élèves dans le chat',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: { lesson_id: { type: 'string' } }, required: ['lesson_id'] },
    },
    {
        name: 'search_published_lessons',
        description: 'Rechercher des leçons et chapitres publiés par mot-clé ou matière pour répondre précisément aux questions des élèves et professeurs dans le chat',
        permission: 'read:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Mot-clé ou thème du cours recherché (ex: Dérivées, Guerre Froide, Photosynthèse)' },
                subject_id: { type: 'string', description: 'ID de la matière (optionnel)' },
                class_id: { type: 'string', description: 'ID de la classe (optionnel)' },
                limit: { type: 'number', description: 'Nombre de leçons retournées (défaut: 10)' },
            },
            required: ['query'],
        },
    },
    {
        name: 'get_formation_curriculum',
        description: 'Récupérer le cursus complet structuré d\'une formation/matière (école, classe/tarif/durée, chapitres, leçons et exercices). Utiliser include_content=false pour un aperçu rapide et charger les leçons à la demande via get_lesson.',
        permission: 'read:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                subject_id: { type: 'string', description: 'UUID de la matière / formation' },
                class_id: { type: 'string', description: 'UUID de la classe / formation (optionnel)' },
                include_content: { type: 'boolean', description: 'Inclure le contenu complet des leçons (défaut: false pour un chargement léger)' },
            },
        },
    },
    {
        name: 'list_exercises',
        description: 'Lister les exercices d\'une leçon ou d\'un chapitre',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: { lesson_id: { type: 'string' }, chapter_id: { type: 'string' } } },
    },
    {
        name: 'create_subject',
        description: 'Créer une nouvelle matière',
        permission: 'write:curriculum',
        inputSchema: { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string' }, class_id: { type: 'string' } }, required: ['name'] },
    },
    {
        name: 'update_subject',
        description: 'Modifier une matière existante',
        permission: 'write:curriculum',
        inputSchema: { type: 'object', properties: { subject_id: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' } }, required: ['subject_id'] },
    },
    {
        name: 'delete_subject',
        description: 'Supprimer une matière (et ses chapitres/leçons)',
        permission: 'write:curriculum',
        inputSchema: { type: 'object', properties: { subject_id: { type: 'string' } }, required: ['subject_id'] },
    },
    {
        name: 'create_chapter',
        description: 'Créer un chapitre dans une matière avec programmation temporelle progressive (Drip Content)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                subject_id: { type: 'string', description: 'UUID de la matière parente' },
                title: { type: 'string', description: 'Titre du chapitre' },
                description: { type: 'string', description: 'Description pédagogique ou objectifs' },
                order_index: { type: 'number', description: 'Position ou ordre du chapitre' },
                position: { type: 'number', description: 'Position ou ordre du chapitre' },
                period_name: { type: 'string', description: 'Nom de la période/semaine (ex: "Semaines 1 à 3", "Mois 1")' },
                semaine: { type: 'string', description: 'Alias pour period_name (ex: "Semaines 1 à 3")' },
                unlock_date: { type: 'string', description: 'Date de déverrouillage automatique (ISO ou YYYY-MM-DD, ex: "2026-10-07T08:00:00Z")' },
                available_from: { type: 'string', description: 'Alias pour unlock_date' },
                date_debut: { type: 'string', description: 'Alias pour unlock_date' },
                date_publication: { type: 'string', description: 'Alias pour unlock_date' },
                lock_date: { type: 'string', description: 'Date de reverrouillage/fin de visibilité (optionnel)' },
                available_until: { type: 'string', description: 'Alias pour lock_date' },
                date_fin: { type: 'string', description: 'Alias pour lock_date' },
                is_drip_locked: { type: 'boolean', description: 'Si true, verrouille manuellement le chapitre jusqu\'à déblocage' },
                is_locked: { type: 'boolean', description: 'Alias pour is_drip_locked' },
                status: { type: 'string', enum: ['published', 'draft', 'scheduled'], description: 'Statut du chapitre (défaut: published ou scheduled si unlock_date futur)' },
            },
            required: ['subject_id', 'title']
        },
    },
    {
        name: 'update_chapter',
        description: 'Modifier un chapitre existant (titre, description, position, période et date de déverrouillage programmée)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                chapter_id: { type: 'string', description: 'UUID du chapitre' },
                title: { type: 'string', description: 'Nouveau titre' },
                description: { type: 'string', description: 'Nouvelle description' },
                position: { type: 'number', description: 'Nouvelle position' },
                period_name: { type: 'string', description: 'Nom de la période (ex: "Semaines 4 à 6")' },
                semaine: { type: 'string', description: 'Alias pour period_name' },
                unlock_date: { type: 'string', description: 'Date de déverrouillage automatique (ISO ou YYYY-MM-DD)' },
                available_from: { type: 'string', description: 'Alias pour unlock_date' },
                date_debut: { type: 'string', description: 'Alias pour unlock_date' },
                date_publication: { type: 'string', description: 'Alias pour unlock_date' },
                lock_date: { type: 'string', description: 'Date de fin de visibilité (optionnel)' },
                available_until: { type: 'string', description: 'Alias pour lock_date' },
                date_fin: { type: 'string', description: 'Alias pour lock_date' },
                is_drip_locked: { type: 'boolean', description: 'Verrouillage forcé (cadenas)' },
                is_locked: { type: 'boolean', description: 'Alias pour is_drip_locked' },
                status: { type: 'string', enum: ['published', 'draft', 'scheduled'] },
            },
            required: ['chapter_id']
        },
    },
    {
        name: 'delete_chapter',
        description: 'Supprimer un chapitre',
        permission: 'write:curriculum',
        inputSchema: { type: 'object', properties: { chapter_id: { type: 'string' } }, required: ['chapter_id'] },
    },
    {
        name: 'schedule_chapter',
        description: 'Programmer la publication et le déverrouillage automatique d\'un chapitre à une date précise (Drip Content pédagogique)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                chapter_id: { type: 'string', description: 'UUID du chapitre à programmer' },
                classroom_id: { type: 'string', description: 'UUID ou nom de la classe (optionnel)' },
                class_id: { type: 'string', description: 'Alias pour classroom_id' },
                available_from: { type: 'string', description: 'Date de déverrouillage (ISO ou YYYY-MM-DD, ex: "2026-10-07T08:00:00Z")' },
                unlock_date: { type: 'string', description: 'Alias pour available_from' },
                release_date: { type: 'string', description: 'Alias pour available_from' },
                date_debut: { type: 'string', description: 'Alias pour available_from' },
                date_publication: { type: 'string', description: 'Alias pour available_from' },
                available_until: { type: 'string', description: 'Date limite d\'accès ou de fin (optionnel)' },
                lock_date: { type: 'string', description: 'Alias pour available_until' },
                date_fin: { type: 'string', description: 'Alias pour available_until' },
                period_name: { type: 'string', description: 'Période pédagogique (ex: "Semaines 1 à 3 : Fondamentaux")' },
                semaine: { type: 'string', description: 'Alias pour period_name' },
                is_locked: { type: 'boolean', description: 'Si true, verrouille immédiatement avec un cadenas' },
                is_drip_locked: { type: 'boolean', description: 'Alias pour is_locked' },
                is_visible_to_students: { type: 'boolean', description: 'Visibilité pour les étudiants (défaut: true)' },
                status: { type: 'string', enum: ['scheduled', 'published', 'draft'], description: 'Statut du chapitre (défaut: scheduled)' },
            },
            required: ['chapter_id']
        },
    },
    {
        name: 'create_chapter_schedule',
        description: 'Créer un planning de déverrouillage pour un chapitre (alias de schedule_chapter)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                chapter_id: { type: 'string', description: 'UUID du chapitre' },
                classroom_id: { type: 'string', description: 'UUID ou nom de la classe' },
                available_from: { type: 'string', description: 'Date de déverrouillage' },
                release_date: { type: 'string', description: 'Date de publication' },
                available_until: { type: 'string', description: 'Date de fin' },
                period_name: { type: 'string', description: 'Nom de la période' },
                is_locked: { type: 'boolean', description: 'Verrouillé ou non' },
                is_visible_to_students: { type: 'boolean', description: 'Visible aux étudiants' },
            },
            required: ['chapter_id']
        },
    },
    {
        name: 'publish_scheduled_chapter',
        description: 'Publier immédiatement un chapitre programmé (le rend instantanément visible et déverrouillé aux étudiants)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                chapter_id: { type: 'string', description: 'UUID du chapitre à publier' },
            },
            required: ['chapter_id']
        },
    },
    {
        name: 'unlock_chapter',
        description: 'Déverrouiller immédiatement un chapitre (retire le cadenas drip et donne accès aux leçons)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                chapter_id: { type: 'string', description: 'UUID du chapitre à déverrouiller' },
            },
            required: ['chapter_id']
        },
    },
    {
        name: 'list_chapter_schedule',
        description: 'Lister le calendrier de déverrouillage et le statut temporel de tous les chapitres d\'une matière ou classe',
        permission: 'read:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                subject_id: { type: 'string', description: 'UUID ou nom de la matière (optionnel)' },
                classroom_id: { type: 'string', description: 'UUID ou nom de la classe (optionnel)' },
                class_id: { type: 'string', description: 'Alias pour classroom_id' },
            }
        },
    },
    {
        name: 'create_lesson',
        description: 'Créer une leçon dans un chapitre (supporte le français, anglais, arabe et 20+ langues locales africaines, avec support audio vocal R2 automatique ou personnalisé et images)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                chapter_id: { type: 'string' },
                title: { type: 'string' },
                content: { type: 'string', description: 'Contenu textuel, Markdown, ou JSON de ContentBlock[]' },
                duration_minutes: { type: 'number' },
                position: { type: 'number' },
                language: { type: 'string', description: 'Code de langue (ex: fr, en, sw, ha, yo, ig, lin, ful, ewo, dua, bam, kin, etc. Défaut: fr)' },
                generate_audio: { type: 'boolean', description: 'Si true, génère automatiquement une note vocale audio pédagogique IA (TTS MeloTTS/Deepgram) stockée sur R2 et intégrée directement à la leçon' },
                audio_script: { type: 'string', description: 'Texte ou résumé oral personnalisé à synthétiser pour l\'audio (si omis et generate_audio=true, le texte de la leçon sera utilisé)' },
                audio_url: { type: 'string', description: 'URL publique d\'un fichier audio (MP3, WebM sur Cloudflare R2 ou externe) à attacher comme explication vocale' },
                audio_caption: { type: 'string', description: 'Légende ou titre de la note vocale (ex: Explication orale du cours)' },
                audio_duration: { type: 'number', description: 'Durée de l\'audio en secondes (optionnel)' },
            },
            required: ['chapter_id', 'title', 'content'],
        },
    },
    {
        name: 'update_lesson',
        description: 'Modifier une leçon existante (titre, contenu markdown/JSON, durée, langue, ou note vocale audio)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                lesson_id: { type: 'string' },
                title: { type: 'string' },
                content: { type: 'string' },
                duration_minutes: { type: 'number' },
                position: { type: 'number' },
                language: { type: 'string' },
                generate_audio: { type: 'boolean', description: 'Si true, génère ou régénère la synthèse vocale audio de la leçon sur Cloudflare R2' },
                audio_script: { type: 'string', description: 'Texte oral personnalisé à synthétiser pour l\'audio' },
                audio_url: { type: 'string', description: 'URL audio R2 à attacher ou remplacer dans la leçon' },
                audio_caption: { type: 'string', description: 'Légende ou titre de la note vocale' },
            },
            required: ['lesson_id'],
        },
    },
    {
        name: 'add_audio_to_lesson',
        description: 'Ajouter ou attacher un fichier audio (note vocale R2 ou externe) directement à une leçon existante pour le lecteur interactif',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                lesson_id: { type: 'string', description: 'UUID de la leçon cible' },
                audio_url: { type: 'string', description: 'URL publique du fichier audio (Cloudflare R2 ou URL web)' },
                caption: { type: 'string', description: 'Légende ou titre de l\'audio (défaut: Explication audio de la leçon)' },
                duration: { type: 'number', description: 'Durée en secondes (optionnel)' },
            },
            required: ['lesson_id', 'audio_url'],
        },
    },
    {
        name: 'generate_lesson_audio',
        description: 'Générer une synthèse vocale (TTS) IA à partir d\'un texte de cours ou directement depuis une leçon existante, la stocker sur Cloudflare R2 et l\'attacher à la leçon',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                lesson_id: { type: 'string', description: 'UUID de la leçon cible. Si text n\'est pas fourni, le texte de cette leçon sera automatiquement chargé depuis la base de données et synthétisé !' },
                text: { type: 'string', description: 'Texte pédagogique ou résumé à synthétiser en voix audio (optionnel si lesson_id est fourni)' },
                caption: { type: 'string', description: 'Titre ou légende de la note vocale (ex: Résumé vocal de la leçon)' },
                language: { type: 'string', description: 'Code de langue de synthèse (fr, en, es - défaut: langue de la leçon ou fr)' },
            },
        },
    },
    {
        name: 'delete_lesson',
        description: 'Supprimer une leçon',
        permission: 'write:curriculum',
        inputSchema: { type: 'object', properties: { lesson_id: { type: 'string' } }, required: ['lesson_id'] },
    },
    {
        name: 'create_exercise',
        description: 'Créer un exercice dans une leçon (QCM, Vrai/Faux ou rédaction, support multilingue)',
        permission: 'write:exercises',
        inputSchema: { type: 'object', properties: { lesson_id: { type: 'string' }, title: { type: 'string' }, question: { type: 'string' }, type: { type: 'string', enum: ['qcm', 'text', 'true_false'] }, choices: { type: 'array', items: { type: 'string' } }, options: { type: 'array', items: { type: 'string' } }, correct_answer: { type: 'string' }, explanation: { type: 'string' }, questions: { type: 'array' }, max_score: { type: 'number' }, language: { type: 'string', description: 'Code langue (défaut: fr)' } }, required: ['lesson_id', 'title'] },
    },
    {
        name: 'update_exercise',
        description: 'Modifier un exercice existant',
        permission: 'write:exercises',
        inputSchema: { type: 'object', properties: { exercise_id: { type: 'string' }, title: { type: 'string' }, question: { type: 'string' }, type: { type: 'string' }, choices: { type: 'array' }, correct_answer: { type: 'string' }, explanation: { type: 'string' }, questions: { type: 'array' }, max_score: { type: 'number' }, language: { type: 'string' } }, required: ['exercise_id'] },
    },
    {
        name: 'delete_exercise',
        description: 'Supprimer un exercice',
        permission: 'write:exercises',
        inputSchema: { type: 'object', properties: { exercise_id: { type: 'string' } }, required: ['exercise_id'] },
    },
    {
        name: 'bulk_create',
        description: 'Création en masse ultra-rapide (créer toute une arborescence matière/chapitres/leçons/exercices en 1 seul appel avec support multilingue)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                subject_name: { type: 'string', description: 'Nom de la matière (optionnel si subject_id fourni)' },
                subject_id: { type: 'string', description: 'ID de la matière parente existante' },
                class_id: { type: 'string', description: 'ID de la classe cible' },
                language: { type: 'string', description: 'Code langue global pour toutes les leçons (ex: sw, ha, lin, ful, ewo, etc. Défaut: fr)' },
                chapters: {
                    type: 'array',
                    description: 'Liste des chapitres avec leçons et exercices imbriqués',
                    items: {
                        type: 'object',
                        properties: {
                            title: { type: 'string' },
                            description: { type: 'string' },
                            language: { type: 'string' },
                            lessons: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    properties: {
                                        title: { type: 'string' },
                                        content: { type: 'string' },
                                        duration_minutes: { type: 'number' },
                                        language: { type: 'string' },
                                        exercises: { type: 'array' },
                                    },
                                    required: ['title', 'content'],
                                },
                            },
                        },
                        required: ['title'],
                    },
                },
                items: {
                    type: 'array',
                    description: 'Liste plate d\'éléments à créer (chapitres, leçons ou exercices)',
                },
            },
        },
    },
    // ── OUTILS LANGUES AFRICAINES & MULTILINGUISME IZITEACH ──
    {
        name: 'list_supported_languages',
        description: 'Lister toutes les langues supportées par IziTeach pour la création et traduction de cours (5 langues internationales + 20 langues locales africaines avec locuteurs et pays)',
        permission: 'read:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                only_african: { type: 'boolean', description: 'Filtrer uniquement les langues africaines locales' },
            },
        },
    },
    {
        name: 'translate_content',
        description: 'Traduire un texte pédagogique vers une langue locale africaine ou internationale via Meta LLaMA 3.1 Instruct ou injecter une traduction manuelle contrôlée avec mise à jour automatique bilingue d\'une leçon (content + content_original) ou d\'un exercice',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                text: { type: 'string', description: 'Texte pédagogique original à traduire' },
                target_language: { type: 'string', description: 'Code de la langue cible (ex: sw, ha, yo, ig, lin, ful, ewo, dua, bam, kin, mlg, etc.)' },
                source_language: { type: 'string', description: 'Code langue source (défaut: fr)' },
                custom_translated_text: { type: 'string', description: 'Traduction manuelle ou contrôlée fournie directement par l\'agent pour enregistrement immédiat sans passer par le modèle' },
                lesson_id: { type: 'string', description: 'ID optionnel d\'une leçon existante à mettre à jour avec cette traduction (active le lecteur bilingue synchronisé)' },
                exercise_id: { type: 'string', description: 'ID optionnel d\'un exercice existant à mettre à jour' },
            },
            required: ['target_language'],
        },
    },
    {
        name: 'list_students',
        description: 'Lister les étudiants inscrits dans l\'établissement avec classe, matricule et contacts',
        permission: 'read:students',
        inputSchema: { type: 'object', properties: { class_id: { type: 'string' }, search: { type: 'string' }, limit: { type: 'number' } } },
    },
    {
        name: 'create_student',
        description: 'Inscrire un nouvel élève/étudiant dans une classe avec matricule automatique et contacts parents',
        permission: 'admin:students',
        inputSchema: {
            type: 'object',
            properties: {
                first_name: { type: 'string', description: 'Prénom de l\'élève' },
                last_name: { type: 'string', description: 'Nom de famille' },
                classroom_id: { type: 'string', description: 'ID de la classe cible' },
                matricule: { type: 'string', description: 'Matricule personnalisé (optionnel, auto-généré si omis)' },
                phone: { type: 'string' },
                email: { type: 'string' },
                parent_name: { type: 'string' },
                parent_phone: { type: 'string' },
                date_of_birth: { type: 'string' },
            },
            required: ['first_name', 'last_name'],
        },
    },
    {
        name: 'update_student',
        description: 'Mettre à jour le profil d\'un élève (classe, téléphone, statut, etc.)',
        permission: 'admin:students',
        inputSchema: {
            type: 'object',
            properties: {
                student_id: { type: 'string' },
                first_name: { type: 'string' },
                last_name: { type: 'string' },
                classroom_id: { type: 'string' },
                matricule: { type: 'string' },
                phone: { type: 'string' },
                email: { type: 'string' },
                parent_name: { type: 'string' },
                parent_phone: { type: 'string' },
                is_active: { type: 'boolean' },
            },
            required: ['student_id'],
        },
    },
    {
        name: 'delete_student',
        description: 'Désinscrire ou supprimer un profil élève de l\'établissement',
        permission: 'admin:students',
        inputSchema: { type: 'object', properties: { student_id: { type: 'string' } }, required: ['student_id'] },
    },
    {
        name: 'list_teachers',
        description: 'Lister les enseignants et professeurs de l\'établissement avec leurs matières et codes d\'accès',
        permission: 'read:students',
        inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    },
    {
        name: 'create_teacher',
        description: 'Ajouter un nouveau professeur ou enseignant avec spécialité et code d\'accès automatique',
        permission: 'admin:students',
        inputSchema: {
            type: 'object',
            properties: {
                first_name: { type: 'string' },
                last_name: { type: 'string' },
                speciality: { type: 'string' },
                phone: { type: 'string' },
                email: { type: 'string' },
                diplomas: { type: 'string' },
            },
            required: ['first_name', 'last_name'],
        },
    },
    {
        name: 'record_payment',
        description: 'Enregistrer un paiement de scolarité ou frais de scolarité pour un élève (Cash, MTN MoMo, Orange Money, etc.)',
        permission: 'admin:payments',
        inputSchema: {
            type: 'object',
            properties: {
                student_id: { type: 'string', description: 'ID de l\'élève' },
                amount: { type: 'number', description: 'Montant versé' },
                currency: { type: 'string', description: 'Devise (défaut: XAF)' },
                payment_method: { type: 'string', enum: ['cash', 'momo', 'orange_money', 'bank', 'other'] },
                term: { type: 'string', description: 'Trimestre ou motif (ex: Trimestre 1, Inscription)' },
                academic_year: { type: 'string', description: 'Année scolaire (ex: 2025-2026)' },
                reference: { type: 'string', description: 'Numéro de reçu ou référence externe' },
                description: { type: 'string' },
            },
            required: ['student_id', 'amount'],
        },
    },
    {
        name: 'list_payments',
        description: 'Consulter l\'historique des paiements de scolarité avec total encaissé',
        permission: 'admin:payments',
        inputSchema: {
            type: 'object',
            properties: {
                student_id: { type: 'string' },
                academic_year: { type: 'string' },
                term: { type: 'string' },
                limit: { type: 'number' },
            },
        },
    },
    {
        name: 'get_school_stats',
        description: 'Obtenir les statistiques complètes de l\'établissement (effectifs élèves, profs, cours, revenus scolarité, examens)',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: {} },
    },
    {
        name: 'list_chat_messages',
        description: 'Lire les messages récents d\'une conversation ou salle de discussion dans l\'application (DM, groupe ou support)',
        permission: 'read:students',
        inputSchema: {
            type: 'object',
            properties: {
                conversation_id: { type: 'string', description: 'ID de la conversation ou salon de chat' },
                limit: { type: 'number', description: 'Nombre max de messages récents (défaut: 20)' },
            },
            required: ['conversation_id'],
        },
    },
    {
        name: 'send_chat_message',
        description: 'Envoyer une réponse ou un message directement dans un salon de discussion ou chat de l\'application (l\'utilisateur dans l\'app reçoit la réponse en temps réel)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                conversation_id: { type: 'string', description: 'ID de la conversation ou salon de chat cible' },
                content: { type: 'string', description: 'Texte du message ou de la réponse IA' },
                sender_name: { type: 'string', description: 'Nom affiché (ex: MANUS IA, Assistant Pédagogique)' },
            },
            required: ['conversation_id', 'content'],
        },
    },
    {
        name: 'list_classes',
        description: 'Lister les classes de l\'organisation',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: {} },
    },
    {
        name: 'create_class',
        description: 'Créer une nouvelle classe ou formation dans l\'établissement (nom, niveau 1/2/3, cycle, tarif, description, affiche et sessions)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Nom de la classe ou formation (ex: "Développement Web - Niveau 2", "Cohorte Pro 2026")' },
                level: { type: 'number', description: 'Niveau académique (ex: 1, 2, 3... Auto-détecté depuis le nom si omis)' },
                cycle: { type: 'string', description: 'Cycle ou durée de la formation' },
                capacity: { type: 'number', description: 'Capacité maximale d\'étudiants (défaut: 50)' },
                tuition_fee: { type: 'number', description: 'Frais de scolarité en FCFA' },
                frais_scolarite: { type: 'number', description: 'Alias pour tuition_fee' },
                registration_fee: { type: 'number', description: 'Frais d\'inscription en FCFA' },
                frais_inscription: { type: 'number', description: 'Alias pour registration_fee' },
                description: { type: 'string', description: 'Description pédagogique ou compétences' },
                poster_url: { type: 'string', description: 'URL de l\'affiche ou flyer promotionnel' },
                sessions: { type: 'array', description: 'Sessions avec rythmes (1M, 3M, 6M) et tranches de paiement' },
                schedule_config: { type: 'object', description: 'Configuration additionnelle' }
            },
            required: ['name']
        },
    },
    {
        name: 'update_class',
        description: 'Modifier une classe existante (corriger le niveau level à 1, 2 ou 3, modifier le titre, tarif, cycle, description, affiche ou sessions)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                classroom_id: { type: 'string', description: 'UUID de la classe (optionnel si class_id ou name fourni)' },
                class_id: { type: 'string', description: 'Alias pour classroom_id' },
                name: { type: 'string', description: 'Nom ou nouveau titre de la classe' },
                level: { type: 'number', description: 'Nouveau niveau académique (ex: 2 pour Niveau 2). Auto-détecté depuis le nom si omis.' },
                cycle: { type: 'string', description: 'Nouveau cycle ou durée' },
                capacity: { type: 'number', description: 'Capacité maximale' },
                tuition_fee: { type: 'number', description: 'Frais de scolarité en FCFA' },
                frais_scolarite: { type: 'number', description: 'Alias pour tuition_fee' },
                registration_fee: { type: 'number', description: 'Frais d\'inscription' },
                frais_inscription: { type: 'number', description: 'Alias pour registration_fee' },
                description: { type: 'string', description: 'Description pédagogique' },
                poster_url: { type: 'string', description: 'URL de l\'affiche/poster de la formation' },
                sessions: { type: 'array', description: 'Sessions avec échéanciers de paiement' },
                schedule_config: { type: 'object', description: 'Configuration étendue' },
                is_active: { type: 'boolean', description: 'Activer ou archiver la classe' }
            }
        },
    },
    {
        name: 'delete_class',
        description: 'Supprimer ou archiver une classe/formation',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                classroom_id: { type: 'string', description: 'UUID de la classe à supprimer' },
                class_id: { type: 'string', description: 'Alias pour classroom_id' },
                name: { type: 'string', description: 'Nom de la classe si UUID non disponible' }
            }
        },
    },
    {
        name: 'get_org_info',
        description: 'Obtenir les informations générales de l\'organisation',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: {} },
    },
    {
        name: 'list_grades',
        description: 'Consulter les notes et évaluations des étudiants',
        permission: 'read:grades',
        inputSchema: { type: 'object', properties: { student_id: { type: 'string' }, class_id: { type: 'string' }, subject_id: { type: 'string' }, limit: { type: 'number' } } },
    },
    {
        name: 'create_grade',
        description: 'Enregistrer une note d\'évaluation pour un étudiant',
        permission: 'write:grades',
        inputSchema: { type: 'object', properties: { student_id: { type: 'string' }, subject_id: { type: 'string' }, score: { type: 'number' }, max_score: { type: 'number' }, evaluation_title: { type: 'string' }, period: { type: 'string' } }, required: ['student_id', 'subject_id', 'score'] },
    },
    {
        name: 'list_attendance',
        description: 'Consulter le registre des présences',
        permission: 'read:attendance',
        inputSchema: { type: 'object', properties: { class_id: { type: 'string' }, date: { type: 'string' }, limit: { type: 'number' } } },
    },
    {
        name: 'list_schedule',
        description: 'Consulter l\'emploi du temps d\'une classe ou d\'un professeur',
        permission: 'read:schedule',
        inputSchema: { type: 'object', properties: { classroom_id: { type: 'string' }, class_id: { type: 'string' }, day_of_week: { type: 'string' }, subject_id: { type: 'string' } } },
    },
    {
        name: 'create_schedule_slot',
        description: 'Créer un nouveau créneau dans l\'emploi du temps d\'une classe',
        permission: 'write:schedule',
        inputSchema: {
            type: 'object',
            properties: {
                classroom_id: { type: 'string' },
                class_id: { type: 'string' },
                subject_id: { type: 'string' },
                day_of_week: { type: 'string' },
                start_time: { type: 'string' },
                end_time: { type: 'string' },
                room: { type: 'string' },
                teacher_id: { type: 'string' },
            },
            required: ['subject_id', 'day_of_week', 'start_time', 'end_time'],
        },
    },
    {
        name: 'update_schedule',
        description: 'Ajouter ou modifier un créneau d\'emploi du temps',
        permission: 'write:schedule',
        inputSchema: { type: 'object', properties: { slot_id: { type: 'string' }, classroom_id: { type: 'string' }, subject_id: { type: 'string' }, day_of_week: { type: 'string' }, start_time: { type: 'string' }, end_time: { type: 'string' }, room: { type: 'string' }, room_name: { type: 'string' }, teacher_id: { type: 'string' } }, required: ['subject_id', 'day_of_week', 'start_time', 'end_time'] },
    },
    {
        name: 'update_schedule_slot',
        description: 'Modifier un créneau existant de l\'emploi du temps',
        permission: 'write:schedule',
        inputSchema: { type: 'object', properties: { slot_id: { type: 'string' }, classroom_id: { type: 'string' }, subject_id: { type: 'string' }, day_of_week: { type: 'string' }, start_time: { type: 'string' }, end_time: { type: 'string' }, room: { type: 'string' }, teacher_id: { type: 'string' } }, required: ['slot_id'] },
    },
    {
        name: 'delete_schedule_slot',
        description: 'Supprimer un créneau de l\'emploi du temps',
        permission: 'write:schedule',
        inputSchema: { type: 'object', properties: { slot_id: { type: 'string' } }, required: ['slot_id'] },
    },
    {
        name: 'bulk_create_schedule',
        description: 'Créer en masse plusieurs créneaux d\'emploi du temps pour une classe en un seul appel',
        permission: 'write:schedule',
        inputSchema: { type: 'object', properties: { classroom_id: { type: 'string' }, slots: { type: 'array' } }, required: ['slots'] },
    },
    // ── CALENDRIER & PLANS DE FORMATION PAR SEMAINES (CURRICULUM SCHEDULE) ──
    {
        name: 'create_training_plan',
        description: 'Planifier une période ou semaine de formation (ex: "Semaines 1 à 3 : Fondamentaux") avec dates début/fin et synchronisation automatique du déverrouillage des chapitres associés',
        permission: 'write:schedule',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Nom de la période/semaine (ex: "Semaines 1 à 3 : De l\'idée au projet", "Semaine 4 : Genres littéraires")' },
                semaine: { type: 'string', description: 'Alias pour "name"' },
                period_name: { type: 'string', description: 'Alias pour "name"' },
                classroom_id: { type: 'string', description: 'UUID de la classe (optionnel)' },
                class_id: { type: 'string', description: 'Alias pour classroom_id' },
                start_date: { type: 'string', description: 'Date de début (YYYY-MM-DD ou ISO)' },
                date_debut: { type: 'string', description: 'Alias pour start_date' },
                end_date: { type: 'string', description: 'Date de fin (YYYY-MM-DD ou ISO)' },
                date_fin: { type: 'string', description: 'Alias pour end_date' },
                position: { type: 'number', description: 'Ordre séquentiel (ex: 1 pour Semaine 1, 2 pour Semaine 2)' },
                chapter_ids: { type: 'array', items: { type: 'string' }, description: 'UUIDs des chapitres à associer et déverrouiller automatiquement sur cette période' },
                chapter_id: { type: 'string', description: 'UUID d\'un chapitre unique à programmer' },
            },
            required: ['name'],
        },
    },
    {
        name: 'list_training_plans',
        description: 'Consulter le calendrier prévisionnel des périodes et semaines de formation',
        permission: 'read:schedule',
        inputSchema: {
            type: 'object',
            properties: {
                classroom_id: { type: 'string', description: 'UUID de la classe (optionnel)' },
                class_id: { type: 'string', description: 'Alias pour classroom_id' },
            },
        },
    },
    {
        name: 'delete_training_plan',
        description: 'Supprimer une période du plan de formation',
        permission: 'write:schedule',
        inputSchema: {
            type: 'object',
            properties: {
                period_id: { type: 'string', description: 'UUID de la période (cursus_periods)' },
            },
            required: ['period_id'],
        },
    },
    // ── BIBLIOTHÈQUE NUMÉRIQUE & LIVRES ──
    {
        name: 'publish_library_item',
        description: 'Publier un livre, cours, document ou ressource pédagogique dans la Bibliothèque Numérique de l\'établissement',
        permission: 'write:library',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string' },
                description: { type: 'string' },
                category: { type: 'string', enum: ['cours', 'exercice', 'corrige', 'annale', 'guide', 'memoire', 'support', 'general'] },
                content: { type: 'string' },
                file_url: { type: 'string' },
                file_type: { type: 'string' },
                subject_id: { type: 'string' },
                classroom_id: { type: 'string' },
                is_public: { type: 'boolean' },
            },
            required: ['title'],
        },
    },
    {
        name: 'compile_curriculum_to_book',
        description: 'Compiler tous les chapitres, leçons et exercices d\'une matière en un livre complet structuré et le publier automatiquement dans la Bibliothèque Numérique de l\'école',
        permission: 'write:library',
        inputSchema: {
            type: 'object',
            properties: {
                subject_id: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                include_exercises: { type: 'boolean' },
                category: { type: 'string' },
                publish_to_library: { type: 'boolean' },
                is_public: { type: 'boolean' },
            },
            required: ['subject_id'],
        },
    },
    {
        name: 'list_library_items',
        description: 'Consulter et rechercher les livres et documents dans la Bibliothèque Numérique de l\'établissement',
        permission: 'read:library',
        inputSchema: {
            type: 'object',
            properties: {
                category: { type: 'string' },
                subject_id: { type: 'string' },
                classroom_id: { type: 'string' },
                search: { type: 'string' },
                limit: { type: 'number' },
            },
        },
    },
    {
        name: 'delete_library_item',
        description: 'Supprimer un livre ou document de la Bibliothèque Numérique',
        permission: 'write:library',
        inputSchema: { type: 'object', properties: { item_id: { type: 'string' } }, required: ['item_id'] },
    },
    // ── SALLE D'ÉVALUATION & EXAMENS ──
    {
        name: 'list_exam_papers',
        description: 'Lister les épreuves d\'examen et devoirs de la Salle d\'Évaluation',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: { subject: { type: 'string' }, status: { type: 'string' } } },
    },
    {
        name: 'create_exam_paper',
        description: 'Créer une épreuve d\'examen dans la Salle d\'Évaluation (avec barème, questions QCM/rédaction, durée, coefficient, classe, dates)',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string', description: 'Titre de l\'épreuve (ex: "Évaluation du Module 1")' },
                description: { type: 'string', description: 'Consignes ou description générale de l\'épreuve' },
                instructions: { type: 'string', description: 'Consignes d\'examen (alias de description)' },
                subject: { type: 'string', description: 'Nom ou libellé de la matière' },
                subject_id: { type: 'string', description: 'UUID de la matière (optionnel)' },
                classroom_id: { type: 'string', description: 'UUID ou nom de la classe (optionnel)' },
                class_id: { type: 'string', description: 'Alias pour classroom_id' },
                coefficient: { type: 'number', description: 'Coefficient de l\'épreuve (défaut: 1.0)' },
                duration_minutes: { type: 'number', description: 'Durée en minutes (défaut: 60)' },
                total_points: { type: 'number', description: 'Barème total (ex: 20 ou 100)' },
                max_score: { type: 'number', description: 'Alias pour total_points' },
                start_date: { type: 'string', description: 'Date de début ou d\'ouverture de l\'épreuve (ISO ou YYYY-MM-DD)' },
                end_date: { type: 'string', description: 'Date de fin de l\'épreuve' },
                status: { type: 'string', enum: ['draft', 'published', 'archived'], description: 'Statut de l\'épreuve (défaut: published)' },
                questions: {
                    type: 'array',
                    description: 'Liste des questions d\'évaluation',
                    items: {
                        type: 'object',
                        properties: {
                            text: { type: 'string', description: 'Énoncé de la question' },
                            question: { type: 'string', description: 'Alias de text' },
                            type: { type: 'string', enum: ['qcm', 'vrai_faux', 'redaction', 'texte_a_trou'] },
                            points: { type: 'number', description: 'Nombre de points pour cette question' },
                            options: { type: 'array', items: { type: 'string' } },
                            correct: { description: 'Bonne réponse ou index' },
                            answer: { description: 'Alias de correct' },
                        },
                    },
                },
            },
            required: ['title'],
        },
    },
    {
        name: 'update_exam_paper',
        description: 'Modifier une épreuve d\'examen dans la Salle d\'Évaluation',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                paper_id: { type: 'string' },
                title: { type: 'string' },
                subject: { type: 'string' },
                coefficient: { type: 'number' },
                duration_minutes: { type: 'number' },
                instructions: { type: 'string' },
                questions: { type: 'array' },
                status: { type: 'string' },
            },
            required: ['paper_id'],
        },
    },
    {
        name: 'delete_exam_paper',
        description: 'Supprimer une épreuve d\'examen',
        permission: 'write:curriculum',
        inputSchema: { type: 'object', properties: { paper_id: { type: 'string' } }, required: ['paper_id'] },
    },
    {
        name: 'launch_exam_session',
        description: 'Lancer une session d\'examen en direct dans la Salle d\'Évaluation pour les étudiants',
        permission: 'write:curriculum',
        inputSchema: { type: 'object', properties: { paper_id: { type: 'string' }, participant_ids: { type: 'array', items: { type: 'string' } } }, required: ['paper_id'] },
    },
    // ── FORMULAIRES, SONDAGES & ENQUÊTES ──
    {
        name: 'list_forms',
        description: 'Lister les formulaires, sondages et enquêtes de l\'établissement',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: { form_type: { type: 'string', enum: ['survey', 'quiz', 'registration'] }, is_published: { type: 'boolean' } } },
    },
    {
        name: 'create_form',
        description: 'Créer un formulaire, sondage ou enquête avec questions et lien public direct pour les étudiants',
        permission: 'write:curriculum',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string' },
                description: { type: 'string' },
                form_type: { type: 'string', enum: ['survey', 'quiz', 'registration'] },
                is_published: { type: 'boolean' },
                fields: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            label: { type: 'string' },
                            field_type: { type: 'string', enum: ['short_text', 'long_text', 'multiple_choice', 'checkbox', 'dropdown', 'date', 'time', 'rating', 'number', 'section_header'] },
                            description: { type: 'string' },
                            options: { type: 'array', items: { type: 'string' } },
                            required: { type: 'boolean' },
                            points: { type: 'number' },
                            correct_answer: { type: 'string' },
                        },
                        required: ['label', 'field_type'],
                    },
                },
            },
            required: ['title'],
        },
    },
    {
        name: 'get_form_results',
        description: 'Consulter les résultats, réponses et statistiques d\'un formulaire ou sondage',
        permission: 'read:curriculum',
        inputSchema: { type: 'object', properties: { form_id: { type: 'string' } }, required: ['form_id'] },
    },
    // ── SUPERADMIN TOOLS ──
    {
        name: 'list_support_messages',
        description: '[Superadmin] Lister les demandes de support et messages Sky Requests',
        permission: 'superadmin:support',
        inputSchema: { type: 'object', properties: { status: { type: 'string' }, limit: { type: 'number' } } },
    },
    {
        name: 'reply_support_message',
        description: '[Superadmin] Répondre à un ticket de support / demande Sky Request',
        permission: 'superadmin:support',
        inputSchema: { type: 'object', properties: { request_id: { type: 'string' }, reply_message: { type: 'string' } }, required: ['request_id', 'reply_message'] },
    },
    {
        name: 'credit_sky_points',
        description: '[Superadmin] Créditer des Sky Points à un utilisateur ou une organisation',
        permission: 'superadmin:points',
        inputSchema: { type: 'object', properties: { target_type: { type: 'string', enum: ['org', 'user'] }, target_id: { type: 'string' }, points: { type: 'number' }, note: { type: 'string' } }, required: ['target_type', 'target_id', 'points'] },
    },
    {
        name: 'list_inactive_orgs',
        description: '[Superadmin] Lister les organisations inactives (sans connexion récente)',
        permission: 'superadmin:orgs',
        inputSchema: { type: 'object', properties: { days_inactive: { type: 'number' } } },
    },
    {
        name: 'list_bug_reports',
        description: '[Superadmin] Lister les signalements de bugs reçus sur la plateforme',
        permission: 'superadmin:bugs',
        inputSchema: { type: 'object', properties: { status: { type: 'string' } } },
    },
    {
        name: 'update_bug_status',
        description: '[Superadmin] Mettre à jour le statut et la note d\'un rapport de bug',
        permission: 'superadmin:bugs',
        inputSchema: { type: 'object', properties: { bug_id: { type: 'string' }, status: { type: 'string', enum: ['open', 'in_progress', 'resolved'] }, admin_note: { type: 'string' } }, required: ['bug_id', 'status'] },
    },
    {
        name: 'send_superadmin_announcement',
        description: '[Superadmin] Diffuser une annonce officielle ou un article d\'actualité sur la plateforme IziTeach',
        permission: 'superadmin:announcements',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string' },
                content: { type: 'string' },
                target_org_id: { type: 'string', description: 'ID de l\'organisation ou "all" pour toutes les écoles et la page publique' },
                type: { type: 'string', enum: ['official', 'pedagogy', 'update', 'exam', 'info', 'warning', 'urgent', 'success'] },
                publish_to_news_page: { type: 'boolean', description: 'Afficher publiquement sur la page actualités iziteach.com/news' }
            },
            required: ['title', 'content']
        },
    },
    {
        name: 'publish_platform_news',
        description: '[Superadmin] Publier un article ou un communiqué officiel directement sur la page Actualités publique de IziTeach.com',
        permission: 'superadmin:announcements',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string' },
                body: { type: 'string' },
                category: { type: 'string', enum: ['official', 'pedagogy', 'update', 'exam', 'info'] },
                author_name: { type: 'string' },
            },
            required: ['title', 'body']
        },
    },
    {
        name: 'list_superadmin_announcements',
        description: '[Superadmin] Consulter la liste des annonces officielles et actualités de la plateforme IziTeach',
        permission: 'superadmin:announcements',
        inputSchema: {
            type: 'object',
            properties: {
                limit: { type: 'number' }
            }
        },
    },
    {
        name: 'send_email_to_org',
        description: '[Superadmin] Envoyer un email direct de relance ou d\'information au responsable d\'une organisation',
        permission: 'superadmin:emails',
        inputSchema: { type: 'object', properties: { org_id: { type: 'string' }, subject: { type: 'string' }, message: { type: 'string' } }, required: ['org_id', 'subject', 'message'] },
    },
    {
        name: 'generate_bug_summary_report',
        description: '[Superadmin] Générer un rapport d\'analyse synthétique sur les bugs signalés',
        permission: 'superadmin:bugs',
        inputSchema: { type: 'object', properties: { period_days: { type: 'number' } } },
    },
    {
        name: 'get_platform_stats',
        description: '[Superadmin] Obtenir les statistiques globales de la plateforme IziTeach',
        permission: 'superadmin:orgs',
        inputSchema: { type: 'object', properties: {} },
    },
    {
        name: 'list_organizations',
        description: '[Superadmin] Lister tous les établissements/écoles de la plateforme avec leurs UUIDs et détails',
        permission: 'superadmin:orgs',
        inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    },

    // ── SUPERADMIN MARKETING & CROISSANCE IA ──
    {
        name: 'marketing_deep_research',
        description: '[Superadmin] Lancer un Deep Research IA pour scraper et extraire des prospects qualifiés (écoles, universités, centres de formation, décideurs)',
        permission: 'superadmin:marketing',
        inputSchema: {
            type: 'object',
            properties: {
                target_type: { type: 'string', enum: ['ecoles_privees', 'universites', 'centres_formation', 'instituts_langue', 'lycees_colleges', 'entreprises_edtech'] },
                country: { type: 'string' },
                city: { type: 'string' },
                keywords: { type: 'string' },
                sources: { type: 'array', items: { type: 'string' } },
            },
            required: ['country'],
        },
    },
    {
        name: 'marketing_create_campaign',
        description: '[Superadmin] Créer une campagne d\'emailing marketing ciblée avec variables dynamiques et tracking d\'ouverture',
        permission: 'superadmin:marketing',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string' },
                subject: { type: 'string' },
                html_content: { type: 'string' },
                target_segment: { type: 'string' },
                scheduled_at: { type: 'string' },
                follow_up_enabled: { type: 'boolean' },
            },
            required: ['title', 'subject', 'html_content'],
        },
    },
    {
        name: 'marketing_send_campaign',
        description: '[Superadmin] Expédier ou programmer l\'envoi d\'une campagne email avec pixel de détection de lecture',
        permission: 'superadmin:marketing',
        inputSchema: {
            type: 'object',
            properties: {
                campaign_id: { type: 'string' },
                lead_ids: { type: 'array', items: { type: 'string' } },
            },
            required: ['campaign_id'],
        },
    },
    {
        name: 'marketing_generate_ad_creative',
        description: '[Superadmin] Générer du contenu publicitaire IA, copywriting captivant et visuels/bannières (avec support de remix d\'image)',
        permission: 'superadmin:marketing',
        inputSchema: {
            type: 'object',
            properties: {
                product: { type: 'string' },
                target_audience: { type: 'string' },
                tone: { type: 'string' },
                format: { type: 'string', enum: ['email_banner', 'social_post', 'story_ad', 'pitch_deck'] },
                reference_image_url: { type: 'string' },
            },
            required: ['format'],
        },
    },
    {
        name: 'marketing_list_leads',
        description: '[Superadmin] Lister et filtrer les prospects collectés avec leur statut de lecture/ouverture',
        permission: 'superadmin:marketing',
        inputSchema: {
            type: 'object',
            properties: {
                status: { type: 'string', enum: ['all', 'new', 'contacted', 'opened', 'clicked', 'converted', 'bounced'] },
                country: { type: 'string' },
                limit: { type: 'number' },
            },
        },
    },
    {
        name: 'marketing_get_stats',
        description: '[Superadmin] Obtenir les statistiques et KPIs de conversion marketing et d\'ouverture en direct',
        permission: 'superadmin:marketing',
        inputSchema: { type: 'object', properties: {} },
    },
];

// ══════════════════════════════════════════════════════════
// GESTIONNAIRE DE SESSION ET AUTHENTIFICATION MCP MULTI-CANAUX
// ══════════════════════════════════════════════════════════

// Cache mémoire dans l'isolat Cloudflare Worker pour les requêtes rapprochées
const mcpSessionCache = new Map<string, { agentKey: any; rawKey: string; expiresAt: number }>();

function extractMcpCredentials(request: Request, url: URL, body?: any): { rawKey: string; sessionId: string } {
    let rawKey = '';
    let sessionId = url.searchParams.get('sessionId') || url.searchParams.get('session_id') || '';

    // 1. Headers d'autorisation standard et personnalisés
    const authHeader = request.headers.get('Authorization') || request.headers.get('authorization') || '';
    if (authHeader) {
        const cleaned = authHeader.replace(/^Bearer\s+/i, '').trim();
        if (cleaned.startsWith('cf_live_')) rawKey = cleaned;
    }
    if (!rawKey) {
        const hKey = request.headers.get('x-api-key') ||
                     request.headers.get('x-mcp-token') ||
                     request.headers.get('x-auth-token') ||
                     request.headers.get('api-key') ||
                     request.headers.get('apikey') || '';
        if (hKey.trim().startsWith('cf_live_')) rawKey = hKey.trim();
    }
    if (!sessionId) {
        sessionId = request.headers.get('x-mcp-session-id') || request.headers.get('mcp-session-id') || '';
    }

    // 2. Paramètres d'URL (Query String) — indispensable pour la découverte SSE de Manus IA
    if (!rawKey) {
        const qKey = url.searchParams.get('key') ||
                     url.searchParams.get('token') ||
                     url.searchParams.get('apiKey') ||
                     url.searchParams.get('api_key') ||
                     url.searchParams.get('access_token') ||
                     url.searchParams.get('auth') ||
                     url.searchParams.get('mcp_key') || '';
        if (qKey.trim().startsWith('cf_live_')) rawKey = qKey.trim();
    }

    // 3. Payload JSON-RPC (compatibilité avec clients qui injectent le token dans _meta ou params)
    if (body) {
        if (!rawKey) {
            const bKey = body?.params?._meta?.token ||
                         body?.params?._meta?.apiKey ||
                         body?.params?._meta?.key ||
                         body?.params?.token ||
                         body?.params?.apiKey ||
                         body?.params?.key ||
                         body?.token ||
                         body?.apiKey ||
                         body?.key || '';
            if (typeof bKey === 'string' && bKey.trim().startsWith('cf_live_')) {
                rawKey = bKey.trim();
            }
        }
        if (!sessionId) {
            const bSess = body?.params?._meta?.sessionId || body?.params?.sessionId || body?.sessionId || '';
            if (typeof bSess === 'string' && bSess) sessionId = bSess;
        }
    }

    return { rawKey, sessionId };
}

async function authenticateMcpKey(rawKey: string, env: Env): Promise<any | null> {
    if (!rawKey || !rawKey.startsWith('cf_live_')) return null;

    // 1. SHA-256 de la clé API
    const encoder = new TextEncoder();
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoder.encode(rawKey));
    const keyHash = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');

    // 2. Vérification sur Cloudflare D1
    let agentKey: any = null;
    try {
        if (env.CAMPUSFLOW_DB) {
            agentKey = await env.CAMPUSFLOW_DB.prepare(
                `SELECT * FROM ai_agent_keys WHERE key_hash = ?1 AND is_active = 1`
            ).bind(keyHash).first();
        }
    } catch {}

    // 3. Fallback Supabase RPC verify_ai_agent_key
    if (!agentKey && env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) {
        try {
            const supRes = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/verify_ai_agent_key`, {
                method: 'POST',
                headers: {
                    'apikey': env.SUPABASE_SERVICE_KEY,
                    'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ p_raw_key: rawKey }),
                signal: AbortSignal.timeout(4000),
            });
            if (supRes.ok) {
                const verified = await supRes.json() as any;
                if (verified && verified.valid) {
                    const verifiedPerms: string[] = verified.permissions || [];
                    const isSuperFromServer = Boolean(verified.is_superadmin);
                    const sanitizedPerms = isSuperFromServer
                        ? verifiedPerms
                        : verifiedPerms.filter((p: string) => !p.startsWith('superadmin:'));
                    agentKey = {
                        id: verified.agent_id,
                        name: verified.agent_name,
                        organization_id: verified.organization_id,
                        is_superadmin: isSuperFromServer ? 1 : 0,
                        permissions: JSON.stringify(sanitizedPerms),
                        rate_limit_per_minute: verified.rate_limit_per_minute || 30,
                        bulk_action_threshold: verified.bulk_action_threshold || 10,
                    };
                }
            }
        } catch {}
    }

    // 4. Double Fallback : requête directe Supabase REST sur ai_agent_keys avec key_hash
    if (!agentKey && env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) {
        try {
            const restRes = await fetch(`${env.SUPABASE_URL}/rest/v1/ai_agent_keys?key_hash=eq.${keyHash}&is_active=eq.true&select=*`, {
                headers: {
                    'apikey': env.SUPABASE_SERVICE_KEY,
                    'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
                },
                signal: AbortSignal.timeout(4000),
            });
            if (restRes.ok) {
                const records = await restRes.json() as any[];
                if (records && records.length > 0) {
                    const r = records[0];
                    if (!r.expires_at || new Date(r.expires_at).getTime() > Date.now()) {
                        const rPerms: string[] = Array.isArray(r.permissions) ? r.permissions : JSON.parse(r.permissions || '[]');
                        const isSuper = Boolean(r.is_superadmin);
                        const sanitizedPerms = isSuper ? rPerms : rPerms.filter((p: string) => !p.startsWith('superadmin:'));
                        agentKey = {
                            id: r.id,
                            name: r.name,
                            organization_id: r.organization_id,
                            is_superadmin: isSuper ? 1 : 0,
                            permissions: JSON.stringify(sanitizedPerms),
                            rate_limit_per_minute: r.rate_limit_per_minute || 60,
                            bulk_action_threshold: r.bulk_action_threshold || 50,
                        };
                        // Màj last_used_at en arrière-plan
                        fetch(`${env.SUPABASE_URL}/rest/v1/ai_agent_keys?id=eq.${r.id}`, {
                            method: 'PATCH',
                            headers: {
                                'apikey': env.SUPABASE_SERVICE_KEY,
                                'Authorization': `Bearer ${env.SUPABASE_SERVICE_KEY}`,
                                'Content-Type': 'application/json',
                                'Prefer': 'return=minimal',
                            },
                            body: JSON.stringify({ last_used_at: new Date().toISOString() }),
                        }).catch(() => {});
                    }
                }
            }
        } catch {}
    }

    return agentKey;
}

async function getMcpSession(sessionId: string, env: Env): Promise<{ agentKey: any; rawKey: string } | null> {
    if (!sessionId) return null;
    const now = Date.now();
    const mem = mcpSessionCache.get(sessionId);
    if (mem && mem.expiresAt > now) {
        return mem;
    }
    try {
        if (env.NOTIFICATION_CACHE) {
            const kv = await env.NOTIFICATION_CACHE.get(`mcp_session:${sessionId}`, 'json') as any;
            if (kv && kv.agentKey) {
                mcpSessionCache.set(sessionId, { agentKey: kv.agentKey, rawKey: kv.rawKey || '', expiresAt: now + 3600_000 });
                return kv;
            }
        }
    } catch {}
    return null;
}

async function saveMcpSession(sessionId: string, agentKey: any, rawKey: string, env: Env): Promise<void> {
    if (!sessionId || !agentKey) return;
    const expiresAt = Date.now() + 86400_000; // 24h
    mcpSessionCache.set(sessionId, { agentKey, rawKey, expiresAt });
    try {
        if (env.NOTIFICATION_CACHE) {
            await env.NOTIFICATION_CACHE.put(
                `mcp_session:${sessionId}`,
                JSON.stringify({ agentKey, rawKey }),
                { expirationTtl: 86400 }
            );
        }
    } catch {}
}

async function handleMcpGateway(request: Request, env: Env): Promise<Response> {
    const startTime = Date.now();
    const url = new URL(request.url);
    const { pathname } = url;

    // ── GESTION DES REQUÊTES GET (Navigateur & Flux SSE Claude / Manus IA) ──
    if (request.method === 'GET') {
        const accept = request.headers.get('Accept') || request.headers.get('accept') || '';
        if (accept.includes('text/event-stream')) {
            const { rawKey, sessionId: existingSessionId } = extractMcpCredentials(request, url);
            const sessionId = existingSessionId || crypto.randomUUID();

            if (rawKey) {
                const verifiedKey = await authenticateMcpKey(rawKey, env);
                if (verifiedKey) {
                    await saveMcpSession(sessionId, verifiedKey, rawKey, env);
                }
            }

            // Conserver impérativement la clé et l'identifiant de session dans l'endpoint SSE retourné
            // pour que le client (Manus IA, Claude Desktop, Cursor) conserve l'autorisation sur ses requêtes POST ultérieures
            const endpointParams = new URLSearchParams(url.search);
            endpointParams.set('sessionId', sessionId);
            if (rawKey) {
                endpointParams.set('key', rawKey);
            }
            const endpointUri = `${pathname}?${endpointParams.toString()}`;

            let keepAliveTimer: any = null;
            const stream = new ReadableStream({
                start(controller) {
                    controller.enqueue(new TextEncoder().encode(`event: endpoint\ndata: ${endpointUri}\n\n`));
                    // Garder le flux SSE ouvert indéfiniment avec des pings SSE toutes les 15s
                    // Évite le blocage "unexpected EOF" / "transport error" chez Manus IA et Claude
                    keepAliveTimer = setInterval(() => {
                        try {
                            controller.enqueue(new TextEncoder().encode(`: keepalive\n\n`));
                        } catch {
                            if (keepAliveTimer) clearInterval(keepAliveTimer);
                        }
                    }, 15000);
                },
                cancel() {
                    if (keepAliveTimer) clearInterval(keepAliveTimer);
                }
            });
            return new Response(stream, {
                headers: {
                    'Content-Type': 'text/event-stream',
                    'Cache-Control': 'no-cache, no-transform',
                    'Connection': 'keep-alive',
                    ...CORS_HEADERS,
                },
            });
        }

        return json({
            status: 'online',
            server: 'MCP IziTeach Gateway',
            engine: 'Cloudflare D1 SQLite & Supabase Dual Edge',
            protocol: 'jsonrpc-2.0',
            version: '2.0.0',
            transport: ['HTTP POST (JSON-RPC 2.0)', 'Server-Sent Events (SSE)'],
            description: 'Passerelle MCP IziTeach haute performance pour Manus IA, Claude Desktop, Cursor, ChatGPT et agents IA autonomes.',
            authentication: 'Clé dans l\'URL (?key=cf_live_...) ou Header (Authorization: Bearer cf_live_...)',
            endpoints: {
                jsonrpc: `POST https://campusflow-worker.kleintaptue1.workers.dev/mcp-gateway`,
                sse: `GET https://campusflow-worker.kleintaptue1.workers.dev/mcp-gateway`,
            },
            supported_methods: ['tools/list', 'tools/call', 'initialize', 'ping'],
            tools_count: WORKER_MCP_TOOLS.length,
        });
    }

    // ── GESTION DES REQUÊTES POST (JSON-RPC 2.0) ──
    let mcpReq: any = null;
    try {
        mcpReq = await request.json();
    } catch {
        return json({ jsonrpc: '2.0', error: { code: -32700, message: 'JSON invalide' }, id: null }, 400);
    }

    const reqId = mcpReq?.id ?? null;

    // 1. Extraire les identifiants (Headers, URL Search Params, ou Body JSON-RPC)
    let { rawKey, sessionId } = extractMcpCredentials(request, url, mcpReq);
    let agentKey: any = null;

    // Vérifier d'abord si une session valide existe déjà en cache
    if (sessionId) {
        const session = await getMcpSession(sessionId, env);
        if (session) {
            agentKey = session.agentKey;
            if (!rawKey && session.rawKey) rawKey = session.rawKey;
        }
    }

    // Si pas de session valide en cache mais une clé est fournie, authentifier
    if (!agentKey && rawKey) {
        agentKey = await authenticateMcpKey(rawKey, env);
        if (agentKey && sessionId) {
            await saveMcpSession(sessionId, agentKey, rawKey, env);
        }
    }

    const agentName = agentKey?.name || 'Sky Agent';

    // 2. Handshake & Découverte sans bloquer la négociation du protocole MCP
    if (mcpReq.method === 'ping') {
        return json({
            jsonrpc: '2.0',
            result: { pong: true, engine: 'Cloudflare D1 & Supabase Edge Engine', agent: agentName },
            id: reqId,
        });
    }

    // ── GESTION DES NOTIFICATIONS MCP (COMPATIBILITÉ PROTOCOLE CLIENT MANUS IA / CLAUDE) ──
    if (
        mcpReq.method === 'notifications/initialized' ||
        mcpReq.method === 'initialized' ||
        mcpReq.method === 'notifications/cancelled' ||
        mcpReq.method?.startsWith('notifications/')
    ) {
        if (reqId !== null && reqId !== undefined) {
            return json({ jsonrpc: '2.0', result: {}, id: reqId });
        }
        return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (mcpReq.method === 'initialize') {
        return json({
            jsonrpc: '2.0',
            result: {
                protocolVersion: '2024-11-05',
                capabilities: { tools: {} },
                serverInfo: { name: 'MCP IziTeach Cloudflare Edge Engine', version: '2.0.0' },
            },
            id: reqId,
        });
    }

    // 3. Sécurisation stricte des méthodes opérationnelles (tools/list, tools/call)
    // ATTENTION CRITIQUE : NE JAMAIS renvoyer le header "WWW-Authenticate: Bearer" !
    // Renvoyer ce header déclenche le piège OAuth de Manus IA qui affiche un formulaire
    // d'autorisation OAuth dans le chat et bloque l'utilisateur en boucle.
    if (!agentKey) {
        return json({
            jsonrpc: '2.0',
            error: {
                code: -32001,
                message: 'Clé API manquante ou invalide. Renseignez votre clé cf_live_... dans l\'URL MCP (?key=cf_live_...) ou via le header Authorization: Bearer cf_live_...',
            },
            id: reqId,
        }, 401);
    }

    const rawPermissions: string[] = typeof agentKey.permissions === 'string'
        ? JSON.parse(agentKey.permissions || '[]')
        : (agentKey.permissions || []);

    const isSuperadmin = Boolean(agentKey.is_superadmin);

    // ── TRIPLE VÉRIFICATION SÉCURITÉ ──
    // Si isSuperadmin=false, filtrer les permissions superadmin:* résiduelles
    const permissions: string[] = isSuperadmin
        ? rawPermissions
        : rawPermissions.filter((p: string) => !p.startsWith('superadmin:'));

    const orgId = agentKey.organization_id;

    if (mcpReq.method === 'tools/list') {
        const tools = WORKER_MCP_TOOLS.filter(t => {
            if (isSuperadmin) return true;
            // Outils toujours publics / découverte (langues, infos de base)
            if (t.name === 'list_supported_languages' || t.name === 'get_org_info' || t.name === 'list_classes') return true;
            // Traduction : accessible si translate:content OU write:curriculum
            if (t.name === 'translate_content' && (permissions.includes('translate:content') || permissions.includes('write:curriculum'))) return true;
            // Délégation Chat Dame SKY (Claude / MANUS) : accès aux cours publiés et au chat
            if (permissions.includes('chat:dame_sky')) {
                if (['list_subjects', 'list_chapters', 'list_lessons', 'get_lesson', 'search_published_lessons', 'get_formation_curriculum', 'list_exercises', 'list_chat_messages', 'send_chat_message', 'list_forms', 'list_supported_languages', 'get_org_info', 'list_classes', 'create_class', 'update_class', 'delete_class', 'list_library_items'].includes(t.name)) {
                    return true;
                }
            }
            // Bibliothèque & Livres : accessible si read:library OU read:curriculum / write:library OU write:curriculum
            if (t.name === 'list_library_items' && (permissions.includes('read:library') || permissions.includes('read:curriculum'))) return true;
            if (['publish_library_item', 'compile_curriculum_to_book', 'delete_library_item'].includes(t.name) && (permissions.includes('write:library') || permissions.includes('write:curriculum'))) return true;
            // Emploi du temps, Plans de formation & Planning des chapitres : accessible si read:schedule OU read:timetable OU read:curriculum
            if (['list_schedule', 'list_training_plans', 'list_curriculum_schedules', 'list_chapter_schedule'].includes(t.name) && (permissions.includes('read:schedule') || permissions.includes('read:timetable') || permissions.includes('read:curriculum'))) return true;
            if (['create_schedule_slot', 'update_schedule', 'update_schedule_slot', 'delete_schedule_slot', 'bulk_create_schedule', 'create_training_plan', 'create_curriculum_schedule', 'delete_training_plan', 'schedule_chapter', 'create_chapter_schedule', 'publish_scheduled_chapter', 'unlock_chapter'].includes(t.name) && (permissions.includes('write:schedule') || permissions.includes('write:timetable') || permissions.includes('write:curriculum'))) return true;
            // Examens & Salle d'évaluation
            if (t.name === 'list_exam_papers' && (permissions.includes('read:grades') || permissions.includes('read:curriculum'))) return true;
            if (['create_exam_paper', 'update_exam_paper', 'delete_exam_paper', 'launch_exam_session'].includes(t.name) && (permissions.includes('write:grades') || permissions.includes('write:curriculum'))) return true;
            // Étudiants admin : accessible si admin:students OU read:students / write:students
            if (['list_students'].includes(t.name) && (permissions.includes('read:students') || permissions.includes('admin:students'))) return true;
            if (['create_student', 'update_student', 'delete_student', 'create_teacher', 'list_teachers'].includes(t.name) && (permissions.includes('admin:students') || permissions.includes('write:students'))) return true;
            // Paiements : accessible si admin:payments OU write:grades / superadmin
            if (['record_payment', 'list_payments'].includes(t.name) && (permissions.includes('admin:payments') || permissions.includes('write:grades'))) return true;
            // Stats : accessible si read:curriculum OU read:students OU admin:students
            if (t.name === 'get_school_stats' && (permissions.includes('read:curriculum') || permissions.includes('read:students') || permissions.includes('admin:students'))) return true;
            return permissions.includes(t.permission);
        });
        return json({ jsonrpc: '2.0', result: { tools }, id: reqId });
    }

    if (mcpReq.method === 'tools/call') {
        const toolName = mcpReq.params?.name;
        const args = mcpReq.params?.arguments || {};
        const toolDef = WORKER_MCP_TOOLS.find(t => t.name === toolName);

        if (!toolDef) {
            return json({ jsonrpc: '2.0', error: { code: -32601, message: `Outil inconnu : ${toolName}` }, id: reqId }, 404);
        }

        let isAllowed = isSuperadmin;
        if (!isAllowed) {
            if (toolName === 'list_supported_languages' || toolName === 'get_org_info' || toolName === 'list_classes') {
                isAllowed = true;
            } else if (permissions.includes('chat:dame_sky') && ['list_subjects', 'list_chapters', 'list_lessons', 'get_lesson', 'search_published_lessons', 'get_formation_curriculum', 'list_exercises', 'list_chat_messages', 'send_chat_message', 'list_forms', 'list_library_items'].includes(toolName)) {
                isAllowed = true;
            } else if (toolName === 'translate_content') {
                isAllowed = permissions.includes('translate:content') || permissions.includes('write:curriculum') || permissions.includes('write:exercises');
            } else if (toolName === 'list_library_items') {
                isAllowed = permissions.includes('read:library') || permissions.includes('read:curriculum');
            } else if (['publish_library_item', 'compile_curriculum_to_book', 'delete_library_item'].includes(toolName)) {
                isAllowed = permissions.includes('write:library') || permissions.includes('write:curriculum');
            } else if (['list_schedule', 'list_training_plans', 'list_curriculum_schedules', 'list_chapter_schedule'].includes(toolName)) {
                isAllowed = permissions.includes('read:schedule') || permissions.includes('read:timetable') || permissions.includes('read:curriculum');
            } else if (['create_schedule_slot', 'update_schedule', 'update_schedule_slot', 'delete_schedule_slot', 'bulk_create_schedule', 'create_training_plan', 'create_curriculum_schedule', 'delete_training_plan', 'schedule_chapter', 'create_chapter_schedule', 'publish_scheduled_chapter', 'unlock_chapter'].includes(toolName)) {
                isAllowed = permissions.includes('write:schedule') || permissions.includes('write:timetable') || permissions.includes('write:curriculum');
            } else if (toolName === 'list_exam_papers') {
                isAllowed = permissions.includes('read:grades') || permissions.includes('read:curriculum');
            } else if (['create_exam_paper', 'update_exam_paper', 'delete_exam_paper', 'launch_exam_session'].includes(toolName)) {
                isAllowed = permissions.includes('write:grades') || permissions.includes('write:curriculum');
            } else if (toolName === 'list_students') {
                isAllowed = permissions.includes('read:students') || permissions.includes('admin:students');
            } else if (['create_student', 'update_student', 'delete_student', 'create_teacher', 'list_teachers'].includes(toolName)) {
                isAllowed = permissions.includes('admin:students') || permissions.includes('write:students');
            } else if (['record_payment', 'list_payments'].includes(toolName)) {
                isAllowed = permissions.includes('admin:payments') || permissions.includes('write:grades');
            } else if (toolName === 'get_school_stats') {
                isAllowed = permissions.includes('read:curriculum') || permissions.includes('read:students') || permissions.includes('admin:students');
            } else {
                isAllowed = permissions.includes(toolDef.permission);
            }
        }

        if (!isAllowed) {
            return json({ jsonrpc: '2.0', error: { code: -32003, message: `Permission "${toolDef.permission}" non accordée` }, id: reqId }, 403);
        }

        try {
            const result = await executeMcpToolD1(toolName, args, { agentKey, isSuperadmin, orgId, agentName, agentId: agentKey.id }, env);
            const duration = Date.now() - startTime;

            logMcpAction(env, {
                agentKeyId: agentKey.id,
                orgId,
                isSuperadmin,
                toolName,
                inputSummary: JSON.stringify(args).slice(0, 300),
                outputSummary: JSON.stringify(result).slice(0, 300),
                status: 'success',
                durationMs: duration,
            });

            return json({
                jsonrpc: '2.0',
                result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
                id: reqId,
            });
        } catch (err: any) {
            const duration = Date.now() - startTime;
            logMcpAction(env, {
                agentKeyId: agentKey.id,
                orgId,
                isSuperadmin,
                toolName,
                inputSummary: JSON.stringify(args).slice(0, 300),
                outputSummary: null,
                status: 'error',
                errorMessage: err.message || 'Erreur execution',
                durationMs: duration,
            });
            return json({ jsonrpc: '2.0', error: { code: err.code || -32000, message: err.message || 'Erreur interne' }, id: reqId }, 500);
        }
    }

    return json({ jsonrpc: '2.0', error: { code: -32601, message: `Méthode non supportée : ${mcpReq.method}` }, id: reqId }, 400);
}

// ── BROADCAST PUSH NOTIFICATION HELPER ─────────────────────────────

export { handleMcpGateway };
