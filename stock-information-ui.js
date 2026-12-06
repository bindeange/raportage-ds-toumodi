(() => {
    const el = id => document.getElementById('stock-info-' + id);
    const date = value => value ? value.slice(0, 10).split('-').reverse().join('/') : '—';
    const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 });
    const quantity = value => value == null ? '—' : number.format(value);

    async function request(path, data) {
        const headers = { Authorization: 'Bearer ' + window.clinicalToken };
        const options = { headers };
        if (data) {
            headers['Content-Type'] = 'application/json';
            options.method = 'POST';
            options.body = JSON.stringify(data);
        }
        const response = await fetch('/api/stock-information' + path, options);
        if (response.status === 401) window.sessionExpired?.();
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.error || 'Chargement des stocks impossible.');
        return result;
    }

    function render(headers, rows) {
        const table = el('table');
        table.replaceChildren();
        const head = table.createTHead().insertRow();
        for (const label of headers) {
            const cell = document.createElement('th');
            cell.scope = 'col';
            cell.textContent = label;
            head.append(cell);
        }
        const body = table.createTBody();
        for (const values of rows) {
            const row = body.insertRow();
            for (const value of values) row.insertCell().textContent = value ?? '—';
        }
    }

    window.mountStockInformation = (host, structures, month) => {
        host.innerHTML = `<h3>Informations sur les stocks</h3>
            <form id="stock-info-form" class="district-filters" autocomplete="off">
                <label>Structure <select id="stock-info-structure"></select></label>
                <label id="stock-info-period-label">Mois d’activité <input id="stock-info-period" type="month" required></label>
                <label id="stock-info-user-label" hidden>Identifiant mSupply <input id="stock-info-user" maxlength="200"></label>
                <label id="stock-info-password-label" hidden>Mot de passe mSupply <input id="stock-info-password" type="password" maxlength="512"></label>
                <button id="stock-info-refresh" class="primary-action" type="submit">Actualiser</button>
            </form>
            <p id="stock-info-status" role="status"></p>
            <div class="table-scroll"><table id="stock-info-table"></table></div>`;
        const structure = el('structure'), period = el('period'), status = el('status');
        const username = el('user'), password = el('password'), refresh = el('refresh');
        structure.replaceChildren(...structures.map(s => new Option(s.nom_entite, s.id)), new Option('District · magasin mSupply', 'district'));
        period.value = month;
        let generation = 0;

        const reset = () => {
            generation++;
            const district = structure.value === 'district';
            el('period-label').hidden = district;
            period.disabled = district;
            el('user-label').hidden = el('password-label').hidden = !district;
            username.disabled = password.disabled = !district;
            username.required = password.required = district;
            password.value = '';
            refresh.disabled = false;
            el('table').replaceChildren();
            status.textContent = '';
        };
        structure.onchange = period.onchange = reset;
        reset();
        el('form').onsubmit = async event => {
            event.preventDefault();
            const current = ++generation;
            const district = structure.value === 'district';
            refresh.disabled = true;
            status.textContent = 'Chargement…';
            el('table').replaceChildren();
            try {
                const params = new URLSearchParams({ structure: structure.value, month: period.value });
                const data = district ? await request('/district', { username: username.value, password: password.value })
                    : await request('?' + params);
                if (current !== generation || !host.isConnected) return;
                if (district) {
                    render(['Code', 'Produit', 'Unité', 'Stock disponible actuel', 'Dernier inventaire finalisé'],
                        data.rows.map(row => [row.code, row.name, row.unit, quantity(row.current), quantity(row.counted)]));
                    const inventory = data.inventory;
                    status.textContent = 'Actualisé le ' + new Date(data.refreshedAt).toLocaleString('fr-FR') + ' · ' +
                        (inventory ? 'Inventaire n° ' + inventory.stocktakeNumber + ' du ' + date(inventory.stocktakeDate || inventory.finalisedDatetime)
                            + ', finalisé le ' + date(inventory.finalisedDatetime) : 'Aucun inventaire finalisé.');
                } else {
                    render(['Code', 'Produit', 'Programme', 'Disponible selon le rapport validé', 'Disponible selon la réquisition mSupply'],
                        data.rows.map(row => [row.code, row.product, row.programme,
                            row.report ? quantity(row.report.quantity) + ' · ' + date(row.report.date) : '—',
                            row.requisition ? quantity(row.requisition.quantity) + ' · n° ' + row.requisition.number + ' · ' +
                                date(row.requisition.date) + (row.requisition.status ? ' · ' + row.requisition.status : '') : '—']));
                    status.textContent = data.rows.length
                        ? 'Réquisitions importées dans le logiciel. Le rapport et la réquisition sont des relevés distincts.'
                        : 'Aucun rapport validé ni réquisition mSupply associée pour cette structure et ce mois.';
                }
            } catch (error) {
                if (current === generation) status.textContent = error.message;
            } finally {
                if (current === generation) {
                    password.value = '';
                    refresh.disabled = false;
                }
            }
        };
    };
})();
