// Arquivos pesados do jogo (modelos 3D, sons, imagens, vídeos) saem de graça pelo GitHub Pages,
// para não gastar a franquia de 5 GB/mês de tráfego da Render.
// Só liga quando o servidor está rodando na Render E o GitHub Pages do repositório está ativo.
// Se o GitHub Pages estiver desligado ou fora do ar, tudo continua saindo daqui, como antes.
import fs from 'node:fs';
import path from 'node:path';

const SLUG = process.env.RENDER_GIT_REPO_SLUG || ''; // "dono/repositorio" (a Render preenche sozinha)
const VERSAO = (process.env.RENDER_GIT_COMMIT || '').slice(0, 7); // muda a cada atualização: o navegador nunca usa arquivo velho
const PESADOS = /\.(glb|gltf|bin|fbx|mp3|ogg|wav|m4a|mp4|webm|png|jpe?g|webp|gif|hdr|ktx2)$/i;

// pasta: onde ficam os arquivos do jogo dentro do repositório (ex.: 'public' ou 'servidor/web')
// pastaLocal: a mesma pasta aqui no servidor (caminho completo)
// arquivoTeste: um arquivo que existe nessa pasta, usado para ver se o GitHub Pages está no ar
// extra: outros arquivos que também podem sair pelo GitHub Pages (ex.: /^personagens\//)
export function criarPages(pasta, pastaLocal, arquivoTeste, extra = null) {
  const [dono, repo] = SLUG.split('/');
  const base = dono && repo ? `https://${dono.toLowerCase()}.github.io/${repo}/${pasta.replace(/^\/+|\/+$/g, '')}/` : '';
  let ativo = false;
  async function testar() {
    let ok = false;
    try { ok = (await fetch(base + encodeURI(arquivoTeste), { method: 'HEAD' })).ok; } catch { ok = false; }
    if (ok !== ativo) console.log(`[GitHub Pages] ${ok ? 'LIGADO: arquivos pesados saem por ' + base : 'desligado: arquivos saem pela Render'}`);
    ativo = ok;
  }
  if (base) { testar(); setInterval(testar, 10 * 60e3).unref?.(); }
  return {
    get ativo() { return ativo; },
    base,
    // rel = caminho do arquivo dentro da pasta (ex.: 'models/tio.glb'). Devolve true se mandou buscar no GitHub Pages.
    redirecionar(res, rel) {
      rel = String(rel || '').replace(/^\/+/, '');
      if (!ativo || !rel || !(PESADOS.test(rel) || (extra && extra.test(rel)))) return false;
      const local = path.join(pastaLocal, rel);
      if (!local.startsWith(path.resolve(pastaLocal) + path.sep) || !fs.existsSync(local)) return false;
      const destino = base + rel.split('/').map(encodeURIComponent).join('/') + (VERSAO ? `?v=${VERSAO}` : '');
      res.writeHead(302, { Location: destino, 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
      res.end();
      return true;
    },
  };
}
