const ExcelJS = require('exceljs');

const invalid = message => Object.assign(new Error(message), {status: 400});
const code = value => String(value ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
const norm = expression => `regexp_replace(upper(coalesce(${expression}::text,'')), '[^A-Z0-9]', '', 'g')`;
const aliases = ['code1', 'code2', 'code3', 'code4', 'code5'];
const productCodes = `ARRAY[${aliases.map(k => norm('m.' + k)).join(',')}]`;
const sameProduct = (left, right) => `(${norm(left)} = ${norm(right)} OR EXISTS (
    SELECT 1 FROM medicaments m WHERE ${norm(left)} = ANY(${productCodes})
      AND ${norm(right)} = ANY(${productCodes})
      AND (SELECT count(*) FROM medicaments m WHERE ${norm(right)} = ANY(${productCodes})) = 1))`;
const lock = client => client.query("SELECT pg_advisory_xact_lock(hashtext('livraisons_district:excel-sync'))");

function deliveryDate(value) {
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    const input = String(value ?? '').trim();
    const local = input.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    const iso = local ? `${local[3]}-${local[2].padStart(2,'0')}-${local[1].padStart(2,'0')}` : input;
    const date = new Date(iso + 'T00:00:00Z');
    return /^\d{4}-\d{2}-\d{2}$/.test(iso) && Number.isFinite(+date) && date.toISOString().slice(0,10) === iso ? iso : '';
}

async function readWorkbook(file) {
    if (typeof file !== 'string' || !file || file.length > 7_000_000) throw invalid('Choisissez un fichier .xlsx de 5 Mo maximum.');
    const workbook = new ExcelJS.Workbook();
    try { await workbook.xlsx.load(Buffer.from(file, 'base64')); }
    catch { throw invalid('Le fichier Excel est illisible. Utilisez un fichier .xlsx.'); }
    const sheet = workbook.worksheets[0];
    if (!sheet || sheet.rowCount > 10001) throw invalid('La première feuille doit contenir au plus 10 000 lignes de données.');
    const headers = new Map();
    sheet.getRow(1).eachCell((cell, col) => headers.set(code(cell.text.normalize('NFD').replace(/\p{M}/gu, '')), col));
    const columns = [
        ['CODEPRODUIT','CODEMED','CODE','CODEDESPRODUITS','CODEMEDICAMENT'],
        ['STRUCTURE','CODESTRUCTURE','NOMSTRUCTURE','ESPC'],
        ['QUANTITE','QUANTITELIVREE','QUANTITEDEPRODUIT','QUANTITEPRODUIT'],
        ['DATEDELIVRAISON','DATELIVRAISON','DATE']
    ].map(names => names.map(name => headers.get(name)).find(Boolean));
    if (columns.some(col => !col)) throw invalid('En-têtes requis : Code produit, Structure, Quantité, Date de livraison.');
    const rows = [];
    sheet.eachRow((row, line) => {
        if (line === 1) return;
        const cells = columns.map(col => row.getCell(col));
        if (cells.every(cell => !cell.text.trim())) return;
        const dateValue = cells[3].value;
        rows.push({line, product: cells[0].text.trim(), structure: cells[1].text.trim(),
            quantity: cells[2].text.trim(), date: deliveryDate(dateValue instanceof Date ? dateValue : cells[3].text)});
    });
    return rows;
}

function indexRows(rows, keys) {
    const index = new Map();
    for (const row of rows) {
        for (const key of new Set(keys(row).filter(Boolean))) {
            if (!index.has(key)) index.set(key, []);
            index.get(key).push(row);
        }
    }
    return index;
}

async function resolve(client, rows) {
    const products = indexRows((await client.query('SELECT id,dci,code1,code2,code3,code4,code5 FROM medicaments')).rows,
        row => aliases.map(k => code(row[k])));
    const label = value => String(value ?? '').trim().toLocaleLowerCase('fr');
    const structures = (await client.query("SELECT code_structure,nom_entite FROM entites WHERE role='USER' AND nullif(trim(code_structure),'') IS NOT NULL")).rows;
    const byCode = indexRows(structures, row => [code(row.code_structure)]);
    const byName = indexRows(structures, row => [label(row.nom_entite)]);
    return rows.map(row => {
        const matches = products.get(code(row.product)) || [];
        const sites = byCode.get(code(row.structure)) || byName.get(label(row.structure)) || [];
        const qty = Number(row.quantity.replace(/\s/g,'').replace(',','.'));
        const errors = [];
        if (matches.length !== 1) errors.push(matches.length ? 'Code produit ambigu' : 'Code produit inconnu');
        const site = sites.length === 1 && byCode.get(code(sites[0].code_structure))?.length === 1 ? sites[0] : null;
        if (!site) errors.push(sites.length ? 'Structure ambiguë' : 'Structure inconnue');
        if (!Number.isSafeInteger(qty) || qty <= 0 || qty > 2147483647) errors.push('Quantité entière positive requise');
        if (!row.date || row.date < '1900-01-01' || row.date > '2100-12-31') errors.push('Date de livraison invalide');
        return {...row, qty, unknown: matches.length !== 1, dci: matches.length === 1 ? matches[0].dci : '',
            siteCode: site?.code_structure || '', siteName: site?.nom_entite || row.structure,
            productCode: matches.length === 1 ? aliases.map(k => matches[0][k]).find(v => code(v) === code(row.product)) : '',
            productAliases: matches.length === 1 ? aliases.map(k => code(matches[0][k])).filter(k => products.get(k)?.length === 1) : [], errors};
    });
}

async function importDeliveries(pool, body) {
    const input = await readWorkbook(body?.file);
    if (!input.length) throw invalid('Aucune livraison dans la première feuille.');
    if (!body.commit) return {ok:true, rows:await resolve(pool,input)};
    if (!Array.isArray(body.lines) || !body.lines.length) throw invalid('Sélectionnez les lignes à importer.');
    const lines = new Set(body.lines);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await lock(client);
        const selected = (await resolve(client,input)).filter(row => lines.has(row.line));
        if (selected.length !== lines.size || selected.some(row => row.errors.length)) throw invalid('La sélection contient des lignes invalides. Analysez à nouveau le fichier.');
        // Les IDs du serveur local sont positifs. Les IDs négatifs identifient les lignes Excel à rapprocher.
        let imported = 0;
        for (const row of selected) {
            const [year, month] = row.date.split('-').map(Number);
            const result = await client.query(`
                INSERT INTO livraisons_district (id,code_structure,code_med,quantite_livree,mois,annee,date_livraison,type_livraison)
                SELECT (SELECT least(coalesce(min(id),0),0)-1 FROM livraisons_district WHERE id<0),
                       $1,$2,$3,$4,$5,$6,'MENSUELLE'
                WHERE NOT EXISTS (SELECT 1 FROM livraisons_district d
                  WHERE ${norm('d.code_structure')}=$7 AND ${norm('d.code_med')}=ANY($8::text[])
                    AND d.date_livraison::date=$6::date AND d.quantite_livree=$3
                    AND coalesce(nullif(d.type_livraison,''),'MENSUELLE')='MENSUELLE')`,
                [row.siteCode,row.productCode,row.qty,month,year,row.date,code(row.siteCode),row.productAliases]);
            imported += result.rowCount;
        }
        await client.query('COMMIT');
        return {ok:true, imported, duplicates:selected.length-imported};
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally { client.release(); }
}

async function reconcileLocal(client, records) {
    for (const row of records) {
        if (!/^\d+$/.test(String(row.id)) || Number(row.id) <= 0) throw invalid('Identifiant de livraison locale positif requis.');
    }
    const incoming = records.filter(row => row.date_livraison && code(row.code_med) && code(row.code_structure)
        && (!row.type_livraison || row.type_livraison === 'MENSUELLE'));
    if (!incoming.length) return;
    await client.query(`
        DELETE FROM livraisons_district d
        USING jsonb_to_recordset($1::jsonb) AS incoming(code_structure text,code_med text,date_livraison date,quantite_livree numeric)
        WHERE d.id<0 AND coalesce(strpos(d.reference_livraison,'MSUPPLY_OUT:'),0)=0 AND ${norm('d.code_structure')}=${norm('incoming.code_structure')}
          AND ${sameProduct('d.code_med','incoming.code_med')}
          AND d.date_livraison::date=incoming.date_livraison AND d.quantite_livree=incoming.quantite_livree
    `, [JSON.stringify(incoming)]);
}


async function reconcileMsupplyLocal(client, records) {
    const incoming=records.filter(row=>row.date_livraison && code(row.code_med) && code(row.code_structure) && String(row.num_facture ?? '').trim());
    if (!incoming.length) return;
    await client.query(`DELETE FROM livraisons_district d
      WHERE d.id<0 AND strpos(d.reference_livraison,'MSUPPLY_OUT:')=1
        AND EXISTS (SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS i(code_structure text,code_med text,date_livraison date,num_facture text)
          WHERE ${norm('d.code_structure')}=${norm('i.code_structure')}
            AND ${sameProduct('d.code_med','i.code_med')} AND d.date_livraison::date=i.date_livraison
            AND trim(d.num_facture::text)=trim(i.num_facture))
        AND d.quantite_livree=(SELECT SUM(p.quantite_livree) FROM livraisons_district p
          WHERE p.id>0 AND ${norm('d.code_structure')}=${norm('p.code_structure')}
            AND ${sameProduct('d.code_med','p.code_med')} AND d.date_livraison::date=p.date_livraison::date
            AND trim(d.num_facture::text)=trim(p.num_facture::text))`,[JSON.stringify(incoming)]);
}

module.exports = {importDeliveries, lock, reconcileLocal, reconcileMsupplyLocal, readWorkbook, deliveryDate};
