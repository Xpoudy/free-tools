import {InputError,parseCSV,csvDownload,modelResult,requiredText,readNumber,showInteger,showPercent} from './common.js';

export function spreadsheet(value){
  const input=parseCSV(value);
  return {columns:input.columns,rows:input.records.map(x=>x.cells),records:input.records};
}
export function column(headers,name){
  const key=String(name??'').trim().toLowerCase();
  const pos=headers.findIndex(c=>c.toLowerCase()===key);
  if(pos<0)throw new InputError(key?`Column “${name}” was not found.`:'Enter a column name.');
  return pos;
}
export const numeric=(v,k,min=0,max=1e12,options={})=>readNumber(v,k,min,max,options);
export const integer=(v,k,min=0,max=1e12)=>readNumber(v,k,min,max,{integer:true});
export const check=(test,message)=>{if(!test)throw new InputError(message);};
export const count=showInteger;
export const label=(value,fallback='—')=>String(value??'').trim()||fallback;
export const file=(name,text,type='text/plain;charset=utf-8')=>({name,text,type});
export const lines=value=>String(value??'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
export const list=value=>String(value??'').split(/[\r\n,;]+/).map(x=>x.trim()).filter(Boolean);
export const key=value=>String(value??'').trim().toLowerCase();
export const toRatio=(part,whole)=>whole?showPercent(part/whole):'—';
export const dataRows=(columns,rows)=>({columns,rows:rows.slice(0,100),total:rows.length});
export const tabular=(metrics,columns,rows,name,notes=[])=>modelResult(metrics,{table:dataRows(columns,rows),downloads:name?[csvDownload(name,columns,rows)]:[],notes});
export const brief=(labelName,value,rest={})=>modelResult([[labelName,String(value)]],rest);
export function columnRows(value,name){
  const data=spreadsheet(value);
  return {data,index:column(data.columns,name)};
}
export function listInput(value,labelName='a list'){
  const items=list(requiredText(value,labelName));
  check(items.length>0,'Add at least one value.');
  check(items.length<=25000,'Use 25,000 values or fewer.');
  return items;
}
export function splitText(value,labelName='text',max=120000){
  return lines(requiredText(value,labelName,max));
}
export function jsonInput(value,name='JSON'){
  const raw=requiredText(value,name);
  try{return JSON.parse(raw);}catch{throw new InputError('Enter valid '+name+' and check any unclosed brackets or quotation marks.');}
}
export function downloadOnly(name,type,bytes){return {name,type,text:bytes};}
export function dateOnly(value,name='a date'){
  const raw=String(value??'');
  check(/^\d{4}-\d{2}-\d{2}$/.test(raw),'Enter '+name+' in YYYY-MM-DD format.');
  const date=new Date(raw+'T00:00:00Z');
  check(!isNaN(date)&&date.toISOString().slice(0,10)===raw,'Enter a valid calendar date.');
  return date;
}
export const iso=date=>date.toISOString().slice(0,10);
export const day=86400000;
export const htmlEscape=string=>String(string).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
