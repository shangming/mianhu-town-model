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

  function sampleFootprintGround(Geo, cx, cz, hw, hd, rotY) {
    var c = Math.cos(rotY || 0);
    var s = Math.sin(rotY || 0);
    var pts = [
      [0, 0],
      [-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]
    ];
    var minY = Infinity;
    var maxY = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var wx = cx + pts[i][0] * c + pts[i][1] * s;
      var wz = cz - pts[i][0] * s + pts[i][1] * c;
      var gy = Geo.getGroundHeight(wx, wz);
      if (gy < minY) minY = gy;
      if (gy > maxY) maxY = gy;
    }
    return { minY: minY, maxY: maxY, slope: maxY - minY };
  }

  function distToOtherRoads(Geo, x, z, skipRoadId) {
    var minD = Infinity;
    var nearest = null;
    for (var i = 0; i < Geo.ROADS.length; i++) {
      var r = Geo.ROADS[i];
      if (skipRoadId && r.id === skipRoadId) continue;
      var d = Geo.closestOnPolyline(x, z, r.points).dist;
      var clear = d - r.width * 0.5;
      if (clear < minD) {
        minD = clear;
        nearest = r;
      }
    }
    return { clearDist: minD, road: nearest };
  }

  function createObbCollider(cx, cz, halfW, halfD, rotY, minY, maxY) {
    return {
      cx: cx,
      cz: cz,
      halfW: halfW,
      halfD: halfD,
      rotY: rotY,
      minY: minY,
      maxY: maxY
    };
  }

  // ---------------------------------------------------------------------------
  // 单位化程序化坡顶与山墙几何体（供 InstancedMesh 批量绘制，极低 Draw Call）
  // ---------------------------------------------------------------------------
  function createUnitPitchedRoofGeometry(THREE, overhangScaleX, overhangScaleZ) {
    // 单位宽 X ∈ [-0.5*ox, +0.5*ox], 单位深 Z ∈ [-0.5*oz, +0.5*oz], 高 Y ∈ [0, 1]
    var hx = 0.5 * (overhangScaleX || 1.06);
    var hz = 0.5 * (overhangScaleZ || 1.12);
    var segX = 4;
    var segZ = 3;
    var pos = [];
    var uvs = [];
    var idx = [];

    function roofY(u, vAbs) {
      var base = 1.0 - vAbs;
      var sag = -0.07 * Math.sin(vAbs * Math.PI);
      var lift = 0.08 * Math.pow(Math.abs(u), 2.0) * (1.0 - vAbs * 0.5);
      return base + sag + lift;
    }

    for (var side = -1; side <= 1; side += 2) {
      var baseV = pos.length / 3;
      for (var ix = 0; ix <= segX; ix++) {
        var u = (ix / segX) * 2 - 1;
        var px = u * hx;
        for (var iz = 0; iz <= segZ; iz++) {
          var vAbs = iz / segZ;
          var pz = side * vAbs * hz;
          var py = roofY(u, vAbs);
          pos.push(px, py, pz);
          uvs.push(ix / segX * 2.0, vAbs * 1.5);
        }
      }
      var stride = segZ + 1;
      for (var ix2 = 0; ix2 < segX; ix2++) {
        for (var iz2 = 0; iz2 < segZ; iz2++) {
          var a = baseV + ix2 * stride + iz2;
          var b = a + 1;
          var c = a + stride;
          var d = c + 1;
          if (side > 0) idx.push(a, b, c, b, d, c);
          else idx.push(a, c, b, b, c, d);
        }
      }
    }

    // 檐口下封边，避免薄片视角露空
    var eBase = pos.length / 3;
    var corners = [
      [-hx, 0, hz], [hx, 0, hz], [hx, -0.08, hz], [-hx, -0.08, hz],
      [-hx, 0, -hz], [hx, 0, -hz], [hx, -0.08, -hz], [-hx, -0.08, -hz]
    ];
    for (var k = 0; k < corners.length; k++) {
      pos.push(corners[k][0], corners[k][1], corners[k][2]);
      uvs.push(k % 2, 0.1);
    }
    idx.push(
      eBase + 0, eBase + 3, eBase + 1, eBase + 1, eBase + 3, eBase + 2,
      eBase + 4, eBase + 5, eBase + 7, eBase + 5, eBase + 6, eBase + 7
    );

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  function createUnitGablePrismGeometry(THREE) {
    // 单位三角山墙棱柱：X ∈ [-0.5, 0.5], Z ∈ [-0.5, 0.5], Y ∈ [0, 1]
    var shape = new THREE.Shape();
    shape.moveTo(-0.5, 0);
    shape.lineTo(0.5, 0);
    shape.lineTo(0, 1);
    shape.closePath();

    var geo = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false, steps: 1 });
    geo.translate(0, 0, -0.5);
    geo.rotateY(Math.PI * 0.5);
    geo.computeVertexNormals();
    return geo;
  }

  // ---------------------------------------------------------------------------
  // InstancedMesh 批处理收集器（严格保持 material.vertexColors = false）
  // ---------------------------------------------------------------------------
  function createInstanceBatcher(THREE) {
    var buckets = new Map();
    var dummy = new THREE.Object3D();

    function add(bucketKey, geo, mat, x, y, z, sx, sy, sz, rotY, colorHex) {
      if (!buckets.has(bucketKey)) {
        buckets.set(bucketKey, { geo: geo, mat: mat, items: [] });
      }
      buckets.get(bucketKey).items.push({
        x: x, y: y, z: z,
        sx: sx, sy: sy, sz: sz,
        rotY: rotY || 0,
        color: colorHex != null ? colorHex : null
      });
    }

    function flushTo(group, castShadow, receiveShadow) {
      var matNeedsColor = new Set();
      buckets.forEach(function (bucket) {
        for (var c = 0; c < bucket.items.length; c++) {
          if (bucket.items[c].color != null) {
            matNeedsColor.add(bucket.mat);
            break;
          }
        }
      });

      buckets.forEach(function (bucket, key) {
        var count = bucket.items.length;
        if (count === 0) return;
        // Three.js r147 约束：InstancedMesh 使用 setColorAt 时必须保持 vertexColors: false
        if (bucket.mat.vertexColors) {
          bucket.mat.vertexColors = false;
        }
        var inst = new THREE.InstancedMesh(bucket.geo, bucket.mat, count);
        inst.name = 'inst_' + key;
        inst.castShadow = castShadow !== false;
        inst.receiveShadow = receiveShadow !== false;
        var col = new THREE.Color();
        var forceColor = matNeedsColor.has(bucket.mat);
        var hasColor = false;
        for (var i = 0; i < count; i++) {
          var it = bucket.items[i];
          dummy.position.set(it.x, it.y, it.z);
          dummy.rotation.set(0, it.rotY, 0);
          dummy.scale.set(it.sx, it.sy, it.sz);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
          if (it.color != null || forceColor) {
            col.setHex(it.color != null ? it.color : 0xffffff);
            inst.setColorAt(i, col);
            hasColor = true;
          }
        }
        inst.instanceMatrix.needsUpdate = true;
        if (hasColor && inst.instanceColor) {
          inst.instanceColor.needsUpdate = true;
        }
        group.add(inst);
      });
    }

    return { add: add, flushTo: flushTo };
  }

  // ---------------------------------------------------------------------------
  // 1. D1: 解放路骑楼老街 + 打铁街 + 南门大街 + 潮汕古民居院落
  // ---------------------------------------------------------------------------
  function buildOldTownDistrict(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters) {
    var placedFrontStrips = []; // 记录沿街商业立面中心，防止内街民居重叠
    var rand = mulberry32(202601);

    function registerStrip(x, z, r) {
      placedFrontStrips.push({ x: x, z: z, r: r || 10 });
    }

    function nearStrip(x, z, minClear) {
      for (var i = 0; i < placedFrontStrips.length; i++) {
        var s = placedFrontStrips[i];
        if (Math.hypot(x - s.x, z - s.z) < s.r + minClear) return true;
      }
      return false;
    }

    // 预生成 8 组传统潮汕/南洋店招材质，按商店轮流分配
    var signNames = [
      '棉湖茶庄', '南洋百货', '老字号粿条', '顺发五金',
      '岐山药行', '潮汕功夫茶', '广记饼家', '利民布庄'
    ];
    var signMats = [];
    for (var sm = 0; sm < signNames.length; sm++) {
      var sMat = Textures.createSignMaterial(
        signNames[sm],
        sm % 2 === 0 ? 'qilou_shop' : 'qilou_red',
        { emissive: 0xffe099, emissiveIntensity: 0.08, roughness: 0.5 }
      );
      signMats.push(sMat);
      nightEmitters.emissiveMaterials.push({
        material: sMat,
        dayIntensity: 0.08,
        duskIntensity: 1.45
      });
    }

    var qilouPalette = [0xfff4e0, 0xf7e8cb, 0xede6d4, 0xf3dec6, 0xe1ebe2];
    var chaoshanPlasterPalette = [0xf5f0e6, 0xeae3d5, 0xf2ece0, 0xf7f2e8];

    // A. 解放路连续骑楼街 (R4)
    var jiefang = Geo.getRoadById('jiefang');
    if (jiefang) {
      var pts = jiefang.points;
      var stepW = 9.4;
      var shopIdx = 0;

      for (var seg = 0; seg < pts.length - 1; seg++) {
        var ax = pts[seg][0], az = pts[seg][1];
        var bx = pts[seg + 1][0], bz = pts[seg + 1][1];
        var dx = bx - ax, dz = bz - az;
        var segLen = Math.hypot(dx, dz);
        var ux = dx / segLen, uz = dz / segLen;
        // 法线（side=+1 与 side=-1）
        var nx = -uz, nz = ux;
        var roadYaw = Math.atan2(ux, uz);
        var count = Math.floor((segLen - 10) / stepW);

        for (var k = 0; k < count; k++) {
          var distAlong = 6.0 + (k + 0.5) * ((segLen - 12) / Math.max(1, count));
          var rx = ax + ux * distAlong;
          var rz = az + uz * distAlong;

          for (var side = -1; side <= 1; side += 2) {
            // 骑楼总深 10.6m：前方 3.8m 骑楼柱廊（立柱在 dist = 6.5m），后方实体店面（中心 dist = 13.5m, halfD = 3.4m）
            var arcadePillarDist = 6.6;
            var bodyDist = 13.6;
            var bodyHalfD = 3.4;
            var fullCenterDist = 11.7;

            var cx = rx + nx * side * bodyDist;
            var cz = rz + nz * side * bodyDist;
            var px = rx + nx * side * arcadePillarDist;
            var pz = rz + nz * side * arcadePillarDist;
            var fx = rx + nx * side * fullCenterDist;
            var fz = rz + nz * side * fullCenterDist;

            // 严密避让水系、地标（含礼拜堂&花果寺）及交叉道路（打铁街/南门大街/沿江路/湖西路）
            if (Geo.isOccupied(cx, cz, 3.6)) continue;
            if (Geo.isOccupied(fx, fz, 2.0)) continue;
            var otherChkFront = distToOtherRoads(Geo, px, pz, 'jiefang');
            if (otherChkFront.clearDist < 6.5) continue;
            var otherChkRear = distToOtherRoads(Geo, cx, cz, 'jiefang');
            if (otherChkRear.clearDist < 6.5) continue;

            // 面向解放路方向的旋转角（正面 +Z 朝向路中心）
            var faceDirX = -nx * side;
            var faceDirZ = -nz * side;
            var yaw = Math.atan2(faceDirX, faceDirZ);

            var bayW = 9.0;
            var fp = sampleFootprintGround(Geo, fx, fz, bayW * 0.5, 5.2, yaw);
            var topY = fp.maxY + 0.16;
            var botY = fp.minY - 0.65;
            var plinthH = topY - botY;

            var floors = rand() > 0.42 ? 3 : 2;
            var groundH = 4.0;
            var upperH = floors === 3 ? 6.8 : 3.9;
            var ridgeH = 1.9;
            var tint = qilouPalette[Math.floor(rand() * qilouPalette.length)];

            // 1) 骑楼石板地面台基（含前廊地面）
            batcher.add('qilou_plinth', geos.box, mats.stonePaving, fx, botY + plinthH * 0.5, fz, bayW, plinthH, 10.6, yaw);

            // 2) 前方两根骑楼柱廊方形立柱（撑起 3.8m 挑空走廊）
            var perpX = Math.cos(yaw), perpZ = -Math.sin(yaw);
            for (var ps = -1; ps <= 1; ps += 2) {
              var colX = px + perpX * (ps * 3.85);
              var colZ = pz + perpZ * (ps * 3.85);
              batcher.add('qilou_col', geos.box, mats.qilouFacade, colX, topY + groundH * 0.5, colZ, 0.56, groundH, 0.56, yaw, tint);
            }

            // 3) 底层内退店面实体 + 暖光橱窗店门
            batcher.add('qilou_ground', geos.box, mats.whiteWall, cx, topY + groundH * 0.5, cz, bayW - 0.15, groundH, bodyHalfD * 2, yaw, tint);
            var doorX = cx + faceDirX * (bodyHalfD + 0.06);
            var doorZ = cz + faceDirZ * (bodyHalfD + 0.06);
            batcher.add('qilou_door', geos.box, mats.darkWood, doorX, topY + 1.45, doorZ, 3.8, 2.9, 0.18, yaw);

            // 4) 二三层骑楼挑空上部立面（覆盖前廊与后店面，总深 10.4m）
            var upX = rx + nx * side * (arcadePillarDist + 5.0);
            var upZ = rz + nz * side * (arcadePillarDist + 5.0);
            batcher.add('qilou_upper', geos.box, mats.qilouFacade, upX, topY + groundH + upperH * 0.5, upZ, bayW - 0.08, upperH, 10.2, yaw, tint);

            // 5) 南洋山花女儿墙压顶（前檐）
            var paraX = px + faceDirX * 0.15;
            var paraZ = pz + faceDirZ * 0.15;
            batcher.add('qilou_parapet', geos.box, mats.whiteWall, paraX, topY + groundH + upperH + 0.55, paraZ, bayW - 0.3, 1.1, 0.38, yaw, tint);
            batcher.add('qilou_pediment', geos.box, mats.whiteWall, paraX, topY + groundH + upperH + 1.35, paraZ, 3.6, 0.85, 0.42, yaw, tint);

            // 6) 灰瓦坡顶 + 三角山墙
            var roofY = topY + groundH + upperH;
            batcher.add('qilou_roof', geos.roof, mats.greyTile, upX, roofY, upZ, bayW - 0.1, ridgeH, 9.4, yaw);
            batcher.add('qilou_gable', geos.gable, mats.whiteWall, upX, roofY, upZ, bayW - 0.3, ridgeH, 9.2, yaw, tint);

            // 7) 骑楼招牌灯箱 & 红灯笼
            var signIdx = shopIdx % signMats.length;
            var signX = px + faceDirX * 0.32;
            var signZ = pz + faceDirZ * 0.32;
            batcher.add('qilou_sign_' + signIdx, geos.box, signMats[signIdx], signX, topY + 3.45, signZ, 2.8, 0.72, 0.18, yaw);

            var lanternX = px - faceDirX * 1.1;
            var lanternZ = pz - faceDirZ * 1.1;
            batcher.add('old_lantern', geos.lantern, mats.lantern, lanternX, topY + 3.2, lanternZ, 0.28, 0.36, 0.28, 0);

            // 仅将后方实体店面加入碰撞体，骑楼下 3.8m 走廊可自由漫游！
            colliders.push(createObbCollider(cx, cz, bayW * 0.5, bodyHalfD, yaw, topY, roofY + ridgeH));
            registerStrip(fx, fz, 10.5);
            shopIdx++;
          }
        }
      }
    }

    // B. 打铁街 (R5: 窄巷前店后坊灰砖作坊)
    var datie = Geo.getRoadById('datie');
    if (datie) {
      var dPts = datie.points;
      var dStep = 7.4;
      for (var dSeg = 0; dSeg < dPts.length - 1; dSeg++) {
        var dax = dPts[dSeg][0], daz = dPts[dSeg][1];
        var dbx = dPts[dSeg + 1][0], dbz = dPts[dSeg + 1][1];
        var ddx = dbx - dax, ddz = dbz - daz;
        var dLen = Math.hypot(ddx, ddz);
        var dux = ddx / dLen, duz = ddz / dLen;
        var dnx = -duz, dnz = dux;
        var dCount = Math.floor((dLen - 8) / dStep);

        for (var dk = 0; dk < dCount; dk++) {
          var along = 5.0 + (dk + 0.5) * ((dLen - 10) / Math.max(1, dCount));
          var drx = dax + dux * along;
          var drz = daz + duz * along;

          for (var dSide = -1; dSide <= 1; dSide += 2) {
            var offset = 9.2;
            var wsX = drx + dnx * dSide * offset;
            var wsZ = drz + dnz * dSide * offset;
            if (Geo.isOccupied(wsX, wsZ, 2.8)) continue;
            if (distToOtherRoads(Geo, wsX, wsZ, 'datie').clearDist < 5.5) continue;
            if (nearStrip(wsX, wsZ, 4.5)) continue;

            var dFaceX = -dnx * dSide;
            var dFaceZ = -dnz * dSide;
            var dYaw = Math.atan2(dFaceX, dFaceZ);
            var dfp = sampleFootprintGround(Geo, wsX, wsZ, 3.2, 2.6, dYaw);
            var dTopY = dfp.maxY + 0.14;
            var dBotY = dfp.minY - 0.65;
            var wallH = 3.5 + rand() * 0.7;
            var rH = 1.5;

            batcher.add('datie_plinth', geos.box, mats.stonePaving, wsX, dBotY + (dTopY - dBotY) * 0.5, wsZ, 6.4, dTopY - dBotY, 5.4, dYaw);
            batcher.add('datie_wall', geos.box, mats.greyBrick, wsX, dTopY + wallH * 0.5, wsZ, 6.2, wallH, 5.2, dYaw);
            batcher.add('datie_roof', geos.roof, mats.greyTile, wsX, dTopY + wallH, wsZ, 6.2, rH, 5.2, dYaw);
            batcher.add('datie_gable', geos.gable, mats.greyBrick, wsX, dTopY + wallH, wsZ, 6.0, rH, 5.0, dYaw);

            var lPosX = wsX + dFaceX * 3.0;
            var lPosZ = wsZ + dFaceZ * 3.0;
            batcher.add('old_lantern', geos.lantern, mats.lantern, lPosX, dTopY + 2.8, lPosZ, 0.25, 0.32, 0.25, 0);

            colliders.push(createObbCollider(wsX, wsZ, 3.1, 2.6, dYaw, dTopY, dTopY + wallH + rH));
            registerStrip(wsX, wsZ, 6.0);
          }
        }
      }
    }

    // C. 南门大街 (R6: 传统潮汕红灯笼沿街铺面)
    var nanmen = Geo.getRoadById('nanmen');
    if (nanmen) {
      var nPts = nanmen.points;
      var nStep = 8.8;
      for (var nSeg = 0; nSeg < nPts.length - 1; nSeg++) {
        var nax = nPts[nSeg][0], naz = nPts[nSeg][1];
        var nbx = nPts[nSeg + 1][0], nbz = nPts[nSeg + 1][1];
        var ndx = nbx - nax, ndz = nbz - naz;
        var nLen = Math.hypot(ndx, ndz);
        var nux = ndx / nLen, nuz = ndz / nLen;
        var nnx = -nuz, nnz = nux;
        var nCount = Math.floor((nLen - 16) / nStep);

        for (var nk = 0; nk < nCount; nk++) {
          var nAlong = 8.0 + (nk + 0.5) * ((nLen - 16) / Math.max(1, nCount));
          var nrx = nax + nux * nAlong;
          var nrz = naz + nuz * nAlong;

          for (var nSide = -1; nSide <= 1; nSide += 2) {
            var nsX = nrx + nnx * nSide * 12.6;
            var nsZ = nrz + nnz * nSide * 12.6;
            if (Geo.isOccupied(nsX, nsZ, 3.8)) continue;
            if (distToOtherRoads(Geo, nsX, nsZ, 'nanmen').clearDist < 6.5) continue;
            if (nearStrip(nsX, nsZ, 5.5)) continue;

            var nFaceX = -nnx * nSide;
            var nFaceZ = -nnz * nSide;
            var nYaw = Math.atan2(nFaceX, nFaceZ);
            var nfp = sampleFootprintGround(Geo, nsX, nsZ, 4.0, 3.6, nYaw);
            var nTopY = nfp.maxY + 0.14;
            var nBotY = nfp.minY - 0.65;
            var nWallH = rand() > 0.45 ? 5.8 : 4.2;
            var nRH = 1.9;
            var nWallTint = chaoshanPlasterPalette[Math.floor(rand() * chaoshanPlasterPalette.length)];

            batcher.add('nanmen_plinth', geos.box, mats.stonePaving, nsX, nBotY + (nTopY - nBotY) * 0.5, nsZ, 8.2, nTopY - nBotY, 7.2, nYaw);
            batcher.add('nanmen_wall', geos.box, mats.whiteWall, nsX, nTopY + nWallH * 0.5, nsZ, 8.0, nWallH, 7.0, nYaw, nWallTint);
            batcher.add('nanmen_door', geos.box, mats.darkWood, nsX + nFaceX * 3.55, nTopY + 1.5, nsZ + nFaceZ * 3.55, 3.4, 3.0, 0.2, nYaw);
            batcher.add('nanmen_roof', geos.roof, mats.greyTile, nsX, nTopY + nWallH, nsZ, 8.0, nRH, 7.0, nYaw);
            batcher.add('nanmen_gable', geos.gable, mats.whiteWall, nsX, nTopY + nWallH, nsZ, 7.8, nRH, 6.8, nYaw, nWallTint);
            batcher.add('old_lantern', geos.lantern, mats.lantern, nsX + nFaceX * 3.95, nTopY + 3.2, nsZ + nFaceZ * 3.95, 0.28, 0.36, 0.28, 0);

            colliders.push(createObbCollider(nsX, nsZ, 4.0, 3.5, nYaw, nTopY, nTopY + nWallH + nRH));
            registerStrip(nsX, nsZ, 7.0);
          }
        }
      }
    }

    // D. 南门里 & 方围片区潮汕传统院落民居（下山虎 / 四点金）
    var gridStepX = 25.0;
    var gridStepZ = 24.0;
    for (var gx = -640; gx <= 235; gx += gridStepX) {
      for (var gz = -515; gz <= 230; gz += gridStepZ) {
        if (rand() < 0.14) continue;
        var cx = gx + (rand() - 0.5) * 3.8;
        var cz = gz + (rand() - 0.5) * 3.4;

        // 严守：不可占用水体、路网、地标或沿街骑楼/店铺走廊
        if (Geo.isOccupied(cx, cz, 10.6)) continue;
        if (nearStrip(cx, cz, 9.5)) continue;

        var gfp = sampleFootprintGround(Geo, cx, cz, 8.5, 7.5, 0);
        if (gfp.maxY > 3.2 || gfp.slope > 1.2) continue;

        // 朝向（大致坐北朝南或微随地形偏向）
        var yaw = (Math.floor(rand() * 4) === 0) ? Math.PI * 0.5 : 0;
        var topY = gfp.maxY + 0.12;
        var botY = gfp.minY - 0.65;
        var baseH = topY - botY;

        var w = 16.2;
        var d = 14.2;
        var isSiDianJin = rand() > 0.48;
        var mainWallH = isSiDianJin ? 4.4 : 3.9;
        var mainRidgeH = 1.9;
        var houseTint = chaoshanPlasterPalette[Math.floor(rand() * chaoshanPlasterPalette.length)];
        var cosY = Math.cos(yaw), sinY = Math.sin(yaw);

        function toWorld(lx, lz) {
          return [cx + lx * cosY + lz * sinY, cz - lx * sinY + lz * cosY];
        }

        // 1) 院落石板地坪基座
        batcher.add('courtyard_pad', geos.box, mats.stonePaving, cx, botY + baseH * 0.5, cz, w, baseH, d, yaw);

        // 2) 后座正厅（高大硬山顶 + 嵌瓷正脊）
        var pMain = toWorld(0, -4.4);
        batcher.add('house_wall', geos.box, mats.whiteWall, pMain[0], topY + mainWallH * 0.5, pMain[1], w - 0.4, mainWallH, 5.2, yaw, houseTint);
        batcher.add('house_roof', geos.roof, mats.greyTile, pMain[0], topY + mainWallH, pMain[1], w - 0.4, mainRidgeH, 5.2, yaw);
        batcher.add('house_gable', geos.gable, mats.whiteWall, pMain[0], topY + mainWallH, pMain[1], w - 0.6, mainRidgeH, 5.0, yaw, houseTint);
        if (isSiDianJin) {
          batcher.add('house_qianci', geos.box, mats.qianci, pMain[0], topY + mainWallH + mainRidgeH + 0.1, pMain[1], w, 0.24, 0.3, yaw);
        }

        // 3) 两侧厢房（南北向，旋转 yaw + PI/2）
        var wingWallH = 3.4;
        var wingRidgeH = 1.35;
        for (var ws = -1; ws <= 1; ws += 2) {
          var pWing = toWorld(ws * 6.0, 2.2);
          batcher.add('house_wall', geos.box, mats.whiteWall, pWing[0], topY + wingWallH * 0.5, pWing[1], 8.2, wingWallH, 3.6, yaw + Math.PI * 0.5, houseTint);
          batcher.add('house_roof', geos.roof, mats.greyTile, pWing[0], topY + wingWallH, pWing[1], 8.2, wingRidgeH, 3.6, yaw + Math.PI * 0.5);
          batcher.add('house_gable', geos.gable, mats.whiteWall, pWing[0], topY + wingWallH, pWing[1], 8.0, wingRidgeH, 3.4, yaw + Math.PI * 0.5, houseTint);
        }

        // 4) 前厅/门楼围墙
        if (isSiDianJin) {
          var pFront = toWorld(0, 5.3);
          batcher.add('house_wall', geos.box, mats.whiteWall, pFront[0], topY + 1.8, pFront[1], 8.4, 3.6, 3.2, yaw, houseTint);
          batcher.add('house_roof', geos.roof, mats.greyTile, pFront[0], topY + 3.6, pFront[1], 8.4, 1.4, 3.2, yaw);
          batcher.add('house_gable', geos.gable, mats.whiteWall, pFront[0], topY + 3.6, pFront[1], 8.2, 1.4, 3.0, yaw, houseTint);
        } else {
          var pGateWall = toWorld(0, 6.8);
          batcher.add('house_wall', geos.box, mats.whiteWall, pGateWall[0], topY + 1.5, pGateWall[1], 8.6, 3.0, 0.4, yaw, houseTint);
        }

        colliders.push(createObbCollider(pMain[0], pMain[1], w * 0.48, 2.6, yaw, topY, topY + mainWallH + mainRidgeH));
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2. D2: 棉湖新城现代商住区（6–18层高层住宅与商住楼群）
  // ---------------------------------------------------------------------------
  function buildNewTownDistrict(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters) {
    var rand = mulberry32(202602);
    var placedTowers = [];

    function tooCloseToTower(x, z, minD) {
      for (var i = 0; i < placedTowers.length; i++) {
        if (Math.hypot(x - placedTowers[i].x, z - placedTowers[i].z) < minD) return true;
      }
      return false;
    }

    // 三个现代建城区扫描：南部核心新城 + 兴华/道江东片区 + 镇政府周边迎宾新片区
    var zones = [
      { xMin: -490, xMax: 1440, zMin: 425,  zMax: 1280, stepX: 52, stepZ: 48, highChance: 0.72 },
      { xMin: 640,  xMax: 1400, zMin: -170, zMax: 410,  stepX: 48, stepZ: 46, highChance: 0.45 },
      { xMin: -550, xMax: -45,  zMin: 80,   zMax: 415,  stepX: 48, stepZ: 46, highChance: 0.35 }
    ];

    // 三个层级 RepeatY 的现代立面（让窗格比例与实际楼层数一致）
    var facadeSets = {
      low: {
        warm: Textures.getMaterial('modern_facade_warm', { repeatX: 2, repeatY: 1.5, roughness: 0.74 }),
        grey: Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 1.5, roughness: 0.76 }),
        glass: Textures.getMaterial('glass_curtain', { repeatX: 2, repeatY: 1.5, roughness: 0.25, metalness: 0.35 })
      },
      mid: {
        warm: Textures.getMaterial('modern_facade_warm', { repeatX: 2, repeatY: 2.5, roughness: 0.74 }),
        grey: Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 2.5, roughness: 0.76 }),
        glass: Textures.getMaterial('glass_curtain', { repeatX: 2, repeatY: 2.5, roughness: 0.25, metalness: 0.35 })
      },
      high: {
        warm: Textures.getMaterial('modern_facade_warm', { repeatX: 2, repeatY: 4.0, roughness: 0.74 }),
        grey: Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 4.0, roughness: 0.76 }),
        glass: Textures.getMaterial('glass_curtain', { repeatX: 2, repeatY: 4.0, roughness: 0.25, metalness: 0.35 })
      }
    };

    var tiers = ['low', 'mid', 'high'];
    for (var ti = 0; ti < tiers.length; ti++) {
      var fs = facadeSets[tiers[ti]];
      nightEmitters.emissiveMaterials.push(
        { material: fs.warm, dayIntensity: 0.0, duskIntensity: 1.45 },
        { material: fs.grey, dayIntensity: 0.0, duskIntensity: 1.45 },
        { material: fs.glass, dayIntensity: 0.0, duskIntensity: 1.35 }
      );
    }

    var podiumColors = [0xd6d2ca, 0xcac6be, 0xdfe2e5, 0xd4c9b8];

    for (var zIdx = 0; zIdx < zones.length; zIdx++) {
      var zn = zones[zIdx];
      for (var gx = zn.xMin; gx <= zn.xMax; gx += zn.stepX) {
        for (var gz = zn.zMin; gz <= zn.zMax; gz += zn.stepZ) {
          // 适当留出小区绿地/口袋空地，避免填满成铁板一块
          if (rand() < 0.32) continue;

          var cx = gx + (rand() - 0.5) * 7.5;
          var cz = gz + (rand() - 0.5) * 7.5;
          if (Geo.isOccupied(cx, cz, 14.5)) continue;
          if (tooCloseToTower(cx, cz, 30.0)) continue;

          var w = 18.0 + rand() * 8.0;
          var d = 14.5 + rand() * 5.0;
          var yaw = rand() > 0.75 ? Math.PI * 0.5 : 0;
          var fp = sampleFootprintGround(Geo, cx, cz, w * 0.5 + 1.5, d * 0.5 + 1.5, yaw);
          if (fp.maxY > 4.2 || fp.slope > 1.5) continue;

          var topY = fp.maxY + 0.16;
          var botY = fp.minY - 0.65;

          var isHigh = rand() < zn.highChance;
          var stories = isHigh
            ? (11 + Math.floor(rand() * 8)) // 11-18 层
            : (6 + Math.floor(rand() * 4));  // 6-9 层
          var tierKey = stories >= 14 ? 'high' : (stories >= 10 ? 'mid' : 'low');
          var towerH = stories * 3.0;

          var styleRoll = rand();
          var styleKey = styleRoll < 0.52 ? 'warm' : (styleRoll < 0.88 ? 'grey' : 'glass');
          var towerMat = facadeSets[tierKey][styleKey];
          var podColor = podiumColors[Math.floor(rand() * podiumColors.length)];

          // 1) 底层商业裙楼 / 入户基座（深入 minY - 0.65）
          var podH = (stories >= 10 && rand() > 0.4) ? 4.2 : 1.4;
          var totalPodH = (topY + podH) - botY;
          batcher.add('mod_podium', geos.box, mats.granite, cx, botY + totalPodH * 0.5, cz, w + 2.4, totalPodH, d + 2.4, yaw, podColor);

          // 2) 主体塔楼
          var shaftBaseY = topY + podH;
          batcher.add('mod_tower_' + tierKey + '_' + styleKey, geos.box, towerMat, cx, shaftBaseY + towerH * 0.5, cz, w, towerH, d, yaw);

          // 3) 阳台挑板水平线条与顶层女儿墙冠檐
          var crownY = shaftBaseY + towerH;
          batcher.add('mod_crown', geos.box, mats.granite, cx, crownY + 0.45, cz, w + 0.9, 0.9, d + 0.9, yaw, podColor);

          // 阳台水平挑出板（每 4 层一道，增强现代高层体块感）
          for (var bH = 6.0; bH < towerH - 2.0; bH += 9.0) {
            batcher.add('mod_balcony', geos.box, mats.granite, cx, shaftBaseY + bH, cz, w + 0.65, 0.28, d + 0.65, yaw, 0xe8e6e0);
          }

          // 4) 屋顶电梯机房与水箱间
          var pentH = 2.4 + rand() * 1.4;
          batcher.add('mod_pent', geos.box, mats.whiteWall, cx, crownY + 0.9 + pentH * 0.5, cz, w * 0.42, pentH, d * 0.45, yaw, podColor);

          colliders.push(createObbCollider(cx, cz, w * 0.5 + 1.2, d * 0.5 + 1.2, yaw, topY, crownY + pentH));
          placedTowers.push({ x: cx, z: cz });
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3. P2: 外围过渡区（江北凤江/东园村落、鲤鱼沟农村、S237/S238 厂房大棚与农田拼块）
  // ---------------------------------------------------------------------------
  function buildPeripheryDistrict(THREE, Geo, Textures, batcher, geos, mats, colliders, group) {
    var rand = mulberry32(202603);
    var placedOutskirts = [];

    function canPlaceOutskirt(x, z, r) {
      if (Geo.isOccupied(x, z, r)) return false;
      for (var i = 0; i < placedOutskirts.length; i++) {
        if (Math.hypot(x - placedOutskirts[i].x, z - placedOutskirts[i].z) < placedOutskirts[i].r + r) {
          return false;
        }
      }
      return true;
    }

    // A. 外围农田拼块（顺应地面高度采样生成 2x2 细分贴地农田块，杜绝悬空或闪烁）
    var farmPos = [];
    var farmNorm = [];
    var farmUv = [];
    var farmIdx = [];

    function addTerrainConformingPatch(cx, cz, sizeX, sizeZ, yLift) {
      var segs = 2;
      var stride = segs + 1;
      var base = farmPos.length / 3;
      for (var iz = 0; iz <= segs; iz++) {
        var vz = iz / segs;
        var pz = cz + (vz - 0.5) * sizeZ;
        for (var ix = 0; ix <= segs; ix++) {
          var ux = ix / segs;
          var px = cx + (ux - 0.5) * sizeX;
          var py = Geo.getGroundHeight(px, pz) + (yLift || 0.08);
          farmPos.push(px, py, pz);
          farmNorm.push(0, 1, 0);
          farmUv.push(ux * 1.5, vz * 1.5);
        }
      }
      for (var gz = 0; gz < segs; gz++) {
        for (var gx = 0; gx < segs; gx++) {
          var a = base + gz * stride + gx;
          var b = a + 1;
          var c = a + stride;
          var d = c + 1;
          farmIdx.push(a, c, b, b, c, d);
        }
      }
    }

    var farmZones = [
      { xMin: -2100, xMax: 1600, zMin: -2100, zMax: -700 }, // 榕江南河北岸凤江/东园农田 + 鲤鱼沟周边
      { xMin: 1200,  xMax: 2150, zMin: -650,  zMax: 1250 }, // 东郊农田
      { xMin: -2100, xMax: -700, zMin: 100,   zMax: 1550 }, // 西南郊农田
      { xMin: -650,  xMax: 1450, zMin: 1320,  zMax: 2050 }  // 南郊农田
    ];

    for (var fz = 0; fz < farmZones.length; fz++) {
      var fzn = farmZones[fz];
      for (var fx = fzn.xMin; fx <= fzn.xMax; fx += 96) {
        for (var fzCoord = fzn.zMin; fzCoord <= fzn.zMax; fzCoord += 96) {
          if (rand() < 0.35) continue;
          var px = fx + (rand() - 0.5) * 16;
          var pz = fzCoord + (rand() - 0.5) * 16;
          if (Geo.isOccupied(px, pz, 28)) continue;
          var fp = sampleFootprintGround(Geo, px, pz, 24, 24, 0);
          if (fp.maxY > 9.5 || fp.slope > 2.6) continue;
          addTerrainConformingPatch(px, pz, 46 + rand() * 14, 46 + rand() * 14, 0.08);
          placedOutskirts.push({ x: px, z: pz, r: 24 });
        }
      }
    }

    if (farmPos.length > 0) {
      var farmGeo = new THREE.BufferGeometry();
      farmGeo.setAttribute('position', new THREE.Float32BufferAttribute(farmPos, 3));
      farmGeo.setAttribute('normal', new THREE.Float32BufferAttribute(farmNorm, 3));
      farmGeo.setAttribute('uv', new THREE.Float32BufferAttribute(farmUv, 2));
      farmGeo.setIndex(farmIdx);
      farmGeo.computeVertexNormals();
      var farmMesh = new THREE.Mesh(farmGeo, mats.farmland);
      farmMesh.name = 'periphery_farmland_patches';
      farmMesh.receiveShadow = true;
      group.add(farmMesh);
    }

    // B. 沿 S237 / S238 省道及桥头周边的蓝顶轻工业/农资仓库厂房大棚
    var shedClusters = [
      { cx: 1780,  cz: 660,  count: 6 },
      { cx: 1960,  cz: 860,  count: 5 },
      { cx: -1580, cz: 460,  count: 6 },
      { cx: -1860, cz: 690,  count: 5 },
      { cx: -1240, cz: -1220, count: 5 }, // 棉湖大桥北岸省道沿线
      { cx: 1360,  cz: -1950, count: 4 }  // S237 东北跨江北岸
    ];

    for (var sc = 0; sc < shedClusters.length; sc++) {
      var cl = shedClusters[sc];
      for (var si = 0; si < cl.count; si++) {
        for (var attempt = 0; attempt < 8; attempt++) {
          var sx = cl.cx + (rand() - 0.5) * 240;
          var sz = cl.cz + (rand() - 0.5) * 180;
          if (!canPlaceOutskirt(sx, sz, 15)) continue;
          var sw = 20 + rand() * 14;
          var sd = 12 + rand() * 6;
          var syaw = (rand() - 0.5) * 0.4;
          var sfp = sampleFootprintGround(Geo, sx, sz, sw * 0.5, sd * 0.5, syaw);
          if (sfp.maxY > 12.0 || sfp.slope > 1.8) continue;

          var sTopY = sfp.maxY + 0.14;
          var sBotY = sfp.minY - 0.7;
          var sWallH = 4.6 + rand() * 1.6;
          var sRidgeH = 2.0;

          batcher.add('shed_plinth', geos.box, mats.granite, sx, sBotY + (sTopY - sBotY) * 0.5, sz, sw + 1.0, sTopY - sBotY, sd + 1.0, syaw);
          batcher.add('shed_wall', geos.box, mats.whiteWall, sx, sTopY + sWallH * 0.5, sz, sw, sWallH, sd, syaw, 0xd8dce0);
          batcher.add('shed_roof', geos.roof, mats.blueMetalRoof, sx, sTopY + sWallH, sz, sw, sRidgeH, sd, syaw);
          batcher.add('shed_gable', geos.gable, mats.whiteWall, sx, sTopY + sWallH, sz, sw - 0.3, sRidgeH, sd - 0.2, syaw, 0xd8dce0);

          colliders.push(createObbCollider(sx, sz, sw * 0.5, sd * 0.5, syaw, sTopY, sTopY + sWallH + sRidgeH));
          placedOutskirts.push({ x: sx, z: sz, r: 16 });
          break;
        }
      }
    }

    // C. 江北凤江/东园、鲤鱼沟水网及东西南外围粤东乡村聚落
    var villageCenters = [
      { cx: -1150, cz: -1020, count: 16 }, // 凤江对岸村落
      { cx: -480,  cz: -1250, count: 16 }, // 北岸村落
      { cx: 420,   cz: -1520, count: 14 }, // 东园对岸村落
      { cx: 1180,  cz: -830,  count: 16 }, // 鲤鱼沟南侧村落
      { cx: 1580,  cz: -1080, count: 14 }, // 鲤鱼沟北侧村落
      { cx: 1650,  cz: 260,   count: 14 }, // 东郊村落
      { cx: -1020, cz: 780,   count: 14 }, // 西南村落
      { cx: 360,   cz: 1460,  count: 14 }  // 南郊村落
    ];

    for (var vc = 0; vc < villageCenters.length; vc++) {
      var vcl = villageCenters[vc];
      for (var vi = 0; vi < vcl.count; vi++) {
        for (var att = 0; att < 10; att++) {
          var vx = vcl.cx + (rand() - 0.5) * 260;
          var vz = vcl.cz + (rand() - 0.5) * 220;
          if (!canPlaceOutskirt(vx, vz, 9.0)) continue;
          var vw = 10.5 + rand() * 3.5;
          var vd = 8.0 + rand() * 2.5;
          var vyaw = (rand() > 0.5 ? 0 : Math.PI * 0.5) + (rand() - 0.5) * 0.25;
          var vfp = sampleFootprintGround(Geo, vx, vz, vw * 0.5, vd * 0.5, vyaw);
          if (vfp.maxY > 11.5 || vfp.slope > 1.8) continue;

          var vTopY = vfp.maxY + 0.14;
          var vBotY = vfp.minY - 0.7;
          var vWallH = rand() > 0.55 ? 5.6 : 3.6;
          var vRidgeH = 1.75;
          var useRedBrick = rand() > 0.65;
          var vWallTint = useRedBrick ? null : 0xf2ece0;

          batcher.add('village_plinth', geos.box, mats.granite, vx, vBotY + (vTopY - vBotY) * 0.5, vz, vw + 0.8, vTopY - vBotY, vd + 0.8, vyaw, 0xc8c3b8);
          batcher.add(useRedBrick ? 'village_red' : 'village_white', geos.box, useRedBrick ? mats.redBrick : mats.whiteWall, vx, vTopY + vWallH * 0.5, vz, vw, vWallH, vd, vyaw, vWallTint);
          batcher.add('village_roof', geos.roof, mats.greyTile, vx, vTopY + vWallH, vz, vw, vRidgeH, vd, vyaw);
          batcher.add(useRedBrick ? 'village_gable_red' : 'village_gable_w', geos.gable, useRedBrick ? mats.redBrick : mats.whiteWall, vx, vTopY + vWallH, vz, vw - 0.2, vRidgeH, vd - 0.2, vyaw, vWallTint);

          colliders.push(createObbCollider(vx, vz, vw * 0.5, vd * 0.5, vyaw, vTopY, vTopY + vWallH + vRidgeH));
          placedOutskirts.push({ x: vx, z: vz, r: 9.5 });
          break;
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 模块主入口 build(scene, context)
  // ---------------------------------------------------------------------------
  function build(scene, context) {
    var THREE = global.THREE;
    var Geo = (context && context.geo) || MianhuApp.Geo;
    var Textures = (context && context.textures) || MianhuApp.Textures;

    var group = new THREE.Group();
    group.name = 'districts_group';

    var colliders = [];
    var nightEmitters = {
      lights: [],
      emissiveMaterials: []
    };

    var qilouFacadeMat = Textures.getMaterial('qilou_facade', { repeatX: 1, repeatY: 1, roughness: 0.78 });
    var lanternMat = new THREE.MeshStandardMaterial({
      color: 0xd93526,
      emissive: new THREE.Color(0xff5a28),
      emissiveIntensity: 0.15,
      roughness: 0.4
    });

    nightEmitters.emissiveMaterials.push(
      { material: qilouFacadeMat, dayIntensity: 0.0, duskIntensity: 1.4 },
      { material: lanternMat, dayIntensity: 0.15, duskIntensity: 2.3 }
    );

    var mats = {
      whiteWall: Textures.getMaterial('white_plaster', { repeatX: 2, repeatY: 1, roughness: 0.88, unique: true }),
      greyTile: Textures.getMaterial('grey_tile', { repeatX: 2, repeatY: 2, roughness: 0.86 }),
      greyBrick: Textures.getMaterial('grey_brick', { repeatX: 2, repeatY: 1, roughness: 0.88 }),
      redBrick: Textures.getMaterial('red_brick', { repeatX: 2, repeatY: 1, roughness: 0.86 }),
      qianci: Textures.getMaterial('qianci_trim', { repeatX: 2, repeatY: 1, roughness: 0.45 }),
      stonePaving: Textures.getMaterial('stone_paving', { repeatX: 2, repeatY: 2, roughness: 0.86 }),
      granite: Textures.getMaterial('granite', { repeatX: 2, repeatY: 2, roughness: 0.78, unique: true }),
      darkWood: Textures.getMaterial('wood_dark', { repeatX: 1, repeatY: 1, roughness: 0.72 }),
      farmland: Textures.getMaterial('farmland', {
        repeatX: 1,
        repeatY: 1,
        roughness: 0.94,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      }),
      qilouFacade: qilouFacadeMat,
      lantern: lanternMat,
      blueMetalRoof: new THREE.MeshStandardMaterial({ color: 0x2e6494, roughness: 0.48, metalness: 0.42 })
    };

    var geos = {
      box: new THREE.BoxGeometry(1, 1, 1),
      lantern: new THREE.SphereGeometry(0.5, 8, 6),
      roof: createUnitPitchedRoofGeometry(THREE, 1.06, 1.12),
      gable: createUnitGablePrismGeometry(THREE)
    };

    var batcher = createInstanceBatcher(THREE);

    buildOldTownDistrict(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters);
    buildNewTownDistrict(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters);
    buildPeripheryDistrict(THREE, Geo, Textures, batcher, geos, mats, colliders, group);

    batcher.flushTo(group, true, true);

    if (scene) {
      scene.add(group);
    }

    return {
      group: group,
      colliders: colliders,
      nightEmitters: nightEmitters
    };
  }

  MianhuApp.Districts = {
    build: build
  };
})(typeof window !== 'undefined' ? window : globalThis);
