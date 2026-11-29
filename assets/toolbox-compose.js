import {InputError,modelResult,requiredText,showNumber} from './common.js';
import {brief,check,count,integer,file,htmlEscape,tabular} from './toolbox-data.js';

function template(value){
  const node=document.createElement('template');
  node.innerHTML=requiredText(value,'email HTML',400000);
  return node;
}
const safeEmail=value=>/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
export function safeHttp(raw){
  let url;
  try{url=new URL(String(raw));}catch{throw new InputError('Enter a complete HTTPS or HTTP URL.');}
  check(['https:','http:'].includes(url.protocol)&&!url.username&&!url.password,'Enter a web URL without embedded credentials.');
  return url;
}
function plain(root){
  const result=[];
  function read(node){
    if(node.nodeType===3){result.push(node.textContent.replace(/\s+/g,' '));return;}
    const name=node.localName;
    if(['script','style','head','object','iframe','template'].includes(name))return;
    if(name==='li')result.push('\n• ');
    if(name==='img'&&node.getAttribute('alt'))result.push('['+node.getAttribute('alt')+']');
    for(const child of node.childNodes)read(child);
    if(name==='a'){
      const href=node.getAttribute('href')??'';
      if(/^(https?:|mailto:)/i.test(href)&&node.textContent.trim()!==href)result.push(' ('+href+')');
    }
    if(['pre','p','tr','br','li','div','section','h1','h2','h3','ul','ol'].includes(name))result.push('\n');
    if(['td','th'].includes(name))result.push('  ');
  }
  read(root);
  return result.join('').split('\n').map(x=>x.trim()).join('\n').replace(/\n{3,}/g,'\n\n').trim();
}
export function htmlToText(v){
  const text=plain(template(v.html).content);
  check(text,'The HTML does not contain readable text.');
  return modelResult([['Characters',count(text.length)],['Lines',count(text.split('\n').length)]],{text,downloads:[file('email.txt',text+'\n')]});
}
function cleanPreview(raw){
  const node=template(raw);
  for(const el of node.content.querySelectorAll('script,iframe,frame,object,embed,link,meta,base,style,form,input,button,select,textarea,svg,math,video,audio,picture,source'))el.remove();
  for(const el of node.content.querySelectorAll('*')){
    if(el.localName==='img'){
      const alt=el.getAttribute('alt');
      const replacement=document.createElement('span');
      replacement.textContent=alt?'['+alt+']':'[Image]';
      el.replaceWith(replacement);
      continue;
    }
    for(const attr of [...el.attributes]){
      const safe=/^(?:align|bgcolor|border|cellpadding|cellspacing|class|colspan|dir|height|lang|role|rowspan|style|title|valign|width)$/i.test(attr.name);
      if(!safe||(attr.name==='style'&&/url\s*\(|@import|expression|behavior|\\/i.test(attr.value)))el.removeAttribute(attr.name);
    }
  }
  return node.innerHTML;
}
export function htmlPreview(v){
  const width=integer(v,'width',240,1000);
  const html=cleanPreview(v.html);
  const theme=v.theme==='dark'?'dark':'light';
  return modelResult([['Preview width',width+' px'],['Theme',theme]],{preview:{html,width,theme},notes:['This is a sandboxed browser preview. Remote images are replaced with their labels and links are inert. It is not a screenshot from Gmail or Outlook.']});
}
export function subjectPreview(v){
  const subject=requiredText(v.subject,'a subject line',250),sender=String(v.sender??'').trim()||'Sender',pre=String(v.preheader??'').trim().slice(0,250);
  const chars=Array.from(subject);
  return modelResult([['Subject characters',count(chars.length)],['Preheader characters',count(Array.from(pre).length)]],{inboxes:[{sender,subject,pre,kind:'Narrow inbox'},{sender,subject,pre,kind:'Wide inbox'}],notes:['Actual truncation depends on the client, font, and display. Use both previews to check that the start of the subject makes sense.']});
}
export function signature(v){
  const name=requiredText(v.name,'your name',140).trim();
  const email=requiredText(v.email,'your email',254).trim();
  check(safeEmail(email),'Enter a complete email address.');
  const line=[v.role,v.company].filter(Boolean).map(x=>String(x).trim()).join(' · ');
  const url=v.website?safeHttp(v.website).href:'';
  const text=[name,line,email,v.phone,url].filter(Boolean).join('\n');
  const html=['<table role="presentation" style="font-family:Arial,sans-serif;color:#232b39">','<tr><td style="padding:4px 0"><strong>'+htmlEscape(name)+'</strong></td></tr>',line?'<tr><td>'+htmlEscape(line)+'</td></tr>':'','<tr><td><a href="mailto:'+htmlEscape(email)+'">'+htmlEscape(email)+'</a></td></tr>',v.phone?'<tr><td>'+htmlEscape(v.phone)+'</td></tr>':'',url?'<tr><td><a href="'+htmlEscape(url)+'">Website or booking page</a></td></tr>':'','</table>'].join('\n');
  return modelResult([['Name',name],['Formats','HTML and text']],{preview:{html:cleanPreview(html),width:540,theme:'light'},text:html,downloads:[file('email-signature.html',html,'text/html;charset=utf-8'),file('email-signature.txt',text+'\n')],notes:['Import the HTML using your mail client’s supported signature workflow. You can use the text version for plain-text replies.']});
}
export function attachments(v){
  const mb=Number(v.attachment_mb),limit=Number(v.limit_mb);
  check(v.attachment_mb!==''&&v.limit_mb!==''&&Number.isFinite(mb)&&mb>=0&&mb<=10000&&Number.isFinite(limit)&&limit>0&&limit<=10000,'Use valid attachment and message size values in MB.');
  const source=Math.round(mb*1000000);
  const base64=Math.ceil(source/3)*4;
  const total=base64+Math.ceil(base64/76)*2+4096;
  return modelResult([['Estimated message',showNumber(total/1e6)+' MB'],['Remaining room',showNumber(limit-total/1e6)+' MB'],['Assessment',total<=limit*1e6?'Within this limit':'Over this limit']],{notes:['The estimate uses decimal MB, Base64 wrapping, and 4 KB for ordinary body and MIME overhead. Large bodies or many attachment parts can add more.']});
}
function mimeLeaf(raw,depth=0){
  check(depth<10,'The message contains too many nested MIME levels.');
  const source=raw.replace(/\r\n/g,'\n');
  const offset=source.indexOf('\n\n');
  check(offset>=0,'Open a complete .eml file with a blank line after the headers.');
  const body=source.slice(offset+2);
  const head=new Map();
  for(const line of source.slice(0,offset).replace(/\n[ \t]+/g,' ').split('\n')){
    const i=line.indexOf(':');if(i>0)head.set(line.slice(0,i).toLowerCase(),line.slice(i+1).trim());
  }
  const type=head.get('content-type')??'text/plain; charset=utf-8';
  const boundary=/;\s*boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(type);
  if(/^multipart\//i.test(type)&&boundary){
    const mark='--'+(boundary[1]??boundary[2]);
    const parts=[];
    let part;
    for(const line of body.split('\n')){
      if(line.trimEnd()===mark||line.trimEnd()===mark+'--'){
        if(part)parts.push(part.join('\n'));
        if(line.trimEnd().endsWith('--'))break;
        part=[];
      }else if(part)part.push(line);
      if(parts.length>80)throw new InputError('The message has too many MIME parts.');
    }
    return {head,parts:parts.flatMap(child=>mimeLeaf(child,depth+1).parts)};
  }
  const charset=/charset\s*=\s*"?([^";\s]+)/i.exec(type)?.[1]??'utf-8';
  const enc=(head.get('content-transfer-encoding')??'').toLowerCase();
  const name=/(?:filename|name)\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec((head.get('content-disposition')??'')+'; '+type);
  let decoded=body;
  let byteCount=new TextEncoder().encode(body).length;
  try{
    if(enc==='base64'||enc==='quoted-printable'){
      const bytes=enc==='base64'?Uint8Array.from(atob(body.replace(/\s/g,'')),x=>x.charCodeAt(0)):Uint8Array.from(body.replace(/=\n/g,'').replace(/=([0-9a-f]{2})/gi,(_,x)=>String.fromCharCode(parseInt(x,16))),x=>x.charCodeAt(0));
      byteCount=bytes.length;
      decoded=/^text\//i.test(type)?new TextDecoder(charset).decode(bytes):'';
    }
  }catch{decoded='[Could not decode this MIME part]';}
  const kind=type.split(';')[0].toLowerCase();
  return {head,parts:[{kind,name:name?.[1]??name?.[2]??'',bytes:byteCount,decoded}]};
}
export function emlViewer(v){
  const {head,parts}=mimeLeaf(requiredText(v.message,'an email message',3e6));
  const readable=parts.filter(x=>x.kind==='text/plain'||x.kind==='text/html').map(x=>[x.name||x.kind,x.kind==='text/html'&&x.decoded?plain(template(x.decoded).content):x.decoded]);
  return modelResult([['From',head.get('from')??'—'],['Subject',head.get('subject')??'—'],['MIME parts',count(parts.length)]],{table:{columns:['Part','Filename','Bytes'],rows:parts.map(x=>[x.kind,x.name||'—',x.bytes])},blocks:readable,notes:['Binary attachments are listed without being executed or opened. HTML is shown as readable text.']});
}
export function compatibility(v){
  const markup=requiredText(v.html,'email HTML',300000);
  const rules=[[/display\s*:\s*grid\b/i,'CSS grid','Review a table or simple block fallback.'],[/display\s*:\s*flex\b/i,'Flexbox','Some clients use older renderers. Verify the layout with a fallback.'],[/position\s*:\s*(fixed|sticky)/i,'Fixed or sticky position','Use normal document flow for essential content.'],[/@font-face/i,'Web fonts','Include a readable system font fallback.'],[/background-image\s*:/i,'Background images','Set a solid background color and ensure text is readable without the image.'],[/<video\b/i,'Embedded video','Include an image or link fallback.'],[/<form\b/i,'Embedded form','Provide a normal link to the form.']];
  return tabular([['Features to review',count(rules.filter(x=>x[0].test(markup)).length)]],['Feature','Fallback to consider'],rules.filter(x=>x[0].test(markup)).map(x=>x.slice(1)),null,['These static rules point out features to test. They do not reproduce a particular version of an email client.']);
}
function rgb(value){
  if(!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value))return null;
  let digits=value.slice(1);
  if(digits.length===3)digits=digits.split('').map(c=>c+c).join('');
  return digits.match(/../g).map(n=>{const x=parseInt(n,16)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});
}
export function accessibility(v){
  const contents=template(v.html).content;
  const issues=[];
  const images=[...contents.querySelectorAll('img')];
  const missing=images.filter(el=>!el.hasAttribute('alt')).length;
  if(missing)issues.push(['Image alternatives',missing+' images have no alt attribute']);
  const links=[...contents.querySelectorAll('a[href]')];
  const unclear=links.filter(el=>/^(?:click here|here|more|read more|learn more)?$/i.test(el.textContent.trim()||el.querySelector('img[alt]')?.getAttribute('alt')||'')).length;
  if(unclear)issues.push(['Link text',unclear+' links have empty or ambiguous labels']);
  const headings=[...contents.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(el=>+el.localName.slice(1));
  if(headings.some((x,i)=>i>0&&x>headings[i-1]+1))issues.push(['Headings','A heading level was skipped']);
  const fg=rgb(v.foreground??''), bg=rgb(v.background??'');
  check((!v.foreground&&!v.background)||(fg&&bg),'Enter both contrast colors as hex values such as #1a1a1a and #ffffff.');
  let ratio='Not supplied';
  if(fg&&bg){const lum=xs=>xs[0]*.2126+xs[1]*.7152+xs[2]*.0722;const a=lum(fg),b=lum(bg);const r=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);ratio=showNumber(r)+':1';if(r<4.5)issues.push(['Text contrast','Below 4.5:1 for normal text']);}
  return tabular([['Checks to review',count(issues.length)],['Supplied color contrast',ratio]],['Area','Finding'],issues,null,['The contrast value applies only to the two colors you entered. Review the rendered message and reading order separately.']);
}
export function cssInline(v){
  const node=template(v.html);
  const styleNodes=[...node.content.querySelectorAll('style')];
  const css=styleNodes.map(el=>el.textContent).join('\n')+'\n'+String(v.css??'');
  check(css.length<=140000,'Use less than 140 KB of CSS.');
  check(globalThis.CSSStyleSheet,'This browser cannot parse CSS stylesheets. Try a current browser.');
  const sheet=new CSSStyleSheet();
  sheet.replaceSync(css);
  const preserved=[];
  let rules=0;
  const set=new Map();
  for(const rule of sheet.cssRules){
    if(rule.type!==1){preserved.push(rule.cssText);continue;}
    if(!/^[A-Za-z0-9_.#*\-\s>,+~]+$/.test(rule.selectorText)){preserved.push(rule.cssText);continue;}
    const spec=rule.selectorText.match(/#/g)?.length*10000||0;
    const score=spec+(rule.selectorText.match(/\./g)?.length??0)*100+rule.selectorText.split(/\s+/).length;
    try{
      for(const el of node.content.querySelectorAll(rule.selectorText)){
        for(const name of rule.style){
          const item=set.get(el)??new Map();set.set(el,item);
          const prior=item.get(name);
          const priority=rule.style.getPropertyPriority(name);
          const rank=score+(priority?1000000:0);
          if(!prior||rank>=prior.rank)item.set(name,{value:rule.style.getPropertyValue(name),priority,rank});
        }
      }
      rules++;
    }catch{preserved.push(rule.cssText);}
  }
  for(const [el,properties] of set){
    for(const [prop,x] of properties){if(!el.style.getPropertyValue(prop)||(x.priority&&!el.style.getPropertyPriority(prop)))el.style.setProperty(prop,x.value,x.priority);}
  }
  for(const node of styleNodes)node.remove();
  const html=(preserved.length?'<style>\n'+preserved.join('\n').replace(/<\/style/gi,'<\\/style')+'\n</style>\n':'')+node.innerHTML;
  return modelResult([['Inline rules applied',count(rules)],['Rules left in a stylesheet',count(preserved.length)]],{text:html,downloads:[file('email-inline.html',html,'text/html;charset=utf-8')],notes:['Simple selectors are supported. Conditional rules remain in the stylesheet. Inspect the output when several selectors or inline declarations affect the same property.']});
}
export function textCompare(v){
  const split=x=>requiredText(x,'both draft versions',60000).replace(/\r\n/g,'\n').split('\n');
  const a=split(v.before), b=split(v.after);
  check(a.length<=800&&b.length<=800,'Compare up to 800 lines per draft.');
  const width=b.length+1;
  const dp=new Uint16Array((a.length+1)*width);
  for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)dp[i*width+j]=a[i]===b[j]?dp[(i+1)*width+j+1]+1:Math.max(dp[(i+1)*width+j],dp[i*width+j+1]);
  let i=0,j=0;
  const rows=[];
  while(i<a.length||j<b.length){
    if(i<a.length&&j<b.length&&a[i]===b[j]){i++;j++;}
    else if(j<b.length&&(i===a.length||dp[i*width+j+1]>dp[(i+1)*width+j]))rows.push(['Added',j+1,b[j++]]);
    else rows.push(['Removed',i+1,a[i++]]);
  }
  return tabular([['Removed lines',count(rows.filter(x=>x[0]==='Removed').length)],['Added lines',count(rows.filter(x=>x[0]==='Added').length)]],['Change','Line number','Text'],rows,'email-draft-diff.csv');
}
