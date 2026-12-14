// ============================================================================
// 1. SERVICE WORKER KAYDI & EKRAN YÖNÜ KONTROLÜ
// ============================================================================
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(console.error);
}

function checkOrientation() {
  const warning = document.getElementById('rotate-warning');
  if (window.innerHeight > window.innerWidth) {
    warning.classList.remove('hidden');
  } else {
    warning.classList.add('hidden');
  }
}
window.addEventListener('resize', checkOrientation);
checkOrientation();

// ============================================================================
// 2. WEB AUDIO API (SENTETİK SES ÜRETECİ)
// ============================================================================
class SoundEngine {
  constructor() {
    this.ctx = null;
  }

  init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  playHit(power = 1) {
    try {
      this.init();
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const baseFreq = 260 + Math.min(power, 2) * 120;
      osc.frequency.setValueAtTime(baseFreq, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(90, this.ctx.currentTime + 0.09);

      gain.gain.setValueAtTime(0.6, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.09);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.09);
    } catch (_) {}
  }

  playBounce() {
    try {
      this.init();
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(220, this.ctx.currentTime + 0.06);

      gain.gain.setValueAtTime(0.35, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.06);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.06);
    } catch (_) {}
  }

  playMiss() {
    try {
      this.init();
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(160, this.ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(75, this.ctx.currentTime + 0.35);

      gain.gain.setValueAtTime(0.4, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + 0.35);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.35);
    } catch (_) {}
  }

  playScore(win = true) {
    try {
      this.init();
      const notes = win ? [523.25, 659.25, 783.99] : [330, 261.63];
      notes.forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        const t = this.ctx.currentTime + idx * 0.11;
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.35, t);
        gain.gain.exponentialRampToValueAtTime(0.01, t + 0.15);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + 0.15);
      });
    } catch (_) {}
  }
}
const sound = new SoundEngine();

// ============================================================================
// 3. OYUN DURUMU VE SABİTLER
// ============================================================================
const WIN_SCORE = 11;
let serveTimer = null;
let rafId = null;

const state = {
  mode: 'single', // 'single' | 'p2p'
  role: 'host',   // 'host' | 'guest'
  running: false,
  useSensors: false,
  rallyResolved: false,

  // Skorlar
  scoreSelf: 0,
  scoreOpp: 0,

  // Oyuncu (Sen) Raket Konumu (-1: En Sol, +1: En Sağ)
  paddleX: 0,
  paddleAngle: 0,
  swingPower: 0,

  // Rakip (Bot veya P2P) Konumu
  oppX: 0,
  oppSwingAnim: 0,

  // Top Fiziği
  ball: {
    x: 0,
    y: 0.35,
    z: 0.85,
    vx: 0,
    vy: 0,
    vz: -0.65,
    bouncedOnMySide: false,
    bouncedOnOppSide: false,
    active: false
  }
};

function clearServeTimer() {
  if (serveTimer !== null) {
    clearTimeout(serveTimer);
    serveTimer = null;
  }
}

function scheduleNextServe(toOpponent) {
  clearServeTimer();
  serveTimer = setTimeout(() => {
    serveTimer = null;
    if (state.running && !checkMatchEnd()) {
      serveBall(toOpponent);
    }
  }, 1500);
}

// ============================================================================
// 4. SENSÖR YÖNETİMİ (JİROSKOP & İVMEÖLÇER + MASAÜSTÜ YEDEK)
// ============================================================================
const sensorData = {
  rawBeta: 0,
  rawGamma: 0,
  baseBeta: 0,
  baseGamma: 0,
  lastGamma: 0,
  lastSwingTime: 0,
  hasData: false
};

async function requestSensorPermissions() {
  sound.init();
  let granted = false;

  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const res1 = await DeviceOrientationEvent.requestPermission();
      const res2 = await DeviceMotionEvent.requestPermission();
      granted = (res1 === 'granted' && res2 === 'granted');
    } else if ('DeviceOrientationEvent' in window) {
      granted = true;
    }
  } catch (err) {
    console.warn('Sensör izni alınamadı, yedek kontrole geçiliyor:', err);
    granted = false;
  }

  if (granted) {
    window.addEventListener('deviceorientation', handleOrientation);
    window.addEventListener('devicemotion', handleMotion);

    await new Promise((r) => setTimeout(r, 400));
    if (sensorData.hasData) {
      state.useSensors = true;
      document.getElementById('control-badge').textContent = '📱 Jiroskop Aktif';
      return true;
    }
  }

  state.useSensors = false;
  document.getElementById('control-badge').textContent = '🖱️ Fare / Dokunmatik';
  enableDesktopFallback();
  return false;
}

function calibrateSensors() {
  sensorData.baseBeta = sensorData.rawBeta;
  sensorData.baseGamma = sensorData.rawGamma;
  sensorData.lastGamma = sensorData.rawGamma;
  showFeedback('Sensörler Kalibre Edildi!', true, 900);
}

function handleOrientation(e) {
  if (e.beta === null || e.gamma === null) return;
  sensorData.hasData = true;
  sensorData.rawBeta = e.beta;
  sensorData.rawGamma = e.gamma;

  if (!state.useSensors || !state.running) return;

  const angle = (window.screen.orientation && window.screen.orientation.angle) || window.orientation || 0;
  const dirSign = (angle === 270 || angle === -90) ? -1 : 1;

  const deltaBeta = (sensorData.rawBeta - sensorData.baseBeta) * dirSign;
  const maxTilt = 35;
  state.paddleX = Math.max(-1, Math.min(1, deltaBeta / maxTilt));
  state.paddleAngle = state.paddleX;

  const deltaGamma = Math.abs(sensorData.rawGamma - sensorData.lastGamma);
  sensorData.lastGamma = sensorData.rawGamma;

  if (deltaGamma > 8) {
    triggerSwing(Math.min(1.8, Math.max(0.85, deltaGamma / 12)));
  }
}

function handleMotion(e) {
  if (!state.useSensors || !state.running) return;
  const acc = e.acceleration;
  const accGrav = e.accelerationIncludingGravity;

  let forwardMag = 0;
  const hasLinear = acc && (acc.z !== null || acc.x !== null || acc.y !== null);

  if (hasLinear) {
    forwardMag = Math.max(
      Math.abs(acc.z || 0),
      Math.abs(acc.x || 0) * 0.85,
      Math.abs(acc.y || 0) * 0.7
    );
  } else if (accGrav) {
    const gx = accGrav.x || 0;
    const gy = accGrav.y || 0;
    const gz = accGrav.z || 0;
    const totalMag = Math.hypot(gx, gy, gz);
    forwardMag = Math.abs(totalMag - 9.81);
  } else {
    return;
  }

  const meterPct = Math.min(100, (forwardMag / 10) * 100);
  const meterEl = document.getElementById('swing-meter-fill');
  if (meterEl) meterEl.style.width = `${meterPct}%`;

  if (forwardMag > 5.5) {
    const power = Math.min(1.8, Math.max(0.85, forwardMag / 7.5));
    triggerSwing(power);
  }
}

function enableDesktopFallback() {
  const canvasEl = document.getElementById('game-canvas');

  const moveHandler = (clientX) => {
    if (!state.running || state.useSensors) return;
    const norm = (clientX / window.innerWidth) * 2 - 1;
    state.paddleX = Math.max(-1, Math.min(1, norm * 1.25));
    state.paddleAngle = state.paddleX * 0.8;
  };

  window.addEventListener('mousemove', (e) => moveHandler(e.clientX));
  window.addEventListener('touchmove', (e) => {
    if (e.touches.length > 0) moveHandler(e.touches[0].clientX);
  });

  canvasEl.addEventListener('mousedown', () => {
    if (!state.useSensors && state.running) triggerSwing(1.2);
  });
  canvasEl.addEventListener('touchstart', () => {
    if (!state.useSensors && state.running) triggerSwing(1.2);
  });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !state.useSensors && state.running) triggerSwing(1.25);
  });
}

// ============================================================================
// 5. WEBRTC (PEERJS) P2P BAĞLANTI VE QR AKIŞI
// ============================================================================
let peer = null;
let conn = null;
let qrStream = null;

function generateRoomId() {
  return 'pp-' + Math.floor(1000 + Math.random() * 9000);
}

function startHostFlow() {
  state.mode = 'p2p';
  state.role = 'host';
  showScreen('host-screen');

  const roomId = generateRoomId();
  document.getElementById('host-peer-id').textContent = roomId;

  const qrContainer = document.getElementById('qrcode-container');
  qrContainer.innerHTML = '';
  new QRCode(qrContainer, {
    text: roomId,
    width: 160,
    height: 160
  });

  peer = new Peer(roomId);
  peer.on('connection', (connection) => {
    conn = connection;
    setupPeerEvents();
  });
}

async function startJoinFlow() {
  state.mode = 'p2p';
  state.role = 'guest';
  showScreen('join-screen');

  try {
    qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const video = document.getElementById('qr-video');
    video.srcObject = qrStream;
    video.play();
    requestAnimationFrame(scanQRCode);
  } catch (err) {
    console.warn('Kamera açılamadı, manuel ID girişi kullanılacak:', err);
  }
}

function scanQRCode() {
  const video = document.getElementById('qr-video');
  const qrCanvas = document.getElementById('qr-canvas');
  if (!qrStream || document.getElementById('join-screen').classList.contains('hidden')) return;

  if (video.readyState === video.HAVE_ENOUGH_DATA) {
    qrCanvas.width = video.videoWidth;
    qrCanvas.height = video.videoHeight;
    const qctx = qrCanvas.getContext('2d');
    qctx.drawImage(video, 0, 0, qrCanvas.width, qrCanvas.height);
    const imgData = qctx.getImageData(0, 0, qrCanvas.width, qrCanvas.height);
    const code = jsQR(imgData.data, imgData.width, imgData.height);

    if (code && code.data) {
      stopCamera();
      connectToPeer(code.data.trim());
      return;
    }
  }
  requestAnimationFrame(scanQRCode);
}

function stopCamera() {
  if (qrStream) {
    qrStream.getTracks().forEach((t) => t.stop());
    qrStream = null;
  }
}

function connectToPeer(hostId) {
  if (!hostId) return;
  stopCamera();
  peer = new Peer();
  peer.on('open', () => {
    conn = peer.connect(hostId);
    setupPeerEvents();
  });
}

function setupPeerEvents() {
  conn.on('open', () => {
    beginCalibrationPhase();
  });

  conn.on('data', (data) => {
    handlePeerMessage(data);
  });

  conn.on('close', () => {
    clearServeTimer();
    alert('Rakip bağlantısı kesildi.');
    returnToMenu();
  });
}

function sendPeerMessage(payload) {
  if (state.mode === 'p2p' && conn && conn.open) {
    try {
      conn.send(payload);
    } catch (err) {
      console.warn('P2P gönderim hatası:', err);
    }
  }
}

function handlePeerMessage(msg) {
  if (!msg || !msg.type) return;

  if (msg.type === 'paddle') {
    state.oppX = -msg.x;
  }
  else if (msg.type === 'hit') {
    clearServeTimer();
    sound.playHit(msg.power);
    state.oppSwingAnim = 1.0;
    state.rallyResolved = false;
    state.ball.x = -msg.x;
    state.ball.y = msg.y;
    state.ball.z = 1.0 - msg.z;
    state.ball.vx = -msg.vx;
    state.ball.vy = msg.vy;
    state.ball.vz = -Math.abs(msg.vz);
    state.ball.bouncedOnMySide = false;
    state.ball.bouncedOnOppSide = false;
    state.ball.active = true;
  }
  else if (msg.type === 'point_for_you') {
  if (state.rallyResolved) return;

  state.rallyResolved = true;
  state.ball.active = false;

  state.scoreSelf++;
  updateScoreUI();

  sound.playScore(true);

  showFeedback(`Sayı! (${msg.reason})`, true, 1400);

  if (!checkMatchEnd()) {
    if (state.role === 'host') {
      scheduleNextServe(true);
    }
  }
}
  else if (msg.type === 'serve') {
  clearServeTimer();

  state.rallyResolved = false;

  state.ball.x = -msg.x;
  state.ball.y = msg.y;
  state.ball.z = 1.0 - msg.z;

  state.ball.vx = -msg.vx;
  state.ball.vy = msg.vy;
  state.ball.vz = -Math.abs(msg.vz);

  state.ball.bouncedOnMySide = false;
  state.ball.bouncedOnOppSide = false;
  state.ball.active = true;
}
  else if (msg.type === 'rematch') {
    resetMatch();
  }
}

// ============================================================================
// 6. KALİBRASYON VE MAÇ AKIŞI
// ============================================================================
async function beginCalibrationPhase() {
  showScreen('calib-screen');
  document.getElementById('opponent-label').textContent = state.mode === 'single' ? 'BOT' : 'RAKİP';

  await requestSensorPermissions();
  document.getElementById('sensor-status-text').textContent = state.useSensors
    ? 'Jiroskop ve İvmeölçer hazır! Sabit tutun...'
    : 'Masaüstü/Dokunmatik modu aktif.';

  let count = 3;
  const countEl = document.getElementById('calib-countdown');
  countEl.textContent = count;

  const timer = setInterval(() => {
    count--;
    if (count > 0) {
      countEl.textContent = count;
    } else {
      clearInterval(timer);
      calibrateSensors();
      startMatch();
    }
  }, 850);
}

function startMatch() {
  showScreen('game-screen');
  resetMatch();
  state.running = true;
  lastFrameTime = performance.now();
  if (rafId) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(gameLoop);
}

function resetMatch() {
  clearServeTimer();
  state.scoreSelf = 0;
  state.scoreOpp = 0;
  state.rallyResolved = false;
  state.oppX = 0;
  state.oppSwingAnim = 0;
  updateScoreUI();
  document.getElementById('gameover-screen').classList.add('hidden');
  state.running = true;

  if (state.mode === 'single' || state.role === 'host') {
    serveBall(true);
  } else {
    state.ball.active = false;
  }
}

function serveBall(toOpponent = true) {
  clearServeTimer();
  state.rallyResolved = false;
  state.ball.x = 0;
  state.ball.y = 0.35;
  state.ball.z = toOpponent ? 0.15 : 0.85;
  state.ball.vx = (Math.random() - 0.5) * 0.25;
  state.ball.vy = 0.35;
  state.ball.vz = toOpponent ? 0.72 : -0.72;
  state.ball.bouncedOnMySide = false;
  state.ball.bouncedOnOppSide = false;
  state.ball.active = true;

  if (state.mode === 'p2p') {
    sendPeerMessage({
      type: 'serve',
      x: state.ball.x,
      y: state.ball.y,
      z: state.ball.z,
      vx: state.ball.vx,
      vy: state.ball.vy,
      vz: state.ball.vz
    });
  }
}

// ============================================================================
// 7. VURUŞ MEKANİZMASI, HAKEM KURALLARI VE FİZİK MOTORU
// ============================================================================
function triggerSwing(power) {
  const now = performance.now();
  if (now - sensorData.lastSwingTime < 250) return;
  sensorData.lastSwingTime = now;

  const b = state.ball;
  if (!b.active || b.vz >= 0 || b.z > 0.44 || b.z < -0.25) {
    return;
  }

  const horizontalDiff = Math.abs(b.x - state.paddleX);

  if (horizontalDiff <= 0.45) {
    sound.playHit(power);
    if (navigator.vibrate) navigator.vibrate(45);

    const speedZ = 0.75 + (power * 0.35);
    b.vz = speedZ;
    b.vx = (state.paddleAngle * 0.75) + ((b.x - state.paddleX) * 0.8);
    b.vy = 0.38 + (power * 0.12);
    b.bouncedOnOppSide = false;
    b.bouncedOnMySide = false;

    showFeedback('Harika Vuruş!', true, 600);

    if (state.mode === 'p2p') {
      sendPeerMessage({
        type: 'hit',
        x: b.x,
        y: b.y,
        z: b.z,
        vx: b.vx,
        vy: b.vy,
        vz: b.vz,
        power: power
      });
    }
  } else {
    handlePlayerMistake('Ters Taraf / Iska!');
  }
}

function handlePlayerMistake(reason) {
  if (state.rallyResolved) return;

  state.rallyResolved = true;
  state.ball.active = false;

  sound.playMiss();

  state.scoreOpp++;
  updateScoreUI();

  showFeedback(reason, false, 1500);

  if (state.mode === 'p2p') {
    sendPeerMessage({
      type: 'point_for_you',
      reason: reason
    });
  }

  if (!checkMatchEnd()) {
    if (state.mode === 'single') {
      scheduleNextServe(false);
    } else if (state.role === 'host') {
      scheduleNextServe(false);
    }
  }
}

function handleOpponentPointLoss(reason) {
  if (state.rallyResolved) return;
  state.rallyResolved = true;
  state.ball.active = false;
  sound.playScore(true);
  state.scoreSelf++;
  updateScoreUI();
  showFeedback(`Sayı! (${reason})`, true, 1500);

  if (!checkMatchEnd()) {
    if (state.mode === 'single' || state.role === 'host') {
      scheduleNextServe(true);
    }
  }
}

function checkMatchEnd() {
  if (state.scoreSelf >= WIN_SCORE || state.scoreOpp >= WIN_SCORE) {
    clearServeTimer();
    state.running = false;
    const won = state.scoreSelf >= WIN_SCORE;
    document.getElementById('winner-title').textContent = won ? '🏆 Tebrikler, Kazandınız!' : '😔 Maçı Kaybettiniz';
    document.getElementById('final-score-text').textContent = `${state.scoreSelf} - ${state.scoreOpp}`;
    document.getElementById('gameover-screen').classList.remove('hidden');
    return true;
  }
  return false;
}

let lastFrameTime = performance.now();
let lastNetSyncTime = 0;

function updatePhysics(dt) {
  const paddlePct = ((state.paddleX + 1) / 2) * 100;
  const ballPct = ((Math.max(-1, Math.min(1, state.ball.x)) + 1) / 2) * 100;
  const pMarker = document.getElementById('gauge-paddle-marker');
  const bMarker = document.getElementById('gauge-ball-marker');
  if (pMarker) pMarker.style.left = `${paddlePct}%`;
  if (bMarker) bMarker.style.left = `${ballPct}%`;

  const now = performance.now();
  if (state.mode === 'p2p' && now - lastNetSyncTime > 40) {
    sendPeerMessage({ type: 'paddle', x: state.paddleX });
    lastNetSyncTime = now;
  }

  if (state.oppSwingAnim > 0) {
    state.oppSwingAnim = Math.max(0, state.oppSwingAnim - dt * 3);
  }

  const b = state.ball;
  if (!b.active || state.rallyResolved) return;

  const gravity = -1.35;
  b.vy += gravity * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.z += b.vz * dt;

  if (b.y <= 0 && b.z >= 0 && b.z <= 1 && Math.abs(b.x) <= 1.05) {
    b.y = 0;
    b.vy = Math.abs(b.vy) * 0.82;
    if (b.vy < 0.28) b.vy = 0.32;
    sound.playBounce();

    if (b.z < 0.5) b.bouncedOnMySide = true;
    else b.bouncedOnOppSide = true;
  }

  if (state.mode === 'single') {
    const targetX = b.vz > 0 ? b.x : 0;
    state.oppX += (targetX - state.oppX) * Math.min(1, dt * 4.5);

    if (b.vz > 0 && b.z >= 0.92) {
      if (Math.abs(b.x) > 1.08) {
        handlePlayerMistake('Top Dışarı Çıktı!');
      } else if (Math.abs(state.oppX - b.x) < 0.32 && Math.random() > 0.12) {
        sound.playHit(1.0);
        state.oppSwingAnim = 1.0;
        b.vz = -(0.72 + Math.random() * 0.25);
        b.vx = (Math.random() - 0.5) * 0.85;
        b.vy = 0.42;
      } else {
        handleOpponentPointLoss('Bot Iskaladı');
      }
    }
  }

  if (b.vz < 0 && b.z < -0.18) {
    if (Math.abs(b.x) > 1.1 && !b.bouncedOnMySide) {
      handleOpponentPointLoss('Rakip Dışarı Attı');
    } else {
      handlePlayerMistake('Geç Kaldın!');
    }
  }

  if (state.mode === 'p2p' && b.vz > 0 && b.z > 1.25) {
    if (Math.abs(b.x) > 1.1 && !b.bouncedOnOppSide) {
      handlePlayerMistake('Top Dışarı Çıktı!');
    }
  }
}

// ============================================================================
// 8. 2.5D PERSPEKTİF PROJEKSİYON VE CANVAS ÇİZİMİ
// ============================================================================
const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

function project3D(x, y, z) {
  const w = canvas.width;
  const h = canvas.height;
  const scale = 1 - (z * 0.52);

  const tableBottomY = h * 0.84;
  const tableTopY = h * 0.36;
  const screenYBase = tableBottomY - (z * (tableBottomY - tableTopY));

  const halfTableWidthNear = w * 0.36;
  const screenX = (w / 2) + (x * halfTableWidthNear * scale);
  const screenY = screenYBase - (y * h * 0.35 * scale);

  return { x: screenX, y: screenY, scale };
}

function renderScene() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);

  drawOpponentSilhouette();

  const nearLeft = project3D(-1, 0, 0);
  const nearRight = project3D(1, 0, 0);
  const farLeft = project3D(-1, 0, 1);
  const farRight = project3D(1, 0, 1);

  ctx.beginPath();
  ctx.moveTo(nearLeft.x, nearLeft.y);
  ctx.lineTo(nearRight.x, nearRight.y);
  ctx.lineTo(farRight.x, farRight.y);
  ctx.lineTo(farLeft.x, farLeft.y);
  ctx.closePath();
  ctx.fillStyle = '#1d4ed8';
  ctx.fill();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.stroke();

  const midNear = project3D(0, 0, 0);
  const midFar = project3D(0, 0, 1);
  ctx.beginPath();
  ctx.moveTo(midNear.x, midNear.y);
  ctx.lineTo(midFar.x, midFar.y);
  ctx.lineWidth = 2;
  ctx.stroke();

  const netLeftBottom = project3D(-1.06, 0, 0.5);
  const netRightBottom = project3D(1.06, 0, 0.5);
  const netLeftTop = project3D(-1.06, 0.14, 0.5);
  const netRightTop = project3D(1.06, 0.14, 0.5);

  ctx.beginPath();
  ctx.moveTo(netLeftBottom.x, netLeftBottom.y);
  ctx.lineTo(netRightBottom.x, netRightBottom.y);
  ctx.lineTo(netRightTop.x, netRightTop.y);
  ctx.lineTo(netLeftTop.x, netLeftTop.y);
  ctx.closePath();
  ctx.fillStyle = 'rgba(248, 250, 252, 0.35)';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.stroke();

  const b = state.ball;
  if (b.active) {
    const shadowPos = project3D(b.x, 0, b.z);
    ctx.beginPath();
    ctx.ellipse(
      shadowPos.x,
      shadowPos.y,
      14 * shadowPos.scale,
      6 * shadowPos.scale,
      0, 0, Math.PI * 2
    );
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fill();

    const ballPos = project3D(b.x, b.y, b.z);
    const radius = Math.max(5, 13 * ballPos.scale);
    ctx.beginPath();
    ctx.arc(ballPos.x, ballPos.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#facc15';
    ctx.fill();
    ctx.strokeStyle = '#ca8a04';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  drawPlayerPaddle();
}

function drawOpponentSilhouette() {
  const oppPos = project3D(state.oppX, 0, 1.08);
  const s = oppPos.scale;

  ctx.save();
  ctx.translate(oppPos.x, oppPos.y);
  ctx.fillStyle = '#334155';
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 2;

  ctx.beginPath();
  ctx.roundRect(-28 * s, -95 * s, 56 * s, 95 * s, 14 * s);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, -118 * s, 20 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const swingOffset = state.oppSwingAnim * 28 * s;
  ctx.beginPath();
  ctx.moveTo(24 * s, -75 * s);
  ctx.lineTo(48 * s, (-45 - swingOffset) * s);
  ctx.lineWidth = 8 * s;
  ctx.strokeStyle = '#475569';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(52 * s, (-52 - swingOffset) * s, 14 * s, 0, Math.PI * 2);
  ctx.fillStyle = '#ef4444';
  ctx.fill();

  ctx.restore();
}

function drawPlayerPaddle() {
  const pPos = project3D(state.paddleX, 0.08, -0.02);
  ctx.save();
  ctx.translate(pPos.x, pPos.y);
  ctx.rotate(state.paddleAngle * 0.45);

  ctx.fillStyle = '#d97706';
  ctx.fillRect(-7, 22, 14, 34);

  ctx.beginPath();
  ctx.ellipse(0, 0, 38, 32, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(239, 68, 68, 0.82)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  ctx.restore();
}

function gameLoop(now) {
  if (!state.running) return;
  try {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;

    updatePhysics(dt);
    renderScene();
  } catch (err) {
    console.warn('Oyun döngüsü hatası:', err);
  }
  if (state.running) {
    rafId = requestAnimationFrame(gameLoop);
  }
}

// ============================================================================
// 9. ARAYÜZ YARDIMCILARI VE BUTON OLAYLARI
// ============================================================================
function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach((el) => el.classList.add('hidden'));
  document.getElementById(screenId).classList.remove('hidden');
}

function updateScoreUI() {
  document.getElementById('score-self').textContent = state.scoreSelf;
  document.getElementById('score-opp').textContent = state.scoreOpp;
}

let feedbackTimeout = null;
function showFeedback(text, isSuccess = false, duration = 1200) {
  const banner = document.getElementById('game-feedback');
  banner.textContent = text;
  banner.className = 'feedback-banner ' + (isSuccess ? 'success' : '');
  banner.classList.remove('hidden');

  clearTimeout(feedbackTimeout);
  feedbackTimeout = setTimeout(() => {
    banner.classList.add('hidden');
  }, duration);
}

function returnToMenu() {
  clearServeTimer();
  if (rafId) cancelAnimationFrame(rafId);
  state.running = false;
  stopCamera();
  if (peer) {
    peer.destroy();
    peer = null;
  }
  document.getElementById('gameover-screen').classList.add('hidden');
  showScreen('menu-screen');
}

document.getElementById('btn-single').addEventListener('click', () => {
  state.mode = 'single';
  beginCalibrationPhase();
});

document.getElementById('btn-host').addEventListener('click', startHostFlow);
document.getElementById('btn-join').addEventListener('click', startJoinFlow);
document.getElementById('btn-cancel-host').addEventListener('click', returnToMenu);
document.getElementById('btn-cancel-join').addEventListener('click', returnToMenu);
document.getElementById('btn-connect-id').addEventListener('click', () => {
  const id = document.getElementById('input-peer-id').value.trim();
  connectToPeer(id);
});

document.getElementById('btn-recalibrate').addEventListener('click', calibrateSensors);
document.getElementById('btn-quit').addEventListener('click', returnToMenu);
document.getElementById('btn-home').addEventListener('click', returnToMenu);

document.getElementById('btn-rematch').addEventListener('click', () => {
  if (state.mode === 'p2p') {
    sendPeerMessage({ type: 'rematch' });
  }
  resetMatch();
});
```[cite: 3]

Bu kodu yükledikten sonra odayı kuran sayı aldığında tam olarak ne oluyor: skor artıyor ama 1,5 saniye sonra servis mi gelmiyor, yoksa sayı alındığı milisaniyede mi duruyor?
