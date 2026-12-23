// Servidor do Pintor ao Vivo (fica no Render). Rotas:
//   GET /status                 -> {ok:true}
//   GET /events?usuario=fulano  -> fluxo (SSE) de comentarios e presentes da live de @fulano
//   GET /avatar?u=<url>         -> foto de perfil (proxy)
//   GET /corrida?u=fulano       -> jogo Corrida Maluca da Live (overlay)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarPages } from './github-pages.js';
import { TikTokLiveConnection, WebcastEvent } from 'tiktok-live-connector';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORTA = process.env.PORT || 3000;
const CHAVE_EULER = process.env.EULER_API_KEY || '';
const LIMITE_GIGANTE = 5; // 5 diamantes ou mais = foto gigante
const GIGANTES = new Set(['5487']); // 5487 = finger heart
const COOLDOWN_COMENTARIO = 120000; // 1 foto por pessoa a cada 2 minutos de comentario
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const salas = new Map();

process.on('uncaughtException', (e) => console.error('Erro:', (e && e.message) || e));
process.on('unhandledRejection', (e) => console.error('Erro:', (e && e.message) || e));

function lerGigantes() {
  const set = new Set(GIGANTES);
  try {
    fs.readFileSync(path.join(__dirname, 'gigantes.txt'), 'utf8').split(/\r?\n/).forEach((l) => {
      const n = l.split('#')[0].trim();
      if (/^\d+$/.test(n)) set.add(n);
    });
  } catch {}
  return set;
}

function coletarFotos(u) {
  const cand = [];
  const add = (v) => {
    if (typeof v === 'string' && v.startsWith('http')) cand.push(v);
    else if (Array.isArray(v)) v.forEach(add);
    else if (v && typeof v === 'object') { add(v.urls); add(v.url); add(v.urlList); add(v.url_list); }
  };
  add(u.profilePicture); add(u.avatarThumb); add(u.avatarMedium); add(u.avatarLarger); add(u.profilePictureUrl);
  const pref = (x) => (/\.jpe?g(\?|$)/i.test(x) ? 0 : /\.(png|webp)(\?|$)/i.test(x) ? 1 : /\.heic/i.test(x) ? 3 : 2);
  const ampliar = (x) => x.replace(/(cropcenter:)\d+:\d+/, '$1720:720').replace(/([_~])(\d{2,3})x\2(?=[.~?])/, '$1720x720');
  const ordenadas = [...new Set(cand)].sort((a, b) => pref(a) - pref(b)).slice(0, 3);
  const lista = [];
  ordenadas.forEach((x) => { const g = ampliar(x); if (g !== x) lista.push(g); lista.push(x); });
  return [...new Set(lista)].slice(0, 6);
}

function sala(usuario) {
  let s = salas.get(usuario);
  if (s) return s;
  s = { usuario, clientes: new Set(), ultimos: new Map(), streaks: new Map(), conn: null, tmr: null, fim: null, ativa: true, estado: 'conectando', msg: '' };
  s.emit = (obj) => { const m = `data: ${JSON.stringify(obj)}\n\n`; for (const c of s.clientes) c.write(m); };
  // so para o jogo da Corrida (clientes com modo=corrida): todo comentario e as curtidas
  s.emitCorrida = (obj) => { const m = `data: ${JSON.stringify(obj)}\n\n`; for (const c of s.clientes) if (c._corrida) c.write(m); };
  s.status = (estado, msg) => { s.estado = estado; s.msg = msg || ''; s.emit({ tipo: 'status', estado, msg: s.msg }); console.log(`[${usuario}]`, estado, msg || ''); };
  salas.set(usuario, s);
  conectar(s);
  return s;
}

function fechar(s) {
  s.ativa = false; clearTimeout(s.tmr);
  try { if (s.conn) { s.conn.removeAllListeners(); s.conn.disconnect(); } } catch {}
  salas.delete(s.usuario);
  console.log(`[${s.usuario}] sala fechada`);
}

function conectar(s) {
  if (!s.ativa) return;
  clearTimeout(s.tmr);
  try { if (s.conn) { s.conn.removeAllListeners(); s.conn.disconnect(); s.conn = null; } } catch {}
  const op = { processInitialData: false };
  if (CHAVE_EULER) op.signApiKey = CHAVE_EULER;
  const c = new TikTokLiveConnection(s.usuario, op);
  s.conn = c;
  const tentarDeNovo = (ms) => { if (s.ativa) s.tmr = setTimeout(() => conectar(s), ms); };

  c.on(WebcastEvent.GIFT, (data) => {
    const u = data.user || {};
    const nome = u.nickname || u.uniqueId || data.nickname || data.uniqueId || 'Espectador';
    const fotos = coletarFotos(u);
    const unit = data.giftDetails?.diamondCount ?? data.diamondCount ?? (String(data.giftId) === '5655' ? 1 : null);
    const idP = String(data.giftId);
    const lista = lerGigantes();
    let nivel; // 5 = gigante (muro todo), 4 = lendaria (rosa)
    if (lista.has(idP) || (unit != null && unit >= LIMITE_GIGANTE)) nivel = 5;
    else if (idP === '5655') nivel = 4;
    else nivel = (unit == null && lista.size === 0) ? 5 : 4;
    // Corrida: conta quantos presentes chegaram (inclusive em sequencia/combo)
    const uid = u.uniqueId || nome, kS = 'g|' + uid + '|' + idP;
    const rc = Number(data.repeatCount) || 1;
    const streak = (data.giftType ?? data.giftDetails?.giftType) === 1;
    let qtd;
    if (streak) { const visto = s.streaks.get(kS) || 0; qtd = rc > visto ? rc - visto : (rc < visto ? rc : 0); s.streaks.set(kS, rc); if (data.repeatEnd) s.streaks.delete(kS); }
    else qtd = rc;
    if (qtd > 0) s.emitCorrida({ tipo: 'presente', id: uid, nome, fotos, qtd: Math.min(qtd, 500), diamantes: unit ?? 1, rosa: idP === '5655' });
    const chave = nome + '|' + idP;
    if (Date.now() - (s.ultimos.get(chave) || 0) < 4000) return; // evita repeticao do mesmo presente
    s.ultimos.set(chave, Date.now());
    console.log(`[${s.usuario}] Presente: ${nome} | id ${idP} | diamantes ${unit ?? '?'} | nivel ${nivel}`);
    s.emit({ nome, fotos, nivel, id: u.uniqueId || nome });
  });
  c.on(WebcastEvent.CHAT || 'chat', (data) => {
    const u = data.user || {};
    const nome = u.nickname || u.uniqueId || data.nickname || data.uniqueId || 'Espectador';
    const chaveC = 'corrida|' + (u.uniqueId || nome);
    if (Date.now() - (s.ultimos.get(chaveC) || 0) >= 800) {
      s.ultimos.set(chaveC, Date.now());
      s.emitCorrida({ tipo: 'chat', nome, fotos: coletarFotos(u), id: u.uniqueId || nome, texto: String(data.comment ?? data.content ?? '').slice(0, 120) });
    }
    const chave = 'chat|' + (u.uniqueId || nome);
    if (Date.now() - (s.ultimos.get(chave) || 0) < COOLDOWN_COMENTARIO) return;
    s.ultimos.set(chave, Date.now());
    s.emit({ nome, fotos: coletarFotos(u), nivel: 1, id: u.uniqueId || nome });
  });
  c.on(WebcastEvent.LIKE || 'like', (data) => {
    const u = data.user || {};
    const n = Number(data.likeCount ?? data.count ?? 1) || 1;
    const nome = u.nickname || u.uniqueId || 'Espectador';
    s.emitCorrida({ tipo: 'curtida', n: Math.min(n, 200), nome, id: u.uniqueId || nome, fotos: coletarFotos(u) });
  });
  c.on(WebcastEvent.MEMBER || 'member', (data) => {
    const u = data.user || {};
    const nome = u.nickname || u.uniqueId || data.nickname || data.uniqueId;
    if (!nome) return;
    const chave = 'chegou|' + (u.uniqueId || nome);
    if (Date.now() - (s.ultimos.get(chave) || 0) < 60000) return;
    s.ultimos.set(chave, Date.now());
    s.emitCorrida({ tipo: 'chegou', nome, fotos: coletarFotos(u), id: u.uniqueId || nome });
  });
  c.on('error', (e) => console.log(`[${s.usuario}] aviso:`, (e && e.message) || e));
  c.on('disconnected', () => { if (!s.ativa) return; s.status('reconectando', 'A live caiu ou terminou. Tentando de novo...'); tentarDeNovo(8000); });

  s.status('conectando', `Procurando a live de @${s.usuario}...`);
  c.connect().then(() => s.status('conectado', `Conectado na live de @${s.usuario}`)).catch((e) => {
    const m = String((e && e.message) || e);
    const off = /isn't online|not online|offline|LIVE has ended|Room ID/i.test(m);
    s.status('erro', off ? `A live de @${s.usuario} não está no ar. Tentando de novo...` : `Não consegui conectar: ${m}. Tentando de novo...`);
    tentarDeNovo(15000);
  });
}

// ---------- o proprio jogo (para usar como link de overlay no TikTok LIVE Studio / OBS) ----------
const SITE = path.join(__dirname, 'site');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.glb': 'model/gltf-binary', '.json': 'application/json', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav' };
// modelos 3D e músicas saem de graça pelo GitHub Pages (não gastam a franquia da Render)
const pages = criarPages('servidor/site', SITE, 'c3d/modelos/turma.glb');
function estatico(req, res, rota) {
  let nome; try { nome = decodeURIComponent(rota); } catch { res.writeHead(400); return res.end(); }
  if (pages.redirecionar(res, nome)) return;
  const arq = path.join(SITE, nome);
  if (!arq.startsWith(SITE + path.sep) || !fs.existsSync(arq) || !fs.statSync(arq).isFile()) { res.writeHead(404, CORS); return res.end(); }
  const tam = fs.statSync(arq).size, tipo = TIPOS[path.extname(arq).toLowerCase()] || 'application/octet-stream';
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m) {
    const ini = m[1] ? +m[1] : 0, fim = m[2] ? Math.min(+m[2], tam - 1) : tam - 1;
    if (ini > fim || ini >= tam) { res.writeHead(416, { 'Content-Range': `bytes */${tam}`, ...CORS }); return res.end(); }
    res.writeHead(206, { 'Content-Type': tipo, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${ini}-${fim}/${tam}`, 'Content-Length': fim - ini + 1, ...CORS });
    return fs.createReadStream(arq, { start: ini, end: fim }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': tipo, 'Accept-Ranges': 'bytes', 'Content-Length': tam, 'Cache-Control': 'max-age=3600', ...CORS });
  fs.createReadStream(arq).pipe(res);
}

const fotos = new Map();
async function foto(res, u) {
  try {
    const h = new URL(u).hostname;
    if (!/(tiktok|byteoversea|ibyteimg|ibytedtos|muscdn)/.test(h)) throw 0;
    let c = fotos.get(u);
    if (!c) {
      const r = await fetch(u, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw 0;
      c = { tipo: r.headers.get('content-type') || 'image/jpeg', buf: Buffer.from(await r.arrayBuffer()) };
      if (fotos.size > 300) fotos.clear();
      fotos.set(u, c);
    }
    res.writeHead(200, { 'Content-Type': c.tipo, 'Cache-Control': 'max-age=3600', ...CORS });
    res.end(c.buf);
  } catch { res.writeHead(404, CORS); res.end(); }
}

// voz brasileira grátis para o narrador da Corrida
const falas = new Map();
// Voz natural (neural) grátis do "Ler em voz alta" do Microsoft Edge (mesma da Adedonha).
// Narrador da Corrida: Antônio, um pouco mais rápido e animado. Se falhar, tenta a Francisca e depois o Google.
const VOZES_OK = ['pt-BR-AntonioNeural', 'pt-BR-FranciscaNeural', 'pt-BR-ThalitaMultilingualNeural'];
const escXml = (t) => String(t).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
async function edge(texto, voz, tom, vel) {
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 8000, synthesisTimeoutMs: 15000 });
  await tts.setMetadata(voz, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
  return new Promise((ok, erro) => {
    const partes = []; const { audioStream } = tts.toStream(escXml(texto), { pitch: tom, rate: vel });
    audioStream.on('data', (d) => partes.push(d)); audioStream.on('error', erro);
    audioStream.on('close', () => { try { tts.close(); } catch { /* */ } partes.length ? ok(Buffer.concat(partes)) : erro(new Error('sem áudio')); });
  });
}
async function google(txt) {
  const url = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=pt-BR&q=' + encodeURIComponent(txt);
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://translate.google.com/' }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error('google ' + r.status); return Buffer.from(await r.arrayBuffer());
}
async function voz(res, txt, v) {
  try {
    txt = String(txt || '').slice(0, 180).trim(); if (!txt) throw 0;
    const vozEsc = VOZES_OK.includes(v) ? v : 'pt-BR-AntonioNeural';
    const chave = vozEsc + '|' + txt;
    let buf = falas.get(chave);
    if (!buf) {
      try { buf = await edge(txt, vozEsc, '+4%', '+12%'); }
      catch (e1) { console.error('[voz] edge:', e1.message); try { buf = await edge(txt, 'pt-BR-FranciscaNeural', '+0%', '+10%'); } catch { buf = await google(txt); } }
      if (falas.size > 300) falas.clear();
      falas.set(chave, buf);
    }
    res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'max-age=86400', ...CORS });
    res.end(buf);
  } catch { res.writeHead(404, CORS); res.end(); }
}

// ===================== STREAMER "ADM DA LIVE" da Corrida =====================
// Fala com o chat usando a SUA chave da OpenAI e a voz do Fish Audio (variáveis no Render ou na Central do PC):
//   OPENAI_API_KEY, FISH_API_KEY, FISH_VOICE_ID   (opcional: OPENAI_MODEL, FISH_MODEL)
// Sem chave da OpenAI ele usa frases prontas; sem Fish ele usa a voz grátis do Edge (Antônio).
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '', OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const FISH_API_KEY = process.env.FISH_API_KEY || '', FISH_VOICE_ID = process.env.FISH_VOICE_STREAMER || process.env.STREAMER_VOICE_ID || process.env.FISH_VOICE_ID || '', FISH_MODEL = process.env.FISH_MODEL || 's2.1-pro-free';
const PERSONA_ADM = `Você é o "ADM DA LIVE", um streamer gamer brasileiro jovem, de boné e balaclava preta, fazendo live no TikTok.
Você está JOGANDO a Corrida Maluca CONTRA o chat: você controla o seu corredor e os espectadores correm com os deles.
Jeito: muito zoeiro, provocador e cheio de energia, mas sempre amigável e respeitoso. Fala como streamer brasileiro (gírias leves: "mano", "parça", "bora", "tá maluco", "vem tranquilo").
Provoca o chat dizendo que ninguém te alcança, comemora quando está na frente, finge indignação quando alguém te passa, desafia quem acabou de chegar.
REGRAS: no máximo 2 frases curtas (até 25 palavras no total). Chame a pessoa pelo nome quando responder alguém.
NUNCA peça presentes, rosas, moedas, curtidas, likes, compartilhamentos nem para seguir. Sem palavrão, sem ofensa, sem política, religião ou assuntos sensíveis. Não use emojis nem hashtags.`;
async function iaAdm(pedido) {
  if (!OPENAI_API_KEY) return '';
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', signal: AbortSignal.timeout(12000),
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: OPENAI_MODEL, max_tokens: 90, temperature: 0.95, messages: [{ role: 'system', content: PERSONA_ADM }, { role: 'user', content: String(pedido).slice(0, 900) }] }) });
    if (!r.ok) throw new Error('OpenAI ' + r.status);
    const j = await r.json(); return String(j.choices?.[0]?.message?.content || '').replace(/^["']|["']$/g, '').trim();
  } catch (e) { console.error('[adm] IA:', e.message); return ''; }
}
const limpaVoz = (t) => String(t || '').replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/\b(k{3,}|(ha){2,}h?|(rs){2,})\b/gi, '').replace(/\.{2,}|…/g, ',').replace(/([!?])[!?]+/g, '$1').replace(/[~*_#"“”]/g, '').replace(/\s{2,}/g, ' ').trim();
async function vozFish(texto) {
  if (!FISH_API_KEY || !FISH_VOICE_ID) return null;
  try {
    const r = await fetch('https://api.fish.audio/v1/tts', { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${FISH_API_KEY}`, 'Content-Type': 'application/json', model: FISH_MODEL },
      body: JSON.stringify({ text: '[excited] ' + limpaVoz(texto), reference_id: FISH_VOICE_ID, format: 'mp3', mp3_bitrate: 64, latency: 'balanced', normalize: true }) });
    if (!r.ok) throw new Error('Fish ' + r.status + ' ' + (await r.text()).slice(0, 120));
    const buf = Buffer.from(await r.arrayBuffer()); return buf.length > 500 ? buf : null;
  } catch (e) { console.error('[adm] Fish:', e.message); return null; }
}
const vozesAdm = new Map();
function corpoJson(req) { return new Promise((ok) => { let d = ''; req.on('data', (c) => { d += c; if (d.length > 8000) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch { ok({}); } }); }); }

http.createServer((req, res) => {
  let u; try { u = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); }
  const r = u.pathname;
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (r === '/' || r === '/status') { res.writeHead(200, { 'Content-Type': 'application/json', ...CORS }); return res.end(JSON.stringify({ ok: true, salas: salas.size })); }
  if (r === '/jogo' || r === '/jogo.html' || r.startsWith('/musicas')) return estatico(req, res, r === '/jogo' ? '/jogo.html' : r);
  if (r === '/corrida' || r === '/corrida.html') return estatico(req, res, '/corrida.html');
  if (r.startsWith('/c3d/')) return estatico(req, res, r);
  if (r === '/avatar') return foto(res, u.searchParams.get('u') || '');
  if (r === '/controle' || r === '/controle.html') return estatico(req, res, '/controle.html');
  // controle remoto do ADM DA LIVE (celular -> jogo aberto no LIVE Studio)
  if (r === '/adm') {
    const usuario = (u.searchParams.get('usuario') || '').replace(/^@/, '').trim().replace(/\s+/g, '');
    const num = (k) => Math.max(-1, Math.min(1, Number(u.searchParams.get(k)) || 0));
    const s = salas.get(usuario);
    let jogos = 0;
    if (s) { for (const c of s.clientes) if (c._corrida) jogos++; s.emitCorrida({ tipo: 'adm', jx: num('jx'), jz: num('jz'), f: num('f') > 0 ? 1 : 0, sp: num('sp') > 0 ? 1 : 0, dz: num('dz') > 0 ? 1 : 0, pil: u.searchParams.has('pil') ? (num('pil') > 0 ? 1 : 0) : -1 }); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS });
    return res.end(JSON.stringify({ ok: true, jogos }));
  }
  if (r === '/adm/status') { res.writeHead(200, { 'Content-Type': 'application/json', ...CORS }); return res.end(JSON.stringify({ ia: !!OPENAI_API_KEY, fish: !!(FISH_API_KEY && FISH_VOICE_ID) })); }
  if (r === '/adm/falar' && req.method === 'POST') { // texto da fala (IA)
    return corpoJson(req).then(async (b) => { const texto = await iaAdm(b.pedido || ''); res.writeHead(200, { 'Content-Type': 'application/json', ...CORS }); res.end(JSON.stringify({ texto })); });
  }
  if (r === '/adm/voz') { // áudio da fala: Fish (sua voz) ou, sem chave, a voz grátis do Edge
    const t = String(u.searchParams.get('t') || '').slice(0, 220).trim();
    if (!t) { res.writeHead(404, CORS); return res.end(); }
    return (async () => {
      let buf = vozesAdm.get(t);
      if (!buf) { buf = await vozFish(t); if (!buf) { try { buf = await edge(limpaVoz(t), 'pt-BR-AntonioNeural', '+0%', '+8%'); } catch { buf = null; } }
        if (buf) { if (vozesAdm.size > 150) vozesAdm.clear(); vozesAdm.set(t, buf); } }
      if (!buf) { res.writeHead(404, CORS); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'max-age=3600', ...CORS }); res.end(buf);
    })();
  }
  if (r === '/fala') return voz(res, u.searchParams.get('t'), u.searchParams.get('v'));
  if (r === '/events') {
    const usuario = (u.searchParams.get('usuario') || '').replace(/^@/, '').trim().replace(/\s+/g, '');
    if (!/^[\w.]{1,40}$/.test(usuario)) { res.writeHead(400, CORS); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', ...CORS });
    res.write(':ok\n\n');
    const s = sala(usuario);
    if (u.searchParams.get('modo') === 'corrida') res._corrida = true;
    clearTimeout(s.fim); s.clientes.add(res);
    const bate = setInterval(() => res.write(':bip\n\n'), 20000);
    req.on('close', () => {
      clearInterval(bate); s.clientes.delete(res);
      if (!s.clientes.size) s.fim = setTimeout(() => { if (!s.clientes.size) fechar(s); }, 120000);
    });
    return;
  }
  res.writeHead(404, CORS); res.end();
}).listen(PORTA, () => console.log('Servidor do Pintor ao Vivo na porta ' + PORTA));
