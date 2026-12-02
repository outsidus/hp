const THREE = require('three');

// ---- terrain (kicker) ----
const K = Math.tan(THREE.MathUtils.degToRad(18));
const TAKEOFF_K = Math.tan(THREE.MathUtils.degToRad(16));
const LIP_H = 2.35, RAMP_START = -15.5, RAMP_END = -5.5, GAP_END = -2.0, LAND_X = 9;
function groundY(x){
  if(x < RAMP_START) return 0;
  if(x < RAMP_END){
    const len = RAMP_END-RAMP_START;
    const u=(x-RAMP_START)/len;
    const h01 = 2*u*u*u - 3*u*u + 1;
    const h10 = u*u*u - 2*u*u + u;
    const h11 = u*u*u - u*u;
    return (1-h01)*LIP_H + h10*0*len + h11*TAKEOFF_K*len;
  }
  if(x < GAP_END) return LIP_H + TAKEOFF_K*(x-RAMP_END);
  return LIP_H - K*(x-GAP_END);
}
function groundSlopeAngle(x){ const d=0.04; return Math.atan((groundY(x+d)-groundY(x-d))/(2*d)); }

// ---- terrain (pipe): cross-section cut into an 18 deg downhill slope ----
const WALL_H = 7.5, FLAT_HALF = 3.2, WALL_LEAN_DEG = 24;
const WALL_SLOPE_RAD = THREE.MathUtils.degToRad(90 - WALL_LEAN_DEG);
const PIPE_SLOPE_DEG = 18;
const PIPE_SLOPE_RAD = THREE.MathUtils.degToRad(PIPE_SLOPE_DEG);
const TRANS_R = 6.5;
const TRANS_A = FLAT_HALF + TRANS_R*Math.sin(WALL_SLOPE_RAD);
const TRANS_Y = TRANS_R*(1 - Math.cos(WALL_SLOPE_RAD));
const COPING_A = TRANS_A + (WALL_H - TRANS_Y)/Math.tan(WALL_SLOPE_RAD);
function pipeY(z){
  const a = Math.abs(z);
  if(a >= COPING_A) return WALL_H;
  if(a >= TRANS_A) return TRANS_Y + (a-TRANS_A)*Math.tan(WALL_SLOPE_RAD);
  if(a >= FLAT_HALF){ const theta = Math.asin((a-FLAT_HALF)/TRANS_R); return TRANS_R*(1-Math.cos(theta)); }
  return 0;
}
function pipeBaseY(x){ return -Math.tan(PIPE_SLOPE_RAD)*x; }
function pipeWorldY(x,z){ return pipeBaseY(x) + pipeY(z); }
function pipeSlopeAngle(z){ const d=0.05; return -Math.atan((pipeY(z+d)-pipeY(z-d))/(2*d)); }

// ---- kicker flight ----
const AMP_K = 4.2;
function hop(p){ const sf=Math.min(1,Math.max(0,(p-0.12)/0.76)); return AMP_K*4*sf*(1-sf); }
function xKicker(p){
  if(p<=0.12) return -18 + 12.5*(p/0.12);
  if(p>=0.88) return 9 + 2*((p-0.88)/0.12);
  const sf=(p-0.12)/0.76;
  return -5.5 + 14.5*sf;
}
function computeKicker(p){
  const sf = Math.min(1, Math.max(0,(p-0.12)/0.76));
  const inFlight = p>0.12 && p<0.88;
  const x = xKicker(p);
  const baseY = inFlight ? groundY(RAMP_END) + (groundY(LAND_X)-groundY(RAMP_END))*sf : groundY(x);
  return {x, y: baseY+1.42+hop(p), z:0, sf, inFlight};
}

// ---- pipe flight (single-side drop-in + one hit, rides the curved wall before launch) ----
const AMP_P = 6;
const G0 = 0.24, START_A = 0.9;
const LEAVE_A = COPING_A - 0.5;
const DRIFT = 0.3, PIPE_RAIL_CLEARANCE = 0.62;
const LAND_A = LEAVE_A + DRIFT;
function computePipe(p, pipeSide=-1){
  const side = pipeSide, lp = p;
  const inFlight = lp>G0 && lp<(1-G0);
  const sf = Math.min(1, Math.max(0,(lp-G0)/(1-2*G0)));
  const x = -3.5 + 7.0*p;
  const baseY = pipeBaseY(x);
  let z, y, wallRiding=false, wallQ=0;
  if(inFlight){
    z = side*(-LEAVE_A - DRIFT*sf);
    const y0 = pipeY(LEAVE_A), y1 = pipeY(LAND_A);
    const endpointLift = PIPE_RAIL_CLEARANCE*(1 - 4*sf*(1-sf));
    y = baseY + y0 + (y1-y0)*sf + AMP_P*4*sf*(1-sf) + 1.42 + endpointLift;
    // still carrying the ascent's yaw direction through the air
    return {x, y, z, sf, inFlight, side, wallRiding, wallQ, yawSign:-side};
  } else {
    let zc, q, yawSign, ascending;
    if(lp<=G0){ q=lp/G0; zc = side*(-START_A - (LEAVE_A-START_A)*q); wallQ=q; yawSign=side; ascending=true; }
    else { q=(lp-(1-G0))/G0; zc = side*(-LAND_A + (LAND_A-START_A)*q); wallQ=1-q; yawSign=-side; ascending=false; }
    const ang = pipeAngleCap(zc);
    y = baseY + pipeY(zc) + (1.42+PIPE_RAIL_CLEARANCE)*Math.cos(ang);
    z = zc + (1.42+PIPE_RAIL_CLEARANCE)*Math.sin(ang);
    wallRiding=true;
    return {x, y, z, sf, inFlight, side, wallRiding, wallQ, ang, yawSign, zc, ascending};
  }
}

const TRICKS = {
  straightair: {spins:[0], tx:0, tz:0, off:0, oz:0, pipeDisplaySpin:180, pipeActualSpin:0},
  upright: {spins:[180,360,540,720], tx:0, tz:0, off:0, oz:0},
  alleyoop: {spins:[180,360,540], tx:0, tz:0, off:0, oz:0, pipeSpinDir:-1, pipeNoDisplayOffset:true, ssSpinDir:-1},
  airtofakie: {spins:[0], tx:0, tz:0, off:0, oz:0, pipeActualSpin:0, pipeSwitchExit:true, ssSwitchExit:true},
  cork:  {spins:[360,540,720,900,1080,1260,1440], tx:0.35, tz:0.55, off:0.95, oz:0.35},
  rodeo: {spins:[360,540,720,900,1080], tx:0.85, tz:0.15, off:1.25, oz:0},
  misty: {spins:[540,720,900,1080,1260], tx:-0.85, tz:0.2, off:-1.25, oz:0},
  bio:   {spins:[540,720,900,1080,1260], tx:-0.4, tz:0.1, off:-0.55, oz:0},
  flatflip: {spins:[360,540,720,900,1080], tx:-1.3, tz:0.05, off:-0.4, oz:0},
  dspin: {spins:[360,540,720,900,1080], tx:1.05, tz:0.35, off:0.9, oz:0.25},
  whiskey: {spins:[180,360,540,720], tx:0.05, tz:1.15, off:1.35, oz:0.55},
  backflip: {spins:[0,180,360], tx:0, tz:0, off:0, oz:0, flip:360},
  frontflip: {spins:[0,180,360], tx:0, tz:0, off:0, oz:0, flip:-360}
};

const HIP_COEF = 1.5, KNEE_COEF = 2.6;

// FK rig
const skier = new THREE.Object3D();
function makeLeg(zoff){
  const hip = new THREE.Object3D(); hip.position.set(0,-0.05,zoff); skier.add(hip);
  const knee = new THREE.Object3D(); knee.position.set(0,-0.65,0); hip.add(knee);
  return {hip, knee};
}
const legL = makeLeg(0.16), legR = makeLeg(-0.16);
// ski sample points local to knee: tail, mid, far-tip (two heights)
const skiPts = [
  new THREE.Vector3(-0.90,-0.72,0),
  new THREE.Vector3(1.00,-0.72,0),
  new THREE.Vector3(1.31,-0.69,0)
];

const eu = new THREE.Euler(), Y = new THREE.Vector3(0,1,0);
const qT = new THREE.Quaternion(), qS = new THREE.Quaternion(), qF = new THREE.Quaternion(), qO = new THREE.Quaternion(), qTmp = new THREE.Quaternion();

const GLEAVE_K = THREE.MathUtils.degToRad(16), GLAND_K = groundSlopeAngle(LAND_X);
function pipeAngleCap(z){ return Math.max(-1.3, Math.min(1.3, pipeSlopeAngle(z))); }

// Basic rule: whenever grounded (not airborne) the body and ski must point exactly parallel to
// the true direction of travel -- for a kicker that's down the fall line (x), for a pipe wall it's
// the actual (x,z) tangent of the ride, which is dominated by the across-pipe (z) climb, not x.
// Since the wall-ride schedule is exactly piecewise-linear in p, the true tangent is analytic
// (constant per ascending/descending leg) -- no finite-difference noise, no artificial capping.
// During flight the trick's own spin takes over and the skier is free, per the same rule.
const ASC_YAW_FULL = Math.atan((LEAVE_A - START_A) / (0.5*G0*7));
const DESC_YAW_FULL = Math.atan((LAND_A - START_A) / (0.5*G0*7));
// Ski-plate-like-a-train-rail rule: while in contact with snow, yaw is the full analytic
// direction of travel for the whole ride. Air can spin freely; landing may become switch.
function yawMag(pos){
  return pos.ascending ? ASC_YAW_FULL : DESC_YAW_FULL;
}
function computeYaw(mode, pos){
  if(mode==='kicker' || pos.inFlight) return 0;
  return pos.yawSign * yawMag(pos);
}

function evalFrame(mode, trickKey, spinSS, p, pipeSide=-1){
  const t = TRICKS[trickKey];
  const spin = mode==='pipe' && t.pipeActualSpin !== undefined ? t.pipeActualSpin : spinSS;
  const pos = mode==='kicker' ? computeKicker(p) : computePipe(p, pipeSide);
  const sf = pos.sf;
  const tiltScale = Math.min(1, sf*2.4, (1-sf)*2.4);
  let gBasePipeFlight = 0;
  if(!pos.inFlight){
    let gAngle = mode==='kicker' ? groundSlopeAngle(pos.x) : pos.ang;
    eu.set(mode==='pipe' ? gAngle : 0, 0, mode==='pipe' ? -PIPE_SLOPE_RAD : gAngle);
  } else if(mode==='kicker'){
    const gBase = GLEAVE_K + (GLAND_K-GLEAVE_K)*sf;
    eu.set(t.tx*tiltScale, 0, t.tz*tiltScale + gBase);
  } else {
    const gLeave = pipeAngleCap(-pos.side*LEAVE_A), gLand = pipeAngleCap(-pos.side*LAND_A);
    const gBase = gLeave + (gLand-gLeave)*sf;
    gBasePipeFlight = gBase;
    eu.set(t.tx*tiltScale + gBase, 0, t.tz*tiltScale - PIPE_SLOPE_RAD);
  }
  qT.setFromEuler(eu);
  const spinSign = mode==='pipe' ? pos.side * (t.pipeSpinDir || 1) : (t.ssSpinDir || 1);
  const switchExit = (mode==='pipe' && t.pipeSwitchExit && !pos.inFlight && p>(1-G0)) || (mode==='kicker' && t.ssSwitchExit && !pos.inFlight && p>=0.88);
  const yaw = computeYaw(mode, pos) + (switchExit ? Math.PI : 0);
  qS.setFromAxisAngle(Y, THREE.MathUtils.degToRad(spin*sf*spinSign) + yaw);
  qF.setFromAxisAngle(new THREE.Vector3(0,0,1), THREE.MathUtils.degToRad((t.flip||0)*sf));
  eu.set(t.off*tiltScale, 0, (t.oz||0)*tiltScale); qO.setFromEuler(eu);
  qTmp.copy(qT).multiply(qS).multiply(qF).multiply(qO);

  const flipLift = Math.abs(t.flip||0)>0 && pos.inFlight ? 0.45*Math.min(1, sf*8, (1-sf)*4) : 0;
  skier.position.set(pos.x, pos.y+flipLift, pos.z);
  skier.quaternion.copy(qTmp);
  const tuck = pos.wallRiding ? 0 : Math.min(1, sf*4.6, (1-sf)*2.1);
  legL.hip.rotation.z = tuck*HIP_COEF; legL.knee.rotation.z = -tuck*KNEE_COEF;
  legR.hip.rotation.z = tuck*HIP_COEF; legR.knee.rotation.z = -tuck*KNEE_COEF;
  skier.updateMatrixWorld(true);

  let minClear = Infinity, worst = null;
  for(const knee of [legL.knee, legR.knee]){
    for(const lp of skiPts){
      const world = lp.clone().applyMatrix4(knee.matrixWorld);
      const terrain = mode==='kicker' ? groundY(world.x) : pipeWorldY(world.x, world.z);
      const clear = world.y - terrain;
      if(clear < minClear){ minClear = clear; worst = {world, terrain, clear}; }
    }
  }
  return {pos, minClear, worst};
}

function runCheck(mode){
  let globalMin = Infinity, globalWorst=null;
  const clips = [];
  const sides = mode === 'pipe' ? [-1, 1] : [null];
  for(const side of sides){
    for(const trickKey of Object.keys(TRICKS)){
      for(const spinSS of TRICKS[trickKey].spins){
        for(let i=0;i<=200;i++){
          const p = i/200;
          const r = evalFrame(mode, trickKey, spinSS, p, side ?? -1);
          const displaySpin = mode==='pipe' && TRICKS[trickKey].pipeDisplaySpin !== undefined
            ? TRICKS[trickKey].pipeDisplaySpin
            : spinSS+(mode==='pipe'&&spinSS>0&&!TRICKS[trickKey].pipeNoDisplayOffset?180:0);
          if(r.minClear < globalMin){ globalMin = r.minClear; globalWorst = {side, trickKey, spinSS, displaySpin, p, ...r}; }
          if(r.minClear < -0.02){ clips.push({side, trickKey, spinSS, p:p.toFixed(3), clear:r.minClear.toFixed(3)}); }
        }
      }
    }
  }
  return {globalMin, globalWorst, clips};
}

for(const mode of ['kicker','pipe']){
  const res = runCheck(mode);
  console.log('===', mode, '===');
  console.log('global min clearance:', res.globalMin.toFixed(3));
  if(res.globalWorst){
    console.log('worst at trick=', res.globalWorst.trickKey, 'p=', res.globalWorst.p.toFixed(3), 'world=', res.globalWorst.worst.world, 'terrain=', res.globalWorst.worst.terrain.toFixed(3));
  }
  console.log('clip count (<-0.02):', res.clips.length);
  if(res.clips.length) console.log(res.clips.slice(0,15));
}
