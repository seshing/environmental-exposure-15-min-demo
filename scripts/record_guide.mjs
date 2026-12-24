// Records the three guide clips by operating the real page in headless Chrome, one frame at a time.
// Needs Node 22+, Google Chrome and ffmpeg.
//   python3 -m http.server 8876 --directory dist
//   node scripts/record_guide.mjs national|city|building <output folder> [fps] [scale]
// The step times printed at the end belong in the `steps` list of dist/guide.js.
import {spawn} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const [scene, output, fpsArgument = '30', scaleArgument = '2.25'] = process.argv.slice(2);
const FPS = Number(fpsArgument), SCALE = Number(scaleArgument), WIDTH = 960, HEIGHT = 600, OUTPUT_WIDTH = 1440;
const SPEED = 1.5, RATE = FPS * SPEED; // the clips play faster than the actions were recorded; no frame is dropped
const PAGE = process.env.GUIDE_PAGE || 'http://localhost:8876/';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const CITY = '37980'; // Philadelphia

// Runs before the page: a clock that can be stepped, access to the map, and the drawn pointer.
function prepare() {
  const realNow = performance.now.bind(performance), realFrame = window.requestAnimationFrame.bind(window);
  let manual = false, clock = 0, id = 0;
  const queue = new Map();
  const now = () => manual ? clock : realNow();
  performance.now = now;
  window.requestAnimationFrame = callback => { queue.set(++id, callback); return id; };
  window.cancelAnimationFrame = key => queue.delete(key);
  const drain = () => { const calls = [...queue]; for (const [key, call] of calls) if (queue.delete(key)) call(now()); };
  (function live() { if (!manual) { drain(); realFrame(live); } })();
  window.__manual = () => { clock = realNow(); manual = true; };
  window.__step = ms => {
    clock += ms;
    drain();
    for (const animation of document.getAnimations()) {
      const end = animation.effect?.getComputedTiming().endTime;
      const time = Number(animation.currentTime || 0) + ms;
      if (animation.playState === 'running') animation.pause();
      if (Number.isFinite(end) && time >= end) animation.finish(); else animation.currentTime = time;
    }
  };
  let library;
  Object.defineProperty(window, 'maplibregl', {configurable: true, get: () => library, set(value) {
    library = {...value, Map: class extends value.Map { constructor(options) { super(options); window.__map = this; } }};
  }});
  try { localStorage.setItem('voxcity-guide-seen', '1'); } catch {}
  // Cut a frame to the camera's view with sub-pixel positions, so slow moves stay smooth.
  window.__cut = async (data, [x, y, width], outputWidth) => {
    const image = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + data)).blob());
    const k = image.width / innerWidth, ratio = image.height / image.width;
    const canvas = window.__canvas ||= document.createElement('canvas'), context = canvas.getContext('2d');
    canvas.width = outputWidth; canvas.height = Math.round(outputWidth * ratio);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, x * k, y * k, width * k, width * ratio * k, 0, 0, canvas.width, canvas.height); image.close();
    return canvas.toDataURL('image/jpeg', .95).split(',')[1]; // toBlob would wait for an idle moment
  };
  window.__overlay = () => {
    const layer = document.createElement('div');
    layer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none';
    layer.innerHTML = `
      <div id="__mark" style="position:absolute;box-sizing:border-box;border:2.5px solid #17806c;box-shadow:0 0 0 2px #fff,0 0 0 7px #17806c38;opacity:0"></div>
      <div id="__ring" style="position:absolute;box-sizing:border-box;width:64px;height:64px;margin:-32px;border-radius:50%;border:3px solid #17806c;background:#17806c38;box-shadow:0 0 0 2px #fffc;opacity:0"></div>
      <svg id="__cursor" width="34" height="34" viewBox="0 0 24 24" style="position:absolute;filter:drop-shadow(0 2px 3px #0005);transform-origin:4px 3px">
        <path d="M4 2.5v16.2l4.3-3.9 2.8 6.4 3-1.3-2.8-6.2 5.9-.4z" fill="#1f2c27" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
    document.body.append(layer);
  };
  window.__draw = s => {
    const cursor = document.getElementById('__cursor'), ring = document.getElementById('__ring'), mark = document.getElementById('__mark');
    cursor.style.left = s.x - 5.5 + 'px'; cursor.style.top = s.y - 3.5 + 'px'; cursor.style.scale = String(s.press / s.zoom ** .7);
    ring.style.left = s.ringX + 'px'; ring.style.top = s.ringY + 'px'; ring.style.opacity = String(s.ringOpacity); ring.style.scale = String(s.ringScale);
    mark.style.opacity = String(s.markOpacity);
    if (s.mark) {
      const [l, t, w, h, r, gap = 4] = s.mark, grow = gap + 8 * (1 - s.markOpacity);
      Object.assign(mark.style, {left: l - grow + 'px', top: t - grow + 'px', width: w + 2 * grow + 'px', height: h + 2 * grow + 'px', borderRadius: r + grow + 'px'});
    }
  };
}

const profile = mkdtempSync(join(tmpdir(), 'guide-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', '--force-device-scale-factor=' + SCALE, '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
  '--hide-scrollbars', '--use-angle=metal', '--enable-gpu', `--window-size=${WIDTH},${HEIGHT}`, 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function finish(code) {
  const closed = new Promise(resolve => chrome.once('exit', resolve));
  chrome.kill(); await Promise.race([closed, wait(3000)]);
  rmSync(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  process.exit(code);
}
process.on('unhandledRejection', error => { console.error(error); finish(1); });

const browserUrl = await new Promise((resolve, reject) => {
  let text = '';
  chrome.stderr.on('data', data => { text += data; const found = text.match(/ws:\/\/\S+/); if (found) resolve(found[0]); });
  setTimeout(() => reject(Error('Chrome did not start')), 15000);
});
const targets = await (await fetch(`http://${new URL(browserUrl).host}/json`)).json();
const socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
await new Promise(resolve => socket.addEventListener('open', resolve, {once: true}));
let messageId = 0;
const pending = new Map();
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.method === 'Runtime.exceptionThrown') console.error('page:', message.params.exceptionDetails.exception?.description);
  const request = pending.get(message.id);
  if (request) { pending.delete(message.id); message.error ? request.reject(Error(message.error.message)) : request.resolve(message.result); }
});
const send = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++messageId, {resolve, reject}); socket.send(JSON.stringify({id: messageId, method, params})); });
async function run(code) {
  const result = await send('Runtime.evaluate', {expression: code, awaitPromise: true, returnByValue: true});
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function until(code, limit = 40000) {
  const start = Date.now();
  while (!await run(code)) { if (Date.now() - start > limit) throw Error('Timed out: ' + code); await wait(80); }
}

// ---- drawing one frame after another ----
const frames = join(output, scene);
rmSync(frames, {recursive: true, force: true}); mkdirSync(frames, {recursive: true});
const view = {zoom: 1, x: 560, y: 470, press: 1, ringX: 0, ringY: 0, ringOpacity: 0, ringScale: 1, mark: null, markOpacity: 0};
const chapters = [];
let camera = [0, 0, WIDTH], cameraMove = null;
let count = 0, ringStart = null, held = 'none', markTarget = 0;
const seconds = () => count / FPS;
const ease = t => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
const SETTLED = "document.getElementById('loading').hidden&&window.__map.areTilesLoaded()";
// The camera frames part of the page; close-ups are cut from the high-resolution picture afterwards.
function closeUp(x, y, zoom, duration = .9) {
  const width = WIDTH / zoom, height = HEIGHT / zoom, clamp = (value, max) => Math.max(0, Math.min(max, value));
  cameraMove = {from: camera, to: [clamp(x - width / 2, WIDTH - width), clamp(y - height / 2, HEIGHT - height), width], start: seconds(), duration};
}
const wholeView = (duration = 1) => closeUp(0, 0, 1, duration);
async function frame() {
  if (cameraMove) {
    const t = Math.min(1, (seconds() - cameraMove.start + 1 / FPS) / cameraMove.duration), k = ease(t);
    camera = cameraMove.from.map((value, i) => value + (cameraMove.to[i] - value) * k);
    if (t === 1) cameraMove = null;
  }
  view.zoom = WIDTH / camera[2];
  if (ringStart !== null) {
    const t = (seconds() - ringStart) / .75;
    if (t >= 1) { ringStart = null; view.ringOpacity = 0; }
    else { view.ringScale = .25 + 1.15 * (1 - (1 - t) ** 3); view.ringOpacity = 1 - t ** 2; }
  }
  view.markOpacity += (markTarget - view.markOpacity) * (1 - Math.exp(-14 / FPS));
  await run(`__step(${1000 / FPS});__draw(${JSON.stringify(view)})`);
  // Downloads take no time in the clip: hold the clock until the picture is complete.
  for (let i = 0; i < 400 && !await run(SETTLED); i++) { await wait(15); await run('__step(0)'); }
  const {data} = await send('Page.captureScreenshot', {format: 'jpeg', quality: 96});
  const cut = await run(`__cut(${JSON.stringify(data)},${JSON.stringify(camera)},${OUTPUT_WIDTH})`);
  writeFileSync(join(frames, String(count++).padStart(5, '0') + '.jpg'), Buffer.from(cut, 'base64'));
}
async function hold(duration) { for (let i = Math.round(duration * FPS); i > 0; i--) await frame(); }
const mouse = (type, options = {}) => send('Input.dispatchMouseEvent', {type, x: view.x, y: view.y, button: held, buttons: held === 'right' ? 2 : held === 'left' ? 1 : 0, ...options});
async function move(x, y, duration = .9) {
  const fromX = view.x, fromY = view.y, total = Math.max(1, Math.round(duration * FPS));
  for (let i = 1; i <= total; i++) {
    const t = ease(i / total);
    view.x = fromX + (x - fromX) * t; view.y = fromY + (y - fromY) * t;
    await mouse('mouseMoved'); await frame();
  }
}
const box = selector => run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height,parseFloat(getComputedStyle(e).borderRadius)||6]})()`);
const project = (lng, lat) => run(`(()=>{const p=__map.project([${lng},${lat}]);return [p.x,p.y]})()`);
function mark(area) { if (area) { view.mark = area; view.markOpacity = 0; markTarget = 1; } else markTarget = 0; }
const around = ([x, y], radius) => [x - radius, y - radius, radius * 2, radius * 2, radius];
async function click() {
  view.press = .8; await frame(); if (FPS > 15) await frame();
  view.ringX = view.x; view.ringY = view.y; ringStart = seconds();
  await mouse('mousePressed', {button: 'left', buttons: 1, clickCount: 1});
  await mouse('mouseReleased', {button: 'left', buttons: 0, clickCount: 1});
  view.press = 1; mark(null);
}
async function press(selector, duration = .9, frameSelector = selector, zoom = 0) {
  const area = await box(selector);
  if (zoom) closeUp(area[0] + area[2] / 2, area[1] + area[3] / 2, zoom, duration);
  // A tighter outline inside a button group; the pointer stays clear of the label.
  mark([...await box(frameSelector), frameSelector === selector ? 1 : 4]);
  await move(area[0] + area[2] * .8, area[1] + area[3] * .78, duration); await hold(.45); await click();
}
const step = text => { chapters.push([Math.floor(count / RATE * 100) / 100, text]); };
async function start(hash) {
  await send('Page.enable'); await send('Runtime.enable');
  // The scale is set when Chrome starts: setting it here makes every screenshot send a false pointer position.
  await send('Emulation.setDeviceMetricsOverride', {width: WIDTH, height: HEIGHT, deviceScaleFactor: 0, mobile: false});
  await send('Page.addScriptToEvaluateOnNewDocument', {source: `(${prepare})()`});
  await send('Page.navigate', {url: PAGE + hash});
  await until("!!(window.__map&&document.querySelector('#city-options button')&&document.getElementById('loading').hidden&&__map.loaded())");
  await wait(1800);
  await until("document.getElementById('loading').hidden&&__map.areTilesLoaded()&&!__map.isMoving()");
  await run("__overlay();document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');document.querySelector('.maplibregl-ctrl-attrib')?.removeAttribute('open')");
}

// ---- the three clips ----
const scenes = {
  async national() {
    await start('');
    await run('__map.jumpTo({center:[-106.03,35.28],zoom:2.97});__manual()');
    step('Switch between City profile and Local trade-off');
    await hold(.7); await press('#local-mode', .9, '#local-mode', 1.7); await hold(.35); wholeView(); await hold(2.3); await press('#profile-mode', .7); await hold(1.1);
    step('Point at a color to find cities with the same profile');
    const cells = '#overview-legend [data-color]:nth-child';
    let area = await box(cells + '(9)'); mark([...area, 3]); closeUp(area[0], area[1], 1.7);
    // Come in from the side and then go to the next color up, so no other color lights up on the way.
    await move(area[0] + 75, area[1] + area[3] * .6, .7); await move(area[0] + area[2] * .6, area[1] + area[3] * .6, .4); mark(null); await hold(.6); wholeView(); await hold(2);
    area = await box(cells + '(6)'); mark([...area, 3]); await move(area[0] + area[2] * .6, area[1] + area[3] * .6, .4); mark(null); await hold(1.9);
    step('Click a city to open its results');
    const point = await run(`(async()=>{const d=await (await fetch('data/project/cities.geojson')).json();return d.features.find(f=>f.properties.id==='${CITY}').geometry.coordinates})()`);
    const spot = await project(...point);
    closeUp(spot[0] - 60, spot[1], 1.7, 1.2); await move(spot[0], spot[1], 1.2); mark(around(spot, 13)); await hold(1); await click(); await hold(.3); wholeView(); await move(610, 480, .9); await hold(2.1);
  },
  async city() {
    await start('#msa/' + CITY);
    await run('__manual()');
    step('Read how the city compares with others in the U.S.');
    await hold(.5); let area = await box('#city-headline'); mark([area[0] - 3, area[1], area[2] + 6, area[3], 6, 5]);
    closeUp(area[0] + area[2] / 2, area[1] + area[3] / 2 + 30, 1.6); await move(area[0] + area[2] * .9, area[1] + area[3] + 9, .9); await hold(2.6); mark(null); wholeView(); await hold(.5);
    step('Switch the map between walking time and EEI');
    await press('#eei-map', 1.1, '#eei-map', 1.7); await hold(.35); wholeView(); await hold(2.5); await press('#access-map', .8); await hold(1.1);
    step('Click a green point to open its 3D model');
    const point = await run(`(async()=>{const m=await (await fetch('data/project/metros/${CITY}.json')).json(),d=await (await fetch(m.chipsFile||'data/project/washington-chips.geojson')).json(),c=d.features.find(f=>f.properties.available===true).geometry.coordinates.flat(Infinity),x=c.filter((_,i)=>i%2===0),y=c.filter((_,i)=>i%2===1);return [(Math.min(...x)+Math.max(...x))/2,(Math.min(...y)+Math.max(...y))/2]})()`);
    const spot = await project(...point);
    closeUp(spot[0], spot[1], 1.7, 1.1); await move(spot[0], spot[1], 1.1); mark(around(spot, 12)); await hold(1); await click(); await hold(.3); wholeView(); await hold(3.4);
  },
  async building() {
    const chip = await (await fetch(PAGE + 'data/project/index.json')).json().then(data => data.chips.find(item => item.city === CITY).id);
    await start('#chip/' + chip);
    await run('__map.jumpTo({zoom:__map.getZoom()+1.15});__manual()');
    step('Choose Nature view or Openness');
    await hold(.7); await press('#model-metric', .9, '#metric', 1.7); await hold(.5); await press('#model-menu [data-metric="openness"]', .5); await hold(.35); wholeView(); await hold(2.2);
    step('Right-drag to rotate, scroll to zoom');
    await move(600, 380, .8); held = 'right'; await mouse('mousePressed', {button: 'right', buttons: 2, clickCount: 1}); view.press = .85;
    await move(500, 372, 1.8); await mouse('mouseReleased', {button: 'right', buttons: 0, clickCount: 1}); held = 'none'; view.press = 1; await hold(.4);
    await move(520, 330, .4);
    for (let i = 0; i < 1.2 * FPS; i++) { await mouse('mouseWheel', {deltaX: 0, deltaY: -260 / FPS}); await frame(); }
    await hold(.9);
    step('Click a building to compare it with the metro area');
    const spot = await project(-75.18662, 39.94555); // a riverside tower with open surroundings
    spot[1] -= 19;
    closeUp(spot[0], spot[1], 1.7, 1); await move(spot[0], spot[1], 1); mark(around(spot, 18)); await hold(.9); await click(); await hold(.3); wholeView(); await hold(1.8);
    if (await run("document.getElementById('inspector').hidden")) throw Error('No building at the clicked point');
    const panel = await box('#inspector'), ranks = await box('#building-ranks');
    const top = Math.max(0, ranks[1] + ranks[3] + 18 - panel[1] - panel[3]); // scroll just enough to show every scale
    closeUp(panel[0] + panel[2] / 2, panel[1] + panel[3] / 2, 1.4);
    await move(panel[0] + panel[2] * .9, panel[1] + panel[3] * .36, .9);
    for (let i = 1, n = Math.round(.8 * FPS); i <= n; i++) { await run(`document.getElementById('inspector').scrollTop=${top * ease(i / n)}`); await frame(); }
    const area = await box('#building-ranks'); mark([area[0] - 3, area[1] - 1, area[2] + 6, area[3] + 1, 6, 5]); await hold(2.6); mark(null); wholeView(); await hold(1.4);
  },
};
await scenes[scene]();
const length = count / RATE;
await new Promise((resolve, reject) => spawn('ffmpeg', ['-v', 'error', '-y', '-framerate', String(RATE), '-i', join(frames, '%05d.jpg'),
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '28', '-g', String(Math.round(RATE * 1.5)), '-force_key_frames', chapters.map(([time]) => time).join(','), // quick jumps to each step
  '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(output, scene + '.mp4')], {stdio: 'inherit'})
  .on('exit', code => code ? reject(Error('ffmpeg failed')) : resolve()));
console.log(JSON.stringify({scene, length: Number(length.toFixed(2)), chapters}));
await finish(0);
