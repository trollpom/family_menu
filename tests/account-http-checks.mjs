// End-to-end passwordless flow against the compiled app, local Blob fixture and
// two disposable WebAuthn authenticators. No live credentials or external I/O.
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,createHash,sign} from 'node:crypto';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';

const require=createRequire(import.meta.url);
const {encodeCBOR}=require(require.resolve('@levischuck/tiny-cbor',{paths:[require.resolve('@simplewebauthn/server')]}));
const b64=data=>Buffer.from(data).toString('base64url');
const hash=data=>createHash('sha256').update(data).digest();
function device(){
  const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const jwk=publicKey.export({format:'jwk'});
  const id=randomBytes(32);
  const cose=encodeCBOR(new Map([[1,2],[3,-7],[-1,1],[-2,Buffer.from(jwk.x,'base64url')],[-3,Buffer.from(jwk.y,'base64url')]]));
  let counter=0;
  return (challenge,register)=>{
    const client=Buffer.from(JSON.stringify({challenge,origin,type:register?'webauthn.create':'webauthn.get'}));
    const data=Buffer.concat([hash('127.0.0.1'),Buffer.from([register?69:5,0,0,0,counter++])]);
    const response={clientDataJSON:b64(client)};
    if(register){
      const authData=Buffer.concat([data,Buffer.alloc(16),Buffer.from([0,id.length]),id,cose]);
      response.attestationObject=b64(encodeCBOR(new Map([['fmt','none'],['attStmt',new Map()],['authData',authData]])));
      response.transports=['internal'];
    }else{
      response.authenticatorData=b64(data);
      response.signature=b64(sign('sha256',Buffer.concat([data,hash(client)]),privateKey));
    }
    return {id:b64(id),rawId:b64(id),type:'public-key',response,clientExtensionResults:{}};
  };
}

let bytes,version=0;
const storage=createServer(async(req,res)=>{
  assert.equal(req.headers.authorization,'Bearer vercel_blob_rw_local_test');
  if(req.method==='GET'){
    if(!bytes){res.writeHead(404);res.end();return}
    res.writeHead(200,{etag:String(version)});res.end(bytes);return;
  }
  assert.equal(req.method,'PUT');
  if(version)assert.equal(req.headers['x-if-match'],String(version));
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  bytes=Buffer.concat(chunks);version++;
  res.writeHead(200,{'content-type':'application/json'});
  res.end(JSON.stringify({url:'https://local.private.blob.vercel-storage.com/database-v1',pathname:'database-v1',etag:String(version)}));
});
const listen=async s=>{s.listen(0,'127.0.0.1');await once(s,'listening');return 'http://127.0.0.1:'+s.address().port};
const storageURL=await listen(storage),probe=createServer(),origin=await listen(probe);
const port=String(probe.address().port);probe.close();
const invite=randomBytes(24).toString('hex');
const undici=require.resolve('undici',{paths:[require.resolve('@vercel/blob')]});
const preloader=`import undici from "file://${undici}";
const agent=new undici.Agent();
undici.setGlobalDispatcher({dispatch(opts,handler){
  if(String(opts.origin)==="https://local.private.blob.vercel-storage.com") {
    return agent.dispatch({...opts,origin:"${storageURL}",path:'/db'},handler);
  }
  if(!String(opts.origin).startsWith("http://127.0.0.1:")) throw Error("Unexpected network request");
  return agent.dispatch(opts,handler);
}});`;
const child=spawn(process.execPath,['--import','data:text/javascript,'+encodeURIComponent(preloader),
 'node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',port],
 {env:{...process.env,VERCEL:'1',FAMILY_ORIGIN:origin,ADMIN_INVITE:invite,APP_PASSWORD:'test-only-old-password',
  BLOB_READ_WRITE_TOKEN:'vercel_blob_rw_local_test',VERCEL_BLOB_API_URL:storageURL,VERCEL_BLOB_RETRIES:'0'},
  stdio:['ignore','pipe','pipe']});
let logs='';
for(const stream of [child.stdout,child.stderr])stream.on('data',v=>logs=(logs+v).slice(-2000));
function browser(){
 const jar=new Map();
 return async(path,input,status=200)=>{
  const headers={cookie:Array.from(jar,([key,value])=>key+'='+value).join('; '),origin,'content-type':'application/json'};
  const r=await fetch(origin+path,{headers,method:input?'POST':'GET',body:input?JSON.stringify(input):undefined,redirect:'manual'});
  const raw=await r.text();
  assert.equal(r.status,status,path+' '+input?.action+' '+raw.slice(0,120));
  for(const cookie of r.headers.getSetCookie()){
    const [key,value]=cookie.split(';')[0].split('=');
    if(value)jar.set(key,value);else jar.delete(key);
  }
  return raw.startsWith('{')?JSON.parse(raw):raw;
 };
}
const accounts='/api/accounts',app='/api/app';
try{
 for(let i=0;i<120;i++){
  if(child.exitCode!==null)throw Error("Server startup failed")
  try{if((await fetch(origin+'/login')).ok)break}catch{}
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 const a=browser(),b=browser(),owner=browser(),personal=device(),admin=device();
 assert.match(await a('/'),/Открываем меню/);
 assert.doesNotMatch(await a('/login'),/type="password"/);
 await a('/api/session',{action:'login'},404);
 await a(app,null,401);
 await a(accounts,{action:'guest',role:'admin'});
 assert.equal((await a(app)).role,'guest');
 await a(accounts,{action:'admin.users'},403);
 await a(accounts,{action:'owner',name:'Test',invite:'denied'},403);
 const {id}=await a(app,{action:'createList',name:'Private list',budget:1000});
 await b(accounts,{action:'guest'});
 assert.equal((await b(app)).lists.length,0);
 await b(app,{action:'duplicateList',id},403);
 async function confirm(browser,device,action,more={}){
   const {options}=await browser(accounts,{action,name:'Test',...more});
   const response=device(options.challenge,action!=='login');
   await browser(accounts,{action:'finish',response});
   await browser(accounts,{action:'finish',response},409);
 }
 await confirm(a,personal,'register',{role:'admin'});
 const state=await a(app);assert.equal(state.role,'user');assert.equal(state.lists[0].id,id);
 await a(accounts,{action:'admin.users'},403);
 await a(accounts,{action:'logout'});await a(app,null,401);
 await confirm(a,personal,'login');
 assert.equal((await a(app)).lists[0].id,id);
 await confirm(owner,admin,'owner',{invite});
 assert.equal((await owner(app)).role,'admin');
 assert.equal((await owner(app)).lists.length,0);
 await b(accounts,{action:'owner',invite,name:'Test'},403);
 const {users}=await owner(accounts,{action:'admin.users'});
 assert.equal(users.length,1);
 await owner(accounts,{action:'admin.access',id:users[0].id,disabled:true});
 await a(app,null,401);
 await owner(accounts,{action:'admin.access',id:users[0].id,disabled:false});
 await a(app,null,401);
 await confirm(a,personal,'login');
 await owner(accounts,{action:'admin.recipe',id:'r-shakshuka',name:'Обновление',time:18,steps:['Тест']});
 assert.equal((await a(app)).recipes[0].name,'Обновление');
 await owner(accounts,{action:'admin.recipe',id:'r-shakshuka',reset:true});
 assert.equal((await a(app)).recipes[0].name,'Шакшука');
 assert.ok((await a('/api/planner')).plans);
 console.log('Guest isolation, upgrade, passkeys, logout, administrator activation, access controls and recipe corrections passed.');
} catch(e){console.error(logs);throw e}
finally{child.kill('SIGTERM');storage.close()}
