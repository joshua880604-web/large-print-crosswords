import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import currentPuzzles from '../src/data/current-puzzles.mjs';
import pack from '../src/data/starter-print-pack.json' with {type:'json'};

const puzzles=currentPuzzles.filter(puzzle=>pack.puzzleIds.includes(puzzle.id));
assert.deepEqual(puzzles.map(puzzle=>puzzle.id),pack.puzzleIds,'List the starter puzzles in catalog order');
const printContent=puzzles.map(({id,title,description,rows,cols,entries})=>({id,title,description,rows,cols,entries}));
const printContentHash=createHash('sha256').update(JSON.stringify(printContent)).digest('hex');
const asset=`downloads/${pack.filename}`;

if(process.argv[2]==='--check'){
 const pdf=readFileSync(new URL(`../dist/${asset}`,import.meta.url));
 assert.equal(pdf.subarray(0,5).toString(),'%PDF-','The starter pack must be a PDF');
 assert.equal(pack.printContentHash,printContentHash,'The starter PDF needs to be regenerated from the current print sheets');
 const headers=readFileSync(new URL('../dist/_headers',import.meta.url),'utf8');
 assert.ok(headers.includes(`/${asset}\n  X-Robots-Tag: noindex`),'The starter PDF needs its own noindex header');
 console.log(`PASS starter PDF: current print content for ${puzzles.length} puzzles and separate answers.`);
}else{
 const base=new URL(process.argv[2]||'http://127.0.0.1:4324');
 assert.ok(['127.0.0.1','localhost','[::1]'].includes(base.hostname),'Use a local build or dev server');
 const {chromium}=await import('@playwright/test');
 const executablePath=process.env.LPC_CHROMIUM_PATH||(existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined);
 const browser=await chromium.launch({executablePath,args:['--no-sandbox']});
 try{
  const page=await browser.newPage();
  const response=await page.goto(new URL('/print-pack/',base).href);
  assert.equal(response?.status(),200);
  for(const {id} of puzzles)await page.locator(`input[name="puzzle"][value="${id}"]`).check();
  await page.getByRole('button',{name:'Prepare print pack'}).click();
  await page.waitForFunction(count=>document.querySelectorAll('#pack-output .print-workspace').length===count,puzzles.length*2);
  const sheets=await page.locator('#pack-output .print-workspace').evaluateAll(nodes=>nodes.map(node=>({
   title:node.querySelector('h1').textContent,
   description:node.querySelector('.print-description').textContent,
   layout:node.dataset.printLayout,
   kind:node.dataset.sheetKind,
   lines:[...node.querySelectorAll('.print-clues p')].map(line=>line.textContent),
  })));
  const expected=['clues','answers'].flatMap(kind=>puzzles.map(puzzle=>({
   title:puzzle.title+(kind==='answers'?' — Answers':''),description:puzzle.description,layout:'large',kind,
   lines:['across','down'].flatMap(direction=>puzzle.entries.filter(entry=>entry.direction===direction)
    .sort((a,b)=>a.number-b.number).map(({number,answer,clue})=>`${number}. ${kind==='answers'?answer:`${clue} (${answer.length})`}`)),
  })));
  assert.deepEqual(sheets,expected,'Regenerate from a server with the current print sheets');
  await page.evaluate(()=>{document.title='Free Large Print Crossword Starter Pack';});
  const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true,tagged:true});
  mkdirSync(new URL('../public/downloads/',import.meta.url),{recursive:true});
  writeFileSync(new URL(`../public/${asset}`,import.meta.url),pdf);
  writeFileSync(new URL('../src/data/starter-print-pack.json',import.meta.url),JSON.stringify({...pack,printContentHash},null,2)+'\n');
  console.log(`Generated public/${asset}`);
 }finally{await browser.close();}
}
