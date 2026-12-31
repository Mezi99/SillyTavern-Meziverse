import {wording} from './story.js';
export function narrative(ui,snapshot,site,name,held,isInside){
 let story=snapshot?.story||{place:'Orchard Park',actor:'Alex',time:'18:40',present:['Sam'],older:true};
 const channel=snapshot?.token?new BroadcastChannel('mz-draft-'+snapshot.token):null;
 const panel=document.createElement('dialog');
 panel.id='draft';
 panel.innerHTML=`<style>
 #venue #draft{width:min(520px,84vw);max-height:86vh;overflow:auto;box-shadow:0 12px 70px #0009}
 #draft section{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
 #draft textarea{width:100%;box-sizing:border-box;resize:vertical;border-radius:12px;padding:14px;background:#fff3db;color:#25251e;font:17px/1.45 Georgia}
 #venue #draft button{padding:9px 13px}
 #venue #draft button[aria-pressed=true],#venue #copy{background:#ffdfa8;color:#142526}
 #draft label{display:inline-block;margin:8px 14px 5px 0}
 #draft output,#origin{display:block;color:#ffda99;line-height:1.55}
 #venue #write{position:absolute;top:calc(24% + 50px);left:4vw}
 #venue #draft [hidden]{display:none}
 #venue #storyline{position:absolute;left:4vw;bottom:15%;background:#102527ed;padding:9px 14px;border-radius:12px;max-width:70vw}
 @media(max-height:600px){#venue #storyline{display:none}}
 </style><small>ROLEPLAY　 /　 PREVIEW ONLY</small><h2>Continue the story</h2>
 <div id="origin"></div><div id="path"></div><section id="choices"><button data-choice="talk">Talk to the barista</button><button data-choice="coffee">Order coffee</button><button data-choice="own">My own action</button></section>
 <div id="people"></div><textarea rows="5" aria-label="Editable roleplay draft"></textarea>
 <output aria-live="polite"></output><section><button id="copy">Copy draft</button><button id="keep">Keep exploring</button><button id="refresh">Check story</button><button id="return">Return to chat</button><button id="again" hidden>Rebuild draft</button><button id="discard">Discard</button></section>`;
 ui.append(panel);
 ui.insertAdjacentHTML('beforeend','<button id="write">R　Story draft</button><div id="storyline"></div>');
 const q=s=>ui.querySelector(s),text=q('textarea'),notice=q('output'),people=q('#people');
 let choice='talk',edited=false,waiting,obsolete=false;
 const origin=()=>story.place+(story.detail&&story.detail!==story.place?' · '+story.detail:'')+(story.time?' · '+story.time:'');
 function labels(){
 q('#origin').textContent=(channel?'Last tagged scene':'Sample scene')+' · '+origin()+(story.older?' · Later messages exist':'');
 q('#path').textContent='Proposed destination · '+name+' · '+(site?(site.suggested?'Suggested':'Established'):'Preview only');
 q('#storyline').textContent=(channel?'Story':'Sample')+' · '+origin()+'   /   Exploring · '+(isInside()?name:'Street');
 q('#return').hidden=q('#refresh').hidden=!channel;
 }
 function cast(){
 people.replaceChildren();
 if(!story.present.length)return;
 people.append('Invite along　');
 for(const person of story.present){
 const label=document.createElement('label'),input=document.createElement('input');
 input.type='checkbox';input.value=person;input.onchange=compose;
 label.append(input,person);people.append(label);
 }
 }
 function compose(){
 for(const b of panel.querySelectorAll('[data-choice]'))b.setAttribute('aria-pressed',String(b.dataset.choice===choice));
 if(edited){notice.textContent='Your edits are preserved. Rebuild to use the new choices.';q('#again').hidden=false;return}
 text.value=wording(story,name,[...people.querySelectorAll(':checked')].map(e=>e.value),choice);
 notice.textContent='Nothing is sent. The narrator decides what happens next.';
 q('#again').hidden=true;
 }
 text.oninput=()=>{edited=true;notice.textContent='Draft kept in this tab only.'};
 q('#again').onclick=()=>{edited=false;compose()};
 q('#choices').onclick=e=>{if(e.target.dataset.choice){choice=e.target.dataset.choice;compose();if(choice==='own')text.focus()}};
 q('#keep').onclick=()=>panel.close();
 q('#discard').onclick=()=>{edited=false;choice='talk';cast();compose();panel.close()};
 q('#copy').onclick=async()=>{
 if(!text.value.trim()||obsolete)return;
 try{await navigator.clipboard.writeText(text.value);notice.textContent='Copied. Review in SillyTavern before sending.'}
 catch{text.select();notice.textContent='Press Ctrl+C to copy the selected draft.'}
 };
 function open(){
 if(ui.querySelector('dialog[open]'))return;
 held.clear();panel.showModal();q('#keep').focus();
 }
 q('#write').onclick=open;
 q('#return').onclick=()=>{
 if(!confirm('Close this walk and return to SillyTavern? Copy any draft you want to keep first. Nothing will be sent.'))return;
 window.close();
 };
 q('#refresh').onclick=()=>{
 notice.textContent='Checking the original chat…';channel.postMessage('check');clearTimeout(waiting);
 waiting=setTimeout(()=>notice.textContent='The original map tab is unavailable. Reopen from World3D.',2500);
 };
 if(channel)channel.onmessage=({data})=>{
 clearTimeout(waiting);
 if(!data.story){obsolete=true;q('#copy').disabled=true;notice.textContent='Chat changed or no tagged scene. Reopen from World3D.';return}
 if(JSON.stringify(data.story)===JSON.stringify(story)){notice.textContent='The last tagged scene is unchanged.';return}
 story=data.story;labels();cast();edited=true;q('#again').hidden=false;
 notice.textContent='Story updated. Review the old draft or rebuild from the new scene.';
 };
 labels();cast();compose();
 return {open,panel,origin,labels};
}
