const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function pnlsPeriod(month, year) {
    return MONTHS[month - 1] + '-' + String(year).slice(-2);
}

function pnlsRow(row) {
    const sex = String(row.sexe || '').toUpperCase();
    const line = String(row.ligne_therapeutique || '').trim();
    return {
        ...row,
        district: row.district || 'TOUMODI',
        sexe: sex === 'H' ? 'M' : sex,
        ligne_therapeutique: /^[123]$/.test(line) ? 'Ligne ' + line : line
    };
}

module.exports = { pnlsPeriod, pnlsRow };
