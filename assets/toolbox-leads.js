import {modelResult,requiredText,emailFormat,csvDownload,asciiDomain} from './common.js';
import {column,spreadsheet,tabular,check,count,list,key,file,columnRows} from './toolbox-data.js';
import {parsePhoneNumberFromString,getDomain} from './toolbox-vendor-data.js';
import {disposableDomains} from './toolbox-disposable.js';
const nameForm=x=>String(x??'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
export function extractor(v){
  const text=requiredText(v.source,'text containing email addresses');
  const hits=text.match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}.-]+\.[\p{L}\p{N}-]{2,63}/giu)??[];
  check(hits.length<=50000,'Use 50,000 candidate addresses or fewer.');
  const unique=new Map();
  let valid=0;
  for(const raw of hits){const verdict=emailFormat(raw);if(verdict.status==='Format looks valid'){valid++;if(!unique.has(verdict.key))unique.set(verdict.key,raw);}}
  return tabular([['Unique addresses',count(unique.size)],['Repeat occurrences',count(valid-unique.size)]],['Email address'],[...unique.values()].map(x=>[x]),'extracted-emails.csv',['The first matching spelling is kept. The result only confirms that the address appears in the supplied text and looks syntactically valid.']);
}
export function permutator(v){
  const first=nameForm(v.first),last=nameForm(v.last),domain=asciiDomain(v.domain);
  check(first&&last&&first.length+last.length<=55,'Enter a first and last name with usable Latin letters.');
  check(domain,'Enter a valid company domain.');
  const forms=[[first,'first'],[first+'.'+last,'first.last'],[first+last,'firstlast'],[first[0]+last,'flast'],[first+'_'+last,'first_last'],[first+'-'+last,'first-last'],[last+'.'+first,'last.first'],[last+first[0],'lastf'],[first+last[0],'firstl'],[last,'last']];
  const unique=new Map();for(const [suggestion,pattern] of forms)if(!unique.has(suggestion))unique.set(suggestion,pattern);
  const rows=[...unique].map(([suggestion,pattern])=>[suggestion+'@'+domain,pattern,'Unverified']);
  return tabular([['Possible addresses',count(rows.length)]],['Address','Pattern','Verification'],rows,'address-patterns.csv',['A pattern is a guess. Verify the address through an appropriate source before relying on it.']);
}
const knownTypo=new Map([['gmial.com','gmail.com'],['gmal.com','gmail.com'],['gmai.com','gmail.com'],['gmail.con','gmail.com'],['hotmial.com','hotmail.com'],['outlok.com','outlook.com'],['yaho.com','yahoo.com'],['yahoo.con','yahoo.com'],['outlook.con','outlook.com'],['gamil.com','gmail.com']]);
export function domainTypos(v){
  const {data,index}=columnRows(v.csv,v.email_column);
  const extra=new Map();
  for(const item of list(v.rules)){
    const [from,to,...unused]=item.split('=');
    const a=asciiDomain(from),b=asciiDomain(to);
    check(a&&b&&!unused.length,'Write custom rules as old-domain=new-domain.');extra.set(a,b);
  }
  const rows=[];
  for(const values of data.rows){const input=values[index].trim();const at=input.lastIndexOf('@');if(at<1)continue;const domain=key(input.slice(at+1));const replacement=extra.get(domain)??knownTypo.get(domain);if(replacement&&replacement!==domain)rows.push([input,input.slice(0,at+1)+replacement,'Review']);}
  return tabular([['Rows inspected',count(data.rows.length)],['Suggestions',count(rows.length)]],['Supplied email','Suggested address','Decision'],rows,'review-address-corrections.csv',['Review the suggestions. The input file is never modified.']);
}
export function disposable(v){
  const raw=list(requiredText(v.addresses,'email addresses or domains'));
  check(raw.length<=25000,'Enter at most 25,000 addresses or domains.');
  const checked=raw.map(input=>{
    const domain=asciiDomain(input.split('@').at(-1));
    return [input,domain??'—',domain?(disposableDomains.includes(domain)?'Listed as disposable':'Not found in bundled list'):'Invalid domain'];
  });
  return tabular([['Inputs',count(checked.length)],['Listed',count(checked.filter(r=>r[2]==='Listed as disposable').length)]],['Input','Domain','Result'],checked,'disposable-domain-check.csv',['The bundled list is a snapshot. An unfamiliar domain can still be a disposable service. Legitimate alias services may be handled separately.']);
}
const roles=new Set(['admin','abuse','billing','careers','contact','help','hello','hr','info','jobs','legal','marketing','noreply','no-reply','office','partners','postmaster','press','privacy','sales','security','support','team','webmaster']);
export function roleAddresses(v){
  const {data,index}=columnRows(v.csv,v.email_column);
  const custom=list(v.extra).map(key);
  const targets=new Set([...roles,...custom]);
  const rows=data.rows.map(row=>{const value=row[index].trim();const at=value.lastIndexOf('@');const local=key(value.slice(0,at)).split('+')[0];return [...row,at<1?'Review address':targets.has(local)?'Role address':'Not flagged'];});
  return tabular([['Rows',count(rows.length)],['Role addresses',count(rows.filter(x=>x.at(-1)==='Role address').length)]],[...data.columns,'Role check'],rows,'review-role-addresses.csv',['A role mailbox can be appropriate for some contacts. Label these addresses for review rather than deleting them automatically.']);
}
export function segments(v){
  const {columns,rows}=spreadsheet(v.csv);
  const index=column(columns,v.segment_column), filter=v.filter_column?column(columns,v.filter_column):-1;
  const groups=new Map();
  const selected=rows.filter(r=>filter<0||key(r[filter]).includes(key(v.filter_value)));
  for(const row of selected){const group=row[index].trim()||'Unspecified';const prev=groups.get(key(group))??{name:group,rows:[]};prev.rows.push([...row,prev.name]);groups.set(key(group),prev);}
  check(groups.size<=2500,'Choose a column with no more than 2,500 values.');
  const top=[...groups.values()].sort((a,b)=>b.rows.length-a.rows.length);
  const downloads=[csvDownload('all-segmented-leads.csv',[...columns,'Segment'],top.flatMap(x=>x.rows))];
  if(top.length<=25)for(const [i,item] of top.entries())downloads.push(csvDownload('segment-'+(i+1)+'.csv',[...columns,'Segment'],item.rows));
  const summary=top.map((x,i)=>[x.name,x.rows.length,top.length<=25?'segment-'+(i+1)+'.csv':'Combined export']);
  return modelResult([['Matching contacts',count(selected.length)],['Segments',count(top.length)]],{table:{columns:['Segment','Contacts','Download'],rows:summary.slice(0,100),total:summary.length},downloads});
}
const families=[[/sales|business development|account executive|revenue/i,'Sales and growth'],[/marketing|demand gen|brand|communications/i,'Marketing'],[/engineer|developer|technical|software|devops|\bcto\b/i,'Engineering'],[/human resources|talent|\bpeople\b|\bhr\b/i,'People'],[/finance|accountant|\bcfo\b/i,'Finance'],[/support|success|service/i,'Customer operations'],[/product|design/i,'Product and design'],[/operations|chief operating|\bcoo\b/i,'Operations']];
function titleInfo(input){
  const text=String(input??'').trim();
  if(!text)return ['Unspecified','Unspecified'];
  const family=families.find(x=>x[0].test(text))?.[1]??'Review';
  const seniority=/\b(?:chief|ceo|cfo|cto|coo|owner|founder)\b/i.test(text)?'Executive':/\b(?:vp|vice president|director|head)\b/i.test(text)?'Leadership':/\b(?:manager|supervisor)\b/i.test(text)?'Manager':/\b(?:senior|sr\.?|lead|principal)\b/i.test(text)?'Senior':/\b(?:junior|jr\.?|assistant|intern)\b/i.test(text)?'Entry / assistant':'Unspecified';
  return [family,seniority];
}
export function titles(v){
  const {data,index}=columnRows(v.csv,v.title_column);
  const rows=data.rows.map(r=>[...r,...titleInfo(r[index])]);
  return tabular([['Titles reviewed',count(rows.length)],['Unclassified roles',count(rows.filter(r=>r.at(-2)==='Review').length)]],[...data.columns,'Role family','Seniority'],rows,'normalized-job-titles.csv',['The tool uses rules, not enrichment or individual profiles. Review ambiguous and multilingual titles before using the labels.']);
}
export function phoneFormat(v){
  const numbers=requiredText(v.phones,'phone numbers').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  check(numbers.length<=25000,'Use up to 25,000 phone numbers.');
  const country=String(v.country??'').toUpperCase().trim();
  check(!country||/^[A-Z]{2}$/.test(country),'Enter a two-letter country code such as US, GB, or MY.');
  const rows=numbers.map(input=>{
    const parsed=parsePhoneNumberFromString(input,{defaultCountry:country||undefined,extract:false});
    return [input,parsed?.number??'',parsed?.ext??'',parsed?.country??'',parsed?.isValid()?'Fits numbering plan':'Review number'];
  });
  return tabular([['Numbers',count(rows.length)],['Need review',count(rows.filter(x=>x[4]!=='Fits numbering plan').length)]],['Input','E.164','Extension','Country','Status'],rows,'formatted-phones.csv',['Numbers are checked against public numbering-plan rules. No call or identity verification is performed.']);
}
function siteDomain(value){
  const raw=String(value??'').trim();
  if(!raw||/\s/.test(raw))return null;
  try{const url=new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)?raw:'https://'+raw);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null;return getDomain(url.hostname,{allowPrivateDomains:true});}catch{return null;}
}
export function domains(v){
  const {data,index}=columnRows(v.csv,v.url_column);
  const rows=data.rows.map(r=>[...r,siteDomain(r[index])??'']);
  return tabular([['Rows processed',count(rows.length)],['Domains extracted',count(rows.filter(r=>r.at(-1)).length)]],[...data.columns,'Company domain'],rows,'company-domains.csv',['Hostname processing uses a public suffix snapshot. No website is visited.']);
}
const accountKey=value=>String(value??'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/\b(?:inc|corp|ltd|llc|gmbh|limited|plc|company|co)\b/g,'').replace(/[^a-z0-9]/g,'');
export function accounts(v){
  const left=spreadsheet(v.leads),right=spreadsheet(v.accounts);
  const ln=column(left.columns,v.lead_name),rn=column(right.columns,v.account_name);
  const ld=v.lead_domain?column(left.columns,v.lead_domain):-1,rd=v.account_domain?column(right.columns,v.account_domain):-1;
  const lookupName=new Map(),lookupDomain=new Map();
  const add=(map,k,i)=>{if(k)map.set(k,[...(map.get(k)??[]),i]);};
  for(const [i,r] of right.rows.entries()){add(lookupName,accountKey(r[rn]),i);if(rd>=0)add(lookupDomain,siteDomain(r[rd]),i);}
  const rows=left.rows.map(r=>{
    const matched=ld>=0?lookupDomain.get(siteDomain(r[ld])):null;
    const name=lookupName.get(accountKey(r[ln]));
    const candidates=matched?.length?matched:name??[];
    return [...r,candidates.length===1?right.rows[candidates[0]][rn]:'',candidates.length>1?'Ambiguous match':candidates.length?matched?.length?'Domain match':'Normalized name match':'No match'];
  });
  return tabular([['Leads',count(rows.length)],['Single matches',count(rows.filter(x=>x.at(-2)).length)]],[...left.columns,'Suggested account','Match reason'],rows,'lead-account-matches.csv',['The matcher uses canonical domains first and normalized names second. Review ambiguous and name-only matches.']);
}
const escapeCard=value=>String(value??'').replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/([,;])/g,'\\$1');
function foldCard(line){
  const utf8=new TextEncoder();let part='',size=0;const out=[];
  for(const char of line){const n=utf8.encode(char).length;if(size+n>75){out.push(part);part=' ';size=1;}part+=char;size+=n;}
  out.push(part);return out.join('\r\n');
}
export function vcard(v){
  const {columns,rows}=spreadsheet(v.csv);
  const map=[v.name_column,v.email_column,v.phone_column,v.company_column].map(x=>x?column(columns,x):-1);
  check(map[0]>=0,'Map a name column.');
  const names=rows.filter(x=>String(x[map[0]]??'').trim());
  const cards=names.map(r=>{
    const [name,email,tel,org]=map.map(i=>i<0?'':escapeCard(r[i]));
    return ['BEGIN:VCARD','VERSION:3.0','N:'+name+';;;;','FN:'+name,email?'EMAIL:'+email:'',tel?'TEL:'+tel:'',org?'ORG:'+org:'','END:VCARD'].filter(Boolean).map(foldCard).join('\r\n');
  });
  return modelResult([['Cards generated',count(cards.length)],['Rows without names',count(rows.length-cards.length)]],{downloads:[file('contacts.vcf',cards.join('\r\n')+'\r\n','text/vcard;charset=utf-8')]});
}
