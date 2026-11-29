import {InputError,modelResult,requiredText,parseCSV,csvDownload,toCSV} from './common.js';
import {column,spreadsheet,tabular,brief,check,count,file,downloadOnly,htmlEscape,jsonInput,key,integer,list} from './toolbox-data.js';
const csv=(name,headers,rows)=>csvDownload(name,headers,rows);
const normalize=s=>String(s??'').trim();
export function csvSplit(v){
  const {columns,rows}=spreadsheet(v.csv);
  const size=integer(v,'rows_per_file',1,25000);
  const pieces=Math.ceil(rows.length/size);
  check(rows.length>0&&pieces<=100,'Use a batch size that creates between 1 and 100 files.');
  const summaries=[];
  const downloads=[];
  for(let i=0;i<rows.length;i+=size){
    const name=`lead-batch-${downloads.length+1}.csv`;
    const slice=rows.slice(i,i+size);
    summaries.push([name,i+1,i+slice.length]);
    downloads.push(csv(name,columns,slice));
  }
  return modelResult([['Rows',count(rows.length)],['Files',count(pieces)]],{table:{columns:['File','First data row','Last data row'],rows:summaries},downloads,notes:['Every batch repeats the original headers.']});
}
export async function csvMerge(v,{files={}}={}){
  const uploads=files.uploads??[];
  check(uploads.length<=12&&uploads.reduce((a,f)=>a+f.size,0)<=8e6,'Open up to 12 CSV files with a combined size of 8 MB.');
  const supplied=[v.first,v.second,...await Promise.all(uploads.map(f=>f.text()))].filter(x=>String(x??'').trim());
  check(supplied.length>=2,'Supply at least two CSV files or pasted exports.');
  const inputs=supplied.map(spreadsheet);
  const columns=[];
  const seen=new Map();
  for(const input of inputs)for(const c of input.columns){if(!seen.has(key(c))){seen.set(key(c),columns.length);columns.push(c);}}
  check(columns.length<=200&&inputs.reduce((a,x)=>a+x.rows.length,0)<=25000,'Keep the merged file to 25,000 rows and 200 columns or fewer.');
  const rows=inputs.flatMap(input=>{
    const positions=input.columns.map(c=>seen.get(key(c)));
    return input.rows.map(raw=>{
      const row=Array(columns.length).fill('');
      raw.forEach((cell,i)=>{row[positions[i]]=cell;});
      return row;
    });
  });
  return tabular([['Files combined',count(inputs.length)],['Rows',count(rows.length)]],columns,rows,'merged-leads.csv',['Header casing is ignored when matching columns. Empty fields are preserved.']);
}
export function csvEdit(v){
  const {columns,rows}=spreadsheet(v.csv);
  const filter=key(v.filter);
  const index=v.filter_column?column(columns,v.filter_column):-1;
  const sort=v.sort_column?column(columns,v.sort_column):-1;
  let report=rows.filter(row=>!filter||(index===-1?row.some(cell=>key(cell).includes(filter)):key(row[index]).includes(filter)));
  let changed=0;
  if(v.find){
    const selected=column(columns,v.edit_column);
    const find=String(v.find);
    report=report.map(row=>{const copy=[...row];const next=copy[selected].replaceAll(find,String(v.replacement??''));if(next!==copy[selected])changed++;copy[selected]=next;return copy;});
  }
  if(sort!==-1)report=[...report].sort((a,b)=>a[sort].localeCompare(b[sort],undefined,{numeric:true,sensitivity:'base'}));
  return tabular([['Matching rows',count(report.length)],['Rows edited',count(changed)]],columns,report,'edited-leads.csv',['The download contains the filtered, edited result. The supplied file is unchanged.']);
}
export function csvJoin(v){
  const a=spreadsheet(v.primary),b=spreadsheet(v.lookup);
  const ai=column(a.columns,v.primary_key),bi=column(b.columns,v.lookup_key);
  const selected=list(v.columns);
  const indices=selected.length?selected.map(name=>column(b.columns,name)):b.columns.map((_,i)=>i).filter(i=>i!==bi);
  const data=new Map();
  const duplicates=new Set();
  for(const row of b.rows){const k=key(row[bi]);if(!k)continue;if(data.has(k))duplicates.add(k);else data.set(k,row);}
  const headers=[...a.columns,'Join status',...indices.map(i=>'Lookup '+b.columns[i])];
  let matches=0;
  const rows=a.rows.map(row=>{
    const k=key(row[ai]); const hit=data.get(k);
    const ok=hit&&!duplicates.has(k);
    if(ok)matches++;
    return [...row,duplicates.has(k)?'Ambiguous lookup key':ok?'Matched':k?'No match':'Blank key',...indices.map(i=>ok?hit[i]:'')];
  });
  return tabular([['Matches',count(matches)],['Ambiguous lookup keys',count(duplicates.size)]],headers,rows,'joined-leads.csv',['The primary rows remain in their original order. Repeated lookup keys are marked ambiguous rather than guessed.']);
}
function jsonCell(value){return value===null||value===undefined?'':typeof value==='object'?JSON.stringify(value):String(value);}
export function jsonCsv(v){
  if(v.mode==='csv-to-json'){
    const data=spreadsheet(v.input);
    const result=data.rows.map(r=>Object.fromEntries(data.columns.map((k,i)=>[k,r[i]])));
    const text=JSON.stringify(result,null,2);
    return modelResult([['JSON records',count(result.length)]],{text:text.slice(0,20000),downloads:[file('records.json',text,'application/json')],notes:['Values are preserved as strings. The download includes the full result.']});
  }
  const objects=jsonInput(v.input);
  check(Array.isArray(objects)&&objects.length>0&&objects.length<=25000&&objects.every(x=>x&&typeof x==='object'&&!Array.isArray(x)),'Use a JSON array of 1 to 25,000 objects.');
  const flattened=objects.map(root=>{
    const fields=new Map();
    function go(obj,prefix,depth){
      for(const [name,value] of Object.entries(obj)){
        const path=prefix?prefix+'.'+name:name;
        if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length&&depth<8)go(value,path,depth+1);
        else{check(!fields.has(path),'Nested keys conflict with a dotted key. Rename one of them.');fields.set(path,jsonCell(value));}
      }
    }
    go(root,'',0);
    return fields;
  });
  const headers=[...new Set(flattened.flatMap(x=>[...x.keys()]))];
  check(headers.length>0&&headers.length<=200,'Use 1 to 200 output columns.');
  return tabular([['Rows converted',count(flattened.length)],['Columns',count(headers.length)]],headers,flattened.map(m=>headers.map(h=>m.get(h)??'')),'records.csv');
}
export async function delimiter(v,{files={}}={}){
  let source=v.csv;
  const upload=files.upload?.[0];
  const encoding=v.encoding??'utf-8';
  check(['utf-8','utf-16le','utf-16be','windows-1252'].includes(encoding),'Choose a supported encoding.');
  if(upload){
    check(upload.size<=4e6,'Open a file smaller than 4 MB.');
    try{source=new TextDecoder(encoding,{fatal:true}).decode(await upload.arrayBuffer());}
    catch{throw new InputError('That file does not match the selected encoding. Try a different encoding.');}
  }
  const {columns,rows}=spreadsheet(source);
  const separators={comma:',',tab:'\t',semicolon:';'};
  const sep=separators[v.separator];
  check(sep,'Choose an output delimiter.');
  const data=sep===','?toCSV(columns,rows):[columns,...rows].map(row=>row.map(cell=>{
    // Apply the same spreadsheet formula handling as CSV export without its quoting.
    const formatted=toCSV([cell],[]).slice(0,-2);
    const raw=formatted.startsWith('"')?formatted.slice(1,-1).replaceAll('""','"'):formatted;
    return raw.includes(sep)||/["\r\n]/.test(raw)?'"'+raw.replaceAll('"','""')+'"':raw;
  }).join(sep)).join('\r\n')+'\r\n';
  return modelResult([['Rows converted',count(rows.length)],['Output','UTF-8 with '+v.separator]],{table:{columns,rows:rows.slice(0,30),total:rows.length},downloads:[file(v.separator==='tab'?'converted.tsv':'converted.csv',data)]});
}
const schemas={hubspot:['Email','First Name','Last Name','Company Name','Website URL','Phone Number','Job Title'],salesforce:['Email','FirstName','LastName','Company','Website','Phone','Title']};
export function crmImport(v){
  const {columns,rows}=spreadsheet(v.csv);
  const headers=schemas[v.destination];
  check(headers,'Choose a CRM profile.');
  const mapping=[v.email,v.first_name,v.last_name,v.company,v.website,v.phone,v.title].map(x=>x?column(columns,x):-1);
  check(mapping[0]>=0,'Map the email column before exporting.');
  const records=rows.map(r=>mapping.map(i=>i<0?'':r[i]));
  const keep=r=>r[0].trim()&&(v.destination!=='salesforce'||(r[2].trim()&&r[3].trim()));
  const accepted=records.filter(keep);
  return tabular([['Ready to import',count(accepted.length)],['Missing required fields',count(records.length-accepted.length)]],headers,accepted,v.destination+'-contact-import.csv',['Salesforce uses a lead-oriented field set. Check a small import against your CRM’s custom fields and required mappings.']);
}
const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
function excelColumn(i){let name='';for(i++;i;i=Math.floor((i-1)/26))name=String.fromCharCode(65+(i-1)%26)+name;return name;}
function workbook(columns,rows,zipSync){
  const encode=new TextEncoder();
  const data=[columns,...rows].map((row,i)=>`<row r="${i+1}">${row.map((value,j)=>`<c r="${excelColumn(j)}${i+1}" t="inlineStr"><is><t xml:space="preserve">${htmlEscape(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')}</t></is></c>`).join('')}</row>`).join('');
  const entries={
    '[Content_Types].xml':`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    '_rels/.rels':`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="Contacts" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml':`<worksheet xmlns="${ns}"><sheetData>${data}</sheetData></worksheet>`
  };
  return zipSync(Object.fromEntries(Object.entries(entries).map(([n,x])=>[n,encode.encode(xml+x)])));
}
function readXml(raw){
  check(raw,'The workbook is missing a required XML file.');
  const text=new TextDecoder().decode(raw);
  check(!/<!DOCTYPE|<!ENTITY/i.test(text),'Workbook XML contains an unsupported declaration.');
  const doc=new DOMParser().parseFromString(text,'application/xml');
  check(!doc.querySelector('parsererror'),'The workbook includes invalid XML.');return doc;
}
export async function excelCsv(v,{files={}}={}){
  const {zipSync,unzipSync}=await import('./toolbox-vendor-data.js');
  const upload=files.workbook?.[0];
  if(!upload){
    const {columns,rows}=spreadsheet(v.csv);
    check(columns.length*Math.max(rows.length,1)<=150000,'Use up to 150,000 cells for the Excel export.');
    const bytes=workbook(columns,rows,zipSync);
    return modelResult([['Rows exported',count(rows.length)],['Workbook','Contacts.xlsx']],{downloads:[downloadOnly('Contacts.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',bytes)],notes:['All cells are written as text to preserve identifiers and leading zeros.']});
  }
  check(upload.size<=4e6,'Open an XLSX file smaller than 4 MB.');
  const bytes=new Uint8Array(await upload.arrayBuffer());
  let budget=0,archive;
  try{archive=unzipSync(bytes,{filter:item=>{
    if(!/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(item.name))return false;
    budget+=item.originalSize;check(budget<=16e6,'The workbook expands beyond 16 MB.');return true;
  }});}catch(error){if(error instanceof InputError)throw error;throw new InputError('Open a valid .xlsx workbook. Older .xls files are not supported.');}
  const directory=readXml(archive['xl/workbook.xml']);
  const relations=readXml(archive['xl/_rels/workbook.xml.rels']);
  const sheets=[...directory.querySelectorAll('sheet')];
  const sheet=sheets.find(x=>x.getAttribute('name')===v.sheet)||(!v.sheet?sheets[0]:null);
  check(sheet,'The requested worksheet was not found.');
  const identifier=sheet.getAttributeNS(rel,'id')??sheet.getAttribute('r:id');
  const location=[...relations.querySelectorAll('Relationship')].find(x=>x.getAttribute('Id')===identifier)?.getAttribute('Target')??'';
  const address=location.startsWith('/')?location.slice(1):'xl/'+location;
  check(/^xl\/worksheets\/[^/]+\.xml$/.test(address),'The sheet uses an unsupported relationship.');
  const strings=archive['xl/sharedStrings.xml']?[...readXml(archive['xl/sharedStrings.xml']).querySelectorAll('si')].map(x=>[...x.querySelectorAll('t')].map(y=>y.textContent).join('')):[];
  const sheetRows=[...readXml(archive[address]).querySelectorAll('row')];
  check(sheetRows.length>0&&sheetRows.length<=25001,'Choose a sheet with 1 to 25,001 rows.');
  const records=sheetRows.map(row=>{
    const values=[];
    for(const cell of row.querySelectorAll('c')){
      const ref=(cell.getAttribute('r')??'').match(/^([A-Z]+)\d+$/)?.[1];
      if(!ref)continue;
      const position=[...ref].reduce((n,x)=>n*26+x.charCodeAt(0)-64,0)-1;
      check(position<200,'Use worksheets with no more than 200 columns.');
      const type=cell.getAttribute('t'),raw=cell.querySelector('v')?.textContent??'';
      values[position]=type==='inlineStr'?[...cell.querySelectorAll('t')].map(x=>x.textContent).join(''):type==='s'?strings[Number(raw)]??'':raw;
    }
    return values;
  });
  const width=Math.max(...records.map(x=>x.length));
  check(width>0&&width*records.length<=250000,'Choose a worksheet with no more than 250,000 filled table positions.');
  const body=records.slice(1).map(row=>Array.from({length:width},(_,i)=>row[i]??''));
  const cols=Array.from({length:width},(_,i)=>records[0][i]??excelColumn(i));
  return tabular([['Worksheet',sheet.getAttribute('name')],['Exported rows',count(body.length)]],cols,body,'worksheet.csv',['Raw stored cell values were exported. Spreadsheet display formats may differ from the source values.']);
}
function samplePdf(){
  const rows=['Name             Email','Mina             mina@example.com','Alex             alex@example.org'];
  const stream=['BT','/F1 12 Tf','40 740 Td',...rows.flatMap((x,i)=>i?['0 -20 Td',`(${x}) Tj`]:[`(${x}) Tj`]),'ET'].join('\n');
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let out='%PDF-1.4\n';const offsets=[];
  for(const [i,text] of objects.entries()){offsets.push(out.length);out+=`${i+1} 0 obj\n${text}\nendobj\n`;}
  const loc=out.length;out+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${loc}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
export async function pdfCsv(v,{files={},example=false}={}){
  const upload=files.document?.[0];
  check(upload||example,'Open a PDF with selectable text, or try the sample.');
  if(upload)check(upload.size<=8e6,'Open a PDF smaller than 8 MB.');
  const library=await import('./toolbox-pdf.js');
  library.GlobalWorkerOptions.workerSrc=new URL('./toolbox-pdf-worker.js',import.meta.url).href;
  const data=upload?new Uint8Array(await upload.arrayBuffer()):samplePdf();
  const job=library.getDocument({data,isEvalSupported:false,useSystemFonts:true,disableFontFace:true,stopAtErrors:true,enableXfa:false,verbosity:0});
  const records=[];
  const gap=integer(v,'column_gap',2,200);
  try{
    const pdf=await job.promise;
    check(pdf.numPages<=25,'Use a PDF with at most 25 pages.');
    for(let i=1;i<=pdf.numPages;i++){
      const page=await pdf.getPage(i);
      const content=await page.getTextContent();
      check(content.items.length<=20000,'One page contains too much text to convert at once.');
      const bits=content.items.filter(x=>x.str?.trim()).map(x=>({x:x.transform[4],y:x.transform[5],text:x.str,width:x.width})).sort((a,b)=>b.y-a.y||a.x-b.x);
      const groups=[];
      for(const item of bits){const line=groups.at(-1);if(line&&Math.abs(item.y-line.y)<2)line.items.push(item);else groups.push({y:item.y,items:[item]});}
      for(const group of groups){
        const cells=[];let right=0;
        for(const item of group.items.sort((a,b)=>a.x-b.x)){
          const chunks=item.text.trim().split(/\s{2,}/);
          if(cells.length&&item.x-right<gap)cells[cells.length-1]+=' '+chunks.shift();
          cells.push(...chunks);
          right=item.x+item.width;
        }
        if(cells.length)records.push(cells);
        check(records.length<=2500,'Keep the conversion to 2,500 text rows.');
      }
    }
  }catch(error){if(error instanceof InputError)throw error;throw new InputError('The PDF could not be read. Use an unlocked PDF with selectable text.');}
  finally{await job.destroy();}
  check(records.length,'No selectable text was found. This tool does not perform OCR.');
  const width=Math.max(...records.map(x=>x.length));
  const columns=Array.from({length:width},(_,i)=>`Column ${i+1}`);
  const rows=records.map(r=>Array.from({length:width},(_,i)=>r[i]??''));
  return tabular([['Text rows',count(rows.length)],['Inferred columns',count(width)]],columns,rows,'pdf-table.csv',['Review the preview before using the output. Column boundaries are inferred from spacing and can need adjustment.']);
}
