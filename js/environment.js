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

  // 合并多个无索引或有索引 BufferGeometry（仅 position + normal，无 color 属性，严格适配 r147 vertexColors: false）
  function mergePartGeometries(THREE, parts) {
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
    var offset = 0;

    for (var j = 0; j < nonIndexed.length; j++) {
      var src = nonIndexed[j];
      var pos = src.attributes.position.array;
      var norm = src.attributes.normal.array;
      positions.set(pos, offset * 3);
      normals.set(norm, offset * 3);
      offset += src.attributes.position.count;
      if (src !== parts[j]) src.dispose();
    }

    var merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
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

    var geo = new THREE.SphereGeometry(4600, 32, 20);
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

  function buildTreeGeometries(THREE) {
    // 1) 树干（底端 y=0, 顶端 y=1）
    var trunk = new THREE.CylinderGeometry(0.18, 0.36, 1.0, 7);
    trunk.translate(0, 0.5, 0);

    // 2) 榕树宽冠（多叶簇扁伞形）
    var b1 = new THREE.IcosahedronGeometry(0.75, 1);
    b1.scale(1.22, 0.62, 1.16);
    b1.translate(0, 0.25, 0);
    var b2 = new THREE.IcosahedronGeometry(0.58, 1);
    b2.scale(1.05, 0.55, 1.0);
    b2.translate(-0.46, 0.08, 0.24);
    var b3 = new THREE.IcosahedronGeometry(0.56, 1);
    b3.scale(1.02, 0.55, 1.02);
    b3.translate(0.45, 0.1, -0.22);
    var b4 = new THREE.IcosahedronGeometry(0.48, 1);
    b4.scale(0.95, 0.52, 0.95);
    b4.translate(0.06, 0.45, 0.12);
    var banyanCrown = mergePartGeometries(THREE, [b1, b2, b3, b4]);

    // 3) 垂柳柔垂冠
    var w1 = new THREE.SphereGeometry(0.76, 9, 7);
    w1.scale(0.88, 1.15, 0.88);
    w1.translate(0, 0.1, 0);
    var w2 = new THREE.ConeGeometry(0.82, 1.15, 9, 1, false);
    w2.translate(0, -0.18, 0);
    var willowCrown = mergePartGeometries(THREE, [w1, w2]);

    // 4) 花树/林木簇冠（木棉、黄花风铃木、紫荆、铁山林木）
    var c1 = new THREE.DodecahedronGeometry(0.68, 1);
    c1.scale(1.0, 0.9, 1.0);
    c1.translate(0, 0.22, 0);
    var c2 = new THREE.DodecahedronGeometry(0.5, 1);
    c2.translate(-0.34, 0.05, 0.22);
    var c3 = new THREE.DodecahedronGeometry(0.48, 1);
    c3.translate(0.32, 0.08, -0.24);
    var clusterCrown = mergePartGeometries(THREE, [c1, c2, c3]);

    // 5) 灌木球
    var shrub = new THREE.DodecahedronGeometry(0.6, 1);
    shrub.scale(1.15, 0.72, 1.15);
    shrub.translate(0, 0.32, 0);

    return {
      trunk: trunk,
      banyanCrown: banyanCrown,
      willowCrown: willowCrown,
      clusterCrown: clusterCrown,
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
    var willows = [];
    var clusters = [];
    var shrubs = [];
    var placedTrees = [];

    function tooClose(x, z, minD) {
      for (var i = 0; i < placedTrees.length; i++) {
        var t = placedTrees[i];
        var dx = x - t.x;
        var dz = z - t.z;
        if (dx * dx + dz * dz < minD * minD) return true;
      }
      return false;
    }

    function distToRoadExclude(x, z, skipRoadId) {
      var minD = Infinity;
      for (var i = 0; i < Geo.ROADS.length; i++) {
        var r = Geo.ROADS[i];
        if (skipRoadId && r.id === skipRoadId) continue;
        var d = Geo.closestOnPolyline(x, z, r.points).dist - r.width * 0.5;
        if (d < minD) minD = d;
      }
      return minD;
    }

    function isInWaterUnsafe(x, z) {
      if (Geo.getRiverDistance(x, z) < Geo.RIVER_HALF_WIDTH + 6) return true;
      if (x > 740 && x < 1920 && z > -1080 && z < -820) {
        if (Geo.getLiyugouDistance(x, z) < Geo.LIYUGOU_HALF_WIDTH + 3) return true;
      }
      var gy = Geo.getGroundHeight(x, z);
      if (gy < Geo.YUNHU.waterY + 0.28) return true;
      return false;
    }

    function addTree(type, x, z, trunkH, trunkR, crownRx, crownRy, crownColor, trunkColor, allowYMin) {
      var gy = Geo.getGroundHeight(x, z);
      if (gy < (allowYMin != null ? allowYMin : 0.6)) return false;
      var baseY = gy - 0.25;
      var yaw = rand() * Math.PI * 2;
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
      placedTrees.push({ x: x, z: z });
      return true;
    }

    var banyanCols = [0x2d5e2e, 0x346a34, 0x265228, 0x3c7138];
    var willowCols = [0x5d9542, 0x6ba24a, 0x4f8739];
    var kapokCols = [0xd84326, 0xe4582f, 0xc7341f];
    var trumpetCols = [0xf2c229, 0xf7d247, 0xe7af1d];
    var bauhiniaCols = [0xc9528e, 0xd8699f, 0xb5447c];
    var forestCols = [0x2b5329, 0x345f2e, 0x3c6934, 0x244724, 0x46723a];

    // 1. 沿江路堤岸与滨江大榕树
    var yanjiang = Geo.getRoadById('yanjiang');
    if (yanjiang) {
      var yPts = yanjiang.points;
      for (var ys = 0; ys < yPts.length - 1; ys++) {
        var ax = yPts[ys][0], az = yPts[ys][1];
        var bx = yPts[ys + 1][0], bz = yPts[ys + 1][1];
        var segLen = Math.hypot(bx - ax, bz - az);
        var ux = (bx - ax) / segLen, uz = (bz - az) / segLen;
        var nx = -uz, nz = ux;
        var steps = Math.floor(segLen / 34);
        for (var k = 0; k < steps; k++) {
          var d = 16 + k * 34 + (rand() - 0.5) * 5;
          if (d > segLen - 16) continue;
          var rx = ax + ux * d;
          var rz = az + uz * d;
          for (var side = -1; side <= 1; side += 2) {
            var tx = rx + nx * side * 10.2;
            var tz = rz + nz * side * 10.2;
            if (isInWaterUnsafe(tx, tz)) continue;
            if (Geo.isOccupied(tx, tz, 1.5, { allowShoulder: true })) continue;
            if (distToRoadExclude(tx, tz, 'yanjiang') < 5.5) continue;
            if (Math.hypot(tx - Geo.NODES.YANJIANG_JIEFANG[0], tz - Geo.NODES.YANJIANG_JIEFANG[1]) < 32) continue;
            if (Math.hypot(tx - Geo.NODES.YANJIANG_BRIDGE[0], tz - Geo.NODES.YANJIANG_BRIDGE[1]) < 26) continue;
            if (tooClose(tx, tz, 12)) continue;
            var sc = 0.88 + rand() * 0.45;
            addTree(
              'banyan',
              tx,
              tz,
              3.2 * sc,
              0.95 * sc,
              4.6 * sc,
              3.6 * sc,
              banyanCols[Math.floor(rand() * banyanCols.length)],
              0x584333,
              1.1
            );
          }
        }
      }
    }

    // 2. 云湖环湖垂柳、木棉、大榕树及日月双岛景观树
    var yPoly = Geo.YUNHU_POLY;
    var ycx = Geo.YUNHU.center[0];
    var ycz = Geo.YUNHU.center[1];
    for (var yi = 0; yi < yPoly.length; yi += 2) {
      var frac = 1.12 + rand() * 0.14;
      var lx = ycx + (yPoly[yi][0] - ycx) * frac;
      var lz = ycz + (yPoly[yi][1] - ycz) * frac;
      if (isInWaterUnsafe(lx, lz)) continue;
      if (Geo.isOccupied(lx, lz, 1.4)) continue;
      if (Math.hypot(lx - 315, lz - 225) < 12) continue;
      if (tooClose(lx, lz, 12)) continue;

      var roll = rand();
      var sc2 = 0.85 + rand() * 0.4;
      if (roll < 0.48) {
        addTree('willow', lx, lz, 2.8 * sc2, 0.7 * sc2, 3.2 * sc2, 3.8 * sc2, willowCols[Math.floor(rand() * willowCols.length)], 0x5c4734, 0.7);
      } else if (roll < 0.78) {
        addTree('banyan', lx, lz, 3.0 * sc2, 0.9 * sc2, 4.3 * sc2, 3.4 * sc2, banyanCols[Math.floor(rand() * banyanCols.length)], 0x584333, 0.7);
      } else {
        addTree('cluster', lx, lz, 3.6 * sc2, 0.75 * sc2, 3.4 * sc2, 3.2 * sc2, kapokCols[Math.floor(rand() * kapokCols.length)], 0x624d3b, 0.7);
      }
    }

    // 日岛与月岛（避让常月亭及连心石拱桥）
    var islandTrees = [
      { x: 367, z: 263, type: 'willow', col: 0x5d9542 },
      { x: 392, z: 262, type: 'cluster', col: 0xd84326 },
      { x: 373, z: 281, type: 'willow', col: 0x6ba24a },
      { x: 477, z: 281, type: 'willow', col: 0x5d9542 },
      { x: 496, z: 284, type: 'cluster', col: 0xe4582f },
      { x: 488, z: 300, type: 'banyan', col: 0x346a34 }
    ];
    for (var it = 0; it < islandTrees.length; it++) {
      var itp = islandTrees[it];
      if (isInWaterUnsafe(itp.x, itp.z)) continue;
      if (itp.type === 'banyan') {
        addTree('banyan', itp.x, itp.z, 2.5, 0.75, 3.6, 3.0, itp.col, 0x584333, 0.65);
      } else if (itp.type === 'willow') {
        addTree('willow', itp.x, itp.z, 2.6, 0.65, 2.8, 3.4, itp.col, 0x5c4734, 0.65);
      } else {
        addTree('cluster', itp.x, itp.z, 3.2, 0.7, 3.0, 2.9, itp.col, 0x624d3b, 0.65);
      }
    }

    // 3. 棉湖大道中央绿化带（黄花风铃木/紫荆/灌木）与两侧人行道花树
    var ave = Geo.getRoadById('mianhu_ave');
    if (ave) {
      var aPts = ave.points;
      for (var ai = 0; ai < aPts.length - 1; ai++) {
        var pax = aPts[ai][0], paz = aPts[ai][1];
        var pbx = aPts[ai + 1][0], pbz = aPts[ai + 1][1];
        var alen = Math.hypot(pbx - pax, pbz - paz);
        var aux = (pbx - pax) / alen, auz = (pbz - paz) / alen;
        var anx = -auz, anz = aux;

        // 中央绿化带（避开路口前后 20m）
        for (var md = 22; md <= alen - 22; md += 20) {
          var mx = pax + aux * md;
          var mz = paz + auz * md;
          if (distToRoadExclude(mx, mz, 'mianhu_ave') < 10) continue;
          if (isInWaterUnsafe(mx, mz)) continue;
          var mgy = Geo.getGroundHeight(mx, mz) + 0.12;
          var isYellow = (Math.floor(md / 20) + ai) % 2 === 0;
          var fCol = isYellow
            ? trumpetCols[Math.floor(rand() * trumpetCols.length)]
            : bauhiniaCols[Math.floor(rand() * bauhiniaCols.length)];
          trunks.push({ x: mx, y: mgy, z: mz, sx: 0.42, sy: 2.3, sz: 0.42, rotY: rand() * 6, color: 0x5c4736 });
          clusters.push({ x: mx, y: mgy + 2.2, z: mz, sx: 2.2, sy: 2.0, sz: 2.2, rotY: rand() * 6, color: fCol });
          placedTrees.push({ x: mx, z: mz });
          if (md + 10 <= alen - 22) {
            var sx = pax + aux * (md + 10);
            var sz = paz + auz * (md + 10);
            var sgy = Geo.getGroundHeight(sx, sz) + 0.25;
            shrubs.push({ x: sx, y: sgy, z: sz, sx: 1.0, sy: 0.8, sz: 1.0, rotY: rand() * 6, color: 0x3b7635 });
          }
        }

        // 两侧人行道行道树（通过 isOccupied allowShoulder=true 校验）
        for (var sd = 24; sd <= alen - 24; sd += 26) {
          var srx = pax + aux * sd;
          var srz = paz + auz * sd;
          for (var sSide = -1; sSide <= 1; sSide += 2) {
            var stx = srx + anx * sSide * 15.2;
            var stz = srz + anz * sSide * 15.2;
            if (isInWaterUnsafe(stx, stz)) continue;
            if (Geo.isOccupied(stx, stz, 1.2, { allowShoulder: true })) continue;
            if (distToRoadExclude(stx, stz, 'mianhu_ave') < 4.5) continue;
            if (tooClose(stx, stz, 10)) continue;
            var useBauhinia = (sd + (sSide > 0 ? 1 : 0)) % 3 === 0;
            var colChoice = useBauhinia
              ? bauhiniaCols[Math.floor(rand() * bauhiniaCols.length)]
              : (rand() > 0.45 ? banyanCols[Math.floor(rand() * banyanCols.length)] : trumpetCols[Math.floor(rand() * trumpetCols.length)]);
            addTree(useBauhinia ? 'cluster' : 'banyan', stx, stz, 2.7, 0.65, 3.0, 2.6, colChoice, 0x5c4736, 0.8);
          }
        }
      }
    }

    // 4. 古建群（郭氏大楼/永昌古庙/兴道书院）、镇政府、人民广场与道江路/迎宾路行道树
    var civicRoads = ['daojiang', 'yingbin', 'xinghua', 'huxi', 'hudong'];
    for (var cr = 0; cr < civicRoads.length; cr++) {
      var cRoad = Geo.getRoadById(civicRoads[cr]);
      if (!cRoad) continue;
      var cPts = cRoad.points;
      for (var cs = 0; cs < cPts.length - 1; cs++) {
        var cax = cPts[cs][0], caz = cPts[cs][1];
        var cbx = cPts[cs + 1][0], cbz = cPts[cs + 1][1];
        var clen = Math.hypot(cbx - cax, cbz - caz);
        var cux = (cbx - cax) / clen, cuz = (cbz - caz) / clen;
        var cnx = -cuz, cnz = cux;
        var offDist = cRoad.width * 0.5 + 2.2;
        for (var cd = 24; cd <= clen - 24; cd += 34) {
          var crx = cax + cux * cd;
          var crz = caz + cuz * cd;
          for (var cSide = -1; cSide <= 1; cSide += 2) {
            var ctx = crx + cnx * cSide * offDist;
            var ctz = crz + cnz * cSide * offDist;
            if (isInWaterUnsafe(ctx, ctz)) continue;
            if (Geo.isOccupied(ctx, ctz, 1.2, { allowShoulder: true })) continue;
            if (distToRoadExclude(ctx, ctz, cRoad.id) < 4.5) continue;
            if (tooClose(ctx, ctz, 11)) continue;
            var colC = banyanCols[Math.floor(rand() * banyanCols.length)];
            addTree('banyan', ctx, ctz, 2.5, 0.58, 2.8, 2.4, colC, 0x5c4736, 0.8);
          }
        }
      }
    }

    // 古建群与广场公园周边点缀大榕树
    var spotCenters = [
      { x: 120, z: 195, rMin: 56, rMax: 78, count: 10 }, // 郭氏大楼外围
      { x: 195, z: 340, rMin: 30, rMax: 48, count: 6 },  // 永昌古庙周边
      { x: 205, z: 135, rMin: 30, rMax: 45, count: 5 },  // 兴道书院周边
      { x: -430, z: 365, rMin: 50, rMax: 72, count: 8 }, // 镇政府大院外围
      { x: 825, z: 480, rMin: 58, rMax: 78, count: 10 }  // 人民广场周边
    ];
    for (var sp = 0; sp < spotCenters.length; sp++) {
      var scSpec = spotCenters[sp];
      for (var si = 0; si < scSpec.count * 2; si++) {
        var ang = rand() * Math.PI * 2;
        var rad = scSpec.rMin + rand() * (scSpec.rMax - scSpec.rMin);
        var sx2 = scSpec.x + Math.cos(ang) * rad;
        var sz2 = scSpec.z + Math.sin(ang) * rad;
        if (isInWaterUnsafe(sx2, sz2)) continue;
        if (Geo.isOccupied(sx2, sz2, 2.0)) continue;
        if (tooClose(sx2, sz2, 12)) continue;
        var isKapok = sp <= 1 && rand() > 0.72;
        addTree(
          isKapok ? 'cluster' : 'banyan',
          sx2,
          sz2,
          3.0,
          0.78,
          3.8,
          3.0,
          isKapok ? kapokCols[0] : banyanCols[Math.floor(rand() * banyanCols.length)],
          0x584333,
          0.8
        );
      }
    }

    // 5. 铁山笔架峰及外围低丘森林植被
    for (var fi = 0; fi < 1600; fi++) {
      var fx = (rand() * 2 - 1) * 2820;
      var fz = (rand() * 2 - 1) * 2820;
      var gy = Geo.getGroundHeight(fx, fz);
      if (gy < 6.5 || gy > 225) continue;
      if (isInWaterUnsafe(fx, fz)) continue;
      if (Geo.isOccupied(fx, fz, 2.2)) continue;
      if (tooClose(fx, fz, 16)) continue;
      var fScale = 1.1 + rand() * 1.15;
      addTree(
        'cluster',
        fx,
        fz,
        2.6 * fScale,
        0.65 * fScale,
        3.6 * fScale,
        3.4 * fScale,
        forestCols[Math.floor(rand() * forestCols.length)],
        0x4c3a2b,
        6.5
      );
    }

    // 6. 外围农田水网 & 凤江北岸零星村落遮荫树
    for (var oi = 0; oi < 420; oi++) {
      var ox = (rand() * 2 - 1) * 2550;
      var oz = (rand() * 2 - 1) * 2450;
      if (Math.abs(ox) < 1350 && Math.abs(oz) < 1150) continue;
      if (isInWaterUnsafe(ox, oz)) continue;
      if (Geo.isOccupied(ox, oz, 3.0)) continue;
      if (tooClose(ox, oz, 28)) continue;
      var ogy = Geo.getGroundHeight(ox, oz);
      if (ogy < 0.7 || ogy > 18) continue;
      var oScale = 0.95 + rand() * 0.6;
      addTree(
        rand() > 0.45 ? 'banyan' : 'cluster',
        ox,
        oz,
        2.8 * oScale,
        0.72 * oScale,
        3.5 * oScale,
        2.9 * oScale,
        banyanCols[Math.floor(rand() * banyanCols.length)],
        0x584333,
        0.7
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

    emitInstanced('veg_trunks', geos.trunk, trunkMat, trunks, true);
    emitInstanced('veg_banyan_crowns', geos.banyanCrown, foliageMat, banyans, true);
    emitInstanced('veg_willow_crowns', geos.willowCrown, foliageMat, willows, true);
    emitInstanced('veg_cluster_crowns', geos.clusterCrown, foliageMat, clusters, true);
    emitInstanced('veg_shrubs', geos.shrub, foliageMat, shrubs, false);

    group.add(vegGroup);
  }

  function buildStreetLightsAndLanterns(THREE, Geo, group, nightEmitters) {
    var lightGroup = new THREE.Group();
    lightGroup.name = 'streetlights_and_lanterns';

    var poleMat = new THREE.MeshStandardMaterial({ color: 0x4b5560, roughness: 0.45, metalness: 0.65 });
    var bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff0cc,
      emissive: new THREE.Color(0xffbd59),
      emissiveIntensity: 0.05,
      roughness: 0.25
    });
    var redLanternMat = new THREE.MeshStandardMaterial({
      color: 0xd93025,
      emissive: new THREE.Color(0xff5226),
      emissiveIntensity: 0.15,
      roughness: 0.38
    });

    nightEmitters.emissiveMaterials.push(
      { material: bulbMat, dayIntensity: 0.05, duskIntensity: 2.8 },
      { material: redLanternMat, dayIntensity: 0.15, duskIntensity: 2.5 }
    );

    var poles = [];
    var arms = [];
    var bulbs = [];
    var lanterns = [];

    function distToNearestOtherRoad(x, z, skipId) {
      var best = Infinity;
      for (var i = 0; i < Geo.ROADS.length; i++) {
        var r = Geo.ROADS[i];
        if (r.id === skipId) continue;
        var d = Geo.closestOnPolyline(x, z, r.points).dist - r.width * 0.5;
        if (d < best) best = d;
      }
      return best;
    }

    var lampRoadIds = ['yanjiang', 'mianhu_ave', 'daojiang', 'yingbin', 'xinghua'];
    for (var ri = 0; ri < lampRoadIds.length; ri++) {
      var road = Geo.getRoadById(lampRoadIds[ri]);
      if (!road) continue;
      var pts = road.points;
      var isAve = road.id === 'mianhu_ave';
      var stepDist = isAve ? 42 : 46;

      for (var s = 0; s < pts.length - 1; s++) {
        var ax = pts[s][0], az = pts[s][1];
        var bx = pts[s + 1][0], bz = pts[s + 1][1];
        var segLen = Math.hypot(bx - ax, bz - az);
        var ux = (bx - ax) / segLen, uz = (bz - az) / segLen;
        var nx = -uz, nz = ux;
        var roadYaw = Math.atan2(ux, uz);

        for (var d = 28; d <= segLen - 28; d += stepDist) {
          var rx = ax + ux * d;
          var rz = az + uz * d;
          if (distToNearestOtherRoad(rx, rz, road.id) < 12) continue;

          if (isAve) {
            // 棉湖大道中央双臂路灯
            var mgy = Geo.getGroundHeight(rx, rz) + 0.12;
            poles.push({ x: rx, y: mgy + 3.4, z: rz, rotY: roadYaw });
            for (var sgn = -1; sgn <= 1; sgn += 2) {
              arms.push({ x: rx + nx * sgn * 0.75, y: mgy + 6.7, z: rz + nz * sgn * 0.75, rotY: roadYaw + Math.PI * 0.5 });
              bulbs.push({ x: rx + nx * sgn * 1.45, y: mgy + 6.62, z: rz + nz * sgn * 1.45, rotY: roadYaw });
            }
          } else {
            var side = ((Math.floor(d / stepDist) + s) % 2 === 0) ? 1 : -1;
            var off = road.width * 0.5 + 1.25;
            var lx = rx + nx * side * off;
            var lz = rz + nz * side * off;
            if (Geo.isOccupied(lx, lz, 0.3, { allowShoulder: true })) continue;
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

    // 南门大街与云湖滨湖灯笼串
    var nanmen = Geo.getRoadById('nanmen');
    if (nanmen) {
      var nPts = nanmen.points;
      for (var ns = 0; ns < nPts.length - 1; ns++) {
        var nax = nPts[ns][0], naz = nPts[ns][1];
        var nbx = nPts[ns + 1][0], nbz = nPts[ns + 1][1];
        var nLen = Math.hypot(nbx - nax, nbz - naz);
        var nux = (nbx - nax) / nLen, nuz = (nbz - naz) / nLen;
        var nnx = -nuz, nnz = nux;
        for (var nd = 18; nd <= nLen - 18; nd += 22) {
          var nrx = nax + nux * nd;
          var nrz = naz + nuz * nd;
          for (var nSide = -1; nSide <= 1; nSide += 2) {
            var nlx = nrx + nnx * nSide * 4.8;
            var nlz = nrz + nnz * nSide * 4.8;
            var ngy = Geo.getGroundHeight(nlx, nlz);
            lanterns.push({ x: nlx, y: ngy + 3.8, z: nlz, sc: 0.34 });
          }
        }
      }
    }

    // 云湖环湖红灯笼
    var yPoly = Geo.YUNHU_POLY;
    var ycx = Geo.YUNHU.center[0], ycz = Geo.YUNHU.center[1];
    for (var yi = 0; yi < yPoly.length; yi += 4) {
      var ylx = ycx + (yPoly[yi][0] - ycx) * 1.03;
      var ylz = ycz + (yPoly[yi][1] - ycz) * 1.03;
      var ygy = Math.max(Geo.getGroundHeight(ylx, ylz), 1.0);
      lanterns.push({ x: ylx, y: ygy + 2.4, z: ylz, sc: 0.32 });
    }

    function buildMatrixInst(name, geo, mat, list, isBulb) {
      if (list.length === 0) return;
      var inst = new THREE.InstancedMesh(geo, mat, list.length);
      inst.name = name;
      inst.castShadow = !isBulb;
      var dummy = new THREE.Object3D();
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        dummy.position.set(it.x, it.y, it.z);
        dummy.rotation.set(0, it.rotY || 0, 0);
        if (it.sc) dummy.scale.set(it.sc, it.sc * 1.25, it.sc);
        else dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      lightGroup.add(inst);
    }

    buildMatrixInst('streetlight_poles', new THREE.CylinderGeometry(0.08, 0.12, 6.2, 7), poleMat, poles, false);
    buildMatrixInst('streetlight_arms', new THREE.BoxGeometry(0.10, 0.10, 1.35), poleMat, arms, false);
    buildMatrixInst('streetlight_bulbs', new THREE.BoxGeometry(0.42, 0.14, 0.68), bulbMat, bulbs, true);
    buildMatrixInst('street_red_lanterns', new THREE.SphereGeometry(1.0, 8, 6), redLanternMat, lanterns, true);

    // 关键夜景点光源（华灯初上模式启用，保持高效数量）
    var accentSpots = [
      [ -420, 7.5, -345, 0xffaa50, 72 ], // 解放路西段
      [ -140, 7.5, -315, 0xffaa50, 72 ], // 打铁街口
      [   10, 7.5,  -80, 0xff8844, 65 ], // 南门大街
      [  380, 6.5,  270, 0xffa855, 78 ], // 云湖常月亭
      [  500, 7.5,  550, 0xffcf88, 90 ], // 棉湖大道中段
      [  825, 9.0,  480, 0xffcf88, 95 ], // 人民广场
      [ -680, 8.0, -400, 0xffaa55, 70 ], // 沿江老码头
      [ -430, 8.5,  410, 0xffcf88, 80 ]  // 镇政府迎宾路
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

    var fog = new THREE.FogExp2(0xdfd0bc, 0.00024);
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

    // 三时段气象光影真值表（与 terrain-water.js 水面 uSunDir 严密同步）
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
        fogDensity: 0.00022,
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
        fogDensity: 0.00017,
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
        fogDensity: 0.00030,
        exposure: 1.14
      }
    };

    var currentTod = null;
    var activeSunDir = TOD_CONFIGS.afternoon.sunDir.clone();

    // 纹素对齐计算复用临时向量，避免每帧 GC
    var _up = new THREE.Vector3(0, 1, 0);
    var _lightRight = new THREE.Vector3();
    var _lightUp = new THREE.Vector3();
    var _focusVec = new THREE.Vector3();

    function snapShadowToFocus(fx, fz) {
      // 1100m 正交视域 / 2048px
      var texelSize = 1100.0 / 2048.0;
      _lightRight.crossVectors(_up, activeSunDir).normalize();
      _lightUp.crossVectors(activeSunDir, _lightRight).normalize();

      _focusVec.set(fx, 0, fz);
      var uCoord = Math.round(_focusVec.dot(_lightRight) / texelSize) * texelSize;
      var vCoord = Math.round(_focusVec.dot(_lightUp) / texelSize) * texelSize;

      // 从光空间偏移重建贴近原点的水平投影锚点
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
    snapShadowToFocus(120, 40);

    function update(time, dt, state) {
      var tod = state && state.timeOfDay ? state.timeOfDay : 'afternoon';
      if (tod !== currentTod) {
        applyTimeOfDay(tod, state && state.renderer);
      }
      var fx = state && state.shadowFocus ? state.shadowFocus[0] : 120;
      var fz = state && state.shadowFocus ? state.shadowFocus[2] : 40;
      snapShadowToFocus(fx, fz);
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
