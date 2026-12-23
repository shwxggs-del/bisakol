const $ = id => document.getElementById(id);
const video = document.querySelector('.input_video');
const bg = $('bgCanvas'), main = $('mainCanvas'), bgCtx = bg.getContext('2d'), ctx = main.getContext('2d');

const MOBILE = matchMedia('(pointer: coarse)').matches;
const SCALE = MOBILE ? 0.5 : 1;          // canvas resolution
const MAX_PARTICLES = MOBILE ? 60 : 250;
const HAND_CONNECTIONS = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
let target = []; // latest tracking result; hands_ glides toward it
const FONT = MOBILE ? 24 : 16;
const TIPS = [4, 8, 12, 16, 20];

const themes = {
  Rainbow:   (t, i, n) => `hsl(${(t*100 + i*(360/n)) % 360},100%,60%)`,
  Cyberpunk: (t, i) => i % 2 === 0 ? '#ff003c' : '#00f0ff',
  Lava:      (t, i) => `hsl(${(10 + i*10) % 40},100%,${50 + Math.sin(t)*10}%)`,
  Ocean:     (t, i) => `hsl(${180 + i*20},100%,60%)`,
  Galaxy:    (t, i) => `hsl(${260 + Math.sin(t*2 + i)*40},100%,65%)`
};
let theme = 'Rainbow', color = themes[theme];

let W, H, columns = [], particles = [], ripples = [], hands_ = [];
let speed = 0, time = 0, last = 0, frames = 0, tracked = 0, fpsAt = 0, frameNo = 0, pinched = [false, false];
let audioCtx, humOsc, humGain;

function resize() {
  W = innerWidth; H = innerHeight;
  for (const c of [bg, main]) {
    c.width = W * SCALE; c.height = H * SCALE;
    c.getContext('2d').setTransform(SCALE, 0, 0, SCALE, 0, 0);
  }
  columns = Array.from({length: Math.floor(W / FONT)}, () => Math.random() * H / FONT);
}
addEventListener('resize', resize);
resize();

// Only touch the DOM when a value changes
const setText = (id, v) => { const e = $(id); if (e.textContent !== String(v)) e.textContent = v; };

document.querySelectorAll('.theme-btn').forEach(b => b.onclick = () => {
  document.querySelector('.theme-btn.active').classList.remove('active');
  b.classList.add('active');
  theme = b.textContent; color = themes[theme];
  document.documentElement.style.setProperty('--accent', color(0, 1, 1));
});

$('startBtn').onclick = () => {
  $('startOverlay').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('themes').classList.remove('hidden');
  initAudio();
  initTracking();
  requestAnimationFrame(render);
};

function initAudio() {
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    humOsc = audioCtx.createOscillator();
    humGain = audioCtx.createGain();
    humOsc.frequency.value = 100;
    humGain.gain.value = 0;
    humOsc.connect(humGain).connect(audioCtx.destination);
    humOsc.start();
  } catch (e) { console.error('Web Audio API failed', e); }
}

function zap() {
  if (!audioCtx) return;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = audioCtx.currentTime;
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(800, t);
  o.frequency.exponentialRampToValueAtTime(40, t + 0.1);
  g.gain.setValueAtTime(0.5, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
  o.connect(g).connect(audioCtx.destination);
  o.start(); o.stop(t + 0.15);
}

function updateHum() {
  if (!humGain) return;
  const hands_ = target;
  const t = audioCtx.currentTime;
  if (hands_.length < 2) return humGain.gain.setTargetAtTime(0, t, 0.1);
  const near = 1 - Math.min(dist(hands_[0][8], hands_[1][8]), 1);
  humOsc.frequency.setTargetAtTime(100 + near * 300, t, 0.1);
  humGain.gain.setTargetAtTime(0.05 + near * 0.15, t, 0.1);
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Match the video's "cover" cropping so effects stay on your fingers in portrait
function toScreen(p) {
  const vw = video.videoWidth || W, vh = video.videoHeight || H, s = Math.max(W / vw, H / vh);
  return { x: (W - vw*s) / 2 + p.x*vw*s, y: (H - vh*s) / 2 + p.y*vh*s };
}

function fade(c, alpha) {
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = `rgba(0,0,0,${alpha})`;
  c.fillRect(0, 0, W, H);
  c.globalCompositeOperation = 'source-over';
}

// Two strokes (wide and faint, then thin) replace the very slow shadowBlur
function glowStroke(style, width) {
  ctx.strokeStyle = style;
  ctx.globalAlpha = 0.25; ctx.lineWidth = width * 3; ctx.stroke();
  ctx.globalAlpha = 1;    ctx.lineWidth = width;     ctx.stroke();
}

function drawRain(step) {
  fade(bgCtx, Math.min((0.15 + Math.min(speed*10, 0.5)) * step, 1));
  bgCtx.fillStyle = color(time, 1, 1);
  bgCtx.font = FONT + 'px monospace';
  const boost = 1 + speed * 100;
  for (let i = 0; i < columns.length; i++) {
    if (Math.random() > 0.95) bgCtx.fillText(String.fromCharCode(0x30A0 + Math.random()*96), i*FONT, columns[i]*FONT);
    columns[i] += Math.random() * boost * step;
    if (columns[i] * FONT > H && Math.random() > 0.9) columns[i] = 0;
  }
}

function drawEffects(step) {
  particles = particles.filter(p => (p.life -= 0.03 * step) > 0);
  for (const p of particles) {
    p.x += p.vx * step; p.y += p.vy * step; p.vy += 0.1 * step;
    ctx.globalAlpha = p.life; ctx.fillStyle = p.color;
    ctx.fillRect(p.x, p.y, p.size, p.size); // much cheaper than arc()
  }
  ripples = ripples.filter(r => (r.life -= 0.03 * step) > 0);
  for (const r of ripples) {
    r.radius += (r.max - r.radius) * Math.min(0.1 * step, 1);
    ctx.globalAlpha = r.life; ctx.strokeStyle = r.color; ctx.lineWidth = 4 * r.life;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.radius, 0, Math.PI*2); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawHands(step) {
  const pts = hands_.map(h => h.map(toScreen));
  pts.forEach((hand, n) => {
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) { ctx.moveTo(hand[a].x, hand[a].y); ctx.lineTo(hand[b].x, hand[b].y); }
    glowStroke(color(time, n, 2), 2);
    TIPS.forEach((tip, i) => {
      const p = hand[tip];
      ctx.fillStyle = '#fff'; ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
      if (particles.length < MAX_PARTICLES && Math.random() < 0.4 * step)
        particles.push({x: p.x, y: p.y, vx: (Math.random()-.5)*8, vy: (Math.random()-.5)*8, life: 1, color: color(time, i, 5), size: Math.random()*4 + 2});
    });
  });
  if (pts.length < 2) return;

  const all = [];
  TIPS.forEach((tip, i) => {
    const a = pts[0][tip], b = pts[1][tip];
    all[i] = a; all[i + 5] = b;
    const col = color(time, i, 5);
    if (dist(a, b) < 150 && Math.random() > 0.5) {
      ctx.beginPath(); ctx.moveTo(a.x, a.y);
      ctx.lineTo((a.x+b.x)/2 + (Math.random()-.5)*50, (a.y+b.y)/2 + (Math.random()-.5)*50);
      ctx.lineTo(b.x, b.y);
      glowStroke('#fff', 3);
    }
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    let style = col;
    if (!MOBILE) {
      style = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      [0, 1, 2].forEach(k => style.addColorStop(k / 2, color(time, i + k, 5)));
    }
    glowStroke(style, 4);
  });

  // Mandala, rotating around the center of the fingertips
  const cx = all.reduce((s, p) => s + p.x, 0) / 10, cy = all.reduce((s, p) => s + p.y, 0) / 10;
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(time * 0.5);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = all[i], b = all[(i+3) % 10];
    ctx.moveTo(a.x - cx, a.y - cy); ctx.lineTo(b.x - cx, b.y - cy);
  }
  ctx.strokeStyle = 'rgba(255,255,255,.2)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
}

function detectGestures() {
  hands_.forEach((h, i) => {
    const pinch = dist(h[4], h[8]) < 0.05;
    if (pinch && !pinched[i]) {
      const p = toScreen({x: (h[4].x + h[8].x)/2, y: (h[4].y + h[8].y)/2});
      ripples.push({x: p.x, y: p.y, radius: 0, max: 150 + Math.random()*100, life: 1, color: color(time, 1, 1)});
      zap();
    }
    pinched[i] = pinch;
  });
  pinched.fill(false, hands_.length);
  const spread = hands_[0] ? Math.min(Math.round(dist(hands_[0][8], hands_[0][20]) * 300), 100) : 0;
  setText('ui-spread', spread + '%');
  setText('ui-gesture', !hands_.length ? 'None' : pinched.includes(true) ? 'PINCH !' : spread > 50 ? 'Open Hand' : 'Fist');
}

function render(now) {
  requestAnimationFrame(render);
  const dt = Math.min((now - (last || now)) / 1000, 0.05);
  last = now; time += dt;
  const step = dt * 60; // same animation speed at any frame rate

  frames++;
  if (now - fpsAt >= 1000) {
    setText('ui-fps', frames); setText('ui-track', tracked);
    frames = tracked = 0; fpsAt = now;
  }

  if (!MOBILE || ++frameNo % 2 === 0) drawRain(MOBILE ? step * 2 : step); // rain at half rate on phones
  fade(ctx, Math.min(0.25 * step, 1));
  ctx.globalCompositeOperation = 'lighter';
  drawEffects(step);
  smooth(dt);
  detectGestures();
  if (hands_.length) drawHands(step);
  ctx.globalCompositeOperation = 'source-over';
}

// Draw at full frame rate even when tracking is slower
function smooth(dt) {
  const k = 1 - Math.exp(-dt * 20);
  hands_ = target.map(t => {
    const old = hands_.find(h => dist(h[0], t[0]) < 0.25); // same hand as before?
    return old ? t.map((p, i) => ({x: old[i].x + (p.x - old[i].x)*k, y: old[i].y + (p.y - old[i].y)*k})) : t;
  });
}

// This function runs inside a Web Worker, so tracking cannot freeze the drawing
function createTracker(post) {
  const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  let landmarker, stamp = 0;
  async function init() {
    const {HandLandmarker, FilesetResolver} = await import(LIB + '/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(LIB + '/wasm');
    const make = delegate => HandLandmarker.createFromOptions(files, {
      canvas: typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : undefined,
      baseOptions: {delegate, modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'},
      runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.6, minTrackingConfidence: 0.5
    });
    try { landmarker = await make('GPU'); post({ready: 'GPU'}); }
    catch (e) { landmarker = await make('CPU'); post({ready: 'CPU'}); }
  }
  init().catch(err => post({error: String(err)}));
  return e => {
    try {
      stamp = Math.max(stamp + 1, performance.now());
      post({hands: landmarker.detectForVideo(e.data, stamp).landmarks});
    } catch (err) { post({error: String(err)}); }
    e.data.close();
  };
}

async function initTracking() {
  setText('ui-gesture', 'Loading...');
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {facingMode: 'user', width: {ideal: 640}, height: {ideal: 480}, frameRate: {ideal: 30}}
    });
    await video.play();
  } catch (e) { return alert('Camera error: ' + e.message); }

  // iPhone and iPad browsers cannot run this tracker in a background thread
  const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let worker, onPage = false, sentAt = 0;
  let ready = false, busy = false, seen = -1;
  const receive = ({data}) => {
    if (data.ready) { ready = true; setText('ui-mode', data.ready + (onPage ? ' (page)' : '') + ' v3'); return; }
    busy = false;
    if (data.error) {
      if (!onPage) return runOnPage(); // any background failure: switch to the page
      return setText('ui-mode', 'v3 ' + data.error.slice(0, 50));
    }
    speed = target[0] && data.hands[0] ? dist(target[0][8], data.hands[0][8]) : 0;
    target = data.hands;
    tracked++;
    setText('ui-hands', target.length);
    updateHum();
  };

  function runOnPage() {
    if (worker) worker.terminate();
    onPage = true; ready = false; busy = false;
    setText('ui-mode', 'Loading v3');
    const handle = createTracker(m => receive({data: m}));
    worker = {postMessage: frame => handle({data: frame})};
  }

  if (IOS) runOnPage();
  else {
    worker = new Worker(URL.createObjectURL(new Blob([`onmessage = (${createTracker})(m => postMessage(m))`], {type: 'text/javascript'})));
    worker.onmessage = receive;
    worker.onerror = () => runOnPage();
  }

  // Send one small frame at a time; skip frames while the worker is busy
  (async function pump() {
    requestAnimationFrame(pump);
    if (!ready || busy || video.currentTime === seen) return;
    if (onPage && performance.now() - sentAt < 40) return; // leave time for drawing
    sentAt = performance.now();
    busy = true; seen = video.currentTime;
    try {
      const frame = await createImageBitmap(video, {resizeWidth: 320, resizeHeight: Math.round(320 * video.videoHeight / video.videoWidth)});
      worker.postMessage(frame, [frame]);
    } catch (e) { busy = false; }
  })();
}
