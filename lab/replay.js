import {buildAtlas,extractObservations,deriveLegs,layoutAtlas} from '../src/mapdata.js';
import {classifyPlaces,resolveLots} from '../src/maplots.js';
import {buildMapPlaces} from '../src/mapplaces.js';
import {mergeWorldSpec,parseMapAnswer} from '../src/worldspec.js';
import {rememberStreet,streetStudy} from '../src/labblock.js';

// Synthetic narration and recorded-format agent answers. No provider or ST writes.
const turns = [
    ['Orion Theatre','Box office','The marquee glows above the old limestone theatre.'],
    ['Meridian Hotel','Lobby','Across the avenue, a brass canopy marks the stepped hotel tower.'],
    ['Afterword Books','Reading room','They enter the little bookshop west of the theatre.'],
];

export function syntheticMessages(){
    return turns.map(([lot,room,line],i)=>({is_user:false,mes:line+
        '\n<scene date="Friday, December 6, 2024" time="19:0'+i+'" weather="Clear" weatherTag="Clear" location="USA | New York City | Manhattan | Flatiron District | West 22nd Street | '+lot+' | '+room+'" locationTag="Indoor" lot="'+lot+'" />'}));
}

export function snapshot(messages){
    const atlas=buildAtlas(extractObservations(messages));
    const classes=classifyPlaces(atlas);
    const lots=resolveLots(atlas,classes);
    const layout=layoutAtlas(atlas,{depth:99,lots:lots.ids,classes});
    return buildMapPlaces(atlas,layout,{classes,lots,nowId:deriveLegs(atlas).nowId});
}

function answer(index,id){
    if(index===0)return {
        world:{name:'Flatiron District',genre:'modern',atmosphere:{time:'dusk',weather:'clear'}},
        places:{[id]:{kind:'other',wall:'#dcc4a1',accent:'#bf4335',roof:'flat',floors:4,footprint:2,landmark:true,note:turns[0][2]}},
    };
    if(index===1)return {
        places:{[id]:{kind:'tower',wall:'#c8b090',accent:'#ffcf73',roof:'spire',floors:18,footprint:1.55,note:turns[1][2]}},
        context:{c1:{name:turns[2][0],at:id,dir:'w',dist:2,kind:'shop',floors:3,wall:'#9f624b',accent:'#27554d',footprint:1,description:'A late-night bookshop with a reading room upstairs.'}},
    };
    return {promote:[{contextId:'c1',atlasId:id}]};
}

export function replay(count, history=[]){
    const messages=syntheticMessages();
    let record=null,study=null;
    for(let i=0;i<count;i++){
        const structure=snapshot([...history,...messages.slice(0,i+1)]);
        const id=structure.now.placeId;
        const delta=parseMapAnswer(JSON.stringify(answer(i,id)));
        const merged=mergeWorldSpec(record,delta,{knownIds:structure.knownIds,newPlaceIds:[id],nowPlaceId:id,placeAlias:structure.placeOf,now:i+1});
        merged.labStreets=rememberStreet(structure,merged,record,delta.promote);
        record=merged;
        study=streetStudy(structure,record);
    }
    return study;
}
