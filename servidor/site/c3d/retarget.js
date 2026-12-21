// Passa as danças do Mixamo (animacoes.glb) para os esqueletos "bip" da turma.
// Método: a mesma rotação (em relação à pose de descanso) que o osso do Mixamo faz no mundo
// é aplicada ao osso equivalente da turma. O quadril sobe/desce na mesma proporção da altura.
import * as THREE from 'three';
// nome do osso da turma -> nome do osso do Mixamo (os nomes da turma vêm com números diferentes em cada pessoa)
const MAPA = { bip_Neck: 'Neck', bip_Head: 'Head',
  bip_L_Clavicle: 'LeftShoulder', bip_L_UpperArm: 'LeftArm', bip_L_Forearm: 'LeftForeArm', bip_L_Hand: 'LeftHand',
  bip_R_Clavicle: 'RightShoulder', bip_R_UpperArm: 'RightArm', bip_R_Forearm: 'RightForeArm', bip_R_Hand: 'RightHand',
  bip_L_Thigh: 'LeftUpLeg', bip_L_Calf: 'LeftLeg', bip_L_Foot: 'LeftFoot', bip_L_Toe: 'LeftToeBase', bip_L_Toe0: 'LeftToeBase',
  bip_R_Thigh: 'RightUpLeg', bip_R_Calf: 'RightLeg', bip_R_Foot: 'RightFoot', bip_R_Toe: 'RightToeBase', bip_R_Toe0: 'RightToeBase' };
const normal = (n) => n.replace(/(_\d+)+$/, '').replace(/\d{3}$/, '');
function mapear(ossosA) {
  const usados = new Set(), res = [];
  const prof = (o) => { let n = 0; while (o.parent) { n++; o = o.parent; } return n; };
  const spines = ossosA.filter(b => /^bip_Spine1?$/.test(normal(b.name))).sort((x, y) => prof(x) - prof(y));
  spines.forEach((b, i) => res.push([b, i === 0 ? 'Spine' : 'Spine2']));
  for (const b of ossosA) {
    if (/^Hips_c\d+$/.test(b.name)) { res.push([b, 'Hips']); continue; }
    const m = MAPA[normal(b.name)]; if (!m || usados.has(m)) continue; usados.add(m); res.push([b, m]);
  }
  return res;
}
const limpa = (n) => n.replace(/^mixamorig[:_]?/, '');
// alvo: Object3D já orientado como no jogo (clone do esqueleto da turma); fonte: cena do animacoes.glb
// alvo: clone do esqueleto da turma, já orientado como no jogo; fonte: cena do animacoes.glb
// refF/refA: clipes "em pé" equivalentes nos dois (andar do Mixamo x andar da turma), usados como pose de referência
export function retargetDancas(alvo, fonte, clips, refF, refA, fps = 24) {
  const ossosA = []; alvo.traverse(o => { if (o.isBone) ossosA.push(o); });
  const ossosF = {}; fonte.traverse(o => { if (o.isBone) ossosF[limpa(o.name)] = o; });
  const mixF = new THREE.AnimationMixer(fonte), mixA = new THREE.AnimationMixer(alvo);
  const aRef = mixA.clipAction(refA); aRef.play(); mixA.setTime(0); alvo.updateMatrixWorld(true);
  const fRef = mixF.clipAction(refF); fRef.play(); mixF.setTime(0); fonte.updateMatrixWorld(true);
  const pares = [];
  for (const [b, nf] of mapear(ossosA)) { if (!ossosF[nf]) continue;
    pares.push({ a: b, f: ossosF[nf], restA: b.getWorldQuaternion(new THREE.Quaternion()), restF: ossosF[nf].getWorldQuaternion(new THREE.Quaternion()), quadril: nf === 'Hips' }); }
  const prof = (o) => { let n = 0; while (o.parent) { n++; o = o.parent; } return n; }; pares.sort((x, y) => prof(x.a) - prof(y.a));
  const hipP = pares.find(p => p.quadril);
  const chaoA = new THREE.Box3().setFromObject(alvo, true).min.y;
  const posRestA = hipP.a.getWorldPosition(new THREE.Vector3()), posRestF = hipP.f.getWorldPosition(new THREE.Vector3());
  // altura do quadril em relação ao pé (aproximação: menor y dos pés da fonte)
  const peF = Math.min(...['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'].filter(n => ossosF[n]).map(n => ossosF[n].getWorldPosition(new THREE.Vector3()).y));
  const ratio = (posRestA.y - chaoA) / Math.max(1e-4, posRestF.y - peF);
  fRef.stop(); aRef.stop();
  const saida = {}, q = new THREE.Quaternion(), qp = new THREE.Quaternion(), d = new THREE.Quaternion(), v = new THREE.Vector3();
  for (const clip of clips) {
    const act = mixF.clipAction(clip); act.play();
    const n = Math.max(2, Math.round(clip.duration * fps)), times = new Float32Array(n);
    const vals = pares.map(() => new Float32Array(n * 4)), hipVals = new Float32Array(n * 3);
    aRef.play();
    for (let i = 0; i < n; i++) {
      const t = (i / (n - 1)) * clip.duration; times[i] = t;
      mixF.setTime(t); fonte.updateMatrixWorld(true);
      mixA.setTime(0); alvo.updateMatrixWorld(true);
      pares.forEach((p, k) => {
        p.f.getWorldQuaternion(q); d.copy(q).multiply(qp.copy(p.restF).invert());
        const mundo = d.multiply(p.restA);
        p.a.parent.getWorldQuaternion(qp); p.a.quaternion.copy(qp.invert().multiply(mundo)); p.a.updateMatrixWorld(true);
        p.a.quaternion.toArray(vals[k], i * 4);
        if (p.quadril) { p.f.getWorldPosition(v); v.sub(posRestF).multiplyScalar(ratio).add(posRestA); p.a.parent.worldToLocal(v); v.toArray(hipVals, i * 3); }
      });
    }
    aRef.stop(); act.stop();
    const tracks = pares.map((p, k) => new THREE.QuaternionKeyframeTrack(p.a.name + '.quaternion', times, vals[k]));
    tracks.push(new THREE.VectorKeyframeTrack(hipP.a.name + '.position', times, hipVals));
    saida[clip.name] = new THREE.AnimationClip(clip.name, clip.duration, tracks);
  }
  mixF.stopAllAction(); mixA.stopAllAction(); mixF.uncacheRoot(fonte); mixA.uncacheRoot(alvo);
  return saida;
}
