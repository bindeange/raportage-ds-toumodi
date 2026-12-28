/**
 * SYGESS TOUMODI — Serveur proxy local
 * 
 * INSTALLATION (une seule fois) :
 *   npm install pg express cors
 *
 * LANCEMENT :
 *   node server.js
 *
 * Puis ouvrir : http://localhost:3000
 */

const express = require('express');
const cors    = require('cors');
const path    = require('path');
const fs      = require('fs');
const { Pool } = require('pg');

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
    throw new Error("DATABASE_URL manquant. Ajoutez la variable d'environnement sur Render.");
}

const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: process.env.DATABASE_SSL==='disable' ? false : { rejectUnauthorized: false }
});

const app = express();
if(process.env.ARCHIVE_READ_ONLY==='1')app.use((req,res,next)=>{if(req.path.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method)&&req.path!=='/api/clinical/login')return res.status(409).json({ok:false,error:'Archive locale en lecture seule. Ouvrez le logiciel de l’exercice courant pour saisir.'});next()});
// Render place l'application derrière un proxy : sans cela, req.ip est l'adresse du proxy
// et la limitation des tentatives de connexion serait partagée entre tous les utilisateurs.
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
    res.set({
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
    });
    next();
});
// L'interface est servie par ce même serveur (même origine) : CORS n'est activé que si
// CORS_ORIGINS (liste séparée par des virgules) est défini explicitement.
const corsOrigins = (process.env.CORS_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean);
if (corsOrigins.length) app.use(cors({ origin: corsOrigins }));
// Corps volumineux uniquement pour les routes de synchronisation ; 1 Mo partout ailleurs.
app.use('/api/deliveries/import', express.json({ limit: '7mb' }));
app.use(['/api/inventory/catalog/import','/api/inventory/catalog/articles/bulk'], express.json({ limit: '12mb' }));
app.use(['/api/sync', '/api/clinical/sync', '/api/clinical/import', '/api/clinical/onvd'], express.json({ limit: '50mb' }));
app.use(['/api/inventory/accounts/npsp/ia','/api/inventory/attachments'], express.json({ limit: '12mb' }));
app.get('/inventaire/pdf-lib.js', (_req,res)=>res.sendFile(require.resolve('jspdf/dist/jspdf.umd.min.js')));
app.use(express.json({ limit: '1mb' }));
app.get('/', (_req,res)=>res.sendFile(path.join(__dirname,'index.html')));
app.get('/index.html', (_req,res)=>res.sendFile(path.join(__dirname,'index.html')));
// Adresse de diffusion permanente ; changer la cible uniquement après validation d'une nouvelle version Android.
// Les anciens liens publics ne distribuent aucun APK.
app.use('/inventaire', (req,res,next)=>{
 let requested;try{requested=decodeURIComponent(req.path)}catch{return res.sendStatus(400)}
 if(requested==='/telecharger-apk'||/\.apk(?:\/|$)/i.test(requested))return res.status(403).send('Téléchargement réservé à l’administration du rapportage.');
 next();
});
app.use('/inventaire', express.static(path.join(__dirname, 'inventaire'), { index: 'index.html' }));
for(const asset of ['delivery-archive-ui.js','clinical-ui.js','clinical-fields.js','dashboard.js','portal.css','dispensation_summary.js','requisitions-ui.js','requisitions-filters.js',
    'stock-information-ui.js','inventory-admin.js','pnls-download.js','requisition-comparison.js','requisition-comparison-export.js','requisition-comparison.css'])app.get('/'+asset,(_req,res)=>res.sendFile(path.join(__dirname,asset)));
const exportAssets = {
    'requisition-pdf.js': ['jspdf', 'jspdf.umd.min.js'],
    'requisition-pdf-table.js': ['jspdf-autotable', 'jspdf.plugin.autotable.min.js'],
    'requisition-ppt.js': ['pptxgenjs', 'pptxgen.bundle.js']
};
for (const [asset, [moduleName, filename]] of Object.entries(exportAssets)) {
    app.get('/' + asset, (_req, res) => res.sendFile(path.join(path.dirname(require.resolve(moduleName)), filename)));
}

app.use((req, _res, next) => {
    if (req.path.startsWith('/api/')) {
        const entry = {
            at: new Date().toISOString(),
            method: req.method,
            path: req.path,
            query: req.query,
            bodyKeys: req.body && typeof req.body === 'object' ? Object.keys(req.body) : [],
            // Never log passwords or patient information.
            bodyPreview: '[redacted]'
        };
        fs.appendFile(path.join(__dirname, 'sync-debug.log'), JSON.stringify(entry) + '\n', () => {});
    }
    next();
});

function previousPeriod(mois, annee) {
    const m = Number(mois);
    const a = Number(annee);
    return m === 1
        ? { mois: 12, annee: a - 1 }
        : { mois: m - 1, annee: a };
}

async function getActivePeriod() {
    const result = await pool.query(`
        SELECT cle, valeur
        FROM parametres
        WHERE cle IN ('mois_actif', 'annee_active')
    `);
    const params = Object.fromEntries(result.rows.map((row) => [row.cle, row.valeur]));
    const mois = Number(params.mois_actif);
    const annee = Number(params.annee_active);
    if (!mois || !annee) {
        throw new Error("Periode active introuvable dans parametres");
    }
    return { mois, annee };
}

const NEON_COLUMNS = {
    entites: ['id', 'nom_entite', 'login', 'role', 'code_structure', 'mot_de_passe'],
    familles: ['id', 'nom_famille', 'est_pnlp'],
    medicaments: ['id', 'famille_id', 'dci', 'unite_comptage', 'conditionnement_qte', 'conditionnement_libelle', 'code1', 'code2', 'code3', 'code4', 'code5', 'cmm_theorique'],
    indicateurs: ['id', 'nom_indicateur', 'famille_id', 'est_pnsme', 'type_saisie'],
    indicateur_meds: ['indicateur_id', 'medicament_id'],
    agents_asc: ['code_asc', 'code_espc', 'libelle'],
    cmm_structures: ['id', 'code_structure', 'medicament_id', 'valeur_cmm_theorique'],
    parametres: ['cle', 'valeur'],
    rapports: ['id', 'entite_id', 'mois', 'annee', 'statut', 'famille_id', 'date_soumission'],
    rapport_stock_details: ['id', 'rapport_id', 'medicament_id', 'stock_initial', 'quantite_recue', 'quantite_distribuee', 'pertes_ajustements', 'stock_disponible', 'commentaire', 'perte', 'ajustement', 'justification_perte', 'justification_ajustement'],
    rapport_indicateurs: ['id', 'rapport_id', 'indicateur_id', 'val_unique', 'val_nouvelle', 'val_ancienne'],
    livraisons_district: ['id', 'code_structure', 'code_med', 'quantite_livree', 'mois', 'annee', 'num_facture', 'date_livraison', 'type_livraison', 'reference_livraison'],
    livraisons_urgentes: ['id', 'code_structure', 'code_med', 'medicament_id', 'quantite_livree', 'mois', 'annee', 'num_facture', 'date_livraison', 'motif', 'reference_livraison', 'created_at']
};

const clinical=require('./clinical-api')(app,pool,DATABASE_URL,Object.keys(NEON_COLUMNS));
require('./inventory-api').installInventoryApi(app, pool);
app.get('/api/inventory/apk', (req,res)=>{
 if(req.clinicalActor?.role!=='ADMIN'||req.inventoryDevice)return res.status(403).json({ok:false,error:'Accès réservé à l’administration du rapportage.'});
 const file=req.query.caisse==='1'?'Caisse-DS-1.0.apk':'Inventaire-DS-5.1.apk';
 res.set('Cache-Control','no-store');res.download(path.join(__dirname,'inventaire','telechargements',file),file);
});

const deliveryImport = require('./delivery-import');
require('./requisitions-api').installRequisitions(app, pool);
require('./msupply-information-api').installMsupplyInformation(app, pool);

function normalizeRecord(table, record) {
    const normalized = { ...record };
    if (table === 'rapports' && normalized.date_saisie && !normalized.date_soumission) {
        normalized.date_soumission = normalized.date_saisie;
    }
    if (table === 'livraisons_urgentes' && !normalized.reference_livraison) {
        normalized.reference_livraison = normalized.num_facture || 'URGENCE';
    }
    delete normalized.date_saisie;

    const allowed = NEON_COLUMNS[table];
    if (!allowed) return normalized;
    return Object.fromEntries(
        Object.entries(normalized).filter(([key]) => allowed.includes(key))
    );
}

function conflictColumns(table, record) {
    if (table === 'parametres') return ['cle'];
    if (table === 'agents_asc') return ['code_asc'];
    if (table === 'indicateur_meds') return ['indicateur_id', 'medicament_id'];
    if (table === 'livraisons_urgentes') return ['code_structure', 'code_med', 'mois', 'annee', 'reference_livraison'];
    if (record.id !== undefined && record.id !== null && record.id !== '') return ['id'];
    if (table === 'rapports') return ['entite_id', 'mois', 'annee', 'famille_id'];
    if (table === 'rapport_stock_details') return ['rapport_id', 'medicament_id'];
    if (table === 'rapport_indicateurs') return ['rapport_id', 'indicateur_id'];
    return null;
}

async function upsertRecord(client, table, rawRecord) {
    if (!NEON_COLUMNS[table]) {
        throw new Error(`Table non autorisee: ${table}`);
    }
    const record = normalizeRecord(table, rawRecord);
    const target = conflictColumns(table, record);
    if (!target) {
        throw new Error(`Conflit introuvable pour ${table}`);
    }
    for (const column of target) {
        if (!(column in record)) throw new Error(`Colonne de conflit manquante ${table}.${column}`);
    }

    const columns = Object.keys(record);
    const placeholders = columns.map((_, index) => `$${index + 1}`);
    const updates = columns
        .filter((column) => !target.includes(column))
        .map((column) => `${column} = EXCLUDED.${column}`);
    const sql = `
        INSERT INTO ${table} (${columns.join(',')})
        VALUES (${placeholders.join(',')})
        ON CONFLICT (${target.join(',')})
        ${updates.length ? `DO UPDATE SET ${updates.join(',')}` : 'DO NOTHING'}
    `;
    await client.query(sql, columns.map((column) => record[column]));
}

async function upsertRecordBatch(client, table, rawRecords) {
    if (!rawRecords.length) return 0;
    if (!NEON_COLUMNS[table]) {
        throw new Error(`Table non autorisee: ${table}`);
    }

    const records = rawRecords.map((record) => normalizeRecord(table, record));
    const target = conflictColumns(table, records[0]);
    if (!target) throw new Error(`Conflit introuvable pour ${table}`);
    for (const record of records) {
        for (const column of target) {
            if (!(column in record)) throw new Error(`Colonne de conflit manquante ${table}.${column}`);
        }
    }

    const allowed = NEON_COLUMNS[table];
    const columns = allowed.filter((column) => records.some((record) => column in record));
    const values = [];
    const rowsSql = records.map((record) => {
        const placeholders = columns.map((column) => {
            values.push(record[column] ?? null);
            return `$${values.length}`;
        });
        return `(${placeholders.join(',')})`;
    });

    const updates = columns
        .filter((column) => !target.includes(column))
        .map((column) => `${column} = EXCLUDED.${column}`);
    const sql = `
        INSERT INTO ${table} (${columns.join(',')})
        VALUES ${rowsSql.join(',')}
        ON CONFLICT (${target.join(',')})
        ${updates.length ? `DO UPDATE SET ${updates.join(',')}` : 'DO NOTHING'}
    `;
    await client.query(sql, values);
    return records.length;
}

// Test de connexion au démarrage
pool.query('SELECT NOW()')
    .then(() => console.log('✅ Connexion Neon établie avec succès'))
    .catch(e => console.error('❌ Connexion Neon échouée :', e.message));

// Point d'entrée SQL unique
app.post('/api/query', async (req, res) => {
    const { query, params = [] } = req.body;
    if (!query || typeof query !== 'string') {
        return res.status(400).json({ error: 'Requête invalide' });
    }
    try {
        const result = await clinical.query(req, query, params);
        res.json({ rows: result.rows });
    } catch (err) {
        console.error('❌ Erreur SQL :', err.message);
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/sync/bulk-upsert', async (req, res) => {
    const { table, records } = req.body || {};
    if (!NEON_COLUMNS[table]) {
        return res.status(400).json({ ok: false, error: `Table non autorisee: ${table}` });
    }
    if (!Array.isArray(records)) {
        return res.status(400).json({ ok: false, error: 'records doit etre un tableau' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (table === 'livraisons_district' && records.length) await deliveryImport.lock(client);
        let imported = 0;
        for (let i = 0; i < records.length; i += 250) {
            const batch = records.slice(i, i + 250);
            if (table === 'livraisons_district') await deliveryImport.reconcileLocal(client, batch);
            imported += await upsertRecordBatch(client, table, batch);
        }
        let cmmDistrictRecalculated = 0;
        if (table === 'cmm_structures' && records.length) {
            await client.query("SELECT pg_advisory_xact_lock(hashtext('cmm-district-aggregate'))");
            const result = await client.query(`
                UPDATE medicaments AS m
                SET cmm_theorique = COALESCE((
                    SELECT SUM(cs.valeur_cmm_theorique)
                    FROM cmm_structures AS cs
                    JOIN entites AS e
                      ON e.code_structure = cs.code_structure
                     AND e.role = 'USER'
                    WHERE cs.medicament_id = m.id
                ), 0)
            `);
            cmmDistrictRecalculated = result.rowCount;
        }
        await client.query('COMMIT');
        res.json({ ok: true, table, imported, ...(table === 'cmm_structures' ? { cmmDistrictRecalculated } : {}) });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error(`Erreur bulk ${table}:`, err.message);
        res.status(err.status || 500).json({ ok: false, table, error: err.message });
    } finally {
        client.release();
    }
});

// Perimetre de synchronisation attendu depuis la base locale/PHP vers Neon.
// Le mois M-1 est inclus pour alimenter le stock initial de la saisie ESPC.
app.get('/api/sync/scope', async (_req, res) => {
    try {
        const activePeriod = await getActivePeriod();
        const previous = previousPeriod(activePeriod.mois, activePeriod.annee);
        res.json({
            ok: true,
            activePeriod,
            previousPeriod: previous,
            tables: {
                referentiel: ['entites', 'familles', 'medicaments', 'indicateurs', 'indicateur_meds', 'agents_asc', 'cmm_structures'],
                moisActif: [
                    { table: 'livraisons_district', mois: activePeriod.mois, annee: activePeriod.annee }
                ],
                moisPrecedent: [
                    { table: 'rapports', mois: previous.mois, annee: previous.annee },
                    { table: 'rapport_stock_details', mois: previous.mois, annee: previous.annee }
                ],
                retoursEspc: ['rapports', 'rapport_stock_details', 'rapport_indicateurs']
            }
        });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

// Import des stocks disponibles du mois M-1.
// Chaque ligne attend au minimum: code_structure OU entite_id, medicament_id, stock_disponible.
// famille_id est optionnel si le medicament existe dans Neon.
app.post('/api/sync/import-m1-stocks', async (req, res) => {
    const client = await pool.connect();
    try {
        const activePeriod = await getActivePeriod();
        const period = req.body.period || previousPeriod(activePeriod.mois, activePeriod.annee);
        const rows = Array.isArray(req.body.records) ? req.body.records : [];
        if (!rows.length) {
            return res.status(400).json({ ok: false, error: 'Aucun stock M-1 a importer' });
        }

        await client.query('BEGIN');
        let imported = 0;
        const skipped = [];

        for (const [index, row] of rows.entries()) {
            const medicamentId = Number(row.medicament_id);
            const stockDisponible = Number(row.stock_disponible ?? row.stock ?? row.quantite ?? 0);
            if (!medicamentId || Number.isNaN(stockDisponible)) {
                skipped.push({ index, reason: 'medicament_id ou stock_disponible invalide' });
                continue;
            }

            let entiteId = row.entite_id ? Number(row.entite_id) : null;
            if (!entiteId && row.code_structure) {
                const entite = await client.query(
                    'SELECT id FROM entites WHERE code_structure = $1 LIMIT 1',
                    [String(row.code_structure)]
                );
                entiteId = entite.rows[0]?.id || null;
            }
            if (!entiteId) {
                skipped.push({ index, reason: 'entite introuvable' });
                continue;
            }

            let familleId = row.famille_id ? Number(row.famille_id) : null;
            if (!familleId) {
                const med = await client.query(
                    'SELECT famille_id FROM medicaments WHERE id = $1 LIMIT 1',
                    [medicamentId]
                );
                familleId = med.rows[0]?.famille_id || null;
            }
            if (!familleId) {
                skipped.push({ index, reason: 'famille introuvable pour le medicament' });
                continue;
            }

            const rapport = await client.query(`
                INSERT INTO rapports (entite_id, famille_id, mois, annee, statut, date_soumission)
                VALUES ($1, $2, $3, $4, 'TRANSMIS', NOW())
                ON CONFLICT (entite_id, famille_id, mois, annee)
                DO UPDATE SET statut = 'TRANSMIS', date_soumission = NOW()
                RETURNING id
            `, [entiteId, familleId, Number(period.mois), Number(period.annee)]);

            await client.query(`
                INSERT INTO rapport_stock_details
                    (rapport_id, medicament_id, stock_initial, quantite_recue, quantite_distribuee, pertes_ajustements, stock_disponible, commentaire)
                VALUES ($1, $2, 0, 0, 0, 0, $3, 'Import stock M-1 depuis base locale')
                ON CONFLICT (rapport_id, medicament_id)
                DO UPDATE SET stock_disponible = EXCLUDED.stock_disponible,
                              commentaire = EXCLUDED.commentaire
            `, [rapport.rows[0].id, medicamentId, stockDisponible]);

            imported += 1;
        }

        await client.query('COMMIT');
        res.json({ ok: true, period, imported, skipped });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Erreur import M-1 :', err.message);
        res.status(500).json({ ok: false, error: err.message });
    } finally {
        client.release();
    }
});


// Export des retours saisis dans Neon vers la base locale/PHP.
// Important: le client local ne doit pas reutiliser les id Neon. Il doit retrouver
// le rapport local par code_structure + famille_id + mois + annee puis inserer les lignes.
app.get('/api/sync/export-retours', async (req, res) => {
    try {
        const activePeriod = await getActivePeriod();
        const mois = Number(req.query.mois || activePeriod.mois);
        const annee = Number(req.query.annee || activePeriod.annee);

        const [rapports, stockDetails, indicateurs] = await Promise.all([
            pool.query(`
                SELECT
                    r.id AS neon_rapport_id,
                    r.entite_id,
                    e.code_structure,
                    e.nom_entite,
                    r.famille_id,
                    f.nom_famille,
                    r.mois,
                    r.annee,
                    r.statut,
                    r.date_soumission
                FROM rapports r
                JOIN entites e ON e.id = r.entite_id
                LEFT JOIN familles f ON f.id = r.famille_id
                WHERE r.mois = $1
                  AND r.annee = $2
                ORDER BY e.nom_entite, r.famille_id NULLS LAST, r.id
            `, [mois, annee]),
            pool.query(`
                SELECT
                    r.id AS neon_rapport_id,
                    r.entite_id,
                    e.code_structure,
                    r.famille_id,
                    r.mois,
                    r.annee,
                    d.medicament_id,
                    m.code1 AS code_med,
                    d.stock_initial,
                    d.quantite_recue,
                    d.quantite_distribuee,
                    d.pertes_ajustements,
                    d.perte,
                    d.ajustement,
                    d.justification_perte,
                    d.justification_ajustement,
                    d.stock_disponible,
                    d.commentaire
                FROM rapports r
                JOIN entites e ON e.id = r.entite_id
                JOIN rapport_stock_details d ON d.rapport_id = r.id
                JOIN medicaments m ON m.id = d.medicament_id
                WHERE r.mois = $1
                  AND r.annee = $2
                ORDER BY e.nom_entite, r.famille_id NULLS LAST, m.dci
            `, [mois, annee]),
            pool.query(`
                SELECT
                    r.id AS neon_rapport_id,
                    r.entite_id,
                    e.code_structure,
                    r.famille_id,
                    r.mois,
                    r.annee,
                    ri.indicateur_id,
                    i.nom_indicateur,
                    i.est_pnsme,
                    ri.val_unique,
                    ri.val_nouvelle,
                    ri.val_ancienne
                FROM rapports r
                JOIN entites e ON e.id = r.entite_id
                JOIN rapport_indicateurs ri ON ri.rapport_id = r.id
                JOIN indicateurs i ON i.id = ri.indicateur_id
                WHERE r.mois = $1
                  AND r.annee = $2
                ORDER BY e.nom_entite, r.famille_id NULLS LAST, i.id
            `, [mois, annee])
        ]);

        res.json({
            ok: true,
            period: { mois, annee },
            counts: {
                rapports: rapports.rows.length,
                rapport_stock_details: stockDetails.rows.length,
                rapport_indicateurs: indicateurs.rows.length
            },
            rapports: rapports.rows,
            rapport_stock_details: stockDetails.rows,
            rapport_indicateurs: indicateurs.rows
        });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});


// Prepare les parametres d'allocation sans casser les anciennes donnees.
// - conditionnement par defaut: 1 + unite_comptage
// - livraisons urgentes separees des livraisons mensuelles de rapportage
app.post('/api/admin/setup-allocation-params', async (_req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(`
            ALTER TABLE medicaments
              ADD COLUMN IF NOT EXISTS conditionnement_qte NUMERIC DEFAULT 1,
              ADD COLUMN IF NOT EXISTS conditionnement_libelle TEXT
        `);
        await client.query(`
            UPDATE medicaments
            SET conditionnement_qte = COALESCE(NULLIF(conditionnement_qte, 0), 1),
                conditionnement_libelle = COALESCE(NULLIF(conditionnement_libelle, ''), unite_comptage)
        `);
        await client.query(`
            ALTER TABLE livraisons_district
              ADD COLUMN IF NOT EXISTS type_livraison TEXT DEFAULT 'MENSUELLE',
              ADD COLUMN IF NOT EXISTS reference_livraison TEXT
        `);
        await client.query(`
            UPDATE livraisons_district
            SET type_livraison = COALESCE(NULLIF(type_livraison, ''), 'MENSUELLE')
        `);
        await client.query(`
            CREATE TABLE IF NOT EXISTS livraisons_urgentes (
                id SERIAL PRIMARY KEY,
                code_structure TEXT NOT NULL,
                code_med TEXT NOT NULL,
                medicament_id INTEGER,
                quantite_livree NUMERIC NOT NULL DEFAULT 0,
                mois INTEGER NOT NULL,
                annee INTEGER NOT NULL,
                num_facture TEXT,
                date_livraison DATE,
                motif TEXT,
                reference_livraison TEXT,
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);
        await client.query(`
            UPDATE livraisons_urgentes
            SET reference_livraison = COALESCE(NULLIF(reference_livraison, ''), COALESCE(NULLIF(num_facture, ''), 'URGENCE'))
        `);
        await client.query(`
            ALTER TABLE livraisons_urgentes
              ALTER COLUMN reference_livraison SET DEFAULT 'URGENCE',
              ALTER COLUMN reference_livraison SET NOT NULL
        `);
        await client.query('DROP INDEX IF EXISTS uq_livraisons_urgentes_ref');
        await client.query(`
            CREATE UNIQUE INDEX uq_livraisons_urgentes_ref
            ON livraisons_urgentes (code_structure, code_med, mois, annee, reference_livraison)
        `);
        await client.query('COMMIT');
        res.json({ ok: true });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        res.status(500).json({ ok: false, error: err.message });
    } finally {
        client.release();
    }
});

const PORT = process.env.PORT || 3000;
pool.query(fs.readFileSync(path.join(__dirname, 'stock-movements.sql'), 'utf8'))
    .then(() => app.listen(PORT, () => {
        console.log('\n🏥 Serveur SYGESS TOUMODI démarré');
        console.log('👉 Ouvrez : http://localhost:' + PORT + '\n');
    }))
    .catch(error => {
        console.error('Migration des mouvements de stock impossible', error.code);
        process.exitCode = 1;
        return pool.end();
    });


