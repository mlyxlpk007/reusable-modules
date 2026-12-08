import * as THREE from 'three';

// Scene from XFlow's frontend/src/pages/Login.jsx. Geography and shaders are self-contained.
export function createEarthScene(camera) {
  const scene = new THREE.Scene();
  let scanDotMat = null;
  let landFogMat = null;
  let oceanWaveMat = null;

  const continentPolygons = [
    { pts: [[-170,68],[-140,72],[-100,70],[-70,65],[-55,48],[-65,45],[-82,28],[-95,25],[-105,22],[-118,32],[-122,38],[-130,50],[-140,60],[-165,64],[-170,68]] },
    { pts: [[-55,82],[-42,82],[-20,78],[-18,68],[-38,62],[-52,62],[-55,72],[-55,82]] },
    { pts: [[-72,12],[-60,6],[-40,0],[-35,-8],[-38,-20],[-42,-28],[-50,-35],[-58,-42],[-68,-50],[-72,-42],[-75,-30],[-72,-15],[-68,-2],[-72,12]] },
    { pts: [[-10,36],[0,42],[10,48],[20,58],[30,62],[42,68],[52,72],[60,68],[60,55],[50,48],[45,40],[25,36],[12,38],[0,42],[-10,36]] },
    { pts: [[-5,16],[10,16],[25,30],[35,35],[45,12],[50,10],[48,2],[40,-12],[38,-30],[32,-34],[18,-32],[12,-16],[8,0],[-5,4],[-18,14],[-5,16]] },
    { pts: [[50,38],[60,48],[80,54],[100,52],[120,58],[140,60],[158,66],[170,64],[175,58],[170,48],[150,42],[130,35],[120,28],[105,25],[95,18],[85,22],[72,30],[60,32],[50,38]] },
    { pts: [[95,8],[105,-2],[110,-7],[108,-2],[105,5],[95,8]] },
    { pts: [[115,-2],[130,-3],[140,-8],[148,-8],[155,-4],[142,-2],[130,-2],[115,-2]] },
    { pts: [[115,-16],[130,-12],[146,-18],[152,-26],[150,-36],[138,-38],[130,-34],[120,-28],[116,-22],[115,-16]] },
    { pts: [[168,-36],[176,-38],[178,-44],[172,-46],[168,-40],[168,-36]] },
    { pts: [[130,32],[137,34],[142,40],[145,44],[143,42],[135,34],[130,32]] },
    { pts: [[44,-14],[48,-16],[50,-22],[50,-26],[45,-24],[44,-18],[44,-14]] },
  ];

  const sameLonLat = (a, b) => Math.abs(a[0] - b[0]) < 0.001 && Math.abs(a[1] - b[1]) < 0.001;
  const openPolygonPoints = (pts) => {
    if (pts.length > 1 && sameLonLat(pts[0], pts[pts.length - 1])) return pts.slice(0, -1);
    return pts.slice();
  };

  const smoothClosedPolygon = (pts, iterations = 2) => {
    let points = openPolygonPoints(pts);
    if (points.length < 3) return points;
    for (let iter = 0; iter < iterations; iter++) {
      const nextPoints = [];
      for (let i = 0; i < points.length; i++) {
        const current = points[i];
        const next = points[(i + 1) % points.length];
        nextPoints.push([
          current[0] * 0.75 + next[0] * 0.25,
          current[1] * 0.75 + next[1] * 0.25,
        ]);
        nextPoints.push([
          current[0] * 0.25 + next[0] * 0.75,
          current[1] * 0.25 + next[1] * 0.75,
        ]);
      }
      points = nextPoints;
    }
    return points;
  };

  const lonLatToVec3 = (lon, lat, r) => {
    const phi = (90 - lat) * Math.PI / 180;
    const theta = (lon + 90) * Math.PI / 180;
    return new THREE.Vector3(-Math.sin(phi) * Math.cos(theta) * r, Math.cos(phi) * r, Math.sin(phi) * Math.sin(theta) * r);
  };

  const landPolygons = continentPolygons.map((poly) => ({
    pts: smoothClosedPolygon(poly.pts, 1),
  }));

  const pointInPolygon = (lon, lat, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  const isLand = (lon, lat) => {
    if (lat > 72 || lat < -65) return false;
    return landPolygons.some((poly) => pointInPolygon(lon, lat, poly.pts));
  };

  const pushLandFillPoints = (target, edgeTarget, poly, radius, latStep, lonStep) => {
    const points = openPolygonPoints(poly);
    if (points.length < 3) return;
    const lats = points.map((point) => point[1]);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const startLat = Math.ceil(minLat / latStep) * latStep;
    for (let lat = startLat; lat <= maxLat; lat += latStep) {
      const intersections = [];
      for (let i = 0; i < points.length; i++) {
        const current = points[i];
        const next = points[(i + 1) % points.length];
        const y1 = current[1];
        const y2 = next[1];
        if ((y1 <= lat && y2 > lat) || (y2 <= lat && y1 > lat)) {
          const t = (lat - y1) / (y2 - y1);
          intersections.push(current[0] + (next[0] - current[0]) * t);
        }
      }
      intersections.sort((a, b) => a - b);
      for (let i = 0; i + 1 < intersections.length; i += 2) {
        const left = intersections[i];
        const right = intersections[i + 1];
        const startLon = Math.ceil(left / lonStep) * lonStep;
        edgeTarget.push([left, lat], [right, lat]);
        for (let lon = startLon; lon <= right; lon += lonStep) {
          target.push({ pos: lonLatToVec3(lon, lat, radius), size: 0.008 + Math.random() * 0.022 });
        }
      }
    }
  };

  const R = 2.0;
  const earthGroup = new THREE.Group();
  scene.add(earthGroup);

  // ═══ 1. 水平扫描线 — 随机圆点 ═══
  const scanGroup = new THREE.Group();
  earthGroup.add(scanGroup);

  const latStep = 0.4;
  const scanLonStep = 0.6;
  const landPoints = [];
  const landEdgePoints = [];
  landPolygons.forEach((poly) => pushLandFillPoints(landPoints, landEdgePoints, poly.pts, R + 0.005, latStep, scanLonStep));

  if (landPoints.length > 0) {
    const dotCount = landPoints.length;
    const dotPos = new Float32Array(dotCount * 3), dotCol = new Float32Array(dotCount * 3), dotSize = new Float32Array(dotCount);
    for (let i = 0; i < dotCount; i++) {
      const { pos, size } = landPoints[i];
      dotPos[i * 3] = pos.x; dotPos[i * 3 + 1] = pos.y; dotPos[i * 3 + 2] = pos.z;
      dotCol[i * 3] = 0.4 + Math.random() * 0.4;
      dotCol[i * 3 + 1] = 0.8 + Math.random() * 0.2;
      dotCol[i * 3 + 2] = 0.85 + Math.random() * 0.15;
      dotSize[i] = size;
    }
    const dotGeo = new THREE.BufferGeometry();
    dotGeo.setAttribute('position', new THREE.BufferAttribute(dotPos, 3));
    dotGeo.setAttribute('color', new THREE.BufferAttribute(dotCol, 3));
    dotGeo.setAttribute('size', new THREE.BufferAttribute(dotSize, 1));
    const dotMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `attribute float size; varying vec3 vColor; varying float vAlpha; uniform float uTime;
        void main(){vec4 mv=modelViewMatrix*vec4(position,1.0);gl_PointSize=size*350.0/-mv.z;gl_Position=projectionMatrix*mv;vColor=color;
        float facing=dot(normalize(normalMatrix*position),normalize(-mv.xyz));facing=max(facing,0.0);
        vAlpha=0.85;}`,
      fragmentShader: `varying vec3 vColor; varying float vAlpha;
        void main(){float d=length(gl_PointCoord-0.5)*2.0;if(d>1.0)discard;float a=smoothstep(1.0,0.1,d)*vAlpha;float g=exp(-d*2.5)*0.8;gl_FragColor=vec4(vColor+g*vColor,a);}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    });
    scanDotMat = dotMat;
    scanGroup.add(new THREE.Points(dotGeo, dotMat));

    // ══ Land fog glow layer (softer, wider aura) ══
    const fogSizes = new Float32Array(dotCount);
    for (let i = 0; i < dotCount; i++) fogSizes[i] = dotSize[i] * 1.5;
    const fogGeo = new THREE.BufferGeometry();
    fogGeo.setAttribute('position', new THREE.BufferAttribute(dotPos, 3));
    fogGeo.setAttribute('color', new THREE.BufferAttribute(dotCol, 3));
    fogGeo.setAttribute('size', new THREE.BufferAttribute(fogSizes, 1));
    const fogGlowMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `attribute float size; varying vec3 vColor; varying float vAlpha; uniform float uTime;
        void main(){vec4 mv=modelViewMatrix*vec4(position,1.0);gl_PointSize=size*300.0/-mv.z;gl_Position=projectionMatrix*mv;vColor=color;
        float facing=dot(normalize(normalMatrix*position),normalize(-mv.xyz));facing=max(facing,0.0);
        vAlpha=(0.5+0.5*sin(uTime*1.5+position.x*6.0+position.y*4.0));}`,
      fragmentShader: `varying vec3 vColor; varying float vAlpha;
        void main(){float d=length(gl_PointCoord-0.5)*2.0;if(d>1.0)discard;float a=smoothstep(1.0,0.1,d)*vAlpha;float g=exp(-d*1.5)*0.55;gl_FragColor=vec4(vColor+g*vColor,a*0.35);}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    });
    landFogMat = fogGlowMat;
    scanGroup.add(new THREE.Points(fogGeo, fogGlowMat));
  }

  // ═══ 1.4. 海洋基底球 (Ocean base sphere) ═══
  const oceanBaseGeo = new THREE.SphereGeometry(R - 0.002, 64, 64);
  const oceanBaseMat = new THREE.MeshBasicMaterial({
    color: 0x0a1a33,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });
  earthGroup.add(new THREE.Mesh(oceanBaseGeo, oceanBaseMat));

  // ═══ 1.4b. 陆地底色球 (Land base color sphere) ═══
  const landBaseGeo = new THREE.SphereGeometry(R - 0.001, 64, 64);
  const landBaseMat = new THREE.MeshBasicMaterial({
    color: 0x0a3328,
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
  });
  earthGroup.add(new THREE.Mesh(landBaseGeo, landBaseMat));

  // ═══ 1.5. 海洋浪花粒子 (Ocean wave particles) ═══
  const oceanPoints = [];
  const oLatStep = 0.6;
  const oLonStep = 0.9;
  for (let lat = -88; lat <= 88; lat += oLatStep) {
    for (let lon = -180; lon <= 180; lon += oLonStep) {
      if (!isLand(lon, lat)) {
        oceanPoints.push({
          pos: lonLatToVec3(lon, lat, R + 0.004),
          size: 0.006 + Math.random() * 0.015,
        });
      }
    }
  }
  if (oceanPoints.length > 0) {
    const oN = oceanPoints.length;
    const oPos = new Float32Array(oN * 3), oCol = new Float32Array(oN * 3), oSz = new Float32Array(oN);
    for (let i = 0; i < oN; i++) {
      const { pos, size } = oceanPoints[i];
      oPos[i * 3] = pos.x; oPos[i * 3 + 1] = pos.y; oPos[i * 3 + 2] = pos.z;
      oCol[i * 3] = 0.02 + Math.random() * 0.06;
      oCol[i * 3 + 1] = 0.08 + Math.random() * 0.25;
      oCol[i * 3 + 2] = 0.35 + Math.random() * 0.55;
      oSz[i] = size;
    }
    const oGeo = new THREE.BufferGeometry();
    oGeo.setAttribute('position', new THREE.BufferAttribute(oPos, 3));
    oGeo.setAttribute('color', new THREE.BufferAttribute(oCol, 3));
    oGeo.setAttribute('size', new THREE.BufferAttribute(oSz, 1));
    const oMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `attribute float size; varying vec3 vColor; varying float vAlpha; uniform float uTime;
        void main(){
          float wave=sin(uTime*1.2+position.x*5.0+position.z*4.0)*0.03;
          vec3 wp=position+normalize(position)*wave;
          vec4 mv=modelViewMatrix*vec4(wp,1.0);
          gl_PointSize=size*280.0/-mv.z;gl_Position=projectionMatrix*mv;vColor=color;
          float flicker=0.5+0.5*sin(uTime*3.0+position.x*7.0+position.y*5.0+position.z*9.0);
          vAlpha=(0.25+0.75*flicker)*sin(uTime*1.0+position.x*4.0+position.y*4.0);}`,
      fragmentShader: `varying vec3 vColor; varying float vAlpha;
        void main(){float d=length(gl_PointCoord-0.5)*2.0;if(d>1.0)discard;
          float a=smoothstep(1.0,0.1,d)*vAlpha;
          float g=exp(-d*2.5)*0.4;
          gl_FragColor=vec4(vColor+g*vec3(0.05,0.3,0.9),a*0.65);}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    });
    oceanWaveMat = oMat;
    scanGroup.add(new THREE.Points(oGeo, oMat));
  }

  // ═══ 1.6. 大陆轮廓线 — derived from fill scanline edges ═══
  const outlineGroup = new THREE.Group();
  earthGroup.add(outlineGroup);
  const outlineMats = [];

  const addOutlineLayer = (edgePoints, radius, minSize, sizeRange, color, alphaMul, pointScale) => {
    const n = edgePoints.length;
    if (n === 0) return;
    const gPos = new Float32Array(n * 3), gCol = new Float32Array(n * 3), gSz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const pos = lonLatToVec3(edgePoints[i][0], edgePoints[i][1], radius);
      gPos[i * 3] = pos.x; gPos[i * 3 + 1] = pos.y; gPos[i * 3 + 2] = pos.z;
      gCol[i * 3] = color[0]; gCol[i * 3 + 1] = color[1]; gCol[i * 3 + 2] = color[2];
      gSz[i] = minSize + Math.random() * sizeRange;
    }
    const glowGeo = new THREE.BufferGeometry();
    glowGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3)); glowGeo.setAttribute('color', new THREE.BufferAttribute(gCol, 3)); glowGeo.setAttribute('size', new THREE.BufferAttribute(gSz, 1));
    const glowMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `attribute float size; varying vec3 vColor; varying float vAlpha; uniform float uTime;
        void main(){vec4 mv=modelViewMatrix*vec4(position,1.0);gl_PointSize=size*${pointScale.toFixed(1)}/-mv.z;gl_Position=projectionMatrix*mv;vColor=color;
        float facing=dot(normalize(normalMatrix*position),normalize(-mv.xyz));facing=max(facing,0.0);
        vAlpha=(0.3+0.3*sin(uTime*2.0+position.x*3.0));}`,
      fragmentShader: `varying vec3 vColor; varying float vAlpha;
        void main(){float d=length(gl_PointCoord-0.5)*2.0;if(d>1.0)discard;float a=smoothstep(1.0,0.1,d)*vAlpha;float g=exp(-d*2.0)*0.6;gl_FragColor=vec4(vColor+g*vColor,a*${alphaMul.toFixed(2)});}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    });
    outlineMats.push(glowMat);
    outlineGroup.add(new THREE.Points(glowGeo, glowMat));
  };

  addOutlineLayer(landEdgePoints, R + 0.018, 0.055, 0.02, [0, 0.7, 0.9], 0.35, 210);
  addOutlineLayer(landEdgePoints, R + 0.02, 0.026, 0.014, [0, 0.9, 1.0], 0.65, 190);

  // ═══ 3. 经纬网格 ═══
  const gridGroup = new THREE.Group();
  earthGroup.add(gridGroup);
  const createCircleLine = (radius, segments, color, opacity) => {
    const pts = [];
    for (let i = 0; i <= segments; i++) { pts.push(new THREE.Vector3(Math.cos(i / segments * Math.PI * 2) * radius, 0, Math.sin(i / segments * Math.PI * 2) * radius)); }
    return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
  };
  for (let lat = -80; lat <= 80; lat += 10) { const r = R * Math.cos(lat * Math.PI / 180); const y = R * Math.sin(lat * Math.PI / 180); const ring = createCircleLine(r + 0.003, 180, 0x003344, 0.04); ring.position.y = y; gridGroup.add(ring); }
  // Prominent lines: Arctic/Antarctic circles, tropics, equator
  [{ lat: 66.5, color: 0x006688, op: 0.12 }, { lat: 45, color: 0x003355, op: 0.06 }, { lat: 23.5, color: 0x006688, op: 0.12 }, { lat: 15, color: 0x003355, op: 0.06 }, { lat: 0, color: 0x0099cc, op: 0.15 }, { lat: -15, color: 0x003355, op: 0.06 }, { lat: -23.5, color: 0x006688, op: 0.12 }, { lat: -45, color: 0x003355, op: 0.06 }, { lat: -66.5, color: 0x006688, op: 0.12 }].forEach(({ lat, color, op }) => {
    const r = R * Math.cos(lat * Math.PI / 180); const y = R * Math.sin(lat * Math.PI / 180); const ring = createCircleLine(r + 0.005, 240, color, op); ring.position.y = y; gridGroup.add(ring);
  });
  for (let lon = 0; lon < 180; lon += 15) { const ring = createCircleLine(R + 0.003, 180, 0x004455, 0.04); ring.rotation.y = lon * Math.PI / 180; ring.rotation.x = Math.PI / 2; gridGroup.add(ring); }

  // ═══ 4. 大气光晕 ═══
  const atmoGeo = new THREE.SphereGeometry(R + 0.15, 64, 64);
  const atmoMat = new THREE.ShaderMaterial({
    uniforms: { glowColor: { value: new THREE.Color(0x006688) }, viewVector: { value: camera.position } },
    vertexShader: `uniform vec3 viewVector; varying float intensity;
      void main(){vec3 vNorm=normalize(normalMatrix*normal);vec3 vNormel=normalize(normalMatrix*viewVector);intensity=pow(0.65-dot(vNorm,vNormel),3.0);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `uniform vec3 glowColor; varying float intensity;
      void main(){gl_FragColor=vec4(glowColor*intensity,intensity*0.04);}`,
    side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  const atmosphere = new THREE.Mesh(atmoGeo, atmoMat);
  earthGroup.add(atmosphere);

  // ═══ 5. 背景网络 — 霓虹双色 + 雾化辉光 ═══
  const netGroup = new THREE.Group();
  scene.add(netGroup);

  const nodeCount = 80;
  const nodes = [];
  const lineSegments = [];
  const neonBlue = new THREE.Color(0x2266ff);
  const neonCyan = new THREE.Color(0x00bbff);

  for (let i = 0; i < nodeCount; i++) {
    const theta = Math.random() * Math.PI * 2, phi = Math.acos(2 * Math.random() - 1), r = 3.5 + Math.random() * 8;
    const pos = new THREE.Vector3(r * Math.sin(phi) * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta), r * Math.cos(phi));
    nodes.push(pos);

    // Glow halo around node
    const haloGeo = new THREE.SphereGeometry(0.04 + Math.random() * 0.03, 8, 8);
    const haloMat = new THREE.ShaderMaterial({
      uniforms: { glowColor: { value: neonBlue } },
      vertexShader: `varying vec3 vPos;
        void main(){vPos=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: `uniform vec3 glowColor; varying vec3 vPos;
        void main(){vec3 vd=normalize(-cameraPosition);float i=pow(0.7-dot(normalize(vPos),vd),2.5);gl_FragColor=vec4(glowColor,i*0.35);}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.copy(pos);
    netGroup.add(halo);
  }

  // Find connections
  for (let i = 0; i < nodeCount; i++) {
    for (let j = i + 1; j < nodeCount; j++) {
      if (nodes[i].distanceTo(nodes[j]) < 5) {
        lineSegments.push([nodes[i], nodes[j]]);
      }
    }
  }

  // ══ 三层雾化辉光 (Core + Inner + Outer) ══
  const fogPointsCore = [];
  const fogPointsInner = [];
  const fogPointsOuter = [];
  lineSegments.forEach(([a, b]) => {
    const steps = 15;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const p = new THREE.Vector3().lerpVectors(a, b, t);
      fogPointsCore.push({ pos: p, sz: 0.035 + Math.random() * 0.025, col: new THREE.Color(0x88ccff) });
      fogPointsInner.push({ pos: p, sz: 0.08 + Math.random() * 0.06, col: neonCyan });
      fogPointsOuter.push({ pos: p, sz: 0.15 + Math.random() * 0.10, col: neonBlue });
    }
  });

  const createFogMesh = (pts, szMul, glowExp, alphaMul) => {
    if (pts.length === 0) return null;
    const N = pts.length;
    const posA = new Float32Array(N * 3), colA = new Float32Array(N * 3), szA = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const { pos, sz, col } = pts[i];
      posA[i * 3] = pos.x; posA[i * 3 + 1] = pos.y; posA[i * 3 + 2] = pos.z;
      colA[i * 3] = col.r; colA[i * 3 + 1] = col.g; colA[i * 3 + 2] = col.b;
      szA[i] = sz;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(posA, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colA, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(szA, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `attribute float size; varying vec3 vColor; varying float vAlpha; uniform float uTime;
        void main(){vec4 mv=modelViewMatrix*vec4(position,1.0);gl_PointSize=size*${szMul.toFixed(1)}/-mv.z;gl_Position=projectionMatrix*mv;vColor=color;vAlpha=0.5+0.5*sin(uTime*2.0+position.x*0.5);}`,
      fragmentShader: `varying vec3 vColor; varying float vAlpha;
        void main(){float d=length(gl_PointCoord-0.5)*2.0;if(d>1.0)discard;float a=smoothstep(1.0,0.05,d)*vAlpha;float g=exp(-d*${glowExp.toFixed(1)})*0.7;gl_FragColor=vec4(vColor+g*vColor,a*${alphaMul.toFixed(2)});}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    });
    const mesh = new THREE.Points(geo, mat);
    mesh.userData = { mat };
    return mesh;
  };

  const coreFog = createFogMesh(fogPointsCore, 200.0, 2.5, 0.55);
  const innerFog = createFogMesh(fogPointsInner, 300.0, 1.5, 0.45);
  const outerFog = createFogMesh(fogPointsOuter, 450.0, 1.0, 0.18);
  if (coreFog) netGroup.add(coreFog);
  if (innerFog) netGroup.add(innerFog);
  if (outerFog) netGroup.add(outerFog);

  // ═══ 6. 背景粒子 ═══
  const bgParticleCount = 800;
  const bgPos = new Float32Array(bgParticleCount * 3), bgCol = new Float32Array(bgParticleCount * 3), bgSize = new Float32Array(bgParticleCount);
  for (let i = 0; i < bgParticleCount; i++) {
    const theta = Math.random() * Math.PI * 2, phi = Math.acos(2 * Math.random() - 1), r = 4 + Math.random() * 15;
    bgPos[i * 3] = r * Math.sin(phi) * Math.cos(theta); bgPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta); bgPos[i * 3 + 2] = r * Math.cos(phi);
    const b = 0.3 + Math.random() * 0.7;
    bgCol[i * 3] = 0.0;
    bgCol[i * 3 + 1] = b * 0.8;
    bgCol[i * 3 + 2] = b * 0.5;
    bgSize[i] = 0.02 + Math.random() * 0.06;
  }
  const bgGeo = new THREE.BufferGeometry();
  bgGeo.setAttribute('position', new THREE.BufferAttribute(bgPos, 3)); bgGeo.setAttribute('color', new THREE.BufferAttribute(bgCol, 3)); bgGeo.setAttribute('size', new THREE.BufferAttribute(bgSize, 1));
  const bgMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: `attribute float size; varying vec3 vColor; varying float vAlpha; varying float vDepth; uniform float uTime;
      void main(){vec4 mv=modelViewMatrix*vec4(position,1.0);gl_PointSize=size*120.0/-mv.z;gl_Position=projectionMatrix*mv;vColor=color;
        vDepth=position.z;
        vAlpha=0.2+0.8*sin(uTime*0.3+position.x*0.2);}`,
    fragmentShader: `varying vec3 vColor; varying float vAlpha; varying float vDepth;
      void main(){float d=length(gl_PointCoord-0.5)*2.0;if(d>1.0)discard;
        float earthOcclusion=smoothstep(-1.0,0.5,vDepth);
        gl_FragColor=vec4(vColor,smoothstep(1.0,0.0,d)*vAlpha*0.4*earthOcclusion);}`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
  });
  scene.add(new THREE.Points(bgGeo, bgMat));

  const animatedMaterials = [scanDotMat, landFogMat, oceanWaveMat, ...outlineMats, bgMat,
    coreFog?.material, innerFog?.material, outerFog?.material].filter(Boolean);
  atmosphere.material.uniforms.viewVector.value = camera.position.clone().normalize();
  return {
    scene,
    earthGroup,
    setTime(seconds) {
      for (const material of animatedMaterials) material.uniforms.uTime.value = seconds;
    },
  };
}
