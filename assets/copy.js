import {InputError,parseCSV,requiredText,readNumber,showInteger as whole,
  csvDownload,modelResult as result} from './common.js';

export function mergePreview(input) {
  const template=requiredText(input.template,'an email template',12_000);
  const file=parseCSV(input.csv);
  const limit=readNumber(input,'preview_rows',1,25,{integer:true});
  if(!file.records.length) throw new InputError('The CSV has a header but no sample contacts.');
  const pattern=/\{\{([^{}]*)\}\}/g;
  const literals=template.replace(pattern,'');
  if(/\{\{|\}\}/.test(literals)) throw new InputError('A merge field has mismatched braces. Use {{column}} or {{column|fallback}}.');
  const tokens=[...template.matchAll(pattern)].map(m=>{
    const [key,...rest]=m[1].split('|');
    const name=key.trim();
    if(!name) throw new InputError('A merge field is missing its column name.');
    const fallback=rest.join('|').trim();
    return {name,fallback,index:file.columns.findIndex(c=>c.toLowerCase()===name.toLowerCase())};
  });
  if(tokens.length>200) throw new InputError('Use 200 merge fields or fewer per template.');
  const missingHeaders=[...new Set(tokens.filter(t=>t.index<0).map(t=>t.name))];
  const issueRows=[], preview=[];
  let fallbackCount=0;
  for(const [p,row] of file.records.entries()){
    const misses=new Set();
    let used=0;
    const renderValue=token=>{
      const value=row.cells[token.index]?.trim();
      if(value) return value;
      if(token.fallback){used++;return token.fallback;}
      misses.add(token.name);
      return '[missing '+token.name+']';
    };
    if(p<limit){
      let i=0;
      let remaining=24_000-literals.length;
      let clipped=false;
      const message=template.replace(pattern,()=>{
        const chunk=renderValue(tokens[i++]);
        const visible=chunk.slice(0,remaining);
        remaining-=visible.length;
        if(visible.length<chunk.length) clipped=true;
        return visible;
      });
      preview.push(['CSV line '+row.line,message+(clipped?'\n[Preview limited to 24,000 characters]':'')]);
    }else for(const token of tokens) renderValue(token);
    if(misses.size) issueRows.push([row.line,[...misses].join(', ')]);
    fallbackCount+=used;
  }
  const columns=['Source line','Unfilled fields'];
  return result([['Rows checked',whole(file.records.length)],['Rows with missing values',whole(issueRows.length)],
    ['Fallbacks used',whole(fallbackCount)],['Unknown column names',whole(missingHeaders.length)]],{
    blocks:preview, table:{columns,rows:issueRows.slice(0,40),total:issueRows.length},
    downloads:issueRows.length?[csvDownload('merge-field-issues.csv',columns,issueRows)]:[],
    notes:[missingHeaders.length?'Columns not found: '+missingHeaders.join(', ')+'.':'All named fields match a column.',
      tokens.length?'Fields are matched case-insensitively. Compare the final preview with your sending platform.':'This template has no merge fields.']});
}

export function copyReview(input) {
  const body=requiredText(input.message,'your draft email',25_000).trim();
  const subject=String(input.subject??'').trim();
  const word=/(?:\p{L}|\p{N})+(?:[’'-](?:\p{L}|\p{N})+)*/gu;
  const words=body.match(word)||[];
  const sentences=body.split(/(?<=[.!?])\s+|\n{2,}/).map(part=>part.trim()).filter(Boolean);
  const long=sentences.map(s=>[s,(s.match(word)||[]).length]).filter(([,size])=>size>25);
  const links=body.match(/(?:https?:\/\/|www\.)[^\s<>()]+/gi)||[];
  const placeholders=[...new Set((body+' '+subject).match(/\{\{[^{}]+\}\}|\[(?:your|insert|first|name|company|role)[^\]]*\]/gi)||[])];
  const asks=sentences.filter(s=>/\?|(?:^|\n)\s*(?:let me know|please|book |schedule |reply |could you|would you|can you)\b/i.test(s));
  const paragraphs=body.split(/\n\s*\n/).filter(Boolean);
  const checks=[];
  if(!subject) checks.push(['Subject','Add a short, descriptive subject.']);
  else if(subject.length>65) checks.push(['Subject',subject.length+' characters. Check how it reads on mobile.']);
  if(/^(?:re|fwd):/i.test(subject)) checks.push(['Subject','Use Re or Fwd only for a real reply or forward.']);
  if(words.length>120) checks.push(['Length','Consider moving this week’s less important details to a later message.']);
  if(asks.length>1) checks.push(['Request','Several sentences look like requests. Check whether one next step would be clearer.']);
  if(placeholders.length) checks.push(['Merge fields','Preview or replace '+placeholders.slice(0,12).join(', ')+'.']);
  if(links.length>1) checks.push(['Links','Review whether each link serves the reader’s next step. Keep any required opt-out.']);
  for(const [s,size] of long.slice(0,12)) checks.push(['Long sentence',size+' words — '+(s.length>350?s.slice(0,347)+'…':s)]);
  return result([['Words',whole(words.length)],['Paragraphs',whole(paragraphs.length)],['Links found',whole(links.length)],
    ['Possible requests',whole(asks.length)]],{
    table:{columns:['Check','What to review'],rows:checks},
    notes:[checks.length?'Treat these suggestions as prompts for a human review.':'No issues were detected by these simple copy rules.',
      'Word and request counts are estimates. This tool assesses the draft text, rather than predicting inbox placement or replies.']});
}

function parseSpin(text) {
  let p=0;
  function invalid(message){throw new InputError(message+' Near character '+(p+1)+'.');}
  function sequence(depth) {
    if(depth>32) invalid('The format nests more than 32 groups.');
    const nodes=[];
    let literal='';
    const flush=()=>{if(literal){nodes.push({text:literal,count:1n});literal='';}};
    while(p<text.length){
      const ch=text[p];
      if(ch==='\\' && '{}|\\'.includes(text[p+1]??'\0')){literal+=text[p+1];p+=2;continue;}
      if(ch==='{' ){
        flush();p++;
        const branches=[sequence(depth+1)];
        while(text[p]==='|'){p++;branches.push(sequence(depth+1));}
        if(text[p]!=='}') invalid('An opening brace has no matching closing brace');
        if(branches.length<2) invalid('Add a pipe between at least two choices, or escape literal braces');
        p++;
        nodes.push({branches,count:branches.reduce((sum,branch)=>sum+branch.count,0n)});
        continue;
      }
      if(ch==='|'||ch==='}'){
        if(depth===0) invalid('Escape a literal pipe or close an opened group');
        break;
      }
      literal+=ch;p++;
    }
    flush();
    return {nodes,count:nodes.reduce((total,node)=>total*node.count,1n)};
  }
  return sequence(0);
}

function spinText(tree,index) {
  let output='';
  for(const node of tree.nodes){
    let pick=index%node.count;
    index/=node.count;
    if(node.text!==undefined){output+=node.text;continue;}
    for(const branch of node.branches){
      if(pick<branch.count){output+=spinText(branch,pick);break;}
      pick-=branch.count;
    }
  }
  return output;
}
export function spintax(input) {
  const text=requiredText(input.spintax,'a template',15_000);
  const count=readNumber(input,'preview_count',1,30,{integer:true});
  const tree=parseSpin(text);
  const preview=tree.count<BigInt(count)?Number(tree.count):count;
  const blocks=Array.from({length:preview},(_,i)=>['Variant '+(i+1),spinText(tree,BigInt(i)*tree.count/BigInt(preview))]);
  return result([['Possible paths',tree.count.toLocaleString('en-US')],['Previews',whole(blocks.length)]],{
    blocks, notes:['Counts are exact for this syntax. Repeated alternatives can produce identical messages.',
      'Preview choices are spread across the template’s variation paths. Verify the syntax in your sending platform before using it.']});
}
