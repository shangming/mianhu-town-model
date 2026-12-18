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
      var ab = r._aabb;
      if (ab && (x < ab[0] || x > ab[2] || z < ab[1] || z > ab[3])) continue;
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

  // O(1) 2D 空间哈希碰撞登记表，防止 D1/D2/D3/D4 建筑相互重叠
  function createSpatialRegistry(cellSize) {
    var cs = cellSize || 18;
    var map = new Map();

    function key(ix, iz) {
      return (ix + 512) * 1024 + (iz + 512);
    }

    function register(x, z, r) {
      var rad = r || 5;
      var ix0 = Math.floor((x - rad) / cs);
      var ix1 = Math.floor((x + rad) / cs);
      var iz0 = Math.floor((z - rad) / cs);
      var iz1 = Math.floor((z + rad) / cs);
      var item = { x: x, z: z, r: rad };
      for (var ix = ix0; ix <= ix1; ix++) {
        for (var iz = iz0; iz <= iz1; iz++) {
          var k = key(ix, iz);
          var arr = map.get(k);
          if (!arr) {
            arr = [];
            map.set(k, arr);
          }
          arr.push(item);
        }
      }
    }

    function overlaps(x, z, r, extraClear) {
      var rad = (r || 5) + (extraClear || 0);
      var ix0 = Math.floor((x - rad - 16) / cs);
      var ix1 = Math.floor((x + rad + 16) / cs);
      var iz0 = Math.floor((z - rad - 16) / cs);
      var iz1 = Math.floor((z + rad + 16) / cs);
      for (var ix = ix0; ix <= ix1; ix++) {
        for (var iz = iz0; iz <= iz1; iz++) {
          var arr = map.get(key(ix, iz));
          if (!arr) continue;
          for (var i = 0; i < arr.length; i++) {
            var it = arr[i];
            var minD = it.r + rad;
            var dx = x - it.x;
            var dz = z - it.z;
            if (dx * dx + dz * dz < minD * minD) return true;
          }
        }
      }
      return false;
    }

    return { register: register, overlaps: overlaps };
  }

  // 80m 空间网格加速的街道朝向查询（避免 O(N*M) 线性扫描）
  function createStreetYawLookup(Geo) {
    var CELL = 80;
    var grid = new Map();

    function key(ix, iz) {
      return (ix + 256) * 512 + (iz + 256);
    }

    function addPoly(pts) {
      for (var s = 0; s < pts.length - 1; s++) {
        var ax = pts[s][0], az = pts[s][1];
        var bx = pts[s + 1][0], bz = pts[s + 1][1];
        var dx = bx - ax, dz = bz - az;
        if (dx * dx + dz * dz < 4) continue;
        var seg = { ax: ax, az: az, bx: bx, bz: bz, dx: dx, dz: dz };
        var ix0 = Math.floor((Math.min(ax, bx) - 36) / CELL);
        var ix1 = Math.floor((Math.max(ax, bx) + 36) / CELL);
        var iz0 = Math.floor((Math.min(az, bz) - 36) / CELL);
        var iz1 = Math.floor((Math.max(az, bz) + 36) / CELL);
        for (var ix = ix0; ix <= ix1; ix++) {
          for (var iz = iz0; iz <= iz1; iz++) {
            var k = key(ix, iz);
            var arr = grid.get(k);
            if (!arr) { arr = []; grid.set(k, arr); }
            arr.push(seg);
          }
        }
      }
    }

    for (var i = 0; i < Geo.ROADS.length; i++) {
      if (!Geo.ROADS[i].isBridge) addPoly(Geo.ROADS[i].points);
    }
    for (var m = 0; m < Geo.OSM_MINOR_ROADS.length; m++) {
      if (!Geo.OSM_MINOR_ROADS[m].br) addPoly(Geo.OSM_MINOR_ROADS[m].pts);
    }

    return function getNearestStreetYaw(x, z, maxDist) {
      var bestSq = (maxDist || 28) * (maxDist || 28);
      var bestYaw = null;
      var arr = grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
      if (!arr) return null;
      for (var i = 0; i < arr.length; i++) {
        var seg = arr[i];
        var res = Geo.pointToSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
        var dSq = res.dist * res.dist;
        if (dSq < bestSq) {
          bestSq = dSq;
          var nx = -seg.dz;
          var nz = seg.dx;
          if (nx * (res.cx - x) + nz * (res.cz - z) < 0) {
            nx = -nx;
            nz = -nz;
          }
          bestYaw = Math.atan2(nx, nz);
        }
      }
      return bestYaw;
    };
  }

  // ---------------------------------------------------------------------------
  // 单位化程序化坡顶、山墙与骑楼券廊几何体（无 color 属性，严格适配 r147 vertexColors: false）
  // ---------------------------------------------------------------------------
  function createUnitPitchedRoofGeometry(THREE, overhangScaleX, overhangScaleZ) {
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

  // 单位化解放路两层券廊骑楼单元（X∈[-0.5,0.5], Y∈[0,1.16], Z∈[-0.5,0.5]，正面朝+Z）
  // 含底层真3D半圆券拱走廊（Z∈[0.14,0.44] 可自由穿行漫游）、二层南洋百叶花窗立面及山花女儿墙
  function createUnitQilouBayGeometry(THREE) {
    var pos = [];
    var norm = [];
    var uvs = [];

    function pushQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, u0, v0, u1, v1) {
      var ux = bx - ax, uy = by - ay, uz = bz - az;
      var vx = cx - ax, vy = cy - ay, vz = cz - az;
      var nx = uy * vz - uz * vy;
      var ny = uz * vx - ux * vz;
      var nz = ux * vy - uy * vx;
      var len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;

      pos.push(
        ax, ay, az, bx, by, bz, cx, cy, cz,
        ax, ay, az, cx, cy, cz, dx, dy, dz
      );
      for (var i = 0; i < 6; i++) {
        norm.push(nx, ny, nz);
      }
      uvs.push(
        u0, v0, u1, v0, u1, v1,
        u0, v0, u1, v1, u0, v1
      );
    }

    function addBox(x0, x1, y0, y1, z0, z1, u0, v0, u1, v1, frontU0, frontV0, frontU1, frontV1) {
      var fu0 = frontU0 != null ? frontU0 : u0;
      var fv0 = frontV0 != null ? frontV0 : v0;
      var fu1 = frontU1 != null ? frontU1 : u1;
      var fv1 = frontV1 != null ? frontV1 : v1;
      // +Z front
      pushQuad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, fu0, fv0, fu1, fv1);
      // -Z back
      pushQuad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, u0, v0, u1, v1);
      // -X left
      pushQuad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, u0, v0, u1, v1);
      // +X right
      pushQuad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, u0, v0, u1, v1);
      // +Y top
      pushQuad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, u0, v0, u1, v1);
      // -Y bottom
      pushQuad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, u0, v0, u1, v1);
    }

    // 二层主体挑空箱体 (Y ∈ [0.49, 1.00], Z ∈ [-0.50, 0.50])，正面映射 qilou_arch_facade 上半部百叶拱窗
    addBox(-0.5, 0.5, 0.49, 1.00, -0.50, 0.50, 0.01, 0.56, 0.05, 0.90, 0.0, 0.52, 1.0, 1.0);

    // 檐口花饰女儿墙与山花冠顶 (Y ∈ [1.00, 1.16])
    addBox(-0.495, 0.495, 1.00, 1.09, 0.44, 0.50, 0.02, 0.93, 0.06, 0.98);
    addBox(-0.22, 0.22, 1.09, 1.17, 0.44, 0.505, 0.08, 0.94, 0.14, 0.98);

    // 底层骑楼三根砖石柱墩 (Z ∈ [0.43, 0.50], Y ∈ [0.00, 0.31])
    var piers = [
      [-0.50, -0.41],
      [-0.05, 0.05],
      [0.41, 0.50]
    ];
    for (var p = 0; p < piers.length; p++) {
      addBox(piers[p][0], piers[p][1], 0.0, 0.31, 0.43, 0.50, 0.01, 0.56, 0.05, 0.88);
    }
    // 柱墩上方至二层底板两角实墙
    addBox(-0.50, -0.41, 0.31, 0.49, 0.43, 0.50, 0.02, 0.93, 0.06, 0.98);
    addBox(-0.05, 0.05, 0.31, 0.49, 0.43, 0.50, 0.02, 0.93, 0.06, 0.98);
    addBox(0.41, 0.50, 0.31, 0.49, 0.43, 0.50, 0.02, 0.93, 0.06, 0.98);

    // 底层双半圆拱券券眉（真实 3D 通透拱洞）
    var archCenters = [-0.23, 0.23];
    var rx = 0.18;
    var ry = 0.145;
    var springY = 0.31;
    var topY = 0.49;
    var zBack = 0.43;
    var zFront = 0.50;
    var segs = 6;

    for (var ac = 0; ac < archCenters.length; ac++) {
      var cx = archCenters[ac];
      for (var i = 0; i < segs; i++) {
        var t0 = (i / segs) * Math.PI;
        var t1 = ((i + 1) / segs) * Math.PI;
        var x0 = cx - Math.cos(t0) * rx;
        var y0 = springY + Math.sin(t0) * ry;
        var x1 = cx - Math.cos(t1) * rx;
        var y1 = springY + Math.sin(t1) * ry;

        // 正面拱肩三角/梯形面
        pushQuad(x0, y0, zFront, x1, y1, zFront, x1, topY, zFront, x0, topY, zFront, 0.02, 0.93, 0.06, 0.98);
        // 背面拱肩面
        pushQuad(x1, y1, zBack, x0, y0, zBack, x0, topY, zBack, x1, topY, zBack, 0.02, 0.93, 0.06, 0.98);
        // 拱券内底面 (朝向拱洞中心)
        pushQuad(x0, y0, zBack, x1, y1, zBack, x1, y1, zFront, x0, y0, zFront, 0.08, 0.94, 0.12, 0.98);
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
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

    function flushTo(group, castShadow, receiveShadow, noShadowKeys) {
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
        if (bucket.mat.vertexColors) {
          bucket.mat.vertexColors = false;
        }
        var inst = new THREE.InstancedMesh(bucket.geo, bucket.mat, count);
        inst.name = 'inst_' + key;
        inst.castShadow = (castShadow !== false) && !(noShadowKeys && noShadowKeys.has(key));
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
  // 1. D1 + D2: 解放路券廊骑楼、打铁街、南门大街 & 老城高密度潮汕院落群
  // ---------------------------------------------------------------------------
  function buildD1AndD2OldTown(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters, registry, stats, getStreetYaw) {
    var rand = mulberry32(202611);

    // 4 组复古店招（控制 draw calls 同时保持老街商号变化）
    var signNames = ['棉湖茶庄', '南洋百货', '老字号粿条', '岐山药行'];
    var signMats = [];
    for (var sm = 0; sm < signNames.length; sm++) {
      var sMat = Textures.createSignMaterial(
        signNames[sm],
        sm % 2 === 0 ? 'qilou_shop' : 'qilou_red',
        { emissive: 0xffe099, emissiveIntensity: 0.08, roughness: 0.5 }
      );
      sMat.vertexColors = false;
      signMats.push(sMat);
      nightEmitters.emissiveMaterials.push({
        material: sMat,
        dayIntensity: 0.08,
        duskIntensity: 1.45
      });
    }

    var qilouPalette = [0xfff5e4, 0xf7ead0, 0xefe7d6, 0xf4e2cc, 0xe6eee5];
    var plasterPalette = [0xf5efe3, 0xede5d6, 0xf2ece0, 0xe9e1d2];

    // --- D1-A: 解放路连续拱券骑楼老街（2层为主，约22%为3层）---
    var jiefang = Geo.getRoadById('jiefang');
    if (jiefang) {
      var pts = jiefang.points;
      var bayW = 8.2; // 7.5–9m 紧凑骑楼开间
      var shopIdx = 0;

      for (var seg = 0; seg < pts.length - 1; seg++) {
        var ax = pts[seg][0], az = pts[seg][1];
        var bx = pts[seg + 1][0], bz = pts[seg + 1][1];
        var dx = bx - ax, dz = bz - az;
        var segLen = Math.hypot(dx, dz);
        var ux = dx / segLen, uz = dz / segLen;
        var nx = -uz, nz = ux;
        var count = Math.max(1, Math.floor((segLen - 4.0) / bayW));

        for (var k = 0; k < count; k++) {
          var distAlong = 2.0 + (k + 0.5) * ((segLen - 4.0) / count);
          var rx = ax + ux * distAlong;
          var rz = az + uz * distAlong;

          for (var side = -1; side <= 1; side += 2) {
            var qDepth = 9.4;
            var frontDist = 5.4;                // 临街柱廊中心距路中线
            var centerDist = frontDist + qDepth * 0.5; // 10.1m
            var rearBodyDist = 12.6;            // 后方实体店面中心 (避开 jiefang 自身 4.75+4.5=9.25m)
            var rearBodyDepth = 5.6;

            var fx = rx + nx * side * centerDist;
            var fz = rz + nz * side * centerDist;
            var cx = rx + nx * side * rearBodyDist;
            var cz = rz + nz * side * rearBodyDist;
            var px = rx + nx * side * frontDist;
            var pz = rz + nz * side * frontDist;

            // 避开礼拜堂&花果寺、其他交汇道路及次级街巷（不让 jiefang 自身阻挡前廊）
            if (Geo.isOccupied(cx, cz, 2.8)) continue;
            if (Geo.isOccupied(fx, fz, 0.8)) continue;
            if (distToOtherRoads(Geo, px, pz, 'jiefang').clearDist < 3.4) continue;
            if (distToOtherRoads(Geo, cx, cz, 'jiefang').clearDist < 3.6) continue;
            if (registry.overlaps(fx, fz, 3.6, 0)) continue;

            var faceDirX = -nx * side;
            var faceDirZ = -nz * side;
            var yaw = Math.atan2(faceDirX, faceDirZ);

            var fp = sampleFootprintGround(Geo, fx, fz, bayW * 0.48, qDepth * 0.48, yaw);
            if (fp.slope > 1.8) continue;
            var topY = fp.maxY + 0.14;
            var botY = fp.minY - 0.65;
            var plinthH = topY - botY;

            var is3F = rand() < 0.22; // 2层为主，局部3层
            var twoFloorH = 7.4;      // 底层3.7m通廊 + 二层3.7m
            var extra3FH = is3F ? 2.8 : 0.0;
            var ridgeH = 1.75;
            var tint = qilouPalette[Math.floor(rand() * qilouPalette.length)];

            // 1) 石板地面台基（贯穿骑楼走廊与后部店面）
            batcher.add('stone_plinth', geos.box, mats.stonePaving, fx, botY + plinthH * 0.5, fz, bayW + 0.05, plinthH, qDepth + 0.2, yaw);

            // 2) 单位化3D拱券骑楼本体（底层真券廊 + 二层南洋窗立面 + 山花女儿墙）
            batcher.add('qilou_arcade', geos.qilouBay, mats.qilouArch, fx, topY, fz, bayW, twoFloorH, qDepth, yaw, tint);

            // 若为局部3层，在2层上叠加第3层立面并相应抬高坡顶
            if (is3F) {
              batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, fx, topY + twoFloorH + extra3FH * 0.5, fz, bayW - 0.06, extra3FH, qDepth - 0.08, yaw, tint);
            }

            // 3) 底层内退实体店面 & 木格门铺面
            batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, cx, topY + 1.85, cz, bayW - 0.12, 3.7, rearBodyDepth, yaw, tint);
            var doorX = cx + faceDirX * (rearBodyDepth * 0.5 + 0.05);
            var doorZ = cz + faceDirZ * (rearBodyDepth * 0.5 + 0.05);
            batcher.add('old_wood_door', geos.box, mats.darkWood, doorX, topY + 1.4, doorZ, 3.6, 2.8, 0.18, yaw);

            // 4) 灰瓦坡顶 + 三角山墙
            var roofBaseY = topY + twoFloorH + extra3FH;
            batcher.add('old_grey_roof', geos.roof, mats.greyTile, fx, roofBaseY, fz, bayW, ridgeH, qDepth * 0.92, yaw);
            batcher.add('old_gable_white', geos.gable, mats.whiteWall, fx, roofBaseY, fz, bayW - 0.25, ridgeH, qDepth * 0.9, yaw, tint);

            // 5) 复古商号灯箱店招 & 红灯笼
            var signIdx = shopIdx % signMats.length;
            var signX = px + faceDirX * 0.42;
            var signZ = pz + faceDirZ * 0.42;
            batcher.add('qilou_sign_' + signIdx, geos.box, signMats[signIdx], signX, topY + 3.35, signZ, 2.7, 0.68, 0.16, yaw);

            if (shopIdx % 2 === 0) {
              var lanX = px - faceDirX * 1.1;
              var lanZ = pz - faceDirZ * 1.1;
              batcher.add('old_lantern', geos.lantern, mats.lantern, lanX, topY + 3.05, lanZ, 0.26, 0.34, 0.26, 0);
            }

            // 6) 碰撞体：后部实体铺面 + 二三层骑楼挑空悬挑（minY=topY+3.6，保持底层拱券人行通道可自由穿行）+ 前廊柱墩
            colliders.push(createObbCollider(cx, cz, bayW * 0.49, rearBodyDepth * 0.5, yaw, topY, roofBaseY + ridgeH));
            colliders.push(createObbCollider(fx, fz, bayW * 0.49, qDepth * 0.5, yaw, topY + 3.6, roofBaseY + ridgeH));
            var perpX = Math.cos(yaw), perpZ = -Math.sin(yaw);
            colliders.push(createObbCollider(px - perpX * 3.7, pz - perpZ * 3.7, 0.42, 0.42, yaw, topY, topY + 3.7));
            colliders.push(createObbCollider(px + perpX * 3.7, pz + perpZ * 3.7, 0.42, 0.42, yaw, topY, topY + 3.7));

            registry.register(fx, fz, 5.2);
            stats.d1++;
            shopIdx++;
          }
        }
      }
    }

    // --- D1-B: 打铁街（1-2层窄巷青砖传统作坊）---
    var datie = Geo.getRoadById('datie');
    if (datie) {
      var dPts = datie.points;
      var dStep = 6.6;
      for (var dSeg = 0; dSeg < dPts.length - 1; dSeg++) {
        var dax = dPts[dSeg][0], daz = dPts[dSeg][1];
        var dbx = dPts[dSeg + 1][0], dbz = dPts[dSeg + 1][1];
        var ddx = dbx - dax, ddz = dbz - daz;
        var dLen = Math.hypot(ddx, ddz);
        var dux = ddx / dLen, duz = ddz / dLen;
        var dnx = -duz, dnz = dux;
        var dCount = Math.max(1, Math.floor((dLen - 4) / dStep));

        for (var dk = 0; dk < dCount; dk++) {
          var along = 2.5 + (dk + 0.5) * ((dLen - 5) / dCount);
          var drx = dax + dux * along;
          var drz = daz + duz * along;

          for (var dSide = -1; dSide <= 1; dSide += 2) {
            var offset = 5.4;
            var wsX = drx + dnx * dSide * offset;
            var wsZ = drz + dnz * dSide * offset;
            if (Geo.isOccupied(wsX, wsZ, 1.8, { allowShoulder: true })) continue;
            if (distToOtherRoads(Geo, wsX, wsZ, 'datie').clearDist < 3.2) continue;
            if (registry.overlaps(wsX, wsZ, 3.2, 0)) continue;

            var dFaceX = -dnx * dSide;
            var dFaceZ = -dnz * dSide;
            var dYaw = Math.atan2(dFaceX, dFaceZ);
            var dfp = sampleFootprintGround(Geo, wsX, wsZ, 3.0, 2.5, dYaw);
            var dTopY = dfp.maxY + 0.12;
            var dBotY = dfp.minY - 0.65;
            var is2F = rand() < 0.45;
            var wallH = is2F ? 5.6 : 3.6;
            var rH = 1.45;

            batcher.add('stone_plinth', geos.box, mats.stonePaving, wsX, dBotY + (dTopY - dBotY) * 0.5, wsZ, 6.2, dTopY - dBotY, 5.2, dYaw);
            batcher.add('old_wall_greybrick', geos.box, mats.greyBrick, wsX, dTopY + wallH * 0.5, wsZ, 6.0, wallH, 5.0, dYaw);
            batcher.add('old_grey_roof', geos.roof, mats.greyTile, wsX, dTopY + wallH, wsZ, 6.0, rH, 5.0, dYaw);
            batcher.add('old_gable_brick', geos.gable, mats.greyBrick, wsX, dTopY + wallH, wsZ, 5.8, rH, 4.8, dYaw);
            batcher.add('old_wood_door', geos.box, mats.darkWood, wsX + dFaceX * 2.55, dTopY + 1.3, wsZ + dFaceZ * 2.55, 2.6, 2.6, 0.16, dYaw);
            if (dk % 2 === 0) {
              batcher.add('old_lantern', geos.lantern, mats.lantern, wsX + dFaceX * 2.9, dTopY + 2.8, wsZ + dFaceZ * 2.9, 0.24, 0.30, 0.24, 0);
            }

            colliders.push(createObbCollider(wsX, wsZ, 3.0, 2.5, dYaw, dTopY, dTopY + wallH + rH));
            registry.register(wsX, wsZ, 3.4);
            stats.d1++;
          }
        }
      }
    }

    // --- D1-C: 南门大街（1-2层传统潮汕街墙铺面）---
    var nanmen = Geo.getRoadById('nanmen');
    if (nanmen) {
      var nPts = nanmen.points;
      var nStep = 7.8;
      for (var nSeg = 0; nSeg < nPts.length - 1; nSeg++) {
        var nax = nPts[nSeg][0], naz = nPts[nSeg][1];
        var nbx = nPts[nSeg + 1][0], nbz = nPts[nSeg + 1][1];
        var ndx = nbx - nax, ndz = nbz - naz;
        var nLen = Math.hypot(ndx, ndz);
        if (nLen < 12) continue;
        var nux = ndx / nLen, nuz = ndz / nLen;
        var nnx = -nuz, nnz = nux;
        var nCount = Math.max(1, Math.floor((nLen - 6) / nStep));

        for (var nk = 0; nk < nCount; nk++) {
          var nAlong = 3.0 + (nk + 0.5) * ((nLen - 6) / nCount);
          var nrx = nax + nux * nAlong;
          var nrz = naz + nuz * nAlong;

          for (var nSide = -1; nSide <= 1; nSide += 2) {
            var nsX = nrx + nnx * nSide * 8.4;
            var nsZ = nrz + nnz * nSide * 8.4;
            if (Geo.isOccupied(nsX, nsZ, 2.2, { allowShoulder: true })) continue;
            if (distToOtherRoads(Geo, nsX, nsZ, 'nanmen').clearDist < 3.8) continue;
            if (registry.overlaps(nsX, nsZ, 3.8, 0)) continue;

            var nFaceX = -nnx * nSide;
            var nFaceZ = -nnz * nSide;
            var nYaw = Math.atan2(nFaceX, nFaceZ);
            var nfp = sampleFootprintGround(Geo, nsX, nsZ, 3.7, 3.1, nYaw);
            if (nfp.slope > 1.6) continue;
            var nTopY = nfp.maxY + 0.12;
            var nBotY = nfp.minY - 0.65;
            var nWallH = rand() > 0.42 ? 5.8 : 4.0;
            var nRH = 1.65;
            var useBrick = rand() < 0.28;
            var nTint = plasterPalette[Math.floor(rand() * plasterPalette.length)];

            batcher.add('stone_plinth', geos.box, mats.stonePaving, nsX, nBotY + (nTopY - nBotY) * 0.5, nsZ, 7.6, nTopY - nBotY, 6.4, nYaw);
            if (useBrick) {
              batcher.add('old_wall_greybrick', geos.box, mats.greyBrick, nsX, nTopY + nWallH * 0.5, nsZ, 7.4, nWallH, 6.2, nYaw);
              batcher.add('old_gable_brick', geos.gable, mats.greyBrick, nsX, nTopY + nWallH, nsZ, 7.2, nRH, 6.0, nYaw);
            } else {
              batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, nsX, nTopY + nWallH * 0.5, nsZ, 7.4, nWallH, 6.2, nYaw, nTint);
              batcher.add('old_gable_white', geos.gable, mats.whiteWall, nsX, nTopY + nWallH, nsZ, 7.2, nRH, 6.0, nYaw, nTint);
            }
            batcher.add('old_wood_door', geos.box, mats.darkWood, nsX + nFaceX * 3.15, nTopY + 1.45, nsZ + nFaceZ * 3.15, 3.2, 2.9, 0.18, nYaw);
            batcher.add('old_grey_roof', geos.roof, mats.greyTile, nsX, nTopY + nWallH, nsZ, 7.4, nRH, 6.2, nYaw);
            if (nk % 2 === 0) {
              batcher.add('old_lantern', geos.lantern, mats.lantern, nsX + nFaceX * 3.55, nTopY + 3.05, nsZ + nFaceZ * 3.55, 0.26, 0.34, 0.26, 0);
            }

            colliders.push(createObbCollider(nsX, nsZ, 3.7, 3.1, nYaw, nTopY, nTopY + nWallH + nRH));
            registry.register(nsX, nsZ, 4.1);
            stats.d1++;
          }
        }
      }
    }

    // --- D2: 老城核心半岛高密度潮汕传统院落群（南门里、方围、新寨）---
    // Pass 1: 紧凑院落单元（13m×11m 下山虎/四点金）覆盖 ~80-85% 街块
    function placeOldTownCompound(cx, cz, yaw) {
      var fp = sampleFootprintGround(Geo, cx, cz, 7.2, 6.2, yaw);
      if (fp.maxY > 3.8 || fp.slope > 1.4) return false;
      var topY = fp.maxY + 0.10;
      var botY = fp.minY - 0.65;
      var baseH = topY - botY;

      var w = 14.8;
      var d = 12.6;
      var isSiDianJin = rand() > 0.45;
      var mainWallH = isSiDianJin ? 4.1 : 3.6;
      var mainRidgeH = 1.65;
      var houseTint = plasterPalette[Math.floor(rand() * plasterPalette.length)];
      var cosY = Math.cos(yaw), sinY = Math.sin(yaw);

      function toWorld(lx, lz) {
        return [cx + lx * cosY + lz * sinY, cz - lx * sinY + lz * cosY];
      }

      batcher.add('stone_plinth', geos.box, mats.stonePaving, cx, botY + baseH * 0.5, cz, w, baseH, d, yaw);

      // 后座正厅
      var pMain = toWorld(0, -3.2);
      batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, pMain[0], topY + mainWallH * 0.5, pMain[1], w - 0.3, mainWallH, 4.1, yaw, houseTint);
      batcher.add('old_grey_roof', geos.roof, mats.greyTile, pMain[0], topY + mainWallH, pMain[1], w - 0.3, mainRidgeH, 4.1, yaw);
      batcher.add('old_gable_white', geos.gable, mats.whiteWall, pMain[0], topY + mainWallH, pMain[1], w - 0.5, mainRidgeH, 3.9, yaw, houseTint);
      if (isSiDianJin) {
        batcher.add('old_qianci', geos.box, mats.qianci, pMain[0], topY + mainWallH + mainRidgeH + 0.08, pMain[1], w - 0.2, 0.20, 0.26, yaw);
      }

      // 两侧厢房
      var wingH = 3.1;
      var wingRH = 1.25;
      for (var ws = -1; ws <= 1; ws += 2) {
        var pWing = toWorld(ws * 4.75, 1.5);
        batcher.add('old_wall_white', geos.box, mats.whiteWall, pWing[0], topY + wingH * 0.5, pWing[1], 6.4, wingH, 2.9, yaw + Math.PI * 0.5, houseTint);
        batcher.add('old_grey_roof', geos.roof, mats.greyTile, pWing[0], topY + wingH, pWing[1], 6.4, wingRH, 2.9, yaw + Math.PI * 0.5);
        batcher.add('old_gable_white', geos.gable, mats.whiteWall, pWing[0], topY + wingH, pWing[1], 6.2, wingRH, 2.7, yaw + Math.PI * 0.5, houseTint);
      }

      // 前厅或门楼院墙
      if (isSiDianJin) {
        var pFront = toWorld(0, 3.85);
        batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, pFront[0], topY + 1.65, pFront[1], 6.8, 3.3, 2.6, yaw, houseTint);
        batcher.add('old_grey_roof', geos.roof, mats.greyTile, pFront[0], topY + 3.3, pFront[1], 6.8, 1.25, 2.6, yaw);
        batcher.add('old_gable_white', geos.gable, mats.whiteWall, pFront[0], topY + 3.3, pFront[1], 6.6, 1.25, 2.4, yaw, houseTint);
      } else {
        var pGate = toWorld(0, 5.0);
        batcher.add('old_wall_white', geos.box, mats.whiteWall, pGate[0], topY + 1.4, pGate[1], 6.8, 2.8, 0.36, yaw, houseTint);
      }

      colliders.push(createObbCollider(cx, cz, w * 0.48, d * 0.48, yaw, topY, topY + mainWallH + mainRidgeH));
      registry.register(cx, cz, 7.0);
      stats.d2++;
      return true;
    }

    function placeOldTownCompactUnit(cx, cz, yaw, isBrickWalkup) {
      var w = isBrickWalkup ? 8.4 : 8.0;
      var d = isBrickWalkup ? 7.2 : 6.8;
      var fp = sampleFootprintGround(Geo, cx, cz, w * 0.5, d * 0.5, yaw);
      if (fp.maxY > 3.8 || fp.slope > 1.4) return false;
      var topY = fp.maxY + 0.10;
      var botY = fp.minY - 0.65;
      var tint = plasterPalette[Math.floor(rand() * plasterPalette.length)];

      batcher.add('stone_plinth', geos.box, mats.stonePaving, cx, botY + (topY - botY) * 0.5, cz, w + 0.2, topY - botY, d + 0.2, yaw);

      if (isBrickWalkup) {
        var floors = rand() < 0.65 ? 2 : 3;
        var bH = floors * 3.0;
        var useRed = rand() < 0.35;
        batcher.add(useRed ? 'old_wall_redbrick' : 'old_wall_greybrick', geos.box, useRed ? mats.redBrick : mats.greyBrick, cx, topY + bH * 0.5, cz, w, bH, d, yaw);
        batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, topY + bH + 0.28, cz, w + 0.2, 0.56, d + 0.2, yaw, 0xd8d3c8);
        colliders.push(createObbCollider(cx, cz, w * 0.5, d * 0.5, yaw, topY, topY + bH + 0.5));
      } else {
        var wallH = 3.6 + rand() * 0.6;
        var rH = 1.5;
        var wallKey = rand() < 0.5 ? 'old_wall_sanhetu' : 'old_wall_white';
        var wallMat = wallKey === 'old_wall_sanhetu' ? mats.sanhetuWall : mats.whiteWall;
        batcher.add(wallKey, geos.box, wallMat, cx, topY + wallH * 0.5, cz, w, wallH, d, yaw, tint);
        batcher.add('old_grey_roof', geos.roof, mats.greyTile, cx, topY + wallH, cz, w, rH, d, yaw);
        batcher.add('old_gable_white', geos.gable, mats.whiteWall, cx, topY + wallH, cz, w - 0.2, rH, d - 0.2, yaw, tint);
        colliders.push(createObbCollider(cx, cz, w * 0.5, d * 0.5, yaw, topY, topY + wallH + rH));
      }
      registry.register(cx, cz, 4.4);
      stats.d2++;
      return true;
    }

    // 扫描老城核心半岛（南门里 + 方围 + 新寨）
    var oldTownMask = function (x, z) {
      if (z > 250 || z < -620) return false;
      var rInfo = Geo.getRiverInfo(x, z);
      if (rInfo.inside || rInfo.side <= 0) return false;
      if (Geo.isInYunhu(x, z, 14)) return false;
      // 老城半岛东边界（湖东溪流北段以西）
      if (z > 40 && x > 305) return false;
      if (z <= 40 && z > -350 && x > 690) return false;
      if (z <= -350 && x > 710) return false;
      return true;
    };

    // Pass 1: 20.6m × 18.0m 下山虎/四点金主院落格网（~14.8m×12.6m 院落主体，高密度连片灰瓦）
    for (var gx = -150; gx <= 710; gx += 20.6) {
      for (var gz = -610; gz <= 240; gz += 18.0) {
        if (!oldTownMask(gx, gz)) continue;
        if (rand() < 0.07) continue;
        var cx = gx + (rand() - 0.5) * 1.2;
        var cz = gz + (rand() - 0.5) * 1.0;
        if (Geo.isOccupied(cx, cz, 6.0, { includeMinorRoads: true })) continue;
        if (registry.overlaps(cx, cz, 6.8, 0.4)) continue;

        var streetYaw = getStreetYaw(cx, cz, 22);
        var yaw = streetYaw != null ? streetYaw : (rand() < 0.18 ? Math.PI * 0.5 : 0);

        if (rand() < 0.12) {
          placeOldTownCompactUnit(cx, cz, yaw, true);
        } else {
          placeOldTownCompound(cx, cz, yaw);
        }
      }
    }

    // Pass 2: 16.5m × 15.0m 紧致竹竿厝/旧砖楼穿插，填补异形街块边缘空隙
    for (var sx = -150; sx <= 710; sx += 16.5) {
      for (var sz = -610; sz <= 240; sz += 15.0) {
        if (!oldTownMask(sx, sz)) continue;
        if (rand() < 0.86) continue;
        var ux = sx + (rand() - 0.5) * 1.4;
        var uz = sz + (rand() - 0.5) * 1.4;
        if (Geo.isOccupied(ux, uz, 4.0, { includeMinorRoads: true })) continue;
        if (registry.overlaps(ux, uz, 5.6, 0.8)) continue;

        var sYaw = getStreetYaw(ux, uz, 20);
        var finalYaw = sYaw != null ? sYaw : (rand() < 0.22 ? Math.PI * 0.5 : 0);
        var isBrick = rand() < 0.14;
        placeOldTownCompactUnit(ux, uz, finalYaw, isBrick);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2. D3: 潮汕自建房 / 联排“握手楼”密集过渡带（含湖西/湖东/兴华/迎宾及凤江镇核心）
  // ---------------------------------------------------------------------------
  function buildD3TownhouseDistrict(THREE, Geo, Textures, batcher, geos, mats, colliders, registry, stats, getStreetYaw) {
    var rand = mulberry32(202613);
    var warmTints = [0xffffff, 0xfaf1e2, 0xf8e7de, 0xf3ead8];
    var coolTints = [0xffffff, 0xeef3f7, 0xe6edf2, 0xf2f4f6];

    function placeTownhouse(cx, cz, yaw, forcedW, forcedD) {
      var w = forcedW || (12.0 + rand() * 3.0);
      var d = forcedD || (10.0 + rand() * 2.2);
      var radius = Math.max(w, d) * 0.54;
      if (Geo.isOccupied(cx, cz, radius, { includeMinorRoads: true })) return false;
      if (registry.overlaps(cx, cz, radius, 2.2)) return false;

      var fp = sampleFootprintGround(Geo, cx, cz, w * 0.5, d * 0.5, yaw);
      if (fp.maxY > 9.5 || fp.slope > 1.8) return false;

      var topY = fp.maxY + 0.12;
      var botY = fp.minY - 0.65;
      var floors = 3 + Math.floor(rand() * 4); // 3–6 层潮汕自建房
      var h = 3.3 + (floors - 1) * 2.9;

      var roll = rand();
      var wallKey, wallMat, tint;
      if (roll < 0.44) {
        wallKey = 'd3_tile_warm';
        wallMat = mats.chaoshanWarm;
        tint = warmTints[Math.floor(rand() * warmTints.length)];
      } else if (roll < 0.82) {
        wallKey = 'd3_tile_cool';
        wallMat = mats.chaoshanCool;
        tint = coolTints[Math.floor(rand() * coolTints.length)];
      } else {
        wallKey = 'd3_plaster';
        wallMat = mats.whiteWallTall;
        tint = warmTints[Math.floor(rand() * warmTints.length)];
      }

      // 1) 石基 + 主楼体
      batcher.add('stone_plinth', geos.box, mats.stonePaving, cx, botY + (topY - botY) * 0.5, cz, w + 0.3, topY - botY, d + 0.3, yaw);
      batcher.add(wallKey, geos.box, wallMat, cx, topY + h * 0.5, cz, w, h, d, yaw, tint);

      // 2) 外挑阳台腰带（+Z 临街正面外挑）
      var fDirX = Math.sin(yaw);
      var fDirZ = Math.cos(yaw);
      if (floors >= 4) {
        var balY = topY + 3.3 + (floors >= 5 ? 2.9 : 0);
        batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx + fDirX * (d * 0.5 + 0.35), balY, cz + fDirZ * (d * 0.5 + 0.35), w * 0.72, 0.95, 0.85, yaw, 0xe4e2dc);
      }

      // 3) 顶层女儿墙 + 楼梯间
      var roofY = topY + h;
      batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, roofY + 0.35, cz, w + 0.32, 0.72, d + 0.32, yaw, 0xd9d6ce);
      var stairH = 2.0;
      batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx - fDirX * (d * 0.2), roofY + 0.7 + stairH * 0.5, cz - fDirZ * (d * 0.2), w * 0.36, stairH, d * 0.36, yaw, 0xdedbd4);

      // 4) 标志性屋顶蓝色圆筒储水罐 / 不锈钢水箱 & 蓝顶铁皮太阳棚
      var tankRoll = rand();
      var tx = cx + fDirX * (d * 0.22) + fDirZ * (w * 0.2);
      var tz = cz + fDirZ * (d * 0.22) - fDirX * (w * 0.2);
      if (tankRoll < 0.44) {
        batcher.add('d3_tank_blue', geos.cylinder, mats.blueTank, tx, roofY + 0.7 + 0.85, tz, 1.35, 1.7, 1.35, 0);
      } else if (tankRoll < 0.78) {
        batcher.add('d3_tank_steel', geos.cylinder, mats.steelTank, tx, roofY + 0.7 + 0.80, tz, 1.25, 1.6, 1.25, 0);
      }
      if (rand() < 0.32) {
        batcher.add('d3_sunshade_roof', geos.roof, mats.blueMetalRoof, cx, roofY + 0.75, cz, w * 0.72, 1.0, d * 0.68, yaw);
      }

      colliders.push(createObbCollider(cx, cz, w * 0.5, d * 0.5, yaw, topY, roofY + 2.4));
      registry.register(cx, cz, radius);
      stats.d3++;
      return true;
    }

    function isD3Zone(x, z) {
      // 严禁在郭氏大楼/永昌古庙/兴道书院/云湖滨水古建历史视廊内生成自建房
      if (x >= 290 && x <= 520 && z >= -10 && z <= 165) return false;

      // 1) 对岸凤江镇核心街区 (含沿凤江路、凤江大道及密集村镇网)
      var rInfo = Geo.getRiverInfo(x, z);
      if (!rInfo.inside && rInfo.side < 0) {
        if (x >= -1400 && x <= -340 && z >= -600 && z <= 400) return true;
      }
      if (rInfo.inside || rInfo.side <= 0) return false;

      // 2) 湖西 / 迎宾路片区（道江西路南至棉湖大道北之间，排除镇政府与湖西中学）
      if (x >= -640 && x <= 420 && z >= 250 && z <= 1280) return true;

      // 3) 湖东 & 兴华路两侧 & 老城东北过渡带
      if (x >= 420 && x <= 1420 && z >= -480 && z <= 1280) return true;

      // 4) 老城北门外过渡带
      if (x >= 140 && x <= 680 && z >= -960 && z <= -620) return true;

      return false;
    }

    // Pass 1: 沿 D3 区域内的真实主次干道及核心街巷双侧排列“握手楼”
    var d3RoadList = [];
    for (var ri = 0; ri < Geo.ROADS.length; ri++) {
      var r = Geo.ROADS[ri];
      if (r.isBridge || r.isHistoric || r.id === 'mianhu_ave' || r.id === 'mianhu_ave_e') continue;
      d3RoadList.push({ pts: r.points, halfW: r.width * 0.5 });
    }
    for (var mi = 0; mi < Geo.OSM_MINOR_ROADS.length; mi++) {
      var mr = Geo.OSM_MINOR_ROADS[mi];
      if (mr.br || mr.hw === 'service') continue;
      d3RoadList.push({ pts: mr.pts, halfW: mr._halfW || 2.3 });
    }

    for (var di = 0; di < d3RoadList.length; di++) {
      var dr = d3RoadList[di];
      var pts = dr.pts;
      var hw = dr.halfW;
      for (var s = 0; s < pts.length - 1; s++) {
        var ax = pts[s][0], az = pts[s][1];
        var bx = pts[s + 1][0], bz = pts[s + 1][1];
        if (!isD3Zone((ax + bx) * 0.5, (az + bz) * 0.5)) continue;
        var segLen = Math.hypot(bx - ax, bz - az);
        if (segLen < 20) continue;
        var ux = (bx - ax) / segLen, uz = (bz - az) / segLen;
        var nx = -uz, nz = ux;
        var step = 36.0;
        var count = Math.floor((segLen - 10) / step);
        for (var k = 0; k < count; k++) {
          var along = 5.0 + (k + 0.5) * ((segLen - 10) / Math.max(1, count));
          var rx = ax + ux * along;
          var rz = az + uz * along;
          for (var side = -1; side <= 1; side += 2) {
            var off = hw + 9.4 + rand() * 1.4;
            var tx = rx + nx * side * off;
            var tz = rz + nz * side * off;
            if (!isD3Zone(tx, tz)) continue;
            var yaw = Math.atan2(-nx * side, -nz * side);
            placeTownhouse(tx, tz, yaw);
          }
        }
      }
    }

    // Pass 2: 加密湖西/迎宾/兴华/湖东/凤江街块内部“握手楼”，再现高密度潮汕自建房肌理
    var gridZones = [
      { xMin: -1360, xMax: -350, zMin: -580, zMax: 380,  step: 29.0, skip: 0.20 }, // 对岸凤江镇核心
      { xMin: -600,  xMax: 410,  zMin: 270,  zMax: 1240, step: 29.0, skip: 0.19 }, // 湖西 & 迎宾路片区
      { xMin: 430,   xMax: 1380, zMin: -460, zMax: 1240, step: 31.0, skip: 0.21 }, // 湖东 & 兴华路两侧
      { xMin: 160,   xMax: 660,  zMin: -940, zMax: -630, step: 32.0, skip: 0.22 }  // 老城北侧过渡带
    ];

    for (var zi = 0; zi < gridZones.length; zi++) {
      var gz = gridZones[zi];
      for (var gx = gz.xMin; gx <= gz.xMax; gx += gz.step) {
        for (var gzc = gz.zMin; gzc <= gz.zMax; gzc += gz.step) {
          if (rand() < gz.skip) continue;
          var cx = gx + (rand() - 0.5) * 3.0;
          var cz = gzc + (rand() - 0.5) * 3.0;
          if (!isD3Zone(cx, cz)) continue;
          var sYaw = getStreetYaw(cx, cz, 30);
          var yaw = sYaw != null ? sYaw : (rand() < 0.3 ? Math.PI * 0.5 : 0);
          placeTownhouse(cx, cz, yaw);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3. D4: 现代商住小区（棉湖大道/京棉公路/棉湖一号/棉湖新城）、校院周边及外围厂房村落
  // ---------------------------------------------------------------------------
  function buildD4NewTownAndPeriphery(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters, registry, stats, group) {
    var rand = mulberry32(202614);

    // 3层级 RepeatY 的现代塔楼立面
    var facadeSets = {
      low: {
        warm: Textures.getMaterial('modern_facade_warm', { repeatX: 2, repeatY: 1.8, roughness: 0.74 }),
        grey: Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 1.8, roughness: 0.76 })
      },
      mid: {
        warm: Textures.getMaterial('modern_facade_warm', { repeatX: 2, repeatY: 2.8, roughness: 0.74 }),
        grey: Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 2.8, roughness: 0.76 })
      },
      high: {
        warm: Textures.getMaterial('modern_facade_warm', { repeatX: 2, repeatY: 4.0, roughness: 0.74 }),
        grey: Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 4.0, roughness: 0.76 })
      }
    };
    var glassMat = Textures.getMaterial('glass_curtain', { repeatX: 2, repeatY: 2.6, roughness: 0.25, metalness: 0.35 });

    var tiers = ['low', 'mid', 'high'];
    for (var ti = 0; ti < tiers.length; ti++) {
      var fs = facadeSets[tiers[ti]];
      fs.warm.vertexColors = false;
      fs.grey.vertexColors = false;
      nightEmitters.emissiveMaterials.push(
        { material: fs.warm, dayIntensity: 0.0, duskIntensity: 1.45 },
        { material: fs.grey, dayIntensity: 0.0, duskIntensity: 1.45 }
      );
    }
    glassMat.vertexColors = false;
    nightEmitters.emissiveMaterials.push({ material: glassMat, dayIntensity: 0.0, duskIntensity: 1.35 });

    var podiumColors = [0xd6d2ca, 0xcac6be, 0xdfe2e5, 0xd4c9b8];

    function placeModernTower(cx, cz, stories, yaw, allowResidentialLanduse, isCommercialFront) {
      var w = isCommercialFront ? (24 + rand() * 8) : (19 + rand() * 7);
      var d = isCommercialFront ? (15 + rand() * 4) : (13.5 + rand() * 4);
      var r = Math.hypot(w * 0.5, d * 0.5) + 1.5;
      var occOpts = allowResidentialLanduse
        ? { includeMinorRoads: true, allowLanduseTypes: ['residential'] }
        : { includeMinorRoads: true };
      if (Geo.isOccupied(cx, cz, r * 0.78, occOpts)) return false;
      if (registry.overlaps(cx, cz, r * 0.85, 6.0)) return false;

      var fp = sampleFootprintGround(Geo, cx, cz, w * 0.5 + 1.0, d * 0.5 + 1.0, yaw);
      if (fp.maxY > 6.5 || fp.slope > 1.8) return false;

      var topY = fp.maxY + 0.14;
      var botY = fp.minY - 0.65;
      var podH = isCommercialFront ? 4.4 : (stories >= 11 ? 3.8 : 1.5);
      var totalPodH = (topY + podH) - botY;
      var podColor = podiumColors[Math.floor(rand() * podiumColors.length)];

      var tierKey = stories >= 14 ? 'high' : (stories >= 10 ? 'mid' : 'low');
      var useGlass = isCommercialFront && rand() < 0.45;
      var styleKey = rand() < 0.55 ? 'warm' : 'grey';
      var towerMat = useGlass ? glassMat : facadeSets[tierKey][styleKey];
      var bucketKey = useGlass ? 'mod_tower_glass' : ('mod_tower_' + tierKey + '_' + styleKey);

      var towerH = stories * 3.0;
      var shaftBaseY = topY + podH;
      var crownY = shaftBaseY + towerH;
      var pentH = 2.6 + rand() * 1.2;

      batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, botY + totalPodH * 0.5, cz, w + 2.4, totalPodH, d + 2.4, yaw, podColor);
      batcher.add(bucketKey, geos.box, towerMat, cx, shaftBaseY + towerH * 0.5, cz, w, towerH, d, yaw);
      batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, crownY + 0.45, cz, w + 0.9, 0.9, d + 0.9, yaw, podColor);
      batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, crownY + 0.9 + pentH * 0.5, cz, w * 0.42, pentH, d * 0.45, yaw, podColor);

      colliders.push(createObbCollider(cx, cz, w * 0.5 + 1.2, d * 0.5 + 1.2, yaw, topY, crownY + pentH));
      registry.register(cx, cz, r * 0.85);
      stats.d4++;
      return true;
    }

    // A. OSM 现代住宅小区（棉湖一号 & 棉湖新城）精确布置 11–18F 高层塔楼
    for (var lui = 0; lui < Geo.LANDUSES.length; lui++) {
      var lu = Geo.LANDUSES[lui];
      if (lu.type !== 'residential') continue;
      var ab = lu._aabb;
      for (var lx = ab[0] + 20; lx <= ab[2] - 20; lx += 44) {
        for (var lz = ab[1] + 20; lz <= ab[3] - 20; lz += 42) {
          var px = lx + (rand() - 0.5) * 6;
          var pz = lz + (rand() - 0.5) * 6;
          if (!Geo.pointInPolygon(px, pz, lu.pts)) continue;
          if (Geo.distanceToPolygon(px, pz, lu.pts) < 15) continue;
          var stories = 12 + Math.floor(rand() * 7); // 12–18层
          placeModernTower(px, pz, stories, 0, true, false);
        }
      }
    }

    // B. 棉湖大道 (Z≈1372) 与京棉公路沿线现代商住群（8–16F）
    var aveCorridors = [
      { xMin: -820, xMax: 1320, zMin: 1220, zMax: 1580, stepX: 66, stepZ: 62, highRate: 0.72 }, // 棉湖大道双侧
      { xMin: 1380, xMax: 1860, zMin: -160, zMax: 1120, stepX: 70, stepZ: 66, highRate: 0.55 }  // 京棉公路沿线
    ];

    for (var ci = 0; ci < aveCorridors.length; ci++) {
      var cor = aveCorridors[ci];
      for (var gx = cor.xMin; gx <= cor.xMax; gx += cor.stepX) {
        for (var gz = cor.zMin; gz <= cor.zMax; gz += cor.stepZ) {
          if (rand() < 0.25) continue;
          var cx = gx + (rand() - 0.5) * 6.0;
          var cz = gz + (rand() - 0.5) * 6.0;
          var nearAve = Math.abs(cz - 1372) < 65 || Math.abs(cx - 1605) < 65;
          var stories = rand() < cor.highRate ? (10 + Math.floor(rand() * 7)) : (8 + Math.floor(rand() * 3));
          var yaw = nearAve ? 0 : (rand() < 0.25 ? Math.PI * 0.5 : 0);
          placeModernTower(cx, cz, stories, yaw, true, nearAve);
        }
      }
    }

    // C. 补充非地标学校校园建筑（棉湖实验学校、揭西湖西中学、棉湖中学实验学校）
    var nonLandmarkSchools = ['棉湖实验学校', '揭西湖西中学', '棉湖中学实验学校'];
    for (var si = 0; si < Geo.LANDUSES.length; si++) {
      var slu = Geo.LANDUSES[si];
      if (slu.type !== 'school' || nonLandmarkSchools.indexOf(slu.name) === -1) continue;
      var sab = slu._aabb;
      for (var sx = sab[0] + 24; sx <= sab[2] - 24; sx += 38) {
        for (var sz = sab[1] + 22; sz <= sab[3] - 22; sz += 34) {
          if (!Geo.pointInPolygon(sx, sz, slu.pts)) continue;
          if (Geo.distanceToPolygon(sx, sz, slu.pts) < 16) continue;
          if (Geo.isOccupied(sx, sz, 13, { allowLanduseTypes: ['school'], includeMinorRoads: true })) continue;
          if (registry.overlaps(sx, sz, 13, 3.0)) continue;

          var sfp = sampleFootprintGround(Geo, sx, sz, 13, 7, 0);
          if (sfp.slope > 1.6) continue;
          var sTopY = sfp.maxY + 0.14;
          var sBotY = sfp.minY - 0.65;
          var sH = 12.0; // 4层教学楼
          batcher.add('d3_balcony_parapet', geos.box, mats.granite, sx, sBotY + (sTopY - sBotY) * 0.5, sz, 26, sTopY - sBotY, 13.5, 0, 0xd4cfc4);
          batcher.add('campus_building', geos.box, mats.campusFacade, sx, sTopY + sH * 0.5, sz, 25, sH, 12.5, 0);
          batcher.add('d3_balcony_parapet', geos.box, mats.granite, sx, sTopY + sH + 0.35, sz, 25.4, 0.7, 12.9, 0, 0xd9d4c8);

          colliders.push(createObbCollider(sx, sz, 12.5, 6.25, 0, sTopY, sTopY + sH + 0.7));
          registry.register(sx, sz, 13.5);
          stats.d4++;
        }
      }
    }

    // D. 外围轻工业蓝顶厂房大棚（沿京棉公路北段、S237 东西向及 S228 外延走廊）
    var shedClusters = [
      { cx: 1850, cz: 660,  count: 8 },
      { cx: 1920, cz: 220,  count: 6 },
      { cx: 1820, cz: -280, count: 6 }, // 东北京棉公路沿线工业大棚
      { cx: 1880, cz: -850, count: 6 }, // 东北京棉公路沿线工业大棚
      { cx: 1940, cz: -650, count: 5 },
      { cx: 2180, cz: -1450, count: 6 },
      { cx: -1620, cz: 460, count: 7 },
      { cx: -1950, cz: -120, count: 6 },
      { cx: -750, cz: -1520, count: 5 },
      { cx: -280, cz: 1920, count: 5 }
    ];

    for (var sc = 0; sc < shedClusters.length; sc++) {
      var cl = shedClusters[sc];
      for (var k = 0; k < cl.count; k++) {
        for (var att = 0; att < 8; att++) {
          var wx = cl.cx + (rand() - 0.5) * 260;
          var wz = cl.cz + (rand() - 0.5) * 200;
          var sw = 22 + rand() * 14;
          var sd = 13 + rand() * 6;
          var sr = Math.hypot(sw * 0.5, sd * 0.5) + 2;
          if (Geo.isOccupied(wx, wz, sr * 0.85, { includeMinorRoads: true })) continue;
          if (registry.overlaps(wx, wz, sr * 0.85, 2.0)) continue;

          var yaw = (rand() - 0.5) * 0.4;
          var wfp = sampleFootprintGround(Geo, wx, wz, sw * 0.5, sd * 0.5, yaw);
          if (wfp.maxY > 14.0 || wfp.slope > 2.0) continue;

          var wTopY = wfp.maxY + 0.14;
          var wBotY = wfp.minY - 0.7;
          var wH = 5.2 + rand() * 1.8;
          var rH = 2.0;

          batcher.add('d3_balcony_parapet', geos.box, mats.granite, wx, wBotY + (wTopY - wBotY) * 0.5, wz, sw + 0.8, wTopY - wBotY, sd + 0.8, yaw, 0xcac6be);
          batcher.add('old_wall_white', geos.box, mats.whiteWall, wx, wTopY + wH * 0.5, wz, sw, wH, sd, yaw, 0xe2e5e8);
          batcher.add('d3_sunshade_roof', geos.roof, mats.blueMetalRoof, wx, wTopY + wH, wz, sw, rH, sd, yaw);
          batcher.add('old_gable_white', geos.gable, mats.whiteWall, wx, wTopY + wH, wz, sw - 0.3, rH, sd - 0.2, yaw, 0xe2e5e8);

          colliders.push(createObbCollider(wx, wz, sw * 0.5, sd * 0.5, yaw, wTopY, wTopY + wH + rH));
          registry.register(wx, wz, sr * 0.85);
          stats.d4++;
          break;
        }
      }
    }

    // E. 外围粤东乡村灰瓦/红砖聚落（凤江外围、东园北岸、东北京棉公路沿线、南郊）
    var villageCenters = [
      { cx: -1580, cz: -520, count: 10 },
      { cx: -920,  cz: -1020, count: 10 },
      { cx: -320,  cz: -1250, count: 9 },
      { cx: 520,   cz: -1540, count: 9 },
      { cx: 1220,  cz: -920,  count: 10 },
      { cx: 1620,  cz: -520,  count: 10 }, // 东北京棉公路沿线村落
      { cx: 1920,  cz: -120,  count: 10 }, // 东北京棉公路东侧聚落
      { cx: 1620,  cz: -950,  count: 9 },
      { cx: 1920,  cz: 360,   count: 9 },
      { cx: -1150, cz: 780,   count: 9 },
      { cx: 1180,  cz: 1860,  count: 9 },
      { cx: 360,   cz: 1680,  count: 9 }
    ];

    for (var vc = 0; vc < villageCenters.length; vc++) {
      var vcl = villageCenters[vc];
      for (var vi = 0; vi < vcl.count; vi++) {
        for (var vatt = 0; vatt < 8; vatt++) {
          var vx = vcl.cx + (rand() - 0.5) * 280;
          var vz = vcl.cz + (rand() - 0.5) * 240;
          if (Geo.isOccupied(vx, vz, 8.0, { includeMinorRoads: true })) continue;
          if (registry.overlaps(vx, vz, 7.5, 1.5)) continue;

          var vw = 10.0 + rand() * 3.0;
          var vd = 7.8 + rand() * 2.2;
          var vyaw = (rand() > 0.5 ? 0 : Math.PI * 0.5) + (rand() - 0.5) * 0.2;
          var vfp = sampleFootprintGround(Geo, vx, vz, vw * 0.5, vd * 0.5, vyaw);
          if (vfp.maxY > 13.0 || vfp.slope > 1.8) continue;

          var vTopY = vfp.maxY + 0.14;
          var vBotY = vfp.minY - 0.7;
          var vWallH = rand() > 0.52 ? 5.6 : 3.6;
          var vRidgeH = 1.65;
          var useRed = rand() > 0.65;

          batcher.add('stone_plinth', geos.box, mats.stonePaving, vx, vBotY + (vTopY - vBotY) * 0.5, vz, vw + 0.6, vTopY - vBotY, vd + 0.6, vyaw);
          if (useRed) {
            batcher.add('old_wall_redbrick', geos.box, mats.redBrick, vx, vTopY + vWallH * 0.5, vz, vw, vWallH, vd, vyaw);
            batcher.add('old_gable_brick', geos.gable, mats.greyBrick, vx, vTopY + vWallH, vz, vw - 0.2, vRidgeH, vd - 0.2, vyaw);
          } else {
            batcher.add('old_wall_white', geos.box, mats.whiteWall, vx, vTopY + vWallH * 0.5, vz, vw, vWallH, vd, vyaw, 0xf2ece0);
            batcher.add('old_gable_white', geos.gable, mats.whiteWall, vx, vTopY + vWallH, vz, vw - 0.2, vRidgeH, vd - 0.2, vyaw, 0xf2ece0);
          }
          batcher.add('old_grey_roof', geos.roof, mats.greyTile, vx, vTopY + vWallH, vz, vw, vRidgeH, vd, vyaw);

          colliders.push(createObbCollider(vx, vz, vw * 0.5, vd * 0.5, vyaw, vTopY, vTopY + vWallH + vRidgeH));
          registry.register(vx, vz, 7.5);
          stats.d4++;
          break;
        }
      }
    }

    // F. 外围农田水网拼块（顺应地面高度采样，避免覆盖住宅与公路）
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
      for (var gzi = 0; gzi < segs; gzi++) {
        for (var gxi = 0; gxi < segs; gxi++) {
          var a = base + gzi * stride + gxi;
          var b = a + 1;
          var c = a + stride;
          var d = c + 1;
          farmIdx.push(a, c, b, b, c, d);
        }
      }
    }

    var farmZones = [
      { xMin: -2100, xMax: 1600, zMin: -2200, zMax: -1000 },
      { xMin: 1650,  xMax: 2250, zMin: -800,  zMax: 1050 },
      { xMin: -2150, xMax: -1100, zMin: 200,  zMax: 1550 },
      { xMin: -700,  xMax: 1450, zMin: 1750,  zMax: 2250 }
    ];

    for (var fz = 0; fz < farmZones.length; fz++) {
      var fzn = farmZones[fz];
      for (var fx = fzn.xMin; fx <= fzn.xMax; fx += 100) {
        for (var fzCoord = fzn.zMin; fzCoord <= fzn.zMax; fzCoord += 100) {
          if (rand() < 0.38) continue;
          var px = fx + (rand() - 0.5) * 18;
          var pz = fzCoord + (rand() - 0.5) * 18;
          if (Geo.isOccupied(px, pz, 28, { includeMinorRoads: true })) continue;
          if (registry.overlaps(px, pz, 26, 2)) continue;
          var ffp = sampleFootprintGround(Geo, px, pz, 24, 24, 0);
          if (ffp.maxY > 9.5 || ffp.slope > 2.4) continue;
          addTerrainConformingPatch(px, pz, 48 + rand() * 12, 48 + rand() * 12, 0.08);
          registry.register(px, pz, 25);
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

    var qilouArchMat = Textures.getMaterial('qilou_arch_facade', { repeatX: 1, repeatY: 1, roughness: 0.78 });
    var chaoshanWarmMat = Textures.getMaterial('chaoshan_tile_wall_warm', { repeatX: 1, repeatY: 1.25, roughness: 0.74 });
    var chaoshanCoolMat = Textures.getMaterial('chaoshan_tile_wall_cool', { repeatX: 1, repeatY: 1.25, roughness: 0.74 });
    var campusMat = Textures.getMaterial('campus_facade', { repeatX: 3, repeatY: 1, roughness: 0.78 });
    var lanternMat = new THREE.MeshStandardMaterial({
      color: 0xd93526,
      emissive: new THREE.Color(0xff5a28),
      emissiveIntensity: 0.15,
      roughness: 0.4,
      vertexColors: false
    });

    qilouArchMat.vertexColors = false;
    chaoshanWarmMat.vertexColors = false;
    chaoshanCoolMat.vertexColors = false;
    campusMat.vertexColors = false;

    nightEmitters.emissiveMaterials.push(
      { material: qilouArchMat, dayIntensity: 0.0, duskIntensity: 1.4 },
      { material: chaoshanWarmMat, dayIntensity: 0.0, duskIntensity: 1.3 },
      { material: chaoshanCoolMat, dayIntensity: 0.0, duskIntensity: 1.3 },
      { material: campusMat, dayIntensity: 0.0, duskIntensity: 1.2 },
      { material: lanternMat, dayIntensity: 0.15, duskIntensity: 2.3 }
    );

    var mats = {
      whiteWall: Textures.getMaterial('white_plaster', { repeatX: 2, repeatY: 1, roughness: 0.88, unique: true }),
      whiteWallTall: Textures.getMaterial('white_plaster', { repeatX: 2, repeatY: 2, roughness: 0.86, unique: true }),
      sanhetuWall: Textures.getMaterial('sanhetu_wall', { repeatX: 2, repeatY: 1, roughness: 0.88, unique: true }),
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
      qilouArch: qilouArchMat,
      chaoshanWarm: chaoshanWarmMat,
      chaoshanCool: chaoshanCoolMat,
      campusFacade: campusMat,
      lantern: lanternMat,
      blueMetalRoof: new THREE.MeshStandardMaterial({ color: 0x2e6494, roughness: 0.48, metalness: 0.42, vertexColors: false }),
      blueTank: new THREE.MeshStandardMaterial({ color: 0x1b6bc2, roughness: 0.36, metalness: 0.14, vertexColors: false }),
      steelTank: new THREE.MeshStandardMaterial({ color: 0xd0d7df, roughness: 0.24, metalness: 0.78, vertexColors: false })
    };

    var geos = {
      box: new THREE.BoxGeometry(1, 1, 1),
      cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 6, 1),
      lantern: new THREE.IcosahedronGeometry(0.5, 0),
      roof: createUnitPitchedRoofGeometry(THREE, 1.06, 1.12),
      gable: createUnitGablePrismGeometry(THREE),
      qilouBay: createUnitQilouBayGeometry(THREE)
    };

    var batcher = createInstanceBatcher(THREE);
    var registry = createSpatialRegistry(18);
    var getStreetYaw = createStreetYawLookup(Geo);
    var stats = { d1: 0, d2: 0, d3: 0, d4: 0 };

    buildD1AndD2OldTown(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters, registry, stats, getStreetYaw);
    buildD3TownhouseDistrict(THREE, Geo, Textures, batcher, geos, mats, colliders, registry, stats, getStreetYaw);
    buildD4NewTownAndPeriphery(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters, registry, stats, group);

    var noShadowKeys = new Set(['stone_plinth', 'old_lantern', 'old_qianci', 'old_wood_door', 'd3_tank_blue', 'd3_tank_steel']);
    batcher.flushTo(group, true, true, noShadowKeys);
    group.userData.buildingStats = stats;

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
