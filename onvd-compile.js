const fields = require('./clinical-fields');
const model = require('./clinical-model');
const has = value => value !== '' && value != null;
const comparable = (key, value) => {
    if (fields.fields[key]?.[1] === 'bool') return fields.truth(value) ? '1' : '0';
    const text = String(value).trim().toUpperCase();
    return key === 'sexe' && text === 'H' ? 'M' : text;
};

function compile({ pharmacy, clinic, history, corrections = {}, month, year, coerce, options }) {
    const known = new Map(history.map(row => [row.patient_code, row]));
    const patients = new Map();
    for (const [source, records] of [['pharmacie', pharmacy], ['clinique', clinic]]) {
        for (const { raw } of records) {
            const { code, input } = coerce(raw, options);
            if (!code) continue;
            const date = input.derniere_dispensation || '';
            const id = fields.isSpecialCode(code)
                ? JSON.stringify([source, code.toUpperCase(), date, input.jours_dispenses, input.regime, input.sexe, input.age, input.poids])
                : code;
            if (!patients.has(id)) patients.set(id, { code, pharmacie: [], clinique: [] });
            const rows = patients.get(id)[source];
            if (!fields.isSpecialCode(code) || !rows.length) rows.push(input);
        }
    }
    const required = ['sexe','age','poids','type_vih','ligne_therapeutique','regime','derniere_dispensation','jours_dispenses'];
    const end = new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
    const prefix = year+'-'+String(month).padStart(2,'0');
    return [...patients.entries()].map(([id, item]) => {
        const baseline = known.get(item.code) || null;
        const special = fields.isSpecialCode(item.code);
        const patch = Object.hasOwn(corrections,id) ? corrections[id] : {};
        const sources = ['pharmacie','clinique'].filter(source => item[source].length);
        const chosen = Object.fromEntries(sources.map(source => {
            const list = item[source];
            const dates = list.map(row => row.derniere_dispensation).filter(has).sort();
            const latest = dates.at(-1);
            return [source, list.filter(row => !has(row.derniere_dispensation) || row.derniere_dispensation === latest)];
        }));
        const draft = { patient_code:item.code }, conflicts = {}, inherited = [];
        const allRecords = [...item.pharmacie, ...item.clinique];
        const historicalFields = new Set([...required,'region','district','stable','tb_vih','file_active','deces','transfert_out','arret_tarv','perdu_vue']);
        const eventFields = new Set(['derniere_dispensation','jours_dispenses','regime']);
        for (const key of Object.keys(fields.fields)) {
            if (key === 'patient_code') continue;
            const entries = (eventFields.has(key) ? Object.values(chosen).flat() : allRecords)
                .filter(row => has(row[key]));
            const values = [...new Map(entries.map(row => [comparable(key,row[key]),row[key]])).values()];
            if (values.length > 1) conflicts[key] = values;
            if (values.length) draft[key] = values[0];
            else if (historicalFields.has(key) && has(baseline?.[key])) {
                draft[key] = baseline[key];
                inherited.push(key);
            }
            if (Object.hasOwn(patch,key)) draft[key] = patch[key];
        }
        // Les jours, la date et le régime forment une dispensation. Un historique d'une autre
        // date ne fournit pas la durée ou le régime d'un nouvel événement sans vérification.
        if (baseline && draft.derniere_dispensation !== baseline.derniere_dispensation) {
            for (const key of ['jours_dispenses','regime']) {
                if (inherited.includes(key) && !Object.hasOwn(patch,key)) {
                    delete draft[key];
                    inherited.splice(inherited.indexOf(key),1);
                }
            }
        }
        if (!special && !has(draft.file_active)) {
            draft.file_active = item.clinique.length || String(draft.derniere_dispensation || '').startsWith(prefix) ? '1' : '';
        }
        const unresolved = Object.keys(conflicts).filter(key => !Object.hasOwn(patch,key) || !has(patch[key]));
        const missing = (special ? ['derniere_dispensation','jours_dispenses'] : [...required,'file_active']).filter(key => !has(draft[key]));
        const errors = [];
        const warning = fields.codeFormatOk(item.code) ? '' : 'Code hors format national actuel : vérifiez le code avant dépôt PNLS-CI.';
        if (draft.derniere_dispensation > end) errors.push('Dispensation postérieure à la période.');
        let row;
        try {
            const normalizedInput = coerce(draft,options).input;
            row = fields.normalize({...normalizedInput,patient_code:item.code},baseline,options,month,year,false);
            if (fields.truth(row.cas_aes) || fields.truth(row.patient_mobile)) row.file_active = '0';
            if (fields.truth(row.deces) || fields.truth(row.arret_tarv) || fields.truth(row.perdu_vue)) row.file_active = '0';
            errors.push(...model.issues(row,month,year));
        } catch (error) { errors.push(error.message); }
        return { id, code:item.code, sources, conflicts, inherited, missing, unresolved, errors, warning, draft, row };
    });
}

module.exports = { compile };
