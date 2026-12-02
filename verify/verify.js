// Numerical checks for freestyle_offaxis_3d.html.
//
// This does NOT keep its own copy of the motion math. It extracts the "MOTION CORE" and "TRICKS"
// blocks straight out of the HTML and runs them against the npm build of three, so what is checked
// here is exactly what the page animates.
//
//   node verify/verify.js            summary
//   node verify/verify.js --verbose  also list the worst frames
//
// Checks, per mode / trick / spin / forward or switch entry (and per wall side and pipe height in pipe mode):
//   1. clipping     ski sample points and the head against the terrain, with and without a grab lean
//   2. grounded gap how far the skis sit from the snow while riding (should be a few cm, never a hover)
//   3. continuity   hip position, hip speed and body orientation across the whole loop, with the
//                   takeoff and landing instants reported separately
//   4. combos       every trick and size chained into SS combos of 2 and HP combos of 8 (both first
//                   walls, forward and switch first entry): the same clipping and continuity checks
//                   over the whole run, plus position / orientation / stance jumps where hits join
const fs = require('fs');
const path = require('path');
const THREE = require('three');

const html = fs.readFileSync(path.join(__dirname, '..', 'freestyle_offaxis_3d.html'), 'utf8');
function block(name){
  const a = html.indexOf('// ===== ' + name + ' BEGIN'), b = html.indexOf('// ===== ' + name + ' END');
  if(a < 0 || b < 0) throw new Error('marker not found in HTML: ' + name);
  return html.slice(a, b);
}
const api = new Function('THREE', block('MOTION CORE') + '\n' + block('TRICKS') + `
  return {TRICKS, NAMES, spinsFor, landsSwitch, buildCombo, computeComboPose, courseY, KICKER_DX, KICKER_DY, buildKickerMotion, buildPipeMotion, computePose, applyPose, makePose, makeSkeleton,
    setHeightK, groundY, pipeWorldY, totalYaw, SKI_POINTS, HEAD_POINT, HEAD_R, RAMP_END, GAP_END, RUN_START, LAND_END, DEG};`)(THREE);
const {TRICKS, NAMES} = api;
const verbose = process.argv.includes('--verbose');

const rig = api.makeSkeleton(), pose = api.makePose();
const skiPts = api.SKI_POINTS.map(p => new THREE.Vector3(p[0], p[1], p[2]));
const headPt = new THREE.Vector3().fromArray(api.HEAD_POINT);
const tmp = new THREE.Vector3();
// no grab, and a grab on either side (a grab leans the body toward that side in the air)
const GRABS = [null, {tgt:[0,0,0], side:1}, {tgt:[0,0,0], side:-1}];

// what is actually drawn: the gap between the two kicker mounds is open air
function terrainY(mode, x, z){
  if(mode === 'pipe') return api.pipeWorldY(x, z);
  if(x > api.RAMP_END && x < api.GAP_END) return -8;
  return api.groundY(x);
}

function evalFrame(M, trick, spin, p, grab, sw){
  api.computePose(M, trick, spin, p, grab, pose, sw);
  api.applyPose(rig, pose);
  rig.root.updateMatrixWorld(true);
  let ski = Infinity;
  for(const leg of rig.legs){
    for(const lp of skiPts){
      tmp.copy(lp).applyMatrix4(leg.foot.matrixWorld);
      ski = Math.min(ski, tmp.y - terrainY(M.mode, tmp.x, tmp.z));
    }
  }
  tmp.copy(headPt).applyMatrix4(rig.upper.matrixWorld);
  const head = tmp.y - api.HEAD_R - terrainY(M.mode, tmp.x, tmp.z);
  return {ski, head, inFlight: pose.inFlight};
}

function runMotion(M, label, acc){
  const N = 600, NC = 4000;
  const pTo = M.tTo/M.T, pLand = M.tLand/M.T;
  for(const key of NAMES){
    const trick = TRICKS[key];
    for(const spin of api.spinsFor(trick, M.mode)) for(const sw of [false, true]){
      const tag = label + ' ' + key + ' ' + spin + (sw ? ' switch-in' : '');
      // 1 + 2: clipping and grounded gap
      for(let i=0;i<=N*GRABS.length;i++){
        const p = (i%(N+1))/N, r = evalFrame(M, trick, spin, p, GRABS[Math.min(GRABS.length-1, Math.floor(i/(N+1)))], sw);
        if(r.ski < acc.ski.v) acc.ski = {v:r.ski, at:tag + ' p=' + p.toFixed(3) + (r.inFlight ? ' (air)' : ' (snow)')};
        if(r.head < acc.head.v) acc.head = {v:r.head, at:tag + ' p=' + p.toFixed(3)};
        if(r.ski < -0.05) acc.clips++;
        if(!r.inFlight){ acc.gapMin = Math.min(acc.gapMin, r.ski); acc.gapMax = Math.max(acc.gapMax, r.ski); }
        acc.frames++;
      }
      // 3: continuity. Steps are compared with their neighbours, so a teleport or a speed jump stands out
      // no matter how fast the skier is moving.
      let prevPos = null, prevQ = null, prevStep = null;
      const steps = [];
      for(let i=0;i<=NC;i++){
        const p = i/NC;
        api.computePose(M, trick, spin, p, null, pose, sw);
        if(prevPos){
          const d = pose.pos.distanceTo(prevPos);
          const ang = 2*Math.acos(Math.min(1, Math.abs(pose.quat.dot(prevQ))))/api.DEG;
          steps.push({p, d, ang});
        }
        prevPos = pose.pos.clone(); prevQ = pose.quat.clone();
      }
      const dMax = Math.max(...steps.map(s=>s.d));
      for(let i=1;i<steps.length;i++){
        const a = steps[i-1], b = steps[i];
        const jump = Math.abs(b.d-a.d)/dMax;          // change of speed between consecutive steps, relative to top speed
        if(jump > acc.speedJump.v) acc.speedJump = {v:jump, at:tag + ' p=' + b.p.toFixed(4)};
        if(b.ang > acc.angStep.v) acc.angStep = {v:b.ang, at:tag + ' p=' + b.p.toFixed(4)};
      }
      // speed and heading right before / after the two events
      for(const [name, pe] of [['takeoff', pTo], ['landing', pLand]]){
        const e = 2e-4, hip = q => { api.computePose(M, trick, spin, q, null, pose, sw); return pose.pos.clone(); };
        const q0 = q => { api.computePose(M, trick, spin, q, null, pose, sw); return pose.quat.clone(); };
        const vb = hip(pe-e).sub(hip(pe-2*e)), va = hip(pe+2*e).sub(hip(pe+e));
        const ev = acc[name];
        ev.speedRatio.push(va.length()/vb.length());
        ev.turn.push(vb.angleTo(va)/api.DEG);
        ev.posJump.push(hip(pe+1e-7).distanceTo(hip(pe-1e-7)));
        ev.rotJump.push(2*Math.acos(Math.min(1, Math.abs(q0(pe+1e-7).dot(q0(pe-1e-7)))))/api.DEG);
      }
      // ride-out: the skis must sit on the direction of travel, nose first or tail first as landsSwitch() says
      {
        const pa = 0.998, e = 1e-4;   // end of the ride-out: stance is steady, so the hip moves exactly as the skis do
        api.computePose(M, trick, spin, pa-e, null, pose, sw); const a = pose.pos.clone();
        api.computePose(M, trick, spin, pa+e, null, pose, sw); const v = pose.pos.clone().sub(a).normalize();
        const nose = new THREE.Vector3(1,0,0).applyQuaternion(pose.quat);
        const want = api.landsSwitch(M, trick, spin, sw) ? -1 : 1;
        acc.rail = Math.min(acc.rail, nose.dot(v)*want);
        acc.variants++;
      }
    }
  }
}

function newAcc(){
  const ev = () => ({speedRatio:[], turn:[], posJump:[], rotJump:[]});
  return {ski:{v:Infinity, at:''}, head:{v:Infinity, at:''}, clips:0, frames:0, gapMin:Infinity, gapMax:-Infinity,
    speedJump:{v:0, at:''}, angStep:{v:0, at:''}, takeoff:ev(), landing:ev(), rail:Infinity, variants:0};
}
const range = a => Math.min(...a).toFixed(3) + ' .. ' + Math.max(...a).toFixed(3);
function report(name, acc, M){
  console.log('=== ' + name + ' ===');
  console.log('  variants checked         :', acc.variants);
  console.log('  flight share of loop     :', (M.flightFrac*100).toFixed(0) + '%');
  console.log('  ski min clearance        :', acc.ski.v.toFixed(3), verbose ? ' @ ' + acc.ski.at : '');
  console.log('  ski frames below -0.05   :', acc.clips, '/', acc.frames);
  console.log('  head min clearance       :', acc.head.v.toFixed(3), verbose ? ' @ ' + acc.head.at : '');
  console.log('  grounded ski-to-snow gap :', acc.gapMin.toFixed(3), '..', acc.gapMax.toFixed(3));
  console.log('  max speed change / step  :', (acc.speedJump.v*100).toFixed(2) + '% of top speed', verbose ? ' @ ' + acc.speedJump.at : '');
  console.log('  max rotation / step      :', acc.angStep.v.toFixed(2) + ' deg', verbose ? ' @ ' + acc.angStep.at : '');
  console.log('  ride-out ski/travel align:', acc.rail.toFixed(4), '(1 = exactly on the rail, facing as labelled)');
  for(const e of ['takeoff', 'landing']){
    const ev = acc[e];
    console.log('  ' + e + ': position jump', range(ev.posJump), '| speed after/before', range(ev.speedRatio),
      '| path turn deg', range(ev.turn), '| body rotation jump deg', range(ev.rotJump));
  }
}

let fail = false;
{
  const M = api.buildKickerMotion(), acc = newAcc();
  runMotion(M, 'kicker', acc);
  report('kicker', acc, M);
  console.log('  in-run speed', M.info.vin.toFixed(2), '| lands at x =', M.info.landX.toFixed(2),
    '| landing speed along / into slope', M.info.vt.toFixed(2), '/', M.info.vn.toFixed(2));
  if(acc.ski.v < -0.25 || acc.rail < 0.98 || Math.max(...acc.takeoff.posJump, ...acc.landing.posJump) > 0.01) fail = true;
}
for(const hk of [0.6, 1.0, 1.6]){
  api.setHeightK(hk);
  const acc = newAcc();
  let M;
  for(const side of [-1, 1]){ M = api.buildPipeMotion(side); runMotion(M, 'pipe side=' + side, acc); }
  report('pipe heightK=' + hk, acc, M);
  console.log('  natural turn of the hit', (Math.abs(M.delta)/api.DEG).toFixed(1), 'deg | down-pipe speed', M.info.vx.toFixed(2),
    '| speed up the wall at the lip', M.info.lipSpeed.toFixed(2));
  if(acc.ski.v < -0.25 || acc.rail < 0.98 || Math.max(...acc.takeoff.posJump, ...acc.landing.posJump) > 0.01) fail = true;
}

// ---- 4. combos ----
function comboTerrainY(C, x, z){
  if(C.mode === 'pipe') return api.pipeWorldY(x, z);
  const n = C.segs.length, i = Math.min(n-1, Math.max(0, Math.floor((x-api.RUN_START)/api.KICKER_DX))), xl = x - i*api.KICKER_DX;
  if(xl > api.RAMP_END && xl < api.GAP_END) return -8 + i*api.KICKER_DY;   // open gap of that kicker
  return api.courseY(x, n);
}
function runCombo(C, tag, acc){
  const N = 1500*C.segs.length;
  let prevPos = null, prevQ = null, prevD = null, dMax = 0;
  const steps = [];
  for(let i=0;i<=N;i++){
    api.computeComboPose(C, C.T*i/N, pose);
    api.applyPose(rig, pose);
    rig.root.updateMatrixWorld(true);
    let ski = Infinity;
    for(const leg of rig.legs) for(const lp of skiPts){
      tmp.copy(lp).applyMatrix4(leg.foot.matrixWorld);
      ski = Math.min(ski, tmp.y - comboTerrainY(C, tmp.x, tmp.z));
    }
    if(ski < acc.ski.v) acc.ski = {v:ski, at:tag + ' hit ' + (pose.seg+1) + ' t=' + (i/N).toFixed(4) + (pose.inFlight ? ' (air)' : ' (snow)')};
    if(ski < -0.05) acc.clips++;
    if(!pose.inFlight){ acc.gapMin = Math.min(acc.gapMin, ski); acc.gapMax = Math.max(acc.gapMax, ski); }
    acc.frames++;
    if(prevPos){
      const d = pose.pos.distanceTo(prevPos);
      steps.push({d, ang:2*Math.acos(Math.min(1, Math.abs(pose.quat.dot(prevQ))))/api.DEG, t:i/N});
      dMax = Math.max(dMax, d);
    }
    prevPos = pose.pos.clone(); prevQ = pose.quat.clone();
  }
  for(let i=1;i<steps.length;i++){
    const jump = Math.abs(steps[i].d-steps[i-1].d)/dMax;
    if(jump > acc.speedJump.v) acc.speedJump = {v:jump, at:tag + ' t=' + steps[i].t.toFixed(4)};
    if(steps[i].ang > acc.angStep.v) acc.angStep = {v:steps[i].ang, at:tag + ' t=' + steps[i].t.toFixed(4)};
  }
  // where two hits meet: nothing may jump, and the skier must still be facing the way they landed
  for(const g of C.segs.slice(1)){
    api.computeComboPose(C, g.t0-1e-7, pose); const a = pose.pos.clone(), qa = pose.quat.clone(), ca = pose.a;
    api.computeComboPose(C, g.t0+1e-7, pose);
    acc.joinPos = Math.max(acc.joinPos, a.distanceTo(pose.pos));
    acc.joinRot = Math.max(acc.joinRot, 2*Math.acos(Math.min(1, Math.abs(qa.dot(pose.quat))))/api.DEG);
    acc.joinStance = Math.max(acc.joinStance, Math.abs(pose.a-ca));
    acc.joins++;
  }
  acc.combos++;
}
function comboAcc(){ return Object.assign(newAcc(), {joinPos:0, joinRot:0, joinStance:0, joins:0, combos:0}); }
function reportCombo(name, acc){
  console.log('=== ' + name + ' ===');
  console.log('  combos / joins checked   :', acc.combos, '/', acc.joins);
  console.log('  ski min clearance        :', acc.ski.v.toFixed(3), verbose ? ' @ ' + acc.ski.at : '');
  console.log('  ski frames below -0.05   :', acc.clips, '/', acc.frames);
  console.log('  grounded ski-to-snow gap :', acc.gapMin.toFixed(3), '..', acc.gapMax.toFixed(3));
  console.log('  max speed change / step  :', (acc.speedJump.v*100).toFixed(2) + '% of top speed', verbose ? ' @ ' + acc.speedJump.at : '');
  console.log('  max rotation / step      :', acc.angStep.v.toFixed(2) + ' deg', verbose ? ' @ ' + acc.angStep.at : '');
  console.log('  at the joins: position jump', acc.joinPos.toExponential(1), '| body rotation jump deg', acc.joinRot.toFixed(4), '| stance jump rad', acc.joinStance.toExponential(1));
  if(acc.ski.v < -0.25 || acc.joinPos > 1e-3 || acc.joinRot > 0.01 || acc.joinStance > 1e-3) fail = true;
}
function variants(mode){
  const v = [];
  for(const key of NAMES) for(const spin of api.spinsFor(TRICKS[key], mode)) v.push({trick:TRICKS[key], spin, grab:null, key});
  return v;
}
{
  const V = variants('kicker'), acc = comboAcc();
  V.forEach((first, i)=>{
    const second = V[(i*7+3) % V.length];
    for(const sw of [false, true]) runCombo(api.buildCombo('kicker', [first, second], 0, sw), 'SS ' + first.key + ' ' + first.spin + ' > ' + second.key + ' ' + second.spin + (sw ? ' switch-in' : ''), acc);
  });
  reportCombo('SS combos of 2', acc);
}
for(const hk of [0.6, 1.0, 1.6]){
  api.setHeightK(hk);
  const V = variants('pipe'), acc = comboAcc();
  for(let c=0; c*8 < V.length; c++){
    const items = []; for(let j=0;j<8;j++) items.push(V[(c*8+j*5) % V.length]);   // stride 5 mixes families within a run
    for(const side of [-1, 1]) for(const sw of [false, true])
      runCombo(api.buildCombo('pipe', items, side, sw), 'HP combo ' + c + ' side=' + side + (sw ? ' switch-in' : ''), acc);
  }
  reportCombo('HP combos of 8, heightK=' + hk, acc);
}
console.log(fail ? '\nFAIL: clipping beyond -0.25, skis off the rail after landing, or a jump at takeoff/landing or between the hits of a combo' : '\nOK');
process.exit(fail ? 1 : 0);
