(function (global) {
  'use strict';

  var MianhuApp = (global.MianhuApp = global.MianhuApp || {});

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 合并多个 BufferGeometry（position + normal + 可选 uv，无 color 属性，严格适配 r147 vertexColors: false）
  function mergePartGeometries(THREE, parts, preserveUv) {
    var nonIndexed = [];
    var totalVerts = 0;
    for (var i = 0; i < parts.length; i++) {
      var g = parts[i].index ? parts[i].toNonIndexed() : parts[i];
      if (!g.attributes.normal) {
        g.computeVertexNormals();
      }
      nonIndexed.push(g);
      totalVerts += g.attributes.position.count;
    }

    var positions = new Float32Array(totalVerts * 3);
    var normals = new Float32Array(totalVerts * 3);
    var uvs = preserveUv ? new Float32Array(totalVerts * 2) : null;
    var offset = 0;

    for (var j = 0; j < nonIndexed.length; j++) {
      var src = nonIndexed[j];
      var vCount = src.attributes.position.count;
      var pos = src.attributes.position.array;
      var norm = src.attributes.normal.array;
      positions.set(pos, offset * 3);
      normals.set(norm, offset * 3);
      if (uvs) {
        if (src.attributes.uv) {
          uvs.set(src.attributes.uv.array, offset * 2);
        }
      }
      offset += vCount;
      if (src !== parts[j]) src.dispose();
    }

    var merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    if (uvs) {
      merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
    return merged;
  }

  function createSkyDome(THREE) {
    var uniforms = {
      uTopColor: { value: new THREE.Color(0x3a6ea5).convertSRGBToLinear() },
      uMidColor: { value: new THREE.Color(0x88b4dc).convertSRGBToLinear() },
      uHorizonColor: { value: new THREE.Color(0xe8d1ae).convertSRGBToLinear() },
      uGroundColor: { value: new THREE.Color(0x8c8778).convertSRGBToLinear() },
      uSunDir: { value: new THREE.Vector3(0.55, 0.42, 0.72).normalize() },
      uSunColor: { value: new THREE.Color(0xffe1b0).convertSRGBToLinear() },
      uSunGlow: { value: 0.75 }
    };

    var vertexShader = [
      'varying vec3 vWorldDir;',
      'void main() {',
      '  vWorldDir = normalize(position);',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
      '}'
    ].join('\n');

    var fragmentShader = [
      'uniform vec3 uTopColor;',
      'uniform vec3 uMidColor;',
      'uniform vec3 uHorizonColor;',
      'uniform vec3 uGroundColor;',
      'uniform vec3 uSunDir;',
      'uniform vec3 uSunColor;',
      'uniform float uSunGlow;',
      'varying vec3 vWorldDir;',
      'void main() {',
      '  vec3 d = normalize(vWorldDir);',
      '  float h = d.y;',
      '  vec3 col;',
      '  if (h >= 0.0) {',
      '    float tLow = smoothstep(0.0, 0.24, h);',
      '    float tHigh = smoothstep(0.18, 0.85, h);',
      '    col = mix(uHorizonColor, uMidColor, tLow);',
      '    col = mix(col, uTopColor, tHigh);',
      '  } else {',
      '    col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.22, h));',
      '  }',
      '  float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);',
      '  float halo = pow(sunAmt, 12.0) * 0.35 + pow(sunAmt, 160.0) * 1.15;',
      '  col += uSunColor * halo * uSunGlow;',
      '  gl_FragColor = vec4(col, 1.0);',
      '  #include <tonemapping_fragment>',
      '  #include <encodings_fragment>',
      '}'
    ].join('\n');

    // 半径 9800m，彻底囊括 ±4800m 群山裙边与 4672m 远景铁山笔架峰
    var geo = new THREE.SphereGeometry(9800, 24, 14);
    var mat = new THREE.ShaderMaterial({
      uniforms: uniforms,
      vertexShader: vertexShader,
      fragmentShader: fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'sky_dome';
    mesh.frustumCulled = false;
    return mesh;
  }

  function makeLimbSegment(THREE, x0, y0, z0, x1, y1, z1, rBot, rTop, segs) {
    var dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    var len = Math.hypot(dx, dy, dz) || 0.001;
    var g = new THREE.CylinderGeometry(rTop, rBot, len, segs || 6, 1, false);
    var dir = new THREE.Vector3(dx / len, dy / len, dz / len);
    var quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    var mat4 = new THREE.Matrix4().compose(
      new THREE.Vector3((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5),
      quat,
      new THREE.Vector3(1, 1, 1)
    );
    g.applyMatrix4(mat4);
    return g;
  }

  function buildTreeGeometries(THREE) {
    // 1) 轻量化树干（外围/远山用，底端 y=0, 顶端 y=1）
    var trunk = new THREE.CylinderGeometry(0.18, 0.36, 1.0, 5, 1, true);
    trunk.translate(0, 0.5, 0);

    // 2) 外围轻量化榕树宽冠（保持远景低面数）
    var b1 = new THREE.IcosahedronGeometry(0.76, 0);
    b1.scale(1.24, 0.62, 1.18);
    b1.translate(0, 0.24, 0);
    var b2 = new THREE.IcosahedronGeometry(0.56, 0);
    b2.scale(1.06, 0.54, 1.02);
    b2.translate(-0.46, 0.08, 0.22);
    var b3 = new THREE.IcosahedronGeometry(0.55, 0);
    b3.scale(1.04, 0.54, 1.02);
    b3.translate(0.44, 0.10, -0.22);
    var banyanCrown = mergePartGeometries(THREE, [b1, b2, b3], true);

    // 2B) 近景精细岭南大榕树（多主干扭曲分叉树干 + 悬垂气根簇 + 7簇层次叶冠）
    // 单位化高度 y ∈ [0, 1.15]，水平伸展 r ≈ 0.85（配合 sx = crownRx * 0.62 使枝干延展至树冠下）
    var trunkParts = [];
    // 板根基座
    trunkParts.push(makeLimbSegment(THREE, 0, 0, 0, 0.02, 0.36, -0.01, 0.24, 0.16, 7));
    var mainStems = [
      { ax: -0.08, az: 0.06, mx: -0.16, my: 0.58, mz: 0.12, bx: -0.58, by: 0.90, bz: 0.34, r0: 0.11, r1: 0.055 },
      { ax: 0.08, az: 0.04, mx: 0.18, my: 0.62, mz: 0.08, bx: 0.62, by: 0.92, bz: 0.20, r0: 0.105, r1: 0.05 },
      { ax: 0.02, az: -0.08, mx: 0.04, my: 0.60, mz: -0.18, bx: 0.16, by: 0.94, bz: -0.62, r0: 0.10, r1: 0.05 },
      { ax: -0.05, az: -0.06, mx: -0.14, my: 0.64, mz: -0.14, bx: -0.50, by: 0.88, bz: -0.44, r0: 0.095, r1: 0.048 }
    ];
    for (var ms = 0; ms < mainStems.length; ms++) {
      var st = mainStems[ms];
      trunkParts.push(makeLimbSegment(THREE, st.ax, 0.04, st.az, st.mx, st.my, st.mz, st.r0, st.r0 * 0.72, 6));
      trunkParts.push(makeLimbSegment(THREE, st.mx, st.my, st.mz, st.bx, st.by, st.bz, st.r0 * 0.70, st.r1, 6));
      // 向上支撑叶冠的次级分枝
      trunkParts.push(makeLimbSegment(THREE, st.mx, st.my, st.mz, st.mx * 0.6, 1.05, st.mz * 0.6, st.r0 * 0.55, 0.035, 5));
      trunkParts.push(makeLimbSegment(THREE, st.bx * 0.72, st.by * 0.90, st.bz * 0.72, st.bx * 1.15, 1.06, st.bz * 1.15, st.r1 * 0.85, 0.028, 5));
    }
    // 中央主枝
    trunkParts.push(makeLimbSegment(THREE, 0.01, 0.34, 0, -0.04, 1.02, 0.05, 0.12, 0.048, 6));
    var banyanCloseTrunk = mergePartGeometries(THREE, trunkParts, true);

    // 垂落气根簇（从外伸主枝下垂，独立颜色材质）
    var rootParts = [];
    var rootSpecs = [
      [-0.42, 0.82, 0.25, 0.24, 0.016], [-0.46, 0.84, 0.27, 0.34, 0.013],
      [-0.56, 0.89, 0.33, 0.28, 0.014], [0.44, 0.85, 0.14, 0.20, 0.016],
      [0.48, 0.86, 0.16, 0.32, 0.013], [0.60, 0.91, 0.19, 0.26, 0.015],
      [0.12, 0.86, -0.44, 0.22, 0.015], [0.16, 0.89, -0.52, 0.35, 0.013],
      [-0.36, 0.82, -0.32, 0.26, 0.015], [-0.44, 0.86, -0.40, 0.38, 0.013],
      [-0.20, 0.72, 0.16, 0.18, 0.014], [0.22, 0.74, -0.18, 0.22, 0.014]
    ];
    for (var rs = 0; rs < rootSpecs.length; rs++) {
      var rk = rootSpecs[rs];
      rootParts.push(makeLimbSegment(THREE, rk[0], rk[1], rk[2], rk[0] * 1.03, rk[3], rk[2] * 1.03, rk[4], rk[4] * 0.65, 5));
    }
    var banyanAerialRoots = mergePartGeometries(THREE, rootParts, true);

    // 7 簇多层次细化叶冠（细节级 Icosahedron(r, 1)）
    var closeCrownSpecs = [
      { x: 0.0,   y: 0.34, z: 0.0,   r: 0.66, sx: 1.18, sy: 0.56, sz: 1.14 },
      { x: -0.46, y: 0.16, z: 0.26,  r: 0.52, sx: 1.12, sy: 0.52, sz: 1.06 },
      { x: 0.48,  y: 0.18, z: 0.16,  r: 0.51, sx: 1.10, sy: 0.52, sz: 1.06 },
      { x: 0.12,  y: 0.20, z: -0.46, r: 0.50, sx: 1.08, sy: 0.52, sz: 1.08 },
      { x: -0.40, y: 0.14, z: -0.34, r: 0.48, sx: 1.06, sy: 0.50, sz: 1.04 },
      { x: 0.26,  y: 0.42, z: 0.18,  r: 0.42, sx: 1.10, sy: 0.54, sz: 1.04 },
      { x: -0.22, y: 0.40, z: -0.14, r: 0.42, sx: 1.08, sy: 0.54, sz: 1.06 }
    ];
    var ccParts = [];
    for (var cc = 0; cc < closeCrownSpecs.length; cc++) {
      var cs = closeCrownSpecs[cc];
      var cg = new THREE.IcosahedronGeometry(cs.r, 1);
      cg.scale(cs.sx, cs.sy, cs.sz);
      cg.translate(cs.x, cs.y, cs.z);
      ccParts.push(cg);
    }
    var banyanCloseCrown = mergePartGeometries(THREE, ccParts, true);

    // 2C) 亚热带棕榈树（大王椰/蒲葵：环纹微弯树干 + 羽状下垂叶冠）
    var pTrunkParts = [];
    var pSegs = 6;
    for (var ps = 0; ps < pSegs; ps++) {
      var t0 = ps / pSegs;
      var t1 = (ps + 1) / pSegs;
      var y0 = t0 * 0.90;
      var y1 = t1 * 0.90;
      var ox0 = Math.sin(t0 * 2.2) * 0.05;
      var ox1 = Math.sin(t1 * 2.2) * 0.05;
      var r0 = 0.26 - t0 * 0.11;
      var r1 = 0.26 - t1 * 0.11;
      pTrunkParts.push(makeLimbSegment(THREE, ox0, y0, 0, ox1, y1, 0, r0, r1, 7));
    }
    var palmTrunk = mergePartGeometries(THREE, pTrunkParts, true);

    var pCrownParts = [];
    // 顶部叶鞘绿颈
    pCrownParts.push(makeLimbSegment(THREE, 0, -0.16, 0, 0, 0.10, 0, 0.16, 0.19, 7));
    var frondCount = 11;
    for (var pf = 0; pf < frondCount; pf++) {
      var fAng = (pf / frondCount) * Math.PI * 2 + (pf % 2) * 0.14;
      var lift = (pf % 3 === 0) ? 0.30 : (pf % 3 === 1 ? 0.14 : -0.02);
      var fCos = Math.cos(fAng), fSin = Math.sin(fAng);
      // 内段叶柄斜上伸，外段叶羽弧垂
      var p1x = fCos * 0.52, p1y = 0.12 + lift, p1z = fSin * 0.52;
      var p2x = fCos * 1.05, p2y = -0.12 + lift * 0.55, p2z = fSin * 1.05;
      var fSeg1 = new THREE.BoxGeometry(0.18, 0.04, 0.56);
      fSeg1.translate(0, 0, 0.28);
      fSeg1.rotateX(-Math.atan2(p1y - 0.04, 0.52));
      fSeg1.rotateY(Math.atan2(fCos, fSin));
      fSeg1.translate(0, 0.04, 0);
      pCrownParts.push(fSeg1);

      var fSeg2 = new THREE.BoxGeometry(0.28, 0.03, 0.62);
      fSeg2.translate(0, 0, 0.31);
      fSeg2.rotateX(-Math.atan2(p2y - p1y, 0.55));
      fSeg2.rotateY(Math.atan2(fCos, fSin));
      fSeg2.translate(p1x, p1y, p1z);
      pCrownParts.push(fSeg2);
    }
    var palmCrown = mergePartGeometries(THREE, pCrownParts, true);

    // 3) 垂柳柔垂冠（外围轻量 + 近景高精分枝与垂柳叶帘）
    var w1 = new THREE.SphereGeometry(0.76, 6, 4);
    w1.scale(0.88, 1.15, 0.88);
    w1.translate(0, 0.1, 0);
    var w2 = new THREE.ConeGeometry(0.82, 1.15, 6, 1, true);
    w2.translate(0, -0.18, 0);
    var willowCrown = mergePartGeometries(THREE, [w1, w2], true);

    // 3B) 近景精细垂柳（扭曲分叉主干 + 多层次圆润垂柳帘叶冠，告别 6 棱圆锥体）
    var wTrunkParts = [];
    wTrunkParts.push(makeLimbSegment(THREE, 0, 0, 0, 0.06, 0.56, 0.04, 0.30, 0.18, 7));
    wTrunkParts.push(makeLimbSegment(THREE, 0.05, 0.48, 0.03, 0.42, 0.94, 0.22, 0.15, 0.06, 6));
    wTrunkParts.push(makeLimbSegment(THREE, 0.04, 0.50, 0.02, -0.36, 0.96, 0.28, 0.14, 0.055, 6));
    wTrunkParts.push(makeLimbSegment(THREE, 0.03, 0.52, 0.01, -0.06, 0.98, -0.44, 0.14, 0.055, 6));
    var willowCloseTrunk = mergePartGeometries(THREE, wTrunkParts, true);

    var wCrownParts = [];
    var wTop = new THREE.SphereGeometry(0.72, 12, 8);
    wTop.scale(1.06, 0.78, 1.04);
    wTop.translate(0, 0.34, 0);
    wCrownParts.push(wTop);
    var wTopAccent = new THREE.IcosahedronGeometry(0.46, 1);
    wTopAccent.scale(1.08, 0.85, 1.05);
    wTopAccent.translate(0.14, 0.52, -0.10);
    wCrownParts.push(wTopAccent);
    for (var wf = 0; wf < 7; wf++) {
      var wAng = (wf / 7) * Math.PI * 2 + 0.25;
      var wRad = 0.52 + (wf % 2) * 0.10;
      var wDrape = new THREE.IcosahedronGeometry(0.38, 1);
      wDrape.scale(0.84, 1.38 + (wf % 3) * 0.14, 0.84);
      wDrape.translate(
        Math.cos(wAng) * wRad,
        -0.08 - (wf % 2) * 0.10,
        Math.sin(wAng) * wRad
      );
      wCrownParts.push(wDrape);
    }
    var willowCloseCrown = mergePartGeometries(THREE, wCrownParts, true);

    // 4) 花树/竹林/远山林木簇冠（外围轻量 20 tris + 近景 4–5 簇细化有机叶冠）
    var clusterCrown = new THREE.IcosahedronGeometry(0.82, 0);
    clusterCrown.scale(1.12, 0.94, 1.06);
    clusterCrown.translate(0, 0.18, 0);

    var cTrunkParts = [];
    cTrunkParts.push(makeLimbSegment(THREE, 0, 0, 0, 0.02, 0.54, 0.0, 0.25, 0.14, 7));
    cTrunkParts.push(makeLimbSegment(THREE, 0.02, 0.46, 0.0, 0.40, 0.96, 0.20, 0.11, 0.045, 6));
    cTrunkParts.push(makeLimbSegment(THREE, 0.02, 0.48, 0.0, -0.36, 0.94, 0.24, 0.11, 0.045, 6));
    cTrunkParts.push(makeLimbSegment(THREE, 0.01, 0.50, 0.0, -0.10, 0.98, -0.38, 0.10, 0.04, 6));
    cTrunkParts.push(makeLimbSegment(THREE, 0.02, 0.52, 0.0, 0.18, 1.02, -0.26, 0.09, 0.038, 5));
    var clusterCloseTrunk = mergePartGeometries(THREE, cTrunkParts, true);

    var cCrownSpecs = [
      { x: 0.0,   y: 0.36, z: 0.0,   r: 0.58, sx: 1.12, sy: 0.78, sz: 1.08 },
      { x: 0.40,  y: 0.16, z: 0.22,  r: 0.46, sx: 1.08, sy: 0.74, sz: 1.04 },
      { x: -0.38, y: 0.18, z: 0.24,  r: 0.45, sx: 1.06, sy: 0.74, sz: 1.04 },
      { x: -0.12, y: 0.20, z: -0.40, r: 0.45, sx: 1.06, sy: 0.76, sz: 1.04 },
      { x: 0.26,  y: 0.26, z: -0.24, r: 0.40, sx: 1.04, sy: 0.76, sz: 1.02 }
    ];
    var cCrownParts = [];
    for (var cp = 0; cp < cCrownSpecs.length; cp++) {
      var csp = cCrownSpecs[cp];
      var cg2 = new THREE.IcosahedronGeometry(csp.r, 1);
      cg2.scale(csp.sx, csp.sy, csp.sz);
      cg2.translate(csp.x, csp.y, csp.z);
      cCrownParts.push(cg2);
    }
    var clusterCloseCrown = mergePartGeometries(THREE, cCrownParts, true);

    // 5) 球形修剪灌木带（细分提升近景圆润度）
    var shrub = new THREE.IcosahedronGeometry(0.60, 1);
    shrub.scale(1.18, 0.74, 1.18);
    shrub.translate(0, 0.30, 0);

    return {
      trunk: trunk,
      banyanCrown: banyanCrown,
      banyanCloseTrunk: banyanCloseTrunk,
      banyanAerialRoots: banyanAerialRoots,
      banyanCloseCrown: banyanCloseCrown,
      palmTrunk: palmTrunk,
      palmCrown: palmCrown,
      willowCrown: willowCrown,
      willowCloseTrunk: willowCloseTrunk,
      willowCloseCrown: willowCloseCrown,
      clusterCrown: clusterCrown,
      clusterCloseTrunk: clusterCloseTrunk,
      clusterCloseCrown: clusterCloseCrown,
      shrub: shrub
    };
  }

  function buildVegetation(THREE, Geo, group) {
    var vegGroup = new THREE.Group();
    vegGroup.name = 'subtropical_vegetation';

    var geos = buildTreeGeometries(THREE);
    var rand = mulberry32(202604);

    // Three.js r147 约束：使用 InstancedMesh.setColorAt() 时必须保持 vertexColors: false
    var trunkMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      vertexColors: false
    });
    var foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86,
      metalness: 0.02,
      vertexColors: false
    });

    var trunks = [];
    var banyans = [];
    var banyanCloseTrunks = [];
    var banyanAerialRoots = [];
    var banyanCloseCrowns = [];
    var palmTrunks = [];
    var palmCrowns = [];
    var willows = [];
    var willowCloseTrunks = [];
    var willowCloseCrowns = [];
    var clusters = [];
    var clusterCloseTrunks = [];
    var clusterCloseCrowns = [];
    var shrubs = [];

    function isCloseUpZone(x, z) {
      return x >= -500 && x <= 1200 && z >= -700 && z <= 1500;
    }

    // 柴港心园铺装步道、中心圆台与建筑构筑物精确避让（防止树木/灌木穿出步道）
    var chaigangLu = Geo.LANDUSES ? Geo.LANDUSES.find(function (l) { return l.name === '柴港心园'; }) : null;
    var cgCenter = (function () {
      if (!chaigangLu || !chaigangLu.pts || chaigangLu.pts.length < 3) return [746.1, 1224.9];
      var poly = chaigangLu.pts;
      var n = (poly.length > 1 && poly[0][0] === poly[poly.length - 1][0] && poly[0][1] === poly[poly.length - 1][1])
        ? poly.length - 1 : poly.length;
      var area = 0, cx = 0, cz = 0;
      for (var i = 0; i < n; i++) {
        var a = poly[i], b = poly[(i + 1) % n];
        var cross = a[0] * b[1] - b[0] * a[1];
        area += cross;
        cx += (a[0] + b[0]) * cross;
        cz += (a[1] + b[1]) * cross;
      }
      area *= 0.5;
      if (Math.abs(area) < 1e-5) return [746.1, 1224.9];
      return [cx / (6 * area), cz / (6 * area)];
    })();

    function isChaigangPavedOrBuilt(x, z) {
      var dx = x - cgCenter[0];
      var dz = z - cgCenter[1];
      if (Math.abs(dx) > 48 || Math.abs(dz) > 44) return false;
      // 中心圆广场 (r <= 18m)
      if (dx * dx + dz * dz < 18.0 * 18.0) return true;
      // 东西向 & 南北向十字花岗岩步道走廊 (净宽3.6m + 枝干冠幅留白)
      if (Math.abs(dx) < 35.5 && Math.abs(dz) < 4.8) return true;
      if (Math.abs(dx) < 4.8 && Math.abs(dz) < 30.5) return true;
      // 柴港亭 (24, -6), 西侧廊架 (-18, 8), 景石碑 (-28, 0)
      if (Math.hypot(dx - 24.0, dz - (-6.0)) < 7.5) return true;
      if (Math.abs(dx - (-18.0)) < 4.8 && Math.abs(dz - 8.0) < 12.2) return true;
      if (Math.hypot(dx - (-28.0), dz) < 4.8) return true;
      return false;
    }

    // 预计算交叉口与桥梁范围，避免行道树/家具落入交叉口或桥面
    var roadJunctions = [];
    var jNodeMap = new Map();
    var bridgeList = [];
    for (var ri0 = 0; ri0 < Geo.ROADS.length; ri0++) {
      var rd0 = Geo.ROADS[ri0];
      if (rd0.isBridge) {
        bridgeList.push(rd0);
        continue;
      }
      for (var pi0 = 0; pi0 < rd0.points.length; pi0++) {
        var pt0 = rd0.points[pi0];
        var jKey = pt0[0] + ',' + pt0[1];
        if (!jNodeMap.has(jKey)) jNodeMap.set(jKey, { x: pt0[0], z: pt0[1], count: 0, maxW: 0 });
        var jEnt = jNodeMap.get(jKey);
        jEnt.count++;
        if (rd0.width > jEnt.maxW) jEnt.maxW = rd0.width;
      }
    }
    jNodeMap.forEach(function (ent) {
      if (ent.count >= 2) roadJunctions.push({ x: ent.x, z: ent.z, r: ent.maxW * 0.5 + 4.5 });
    });

    function isBridgeOrJunctionUnsafe(x, z) {
      for (var bi = 0; bi < bridgeList.length; bi++) {
        var br = bridgeList[bi];
        var ab = br._aabb;
        if (ab && (x < ab[0] || x > ab[2] || z < ab[1] || z > ab[3])) continue;
        var brClr = br.width * 0.5 + (br.isCreekBridge ? 5.5 : 9.5);
        if (Geo.closestOnPolyline(x, z, br.points).dist < brClr) return true;
      }
      for (var ji = 0; ji < roadJunctions.length; ji++) {
        var jc = roadJunctions[ji];
        if (Math.hypot(x - jc.x, z - jc.z) < jc.r) return true;
      }
      return false;
    }

    var jiefangRoad = Geo.getRoadById('jiefang');
    var nanmenRoad = Geo.getRoadById('nanmen');
    function isInsideJiefangOrNanmenSetback(x, z) {
      if (jiefangRoad) {
        var jab = jiefangRoad._aabb;
        if (!jab || (x >= jab[0] && x <= jab[2] && z >= jab[1] && z <= jab[3])) {
          if (Geo.closestOnPolyline(x, z, jiefangRoad.points).dist < 6.5) return true;
        }
      }
      if (nanmenRoad) {
        var nab = nanmenRoad._aabb;
        if (!nab || (x >= nab[0] && x <= nab[2] && z >= nab[1] && z <= nab[3])) {
          if (Geo.closestOnPolyline(x, z, nanmenRoad.points).dist < 6.2) return true;
        }
      }
      return false;
    }

    // 2D 空间哈希加速树木间距检测 (cell = 24m)
    var treeCell = 24;
    var treeGrid = new Map();
    function treeKey(ix, iz) {
      return (ix + 512) * 1024 + (iz + 512);
    }
    function tooClose(x, z, minD) {
      var r = Math.ceil(minD / treeCell);
      var cx = Math.floor(x / treeCell);
      var cz = Math.floor(z / treeCell);
      var minD2 = minD * minD;
      for (var ix = cx - r; ix <= cx + r; ix++) {
        for (var iz = cz - r; iz <= cz + r; iz++) {
          var arr = treeGrid.get(treeKey(ix, iz));
          if (!arr) continue;
          for (var i = 0; i < arr.length; i++) {
            var dx = x - arr[i].x;
            var dz = z - arr[i].z;
            if (dx * dx + dz * dz < minD2) return true;
          }
        }
      }
      return false;
    }
    function registerTree(x, z) {
      var k = treeKey(Math.floor(x / treeCell), Math.floor(z / treeCell));
      var arr = treeGrid.get(k);
      if (!arr) { arr = []; treeGrid.set(k, arr); }
      arr.push({ x: x, z: z });
    }

    function distToRoadExclude(x, z, skipRoadId) {
      var minD = Infinity;
      for (var i = 0; i < Geo.ROADS.length; i++) {
        var r = Geo.ROADS[i];
        if (skipRoadId && r.id === skipRoadId) continue;
        var ab = r._aabb;
        if (ab && (x < ab[0] || x > ab[2] || z < ab[1] || z > ab[3])) continue;
        var d = Geo.closestOnPolyline(x, z, r.points).dist - r.width * 0.5;
        if (d < minD) minD = d;
      }
      return minD;
    }

    function isInWaterUnsafe(x, z) {
      var rInfo = Geo.getRiverInfo(x, z);
      if (rInfo.inside || rInfo.signedDist < 6.5) return true;
      if (Geo.isInYunhu(x, z, 2.5)) return true;
      if (Geo.getCanalDistance(x, z) < Geo.CANAL_HALF_WIDTH + 2.8) return true;
      var gy = Geo.getGroundHeight(x, z);
      if (gy < Geo.YUNHU.waterY + 0.15) return true;
      return false;
    }

    function addTree(type, x, z, trunkH, trunkR, crownRx, crownRy, crownColor, trunkColor, allowYMin) {
      var gy = Geo.getGroundHeight(x, z);
      if (gy < (allowYMin != null ? allowYMin : 0.6)) return false;
      var baseY = gy - 0.25;
      var yaw = rand() * Math.PI * 2;
      if (type === 'banyan' && isCloseUpZone(x, z)) {
        var branchSpan = crownRx * 0.60;
        banyanCloseTrunks.push({
          x: x,
          y: baseY,
          z: z,
          sx: branchSpan,
          sy: trunkH,
          sz: branchSpan,
          rotY: yaw,
          color: trunkColor || 0x4e4237
        });
        banyanAerialRoots.push({
          x: x,
          y: baseY,
          z: z,
          sx: branchSpan,
          sy: trunkH,
          sz: branchSpan,
          rotY: yaw,
          color: 0x735946
        });
        banyanCloseCrowns.push({
          x: x,
          y: baseY + trunkH * 0.90,
          z: z,
          sx: crownRx,
          sy: crownRy,
          sz: crownRx * (0.9 + rand() * 0.2),
          rotY: yaw,
          color: crownColor
        });
      } else if (type === 'palm') {
        palmTrunks.push({
          x: x,
          y: baseY,
          z: z,
          sx: trunkR,
          sy: trunkH,
          sz: trunkR,
          rotY: yaw,
          color: trunkColor || 0x7a6e5f
        });
        palmCrowns.push({
          x: x,
          y: baseY + trunkH * 0.90,
          z: z,
          sx: crownRx,
          sy: crownRy,
          sz: crownRx,
          rotY: yaw,
          color: crownColor || 0x3b7a38
        });
      } else if (type === 'willow' && isCloseUpZone(x, z)) {
        var wSpan = Math.max(trunkR * 1.45, crownRx * 0.42);
        willowCloseTrunks.push({
          x: x,
          y: baseY,
          z: z,
          sx: wSpan,
          sy: trunkH,
          sz: wSpan,
          rotY: yaw,
          color: trunkColor || 0x5c4734
        });
        willowCloseCrowns.push({
          x: x,
          y: baseY + trunkH * 0.92,
          z: z,
          sx: crownRx,
          sy: crownRy,
          sz: crownRx * (0.92 + rand() * 0.16),
          rotY: yaw,
          color: crownColor
        });
      } else if (type === 'cluster' && isCloseUpZone(x, z)) {
        var cSpan = Math.max(trunkR * 1.5, crownRx * 0.36);
        clusterCloseTrunks.push({
          x: x,
          y: baseY,
          z: z,
          sx: cSpan,
          sy: trunkH,
          sz: cSpan,
          rotY: yaw,
          color: trunkColor || 0x5c4736
        });
        clusterCloseCrowns.push({
          x: x,
          y: baseY + trunkH * 0.92,
          z: z,
          sx: crownRx,
          sy: crownRy,
          sz: crownRx * (0.92 + rand() * 0.16),
          rotY: yaw,
          color: crownColor
        });
      } else {
        trunks.push({
          x: x,
          y: baseY,
          z: z,
          sx: trunkR,
          sy: trunkH,
          sz: trunkR,
          rotY: yaw,
          color: trunkColor || 0x5d4736
        });
        var crownItem = {
          x: x,
          y: baseY + trunkH * 0.94,
          z: z,
          sx: crownRx,
          sy: crownRy,
          sz: crownRx * (0.9 + rand() * 0.2),
          rotY: yaw,
          color: crownColor
        };
        if (type === 'banyan') banyans.push(crownItem);
        else if (type === 'willow') willows.push(crownItem);
        else clusters.push(crownItem);
      }
      registerTree(x, z);
      return true;
    }

    var banyanCols = [0x2d5e2e, 0x346a34, 0x265228, 0x3c7138];
    var palmCols = [0x3d7d38, 0x488b40, 0x336e30];
    var willowCols = [0x5d9542, 0x6ba24a, 0x4f8739];
    var bambooCols = [0x4c9341, 0x5ca44f, 0x3f7f38];
    var kapokCols = [0xd84326, 0xe4582f, 0xc7341f];
    var trumpetCols = [0xf2c229, 0xf7d247, 0xe7af1d];
    var bauhiniaCols = [0xc9528e, 0xd8699f, 0xb5447c];
    var forestCols = [0x2b5329, 0x345f2e, 0x3c6934, 0x244724, 0x46723a];

    // 1. 榕江南河东岸（沿江路堤岸）与西岸（凤江堤岸）大榕树
    var yanjiang = Geo.getRoadById('yanjiang');
    if (yanjiang) {
      var yPts = yanjiang.points;
      for (var ys = 0; ys < yPts.length - 1; ys++) {
        var ax = yPts[ys][0], az = yPts[ys][1];
        var bx = yPts[ys + 1][0], bz = yPts[ys + 1][1];
        var segLen = Math.hypot(bx - ax, bz - az);
        if (segLen < 12) continue;
        var ux = (bx - ax) / segLen, uz = (bz - az) / segLen;
        var nx = -uz, nz = ux;
        var steps = Math.max(1, Math.floor(segLen / 32));
        for (var k = 0; k < steps; k++) {
          var d = (k + 0.5) * (segLen / steps) + (rand() - 0.5) * 4;
          var rx = ax + ux * d;
          var rz = az + uz * d;
          for (var side = -1; side <= 1; side += 2) {
            var tx = rx + nx * side * 9.5;
            var tz = rz + nz * side * 9.5;
            if (isInWaterUnsafe(tx, tz)) continue;
            if (Geo.isOccupied(tx, tz, 1.3, { allowShoulder: true })) continue;
            if (distToRoadExclude(tx, tz, 'yanjiang') < 5.0) continue;
            if (Math.hypot(tx - Geo.NODES.YANJIANG_JIEFANG[0], tz - Geo.NODES.YANJIANG_JIEFANG[1]) < 28) continue;
            if (Math.hypot(tx - Geo.NODES.YANJIANG_BRIDGE[0], tz - Geo.NODES.YANJIANG_BRIDGE[1]) < 24) continue;
            if (tooClose(tx, tz, 12)) continue;
            var sc = 0.9 + rand() * 0.45;
            addTree(
              'banyan',
              tx, tz,
              3.2 * sc, 0.95 * sc, 4.7 * sc, 3.6 * sc,
              banyanCols[Math.floor(rand() * banyanCols.length)],
              0x584333, 1.0
            );
          }
        }
      }
    }

    // 榕江西岸（凤江段）护堤大榕树
    var westBank = Geo.RIVER_WEST_BANK;
    if (westBank) {
      for (var wi = 1; wi < westBank.length - 2; wi++) {
        var wa = westBank[wi], wb = westBank[wi + 1];
        if (Math.abs(wa[1]) > 1400 && Math.abs(wb[1]) > 1400) continue;
        var wLen = Math.hypot(wb[0] - wa[0], wb[1] - wa[1]);
        if (wLen < 22) continue;
        var wux = (wb[0] - wa[0]) / wLen, wuz = (wb[1] - wa[1]) / wLen;
        var wnx = -wuz, wnz = wux;
        var wSteps = Math.max(1, Math.floor(wLen / 46));
        for (var wk = 0; wk < wSteps; wk++) {
          var wd = (wk + 0.5) * (wLen / wSteps);
          var wrx = wa[0] + wux * wd;
          var wrz = wa[1] + wuz * wd;
          // 选择背离河道（西岸陆地）方向的法线
          var testA = Geo.getRiverInfo(wrx + wnx * 14, wrz + wnz * 14);
          var dir = (!testA.inside && testA.signedDist > 8) ? 1 : -1;
          var wtx = wrx + wnx * dir * 15.0;
          var wtz = wrz + wnz * dir * 15.0;
          if (isInWaterUnsafe(wtx, wtz)) continue;
          if (Geo.isOccupied(wtx, wtz, 1.6, { allowShoulder: true })) continue;
          if (tooClose(wtx, wtz, 18)) continue;
          var wsc = 0.9 + rand() * 0.45;
          addTree(
            'banyan',
            wtx, wtz,
            3.1 * wsc, 0.9 * wsc, 4.4 * wsc, 3.5 * wsc,
            banyanCols[Math.floor(rand() * banyanCols.length)],
            0x584333, 0.9
          );
        }
      }
    }

    // 2. 真实云湖 (YUNHU.outerPoly & YUNHU.islandPoly & YUNHU.parkPoly) 垂柳、木棉、大榕树
    var yPoly = Geo.YUNHU.outerPoly;
    var ycx = Geo.YUNHU.center[0];
    var ycz = Geo.YUNHU.center[1];
    for (var yi = 0; yi < yPoly.length - 1; yi++) {
      var ya = yPoly[yi], yb = yPoly[yi + 1];
      var yLen = Math.hypot(yb[0] - ya[0], yb[1] - ya[1]);
      var yux = (yb[0] - ya[0]) / Math.max(1e-3, yLen);
      var yuz = (yb[1] - ya[1]) / Math.max(1e-3, yLen);
      var ynx = -yuz, ynz = yux;
      var ySteps = Math.max(1, Math.floor(yLen / 20));
      for (var yk = 0; yk < ySteps; yk++) {
        var yd = (yk + 0.5) * (yLen / ySteps);
        var ypx = ya[0] + yux * yd;
        var ypz = ya[1] + yuz * yd;
        var outDir = Geo.isInYunhu(ypx + ynx * 6, ypz + ynz * 6, 0) ? -1 : 1;
        var off = 10.2 + rand() * 7.5;
        var lx = ypx + ynx * outDir * off;
        var lz = ypz + ynz * outDir * off;
        if (isInWaterUnsafe(lx, lz)) continue;
        if (Geo.isOccupied(lx, lz, 1.0, { allowShoulder: true, allowLanduseTypes: ['park'] })) continue;
        if (distToRoadExclude(lx, lz, null) < 3.0) continue;
        if (tooClose(lx, lz, 10)) continue;

        var roll = rand();
        var sc2 = 0.85 + rand() * 0.4;
        if (roll < 0.40) {
          addTree('willow', lx, lz, 2.8 * sc2, 0.7 * sc2, 3.2 * sc2, 3.8 * sc2, willowCols[Math.floor(rand() * willowCols.length)], 0x5c4734, 0.65);
        } else if (roll < 0.68) {
          addTree('banyan', lx, lz, 3.0 * sc2, 0.9 * sc2, 4.3 * sc2, 3.4 * sc2, banyanCols[Math.floor(rand() * banyanCols.length)], 0x584333, 0.65);
        } else if (roll < 0.84) {
          addTree('palm', lx, lz, 5.2 * sc2, 0.85 * sc2, 2.2 * sc2, 1.9 * sc2, palmCols[Math.floor(rand() * palmCols.length)], 0x786c5e, 0.65);
        } else {
          addTree('cluster', lx, lz, 3.6 * sc2, 0.75 * sc2, 3.4 * sc2, 3.2 * sc2, kapokCols[Math.floor(rand() * kapokCols.length)], 0x624d3b, 0.65);
        }
        if (rand() < 0.45 && !tooClose(lx + 2.2, lz + 1.5, 2.5)) {
          var sgy0 = Geo.getGroundHeight(lx + 2.2, lz + 1.5);
          if (sgy0 >= 0.6 && !isInWaterUnsafe(lx + 2.2, lz + 1.5)) {
            shrubs.push({ x: lx + 2.2, y: sgy0 + 0.05, z: lz + 1.5, sx: 0.9, sy: 0.75, sz: 0.9, rotY: rand() * 6, color: 0x3b7635 });
          }
        }
      }
    }

    // 云湖公园东岸草坪 & 柴港心园内景树
    var parkPatches = [
      { poly: Geo.YUNHU.parkPoly, xMin: 415, xMax: 595, zMin: 90, zMax: 465, step: 22 },
      { poly: Geo.LANDUSES.find(function (l) { return l.name === '柴港心园'; }) ? Geo.LANDUSES.find(function (l) { return l.name === '柴港心园'; }).pts : null, xMin: 675, xMax: 838, zMin: 1165, zMax: 1310, step: 22 }
    ];
    for (var pp = 0; pp < parkPatches.length; pp++) {
      var pk = parkPatches[pp];
      if (!pk.poly) continue;
      for (var px = pk.xMin; px <= pk.xMax; px += pk.step) {
        for (var pz = pk.zMin; pz <= pk.zMax; pz += pk.step) {
          if (rand() < 0.32) continue;
          var jx = px + (rand() - 0.5) * 8;
          var jz = pz + (rand() - 0.5) * 8;
          if (!Geo.pointInPolygon(jx, jz, pk.poly)) continue;
          if (isInWaterUnsafe(jx, jz)) continue;
          if (isChaigangPavedOrBuilt(jx, jz)) continue;
          if (Geo.isOccupied(jx, jz, 1.4, { allowLanduseTypes: ['park'] })) continue;
          if (tooClose(jx, jz, 11)) continue;
          var pr = rand();
          if (pr < 0.38) {
            addTree('banyan', jx, jz, 2.9, 0.8, 3.8, 3.1, banyanCols[Math.floor(rand() * banyanCols.length)], 0x584333, 0.65);
          } else if (pr < 0.62) {
            addTree('palm', jx, jz, 5.4, 0.85, 2.3, 2.0, palmCols[Math.floor(rand() * palmCols.length)], 0x786c5e, 0.65);
          } else if (pr < 0.82) {
            addTree('cluster', jx, jz, 3.4, 0.7, 3.2, 3.0, kapokCols[Math.floor(rand() * kapokCols.length)], 0x624d3b, 0.65);
          } else {
            addTree('willow', jx, jz, 2.6, 0.65, 2.8, 3.4, willowCols[Math.floor(rand() * willowCols.length)], 0x5c4734, 0.65);
          }
        }
      }
    }

    // 真实云湖湖心岛 (YUNHU.islandPoly, 中心 ~344, 405) 垂柳与木棉
    var islandCandidates = [
      [340, 382], [348, 388], [337, 402], [352, 412], [342, 424], [350, 430]
    ];
    for (var it = 0; it < islandCandidates.length; it++) {
      var ix = islandCandidates[it][0], iz = islandCandidates[it][1];
      if (!Geo.pointInPolygon(ix, iz, Geo.YUNHU.islandPoly)) continue;
      if (Math.hypot(ix - 344, iz - 405) < 7.5) continue; // 避开常月亭本体
      if (isInWaterUnsafe(ix, iz)) continue;
      if (it % 3 === 0) {
        addTree('cluster', ix, iz, 3.2, 0.68, 2.9, 2.8, kapokCols[it % kapokCols.length], 0x624d3b, 0.65);
      } else {
        addTree('willow', ix, iz, 2.5, 0.6, 2.6, 3.2, willowCols[it % willowCols.length], 0x5c4734, 0.65);
      }
    }

    // 3. 湖东溪流 (CANAL_SEGMENTS.south & north) 两岸翠竹与大榕树
    var canalLists = [Geo.CANAL_SEGMENTS.south, Geo.CANAL_SEGMENTS.north];
    for (var cl = 0; cl < canalLists.length; cl++) {
      var cPts = canalLists[cl];
      for (var cs = 0; cs < cPts.length - 1; cs++) {
        var cax = cPts[cs][0], caz = cPts[cs][1];
        var cbx = cPts[cs + 1][0], cbz = cPts[cs + 1][1];
        if (Math.max(caz, cbz) > 1950 || Math.min(caz, cbz) < -1300) continue;
        var cLen = Math.hypot(cbx - cax, cbz - caz);
        if (cLen < 12) continue;
        var cux = (cbx - cax) / cLen, cuz = (cbz - caz) / cLen;
        var cnx = -cuz, cnz = cux;
        var cSteps = Math.max(1, Math.floor(cLen / 26));
        for (var ck = 0; ck < cSteps; ck++) {
          var cd = (ck + 0.5) * (cLen / cSteps);
          var crx = cax + cux * cd;
          var crz = caz + cuz * cd;
          for (var cSide = -1; cSide <= 1; cSide += 2) {
            var ctx = crx + cnx * cSide * 11.8;
            var ctz = crz + cnz * cSide * 11.8;
            if (isInWaterUnsafe(ctx, ctz)) continue;
            if (isChaigangPavedOrBuilt(ctx, ctz)) continue;
            if (Geo.isOccupied(ctx, ctz, 1.2, { allowShoulder: true, allowLanduseTypes: ['park'] })) continue;
            if (distToRoadExclude(ctx, ctz, null) < 3.5) continue;
            if (tooClose(ctx, ctz, 10)) continue;
            var isBamboo = rand() < 0.62;
            var bSc = 0.85 + rand() * 0.4;
            if (isBamboo) {
              addTree('cluster', ctx, ctz, 3.8 * bSc, 0.42 * bSc, 2.7 * bSc, 3.3 * bSc, bambooCols[Math.floor(rand() * bambooCols.length)], 0x4f6d3c, 0.6);
            } else {
              addTree('banyan', ctx, ctz, 2.8 * bSc, 0.78 * bSc, 3.7 * bSc, 2.9 * bSc, banyanCols[Math.floor(rand() * banyanCols.length)], 0x584333, 0.6);
            }
          }
        }
      }
    }

    // 4. 棉湖大道 (mianhu_ave & mianhu_ave_e) 中央绿化带（大王椰/黄花风铃木/紫荆/球形灌木带）与人行道行道树 (hw + 1.60m)
    var aveIds = ['mianhu_ave', 'mianhu_ave_e'];
    for (var ai = 0; ai < aveIds.length; ai++) {
      var ave = Geo.getRoadById(aveIds[ai]);
      if (!ave) continue;
      var aPts = ave.points;
      var aveSidewalkOff = ave.width * 0.5 + 1.60;
      for (var asi = 0; asi < aPts.length - 1; asi++) {
        var pax = aPts[asi][0], paz = aPts[asi][1];
        var pbx = aPts[asi + 1][0], pbz = aPts[asi + 1][1];
        var alen = Math.hypot(pbx - pax, pbz - paz);
        if (alen < 20) continue;
        var aux = (pbx - pax) / alen, auz = (pbz - paz) / alen;
        var anx = -auz, anz = aux;

        // 中央绿化带花树/大王椰与球形灌木带
        for (var md = 18; md <= alen - 18; md += 18) {
          var mx = pax + aux * md;
          var mz = paz + auz * md;
          if (distToRoadExclude(mx, mz, ave.id) < 8) continue;
          if (isInWaterUnsafe(mx, mz) || isBridgeOrJunctionUnsafe(mx, mz)) continue;
          var mgy = Geo.getGroundHeight(mx, mz) + 0.12;
          var idxStep = Math.floor(md / 18) + asi;
          if (idxStep % 3 === 0) {
            addTree('palm', mx, mz, 5.4, 0.85, 2.2, 2.0, palmCols[idxStep % palmCols.length], 0x786c5e, 0.5);
          } else {
            var isYellow = idxStep % 2 === 0;
            var fCol = isYellow
              ? trumpetCols[Math.floor(rand() * trumpetCols.length)]
              : bauhiniaCols[Math.floor(rand() * bauhiniaCols.length)];
            addTree('cluster', mx, mz, 2.3, 0.42, 2.2, 2.0, fCol, 0x5c4736, 0.4);
          }
          for (var sOff = 6; sOff <= 12; sOff += 6) {
            if (md + sOff <= alen - 16) {
              var sx = pax + aux * (md + sOff);
              var sz = paz + auz * (md + sOff);
              if (!isInWaterUnsafe(sx, sz) && !isBridgeOrJunctionUnsafe(sx, sz)) {
                var sgy = Geo.getGroundHeight(sx, sz) + 0.25;
                shrubs.push({ x: sx, y: sgy, z: sz, sx: 0.95, sy: 0.78, sz: 0.95, rotY: rand() * 6, color: 0x3b7635 });
              }
            }
          }
        }

        // 两侧人行道行道树（严格对齐 M4 人行道外缘 hw + 1.60m）
        for (var sd = 20; sd <= alen - 20; sd += 24) {
          var srx = pax + aux * sd;
          var srz = paz + auz * sd;
          for (var sSide = -1; sSide <= 1; sSide += 2) {
            var stx = srx + anx * sSide * aveSidewalkOff;
            var stz = srz + anz * sSide * aveSidewalkOff;
            if (isInWaterUnsafe(stx, stz) || isBridgeOrJunctionUnsafe(stx, stz)) continue;
            if (isInsideJiefangOrNanmenSetback(stx, stz)) continue;
            if (Geo.isOccupied(stx, stz, 1.0, { allowShoulder: true })) continue;
            if (distToRoadExclude(stx, stz, ave.id) < 4.5) continue;
            if (tooClose(stx, stz, 10)) continue;
            var modIdx = Math.floor(sd / 24) + (sSide > 0 ? 1 : 0);
            if (modIdx % 4 === 0) {
              addTree('palm', stx, stz, 5.2, 0.80, 2.1, 1.85, palmCols[modIdx % palmCols.length], 0x786c5e, 0.8);
            } else {
              var useBauhinia = modIdx % 3 === 0;
              var colChoice = useBauhinia
                ? bauhiniaCols[Math.floor(rand() * bauhiniaCols.length)]
                : (rand() > 0.45 ? banyanCols[Math.floor(rand() * banyanCols.length)] : trumpetCols[Math.floor(rand() * trumpetCols.length)]);
              addTree(useBauhinia ? 'cluster' : 'banyan', stx, stz, 2.7, 0.65, 3.0, 2.6, colChoice, 0x5c4736, 0.8);
            }
          }
        }
      }
    }

    // 5. 道江西路、湖滨西路、迎宾路、兴华路等主干道行道树（严格对齐 M4 人行道 hw + 1.45m..1.65m）
    var civicRoads = ['hubin_w', 'daojiang_w', 'daojiang_mid', 'daojiang_e', 'yingbin', 'xinghua'];
    for (var cr = 0; cr < civicRoads.length; cr++) {
      var cRoad = Geo.getRoadById(civicRoads[cr]);
      if (!cRoad) continue;
      var rPts = cRoad.points;
      var offDelta = cRoad.id === 'hubin_w' ? 1.45 : 1.60;
      var offDist = cRoad.width * 0.5 + offDelta;
      for (var rs = 0; rs < rPts.length - 1; rs++) {
        var rax = rPts[rs][0], raz = rPts[rs][1];
        var rbx = rPts[rs + 1][0], rbz = rPts[rs + 1][1];
        var rlen = Math.hypot(rbx - rax, rbz - raz);
        if (rlen < 24) continue;
        var rux = (rbx - rax) / rlen, ruz = (rbz - raz) / rlen;
        var rnx = -ruz, rnz = rux;
        var treeStep = cRoad.id === 'hubin_w' ? 22 : 26;
        for (var rd = 18; rd <= rlen - 18; rd += treeStep) {
          var rrx = rax + rux * rd;
          var rrz = raz + ruz * rd;
          for (var rSide = -1; rSide <= 1; rSide += 2) {
            var rtx = rrx + rnx * rSide * offDist;
            var rtz = rrz + rnz * rSide * offDist;
            if (isInWaterUnsafe(rtx, rtz) || isBridgeOrJunctionUnsafe(rtx, rtz)) continue;
            if (isInsideJiefangOrNanmenSetback(rtx, rtz)) continue;
            if (Geo.isOccupied(rtx, rtz, 0.9, { allowShoulder: true, allowLanduseTypes: ['park'] })) continue;
            if (distToRoadExclude(rtx, rtz, cRoad.id) < 4.5) continue;
            if (tooClose(rtx, rtz, 10)) continue;
            var fRoll = rand();
            if (fRoll < 0.20) {
              addTree('palm', rtx, rtz, 4.9, 0.78, 2.0, 1.8, palmCols[Math.floor(rand() * palmCols.length)], 0x786c5e, 0.75);
            } else if (fRoll < 0.42) {
              addTree('cluster', rtx, rtz, 2.5, 0.52, 2.5, 2.3, bauhiniaCols[Math.floor(rand() * bauhiniaCols.length)], 0x5c4736, 0.75);
            } else if (fRoll < 0.60) {
              addTree('cluster', rtx, rtz, 2.5, 0.52, 2.5, 2.3, trumpetCols[Math.floor(rand() * trumpetCols.length)], 0x5c4736, 0.75);
            } else {
              addTree('banyan', rtx, rtz, 2.6, 0.62, 3.0, 2.4, banyanCols[Math.floor(rand() * banyanCols.length)], 0x5c4736, 0.75);
            }
          }
        }
      }
    }

    // 核心地标外围大榕树与木棉点缀（使用真实地标坐标）
    var spotCenters = [
      { x: 360, z: 42,  rMin: 48, rMax: 68, count: 8 },  // 郭氏大楼外围
      { x: 340, z: 136, rMin: 28, rMax: 44, count: 6 },  // 永昌古庙周边
      { x: 446, z: 28,  rMin: 28, rMax: 44, count: 5 },  // 兴道书院周边
      { x: 126, z: 545, rMin: 42, rMax: 62, count: 8 },  // 镇政府大院外围
      { x: 995, z: 395, rMin: 56, rMax: 74, count: 10 }  // 人民广场周边
    ];
    for (var sp = 0; sp < spotCenters.length; sp++) {
      var scSpec = spotCenters[sp];
      for (var si = 0; si < scSpec.count * 2; si++) {
        var ang = rand() * Math.PI * 2;
        var rad = scSpec.rMin + rand() * (scSpec.rMax - scSpec.rMin);
        var sx2 = scSpec.x + Math.cos(ang) * rad;
        var sz2 = scSpec.z + Math.sin(ang) * rad;
        if (isInWaterUnsafe(sx2, sz2)) continue;
        if (Geo.isOccupied(sx2, sz2, 1.8, { allowLanduseTypes: ['park'] })) continue;
        if (tooClose(sx2, sz2, 12)) continue;
        var isKapok = sp <= 2 && rand() > 0.7;
        addTree(
          isKapok ? 'cluster' : 'banyan',
          sx2, sz2,
          3.0, 0.78, 3.8, 3.0,
          isKapok ? kapokCols[0] : banyanCols[Math.floor(rand() * banyanCols.length)],
          0x584333, 0.8
        );
      }
    }

    // 6. 铁山笔架峰及外围连绵群山亚热带林木（覆盖至 ±4800m 统一外边界）
    for (var fi = 0; fi < 3200; fi++) {
      var fx = (rand() * 2 - 1) * 4700;
      var fz = (rand() * 2 - 1) * 4700;
      var gy = Geo.getGroundHeight(fx, fz);
      if (gy < 6.5 || gy > 280) continue;
      if (isInWaterUnsafe(fx, fz)) continue;
      if (Geo.isOccupied(fx, fz, 2.2)) continue;
      if (tooClose(fx, fz, 26)) continue;
      var fScale = 1.25 + rand() * 1.35;
      addTree(
        'cluster',
        fx, fz,
        2.7 * fScale, 0.68 * fScale, 4.0 * fScale, 3.6 * fScale,
        forestCols[Math.floor(rand() * forestCols.length)],
        0x4c3a2b, 6.5
      );
    }

    // 7. 外围水田水网 & 乡村聚落遮荫榕树（延展至 ±4400m）
    for (var oi = 0; oi < 680; oi++) {
      var ox = (rand() * 2 - 1) * 4350;
      var oz = (rand() * 2 - 1) * 4350;
      if (ox > -1650 && ox < 1950 && oz > -1250 && oz < 1750) continue;
      if (isInWaterUnsafe(ox, oz)) continue;
      if (Geo.isOccupied(ox, oz, 3.0)) continue;
      if (tooClose(ox, oz, 38)) continue;
      var ogy = Geo.getGroundHeight(ox, oz);
      if (ogy < 0.7 || ogy > 18) continue;
      var oScale = 1.0 + rand() * 0.65;
      addTree(
        rand() > 0.42 ? 'banyan' : 'cluster',
        ox, oz,
        2.9 * oScale, 0.75 * oScale, 3.8 * oScale, 3.0 * oScale,
        banyanCols[Math.floor(rand() * banyanCols.length)],
        0x584333, 0.7
      );
    }

    function emitInstanced(name, geo, mat, items, castShadow) {
      if (items.length === 0) return;
      var inst = new THREE.InstancedMesh(geo, mat, items.length);
      inst.name = name;
      inst.castShadow = castShadow !== false;
      inst.receiveShadow = true;
      var dummy = new THREE.Object3D();
      var col = new THREE.Color();
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        dummy.position.set(it.x, it.y, it.z);
        dummy.rotation.set(0, it.rotY, 0);
        dummy.scale.set(it.sx, it.sy, it.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        col.setHex(it.color);
        inst.setColorAt(i, col);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      vegGroup.add(inst);
    }

    emitInstanced('veg_trunks', geos.trunk, trunkMat, trunks, false);
    emitInstanced('veg_banyan_close_trunks', geos.banyanCloseTrunk, trunkMat, banyanCloseTrunks, true);
    emitInstanced('veg_banyan_aerial_roots', geos.banyanAerialRoots, trunkMat, banyanAerialRoots, false);
    emitInstanced('veg_banyan_close_crowns', geos.banyanCloseCrown, foliageMat, banyanCloseCrowns, true);
    emitInstanced('veg_palm_trunks', geos.palmTrunk, trunkMat, palmTrunks, true);
    emitInstanced('veg_palm_crowns', geos.palmCrown, foliageMat, palmCrowns, true);
    emitInstanced('veg_willow_close_trunks', geos.willowCloseTrunk, trunkMat, willowCloseTrunks, true);
    emitInstanced('veg_willow_close_crowns', geos.willowCloseCrown, foliageMat, willowCloseCrowns, true);
    emitInstanced('veg_cluster_close_trunks', geos.clusterCloseTrunk, trunkMat, clusterCloseTrunks, true);
    emitInstanced('veg_cluster_close_crowns', geos.clusterCloseCrown, foliageMat, clusterCloseCrowns, true);
    emitInstanced('veg_banyan_crowns', geos.banyanCrown, foliageMat, banyans, false);
    emitInstanced('veg_willow_crowns', geos.willowCrown, foliageMat, willows, true);
    emitInstanced('veg_cluster_crowns', geos.clusterCrown, foliageMat, clusters, false);
    emitInstanced('veg_shrubs', geos.shrub, foliageMat, shrubs, false);

    group.add(vegGroup);
  }

  function buildStreetLightsAndLanterns(THREE, Geo, group, nightEmitters) {
    var lightGroup = new THREE.Group();
    lightGroup.name = 'streetlights_and_lanterns';
    var rand = mulberry32(202609);

    var poleMat = new THREE.MeshStandardMaterial({
      color: 0x4b5560,
      roughness: 0.45,
      metalness: 0.65,
      vertexColors: false
    });
    var castIronMat = new THREE.MeshStandardMaterial({
      color: 0x24282e,
      roughness: 0.52,
      metalness: 0.58,
      vertexColors: false
    });
    var cableMat = new THREE.MeshStandardMaterial({
      color: 0x1d2024,
      roughness: 0.80,
      metalness: 0.25,
      vertexColors: false
    });
    var bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff0cc,
      emissive: new THREE.Color(0xffbd59),
      emissiveIntensity: 0.05,
      roughness: 0.25,
      vertexColors: false
    });
    var warmStringMat = new THREE.MeshStandardMaterial({
      color: 0xffe8a6,
      emissive: new THREE.Color(0xffc95e),
      emissiveIntensity: 0.08,
      roughness: 0.25,
      vertexColors: false
    });
    var redLanternMat = new THREE.MeshStandardMaterial({
      color: 0xcc1a12,
      emissive: new THREE.Color(0xd92616),
      emissiveIntensity: 0.12,
      roughness: 0.42,
      vertexColors: false
    });

    nightEmitters.emissiveMaterials.push(
      { material: bulbMat, dayIntensity: 0.05, duskIntensity: 2.8 },
      { material: warmStringMat, dayIntensity: 0.08, duskIntensity: 2.7 },
      { material: redLanternMat, dayIntensity: 0.12, duskIntensity: 1.22 }
    );

    var poles = [];
    var arms = [];
    var bulbs = [];
    var vintagePosts = [];
    var vintageBulbs = [];
    var cables = [];
    var lanterns = [];
    var stringBulbs = [];

    // 街道家具实例化批次
    var bollards = [];
    var benches = [];
    var planters = [];
    var stalls = [];
    var umbrellas = [];
    var ebikes = [];

    function distToNearestOtherRoad(x, z, skipId) {
      var best = Infinity;
      for (var i = 0; i < Geo.ROADS.length; i++) {
        var r = Geo.ROADS[i];
        if (r.id === skipId) continue;
        var ab = r._aabb;
        if (ab && (x < ab[0] || x > ab[2] || z < ab[1] || z > ab[3])) continue;
        var d = Geo.closestOnPolyline(x, z, r.points).dist - r.width * 0.5;
        if (d < best) best = d;
      }
      return best;
    }

    function distToMinorRoad(x, z) {
      var best = Infinity;
      var minors = Geo.OSM_MINOR_ROADS || [];
      for (var i = 0; i < minors.length; i++) {
        var mr = minors[i];
        if (mr.br || !mr.pts || mr.pts.length < 2) continue;
        var d = Geo.closestOnPolyline(x, z, mr.pts).dist - (mr._halfW || 2.3);
        if (d < best) best = d;
      }
      return best;
    }

    function isNearBridgeRoad(x, z) {
      for (var i = 0; i < Geo.ROADS.length; i++) {
        var r = Geo.ROADS[i];
        if (!r.isBridge) continue;
        var ab = r._aabb;
        if (ab && (x < ab[0] || x > ab[2] || z < ab[1] || z > ab[3])) continue;
        if (Geo.closestOnPolyline(x, z, r.points).dist < r.width * 0.5 + 8.0) return true;
      }
      return false;
    }

    function isNearNanmenArchway(x, z, pad) {
      return Math.hypot(x - 249.7, z - (-342.0)) < (pad || 8.0);
    }

    // 1) 主干道现代路灯（严格避让交叉口与桥梁）
    var lampRoadIds = ['yanjiang', 'mianhu_ave', 'mianhu_ave_e', 'daojiang_w', 'daojiang_mid', 'daojiang_e', 'yingbin', 'xinghua', 'jingmian'];
    for (var ri = 0; ri < lampRoadIds.length; ri++) {
      var road = Geo.getRoadById(lampRoadIds[ri]);
      if (!road) continue;
      var pts = road.points;
      var isAve = road.hasMedian;
      var stepDist = isAve ? 44 : 46;

      for (var s = 0; s < pts.length - 1; s++) {
        var ax = pts[s][0], az = pts[s][1];
        var bx = pts[s + 1][0], bz = pts[s + 1][1];
        var segLen = Math.hypot(bx - ax, bz - az);
        if (segLen < 30) continue;
        var ux = (bx - ax) / segLen, uz = (bz - az) / segLen;
        var nx = -uz, nz = ux;
        var roadYaw = Math.atan2(ux, uz);

        for (var d = 24; d <= segLen - 24; d += stepDist) {
          var rx = ax + ux * d;
          var rz = az + uz * d;
          if (Math.abs(rx) > 2200 || Math.abs(rz) > 2200) continue;
          if (distToNearestOtherRoad(rx, rz, road.id) < 12) continue;
          if (isNearBridgeRoad(rx, rz)) continue;

          if (isAve) {
            // 棉湖大道/京棉公路中央双臂路灯
            var mgy = Geo.getGroundHeight(rx, rz) + 0.12;
            poles.push({ x: rx, y: mgy + 3.4, z: rz, rotY: roadYaw });
            for (var sgn = -1; sgn <= 1; sgn += 2) {
              arms.push({ x: rx + nx * sgn * 0.75, y: mgy + 6.7, z: rz + nz * sgn * 0.75, rotY: roadYaw + Math.PI * 0.5 });
              bulbs.push({ x: rx + nx * sgn * 1.45, y: mgy + 6.62, z: rz + nz * sgn * 1.45, rotY: roadYaw });
            }
          } else {
            var side = ((Math.floor(d / stepDist) + s) % 2 === 0) ? 1 : -1;
            var off = road.width * 0.5 + 1.35;
            var lx = rx + nx * side * off;
            var lz = rz + nz * side * off;
            if (Geo.isOccupied(lx, lz, 0.25, { allowShoulder: true })) continue;
            var gy = Geo.getGroundHeight(lx, lz);
            if (gy < Geo.RIVER_WATER_Y + 0.8) continue;
            var inX = -nx * side, inZ = -nz * side;
            var armYaw = Math.atan2(inX, inZ);
            poles.push({ x: lx, y: gy + 2.9, z: lz, rotY: armYaw });
            arms.push({ x: lx + inX * 0.6, y: gy + 5.75, z: lz + inZ * 0.6, rotY: armYaw });
            bulbs.push({ x: lx + inX * 1.18, y: gy + 5.66, z: lz + inZ * 1.18, rotY: armYaw });
          }
        }
      }
    }

    // 2) 解放路 & 南门大街：横跨红灯笼阵 + 暖光灯串 + 复古铸铁街灯 + 市井街道家具
    var historicStreetIds = ['jiefang', 'nanmen'];
    for (var lri = 0; lri < historicStreetIds.length; lri++) {
      var lRoad = Geo.getRoadById(historicStreetIds[lri]);
      if (!lRoad) continue;
      var isJiefang = lRoad.id === 'jiefang';
      var lPts = lRoad.points;
      var lanternSpanHalf = isJiefang ? 4.95 : 4.65;
      var cableSpanW = lanternSpanHalf * 2.0;

      for (var ns = 0; ns < lPts.length - 1; ns++) {
        var nax = lPts[ns][0], naz = lPts[ns][1];
        var nbx = lPts[ns + 1][0], nbz = lPts[ns + 1][1];
        var nLen = Math.hypot(nbx - nax, nbz - naz);
        if (nLen < 12) continue;
        var nux = (nbx - nax) / nLen, nuz = (nbz - naz) / nLen;
        var nnx = -nuz, nnz = nux;
        var segYaw = Math.atan2(nux, nuz);

        // 2A. 横跨红灯笼阵与暖黄灯串（高度 >= 5.0m 净空，南门大街避让石牌坊 (249.7, -342.0) ±8m）
        for (var nd = 7; nd <= nLen - 7; nd += 11.5) {
          var nrx = nax + nux * nd;
          var nrz = naz + nuz * nd;
          if (!isJiefang && isNearNanmenArchway(nrx, nrz, 8.2)) continue;
          if (distToNearestOtherRoad(nrx, nrz, lRoad.id) < 4.5) continue;

          var cgy = Geo.getGroundHeight(nrx, nrz);
          var cableY = cgy + 5.78;
          cables.push({
            x: nrx,
            y: cableY,
            z: nrz,
            sx: cableSpanW,
            sy: 1,
            sz: 1,
            rotY: segYaw
          });

          // 6 盏红灯笼带轻微弧垂（中心 y >= 5.28m，确保 >= 5.0m 净空）
          var lanCount = 6;
          for (var li = 0; li < lanCount; li++) {
            var uFrac = (li + 0.5) / lanCount * 2 - 1; // [-0.83 .. +0.83]
            var lat = uFrac * lanternSpanHalf;
            var sag = (1 - uFrac * uFrac) * 0.42;
            var lx = nrx + nnx * lat;
            var lz = nrz + nnz * lat;
            lanterns.push({
              x: lx,
              y: cableY - 0.18 - sag,
              z: lz,
              sc: 0.25
            });
            // 相邻灯笼间缀暖光灯珠（>= 5.15m 净空）
            if (li < lanCount - 1) {
              var uMid = ((li + 1.0) / lanCount) * 2 - 1;
              var latMid = uMid * lanternSpanHalf;
              var sagMid = (1 - uMid * uMid) * 0.42;
              stringBulbs.push({
                x: nrx + nnx * latMid,
                y: cableY - 0.10 - sagMid,
                z: nrz + nnz * latMid,
                sc: 1
              });
            }
          }
        }

        // 2B. 路侧复古铸铁街灯、防撞柱、长椅、石砌花箱、摊位遮阳伞与停放电动车
        var furnIdx = 0;
        for (var fd = 8; fd <= nLen - 8; fd += 10.5) {
          var frx = nax + nux * fd;
          var frz = naz + nuz * fd;
          furnIdx++;
          if (!isJiefang && isNearNanmenArchway(frx, frz, 7.6)) continue;
          if (distToNearestOtherRoad(frx, frz, lRoad.id) < 4.5) continue;
          if (distToMinorRoad(frx, frz) < 2.6) continue;

          for (var fSide = -1; fSide <= 1; fSide += 2) {
            var faceInYaw = Math.atan2(-nnx * fSide, -nnz * fSide);
            var fgy = Geo.getGroundHeight(frx + nnx * fSide * 4.5, frz + nnz * fSide * 4.5) + 0.08;

            // 复古欧式铸铁街灯
            if ((furnIdx + (fSide > 0 ? 1 : 0)) % 3 === 0) {
              var lampOff = isJiefang ? 4.95 : 4.15;
              var vkx = frx + nnx * fSide * lampOff;
              var vkz = frz + nnz * fSide * lampOff;
              if (!Geo.isOccupied(vkx, vkz, 0.25, { allowShoulder: true })) {
                var vgy = Geo.getGroundHeight(vkx, vkz) + 0.08;
                vintagePosts.push({ x: vkx, y: vgy, z: vkz, rotY: faceInYaw });
                vintageBulbs.push({ x: vkx, y: vgy + 3.92, z: vkz, rotY: faceInYaw });
              }
            }

            // 花岗岩/金属防撞柱（Bollards）
            if (furnIdx % 2 === 0) {
              var bolOff = isJiefang ? 4.86 : 3.92;
              var bx = frx + nnx * fSide * bolOff;
              var bz = frz + nnz * fSide * bolOff;
              bollards.push({
                x: bx,
                y: Geo.getGroundHeight(bx, bz) + 0.09,
                z: bz,
                rotY: segYaw,
                color: (furnIdx + fSide) % 2 === 0 ? 0xb4b0a6 : 0x7b838c
              });
            }

            // 石砌花箱与盆栽绿植（紧邻铺面/骑楼柱侧，不挡通行）
            if ((furnIdx + fSide) % 2 === 1) {
              var pltOff = isJiefang ? 5.05 : 4.72;
              var px = frx + nnx * fSide * pltOff;
              var pz = frz + nnz * fSide * pltOff;
              planters.push({
                x: px,
                y: Geo.getGroundHeight(px, pz) + 0.08,
                z: pz,
                rotY: faceInYaw,
                potColor: isJiefang ? 0x9b958b : 0x868178,
                leafColor: 0x356e32
              });
            }

            // 解放路摆摊木亭、遮阳伞与长椅
            if (isJiefang) {
              if (furnIdx % 3 === 1 && fSide === 1) {
                var stOff = 4.45;
                var stx = frx + nnx * fSide * stOff;
                var stz = frz + nnz * fSide * stOff;
                stalls.push({
                  x: stx,
                  y: Geo.getGroundHeight(stx, stz) + 0.06,
                  z: stz,
                  rotY: faceInYaw,
                  color: 0x8f5b38
                });
                umbrellas.push({
                  x: stx - nnx * fSide * 0.55 + nux * 1.4,
                  y: Geo.getGroundHeight(stx, stz) + 0.06,
                  z: stz - nnz * fSide * 0.55 + nuz * 1.4,
                  rotY: rand() * Math.PI,
                  color: (furnIdx % 2 === 0) ? 0xb8362a : 0x2c5686
                });
              } else if (furnIdx % 3 === 2 && fSide === -1) {
                var bOff = 4.92;
                var bkx = frx + nnx * fSide * bOff;
                var bkz = frz + nnz * fSide * bOff;
                benches.push({
                  x: bkx,
                  y: Geo.getGroundHeight(bkx, bkz) + 0.08,
                  z: bkz,
                  rotY: faceInYaw
                });
              }
            }

            // 停放电动车/摩托（沿路缘斜停 1–2 辆）
            if ((furnIdx + (fSide > 0 ? 0 : 1)) % 3 === 2) {
              var ebOff = isJiefang ? 4.35 : 4.28;
              var ex = frx + nnx * fSide * ebOff;
              var ez = frz + nnz * fSide * ebOff;
              var ebCols = [0xebeef2, 0x3b6ea5, 0x9c322b, 0x2f343a, 0xb8c0c8];
              ebikes.push({
                x: ex,
                y: Geo.getGroundHeight(ex, ez) + 0.08,
                z: ez,
                rotY: faceInYaw + (rand() - 0.5) * 0.55,
                color: ebCols[(furnIdx + Math.abs(fSide)) % ebCols.length]
              });
            }
          }
        }
      }
    }

    // 南门大街石牌坊南北两侧人行道防撞升降柱（对照 nanmen_st_xkb.jpg）
    var nanmenArchStops = [
      [249.7 - 0.195 * 9.5, -342.0 - 0.98 * 9.5],
      [249.7 + 0.195 * 9.5, -342.0 + 0.98 * 9.5]
    ];
    for (var nas = 0; nas < nanmenArchStops.length; nas++) {
      var stPt = nanmenArchStops[nas];
      for (var bIdx = -1; bIdx <= 1; bIdx += 2) {
        var bl = bIdx * 1.15;
        var bpx = stPt[0] + 0.98 * bl;
        var bpz = stPt[1] - 0.195 * bl;
        bollards.push({
          x: bpx,
          y: Geo.getGroundHeight(bpx, bpz) + 0.08,
          z: bpz,
          rotY: 0.2,
          color: 0xa6acb4
        });
      }
    }

    // 3) 云湖公园及湖滨西路/道江西路/人民广场休闲家具与复古路灯
    var hubinRoad = Geo.getRoadById('hubin_w');
    if (hubinRoad) {
      var hPts = hubinRoad.points;
      for (var hs = 0; hs < hPts.length - 1; hs++) {
        var hax = hPts[hs][0], haz = hPts[hs][1];
        var hbx = hPts[hs + 1][0], hbz = hPts[hs + 1][1];
        var hLen = Math.hypot(hbx - hax, hbz - haz);
        if (hLen < 20) continue;
        var hux = (hbx - hax) / hLen, huz = (hbz - haz) / hLen;
        var hnx = -huz, hnz = hux;
        for (var hd = 16; hd <= hLen - 16; hd += 24) {
          var hrx = hax + hux * hd;
          var hrz = haz + huz * hd;
          if (isNearBridgeRoad(hrx, hrz)) continue;
          if (distToNearestOtherRoad(hrx, hrz, 'hubin_w') < 8) continue;
          for (var hSide = -1; hSide <= 1; hSide += 2) {
            var hlx = hrx + hnx * hSide * 5.25;
            var hlz = hrz + hnz * hSide * 5.25;
            if (Geo.isInYunhu(hlx, hlz, 1.5)) continue;
            if (Geo.isOccupied(hlx, hlz, 0.4, { allowShoulder: true, allowLanduseTypes: ['park'] })) continue;
            var hgy = Geo.getGroundHeight(hlx, hlz) + 0.08;
            var hYaw = Math.atan2(-hnx * hSide, -hnz * hSide);
            if (Math.floor(hd / 24) % 2 === 0) {
              vintagePosts.push({ x: hlx, y: hgy, z: hlz, rotY: hYaw });
              vintageBulbs.push({ x: hlx, y: hgy + 3.92, z: hlz, rotY: hYaw });
            } else {
              benches.push({ x: hlx, y: hgy, z: hlz, rotY: hYaw });
            }
          }
        }
      }
    }

    var daojiangW = Geo.getRoadById('daojiang_w');
    if (daojiangW) {
      var dPts = daojiangW.points;
      for (var ds = 0; ds < dPts.length - 1; ds++) {
        var dax = dPts[ds][0], daz = dPts[ds][1];
        var dbx = dPts[ds + 1][0], dbz = dPts[ds + 1][1];
        var dLen = Math.hypot(dbx - dax, dbz - daz);
        if (dLen < 24) continue;
        var dux = (dbx - dax) / dLen, duz = (dbz - daz) / dLen;
        var dnx = -duz, dnz = dux;
        for (var dd = 22; dd <= dLen - 22; dd += 32) {
          var drx = dax + dux * dd;
          var drz = daz + duz * dd;
          if (isNearBridgeRoad(drx, drz)) continue;
          if (distToNearestOtherRoad(drx, drz, 'daojiang_w') < 10) continue;
          for (var dSide = -1; dSide <= 1; dSide += 2) {
            var dpx = drx + dnx * dSide * 9.05;
            var dpz = drz + dnz * dSide * 9.05;
            if (Geo.isOccupied(dpx, dpz, 0.4, { allowShoulder: true })) continue;
            var dgy = Geo.getGroundHeight(dpx, dpz) + 0.08;
            var dYaw = Math.atan2(-dnx * dSide, -dnz * dSide);
            planters.push({ x: dpx, y: dgy, z: dpz, rotY: dYaw, potColor: 0x9c968c, leafColor: 0x3b7635 });
            if (Math.floor(dd / 32) % 2 === 1) {
              ebikes.push({
                x: dpx - dux * 2.4,
                y: dgy,
                z: dpz - duz * 2.4,
                rotY: dYaw + 0.35,
                color: 0xe6eaee
              });
            }
          }
        }
      }
    }

    // 云湖公园及环湖红灯笼
    var yPoly = Geo.YUNHU.parkPoly;
    for (var yi = 0; yi < yPoly.length - 1; yi += 2) {
      var ylx = (yPoly[yi][0] + yPoly[yi + 1][0]) * 0.5;
      var ylz = (yPoly[yi][1] + yPoly[yi + 1][1]) * 0.5;
      if (Geo.isInYunhu(ylx, ylz, 0)) continue;
      var ygy = Math.max(Geo.getGroundHeight(ylx, ylz), 1.0);
      lanterns.push({ x: ylx, y: ygy + 2.5, z: ylz, sc: 0.32 });
    }
    var yOuter = Geo.YUNHU.outerPoly;
    for (var yo = 0; yo < yOuter.length - 1; yo += 3) {
      var ox = yOuter[yo][0], oz = yOuter[yo][1];
      var ox2 = yOuter[yo + 1][0], oz2 = yOuter[yo + 1][1];
      var mx = (ox + ox2) * 0.5, mz = (oz + oz2) * 0.5;
      var dx = ox2 - ox, dz = oz2 - oz;
      var len = Math.hypot(dx, dz) || 1;
      var nx2 = -dz / len, nz2 = dx / len;
      var out = Geo.isInYunhu(mx + nx2 * 4, mz + nz2 * 4, 0) ? -1 : 1;
      var lx2 = mx + nx2 * out * 3.5;
      var lz2 = mz + nz2 * out * 3.5;
      var gy2 = Math.max(Geo.getGroundHeight(lx2, lz2), 0.9);
      lanterns.push({ x: lx2, y: gy2 + 2.3, z: lz2, sc: 0.30 });
    }

    // 4) 构造几何并统一发射 InstancedMesh（严格 vertexColors: false）
    function buildMatrixInst(name, geo, mat, list, castShadow, useColors, colorField) {
      if (list.length === 0) return;
      if (mat.vertexColors) mat.vertexColors = false;
      var inst = new THREE.InstancedMesh(geo, mat, list.length);
      inst.name = name;
      inst.castShadow = !!castShadow;
      inst.receiveShadow = true;
      var dummy = new THREE.Object3D();
      var col = new THREE.Color();
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        dummy.position.set(it.x, it.y, it.z);
        dummy.rotation.set(0, it.rotY || 0, 0);
        if (it.sx != null) dummy.scale.set(it.sx, it.sy, it.sz);
        else if (it.sc) dummy.scale.set(it.sc, it.sc * 1.22, it.sc);
        else dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        if (useColors) {
          var hex = colorField ? it[colorField] : it.color;
          col.setHex(hex != null ? hex : 0xffffff);
          inst.setColorAt(i, col);
        }
      }
      inst.instanceMatrix.needsUpdate = true;
      if (useColors && inst.instanceColor) inst.instanceColor.needsUpdate = true;
      lightGroup.add(inst);
    }

    // 复古欧式铸铁街灯几何
    var vBase = new THREE.CylinderGeometry(0.16, 0.24, 0.65, 8);
    vBase.translate(0, 0.325, 0);
    var vShaft = new THREE.CylinderGeometry(0.06, 0.11, 3.05, 8);
    vShaft.translate(0, 2.15, 0);
    var vCollar = new THREE.CylinderGeometry(0.16, 0.10, 0.16, 8);
    vCollar.translate(0, 3.68, 0);
    var vCap = new THREE.ConeGeometry(0.24, 0.26, 6);
    vCap.translate(0, 4.30, 0);
    var vintagePostGeo = mergePartGeometries(THREE, [vBase, vShaft, vCollar, vCap], true);
    var vintageBulbGeo = new THREE.CylinderGeometry(0.16, 0.11, 0.36, 6);

    // 防撞柱几何
    var bolBase = new THREE.CylinderGeometry(0.13, 0.14, 0.08, 10);
    bolBase.translate(0, 0.04, 0);
    var bolPost = new THREE.CylinderGeometry(0.10, 0.11, 0.72, 10);
    bolPost.translate(0, 0.44, 0);
    var bolTop = new THREE.SphereGeometry(0.10, 10, 6);
    bolTop.scale(1, 0.5, 1);
    bolTop.translate(0, 0.80, 0);
    var bollardGeo = mergePartGeometries(THREE, [bolBase, bolPost, bolTop], true);

    // 长椅几何（铸铁腿框 + 木条座背）
    var bf1 = new THREE.BoxGeometry(0.07, 0.42, 0.50); bf1.translate(-0.72, 0.21, 0);
    var bf2 = new THREE.BoxGeometry(0.07, 0.42, 0.50); bf2.translate(0.72, 0.21, 0);
    var bf3 = new THREE.BoxGeometry(0.06, 0.42, 0.06); bf3.translate(-0.72, 0.62, -0.22);
    var bf4 = new THREE.BoxGeometry(0.06, 0.42, 0.06); bf4.translate(0.72, 0.62, -0.22);
    var benchFrameGeo = mergePartGeometries(THREE, [bf1, bf2, bf3, bf4], true);
    var bs1 = new THREE.BoxGeometry(1.68, 0.06, 0.46); bs1.translate(0, 0.44, 0.02);
    var bs2 = new THREE.BoxGeometry(1.68, 0.28, 0.06); bs2.translate(0, 0.66, -0.20);
    var benchSlatGeo = mergePartGeometries(THREE, [bs1, bs2], true);

    // 石砌花箱与绿植几何
    var pp1 = new THREE.BoxGeometry(0.74, 0.48, 0.74); pp1.translate(0, 0.24, 0);
    var pp2 = new THREE.BoxGeometry(0.82, 0.08, 0.82); pp2.translate(0, 0.50, 0);
    var planterPotGeo = mergePartGeometries(THREE, [pp1, pp2], true);
    var pl1 = new THREE.IcosahedronGeometry(0.36, 1); pl1.scale(1.1, 0.9, 1.1); pl1.translate(0, 0.74, 0);
    var pl2 = new THREE.IcosahedronGeometry(0.24, 1); pl2.translate(-0.18, 0.66, 0.14);
    var pl3 = new THREE.IcosahedronGeometry(0.24, 1); pl3.translate(0.18, 0.68, -0.12);
    var planterLeafGeo = mergePartGeometries(THREE, [pl1, pl2, pl3], true);

    // 木质市集摊位小亭与遮阳伞
    var stBase = new THREE.BoxGeometry(2.15, 0.88, 1.05); stBase.translate(0, 0.44, 0);
    var stPost1 = new THREE.BoxGeometry(0.08, 1.95, 0.08); stPost1.translate(-0.98, 0.98, -0.45);
    var stPost2 = new THREE.BoxGeometry(0.08, 1.95, 0.08); stPost2.translate(0.98, 0.98, -0.45);
    var stPost3 = new THREE.BoxGeometry(0.08, 1.95, 0.08); stPost3.translate(-0.98, 0.98, 0.45);
    var stPost4 = new THREE.BoxGeometry(0.08, 1.95, 0.08); stPost4.translate(0.98, 0.98, 0.45);
    var stRoofL = new THREE.BoxGeometry(2.40, 0.08, 0.78); stRoofL.rotateX(0.36); stRoofL.translate(0, 2.08, 0.34);
    var stRoofR = new THREE.BoxGeometry(2.40, 0.08, 0.78); stRoofR.rotateX(-0.36); stRoofR.translate(0, 2.08, -0.34);
    var stallGeo = mergePartGeometries(THREE, [stBase, stPost1, stPost2, stPost3, stPost4, stRoofL, stRoofR], true);

    var uPole = new THREE.CylinderGeometry(0.03, 0.04, 2.25, 6); uPole.translate(0, 1.125, 0);
    var uCanopy = new THREE.ConeGeometry(1.22, 0.42, 8); uCanopy.translate(0, 2.22, 0);
    var umbrellaGeo = mergePartGeometries(THREE, [uPole, uCanopy], true);

    // 停放电动车/摩托几何（底盘车轮与车把 + 彩色车身外壳）
    var ewF = new THREE.CylinderGeometry(0.20, 0.20, 0.10, 10); ewF.rotateZ(Math.PI * 0.5); ewF.translate(0, 0.20, 0.54);
    var ewR = new THREE.CylinderGeometry(0.20, 0.20, 0.10, 10); ewR.rotateZ(Math.PI * 0.5); ewR.translate(0, 0.20, -0.52);
    var eDeck = new THREE.BoxGeometry(0.34, 0.10, 0.74); eDeck.translate(0, 0.26, 0.0);
    var eSeat = new THREE.BoxGeometry(0.28, 0.12, 0.54); eSeat.translate(0, 0.72, -0.22);
    var eHandle = new THREE.BoxGeometry(0.56, 0.05, 0.06); eHandle.translate(0, 0.96, 0.42);
    var ebikeChassisGeo = mergePartGeometries(THREE, [ewF, ewR, eDeck, eSeat, eHandle], true);

    var eShield = new THREE.BoxGeometry(0.34, 0.58, 0.20); eShield.rotateX(-0.22); eShield.translate(0, 0.62, 0.42);
    var eTail = new THREE.BoxGeometry(0.32, 0.24, 0.42); eTail.translate(0, 0.58, -0.34);
    var eTrunk = new THREE.BoxGeometry(0.30, 0.24, 0.30); eTrunk.translate(0, 0.84, -0.60);
    var ebikeBodyGeo = mergePartGeometries(THREE, [eShield, eTail, eTrunk], true);

    var sharedColorMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.76, metalness: 0.08, vertexColors: false });
    var woodBenchMat = new THREE.MeshStandardMaterial({ color: 0x7c4f2c, roughness: 0.78, metalness: 0.04, vertexColors: false });
    var ebikeBodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.36, metalness: 0.22, vertexColors: false });

    buildMatrixInst('streetlight_poles', new THREE.CylinderGeometry(0.08, 0.12, 6.2, 5, 1, true), poleMat, poles, true, false);
    buildMatrixInst('streetlight_arms', new THREE.BoxGeometry(0.10, 0.10, 1.35), poleMat, arms, false, false);
    buildMatrixInst('streetlight_bulbs', new THREE.BoxGeometry(0.42, 0.14, 0.68), bulbMat, bulbs, false, false);
    buildMatrixInst('vintage_lamp_posts', vintagePostGeo, castIronMat, vintagePosts, true, false);
    buildMatrixInst('vintage_lamp_bulbs', vintageBulbGeo, bulbMat, vintageBulbs, false, false);
    buildMatrixInst('lantern_cables', new THREE.BoxGeometry(1.0, 0.025, 0.025), cableMat, cables, false, false);
    buildMatrixInst('street_red_lanterns', new THREE.IcosahedronGeometry(1.0, 1), redLanternMat, lanterns, false, false);
    buildMatrixInst('street_warm_string_bulbs', new THREE.IcosahedronGeometry(0.10, 0), warmStringMat, stringBulbs, false, false);

    buildMatrixInst('furniture_bollards', bollardGeo, sharedColorMat, bollards, true, true);
    buildMatrixInst('furniture_bench_frames', benchFrameGeo, castIronMat, benches, true, false);
    buildMatrixInst('furniture_bench_slats', benchSlatGeo, woodBenchMat, benches, true, false);
    buildMatrixInst('furniture_planter_pots', planterPotGeo, sharedColorMat, planters, true, true, 'potColor');
    buildMatrixInst('furniture_planter_foliage', planterLeafGeo, sharedColorMat, planters, true, true, 'leafColor');
    buildMatrixInst('furniture_market_stalls', stallGeo, sharedColorMat, stalls, true, true);
    buildMatrixInst('furniture_umbrellas', umbrellaGeo, sharedColorMat, umbrellas, true, true);
    buildMatrixInst('furniture_ebike_chassis', ebikeChassisGeo, castIronMat, ebikes, true, false);
    buildMatrixInst('furniture_ebike_bodies', ebikeBodyGeo, ebikeBodyMat, ebikes, true, true);

    // 4 组关键夜景主灯光池（控制 PointLight 数量防止 SwiftShader 着色器编译与帧率停滞）
    var accentSpots = [
      [  240,  7.5, -355, 0xffaa50, 120 ], // 解放路骑楼老街
      [  360,  8.5,  260, 0xffa855, 130 ], // 云湖双古桥与永昌古庙
      [  380,  9.0, 1372, 0xffcf88, 140 ], // 棉湖大道中段
      [ -260, 14.0,  -50, 0xffc478, 130 ]  // 棉湖大桥桥面
    ];
    for (var ai2 = 0; ai2 < accentSpots.length; ai2++) {
      var sp = accentSpots[ai2];
      var pt = new THREE.PointLight(sp[3], 0, sp[4], 1.7);
      pt.position.set(sp[0], sp[1], sp[2]);
      pt.userData.duskIntensity = 2.6;
      lightGroup.add(pt);
      nightEmitters.lights.push(pt);
    }

    group.add(lightGroup);
  }

  function build(scene, context) {
    var THREE = global.THREE;
    var Geo = (context && context.geo) || MianhuApp.Geo;

    var group = new THREE.Group();
    group.name = 'environment_group';

    var skyDome = createSkyDome(THREE);
    group.add(skyDome);

    // 主太阳方向光（2048x2048 动态跟踪相机目标对齐纹素网格）
    var sunLight = new THREE.DirectionalLight(0xffe1b5, 1.8);
    sunLight.name = 'sun_directional_light';
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.04;
    sunLight.shadow.camera.left = -550;
    sunLight.shadow.camera.right = 550;
    sunLight.shadow.camera.top = 550;
    sunLight.shadow.camera.bottom = -550;
    sunLight.shadow.camera.near = 50;
    sunLight.shadow.camera.far = 2600;
    sunLight.shadow.camera.updateProjectionMatrix();
    group.add(sunLight);
    group.add(sunLight.target);

    var hemiLight = new THREE.HemisphereLight(0x9bc4ec, 0x7a735e, 0.72);
    hemiLight.name = 'sky_hemisphere_light';
    group.add(hemiLight);

    var fillLight = new THREE.DirectionalLight(0xbad4f0, 0.36);
    fillLight.name = 'ambient_fill_light';
    fillLight.position.set(-400, 320, -520);
    group.add(fillLight);

    var fog = new THREE.FogExp2(0xdfd0bc, 0.00017);
    if (scene) {
      scene.fog = fog;
      scene.background = new THREE.Color(0xdfd0bc);
    }

    var nightEmitters = {
      lights: [],
      emissiveMaterials: []
    };

    buildVegetation(THREE, Geo, group);
    buildStreetLightsAndLanterns(THREE, Geo, group, nightEmitters);

    if (scene) {
      scene.add(group);
    }

    var TOD_CONFIGS = {
      afternoon: {
        sunDir: new THREE.Vector3(0.55, 0.42, 0.72).normalize(),
        sunColor: 0xffe2b8,
        sunIntensity: 1.85,
        hemiSky: 0x9ac3eb,
        hemiGround: 0x7a725e,
        hemiIntensity: 0.72,
        fillColor: 0xb7d4f2,
        fillIntensity: 0.36,
        skyTop: 0x3a6ea5,
        skyMid: 0x86b3db,
        skyHorizon: 0xe8d1ae,
        skyGround: 0x8c8778,
        sunGlow: 0.80,
        fogColor: 0xe2cfb6,
        fogDensity: 0.00017,
        exposure: 1.08
      },
      daylight: {
        sunDir: new THREE.Vector3(0.35, 0.85, 0.40).normalize(),
        sunColor: 0xfff8ec,
        sunIntensity: 2.05,
        hemiSky: 0xb4dcff,
        hemiGround: 0x787668,
        hemiIntensity: 0.82,
        fillColor: 0xcbe4fa,
        fillIntensity: 0.42,
        skyTop: 0x2a6fc2,
        skyMid: 0x74b2ea,
        skyHorizon: 0xcce3f5,
        skyGround: 0x878d82,
        sunGlow: 0.55,
        fogColor: 0xcde2f3,
        fogDensity: 0.00014,
        exposure: 1.04
      },
      dusk: {
        sunDir: new THREE.Vector3(-0.65, 0.14, 0.74).normalize(),
        sunColor: 0xff8d4a,
        sunIntensity: 1.15,
        hemiSky: 0x455e96,
        hemiGround: 0x3b3342,
        hemiIntensity: 0.48,
        fillColor: 0x5d76b5,
        fillIntensity: 0.34,
        skyTop: 0x162244,
        skyMid: 0x3b4d7a,
        skyHorizon: 0xd97a4a,
        skyGround: 0x2e2a38,
        sunGlow: 1.05,
        fogColor: 0x4a3d52,
        fogDensity: 0.00023,
        exposure: 1.14
      }
    };

    var currentTod = null;
    var activeSunDir = TOD_CONFIGS.afternoon.sunDir.clone();
    var lastHalfSpan = 550;

    var _up = new THREE.Vector3(0, 1, 0);
    var _lightRight = new THREE.Vector3();
    var _lightUp = new THREE.Vector3();
    var _focusVec = new THREE.Vector3();

    function snapShadowToFocus(fx, fz, halfSpan) {
      var span = halfSpan || lastHalfSpan || 550;
      if (Math.abs(span - lastHalfSpan) > 0.5) {
        sunLight.shadow.camera.left = -span;
        sunLight.shadow.camera.right = span;
        sunLight.shadow.camera.top = span;
        sunLight.shadow.camera.bottom = -span;
        sunLight.shadow.camera.updateProjectionMatrix();
        lastHalfSpan = span;
      }

      var texelSize = (2 * span) / 2048.0;
      _lightRight.crossVectors(_up, activeSunDir).normalize();
      _lightUp.crossVectors(activeSunDir, _lightRight).normalize();

      _focusVec.set(fx, 0, fz);
      var uCoord = Math.round(_focusVec.dot(_lightRight) / texelSize) * texelSize;
      var vCoord = Math.round(_focusVec.dot(_lightUp) / texelSize) * texelSize;

      var sx = _lightRight.x * uCoord + _lightUp.x * vCoord;
      var sy = _lightRight.y * uCoord + _lightUp.y * vCoord;
      var sz = _lightRight.z * uCoord + _lightUp.z * vCoord;

      sunLight.target.position.set(sx, sy, sz);
      sunLight.position.set(
        sx + activeSunDir.x * 1200,
        sy + activeSunDir.y * 1200,
        sz + activeSunDir.z * 1200
      );
      sunLight.target.updateMatrixWorld();
      sunLight.updateMatrixWorld();
    }

    function applyTimeOfDay(tod, renderer) {
      var cfg = TOD_CONFIGS[tod] || TOD_CONFIGS.afternoon;
      activeSunDir.copy(cfg.sunDir);
      sunLight.color.setHex(cfg.sunColor);
      sunLight.intensity = cfg.sunIntensity;

      hemiLight.color.setHex(cfg.hemiSky);
      hemiLight.groundColor.setHex(cfg.hemiGround);
      hemiLight.intensity = cfg.hemiIntensity;

      fillLight.color.setHex(cfg.fillColor);
      fillLight.intensity = cfg.fillIntensity;

      var u = skyDome.material.uniforms;
      u.uTopColor.value.setHex(cfg.skyTop).convertSRGBToLinear();
      u.uMidColor.value.setHex(cfg.skyMid).convertSRGBToLinear();
      u.uHorizonColor.value.setHex(cfg.skyHorizon).convertSRGBToLinear();
      u.uGroundColor.value.setHex(cfg.skyGround).convertSRGBToLinear();
      u.uSunDir.value.copy(activeSunDir);
      u.uSunColor.value.setHex(cfg.sunColor).convertSRGBToLinear();
      u.uSunGlow.value = cfg.sunGlow;

      fog.color.setHex(cfg.fogColor);
      fog.density = cfg.fogDensity;
      if (scene && scene.background) {
        scene.background.setHex(cfg.fogColor);
      }
      if (renderer) {
        renderer.toneMappingExposure = cfg.exposure;
      }

      currentTod = tod;
    }

    applyTimeOfDay((context && context.timeOfDay) || 'afternoon', context && context.renderer);
    snapShadowToFocus(320, 120, 550);

    function update(time, dt, state) {
      var tod = state && state.timeOfDay ? state.timeOfDay : 'afternoon';
      if (tod !== currentTod) {
        applyTimeOfDay(tod, state && state.renderer);
      }
      var fx = state && state.shadowFocus ? state.shadowFocus[0] : 320;
      var fz = state && state.shadowFocus ? state.shadowFocus[2] : 120;
      var halfSpan = (state && state.isRoam)
        ? 140
        : Geo.clamp(((state && state.cameraDistance) || 500) * 0.85, 110, 550);
      snapShadowToFocus(fx, fz, halfSpan);
    }

    return {
      group: group,
      nightEmitters: nightEmitters,
      applyTimeOfDay: applyTimeOfDay,
      update: update
    };
  }

  MianhuApp.Environment = {
    build: build
  };
})(typeof window !== 'undefined' ? window : globalThis);
