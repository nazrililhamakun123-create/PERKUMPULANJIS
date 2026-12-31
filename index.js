const crypto = require('crypto');
const URL_DB = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const KUNCI = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
async function db(...cmd) {
  const r = await fetch(URL_DB, {method: 'POST', headers: {Authorization: 'Bearer ' + KUNCI}, body: JSON.stringify(cmd)});
  const j = await r.json();
  if (j.error) throw Error(j.error);
  return j.result;
}
const hash = (s, garam) => crypto.scryptSync(s, garam, 32).toString('hex');

async function peringkat() {
  const semua = await db('HGETALL', 'data') || [];
  const p = {puncak: [], lantai: {}, kill: [], mati: []};
  for (let i = 0; i < semua.length; i += 2) {
    try {
      const {nama, data} = JSON.parse(semua[i + 1]), r = data.parkour, b = data.ruins;
      if (r) {
        for (const t of r.puncak || []) p.puncak.push({nama, nilai: t});
        for (const n in r.lantai || {}) for (const t of r.lantai[n]) (p.lantai[n] ||= []).push({nama, nilai: t});
      }
      if (b) { p.kill.push({nama, nilai: b.k}); p.mati.push({nama, nilai: b.d}); }
    } catch {} // data rusak dilewati
  }
  const cepat = a => a.sort((x, y) => x.nilai - y.nilai).slice(0, 5);
  const banyak = a => a.sort((x, y) => y.nilai - x.nilai).slice(0, 10);
  p.puncak = cepat(p.puncak);
  for (const n in p.lantai) p.lantai[n] = cepat(p.lantai[n]);
  p.kill = banyak(p.kill); p.mati = banyak(p.mati);
  return p;
}

module.exports = async (req, res) => {
  const balas = (kode, isi) => res.status(kode).json(isi);
  try {
    if (!URL_DB || !KUNCI) return balas(500, {pesan: 'Database belum dihubungkan di Vercel'});
    const jalur = req.query.jalur;
    if (jalur === 'peringkat') return balas(200, await peringkat());

    if ((jalur === 'daftar' || jalur === 'masuk') && req.method === 'POST') {
      const nama = String(req.body?.nama || '').trim(), sandi = String(req.body?.password || '');
      if (nama.length < 3 || nama.length > 16 || !sandi || sandi.length > 100) return balas(400, {pesan: 'Nama 3-16 karakter dan password wajib diisi'});
      const k = nama.toLowerCase();
      const batas = 'coba:' + k;
      const n = await db('INCR', batas);
      if (n === 1) await db('EXPIRE', batas, 60);
      if (n > 10) return balas(429, {pesan: 'Terlalu banyak percobaan, tunggu 1 menit'});
      if (jalur === 'daftar') {
        const garam = crypto.randomBytes(16).toString('hex');
        const baru = await db('HSETNX', 'akun', k, JSON.stringify({nama, garam, hash: hash(sandi, garam)}));
        if (!baru) return balas(409, {pesan: 'Nama itu sudah dipakai'});
      }
      const akun = JSON.parse(await db('HGET', 'akun', k) || 'null');
      if (!akun || hash(sandi, akun.garam) !== akun.hash) return balas(401, {pesan: 'Nama atau password salah'});
      const token = crypto.randomBytes(32).toString('hex');
      await db('SET', 'token:' + token, k, 'EX', 2592000);
      const simpanan = JSON.parse(await db('HGET', 'data', k) || 'null');
      return balas(200, {nama: akun.nama, token, data: simpanan?.data || {}});
    }

    if (jalur === 'data' && req.method === 'PUT') {
      const token = (req.headers.authorization || '').replace('Bearer ', '');
      const k = token && await db('GET', 'token:' + token);
      if (!k) return balas(401, {pesan: 'Silakan masuk lagi'});
      if (!req.body || JSON.stringify(req.body).length > 50000) return balas(400, {pesan: 'Data tidak valid'});
      const akun = JSON.parse(await db('HGET', 'akun', k));
      await db('HSET', 'data', k, JSON.stringify({nama: akun.nama, data: req.body}));
      return balas(200, {ok: true});
    }
    return balas(404, {pesan: 'Tidak ditemukan'});
  } catch (e) {
    console.error(e);
    return balas(500, {pesan: 'Server bermasalah'});
  }
};
