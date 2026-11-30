const {jsPDF} = require('jspdf');
const {autoTable} = require('jspdf-autotable');

async function readArchive(pool, actor, month, year) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const {rows: reports} = await client.query(`
            SELECT r.id,r.statut,f.nom_famille
            FROM rapports r LEFT JOIN familles f ON f.id=r.famille_id
            WHERE r.entite_id=$1 AND r.mois=$2 AND r.annee=$3
            ORDER BY f.nom_famille NULLS LAST,r.id`, [actor.id,month,year]);
        if (!reports.length) return null;
        const ids = reports.map(r => r.id);
        const {rows: stocks} = await client.query(`
            SELECT d.*,m.dci,m.unite_comptage,f.nom_famille FROM rapport_stock_details d
            JOIN medicaments m ON m.id=d.medicament_id LEFT JOIN familles f ON f.id=m.famille_id
            WHERE d.rapport_id=ANY($1::int[]) ORDER BY f.nom_famille,m.dci`, [ids]);
        const {rows: indicators} = await client.query(`
            SELECT d.*,i.nom_indicateur,f.nom_famille FROM rapport_indicateurs d
            JOIN indicateurs i ON i.id=d.indicateur_id LEFT JOIN familles f ON f.id=i.famille_id
            WHERE d.rapport_id=ANY($1::int[]) ORDER BY f.nom_famille,i.nom_indicateur`, [ids]);
        const pdf = new jsPDF({orientation:'landscape'});
        for (const [index, report] of reports.entries()) {
            if (index) pdf.addPage();
            pdf.setFontSize(16);
            pdf.text('Rapport mensuel de stock', 14, 16);
            pdf.setFontSize(11);
            pdf.text(`${actor.nom_entite} | ${String(month).padStart(2,'0')}/${year}`, 14, 24);
            pdf.text(`${report.nom_famille || 'Rapport multiprogramme'} | ${report.statut || 'Statut non renseigné'}`,14,31);
            const stock = stocks.filter(r => r.rapport_id === report.id);
            const indic = indicators.filter(r => r.rapport_id === report.id);
            if (stock.length) autoTable(pdf, {startY:37, styles:{fontSize:8,overflow:'linebreak'},
                head:[['Programme','DCI / unité','Initial','Reçu','Distribué','Perte','Ajustement','Disponible','Justification de perte','Justification d’ajustement']],
                body:stock.map(r => [r.nom_famille,`${r.dci} / ${r.unite_comptage || ''}`,r.stock_initial,r.quantite_recue,
                    r.quantite_distribuee,r.perte,r.ajustement,r.stock_disponible,r.justification_perte,r.justification_ajustement])});
            if (indic.length) autoTable(pdf, {startY:stock.length ? pdf.lastAutoTable.finalY+8 : 37,
                head:[['Programme','Indicateur','Valeur','Nouveaux','Anciens']],
                body:indic.map(r => [r.nom_famille,r.nom_indicateur,r.val_unique,r.val_nouvelle,r.val_ancienne])});
            if (!stock.length && !indic.length) pdf.text('Aucune ligne enregistrée.',14,41);
        }
        await client.query('COMMIT');
        return Buffer.from(pdf.output('arraybuffer'));
    } finally {
        // ROLLBACK est sans effet après COMMIT et libère aussi les lectures interrompues.
        await client.query('ROLLBACK').catch(() => {});
        client.release();
    }
}

module.exports = {readArchive};
