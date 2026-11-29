import {InputError,modelResult,requiredText,emailFormat,showNumber} from './common.js';
import {integer,numeric,check,tabular,spreadsheet,column,brief,file,count,toRatio} from './toolbox-data.js';
import {safeHttp} from './toolbox-compose.js';
const keys=['utm_source','utm_medium','utm_campaign','utm_term','utm_content','utm_id'];
export function utm(v){
  const {columns,rows}=spreadsheet(v.csv);
  const index=column(columns,v.url_column), optional=k=>columns.findIndex(c=>c.toLowerCase()===k);
  const mapping=keys.map(optional);
  const output=rows.map(r=>{
    try{
      const url=safeHttp(r[index]);
      const value=k=>String(r[mapping[k]]||v[keys[k]]||url.searchParams.get(keys[k])||'').trim();
      check(value(0)&&value(1)&&(value(2)||value(5)),'Supply a source, medium, and campaign name or ID.');
      for(const [i,key] of keys.entries()){const val=value(i);if(val)url.searchParams.set(key,val);}
      check(url.href.length<=8000,'The generated URL is too long.');
      return [...r,url.href,'Ready'];
    }catch(error){return [...r,'',error.message];}
  });
  return tabular([['Links created',count(output.filter(x=>x.at(-1)==='Ready').length)],['Rows need review',count(output.filter(x=>x.at(-1)!=='Ready').length)]],[...columns,'Campaign URL','Status'],output,'campaign-urls.csv',['Existing non-UTM parameters and fragments are retained. A row-level UTM field overrides the defaults.']);
}
function suppliedLinks(source){
  if(/<a\b/i.test(source)){
    const template=document.createElement('template');template.innerHTML=source;
    return [...template.content.querySelectorAll('a[href]')].map(e=>[e.getAttribute('href'),e.textContent.trim()]);
  }
  return (source.match(/https?:\/\/[^\s<>"']+/gi)??[]).map(url=>[url.replace(/[.,;]+$/,''),'']);
}
export function linkAudit(v){
  const source=requiredText(v.source,'links or email HTML',400000);
  const entries=suppliedLinks(source);
  check(entries.length>0&&entries.length<=2500,'Supply 1 to 2,500 links.');
  const reports=[];
  const patterns=new Map();
  for(const [raw,text] of entries){
    if(/^mailto:|^#/i.test(raw))continue;
    try{
      const url=safeHttp(raw);
      const findings=[];
      const tags=[...url.searchParams.keys()].filter(x=>/^utm_/i.test(x));
      if(tags.length){
        for(const key of new Set(tags)){
          if(key!==key.toLowerCase())findings.push('Use lowercase parameter '+key);
          if(url.searchParams.getAll(key).length>1)findings.push('Repeated '+key);
        }
        for(const param of ['utm_source','utm_medium'])if(!url.searchParams.get(param))findings.push('Missing '+param);
        if(!url.searchParams.get('utm_campaign')&&!url.searchParams.get('utm_id'))findings.push('Missing campaign name or ID');
        const medium=url.searchParams.get('utm_medium');if(medium)patterns.set(medium.toLowerCase(),new Set([...(patterns.get(medium.toLowerCase())??[]),medium]));
      }
      if(/^https?:\/\//i.test(text)){try{if(safeHttp(text).hostname!==url.hostname)findings.push('Visible URL and destination domains differ');}catch{findings.push('Visible URL could not be parsed');}}
      reports.push([url.href,findings.join(' · ')||'No issue found']);
    }catch{reports.push([raw,'Review malformed or unsupported URL']);}
  }
  const mixed=[...patterns.values()].filter(x=>x.size>1).map(x=>[...x].join(' / '));
  return tabular([['Web links reviewed',count(reports.length)],['Links with findings',count(reports.filter(x=>x[1]!=='No issue found').length)]],['Destination','Finding'],reports,'campaign-link-audit.csv',[...(mixed.length?['Campaign medium case is inconsistent: '+mixed.join(', ')+'.']:[]),'The audit reads link structure. It does not visit the destination or measure clicks.']);
}
export function mailto(v){
  const addresses=requiredText(v.to,'one or more recipient email addresses',2000).split(',').map(x=>x.trim());
  const valid=x=>emailFormat(x).status==='Format looks valid'&&!/[?#%]/.test(x);
  check(addresses.every(valid),'Enter valid email addresses separated by commas.');
  const cc=String(v.cc??'').split(',').map(x=>x.trim()).filter(Boolean);
  check(cc.every(valid),'Enter valid CC addresses separated by commas.');
  check(!/[\r\n]/.test(v.subject??''),'Use one line for the subject.');
  const pairs=[];
  if(cc.length)pairs.push('cc='+cc.map(encodeURIComponent).join(','));
  if(v.subject)pairs.push('subject='+encodeURIComponent(v.subject));
  if(v.body)pairs.push('body='+encodeURIComponent(String(v.body).replace(/\r?\n/g,'\r\n')));
  const output='mailto:'+addresses.map(x=>encodeURIComponent(x).replace('%40','@')).join(',')+(pairs.length?'?'+pairs.join('&'):'');
  check(output.length<=16000,'Keep the email link to 16,000 characters or fewer.');
  return modelResult([['Recipients',count(addresses.length)],['Link length',count(output.length)]],{text:output,downloads:[file('mailto-link.txt',output)],notes:['The link opens the visitor’s configured email app. Very long links can be shortened by the app or browser.']});
}
function toBlob(canvas,type,quality){return new Promise((resolve,reject)=>canvas.toBlob(v=>v?resolve(v):reject(new InputError('The browser could not export this image.')),type,quality));}
function exampleBitmap(){
  const canvas=document.createElement('canvas');canvas.width=1400;canvas.height=800;
  const ctx=canvas.getContext('2d');const grad=ctx.createLinearGradient(0,0,1400,800);grad.addColorStop(0,'#113654');grad.addColorStop(1,'#026856');ctx.fillStyle=grad;ctx.fillRect(0,0,1400,800);ctx.fillStyle='white';ctx.font='84px sans-serif';ctx.fillText('Email image sample',96,425);
  return canvas;
}
export async function imageCompress(v,{files={},example=false}={}){
  const upload=files.image?.[0];
  check(upload||example,'Open a PNG, JPEG, or WebP image to compress.');
  if(upload)check(upload.size<=8e6&&/\.(png|jpe?g|webp)$/i.test(upload.name),'Use a PNG, JPEG, or WebP image smaller than 8 MB.');
  let bitmap;
  try{bitmap=upload?await createImageBitmap(upload):exampleBitmap();}
  catch{throw new InputError('The image could not be decoded. Try a different file.');}
  try{
    check(bitmap.width*bitmap.height<=25e6,'Choose an image with no more than 25 million pixels.');
    const width=integer(v,'max_width',64,2400), limit=integer(v,'target_kb',8,1500)*1000;
    const target=Math.min(width,bitmap.width);
    const canvas=document.createElement('canvas');canvas.width=target;canvas.height=Math.max(1,Math.round(bitmap.height*target/bitmap.width));
    const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    let blob;
    for(const quality of [.9,.76,.6,.44,.28,.16]){blob=await toBlob(canvas,'image/jpeg',quality);if(blob.size<=limit)break;}
    const original=upload?.size??(await toBlob(bitmap,'image/png')).size;
    return modelResult([['Original',showNumber(original/1000)+' KB'],['Compressed',showNumber(blob.size/1000)+' KB'],['Target',blob.size<=limit?'Reached':'Above target'],['Dimensions',`${canvas.width} × ${canvas.height}`]],{downloads:[{name:'email-image.jpg',type:'image/jpeg',text:blob}],notes:['JPEG uses a white background for transparent areas. If the file remains above target, reduce the maximum width and rerun.']});
  }finally{bitmap.close?.();}
}
export function engagement(v){
  const delivered=integer(v,'delivered'),opened=integer(v,'unique_opens'),clicked=integer(v,'unique_clicks');
  check(opened<=delivered&&clicked<=delivered,'Unique opens and clicks must each be at most delivered.');
  return modelResult([['Open rate',toRatio(opened,delivered)],['Click rate',toRatio(clicked,delivered)],['Click-to-open rate',toRatio(clicked,opened)]],{notes:['Use unique counts from the same send. Image prefetching and automatic scans can affect open and click data.']});
}
export function funnel(v){
  const values=['positive_replies','booked_meetings','held_meetings','sales'].map(k=>integer(v,k));
  check(values.every((x,i)=>i===0||x<=values[i-1]),'Each stage must include no more contacts than the previous stage for the same cohort.');
  const rows=['Positive replies','Booked meetings','Held meetings','Sales'].map((name,i)=>[name,values[i],i?toRatio(values[i],values[i-1]):'Starting count',i?values[i-1]-values[i]:'—']);
  return tabular([['Reply-to-sale conversion',toRatio(values[3],values[0])],['Sales',count(values[3])]],['Stage','Contacts','Conversion from prior stage','Contacts lost'],rows,'outreach-funnel.csv');
}
export function complaints(v){
  const delivered=integer(v,'delivered'),reported=integer(v,'complaints'),optOut=integer(v,'unsubscribes');
  check(reported<=delivered&&optOut<=delivered,'Complaints and unsubscribes must each be at most delivered.');
  return modelResult([['Complaint rate',toRatio(reported,delivered)],['Unsubscribe rate',toRatio(optOut,delivered)],['One event changes the rate by',delivered?showNumber(100/delivered)+' percentage points':'—']],{notes:['Use the same period and recipient scope for each count. A mailbox provider may use a different denominator.']});
}
export function listGrowth(v){
  const start=integer(v,'starting_contacts'),add=integer(v,'new_per_month'),opt=numeric(v,'opt_out_pct',0,100)/100,invalid=numeric(v,'invalid_pct',0,100)/100,months=integer(v,'months',1,60);
  check(opt+invalid<=1,'The total of the two monthly loss rates must be at most 100%.');
  const rows=[];let list=start;
  for(let i=1;i<=months;i++){
    const lost=Math.round(list*(opt+invalid));const end=list-lost+add;
    rows.push([i,list,add,lost,end]);list=end;
  }
  return tabular([['End of forecast',count(list)],['Net change',count(list-start)]],['Month','Starting contacts','Added','Lost','Ending contacts'],rows,'list-growth-forecast.csv',['The forecast applies both loss rates to the starting list each month, then adds new contacts. It uses constant assumptions for the forecast period.']);
}
function reportNumber(raw,label){
  const str=String(raw??'').trim();
  check(/^\d{1,10}$/.test(str)&&Number(str)<=1e9,`Enter whole counts for ${label}.`);return Number(str);
}
export function campaignReport(v){
  const input=spreadsheet(v.csv);
  const indices=['campaign','segment','sent','delivered','replies','meetings'].map(x=>column(input.columns,x));
  const groups=new Map();
  for(const r of input.rows){
    const [name,segment,...value]=indices.map(i=>r[i]);
    const nums=value.map((x,i)=>reportNumber(x,['sent','delivered','replies','meetings'][i]));
    check(nums.every((n,i)=>i===0||n<=nums[i-1]),'Each row must follow sent ≥ delivered ≥ replies ≥ meetings. Check which counts you included.');
    const id=JSON.stringify([name,segment]);const prev=groups.get(id)??[name,segment,0,0,0,0];
    nums.forEach((n,i)=>{prev[i+2]+=n;});groups.set(id,prev);
  }
  const rows=[...groups.values()].sort((a,b)=>b[2]-a[2]).map(x=>[...x,toRatio(x[4],x[3]),toRatio(x[5],x[3])]);
  return tabular([['Campaign/segment groups',count(rows.length)],['Total delivered',count(rows.reduce((sum,r)=>sum+r[3],0))]],['Campaign','Segment','Sent','Delivered','Replies','Meetings','Reply rate','Meeting rate'],rows,'campaign-comparison.csv',['Totals add the supplied rows. Use disjoint reporting periods or segments to avoid counting the same messages twice.']);
}
export async function campaignQr(v){
  const url=safeHttp(v.url).href;
  check(new TextEncoder().encode(url).length<=1600,'Use a campaign URL smaller than 1,600 bytes.');
  const {createQR}=await import('./toolbox-vendor-qr.js');
  let qr;
  try{qr=createQR(url,{errorCorrectionLevel:'M'});}
  catch{throw new InputError('This link is too long for a clear QR code at the selected correction level.');}
  const n=qr.modules.size,cell=8;
  const canvas=document.createElement('canvas');canvas.width=canvas.height=(n+8)*cell;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#000';
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(qr.modules.get(i,j))ctx.fillRect((j+4)*cell,(i+4)*cell,cell,cell);
  const png=await toBlob(canvas,'image/png');
  return modelResult([['QR code','Ready'],['Image size',`${canvas.width} × ${canvas.height}`]],{image:canvas.toDataURL('image/png'),downloads:[{name:'campaign-qr.png',type:'image/png',text:png}],notes:['This static code contains the destination URL directly. Verify it with a scanner before adding it to printed materials.']});
}
