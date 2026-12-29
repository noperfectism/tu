// 显梦 · local archive. ZIP STORE, UTF-8 and ZIP64. Gallery reads use readonly transactions.
// This module is bundled with index.html. It never sends a network request or exports API keys.
const GalleryExport=(()=>{
 const MAX32=0xffffffff,MAX16=0xffff,CHUNK=1024*1024;
 const encoder=new TextEncoder(),crcTable=new Uint32Array(256);
 for(let i=0;i<256;i++){
  let x=i;for(let j=0;j<8;j++)x=x&1?0xedb88320^(x>>>1):x>>>1;crcTable[i]=x;
 }
 let running=false,stop=false,result=null,progressText='',count=0,total=0;
 const root=$('#sd-safe-backup');
 const u16=(a,i,v)=>a.setUint16(i,v,true),u32=(a,i,v)=>a.setUint32(i,v,true);
 function u64(a,i,v){u32(a,i,v%4294967296);u32(a,i+4,Math.floor(v/4294967296))}
 function guard(){if(stop)throw new DOMException('已取消','AbortError')}
 async function crc32(blob){
  let crc=MAX32;
  for(let at=0;at<blob.size;at+=CHUNK){
   guard();
   const bytes=new Uint8Array(await blob.slice(at,at+CHUNK).arrayBuffer());
   for(let i=0;i<bytes.length;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8);
  }
  return (crc^MAX32)>>>0;
 }
 function extra64(values){
  if(!values.length)return new Uint8Array(0);
  const arr=new Uint8Array(4+8*values.length),dv=new DataView(arr.buffer);u16(dv,0,1);u16(dv,2,arr.length-4);
  values.forEach((v,i)=>u64(dv,i*8+4,v));return arr;
 }
 function headers(filename,date,size,crc,offset){
  const n=encoder.encode(filename),zSize=size>=MAX32,zOffset=offset>=MAX32;
  const lengths=zSize?[size,size]:[],le=extra64(lengths),ce=extra64(zOffset?[...lengths,offset]:lengths);
  const local=new Uint8Array(30+n.length+le.length),central=new Uint8Array(46+n.length+ce.length);
  const a=new DataView(local.buffer),b=new DataView(central.buffer);
  const d=new Date(+date||Date.now());
  const time=(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1);
  const day=((Math.min(2107,Math.max(1980,d.getFullYear()))-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate();
  u32(a,0,0x04034b50);u16(a,4,zSize||zOffset?45:20);u16(a,6,0x800);u16(a,10,time);u16(a,12,day);
  u32(a,14,crc);u32(a,18,Math.min(size,MAX32));u32(a,22,Math.min(size,MAX32));
  u16(a,26,n.length);u16(a,28,le.length);local.set(n,30);local.set(le,30+n.length);
  u32(b,0,0x02014b50);u16(b,4,zSize||zOffset?45:20);central.set(local.subarray(4,28),6);
  u16(b,30,ce.length);u32(b,42,Math.min(offset,MAX32));central.set(n,46);central.set(ce,46+n.length);
  return {local,central};
 }
 function footer(n,offset,bytes){
  const wide=n>=MAX16||offset>=MAX32||bytes>=MAX32;
  const end=new Uint8Array(wide?98:22),v=new DataView(end.buffer);
  if(wide){
   u32(v,0,0x06064b50);u64(v,4,44);u16(v,12,45);u16(v,14,45);u64(v,24,n);u64(v,32,n);
   u64(v,40,bytes);u64(v,48,offset);u32(v,56,0x07064b50);u64(v,64,offset+bytes);u32(v,72,1);
  }
  const pos=wide?76:0;
  u32(v,pos,0x06054b50);u16(v,pos+8,Math.min(n,MAX16));u16(v,pos+10,Math.min(n,MAX16));
  u32(v,pos+12,Math.min(bytes,MAX32));u32(v,pos+16,Math.min(offset,MAX32));
  return end;
 }
 function writer(stream){
  let bytes=0,dirBytes=0;
  const chunks=[],directory=[];
  const write=async chunk=>{guard();if(stream)await stream.write(chunk);else chunks.push(chunk)};
  return {
   async add(path,blob,created){
    guard();
    if(!(blob instanceof Blob))throw Error('无法读取图片文件');
    const h=headers(path,created,blob.size,await crc32(blob),bytes);
    await write(h.local);await write(blob);directory.push(h.central);
    bytes+=h.local.byteLength+blob.size;dirBytes+=h.central.byteLength;
   },
   async finish(){
    for(const h of directory)await write(h);
    const tail=footer(directory.length,bytes,dirBytes);await write(tail);
    if(stream){await stream.close();return {size:bytes+dirBytes+tail.length}}
    const blob=new Blob(chunks,{type:'application/zip'});
    if(blob.size!==bytes+dirBytes+tail.length)throw Error('浏览器未能创建完整文件，请检查存储空间。');
    return {blob,size:blob.size};
   }
  };
 }
 const extension=t=>({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/avif':'avif','image/gif':'gif'})[t]||'img';
 function settings(){
  const {model,ratio,format,bg,count,res,seedMode,seed,pixels,w,h,zdr,deny,quality,maxLayers}=state;
  return {model,ratio,resolution:res[model],resolutions:Object.fromEntries(Object.keys(MODELS).map(k=>[k,res[k]])),format,bg,count,seedMode,seed:seedMode==='fixed'?seed:null,
   size:pixels?w+'x'+h:null,mode:foreground()?'foreground':'background',zdr,deny,quality,maxLayers,layer_decomposition:layered(),
   theme:LS.get('theme','light'),draft:singleLine(promptEl.value)};
 }
 async function archive(stream,include){
  const zip=writer(stream),records=[],refRecords=[],created=Date.now(),config=settings(),selection=selectedIDs();
  const cards=include?refLibrary.slice():[];
  const ids=await tx(photoDB,['items'],'readonly',s=>s.getAllKeys());
  total=ids.length+cards.length;
  const dataFile=async (name,data)=>zip.add(name,new Blob([encoder.encode(data)]),created);
  if(!total)throw Error('没有可导出的图片。');
  async function progress(){
   count++;progressText='正在打包 '+count+' / '+total+' 张，请先留在此页。';report();
   if(count%6===0)await wait(0);
  }
  for(let i=0;i<ids.length;i++){
   guard();
   const it=await readStore(photoDB,'items',ids[i]);
   if(!it?.blob?.size)throw Error('第 '+(i+1)+' 条图片为空或已移除，未生成不完整的备份。');
   const type=it.type||it.blob.type,path='images/'+String(i+1).padStart(6,'0')+'_seedream.'+extension(type);
   await zip.add(path,it.blob,it.created);
   records.push({filename:path,id:it.id,created:it.created,prompt:singleLine(it.prompt),model:it.model,
    seed:it.seed,resolution:it.res,aspect_ratio:it.ratio,background:it.bg,references_count:it.refsCount,
    reference_ids:include?it.refIds:undefined,favorite:!!it.favorite,layer_name:it.layer?.name,layer_index:it.layer?.z_index,
    cost_usd:it.cost,seconds:it.secs,width:it.w,height:it.h,mime_type:type,bytes:it.blob.size});
   await progress();
  }
  for(let i=0;i<cards.length;i++){
   guard();
   const card=cards[i],blob=await refBlob(card),path='references/'+String(i+1).padStart(5,'0')+'.'+extension(blob.type);
   await zip.add(path,blob,card.created);
   refRecords.push({filename:path,id:card.id,order:selection.indexOf(card.id)+1,bytes:blob.size});
   await progress();
  }
  const data={source:'显梦 Seedream (noperfectism/tu)',format_version:3,export_time_utc:new Date(created).toISOString(),kind:'full',
   total_library_at_scan:ids.length,images_in_archive:records.length,archive_number:1,archive_count:1,
   image_records:records,reference_records:refRecords};
  await dataFile('metadata.json',JSON.stringify(data,null,2));
  await dataFile('settings.json',JSON.stringify(config,null,2));
  await dataFile('prompts.txt',records.map(it=>it.prompt).join('\n'));
  return {...await zip.finish(),photos:records.length,extra:refRecords.length};
 }
 function report(){
  const msg=root.querySelector('[role=status]'),bar=root.querySelector('progress');
  if(msg)msg.textContent=progressText;
  if(bar){bar.max=total||1;bar.value=count}
 }
 function release(){
  if(result?.url)URL.revokeObjectURL(result.url);
  result=null;
 }
 function draw(){
  root.replaceChildren();const stat=reply('');stat.setAttribute('role','status');
  const erase=$('#erase');if(erase)erase.disabled=running;
  if(running){
   root.append(elem('strong','','导出完整图库'),elem('progress'),stat,button('取消导出',()=>{stop=true;progressText='正在取消…';report()},'btn'));
  }else{
   if(result?.url){
    const save=elem('a','btn primary','下载 ZIP');save.href=result.url;save.download=result.filename;save.id='exportDownload';
    root.append(stat,save);
    if(navigator.share)root.append(button('分享或存到「文件」',async()=>{
     try{
      const file=new File([result.blob],result.filename,{type:'application/zip'});
      if(navigator.canShare&&!navigator.canShare({files:[file]}))return toast('请用上方按钮下载 ZIP');
      await navigator.share({files:[file],title:'显梦图库'});
     }catch(e){if(e.name!=='AbortError')toast('无法分享，请使用下载 ZIP')}
    },'btn','upRight'));
   }else if(progressText)root.append(stat);
   const include=elem('input');include.type='checkbox';include.id='includeRefs';
   const label=elem('label','remember');label.append(include,'包含所有参考图（共 '+refLibrary.length+' 张，含置灰）');
   const go=button('全部导出 · 一个 ZIP',()=>start(include.checked),'btn'+(result?.url?'':' primary'),'archive');
   go.id='exportAll';
   const lock=()=>go.disabled=!dbOK||(!items.length&&!include.checked);
   include.onchange=lock;lock();
   root.append(reply('一次打包全部成图、参数 JSON、单行提示词和创作设置。不会导出密钥，也不会删除原图。'));
   if(refLibrary.length)root.append(label);
   root.append(go);
  }
  report();
 }
 async function start(include=false){
  if(running)return;
  if(!dbOK)return toast('图库尚未就绪，请稍后再试');
  running=true;stop=false;count=total=0;release();
  progressText='正在读取本机图库…';draw();
  const filename='xianmeng-'+new Date().toISOString().replace(/[-:]/g,'').slice(0,15)+'.zip';
  let stream=null;
  try{
   const amount=items.reduce((s,r)=>s+r.blob.size,0)+(include?refLibrary.reduce((s,r)=>s+r.bytes,0):0);
   // Where supported, write very large exports directly to disk. Safari uses one composite Blob.
   if(typeof window.showSaveFilePicker==='function'&&amount>=256*1024*1024){
    try{
     const handle=await window.showSaveFilePicker({suggestedName:filename,types:[{description:'ZIP',accept:{'application/zip':['.zip']}}]});
     stream=await handle.createWritable();
    }catch(e){if(e.name!=='SecurityError')throw e}
   }
   const file=await archive(stream,include);stream=null;
   result={...file,filename,url:file.blob?URL.createObjectURL(file.blob):null};
   progressText='已打包 '+file.photos+' 张成图'+(file.extra?'、'+file.extra+' 张参考图':'')+' · '+sizeStr(file.size)+
    (result.url?'。若未开始下载，请点下方按钮保存。':'。已写入所选位置。');
  }catch(e){
   if(stream)try{await stream.abort()}catch{}
   progressText=(e.name==='AbortError'?'已取消导出。':'导出未完成。'+friendlyMsg(e))+' 原图仍在本机。';
  }finally{running=false;draw()}
  if(result?.url){
   const link=$('#exportDownload');
   if(activeSheet==='backup')link?.click();
   else toast('ZIP 已就绪，请到图库与备份保存');
  }
 }
 function open(auto){
  if(!libraryReady)return toast(dbOK?'正在读取本机图库，请稍等':'请先检查本机存储状态');
  showSheet('本机图库与备份','backup');
  const area=$('#storeRows');
  area.replaceChildren(dataRows([['本机图库',items.length+' 张'],['图片大小',sizeStr(items.reduce((s,i)=>s+i.blob.size,0))],['本机参考图',refLibrary.length+' 张'],['本机累计',money(spent())]]),
    reply('正常刷新会保留已入库的图。请固定使用这个浏览器和入口，清除网站数据会删除本机内容。'));
  const dest=$('#backupArea');dest.querySelector('#persistData')?.remove();dest.querySelector('#erase')?.remove();
  const persist=button('请求浏览器保留数据',async()=>{
    try{toast(await navigator.storage?.persist?.()?'已获持久存储权限，仍建议定期备份':'未获持久存储权限，请定期导出备份')}catch{toast('请定期导出备份')}
  },'btn full');persist.id='persistData';
  const del=button('清空本机图库',async()=>{
    if(running||!dbOK)return;
    if(!confirm('清空这个浏览器内的所有成图？请先确认备份。参考图与任务记录将保留。')||!confirm('永久删除 '+items.length+' 张本机成图？'))return;
    await tx(photoDB,['items'],'readwrite',st=>st.clear());release();progressText='';await refreshItems();channel?.postMessage(1);
    closeSheet();toast('已清空本机图库');
  },'btn danger full','trash');del.id='erase';dest.append(persist,del);
  draw();
  if(auto&&!running&&items.length)start(false);
 }
 return {open};
})();
function backup(auto=false){GalleryExport.open(auto)}
