const currentQuery = `query ($store: String!, $page: PaginationInput) {
  stockLines(storeId: $store, page: $page, sort: [{key: itemCode, desc: false}]) {
    ... on StockLineConnector {
      totalCount
      nodes { id packSize availableNumberOfPacks item { id code name unitName } }
    }
  }
}`;
const latestQuery = `query ($store: String!) {
  stocktakes(storeId: $store, page: {first: 1}, filter: {status: {equalTo: FINALISED}},
    sort: [{key: finalisedDatetime, desc: true}, {key: stocktakeNumber, desc: true}]) {
    ... on StocktakeConnector { nodes { id stocktakeNumber finalisedDatetime stocktakeDate status } }
  }
}`;
const countQuery = `query ($store: String!, $id: String!) {
  stocktake(storeId: $store, id: $id) {
    ... on StocktakeNode {
      status
      lines { totalCount nodes { id packSize countedNumberOfPacks item { id code name unitName } } }
    }
  }
}`;

function sumStock(lines, field) {
    const products = new Map();
    const batches = new Set();
    for (const line of lines) {
        if (!line?.id || batches.has(line.id) || !line.item?.id || typeof line.item.code !== 'string') {
            throw new Error('mSupply a renvoyé des lignes de stock incomplètes ou répétées.');
        }
        batches.add(line.id);
        if (line[field] == null && field === 'countedNumberOfPacks') continue;
        if (!Number.isFinite(line.packSize) || line.packSize <= 0 || !Number.isFinite(line[field]) || line[field] < 0) {
            throw new Error('Une quantité ou un conditionnement mSupply est invalide.');
        }
        const units = line.packSize * line[field];
        const previous = products.get(line.item.id)?.units ?? 0;
        products.set(line.item.id, { ...line.item, units: previous + units });
    }
    return products;
}

async function readDistrictStock(query, store) {
    const lines = [];
    let total;
    do {
        const { stockLines } = await query(currentQuery, { store, page: { first: 100, offset: lines.length } });
        total ??= stockLines?.totalCount;
        if (!Number.isInteger(total) || total < 0 || stockLines?.totalCount !== total ||
            !Array.isArray(stockLines.nodes) || lines.length + stockLines.nodes.length > total ||
            (!stockLines.nodes.length && lines.length < total)) throw new Error('Le stock courant mSupply est incomplet.');
        lines.push(...stockLines.nodes);
    } while (lines.length < total);

    const current = sumStock(lines, 'availableNumberOfPacks');
    const { stocktakes } = await query(latestQuery, { store });
    if (!Array.isArray(stocktakes?.nodes)) throw new Error('La liste des inventaires mSupply est indisponible.');
    const inventory = stocktakes.nodes[0] ?? null;
    let counted = new Map();
    if (inventory) {
        if (!inventory.id || inventory.status !== 'FINALISED' || !inventory.finalisedDatetime) {
            throw new Error('Le statut de l’inventaire mSupply est incohérent.');
        }
        const { stocktake } = await query(countQuery, { store, id: inventory.id });
        if (stocktake?.status !== 'FINALISED' || !Array.isArray(stocktake.lines?.nodes) ||
            stocktake.lines.nodes.length !== stocktake.lines.totalCount) throw new Error('L’inventaire mSupply est incomplet.');
        counted = sumStock(stocktake.lines.nodes, 'countedNumberOfPacks');
    }
    return {
        refreshedAt: new Date().toISOString(), inventory,
        rows: [...new Map([...counted, ...current]).values()].map(item => ({
            code: item.code, name: item.name, unit: item.unitName,
            current: current.get(item.id)?.units ?? null, counted: counted.get(item.id)?.units ?? null
        })).sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name))
    };
}

module.exports = { readDistrictStock, sumStock };
