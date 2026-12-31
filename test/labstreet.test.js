import test from 'node:test';
import assert from 'node:assert/strict';
import {Scene,Matrix4,Vector3} from '../vendor/three.module.js';
import {sedan,traffic} from '../lab/vehicles.js';
import {branch} from '../lab/streetscape.js';
import {ground,streetZ} from '../lab/district.js';

test('sedan body has a smooth outward-facing crown and closed ends',()=>{
    const body=sedan()[0].geo;
    const normals=body.attributes.normal;
    assert.ok(normals.getY(33)>.95);
    assert.ok(normals.getX(0)<0);
    assert.ok(normals.getX(normals.count-11)>0);
    const edges=new Map();
    const indices=body.index.array;
    for(let i=0;i<indices.length;i+=3)for(let k=0;k<3;k++){
        const a=indices[i+k],b=indices[i+(k+1)%3];
        const key=Math.min(a,b)+'/'+Math.max(a,b);
        edges.set(key,(edges.get(key)||0)+1);
    }
    assert.ok([...edges.values()].every(n=>n===2));
});

test('parked vehicles stay on grade when traffic advances',()=>{
    const scene=new Scene(),x=65,v=19.76,z=streetZ(x,v);
    const drive=traffic(scene,[{x,v,color:0xffccaa}]);
    const moving=scene.children[0];
    const parked=scene.children.find(m=>m.geometry===moving.geometry && m.count===1);
    function position(mesh){
        const m=new Matrix4();
        mesh.getMatrixAt(0,m);
        return new Vector3().setFromMatrixPosition(m);
    }
    drive(0);
    const start=position(moving),fixed=position(parked);
    assert.ok(fixed.distanceTo(new Vector3(x,ground(x,z)-.021,z))<.0001);
    drive(1);
    assert.ok(position(moving).distanceTo(start)>6);
    assert.deepEqual(position(parked),fixed);
});

test('tree limbs taper from the root to the leaf cluster',()=>{
    const geo=branch([[0,0,0],[.5,1,.1],[1,2,0]],.12);
    const p=geo.attributes.position;
    assert.ok(Math.abs(new Vector3().fromBufferAttribute(p,0).length()-.12)<.001);
    assert.ok(new Vector3().fromBufferAttribute(p,p.count-1).distanceTo(new Vector3(1,2,0))<.02);
});
