import {lastScene} from './story.js';
import {chatMessages,currentChatId} from '../../src/st.js';

export function launch(study){
 const story=lastScene(chatMessages()),chat=currentChatId();
 if(!story||!chat)throw Error('Open a chat with a tagged scene first.');
 const tab=window.open('about:blank','_blank');
 if(!tab)throw Error('Allow popups for this preview.');
 const token=crypto.randomUUID();
 const channel=new BroadcastChannel('mz-draft-'+token);
 tab.opener=null;
 tab.sessionStorage.setItem('meziverse.lab.street',JSON.stringify({...study,story,token}));
 tab.location.replace(new URL('./index.html',import.meta.url).href);
 channel.onmessage=({data})=>{
  if(data==='check')channel.postMessage(chat===currentChatId()?{story:lastScene(chatMessages())}:{changed:true});
 };
 const timer=setInterval(()=>{if(tab.closed){channel.close();clearInterval(timer)}},5000);
}
