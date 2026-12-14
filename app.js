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
      this.ctx.resume();
    }
  }

  playHit(power = 1) {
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
  }

  playBounce() {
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
  }

  playMiss() {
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
  }

  playScore(win = true) {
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
  }
}
const sound = new SoundEngine();

// ============================================================================
// 3. OYUN DURUMU VE SABİTLER
// ============================================================================
const WIN_SCORE = 11;
let serveTimer = null;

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
  paddleAngle: 0, // Vuruş yönlendirme açısı (-1..1)
  swingPower: 0,  // Anlık ileri itme şiddeti

  // Rakip (Bot veya P2P) Konumu
  oppX: 0,
  oppSwingAnim: 0,

  // Top Fiziği (Normalize Koordinatlar)
  // x: -1 (Sol) .. +1 (Sağ)
  // y: 0 (Masa Yüzeyi) .. +1 (Yükseklik)
  // z: 0 (Senin Tarafın / Ön Uç) .. 1 (Rakip Taraf / Uzak Uç)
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
  }, 1600);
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
    // iOS 13+ izin modeli desteği
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const res1 = await DeviceOrientationEvent.requestPermission();
      const res2 = await DeviceMotionEvent.requestPermission();
      granted = (res1 === 'granted' && res2 === 'granted');
    } else if ('DeviceOrientationEvent' in window) {
      // Android 14 / Chrome HTTPS doğrudan erişim
      granted = true;
    }
  } catch (err) {
    console.warn('Sensör izni alınamadı, yedek kontrole geçiliyor:', err);
    granted = false;
  }

  if (granted) {
    window.addEventListener('deviceorientation', handleOrientation);
    window.addEventListener('devicemotion', handleMotion);

    // Gerçek sensör verisi akıyor mu 400ms kontrol et (Masaüstü Chrome'da event boş dönebilir)
    await new Promise((r) => setTimeout(r, 400));
    if (sensorData.hasData) {
      state.useSensors = true;
      document.getElementById('control-badge').textContent = '📱 Jiroskop Aktif';
      return true;
    }
  }

  // Masaüstü veya sensörsüz cihaz fallback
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

  // Telefon yatay (Landscape) tutulduğunda:
  // Sağ alt köşeyi aşağı yatırmak / sola yatırmak ekran yönüne göre beta eksenini değiştirir.
  const angle = (window.screen.orientation && window.screen.orientation.angle) || window.orientation || 0;
  const dirSign = (angle === 270 || angle === -90) ? -1 : 1;

  // Kalibre edilmiş fark (Otomatik merkeze çekme YOKTUR, açıya birebir bağlıdır)
  const deltaBeta = (sensorData.rawBeta - sensorData.baseBeta) * dirSign;

  // ±35 derecelik eğimi [-1, +1] raket yatay pozisyonuna eşle
  const maxTilt = 35;
  state.paddleX = Math.max(-1, Math.min(1, deltaBeta / maxTilt));
  state.paddleAngle = state.paddleX; // Vuruş anındaki sağ/sol yönelimi

  // İleri eğim hızı (Telefonun üst kısmını öne doğru devirme / itme)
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

  // Linear ivme alanları null gelebildiğinde yerçekimi dâhil ivmeden sapmayı ölç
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
  document.getElementById('swing-meter-fill').style.width = `${meterPct}%`;

  // İleri itme eşiği (daha rahat vuruş için 5.5)
  if (forwardMag > 5.5) {
    const power = Math.min(1.8, Math.max(0.85, forwardMag / 7.5));
    triggerSwing(power);
  }
}

function enableDesktopFallback() {
  const canvas = document.getElementById('game-canvas');

  // Fare / Dokunmatik hareketi ile yatay raket konumu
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

  // Tıklama veya Space tuşu ile vuruş
  canvas.addEventListener('mousedown', () => {
    if (!state.useSensors && state.running) triggerSwing(1.2);
  });
  canvas.addEventListener('touchstart', () => {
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
  const canvas = document.getElementById('qr-canvas');
  if (!qrStream || document.getElementById('join-screen').classList.contains('hidden')) return;

  if (video.readyState === video.HAVE_ENOUGH_DATA) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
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
    // Bağlantı kurulduğu an her iki cihaz eş zamanlı kalibrasyona geçer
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
    conn.send(payload);
  }
}

// Koordinat Aynalama ile Gelen P2P Verilerini İşleme
function handlePeerMessage(msg) {
  if (msg.type === 'paddle') {
    // Rakibin sağ-sol konumu bize göre aynalanır (-msg.x)
    state.oppX = -msg.x;
  }
  else if (msg.type === 'hit') {
    // Rakip topa vurdu: X ve Z eksenleri aynalanır, Y (yükseklik) korunur!
    clearServeTimer();
    sound.playHit(msg.power);
    state.oppSwingAnim = 1.0;
    state.rallyResolved = false;
    state.ball.x = -msg.x;
    state.ball.y = msg.y;
    state.ball.z = 1.0 - msg.z; // Karşı uçtan (z ≈ 1) bize doğru (z -> 0)
    state.ball.vx = -msg.vx;    // Sağa atılan top bize göre sola gelir
    state.ball.vy = msg.vy;
    state.ball.vz = -Math.abs(msg.vz); // Bize doğru yaklaşma hızı
    state.ball.bouncedOnMySide = false;
    state.ball.bouncedOnOppSide = false;
    state.ball.active = true;
  }
  else if (msg.type === 'point_for_you') {
    // Rakip ıskaladı veya geç kaldı -> Bize sayı yazılır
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
      } else {
        // Guest: Host'un servis atmasını bekle, ama 3sn içinde gelmezse kendini toparla
        clearServeTimer();
        serveTimer = setTimeout(() => {
          serveTimer = null;
          if (state.running && !state.ball.active && !checkMatchEnd()) {
            state.rallyResolved = false;
          }
        }, 3000);
      }
    }
  }
  else if (msg.type === 'serve') {
    // Host servis attığında Guest aynalanmış topu alır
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
  requestAnimationFrame(gameLoop);
}

function resetMatch() {
  clearServeTimer();
  state.scoreSelf = 0;
  state.scoreOpp = 0;
  state.rallyResolved = false;
  updateScoreUI();
  document.getElementById('gameover-screen').classList.add('hidden');
  state.running = true;

  // Servisi Tek Oyunculuda oyuncu, P2P'de Host başlatır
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
  if (now - sensorData.lastSwingTime < 250) return; // Çift tetikleme koruması
  sensorData.lastSwingTime = now;

  // Top oyuncunun vuruş penceresinde mi? (z: -0.25 ile 0.44 arası ve bize doğru geliyorsa)
  const b = state.ball;
  if (!b.active || b.vz >= 0 || b.z > 0.44 || b.z < -0.25) {
    return;
  }

  // Raket ile top yatayda aynı hizada mı? (Tolerans: 0.45 birim)
  const horizontalDiff = Math.abs(b.x - state.paddleX);

  if (horizontalDiff <= 0.45) {
    // DOĞRU VURUŞ!
    sound.playHit(power);
    if (navigator.vibrate) navigator.vibrate(45); // Dokunsal titreşim

    // Telefonun vuruş anındaki açısı sağa/sola yönelimi ve yüksekliği belirler
    const speedZ = 0.75 + (power * 0.35);
    b.vz = speedZ;
    b.vx = (state.paddleAngle * 0.75) + ((b.x - state.paddleX) * 0.8);
    b.vy = 0.38 + (power * 0.12);
    b.bouncedOnOppSide = false;
    b.bouncedOnMySide = false;

    showFeedback('Harika Vuruş!', true, 600);

    // P2P modunda vuruşu karşı cihaza gönder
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
    // TERS TARAF / ISKA!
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
    sendPeerMessage({ type: 'point_for_you', reason: reason });
  }

  if (!checkMatchEnd()) {
    if (state.mode === 'single' || state.role === 'host') {
      scheduleNextServe(true);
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
      scheduleNextServe(false);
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
  // Alt HUD göstergelerini güncelle
  const paddlePct = ((state.paddleX + 1) / 2) * 100;
  const ballPct = ((Math.max(-1, Math.min(1, state.ball.x)) + 1) / 2) * 100;
  document.getElementById('gauge-paddle-marker').style.left = `${paddlePct}%`;
  document.getElementById('gauge-ball-marker').style.left = `${ballPct}%`;

  // P2P raket konumunu saniyede ~25 kez karşıya gönder
  const now = performance.now();
  if (state.mode === 'p2p' && now - lastNetSyncTime > 40) {
    sendPeerMessage({ type: 'paddle', x: state.paddleX });
    lastNetSyncTime = now;
  }

  // Rakip vuruş animasyonu sönümleme
  if (state.oppSwingAnim > 0) {
    state.oppSwingAnim = Math.max(0, state.oppSwingAnim - dt * 3);
  }

  const b = state.ball;
  if (!b.active) return;

  // Yerçekimi ve Konum Güncelleme
  const gravity = -1.35;
  b.vy += gravity * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.z += b.vz * dt;

  // Masa Üzerinde Sekme (y <= 0 ve masa sınırları içindeyse)
  if (b.y <= 0 && b.z >= 0 && b.z <= 1 && Math.abs(b.x) <= 1.05) {
    b.y = 0;
    b.vy = Math.abs(b.vy) * 0.82;
    if (b.vy < 0.28) b.vy = 0.32; // Minimum sekme yüksekliği
    sound.playBounce();

    if (b.z < 0.5) b.bouncedOnMySide = true;
    else b.bouncedOnOppSide = true;
  }

  // Tek Oyunculu Modda Yapay Zekâ Bot Hareketi
  if (state.mode === 'single') {
    const targetX = b.vz > 0 ? b.x : 0;
    state.oppX += (targetX - state.oppX) * Math.min(1, dt * 4.5);

    // Bot vuruş anı (z >= 0.92)
    if (b.vz > 0 && b.z >= 0.92) {
      if (Math.abs(b.x) > 1.08) {
        // Oyuncu topu dışarı attı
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

  // Oyuncu Geç Kalma Kontrolü (Top oyuncuyu geçti: z < -0.18)
  if (b.vz < 0 && b.z < -0.18) {
    if (Math.abs(b.x) > 1.1 && !b.bouncedOnMySide) {
      // Rakip topu dışarı attı
      handleOpponentPointLoss('Rakip Dışarı Attı');
    } else {
      handlePlayerMistake('Geç Kaldın!');
    }
  }

  // P2P modunda bizim attığımız top karşı ucu geçtiyse (ve rakip henüz vurmadıysa)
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

// 3B Dünya Koordinatlarını (x: -1..1, y: 0..1, z: 0..1) 2D Ekran Piksele Çevirir
function project3D(x, y, z) {
  const w = canvas.width;
  const h = canvas.height;

  // Perspektif ölçeği: z=0 (yakın) -> 1.0, z=1 (uzak) -> 0.48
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

  // Arka Plan (Salon Zemini ve Duvar)
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);

  // 1. Karşıdaki İnsan Silüeti (Rakip / Bot)
  drawOpponentSilhouette();

  // 2. Masa Tenisi Masası (2.5D Perspektif Yamuk)
  const nearLeft = project3D(-1, 0, 0);
  const nearRight = project3D(1, 0, 0);
  const farLeft = project3D(-1, 0, 1);
  const farRight = project3D(1, 0, 1);

  // Masa Gövdesi
  ctx.beginPath();
  ctx.moveTo(nearLeft.x, nearLeft.y);
  ctx.lineTo(nearRight.x, nearRight.y);
  ctx.lineTo(farRight.x, farRight.y);
  ctx.lineTo(farLeft.x, farLeft.y);
  ctx.closePath();
  ctx.fillStyle = '#1d4ed8'; // Klasik turnuva mavisi
  ctx.fill();

  // Masa Dış Beyaz Çizgileri ve Orta Çizgi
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

  // 3. Orta File (z = 0.5)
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

  // 4. Topun Masa Üzerindeki Gölgesi (Derinlik Algısı İçin Kritik)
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

    // 5. Topun Kendisi
    const ballPos = project3D(b.x, b.y, b.z);
    const radius = Math.max(5, 13 * ballPos.scale);
    ctx.beginPath();
    ctx.arc(ballPos.x, ballPos.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = '#facc15'; // Turnuva turuncu/sarı topu
    ctx.fill();
    ctx.strokeStyle = '#ca8a04';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // 6. Oyuncunun (Senin) Raketi (Ön Uçta Yarı Saydam)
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

  // Gövde
  ctx.beginPath();
  ctx.roundRect(-28 * s, -95 * s, 56 * s, 95 * s, 14 * s);
  ctx.fill();
  ctx.stroke();

  // Kafa
  ctx.beginPath();
  ctx.arc(0, -118 * s, 20 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Raket Tutan Kol (Vuruş anında öne/yukarı sallanır)
  const swingOffset = state.oppSwingAnim * 28 * s;
  ctx.beginPath();
  ctx.moveTo(24 * s, -75 * s);
  ctx.lineTo(48 * s, (-45 - swingOffset) * s);
  ctx.lineWidth = 8 * s;
  ctx.strokeStyle = '#475569';
  ctx.stroke();

  // Rakip Raketi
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
  ctx.rotate(state.paddleAngle * 0.45); // Raketin anlık eğim açısını gösterir

  // Sap
  ctx.fillStyle = '#d97706';
  ctx.fillRect(-7, 22, 14, 34);

  // Raket Yüzeyi (Kırmızı Kauçuk)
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
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  updatePhysics(dt);
  renderScene();
  requestAnimationFrame(gameLoop);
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
  state.running = false;
  stopCamera();
  if (peer) {
    peer.destroy();
    peer = null;
  }
  document.getElementById('gameover-screen').classList.add('hidden');
  showScreen('menu-screen');
}

// Buton Bağlantıları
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

Test ettikten sonra hâlâ donma olursa **tüm sayfa/butonlar mı kilitleniyor** yoksa **sadece top mu hareket etmiyor** paylaşabilir misin?
