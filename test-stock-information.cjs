const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readDistrictStock } = require('./district-stock');
const { installRequisitions } = require('./requisitions-api');

test('district: available stock and counted stock use their own pack sizes and keep zero counts', async () => {
    const item = { id: 'a', code: 'X', name: 'Produit A', unitName: 'unité' };
    const other = { id: 'b', code: 'Y', name: 'Produit B' };
    const offsets = [];
    const query = async (operation, variables) => {
        assert.equal(variables.store, 'district');
        if (operation.includes('stockLines(')) {
            const { offset } = variables.page;
            offsets.push(offset);
            const nodes = offset === 0 ? [{ id: '1', packSize: 10, availableNumberOfPacks: 2, item }]
                : [{ id: '2', packSize: 5, availableNumberOfPacks: 3, item }];
            return {stockLines:{ totalCount: 2, nodes }};
        }
        if (operation.includes('stocktakes(')) {
            assert.match(operation, /FINALISED/);
            return {stocktakes:{nodes:[{ id:'last', status:'FINALISED', finalisedDatetime:'2026-12-01' }]}};
        }
        assert.equal(variables.id, 'last');
        const nodes = [
            { id:'x', packSize:4, countedNumberOfPacks:8, item },
            { id:'y', packSize:1, countedNumberOfPacks:0, item:other }
        ];
        return {stocktake:{status:'FINALISED',lines:{totalCount:2,nodes}}};
    };
    const { rows } = await readDistrictStock(query, 'district');
    assert.deepEqual(offsets, [0,1]);
    assert.deepEqual(rows.map(r => [r.code,r.current,r.counted]), [['X',35,32],['Y',null,0]]);
});

test('district: a truncated stock response is rejected', async () => {
    await assert.rejects(readDistrictStock(async () => ({stockLines:{totalCount:1,nodes:[]}}), 'district'), /incomplet/);
});

test('structures: only validated reports contribute stock and a zero quantity remains visible', async () => {
    const routes = new Map();
    const app = {get:(path,handler)=>routes.set(path,handler),post(){}};
    let reads = 0;
    const pool = {async query(sql, args) {
        if (!args) return {};
        reads++;
        assert.deepEqual(args, ['2026-12-01','2026-12-01',2]);
        assert.match(sql, /WHERE structure_id=\$3 AND mapping_issue IS NULL/);
        return {rows:[{
            code:'X',item:'Produit',programme:'VIH',
            physical:[
                {status:'TRANSMIS', values:[null,null,null,99]},
                {status:'Validé',values:[null,null,null,0],date:'2026-12-01'}
            ],
            msupply:[{number:'4', values:[null,null,null,6],created:'2027-01-01'}]
        }]};
    }};
    installRequisitions(app,pool);
    const route = routes.get('/api/stock-information');
    const res = {set(){},status(n){this.statusCode=n;return this;},json(data){this.body=data;}};
    const query = {month:'2026-12',structure:'2'};
    await route({query,clinicalActor:{role:'USER'}},res);
    assert.equal(res.statusCode,403);
    assert.equal(reads,0);
    await route({query,clinicalActor:{role:'ADMIN'}},res);
    assert.equal(reads,1);
    assert.equal(res.body.rows[0].report.quantity,0);
    assert.equal(res.body.rows[0].requisition.quantity,6);
});
