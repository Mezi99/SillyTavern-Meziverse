import test from 'node:test';
import assert from 'node:assert/strict';
import { grade } from '../lab/grade.js';

test('waterfront parcels are level, piers meet the water and roads climb inland', () => {
    for(let i=-6;i<=6;i++){
        const x=i*68;
        assert.equal(grade(x,-90),0);
        assert.ok(grade(x,150)>grade(x,0));
        for(let z=-50;z<=200;z+=50){
            for(const dx of [-27,27])for(const dz of [-18,18]){
                assert.ok(Math.abs(grade(x+dx,z+dz)-grade(x,z))<1e-8);
            }
        }
    }
});

test('pedestrian grades stay continuous across block edges', () => {
    for(let z=-87;z<216;z++)for(let x=-423;x<423;x+=4){
        assert.ok(Math.abs(grade(x,z+1)-grade(x,z))<=.101);
        assert.ok(Math.abs(grade(x+1,z)-grade(x,z))<=.06);
    }
});
