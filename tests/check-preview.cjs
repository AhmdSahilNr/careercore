'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { fictionalStore } = require('../scripts/preview-dashboard.cjs');
const cases = require('./fixtures/lifecycle-vacancies.json');

const root = path.resolve(__dirname, '..');
const captures = process.env.P3_PREVIEW_EVIDENCE || path.join(__dirname, 'output');
const edge = process.env.P3_EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const pollDelay = () => new Promise(resolve => setTimeout(resolve, 120));

async function waitFor(fn, label, attempts = 70) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { const value = await fn(); if (value) return value; } catch {}
    await pollDelay();
  }
  throw new Error('Timed out: ' + label);
}

async function ephemeralPort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function protocol(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  const events = [];
  socket.addEventListener('message', event => {
    const msg = JSON.parse(event.data);
    if (msg.method) { events.push(msg); return; }
    const job = pending.get(msg.id);
    if (!job) return;
    clearTimeout(job.timer);
    pending.delete(msg.id);
    if (msg.error) job.reject(new Error(msg.error.message));
    else job.resolve(msg.result);
  });
  return {
    send(method, params = {}) {
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error('Edge did not answer ' + method));
        }, 8000);
        pending.set(id, { resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    events,
    close() { socket.close(); },
  };
}

function priorityLayoutErrors({ selector, priority, stacked }) {
  const rows = [...document.querySelectorAll(selector)].filter(row => row.getClientRects().length);
  const errors = [];
  const intersects = (a,b) => Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 &&
    Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;
  const inside = (a,b) => a.left>=b.left-1 && a.right<=b.right+1 && a.top>=b.top-1 && a.bottom<=b.bottom+1;
  if(!rows.length)errors.push('No visible rows');
  if(document.documentElement.scrollWidth>innerWidth)errors.push('Horizontal page overflow');
  for(const row of rows){
    const bounds=row.getBoundingClientRect();
    const isAction=row.classList.contains('action-row');
    const fields=[...row.querySelectorAll(isAction?'.action-content,.action-date,.action-affordance':'.t,.m,.r,.review-link')]
      .filter(field=>field.getClientRects().length);
    const positions=fields.map(field=>field.getBoundingClientRect());
    for(const [index,field] of fields.entries()){
      const label=row.textContent.slice(0,65);
      if(!inside(positions[index],bounds))errors.push('Field outside row: '+label);
      for(const other of positions.slice(index+1))if(intersects(positions[index],other))errors.push('Overlapping fields: '+label);
      const text=document.createRange();
      text.selectNodeContents(field);
      for(const rect of text.getClientRects())if(!inside(rect,positions[index]))errors.push('Text clipped: '+label);
    }
    if(!isAction)continue;
    const [content,date,review]=positions;
    if(getComputedStyle(fields[1]).whiteSpace!=='nowrap')errors.push('Date can wrap');
    if(priority&&!stacked&&!(content.right<=date.left&&date.right<=review.left))errors.push('Incorrect desktop column order');
    if(stacked&&!(date.top>=content.bottom-1&&review.top>=content.bottom-1))errors.push('Metadata is not below content');
  }
  return errors;
}

async function main() {
  const fixture = fictionalStore();
  assert.equal(fixture.records.length, 40);
  for (const scenario of cases) {
    const projected = fixture.records.find(row => row.id === 'vacancy-' + scenario.id.toLowerCase());
    assert.equal(projected.vacancy_timing.recommendation, scenario.expected.recommendation, scenario.id);
    assert.equal(projected.eligibility, scenario.assessment.eligibility, scenario.id);
    assert.equal(projected.competitiveness, 'Unassessed in this preview');
  }
  console.log('PASS 16 fictional recommendation gates (stipulated assessments, no AI)');

  if (!fs.existsSync(edge)) throw new Error('Set P3_EDGE to the local Edge/Chromium executable.');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'p3-preview-test-'));
  const port = await ephemeralPort();
  const origin = `http://127.0.0.1:${port}/`;
  const preview = spawn(process.execPath, [path.join(root, 'scripts/preview-dashboard.cjs'), String(port)], { cwd: root, windowsHide: true });
  let browser;
  let client;
  try {
    await waitFor(async () => (await fetch(origin)).ok, 'preview server');
    assert.equal((await fetch(origin + '?state=bad')).status, 400);
    assert.equal((await fetch(origin + 'not-a-preview-route')).status, 404);
    browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions',
      '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + temp, 'about:blank'],
    { stdio: 'ignore', windowsHide: true });
    const portFile = path.join(temp, 'DevToolsActivePort');
    const debugPort = await waitFor(() => fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0], 'Edge debugging port');
    const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json())
      .find(item => item.type === 'page'), 'Edge page');
    client = await protocol(target.webSocketDebuggerUrl);
    await client.send('Runtime.enable'); // collect uncaught page exceptions for the final check
    async function evaluate(expression) {
      const result = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    }
    async function open(route, expected) {
      await client.send('Page.navigate', { url: origin + route });
      await waitFor(() => evaluate(`location.href===${JSON.stringify(origin + route)} && document.body?.textContent.includes(${JSON.stringify(expected)})`), route);
    }
    async function size(width, height = 900) {
      await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      assert.equal(await evaluate('innerWidth'), width);
    }
    async function capture(name) {
      const result = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.mkdirSync(captures, { recursive: true });
      fs.writeFileSync(path.join(captures, name), Buffer.from(result.data, 'base64'));
    }
    async function key(key, modifiers = 0) {
      await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key, modifiers });
      await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, modifiers });
    }
    const noOverflow = () => evaluate('document.documentElement.scrollWidth <= innerWidth');
    await client.send('Emulation.setEmulatedMedia',{ features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await size(1440);
    await open('#today', 'Complete systems case assessment');
    assert.equal(await evaluate('getComputedStyle(document.documentElement).colorScheme'),'light');
    assert.ok(await evaluate('[...document.querySelectorAll(".action-row")].filter(row=>row.querySelector(".action-subtitle")).length>=5'));
    assert.deepEqual(await evaluate('[...document.querySelectorAll("#tabs a")].map(a=>a.textContent)'),
      ['Today','Find jobs','My applications','Workspace']);
    assert.match(await evaluate('document.querySelector(".today-layout").textContent'),/Action required.*Overdue reviews.*Upcoming deadlines and interviews.*Recruitment overview/s);
    assert.equal(await evaluate('document.querySelector(".today-overview").open'),false);
    await evaluate('document.querySelector(".today-overview > summary").click()');
    assert.match(await evaluate('document.querySelector(".today-overview").innerText'),/Strongest opportunities.*Recent application updates.*Recruitment progress/s);
    await evaluate('document.querySelector(".today-overview > summary").click();scrollTo(0,0)');
    assert.equal(await evaluate('document.querySelectorAll(".today-primary .action-group[data-kind=action] .action-row").length'),3);
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".today-primary")).paddingTop'),"15px");
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".today-layout")).columnGap'),"16px");
    assert.equal(await evaluate('getComputedStyle(document.body).fontSize'),"13px");
    assert.equal(await evaluate('getComputedStyle(document.body).zoom'),"1");
    assert.notEqual(...await evaluate('[".today-primary",".today-schedule"].map(s=>getComputedStyle(document.querySelector(s)).borderTopColor)'));
    assert.equal(await evaluate('document.querySelector("#more-upcoming").open'),false);
    assert.match(await evaluate('document.querySelector(".today-layout").textContent'),/No recorded response after the follow-up interval/);
    assert.match(await evaluate('document.querySelector(".today-layout").textContent'),/No action needed/);
    assert.equal(await evaluate('document.querySelector(".action-date.attention-label.estimated").textContent.includes("Estimated")'),true);
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".action-date.attention-label.estimated")).borderTopWidth'),"1px");
    assert.equal(await evaluate('document.querySelector("#kpis")===null && document.querySelector("#panel").hidden'), true);
    await capture('spacious-today.png');
    await size(1440,1290);
    await capture('spacious-today-overview.png');
    await size(1440);
    await evaluate('document.querySelector(".today-primary a").click()');
    await waitFor(()=>evaluate('location.hash==="#action-list" && document.querySelector(".full-actions").textContent.includes("Review the written offer")'),'full list includes omitted priority items');
    await evaluate('document.querySelector(".back-to-today").click()');
    await waitFor(()=>evaluate('location.hash==="#today" && !!document.querySelector(".today-primary")'),'return to Today');
    await evaluate('[...document.querySelectorAll(".action-row")].find(a=>a.textContent.includes("Complete systems case assessment")).click()');
    assert.match(await evaluate('document.querySelector("#panel-title").textContent'), /Complete systems case assessment/);
    assert.equal(await evaluate('document.querySelector(".action-row[aria-expanded=true]").nextElementSibling === document.querySelector("#panel.inline-review")'), true);
    await client.send('DOM.enable');
    await client.send('CSS.enable');
    const { root: { nodeId: rootNode } } = await client.send('DOM.getDocument');
    const { nodeId: titleNode } = await client.send('DOM.querySelector', { nodeId: rootNode, selector: '#page-title' });
    const { fonts } = await client.send('CSS.getPlatformFontsForNode', { nodeId: titleNode });
    const design = await evaluate(`(() => {
      const css = (selector, property) => getComputedStyle(document.querySelector(selector))[property];
      return { width: innerWidth, deviceScale: devicePixelRatio, zoom: visualViewport.scale,
        title: [css('h1','fontSize'), css('h1','fontWeight'), css('h1','lineHeight')],
        row: [css('.action-title','fontSize'), css('.action-title','fontWeight'), css('.action-title','lineHeight')],
        controls: [css('button','fontFamily'), css('#add-menu summary','minHeight')],
        colours: [css('.action-title','color'),css('.action-subtitle','color')],
        canvas: css('body','backgroundImage'), rail: css('.sidebar','backgroundColor'), detail: css('#panel','backgroundColor'),
        blurSupported: CSS.supports('backdrop-filter','blur(1px)'),
        blur: [css('.sidebar','backdropFilter'),css('#panel','backdropFilter')] };
    })()`);
    assert.ok(fonts.some(font => font.glyphCount > 0));
    assert.match(design.canvas, /radial-gradient/);
    if (design.blurSupported) {
      assert.match(design.rail, /rgba/);
      assert.match(design.detail, /rgba/);
      assert.ok(design.blur.every(value => value.startsWith('blur(')));
    }
    assert.equal(await evaluate('document.querySelectorAll("#panel .detail-field").length'), 3);
    assert.doesNotMatch(await evaluate('document.querySelector("#panel").textContent'), /Complete the systems case assessment/);
    assert.match(await evaluate('document.querySelector("#panel").textContent'), /Submit the online systems analysis exercise/);
    console.log('RENDERED', JSON.stringify({ ...design, titleFonts: fonts.map(font => font.familyName) }));
    assert.deepEqual([design.zoom,design.title[0],design.row[0]], [1,"27px","15px"]);
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".action-group h2")).fontSize'), "17px");
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#tabs a")).fontSize'), "13px");
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".action-subtitle")).fontSize'), "12px");
    await capture('spacious-today-detail.png');
    await evaluate('document.querySelector("#panel .detail-more").open=true;const field=document.querySelector("#panel input[type=date]");field.value="2027-01-06";field.focus()');
    await evaluate('(async()=>{const db=await window.claude.use("db"); await db.doc("meta/system").update({preview_refresh:true})})()');
    assert.equal(await evaluate('document.activeElement.value==="2027-01-06"&&document.activeElement.matches("#panel input[type=date]")'),true,
      'Inline review input survives a subscription refresh');
    const fallback = await evaluate(`(() => {
      const stylesheet = document.styleSheets[0], removed = [];
      for (let i = stylesheet.cssRules.length - 1; i >= 0; i--) {
        const rule = stylesheet.cssRules[i];
        if (rule.conditionText?.includes('backdrop-filter')) {
          removed.push([i, rule.cssText]);
          stylesheet.deleteRule(i);
        }
      }
      const rail = getComputedStyle(document.querySelector('.sidebar'));
      const panel = getComputedStyle(document.querySelector('#panel'));
      const valid = [rail, panel].every(style=>style.backdropFilter==='none'&&style.backgroundImage.includes('linear-gradient'));
      for (const [index, rule] of removed.reverse()) stylesheet.insertRule(rule, index);
      return valid;
    })()`);
    assert.equal(fallback, true);
    await evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
    for (const width of [1440, 1280, 1024, 768, 390, 320, 390]) {
      await size(width, width === 390 ? 844 : 900);
      assert.equal(await noOverflow(), true, 'overview width ' + width);
    }
    await capture('spacious-mobile.png');
    await evaluate('document.body.style.zoom="1.25"');
    assert.equal(await noOverflow(), true, '125% zoom at 390px');
    await evaluate('document.body.style.zoom=""');
    console.log('PASS overview at 1440/1280/1024/768/390/320 px and 125% zoom');

    await size(1440);
    await key('k',2);
    assert.equal(await evaluate('document.querySelector("#finder").open'),true);
    await evaluate('document.querySelector("#find-query").value="not-a-real-requisition";document.querySelector("#find-query").dispatchEvent(new Event("input"))');
    assert.match(await evaluate('document.querySelector("#find-results").textContent'),/No matching records/);
    await evaluate('document.querySelector("#find-query").value="AP-100";document.querySelector("#find-query").dispatchEvent(new Event("input"))');
    assert.match(await evaluate('document.querySelector(".finder-result").textContent'),/Grove & Vale.*AP-100/);
    await capture('spacious-finder.png');
    await key('ArrowDown');await key('Enter');
    assert.match(await evaluate('document.querySelector("#panel-title").textContent'),/Grove & Vale/);
    assert.equal(await evaluate('location.hash==="#today"'),true);
    await key('Escape');
    assert.equal(await evaluate('document.activeElement.id==="find-record"'),true);
    await key('k',2);await key('Escape');
    assert.equal(await evaluate('!document.querySelector("#finder").open&&document.activeElement.id==="find-record"'),true);
    await open('#active','Complete systems case assessment');
    await evaluate('document.querySelector("#q").focus()');
    await key('k',2);
    assert.equal(await evaluate('!document.querySelector("#finder").open'),true,'Does not intercept typing in the list filter');
    assert.equal(await evaluate('document.querySelectorAll("#view .row .chip,#view .row.sev-crit").length'), 0);
    assert.match(await evaluate('document.querySelector("#view").textContent'), /Status: Assessment invited.*Complete systems case assessment/s);
    assert.match(await evaluate('document.querySelector("#view").textContent'), /Status: Interview invited.*Confirm functional consulting interview/s);
    assert.equal(await evaluate('[...document.querySelectorAll("#view .row")].every(row=>row.querySelectorAll(".due").length<=1)'), true);
    assert.match(await evaluate('document.querySelector("#view .row").textContent'), /Grove & Vale/);
    assert.equal(await evaluate('document.querySelector(\'.application-groups [data-group="Waiting for employer response"]\').open'),false);
    assert.equal(await evaluate('document.querySelector(".more-applications").open'),false);
    await capture('spacious-applications.png');
    await size(1440,780);
    const appScroll=await evaluate('document.querySelector(".more-applications summary").click();scrollTo(0,220);const position=scrollY;document.querySelector("#tabs a[href=\'#apply\']").click();position');
    assert.ok(appScroll>0);
    await waitFor(() => evaluate('location.hash==="#apply"'), 'switch from scrolled Applications');
    await open('#active','Complete systems case assessment');
    assert.equal(await evaluate('scrollY'), appScroll);
    assert.equal(await evaluate('document.querySelector(".more-applications").open'),true);
    await size(1440);
    await open('#apply','Strong fit');
    assert.match(await evaluate('document.querySelector("#view").textContent'), /Eligible/);
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".records")).gridTemplateColumns.split(" ").length'),2);
    assert.equal(await evaluate('!!document.querySelector(".eligibility.eligible")&&!!document.querySelector(".eligibility.conditional")'),true);
    assert.match(await evaluate('document.querySelector("#view").textContent'),/View vacancy.*Check requirements/s);
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".recommendation-group h2")].map(node=>node.textContent)'),
      ["Ready to review","Check before applying"]);
    assert.match(await evaluate('document.querySelector(".eligibility.attention-label.conditional").textContent'),/Conditional eligibility/);
    assert.equal(await evaluate('document.querySelectorAll(".recommendation-group.ready > .records .row").length'),4);
    assert.equal(await evaluate('document.querySelector(".more-opportunities").open'),false);
    await capture('spacious-opportunities.png');
    await size(320,844);
    assert.equal(await noOverflow(),true,'Opportunity comparison fits the narrow viewport');
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".records")).gridTemplateColumns.split(" ").length'),1);
    await size(390, 844);
    await open('#all', 'Cedar Meridian');
    await evaluate('document.querySelector("#filter-details").open=true');
    await capture('spacious-mobile-applications.png');
    for (const width of [320, 390]) {
      await size(width, 844);
      assert.equal(await noOverflow(), true, 'active filter width ' + width);
      assert.equal(await evaluate('[...document.querySelectorAll("#filters select")].every(s=>s.getBoundingClientRect().right<=innerWidth)'), true);
    }
    await evaluate('document.querySelector("#filter-details").open=false');
    await evaluate('(()=>{const field=document.querySelector("#q");field.value="AP-100";field.dispatchEvent(new Event("input"))})()');
    assert.equal(await evaluate('document.querySelectorAll("#view .row").length'), 1);
    assert.match(await evaluate('document.querySelector("#view").textContent'), /Grove & Vale/);
    await evaluate('(()=>{document.querySelector("#filter-details summary").click();const field=document.querySelector("#f-life");field.value="withdrawn";field.dispatchEvent(new Event("input"))})()');
    assert.match(await evaluate('document.querySelector("#view").textContent'), /No records match/);
    await evaluate('(()=>{const field=document.querySelector("#f-life");field.value="";field.dispatchEvent(new Event("input"));document.querySelector("#view .row").focus()})()');
    await key('Enter');
    assert.match(await evaluate('document.querySelector("#panel-title").textContent'), /Grove & Vale/);
    assert.equal(await evaluate('document.querySelector("#panel").getBoundingClientRect().width'), 390);
    await capture('spacious-mobile-detail.png');
    assert.equal(await evaluate('document.querySelector(".shell").inert && document.querySelector("#panel").getAttribute("aria-modal")==="true"'), true);
    assert.equal(await evaluate('document.activeElement.matches(":focus-visible")'), true);
    await key('Tab', 8);
    assert.equal(await evaluate('document.activeElement.textContent'), 'History');
    await key('Tab');
    assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'), 'Close panel');
    await evaluate('[...document.querySelectorAll("#panel summary")].find(s=>s.textContent==="Your notes").click();document.querySelector("#panel textarea").value="Fictional correction";[...document.querySelectorAll("#panel button")].find(b=>b.textContent==="Save notes").click()');
    await waitFor(() => evaluate('document.querySelector("#toast").textContent==="Saved"'), 'save corrected note');
    await evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
    assert.equal(await evaluate('document.querySelector("#panel").hidden'), true);
    assert.equal(await evaluate('document.activeElement.matches("#view .row")&&!document.querySelector(".shell").inert'), true);
    await evaluate('document.querySelector("#section-nav a[href=\'#active\']").click()');
    await waitFor(() => evaluate('location.hash==="#active"'), 'switch away from search');
    await open('#all','Grove & Vale');
    assert.equal(await evaluate('document.querySelector("#q").value==="AP-100" && document.querySelectorAll("#view .row").length===1'), true);
    console.log('PASS search, stage filter, no matches, mobile record panel and note edit');

    await size(1440);
    await open('#active','Harbor Circuit');
    await evaluate(`(async()=>{
      const db=await window.claude.use('db');
      await db.doc('records/application-2').update({user:{notes:'Owner evidence to retain',locked:['lifecycle']}});
    })()`);
    await evaluate(`[...document.querySelectorAll('#view .row')].find(row=>row.textContent.includes('Harbor Circuit')).click();
      [...document.querySelectorAll('#panel summary')].find(s=>s.textContent==='More record actions').click();
      [...document.querySelectorAll('#panel button')].find(b=>b.textContent==='Update status').click()`);
    assert.equal(await evaluate('document.querySelector("#ff-stage").value'),'interview_invited');
    await waitFor(()=>evaluate('document.querySelector("#toast").hidden'),'clear prior toast before capturing the new form');
    await capture('spacious-update-status.png');
    await evaluate(`(()=>{const form=document.querySelector('#ff-stage').form;
      form.dispatchEvent(new SubmitEvent('submit',{cancelable:true}));
      })()`);
    assert.match(await evaluate('document.querySelector("#panel .form-error").textContent'),/different status/);
    await evaluate(`(()=>{const stage=document.querySelector('#ff-stage');stage.value='interview_completed';
      stage.form.dispatchEvent(new SubmitEvent('submit',{cancelable:true}));})()`);
    assert.match(await evaluate('document.querySelector("#panel .form-error").textContent'),/evidence.*confirm/);
    await evaluate(`(()=>{const form=document.querySelector('#ff-stage').form;
      form.querySelector('input[type=text]').value='Fictional interview attendance';
      form.querySelector('input[type=checkbox]').checked=true;form.requestSubmit()})()`);
    await waitFor(()=>evaluate('document.querySelector("#panel").textContent.includes("Status: Interview completed")'),'verified correction');
    assert.equal(await evaluate(`(async()=>{
      const db=await window.claude.use('db');
      const snapshot=await new Promise(resolve=>db.collection('records').onSnapshot(resolve));
      const record=snapshot.docs.find(doc=>doc.id==='application-2').data();
      return record.user.stage_set_by_user==='interview_completed'&&record.user.notes==='Owner evidence to retain'&&
        record.user.locked.includes('lifecycle')&&record.history.at(-1).note.includes('Fictional interview attendance');
    })()`),true);
    console.log('PASS status defaults to factual state, rejects unchanged/unsupported correction, and retains evidence and owner lock');

    await size(1280);
    await open('#apply', 'Orbit Foundry');
    assert.doesNotMatch(await evaluate('document.querySelector("#view").textContent'), /Cedar Quay/);
    await evaluate('[...document.querySelectorAll("#view .row")].find(row=>row.textContent.includes("Cedar Meridian")).click()');
    await evaluate('[...document.querySelectorAll("#panel button")].find(b=>b.textContent==="Save").click()');
    await waitFor(() => evaluate('document.querySelector("#toast").textContent==="Saved"'), 'saved vacancy');
    await open('#saved', 'Cedar Meridian');
    await client.send('Page.reload');
    await waitFor(() => evaluate('document.querySelector("#view")?.textContent.includes("Cedar Meridian")'), 'saved vacancy after reload');
    await evaluate('document.querySelector("#view .row").click();[...document.querySelectorAll("#panel button")].find(b=>b.textContent==="Watch for updates").click()');
    await waitFor(() => evaluate('document.querySelector("#toast").textContent==="Saved"'), 'monitor vacancy');
    await open('#watch', 'Cedar Meridian');
    await open('#lifecycle-reviews', 'Review an application with no recent update');
    assert.match(await evaluate('document.querySelector("#view").textContent'), /Decide whether to follow up|Check for a new suitable vacancy/);
    await open('#watch', 'Estimated');
    assert.match(await evaluate('[...document.querySelectorAll("#view .row")].find(row=>row.textContent.includes("Mistral Ledger")).textContent'), /Estimated/);
    await open('#reapply', 'Reapplication');
    assert.equal(await evaluate('document.querySelector("#section-nav a[aria-current=page]").textContent'), 'Reapplication');
    await open('#evidence', 'Status supported by a fictional portal or recruitment message.');
    await open('#profile', 'Career direction');
    await evaluate('document.querySelector("#tabs a[href=\'#runs\']").click()');
    await waitFor(()=>evaluate('location.hash==="#runs"&&document.querySelector("#view").textContent.includes("Fictional research and backup run.")'),'Workspace health as default');
    assert.match(await evaluate('document.querySelector("#view").textContent'), /Backup status.*Reported successful/);
    assert.doesNotMatch(await evaluate('document.querySelector("#view").textContent'), /backup: ok/);
    assert.match(await evaluate('document.querySelector(".system-notice").textContent'),/Needs attention.*Calendar: unavailable/s);
    assert.equal(await evaluate('!document.querySelector("#system-controls").open'),true);
    await waitFor(() => evaluate('document.querySelector("#toast").hidden'), 'clear transient message for screenshot');
    assert.equal(await evaluate('document.querySelectorAll(".operations-layout > .surface").length'),4);
    // Briefings panel (1 Dec 2026): latest daily/research report from persisted run docs, text-only.
    assert.match(await evaluate('document.querySelector(".operations-briefings").textContent'),/Latest daily briefing.*Latest research report/s);
    await capture('spacious-workspace.png');
    // Today -> latest briefing link (2 Dec 2026): opens Workspace briefings with the newest saved report expanded; no generation.
    await evaluate('location.hash="#today"');
    await waitFor(() => evaluate('!!document.querySelector("#view .today-briefing")'), 'Today latest-briefing link');
    assert.match(await evaluate('document.querySelector("#view .today-briefing").textContent'), /^Read the latest briefing · \d/);
    await evaluate('document.querySelector("#view .today-briefing").click()');
    await waitFor(() => evaluate('location.hash==="#runs"&&document.querySelectorAll(".operations-briefings .briefing[open]").length===1'), 'newest briefing expanded');
    assert.ok((await evaluate('document.querySelector(".operations-briefings .briefing[open] .briefing-text").textContent')).length > 0);
    await evaluate('location.hash="#today"');
    await waitFor(() => evaluate('!!document.querySelector("#view .today-briefing")'), 'back on Today');
    await evaluate('location.hash="#runs"');
    await waitFor(() => evaluate('location.hash==="#runs"&&!!document.querySelector(".operations-briefings")'), 'Workspace again');
    assert.equal(await evaluate('document.querySelectorAll(".operations-briefings .briefing[open]").length'), 0, 'plain navigation does not auto-expand');

    // Formatted briefings (2 Dec 2026): both digest shapes, safe rendering, record and source links, collapsed run details.
    await waitFor(() => evaluate('document.querySelectorAll(".operations-briefings .report").length>=2'), 'formatted briefings');
    const daily = '.operations-briefings details[data-label="Latest daily briefing"] > .report';
    const research = '.operations-briefings details[data-label="Latest research report"] > .report';
    assert.equal(await evaluate(`document.querySelector('${daily} .report-title').textContent`), 'CareerCore daily check (fictional)');
    assert.match(await evaluate(`document.querySelector('${daily} .report-glance').textContent`), /2 new recruitment emails.*1 status change.*2 urgent items/s);
    assert.match(await evaluate(`document.querySelector('${daily} .report-block[data-kind="urgent"]').textContent`), /Harbor Circuit interview slot/);
    assert.equal(await evaluate(`document.querySelector('${daily} .report-block[data-kind="urgent"] button.report-record').textContent`), 'Harbor Circuit');
    assert.equal(await evaluate('document.querySelectorAll(".report img,.report script").length'), 0, 'stored markup is not rendered');
    assert.match(await evaluate(`document.querySelector('${daily} .report-block[data-kind="urgent"]').textContent`), /<img src=x onerror=alert\(1\)>/);
    assert.ok(!(await evaluate(`[...document.querySelectorAll('${daily} .report-block')].some(b=>b.textContent.includes('FictionalPreviewOnly'))`)), 'dashboard self-link hidden');
    assert.equal(await evaluate(`document.querySelector('${daily} .report-tech').open`), false, 'run details collapsed');
    assert.match(await evaluate(`document.querySelector('${daily} .report-tech').textContent`), /Not delivered \(Remote Control inactive\)/);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll('${research} .report-block')].map(b=>b.dataset.kind)`), ['urgent', 'opportunities', 'discovery', 'system']);
    assert.match(await evaluate(`document.querySelector('${research} .report-counts').textContent`), /Alerts seen6.*Digest emails opened2/s);
    assert.equal(await evaluate(`document.querySelectorAll('${research} .report-block[data-kind="opportunities"] li li').length`), 1, 'nested bullet kept');
    assert.ok(await evaluate(`[...document.querySelectorAll('.report a')].length>=2&&[...document.querySelectorAll('.report a')].every(a=>a.protocol==='https:')`), 'only https links');
    assert.match(await evaluate(`document.querySelector('${research} .report-block[data-kind="opportunities"] table').textContent`), /Fictional Larch · Process Intern.*Fictional Wren · Product Intern/s);
    assert.equal(await evaluate(`[...document.querySelectorAll('${research} table a')].map(a=>a.textContent).join('|')`), 'Fictional Larch · Process Intern', 'unsafe lead URL not linked');
    await evaluate(`(()=>{const d=document.querySelector('.operations-briefings details[data-label="Latest research report"]');d.open=true;d.scrollIntoView({block:"start"})})()`);
    await capture('briefing-report.png');
    await evaluate(`document.querySelector('.operations-briefings details[data-label="Latest research report"]').open=false`);

    // Contextual panels: record link opens, outside click closes, Escape closes, unsaved changes need a second attempt.
    const panelOpen = () => evaluate('!document.querySelector("#panel").hidden');
    await evaluate(`document.querySelector('${daily} button.report-record').click()`);
    await waitFor(() => evaluate('!document.querySelector("#panel").hidden&&document.querySelector("#panel").textContent.includes("Harbor Circuit")'), 'record panel from briefing');
    await evaluate('document.querySelector("#panel h3").click()');
    assert.equal(await panelOpen(), true, 'click inside keeps the panel');
    await evaluate('document.querySelector(".operations-briefings h2").click()');
    assert.equal(await panelOpen(), false, 'outside click closes a read-only panel');
    await evaluate(`document.querySelector('${daily} button.report-record').click()`);
    await waitFor(panelOpen, 'panel reopened');
    await evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
    assert.equal(await panelOpen(), false, 'Escape closes');
    // Regression (v5 defect): a value the page presets, without the owner touching it, must not count as unsaved.
    await evaluate(`document.querySelector('${daily} button.report-record').click()`);
    await waitFor(panelOpen, 'panel for preset-value check');
    await evaluate(`(()=>{const s=document.createElement("select");s.innerHTML="<option>a</option><option>b</option>";document.querySelector("#panel").append(s);s.selectedIndex=1})()`);
    await evaluate('document.querySelector(".operations-briefings h2").click()');
    assert.equal(await panelOpen(), false, 'preset values do not block a single outside click');
    await open('#active', 'Harbor Circuit');
    await evaluate('document.querySelectorAll("#view .record-row[data-panel-key]")[0].click()');
    await waitFor(panelOpen, 'first record panel');
    const firstKey = await evaluate('document.querySelectorAll("#view .record-row[data-panel-key]")[0].getAttribute("data-panel-key")');
    await evaluate('document.querySelectorAll("#view .record-row[data-panel-key]")[1].click()');
    const secondKey = await evaluate('document.querySelectorAll("#view .record-row[data-panel-key]")[1].getAttribute("data-panel-key")');
    assert.notEqual(firstKey, secondKey);
    assert.equal(await evaluate(`!document.querySelector("#panel").hidden&&document.querySelector('#view [data-panel-key="${secondKey}"]').getAttribute("aria-expanded")`), 'true', 'another record switches directly');
    const scrollBefore = await evaluate('window.scrollY');
    await evaluate(`(()=>{const t=document.querySelector('#panel textarea[aria-label="Your notes"]');t.closest("details").open=true;t.focus();t.value=t.value+" unsaved fictional note";t.dispatchEvent(new Event("input",{bubbles:true}))})()`);
    await evaluate('document.querySelector("#view .section-nav, #view h1, .page-head").click()');
    assert.equal(await panelOpen(), true, 'outside click keeps a panel with unsaved changes');
    assert.match(await evaluate('document.querySelector("#toast").textContent'), /unsaved changes/i);
    await evaluate('document.querySelectorAll("#view .record-row[data-panel-key]")[0].click()');
    assert.equal(await evaluate(`document.querySelector('#view [data-panel-key="${secondKey}"]').getAttribute("aria-expanded")`), 'true', 'switch is held while unsaved');
    assert.match(await evaluate('document.querySelector("#toast").textContent'), /repeat to discard/);
    await evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
    assert.equal(await panelOpen(), false, 'a repeated attempt within the warning window discards');
    await evaluate('document.querySelectorAll("#view .record-row[data-panel-key]")[0].click()');
    await waitFor(panelOpen, 'clean panel');
    await evaluate(`(()=>{const t=document.querySelector('#panel textarea[aria-label="Your notes"]');t.closest("details").open=true;t.focus();t.value=t.value+" second fictional note";t.dispatchEvent(new Event("input",{bubbles:true}))})()`);
    await evaluate('document.querySelector(".panel-close").click()');
    assert.equal(await panelOpen(), true, 'X warns first when unsaved');
    await evaluate('document.querySelector(".panel-close").click()');
    assert.equal(await panelOpen(), false, 'X again discards');
    assert.equal(await evaluate('window.scrollY'), scrollBefore, 'scroll position kept');

    // Compact automation status in the header (2 Dec 2026, replaces the Sync now panel): active run first, then health.
    await evaluate('location.hash="#today"');
    await waitFor(() => evaluate('!!document.querySelector("#view .today-briefing")'), 'Today without Sync now');
    assert.equal(await evaluate('document.querySelectorAll(".sync-now,.sync-body").length'), 0, 'Sync now panel removed');
    await evaluate(`(async()=>{const db=await window.claude.use('db');await db.doc('meta/lock').set({holder:'run-fictional-manual',expires_at:new Date(Date.now()+600000).toISOString()})})()`);
    await waitFor(() => evaluate('document.querySelector("#sync-status .sync-label")?.textContent==="Update running"'), 'active run indicator');
    assert.equal(await evaluate('!!document.querySelector("#sync-status .sync-dot.busy")'), true);
    assert.match(await evaluate('document.querySelector("#sync-status").title'), /automated update is running.*Wait before editing/);
    await evaluate(`(async()=>{const db=await window.claude.use('db');await db.doc('meta/lock').set({holder:null,expires_at:null})})()`);
    await waitFor(() => evaluate('document.querySelector("#sync-status .sync-label")?.textContent==="System issue"'), 'run indicator cleared');
    assert.match(await evaluate('document.querySelector("#sync-status").title'), /System issue: calendar/);
    await evaluate('document.querySelector("#add-menu summary").click();document.querySelector("#add-menu a[href=\"#add-screenshot\"]").click()'.replaceAll('href="#add-screenshot"', "href='#add-screenshot'"));
    await waitFor(() => evaluate('location.hash==="#add-screenshot" && !document.querySelector("#intake-screenshot").hidden'), 'screenshot handoff');
    await open('#add-manual', 'Save application draft');
    assert.equal(await evaluate('!document.querySelector("#intake-manual").hidden && document.querySelector("#intake-links").hidden'), true);
    await evaluate(`(()=>{const form=document.querySelector('#intake-manual');
      for(const [name,value] of Object.entries({employer:'Fictional Foundry',role:'Systems Process Intern',requisition:'FF-17',applied:'2027-01-15'}))
      form.elements[name].value=value;
      form.requestSubmit()})()`);
    await open('#outbox', 'Fictional Foundry');
    await evaluate(`(()=>{
      [...document.querySelectorAll('button')].find(b=>b.textContent==='Simulate Claude receipt').click();
      document.querySelector('#intake-receipt').requestSubmit()})()`);
    await waitFor(() => evaluate('document.querySelector("#intake-status").textContent.includes("1 newly processed")'), 'draft receipt');
    await open('#active', 'Fictional Foundry');
    console.log('PASS lifecycle, discovery, future, history, profile, system health and simulated intake');

    await open('?state=interrupt#add-url', 'Save URLs');
    await evaluate(`(()=>{const field=document.querySelector('#intake-urls');
      field.value='https://careers.example.test/vacancies/v01\\nhttps://careers.example.test/new-listing';
      document.querySelector('#intake-links').requestSubmit()})()`);
    await open('?state=interrupt#outbox','Pending drafts');
    await evaluate(`(()=>{
      [...document.querySelectorAll('button')].find(button=>button.textContent==='Simulate interrupted batch').click();
      document.querySelector('#intake-receipt').requestSubmit()})()`);
    assert.match(await evaluate('document.querySelector("#intake-summary").textContent'), /Pending drafts \(1\)/);
    await open('?state=interrupt#all', 'Cedar Meridian');
    await evaluate('(()=>{const sort=document.querySelector("#f-sort");sort.value="employer";sort.dispatchEvent(new Event("input"))})()');
    assert.equal(await evaluate(`(()=>{const titles=[...document.querySelectorAll('#view .t')].map(item=>item.textContent.split(' · ')[0].trim());
      return titles.length===40&&titles.every((item,i)=>i===0||titles[i-1].localeCompare(item)<=0)})()`), true);
    console.log('PASS interrupted batch preserves omitted drafts and employer sorting works');

    await open('#today','Complete systems case assessment');
    await evaluate('[...document.querySelectorAll(".action-row")].find(a=>a.textContent.includes("Complete systems case assessment")).click();[...document.querySelectorAll("#panel button")].find(b=>b.textContent==="Record assessment done").click()');
    await waitFor(() => evaluate('document.querySelector("#panel").hidden && ![...document.querySelectorAll(".action-row")].some(a=>a.textContent.includes("Complete systems case assessment"))'), 'complete only selected reminder');
    assert.match(await evaluate('document.querySelector("#view").textContent'), /Confirm functional consulting interview/);
    await open('#active', 'Grove & Vale');
    const completed = await evaluate('[...document.querySelectorAll("#view .row")].find(row=>row.textContent.includes("Grove & Vale")).textContent');
    assert.match(completed,/Assessment invited/);
    assert.doesNotMatch(completed, /Complete .* assessment|Today/);
    console.log('PASS confirmed reminder completion does not reappear from the record deadline');

    await open('#today','Overdue reviews');
    await evaluate('document.querySelector(".today-reviews a").click()');
    await waitFor(()=>evaluate('location.hash==="#lifecycle-reviews"&&document.querySelector(".full-actions").textContent.includes("Ashfield Bearings")'),'open all reviews from Today');
    const resumed = await evaluate(`(async()=>{
      const db=await window.claude.use('db');
      const followup=[...document.querySelectorAll('.action-row')].find(row=>row.textContent.includes('Ashfield Bearings')&&row.textContent.includes('Decide whether'));
      const id=followup.getAttribute('data-panel-key');
      const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      await db.doc('reminders/'+id).update({status:'deferred',defer_until:today});
      return {id};
    })()`);
    const resumedSelector=JSON.stringify(`.action-row[data-panel-key="${resumed.id}"]`);
    assert.match(await evaluate(`document.querySelector(${resumedSelector}).closest('section').querySelector('h2').textContent`),/Reviews due today/);
    await evaluate(`document.querySelector(${resumedSelector}).click()`);
    assert.match(await evaluate('document.querySelector("#panel").textContent'),/Record follow-up review.*Contact the employer separately/s);
    await evaluate(`(async()=>{
      const db=await window.claude.use('db');
      await db.doc('records/application-3').update({recruitment_timeline:{contact:'do_not_contact'}});
    })()`);
    await waitFor(()=>evaluate(`!document.querySelector(${resumedSelector})&&document.querySelector('#panel').hidden`),'disqualified follow-up disappears');
    console.log('PASS resumed review uses its deferred date and becomes unavailable when no-contact evidence applies');

    await open('?state=readonly#all', 'Read-only view');
    assert.equal(await evaluate('document.querySelector("#btn-import-json").disabled'), true);
    await waitFor(()=>evaluate('[...document.querySelectorAll("#view .row")].some(row=>row.textContent.includes("Harbor Circuit"))'),'read-only record loads');
    await evaluate('[...document.querySelectorAll("#view .row")].find(row=>row.textContent.includes("Harbor Circuit")).click()');
    assert.equal(await evaluate('[...document.querySelectorAll("#panel button")].find(b=>b.textContent==="Update status").disabled'),true);
    await open('?state=empty#all', 'No records in this view yet.');
    await open('?state=cached#all', 'Showing cached records');
    await open('?state=error#today', 'could not open the recruitment database connection');
    assert.equal(await evaluate('document.querySelectorAll("#banner .banner").length===1 && !document.querySelector("#view").textContent && document.querySelector("#status").hidden'), true);
    assert.equal(await evaluate('document.querySelector("#banner button").textContent'), 'Retry');
    await capture('spacious-connection.png');
    await open('?state=slow#today', 'Connecting to your recruitment database');
    await waitFor(() => evaluate('document.querySelector("#banner").textContent.includes("has not answered")'), 'visible slow-connection warning', 100);
    console.log('PASS read-only, empty, stale cache, failure and delayed connection states');
    await open('?state=conflict#active', 'Verify application details');
    assert.match(await evaluate('[...document.querySelectorAll("#view .row")].find(row=>row.textContent.includes("Cobalt Archive")).textContent'), /Review the written offer/);
    assert.doesNotMatch(await evaluate('document.querySelector("#view").textContent'), /Await the employer update|Urgent response/);
    await evaluate('[...document.querySelectorAll("#view .row")].find(row=>row.textContent.includes("Verify application details")).click()');
    assert.match(await evaluate('document.querySelector("#panel").textContent'), /marked urgent.*Check the source/);
    await evaluate('document.querySelector("#panel .panel-close").click()');
    await open('?state=conflict#today', 'Review status');
    assert.match(await evaluate('document.querySelector(".today-primary").textContent'), /Needs checking.*Review status/s);
    await client.send('Emulation.setEmulatedMedia',{ features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.equal(await evaluate('matchMedia("(prefers-reduced-motion: reduce)").matches && getComputedStyle(document.querySelector(".action-row")).transitionDuration==="0s"'), true);
    await evaluate('document.querySelector(".today-primary a").click()');
    await waitFor(()=>evaluate('location.hash==="#action-list"&&document.querySelector(".full-actions").textContent.includes("Review the written offer")'),'offer remains reachable in full priorities with ambiguous status');
    console.log('PASS conflicting queue evidence, compact copy and dates, sheet keyboard navigation, filters at 320/390px and reduced motion');

    const componentViews = [
      ['#today','Complete systems case assessment','today','.today-primary .record-row'],
      ['#active','Harbor Circuit','applications','.application-groups .record-row'],
      ['#lifecycle-reviews','Upcoming reviews','reviews','.full-actions .record-row'],
    ];
    await open('#today','Complete systems case assessment');
    // The picture comparison uses untouched fixtures in this isolated test profile.
    await evaluate('sessionStorage.clear();localStorage.clear()');
    await client.send('Page.reload');
    await waitFor(()=>evaluate('document.querySelector(".today-primary .record-row")?.textContent.includes("Complete systems case assessment")'),
      'fresh fixtures after exercising writes');
    for (const theme of ['light','dark']) {
      await client.send('Emulation.setEmulatedMedia',{ features: [{ name:'prefers-reduced-motion',value:'reduce' }] });
      if(theme==='dark'){
        await evaluate('document.querySelector("#theme-toggle").click()');
        assert.equal(await evaluate('document.querySelector("#theme-toggle").getAttribute("aria-label")'),'Switch to light mode');
        await client.send('Page.reload');
        await waitFor(()=>evaluate('document.documentElement.getAttribute("data-theme")==="dark"'),'dark mode survives reload');
      }
      await size(1440,1000);
      let inset;
      for (const [route,marker,name,selector] of componentViews) {
        await open(route,marker);
        await evaluate('scrollTo(0,0)');
        assert.equal(await evaluate('getComputedStyle(document.documentElement).colorScheme'),theme);
        const result=await waitFor(()=>evaluate(`(()=>{const row=document.querySelector(${JSON.stringify(selector)});
          if(!row)return false;
          const sample=document.createElement('span');sample.style.color='var(--level-2)';
          document.body.append(sample);const fill=getComputedStyle(sample).color;sample.remove();
          const css=getComputedStyle(row);
          return css.backgroundColor===fill&&{fill,height:css.minHeight,padding:css.paddingInlineStart}
        })()`),theme+' '+name+' inset fill settles');
        inset??=result.fill;
        assert.equal(result.fill,inset, 'All selectable records share the inset fill');
        assert.equal(result.height,'56px');
        assert.equal(result.padding,'12px');
        await capture('components-'+theme+'-'+name+'.png');
        if (name==='today') {
          const row=JSON.stringify(selector);
          const box=await evaluate(`(()=>{const rect=document.querySelector(${row}).getBoundingClientRect();
            return {x:Math.round(rect.left+24),y:Math.round(rect.top+24)}})()`);
          await client.send('Input.dispatchMouseEvent',{type:'mouseMoved',...box});
          await waitFor(()=>evaluate(`getComputedStyle(document.querySelector(${row})).backgroundColor!==${JSON.stringify(result.fill)}`),
            theme+' hover has separate fill');
          await client.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:3,y:80});
          await key('Tab');
          assert.equal(await evaluate(`(()=>{const record=document.querySelector(${row});record.focus();
            return record.matches(':focus-visible')&&getComputedStyle(record).outlineStyle==='solid'})()`),true);
          await evaluate(`document.querySelector(${row}).click()`);
          await waitFor(()=>evaluate(`document.querySelector(${row}).getAttribute('aria-expanded')==='true'`),theme+' selected row opens');
          assert.notEqual(await evaluate(`getComputedStyle(document.querySelector(${row})).boxShadow`),'none');
          await key('Escape');
        }
      }
      assert.equal(await evaluate('[...document.querySelectorAll(".full-actions h2")].map(node=>node.textContent).join("|")'),
        'Overdue reviews|Reviews due today|Upcoming reviews');
      assert.equal(await evaluate('!document.querySelector(".full-actions [data-kind=review] .action-date.urgent")'),true);
      await evaluate('[...document.querySelectorAll(".full-actions h2")].find(h=>h.textContent==="Upcoming reviews").closest("section").scrollIntoView()');
      await capture('components-'+theme+'-upcoming.png');
      await size(320,800);
      assert.equal(await evaluate('getComputedStyle(document.body).fontSize'),'14px');
      for (const [route,marker] of componentViews) {
        await open(route,marker);
        assert.equal(await noOverflow(),true,theme+' '+route+' at 320px');
      }
    }
    await evaluate('document.querySelector("#theme-toggle").click()');
    assert.equal(await evaluate('getComputedStyle(document.documentElement).colorScheme'),'light');
    console.log('PASS shared inset rows, review sections, light and dark render, and narrow widths');

    await open('#action-list','Priority actions');
    await waitFor(()=>evaluate('!!document.querySelector(".full-actions .action-row")'),'UI-01 fictional rows loaded');
    await evaluate(`(async()=>{
      const db=await window.claude.use('db');
      const now=Date.now();
      await db.doc('reminders/preview-assessment').update({due:new Date(now-86400000).toISOString(),deadline_kind:'explicit'});
      await db.doc('reminders/preview-interview').update({due:new Date(now+86400000).toISOString(),deadline_kind:'estimated'});
      await db.doc('reminders/preview-offer').update({due:new Date(now+3600000).toISOString(),deadline_kind:'explicit',
        title:'Review the complete written offer and verify the graduate programme placement conditions',
        action:'Compare the placement terms against the internship requirements and check the employer’s written response before making a decision.'});
      await db.doc('records/application-10').update({
        employer:'Cobalt Archive Centre for International Sustainable Transport and Systems Research',
        role:'Enterprise Transformation and Cross-Border Operations Analyst Intern'
      });
    })()`);
    assert.equal(await evaluate(`(()=> {
      const date=id=>document.querySelector('[data-panel-key="'+id+'"] .action-date');
      return date('preview-assessment').classList.contains('urgent')&&date('preview-interview').classList.contains('estimated')&&
        /^((Today|Tomorrow) · )?\\d{2}:\\d{2}$/.test(date('preview-offer').textContent);
    })()`),true);
    await evaluate('document.querySelector(".full-actions [data-panel-key=preview-offer]").click()');
    assert.match(await evaluate('document.querySelector("#panel").textContent'),/Employer deadline.*Confirmed/s);
    await evaluate('document.querySelector("#panel .panel-close").click()');

    const layoutViews=[
      ['#action-list','Priority actions','.full-actions .action-row'],
      ['#lifecycle-reviews','Reviews due','.full-actions [data-kind="review"] .action-row'],
      ['#today','Action required','.today-schedule .action-row'],
      ['#apply','Ready to review','.recommendation-group .record-row'],
    ];
    let verified=0;
    for(const theme of ['light','dark']){
      if(theme==='dark')await evaluate('document.querySelector("#theme-toggle").click()');
      for(const [width,zoom] of [[1280,1],[1440,1],[1920,1],[1280,1.25],[1440,1.25],[1920,1.25],[320,1],[390,1]]){
        await client.send('Emulation.setDeviceMetricsOverride',{
          width:width/zoom,height:zoom===1?900:720,deviceScaleFactor:zoom,mobile:false
        });
        for(const [route,marker,selector] of layoutViews){
          await open(route,marker);
          await waitFor(()=>evaluate('!!document.querySelector('+JSON.stringify(selector)+')'),route+' rows');
          const disclosure=route==='#today'?'#more-upcoming':route==='#apply'?'.more-opportunities':null;
          if(disclosure)await evaluate(`(() => {
            const details=document.querySelector(${JSON.stringify(disclosure)});
            if(details&&!details.open)details.querySelector('summary').click();
          })()`);
          const context={selector,priority:route==='#action-list',stacked:width<650};
          assert.deepEqual(await evaluate(`(${priorityLayoutErrors})(${JSON.stringify(context)})`),[],
            theme+' '+width+'px '+Math.round(zoom*100)+'% '+route);
          verified++;
          if(context.priority){
            assert.equal(await evaluate(`(()=>{
              const back=document.querySelector('.back-to-today');
              return back.textContent.startsWith('←')&&back.getBoundingClientRect().width<200;
            })()`),true);
            if(theme==='light'&&width===1440&&zoom===1)await capture('ui-01-corrected-light.png');
            if(theme==='dark'&&width===1280&&zoom===1.25)await capture('ui-01-corrected-dark-125.png');
            if(theme==='light'&&width===390)await capture('ui-01-corrected-narrow.png');
          }
        }
      }
    }
    console.log('PASS UI-01: '+verified+' view, width, zoom and theme combinations with no overlap or clipped text');
    const uncaught = client.events.filter(e => e.method === 'Runtime.exceptionThrown')
      .map(e => e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text);
    const consoleErrors = client.events.filter(e => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error').length;
    assert.deepEqual(uncaught, [], 'uncaught page exceptions during the whole run');
    console.log('PASS no uncaught page exceptions (' + consoleErrors + ' console.error calls)');
  } finally {
    client?.close();
    browser?.kill();
    preview.kill();
    const tempRoot = fs.realpathSync(os.tmpdir());
    const checked = fs.realpathSync(temp);
    if (path.dirname(checked) === tempRoot && path.basename(checked).startsWith('p3-preview-test-')) {
      try { fs.rmSync(checked, { recursive: true }); } catch {}
    }
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { waitFor, ephemeralPort, protocol };
