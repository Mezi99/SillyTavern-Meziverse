import {replay} from './replay.js';

const mode=new URLSearchParams(location.search).get('study');
const turn=['1','2','3'].includes(mode)?Number(mode):0;
let saved=null;
try {
    saved=JSON.parse(sessionStorage.getItem('meziverse.lab.street'));
} catch { /* The built-in studies work with storage disabled. */ }
export const study=turn?replay(turn):mode==='chat'?saved:null;

const select=document.querySelector('#benchmark');
if(saved)select.add(new Option('Chat snapshot','chat'));
select.value=study?mode:'brooklyn';
select.onchange=()=>location.assign('?study='+select.value);
if(study){
    const heading=document.querySelector('h1');
    heading.textContent=study.district.split(' / ').at(-1)||'Street';
    document.title=heading.textContent+' · Meziverse World3D';
    document.querySelector('header span').textContent=turn
        ? 'Manhattan · Flatiron District · Synthetic turn '+turn+' of 3'
        : 'Chat snapshot · Urban study';
    document.querySelector('header small').textContent='MEZIVERSE　 /　 WORLD3D　 02';
}else if(mode==='chat'){
    document.querySelector('header span').textContent='Snapshot unavailable · Showing Williamsburg';
}
