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

  // 合并多个 BufferGeometry（仅 position + normal，无 color 属性，严格适配 r147 vertexColors: false）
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

  function buildTreeGeometries(THREE) {
    // 1) 树干（底端 y=0, 顶端 y=1，5棱无盖圆台 = 10 tris）
    var trunk = new THREE.CylinderGeometry(0.18, 0.36, 1.0, 5, 1, true);
    trunk.translate(0, 0.5, 0);

    // 2) 榕树宽冠（3簇低面数二十面体扁伞形 = 60 tris）
    var b1 = new THREE.IcosahedronGeometry(0.76, 0);
    b1.scale(1.24, 0.62, 1.18);
    b1.translate(0, 0.24, 0);
    var b2 = new THREE.IcosahedronGeometry(0.56, 0);
    b2.scale(1.06, 0.54, 1.02);
    b2.translate(-0.46, 0.08, 0.22);
    var b3 = new THREE.IcosahedronGeometry(0.55, 0);
    b3.scale(1.04, 0.54, 1.02);
    b3.translate(0.44, 0.10, -0.22);
    var banyanCrown = mergePartGeometries(THREE, [b1, b2, b3]);

    // 3) 垂柳柔垂冠（低面数球体+无底圆锥 = 42 tris）
    var w1 = new THREE.SphereGeometry(0.76, 6, 4);
    w1.scale(0.88, 1.15, 0.88);
    w1.translate(0, 0.1, 0);
    var w2 = new THREE.ConeGeometry(0.82, 1.15, 6, 1, true);
    w2.translate(0, -0.18, 0);
    var willowCrown = mergePartGeometries(THREE, [w1, w2]);

    // 4) 花树/竹林/林木簇冠（低面数二十面体 = 20 tris，远山大面积实例化不卡顿）
    var clusterCrown = new THREE.IcosahedronGeometry(0.82, 0);
    clusterCrown.scale(1.12, 0.94, 1.06);
    clusterCrown.translate(0, 0.18, 0);

    // 5) 灌木球（20 tris）
    var shrub = new THREE.IcosahedronGeometry(0.62, 0);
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
      registerTree(x, z);
      return true;
    }

    var banyanCols = [0x2d5e2e, 0x346a34, 0x265228, 0x3c7138];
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
        if (roll < 0.48) {
          addTree('willow', lx, lz, 2.8 * sc2, 0.7 * sc2, 3.2 * sc2, 3.8 * sc2, willowCols[Math.floor(rand() * willowCols.length)], 0x5c4734, 0.65);
        } else if (roll < 0.78) {
          addTree('banyan', lx, lz, 3.0 * sc2, 0.9 * sc2, 4.3 * sc2, 3.4 * sc2, banyanCols[Math.floor(rand() * banyanCols.length)], 0x584333, 0.65);
        } else {
          addTree('cluster', lx, lz, 3.6 * sc2, 0.75 * sc2, 3.4 * sc2, 3.2 * sc2, kapokCols[Math.floor(rand() * kapokCols.length)], 0x624d3b, 0.65);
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
          if (Geo.isOccupied(jx, jz, 1.4, { allowLanduseTypes: ['park'] })) continue;
          if (tooClose(jx, jz, 11)) continue;
          var pr = rand();
          if (pr < 0.45) {
            addTree('banyan', jx, jz, 2.9, 0.8, 3.8, 3.1, banyanCols[Math.floor(rand() * banyanCols.length)], 0x584333, 0.65);
          } else if (pr < 0.78) {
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

    // 4. 棉湖大道 (mianhu_ave & mianhu_ave_e) 中央绿化带（黄花风铃木/紫荆）与两侧人行道行道树
    var aveIds = ['mianhu_ave', 'mianhu_ave_e'];
    for (var ai = 0; ai < aveIds.length; ai++) {
      var ave = Geo.getRoadById(aveIds[ai]);
      if (!ave) continue;
      var aPts = ave.points;
      for (var asi = 0; asi < aPts.length - 1; asi++) {
        var pax = aPts[asi][0], paz = aPts[asi][1];
        var pbx = aPts[asi + 1][0], pbz = aPts[asi + 1][1];
        var alen = Math.hypot(pbx - pax, pbz - paz);
        if (alen < 20) continue;
        var aux = (pbx - pax) / alen, auz = (pbz - paz) / alen;
        var anx = -auz, anz = aux;

        // 中央绿化带花树与灌木
        for (var md = 18; md <= alen - 18; md += 18) {
          var mx = pax + aux * md;
          var mz = paz + auz * md;
          if (distToRoadExclude(mx, mz, ave.id) < 8) continue;
          if (isInWaterUnsafe(mx, mz)) continue;
          var mgy = Geo.getGroundHeight(mx, mz) + 0.12;
          var isYellow = (Math.floor(md / 18) + asi) % 2 === 0;
          var fCol = isYellow
            ? trumpetCols[Math.floor(rand() * trumpetCols.length)]
            : bauhiniaCols[Math.floor(rand() * bauhiniaCols.length)];
          trunks.push({ x: mx, y: mgy, z: mz, sx: 0.42, sy: 2.3, sz: 0.42, rotY: rand() * 6, color: 0x5c4736 });
          clusters.push({ x: mx, y: mgy + 2.2, z: mz, sx: 2.2, sy: 2.0, sz: 2.2, rotY: rand() * 6, color: fCol });
          registerTree(mx, mz);
          if (md + 9 <= alen - 18) {
            var sx = pax + aux * (md + 9);
            var sz = paz + auz * (md + 9);
            var sgy = Geo.getGroundHeight(sx, sz) + 0.25;
            shrubs.push({ x: sx, y: sgy, z: sz, sx: 1.0, sy: 0.8, sz: 1.0, rotY: rand() * 6, color: 0x3b7635 });
          }
        }

        // 两侧人行道行道树
        for (var sd = 20; sd <= alen - 20; sd += 24) {
          var srx = pax + aux * sd;
          var srz = paz + auz * sd;
          for (var sSide = -1; sSide <= 1; sSide += 2) {
            var stx = srx + anx * sSide * 15.2;
            var stz = srz + anz * sSide * 15.2;
            if (isInWaterUnsafe(stx, stz)) continue;
            if (Geo.isOccupied(stx, stz, 1.1, { allowShoulder: true })) continue;
            if (distToRoadExclude(stx, stz, ave.id) < 4.5) continue;
            if (tooClose(stx, stz, 10)) continue;
            var useBauhinia = (Math.floor(sd / 24) + (sSide > 0 ? 1 : 0)) % 3 === 0;
            var colChoice = useBauhinia
              ? bauhiniaCols[Math.floor(rand() * bauhiniaCols.length)]
              : (rand() > 0.45 ? banyanCols[Math.floor(rand() * banyanCols.length)] : trumpetCols[Math.floor(rand() * trumpetCols.length)]);
            addTree(useBauhinia ? 'cluster' : 'banyan', stx, stz, 2.7, 0.65, 3.0, 2.6, colChoice, 0x5c4736, 0.8);
          }
        }
      }
    }

    // 5. 道江西路、兴华路、迎宾路等主干道行道树（紫荆/黄花风铃木/榕树）
    var civicRoads = ['daojiang_w', 'daojiang_mid', 'daojiang_e', 'yingbin', 'xinghua'];
    for (var cr = 0; cr < civicRoads.length; cr++) {
      var cRoad = Geo.getRoadById(civicRoads[cr]);
      if (!cRoad) continue;
      var rPts = cRoad.points;
      for (var rs = 0; rs < rPts.length - 1; rs++) {
        var rax = rPts[rs][0], raz = rPts[rs][1];
        var rbx = rPts[rs + 1][0], rbz = rPts[rs + 1][1];
        var rlen = Math.hypot(rbx - rax, rbz - raz);
        if (rlen < 24) continue;
        var rux = (rbx - rax) / rlen, ruz = (rbz - raz) / rlen;
        var rnx = -ruz, rnz = rux;
        var offDist = cRoad.width * 0.5 + 2.0;
        for (var rd = 20; rd <= rlen - 20; rd += 28) {
          var rrx = rax + rux * rd;
          var rrz = raz + ruz * rd;
          for (var rSide = -1; rSide <= 1; rSide += 2) {
            var rtx = rrx + rnx * rSide * offDist;
            var rtz = rrz + rnz * rSide * offDist;
            if (isInWaterUnsafe(rtx, rtz)) continue;
            if (Geo.isOccupied(rtx, rtz, 1.1, { allowShoulder: true, allowLanduseTypes: ['park'] })) continue;
            if (distToRoadExclude(rtx, rtz, cRoad.id) < 4.5) continue;
            if (tooClose(rtx, rtz, 11)) continue;
            var fRoll = rand();
            if (fRoll < 0.25) {
              addTree('cluster', rtx, rtz, 2.5, 0.52, 2.5, 2.3, bauhiniaCols[Math.floor(rand() * bauhiniaCols.length)], 0x5c4736, 0.75);
            } else if (fRoll < 0.45) {
              addTree('cluster', rtx, rtz, 2.5, 0.52, 2.5, 2.3, trumpetCols[Math.floor(rand() * trumpetCols.length)], 0x5c4736, 0.75);
            } else {
              addTree('banyan', rtx, rtz, 2.6, 0.6, 2.9, 2.4, banyanCols[Math.floor(rand() * banyanCols.length)], 0x5c4736, 0.75);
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
    emitInstanced('veg_banyan_crowns', geos.banyanCrown, foliageMat, banyans, true);
    emitInstanced('veg_willow_crowns', geos.willowCrown, foliageMat, willows, true);
    emitInstanced('veg_cluster_crowns', geos.clusterCrown, foliageMat, clusters, false);
    emitInstanced('veg_shrubs', geos.shrub, foliageMat, shrubs, false);

    group.add(vegGroup);
  }

  function buildStreetLightsAndLanterns(THREE, Geo, group, nightEmitters) {
    var lightGroup = new THREE.Group();
    lightGroup.name = 'streetlights_and_lanterns';

    var poleMat = new THREE.MeshStandardMaterial({
      color: 0x4b5560,
      roughness: 0.45,
      metalness: 0.65,
      vertexColors: false
    });
    var bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff0cc,
      emissive: new THREE.Color(0xffbd59),
      emissiveIntensity: 0.05,
      roughness: 0.25,
      vertexColors: false
    });
    var redLanternMat = new THREE.MeshStandardMaterial({
      color: 0xd93025,
      emissive: new THREE.Color(0xff5226),
      emissiveIntensity: 0.15,
      roughness: 0.38,
      vertexColors: false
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
        var ab = r._aabb;
        if (ab && (x < ab[0] || x > ab[2] || z < ab[1] || z > ab[3])) continue;
        var d = Geo.closestOnPolyline(x, z, r.points).dist - r.width * 0.5;
        if (d < best) best = d;
      }
      return best;
    }

    var lampRoadIds = ['yanjiang', 'mianhu_ave', 'mianhu_ave_e', 'daojiang_w', 'daojiang_mid', 'daojiang_e', 'yingbin', 'xinghua', 'jingmian'];
    for (var ri = 0; ri < lampRoadIds.length; ri++) {
      var road = Geo.getRoadById(lampRoadIds[ri]);
      if (!road) continue;
      var pts = road.points;
      var isAve = road.hasMedian;
      var stepDist = isAve ? 44 : 48;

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
            var off = road.width * 0.5 + 1.15;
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

    // 解放路与南门大街沿街灯笼点缀
    var lanternRoads = ['jiefang', 'nanmen'];
    for (var lri = 0; lri < lanternRoads.length; lri++) {
      var lRoad = Geo.getRoadById(lanternRoads[lri]);
      if (!lRoad) continue;
      var lPts = lRoad.points;
      for (var ns = 0; ns < lPts.length - 1; ns++) {
        var nax = lPts[ns][0], naz = lPts[ns][1];
        var nbx = lPts[ns + 1][0], nbz = lPts[ns + 1][1];
        var nLen = Math.hypot(nbx - nax, nbz - naz);
        if (nLen < 16) continue;
        var nux = (nbx - nax) / nLen, nuz = (nbz - naz) / nLen;
        var nnx = -nuz, nnz = nux;
        var offD = lRoad.width * 0.5 + 0.6;
        for (var nd = 12; nd <= nLen - 12; nd += 20) {
          var nrx = nax + nux * nd;
          var nrz = naz + nuz * nd;
          for (var nSide = -1; nSide <= 1; nSide += 2) {
            var nlx = nrx + nnx * nSide * offD;
            var nlz = nrz + nnz * nSide * offD;
            var ngy = Geo.getGroundHeight(nlx, nlz);
            lanterns.push({ x: nlx, y: ngy + 3.6, z: nlz, sc: 0.30 });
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

    buildMatrixInst('streetlight_poles', new THREE.CylinderGeometry(0.08, 0.12, 6.2, 5, 1, true), poleMat, poles, false);
    buildMatrixInst('streetlight_arms', new THREE.BoxGeometry(0.10, 0.10, 1.35), poleMat, arms, false);
    buildMatrixInst('streetlight_bulbs', new THREE.BoxGeometry(0.42, 0.14, 0.68), bulbMat, bulbs, true);
    buildMatrixInst('street_red_lanterns', new THREE.IcosahedronGeometry(1.0, 0), redLanternMat, lanterns, true);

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

    var _up = new THREE.Vector3(0, 1, 0);
    var _lightRight = new THREE.Vector3();
    var _lightUp = new THREE.Vector3();
    var _focusVec = new THREE.Vector3();

    function snapShadowToFocus(fx, fz) {
      var texelSize = 1100.0 / 2048.0;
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
    snapShadowToFocus(320, 120);

    function update(time, dt, state) {
      var tod = state && state.timeOfDay ? state.timeOfDay : 'afternoon';
      if (tod !== currentTod) {
        applyTimeOfDay(tod, state && state.renderer);
      }
      var fx = state && state.shadowFocus ? state.shadowFocus[0] : 320;
      var fz = state && state.shadowFocus ? state.shadowFocus[2] : 120;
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
