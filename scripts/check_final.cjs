// Local, isolated print and touch checks for the actual bundled HTML file.
// npm run build:legacy && node scripts/check_final.cjs [screenshot directory]
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const pageUrl='http://game.test/dist/index.legacy.html';
const {chromium}=require('playwright');

async function run(){
  const {loadGameData}=await import('../src/engine/dataLoader.js');
  const {createInitialState}=await import('../src/engine/state.js');
  const {SAVE_KEY}=await import('../src/engine/save.js');
  const d=await loadGameData();
  const s=createInitialState(d);
  Object.assign(s,{gold:60000,shards:40000,catalysts:12,affixDust:2,bookmarks:2,lv:21,uidSeq:200});
  for(let n=1;n<=10;n++) s['b'+n+'fCleared']=true;
  s.engravingsBag.push(...['breaker_wedge','breaker_wedge','breaker_wedge',...d.forbiddenFusions.recipes[0].ingredients]
    .map((id,i)=>({id,state:'active',progress:0,uid:'e'+(i+21)})));
  s.unidentifiedRelics.push({uid:'r95',label:'수문장 유물',kind:'gear',source:'final',floorId:'B10F',
    mobId:'boss_omega_bug',catalog:'expansion',rolledRarity:'신화',dropPlayerLv:21});
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH ||
    (fs.existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined)});
  try{
    const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
    const errors=[];
    const extra=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>{if(!r.url().startsWith('data:') && !r.url().endsWith('/dist/index.legacy.html')) extra.push(r.url());});
    p.setDefaultTimeout(4500);
    const save=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)),SAVE_KEY);
    const shot=async name=>{
      if(process.argv[2]) await p.screenshot({path:path.join(process.argv[2],name+'.png'),animations:'disabled'});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    };
    const tap=css=>p.locator(css).first().tap();
    const option=(label)=>p.locator('#modal-choices button').filter({hasText:label}).first().tap();
    const first=()=>tap('#modal-choices button:enabled');
    const view=()=>p.waitForSelector('#main-view > *');
    const go=async()=>{await p.reload();await view();};
    await p.route('**/*',route=>route.request().url()===pageUrl
      ? route.fulfill({path:path.resolve(__dirname,'../dist/index.legacy.html')}) : route.abort());
    await p.goto(pageUrl);
    await p.waitForSelector('.town-screen');
    console.log('Chromium',browser.version(),'in-memory local HTML route');
    await p.evaluate(([k,v])=>localStorage.setItem(k,JSON.stringify(v)),[SAVE_KEY,s]);
    await go();
    try{
      await tap('[data-action=town-invest]');
      await shot('invest');
      for(const id of Object.keys(s.townUpgrades)) {
        await option(d.stage9Pack.townUpgrades.facilities[id].name);
        if(id==='inn') await shot('investment-detail');
        for(let level=1;level<=5;level++) {
          await option('영구 투자');
          assert.equal((await save()).townUpgrades[id],level);
        }
        await option('시설 목록');
      }
      await option('파편 교환');await option('100G →');await option('닫기');
      await go();
      const done=await save();
      assert.deepEqual([done.gold,done.shards],[60000-24250-100,40000-12770+50]);
      assert.equal(await p.locator('.preset-cell').count(),5);
      await tap('#btn-blessing-meal');
      await tap('#btn-blessing-focus_tonic');
      await go();
      assert.equal((await save()).extraBooking,'focus_tonic');
      for(const [width,height] of [[320,568],[844,390],[390,844]]) {
        await p.setViewportSize({width,height});
        assert.ok(await p.locator('[data-action=town-invest]').isVisible());
        assert.ok(await p.evaluate(()=>{const e=document.querySelector('.preset-strip');return e.scrollWidth<=e.clientWidth;}));
        await shot('town'+width);
      }
      console.log('20 investments, one-way exchange, 5 presets, extra booking, reload verified');
      await tap('#fac-workshop');
      assert.equal(await p.locator('.menu-card').count(),5);
      await shot('forge');
      await tap('#ws-menu-fusion');await option('가루 세공');await first();await option('세공 · 품질');
      assert.equal((await save()).affixDust,1);
      await tap('#ws-menu-fusion');await option('유물 연성');
      await p.waitForSelector('[data-action=craft-targeted-relic]');
      await tap('[data-sub=menu]');
      await tap('#ws-menu-mutate');
      await shot('alchemy');
      for (const rank of [2,3]) {
        await tap('[data-action=promote-eng]');
        await option(/#e1(?![0-9])/);await first();
        if(rank===3) await first();
        await option('승급 확정');
        assert.equal((await save()).engravingsBag.find(e=>e.uid==='e1').rank,rank);
      }
      await tap('[data-action=fuse-forbidden]');
      assert.equal(await p.locator('#modal-choices .pack-choice').count(),10);
      await shot('forbidden');
      await first();await first();await first();await option('금기 융합 확정');
      await go();
      assert.ok((await save()).engravingsBag.some(e=>e.id===d.forbiddenFusions.recipes[0].id));
      console.log('Workshop 5 cards, polishing, crafting, I → III, 10 recipes, forbidden fusion verified');
      await tap('#nav-town');await tap('#fac-appraiser');
      await tap('[data-action=appraise-relic]');
      const preview=await p.locator('#modal-choices').innerText();
      await shot('appraisal');
      await option('나중에 선택');
      await go();await tap('[data-action=appraise-relic]');
      assert.equal(await p.locator('#modal-choices').innerText(),preview);
      await p.locator('#modal-choices button').nth(1).tap();
      const end=await save();
      assert.equal(end.unidentifiedRelics.length,0);
      assert.equal(d.gearsById[end.inventoryGear.at(-1).id].rarity,'신화');
      console.log('Fixed dual mythic appraisal after cancel & reload, actual second reward verified');
      assert.deepEqual(errors,[]);assert.deepEqual(extra,[]);
      console.log('No extra requests, no JS errors');
    }catch(e){await shot('final-error');console.log(errors,(await p.locator('body').innerText()).slice(-380));throw e;}
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
