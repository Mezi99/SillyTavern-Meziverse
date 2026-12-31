import {parseMessage,scenesOf} from '../../src/tags.js';

export function lastScene(messages){
 const actor=messages.findLast(m=>m.is_user&&!m.is_system)?.name||'I';
 for(let i=messages.length-1;i>=0;i--){
  const m=messages[i];
  if(m.is_user||m.is_system)continue;
  const a=scenesOf(parseMessage(m).tags).at(-1)?.attrs;
  if(!a?.location)continue;
  const chain=a.location.split('|').map(v=>v.trim()).filter(Boolean);
  return {actor,place:a.lot||chain.at(-1),detail:chain.at(-1),time:a.time||'',
   present:(a.present||'').split(',').map(s=>s.trim()).filter(s=>s&&s!==actor),
   older:i<messages.length-1};
 }
 return null;
}

export function wording(story,dest,withWhom,choice){
 const who=story.actor,first=who==='I',company=withWhom.length?' with '+withWhom.join(' and '):'';
 const same=story.place.toLowerCase()===dest.toLowerCase();
 const intro=same?who:who+(first?' leave ':' leaves ')+story.place+company+(first?' and walk to ':' and walks to ')+dest+'. Inside, '+who;
 const speech=choice==='talk'?'“Hi. Do you have a minute?”':choice==='coffee'?'“Could I get a coffee, please?”':'';
 return intro+(first?' approach':' approaches')+' the counter'+(same?company:'')+'.'+(speech?'\n\n'+speech:'');
}
