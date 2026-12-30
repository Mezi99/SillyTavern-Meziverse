import test from 'node:test';
import assert from 'node:assert/strict';
import {replay,snapshot,syntheticMessages} from '../lab/replay.js';
import {rememberStreet,streetStudy} from '../src/labblock.js';

test('a nearby Manhattan lot does not displace the three synthetic sites',()=>{
    const [prior]=syntheticMessages();
    prior.mes=prior.mes.replace('West 22nd Street | ','').replaceAll('Orion Theatre','Stationery Store');
    const history=[prior];
    const first=replay(1,history),second=replay(2,history),third=replay(3,history);
    assert.deepEqual(first.slots.map(p=>p?.name),['Orion Theatre',undefined,undefined]);
    assert.deepEqual(second.slots.map(p=>p?.name),['Orion Theatre','Meridian Hotel','Afterword Books']);
    assert.equal(first.slots[0].key,third.slots[0].key);
    assert.equal(second.slots[1].current,true);
    assert.equal(second.slots[2].suggested,true);
    assert.equal(third.slots[2].suggested,false);
    assert.equal(third.slots[2].current,true);
    assert.deepEqual(third.slots[2].style,second.slots[2].style);
    assert.equal(history.length,1);
});

test('saved street assignments survive reordered map places and serialized metadata',()=>{
    const structure=snapshot(syntheticMessages());
    const record={labStreets:rememberStreet(structure,{},null)};
    const before=streetStudy(structure,record);
    structure.places.reverse();
    const after=streetStudy(structure,JSON.parse(JSON.stringify(record)));
    assert.deepEqual(before,after);
    assert.equal(after.slots[2].styled,false);
    assert.equal(streetStudy({...structure,now:null},record),null);
});

test('promotion preserves a non-default west slot even with a vacant east slot',()=>{
    const structure=snapshot(syntheticMessages());
    const [a,,c]=structure.places;
    structure.places=[a,c];
    const district=streetStudy(structure,null).district;
    const prior={labStreets:[{district,keys:[a.key,null,'suggestion:c1']}]};
    const labStreets=rememberStreet(structure,{},prior,[{contextId:'c1',atlasId:c.id}]);
    assert.deepEqual(labStreets[0].keys,[a.key,null,c.key]);
});
