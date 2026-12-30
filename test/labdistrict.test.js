import test from 'node:test';
import assert from 'node:assert/strict';
import {streetZ,localZ,bend,ground,onLand,parcels,piers,shore} from '../lab/district.js';

test('buildings stay within bent curbs and sit on level pads',()=>{
    for(let i=-6;i<=6;i++)for(let j=-1;j<=4;j++){
        const lots=parcels(i,j);
        let widest=0;
        for(const [k,p] of lots.entries()){
            const prev=lots[k-1];
            if(prev){
                const gap=p.x-prev.x-(p.width+prev.width)/2;
                assert.ok(gap>0);
                widest=Math.max(widest,gap);
            }
            for(const side of [-1,1]){
                const x=p.x+side*p.width/2;
                for(let z=p.z-p.depth/2;z<=p.z+p.depth/2;z+=.5){
                    assert.ok(Math.abs(x-bend(localZ(x,z))-i*68)<27);
                    assert.ok(Math.abs(ground(x,z)-ground(p.x,p.z))<1e-8);
                }
            }
        }
        if(lots.length>1)assert.ok(widest>=3);
    }
});

test('each pier can be crossed from the quay but ends before open water',()=>{
    for(const {x,length,width} of piers){
        const edge=shore(x);
        for(let z=-85;z>edge-length+1;z-=.25)assert.ok(onLand(x,z));
        assert.ok(!onLand(x,edge-length));
        assert.ok(!onLand(x+width/2,edge-length/2));
    }
});

test('cross-street bends preserve the shoreline and invert along the entire approach',()=>{
    for(let x=-425;x<=425;x+=5){
        assert.equal(streetZ(x,-90),-90);
        for(let v=-100;v<220;v++){
            const z=streetZ(x,v);
            assert.ok(z<streetZ(x,v+1));
            assert.ok(Math.abs(localZ(x,z)-v)<1e-8);
        }
    }
    assert.ok(Math.abs(streetZ(90,25)-streetZ(-90,25))>10);
});
