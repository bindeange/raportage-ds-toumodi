(function () {
    const $ = id => document.getElementById(id);
    const delivery = name => $('delivery-import-' + name);
    const headers = () => ({Authorization: 'Bearer ' + window.clinicalToken});
    async function check(response) {
        if (response.ok) return response;
        const error = await response.json().catch(() => ({}));
        if (response.status === 401 && window.sessionExpired) window.sessionExpired();
        throw Error(error.error || 'Opération impossible.');
    }

    const selected = new Set();
    const limit = 100;
    let rows = [], file = '', page = 0, unknown = false, busy = false;
    function render() {
        const filtered = unknown ? rows.filter(row => row.unknown) : rows;
        const start = page * limit;
        const body = delivery('rows');
        body.replaceChildren();
        for (const row of filtered.slice(start, start + limit)) {
            const tr = body.insertRow();
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.disabled = row.errors.length > 0 || busy;
            checkbox.checked = selected.has(row.line);
            checkbox.setAttribute('aria-label', 'Importer la ligne ' + row.line);
            checkbox.onchange = () => {
                if (checkbox.checked) selected.add(row.line);
                else selected.delete(row.line);
                renderControls();
            };
            tr.insertCell().append(checkbox);
            for (const value of [row.line,row.product,row.dci,row.siteName,row.quantity,row.date,row.errors.join(' · ') || 'Valide']) {
                tr.insertCell().textContent = value;
            }
        }
        if (!filtered.length) {
            const cell = body.insertRow().insertCell();
            cell.colSpan = 8;
            cell.textContent = unknown ? 'Aucun code produit inconnu ou ambigu.' : 'Aucune ligne.';
        }
        delivery('prev').disabled = page === 0;
        delivery('next').disabled = start + limit >= filtered.length;
        delivery('count').textContent = filtered.length ? `${start+1}–${Math.min(start+limit,filtered.length)} sur ${filtered.length}` : '';
        delivery('filter').setAttribute('aria-pressed', String(unknown));
        renderControls();
    }
    function renderControls() {
        delivery('submit').disabled = busy || selected.size === 0;
        delivery('submit').textContent = `Importer la sélection (${selected.size})`;
        delivery('file').disabled = delivery('analyze').disabled = busy;
    }
    function reset() {
        selected.clear();
        rows = []; file = ''; page = 0; unknown = false;
        delivery('review').hidden = true;
        delivery('status').textContent = '';
    }
    delivery('open').onclick = () => {
        if (!busy) { reset(); delivery('file').value = ''; }
        $('delivery-list-page').hidden = true;
        delivery('page').hidden = false;
        delivery('heading').focus();
    };
    delivery('back').onclick = () => showDistrictLivraisonsView();
    delivery('file').onchange = reset;
    delivery('filter').onclick = () => { unknown = !unknown; page = 0; render(); };
    delivery('prev').onclick = () => { page--; render(); };
    delivery('next').onclick = () => { page++; render(); };

    async function run(commit) {
        if (busy) return;
        if (!commit) reset();
        busy = true;
        render();
        const status = delivery('status');
        status.textContent = commit ? 'Import en cours…' : 'Analyse en cours…';
        try {
            if (!commit) {
                const source = delivery('file').files[0];
                if (!source || source.size > 5 * 1024 * 1024) throw Error('Choisissez un fichier .xlsx de 5 Mo maximum.');
                file = await new Promise((resolve,reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result).split(',')[1]);
                    reader.onerror = () => reject(Error('Lecture du fichier impossible.'));
                    reader.readAsDataURL(source);
                });
            }
            const res = await check(await fetch('/api/deliveries/import', {
                method:'POST', headers:{...headers(),'Content-Type':'application/json'},
                body:JSON.stringify({file,commit,lines:[...selected]})
            }));
            const result = await res.json();
            if (commit) {
                reset();
                status.textContent = `Livraisons importées : ${result.imported}. Lignes déjà présentes : ${result.duplicates}.`;
            } else {
                rows = result.rows;
                rows.filter(row => !row.errors.length).forEach(row => selected.add(row.line));
                delivery('review').hidden = false;
                status.textContent = `Lignes valides : ${selected.size} sur ${rows.length}.`;
            }
        } catch (error) { status.textContent = error.message; }
        finally { busy = false; render(); }
    }
    delivery('analyze').onclick = () => run(false);
    delivery('submit').onclick = () => run(true);

    const archive = $('report-archive');
    $('archive-open').onclick = () => {
        $('archive-month').value = `${currentA}-${String(currentM).padStart(2,'0')}`;
        $('archive-status').textContent = '';
        archive.showModal();
    };
    $('archive-close').onclick = () => archive.close();
    $('archive-form').onsubmit = async event => {
        event.preventDefault();
        const button = event.submitter, status = $('archive-status');
        const value = $('archive-month').value;
        const [year, month] = value.split('-');
        button.disabled = true;
        status.textContent = 'Préparation du PDF…';
        try {
            const response = await check(await fetch(`/api/clinical/report-archive?annee=${year}&mois=${month}`, {headers:headers()}));
            const url = URL.createObjectURL(await response.blob());
            const link = document.createElement('a');
            link.href = url;
            link.download = `rapports-${value}.pdf`;
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            status.textContent = 'PDF téléchargé.';
        } catch (error) { status.textContent = error.message; }
        finally { button.disabled = false; }
    };
})();
