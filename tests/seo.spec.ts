import {test,expect} from '@playwright/test';
import puzzles from '../src/data/puzzles.json' with {type:'json'};
import {catalogPageSize,textIndexPageSize} from '../src/data/catalog';

test('production metadata survives query strings and matches visible breadcrumbs',async({page,request})=>{
 const ampPuzzle=puzzles.find(p=>p.title.includes('&'))!;
 expect(ampPuzzle).toBeDefined();
 await page.goto(`/crosswords/${ampPuzzle.id}/?utm_source=launch-check`);
 const canonical=`https://largeprintcrosswords.com/crosswords/${ampPuzzle.id}/`;
 await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href',canonical);
 await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content',canonical);
 await expect(page.getByRole('navigation',{name:'Breadcrumb',exact:true})).toContainText(ampPuzzle.title);
 const data=await page.locator('script[type="application/ld+json"]').evaluate(el=>JSON.parse(el.textContent!)) as {'@graph':{'@type':string;name?:string;description?:string;itemListElement?:{name:string;item:string}[]}[]};
 const webPage=data['@graph'].find(item=>item['@type']==='WebPage')!;
 expect(webPage.name).toEqual(await page.title());
 expect(webPage.description).toEqual(await page.locator('meta[name=description]').getAttribute('content'));
 expect(webPage.description).toContain(ampPuzzle.description);
 const crumbs=data['@graph'].find(item=>item['@type']==='BreadcrumbList')!.itemListElement!;
 expect(crumbs.map(crumb=>crumb.name)).toEqual(['Home','Crosswords',ampPuzzle.title]);
 expect(crumbs.at(-1)!.item).toEqual(canonical);
 await expect(page.locator('meta[name=robots]')).toHaveCount(0);
 await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content','summary_large_image');
 const response=await request.get('/social-card.png');expect(response.status()).toEqual(200);expect(response.headers()['content-type']).toContain('image/png');
 const image=await response.body();expect(image.readUInt32BE(16)).toEqual(1200);expect(image.readUInt32BE(20)).toEqual(630);
});

test('print copies and missing pages are excluded from indexing',async({page,request})=>{
 await page.goto('/print/garden-days-answers/');await expect(page.locator('meta[name=robots]')).toHaveAttribute('content','noindex,follow');
 const missing=await request.get('/this-puzzle-does-not-exist/');expect(missing.status()).toEqual(404);expect(await missing.text()).toContain('noindex,follow');
 const response=await request.get('/robots.txt');expect(await response.text()).toContain('Sitemap: https://largeprintcrosswords.com/sitemap.xml');
});

test('mobile breadcrumb links have room to tap and long titles wrap',async({page})=>{
 const longest=puzzles.reduce((a,b)=>a.title.length>=b.title.length?a:b);
 await page.setViewportSize({width:320,height:820});
 for(const [path,title] of [[`/crosswords/${longest.id}/`,longest.title],['/gardening-crosswords/','Gardening']]){
  await page.goto(path);
  const breadcrumb=page.getByRole('navigation',{name:'Breadcrumb',exact:true});
  await expect(breadcrumb).toHaveCSS('font-size','16px');
  const home=breadcrumb.getByRole('link',{name:'Home',exact:true});
  const collection=breadcrumb.getByRole('link',{name:'Crosswords',exact:true});
  for(const link of [home,collection]){
   const target=await link.boundingBox();
   expect(target?.height).toBeGreaterThanOrEqual(44);
   expect(target?.width).toBeGreaterThanOrEqual(44);
  }
  const fits=await breadcrumb.evaluate(element=>{
   const {left,right}=element.getBoundingClientRect();
   return [...element.children].every(child=>[...child.getClientRects()].every(box=>box.left>=left-1&&box.right<=right+1));
  });
  expect(fits).toBe(true);
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(title);
  await home.focus();
  await page.keyboard.press('Tab');
  await expect(collection).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/crosswords\/$/);
 }
});

test('compact directories and the text index work without scripts',async({browser,request})=>{
 test.setTimeout(90_000);
 const initial=puzzles.slice(0,catalogPageSize);
 const puzzle=initial.find(p=>p.rows!==p.cols)!;
 const preview=`/previews/${puzzle.id}-v${puzzle.revision||1}.svg`;
 const context=await browser.newContext({javaScriptEnabled:false}),page=await context.newPage();
 try{
  // Without scripts Chromium eagerly fetches all lazy images. Load the preview
  // used by the rendering assertion and inspect every other preview in the DOM.
  await context.route('**/previews/*.svg',route=>
   new URL(route.request().url()).pathname===preview?route.continue():route.abort());
  for(const path of ['/crosswords/','/printable/']){
   await page.goto(path,{waitUntil:'domcontentloaded'});
   await expect(page.locator('a.puzzle-card')).toHaveCount(initial.length);
   const links=await page.locator('a.puzzle-card').evaluateAll(anchors=>anchors.map(a=>a.getAttribute('href')));
   expect(links.sort()).toEqual(initial.map(p=>`${path==='/printable/'?'/print/':'/crosswords/'}${p.id}/`).sort());
   if(path==='/printable/'){
    const online=await page.locator('.print-card-links a[href^="/crosswords/"]').evaluateAll(anchors=>anchors.map(a=>a.getAttribute('href')));
    expect(online.sort()).toEqual(initial.map(p=>`/crosswords/${p.id}/`).sort());
    await expect(page.locator('.print-card-links a[href$="-answers/"]')).toHaveCount(initial.length);
   }
   await expect(page.locator('.puzzle-card .mini-cell')).toHaveCount(0);
   await expect(page.locator('.puzzle-card img[loading="lazy"][alt=""]')).toHaveCount(initial.length);
  }
  // A rectangular preview must keep its real board geometry and clue numbers.
  const response=await request.get(preview);
  expect(response.status()).toBe(200);expect(response.headers()['content-type']).toContain('image/svg+xml');
  const svg=await response.text();
  expect(svg).toContain(`viewBox="0 0 ${puzzle.cols*24} ${puzzle.rows*24}"`);
  const starts=new Set(puzzle.entries.map(e=>e.number));
  expect([...svg.matchAll(/<text\b[^>]*>(\d+)<\/text>/g)].map(m=>Number(m[1])).sort((a,b)=>a-b)).toEqual([...starts].sort((a,b)=>a-b));
  const image=page.locator(`.puzzle-card[href="/print/${puzzle.id}/"] img`);
  await image.scrollIntoViewIfNeeded();
  await expect(image).toHaveJSProperty('complete',true);
  expect(await image.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBe(puzzle.cols*24);
  await page.getByRole('link',{name:'Browse the text index'}).click();
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content','noindex,follow');
  const lastPage=Math.ceil(puzzles.length/textIndexPageSize);
  await page.getByRole('link',{name:`Page ${lastPage}`,exact:true}).click();
  const puzzleAtEnd=puzzles.at(-1)!;
  await expect(page.getByRole('link',{name:puzzleAtEnd.title,exact:true})).toHaveAttribute('href',`/crosswords/${puzzleAtEnd.id}/`);
  await expect(page.getByRole('link',{name:`Print puzzle: ${puzzleAtEnd.title}`,exact:true})).toHaveAttribute('href',`/print/${puzzleAtEnd.id}/`);
  await page.getByRole('link',{name:`Print answers: ${puzzleAtEnd.title}`,exact:true}).click();
  await expect(page.locator('.print-clues')).toContainText(puzzleAtEnd.entries[0].answer);

 }finally{await context.close();}
});
