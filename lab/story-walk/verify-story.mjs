import {createRequire} from 'node:module';
process.chdir(import.meta.dirname);
const {chromium}=createRequire(import.meta.url)(process.env.USERPROFILE+'/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
try {
const p=await browser.newPage({viewport:{width:1024,height:576}});
p.on('pageerror',e=>console.log(e.stack));
p.on('response',r=>{if(r.status()>=400)console.log(r.status(),r.url())});
p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,200))});
await p.goto('http://127.0.0.1:8000/scripts/extensions/third-party/SillyTavern-Meziverse/lab/hybrid/index.html');
console.log(await p.title());
await p.waitForSelector('#status[hidden]',{state:'attached',timeout:20000});

p.setDefaultTimeout(7000);
const key=k=>p.keyboard.press(k),wait=ms=>p.waitForTimeout(ms);
const snap=async n=>{await wait(400);await p.screenshot({path:'cafe-'+n+'.jpg',quality:94})};

await key('m');await p.click('#go');await key('e');await wait(300);await p.keyboard.down('w');await wait(1950);await p.keyboard.up('w');await key('e');
await p.waitForSelector('#draft[open]');await p.click('[data-choice="coffee"]');await p.check('#people input');
const value=()=>p.inputValue('#draft textarea');
console.log(await value());await snap('draft');
await p.fill('#draft textarea','Keep this text.');await p.keyboard.type(' mew');await p.click('#keep');await key('r');
if(await value()!=='Keep this text. mew')throw Error('editing');
await p.click('#discard');await key('m');await snap('storymap');await key('m');
const scene=await p.evaluate(async()=>{
 const {lastScene}=await import('./hybrid/story.js');
 const parsed=lastScene([{is_user:true,name:'Alex'},{mes:'<scene location="City | Park" time="18:40" present="Alex, Sam" />'},{mes:'More text'}]);
 sessionStorage.setItem('meziverse.lab.street',JSON.stringify({story:parsed,slots:[{key:'test:1',name:'Copper Café',suggested:true}],district:'Test District',token:'local-unit'}));
 return parsed;
});
console.log(scene);
await p.reload();await p.waitForSelector('#status[hidden]',{state:'attached',timeout:20000});
await p.evaluate(()=>{window.mock=new BroadcastChannel('mz-draft-local-unit');mock.onmessage=()=>mock.postMessage({story:{actor:'Alex',place:'River Avenue',present:[],time:'21:30'}})});
await key('r');console.log(await value());await p.click('#refresh');await p.waitForSelector('#again:visible');await p.click('#again');console.log(await value());
if(!(await value()).includes('River Avenue'))throw Error('refresh');
const pop=p.waitForEvent('popup',{timeout:15000});
await p.evaluate(async()=>{
 const {launch}=await import('./hybrid/launch.js');
 window.testChat=[{name:'Alex',is_user:true},{mes:'<scene location="City | Cinema" time="19:00" present="Alex, Sam" />'}];
 window.SillyTavern={getContext:()=>({getCurrentChatId:()=> 'example',chat:window.testChat})};
 launch({slots:[]});
});
const walk=await pop;
await walk.waitForSelector('#status[hidden]',{state:'attached',timeout:30000});
await walk.keyboard.press('r');
console.log('popup',await walk.inputValue('#draft textarea'));
await p.evaluate(()=>testChat.push({mes:'<scene location="City | Street" time="19:10" present="Alex" />'}));
await walk.click('#refresh');await walk.waitForSelector('#again:visible',{timeout:5000});
console.log('updated',await walk.locator('#origin').textContent());
}finally{await browser.close()}
