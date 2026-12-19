(function (global) {
  'use strict';

  var MianhuApp = (global.MianhuApp = global.MianhuApp || {});

  function subdividePolyline(points, maxStep) {
    var out = [];
    var cumDist = 0;
    for (var i = 0; i < points.length - 1; i++) {
      var ax = points[i][0], az = points[i][1];
      var bx = points[i + 1][0], bz = points[i + 1][1];
      var segLen = Math.hypot(bx - ax, bz - az);
      var steps = Math.max(1, Math.ceil(segLen / maxStep));
      for (var s = 0; s < steps; s++) {
        var t = s / steps;
        var px = ax + (bx - ax) * t;
        var pz = az + (bz - az) * t;
        if (out.length > 0) {
          var prev = out[out.length - 1];
          cumDist += Math.hypot(px - prev.x, pz - prev.z);
        }
        out.push({ x: px, z: pz, dist: cumDist, segIdx: i, t: t });
      }
    }
    var last = points[points.length - 1];
    if (out.length > 0) {
      var pLast = out[out.length - 1];
      cumDist += Math.hypot(last[0] - pLast.x, last[1] - pLast.z);
    }
    out.push({ x: last[0], z: last[1], dist: cumDist, segIdx: Math.max(0, points.length - 2), t: 1.0 });
    return out;
  }

  function computePointNormals(pts) {
    var normals = [];
    for (var i = 0; i < pts.length; i++) {
      var prev = i > 0 ? pts[i - 1] : pts[0];
      var curr = pts[i];
      var next = i < pts.length - 1 ? pts[i + 1] : pts[pts.length - 1];
      var d1x = curr.x - prev.x;
      var d1z = curr.z - prev.z;
      var l1 = Math.hypot(d1x, d1z);
      var d2x = next.x - curr.x;
      var d2z = next.z - curr.z;
      var l2 = Math.hypot(d2x, d2z);

      var tx, tz;
      if (l1 > 1e-4 && l2 > 1e-4) {
        tx = d1x / l1 + d2x / l2;
        tz = d1z / l1 + d2z / l2;
        var tl = Math.hypot(tx, tz);
        if (tl > 1e-4) {
          tx /= tl;
          tz /= tl;
        } else {
          tx = d2x / l2;
          tz = d2z / l2;
        }
      } else if (l2 > 1e-4) {
        tx = d2x / l2;
        tz = d2z / l2;
      } else {
        tx = d1x / (l1 || 1);
        tz = d1z / (l1 || 1);
      }

      var nx = -tz;
      var nz = tx;
      var scale = 1.0;
      if (l1 > 1e-4 && l2 > 1e-4) {
        var n1x = -(d1z / l1);
        var n1z = d1x / l1;
        var dot = nx * n1x + nz * n1z;
        if (dot > 0.55) {
          scale = Math.min(1.5, 1.0 / dot);
        }
      }
      normals.push({ x: nx * scale, z: nz * scale, tx: tx, tz: tz });
    }
    return normals;
  }

  function getTierOffset(tier) {
    if (tier === 1) return 0.118;
    if (tier === 2) return 0.108;
    if (tier === 3) return 0.098;
    return 0.078; // minor alleys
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

  // 高效 BufferGeometry 合并桶（自动统一 position / normal / uv 与索引）
  function createMergeBucket(hasUv) {
    return {
      pos: [],
      norm: [],
      uv: hasUv !== false ? [] : null,
      idx: []
    };
  }

  function appendRawArrays(bucket, positions, normals, uvs, indices) {
    var base = bucket.pos.length / 3;
    for (var i = 0; i < positions.length; i++) bucket.pos.push(positions[i]);
    if (normals) {
      for (var n = 0; n < normals.length; n++) bucket.norm.push(normals[n]);
    }
    if (bucket.uv) {
      if (uvs) {
        for (var u = 0; u < uvs.length; u++) bucket.uv.push(uvs[u]);
      } else {
        var vCnt = positions.length / 3;
        for (var k = 0; k < vCnt; k++) bucket.uv.push(0, 0);
      }
    }
    if (indices) {
      for (var j = 0; j < indices.length; j++) bucket.idx.push(base + indices[j]);
    } else {
      var vc = positions.length / 3;
      for (var j2 = 0; j2 < vc; j2++) bucket.idx.push(base + j2);
    }
  }

  function appendGeometryTransformed(bucket, geo, cx, cy, cz, rotY) {
    var pAttr = geo.attributes.position;
    var nAttr = geo.attributes.normal;
    var uAttr = geo.attributes.uv;
    var index = geo.index;
    var base = bucket.pos.length / 3;
    var cosR = Math.cos(rotY || 0);
    var sinR = Math.sin(rotY || 0);

    for (var i = 0; i < pAttr.count; i++) {
      var lx = pAttr.getX(i), ly = pAttr.getY(i), lz = pAttr.getZ(i);
      bucket.pos.push(
        cx + lx * cosR + lz * sinR,
        cy + ly,
        cz - lx * sinR + lz * cosR
      );
      if (nAttr) {
        var nx = nAttr.getX(i), ny = nAttr.getY(i), nz = nAttr.getZ(i);
        bucket.norm.push(
          nx * cosR + nz * sinR,
          ny,
          -nx * sinR + nz * cosR
        );
      } else {
        bucket.norm.push(0, 1, 0);
      }
      if (bucket.uv) {
        bucket.uv.push(uAttr ? uAttr.getX(i) : 0, uAttr ? uAttr.getY(i) : 0);
      }
    }
    if (index) {
      for (var k = 0; k < index.count; k++) bucket.idx.push(base + index.getX(k));
    } else {
      for (var k2 = 0; k2 < pAttr.count; k2++) bucket.idx.push(base + k2);
    }
  }

  function finalizeBucketMesh(THREE, bucket, material, name, castShadow, receiveShadow) {
    if (!bucket || bucket.pos.length === 0) return null;
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.pos, 3));
    if (bucket.norm.length === bucket.pos.length) {
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.norm, 3));
    }
    if (bucket.uv && bucket.uv.length > 0) {
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uv, 2));
    }
    if (bucket.idx.length > 0) {
      geo.setIndex(bucket.idx);
    }
    if (bucket.norm.length !== bucket.pos.length) {
      geo.computeVertexNormals();
    }
    var mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    mesh.castShadow = !!castShadow;
    mesh.receiveShadow = receiveShadow !== false;
    return mesh;
  }

  // ---------------------------------------------------------------------------
  // 1. 地面道路网 & OSM 次级街巷网（合并批处理）
  // ---------------------------------------------------------------------------
  function appendRoadRibbon(THREE, Geo, bucket, points, width, yOff, uvScaleU, uvScaleV, maxStep, skirtDrop) {
    var pts = subdividePolyline(points, maxStep || 12);
    var normals = computePointNormals(pts);
    var hw = width * 0.5;
    var drop = skirtDrop != null ? skirtDrop : 0.35;

    var positions = [];
    var uvs = [];
    var indices = [];

    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      var n = normals[i];
      var lx = p.x + n.x * hw;
      var lz = p.z + n.z * hw;
      var rx = p.x - n.x * hw;
      var rz = p.z - n.z * hw;

      var yC = Geo.getGroundHeight(p.x, p.z);
      var yL = Math.max(yC, Geo.getGroundHeight(lx, lz)) + yOff;
      var yR = Math.max(yC, Geo.getGroundHeight(rx, rz)) + yOff;
      var yMid = (yL + yR) * 0.5;

      var vCoord = p.dist / uvScaleV;
      positions.push(
        lx, yMid - drop, lz,
        lx, yMid, lz,
        rx, yMid, rz,
        rx, yMid - drop, rz
      );
      uvs.push(
        0, vCoord,
        0, vCoord,
        uvScaleU, vCoord,
        uvScaleU, vCoord
      );

      if (i < pts.length - 1) {
        var b0 = i * 4;
        var b1 = (i + 1) * 4;
        indices.push(b0 + 1, b1 + 1, b0 + 2, b0 + 2, b1 + 1, b1 + 2);
        indices.push(b0 + 0, b1 + 0, b0 + 1, b0 + 1, b1 + 0, b1 + 1);
        indices.push(b0 + 2, b1 + 2, b0 + 3, b0 + 3, b1 + 2, b1 + 3);
      }
    }

    var tempGeo = new THREE.BufferGeometry();
    tempGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    tempGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    tempGeo.setIndex(indices);
    tempGeo.computeVertexNormals();
    appendGeometryTransformed(bucket, tempGeo, 0, 0, 0, 0);
  }

  function buildMinorRoads(THREE, Geo, oldAlleyBucket, pavedBucket) {
    var minors = Geo.OSM_MINOR_ROADS || [];
    for (var i = 0; i < minors.length; i++) {
      var mr = minors[i];
      if (!mr.pts || mr.pts.length < 2) continue;
      // 跳过已在 ROADS 显式建模为跨溪桥的 OSM br=1 短段，防止路面压水
      if (mr.br) continue;

      var midPt = mr.pts[Math.floor(mr.pts.length * 0.5)];
      var rInfo = Geo.getRiverInfo(midPt[0], midPt[1]);
      var isOldTown =
        rInfo.side > 0 &&
        midPt[0] >= -80 && midPt[0] <= 660 &&
        midPt[1] >= -620 && midPt[1] <= 320;

      var width = mr.width || (mr.hw === 'service' ? 3.6 : mr.hw === 'unclassified' ? 5.4 : 4.6);
      if (isOldTown) {
        appendRoadRibbon(THREE, Geo, oldAlleyBucket, mr.pts, width, 0.080, Math.max(1, width / 3.5), 4.5, 16, 0.28);
      } else {
        appendRoadRibbon(THREE, Geo, pavedBucket, mr.pts, width, 0.074, 1.0, 12.0, 18, 0.28);
      }
    }
  }

  function buildIntersectionPadsAndCrosswalks(THREE, Geo, historicBucket, asphaltPlainBucket) {
    var nodeMap = new Map();
    for (var i = 0; i < Geo.ROADS.length; i++) {
      var road = Geo.ROADS[i];
      if (road.isBridge) continue;
      for (var j = 0; j < road.points.length; j++) {
        var pt = road.points[j];
        var key = pt[0] + ',' + pt[1];
        if (!nodeMap.has(key)) {
          nodeMap.set(key, { x: pt[0], z: pt[1], roads: [] });
        }
        nodeMap.get(key).roads.push({ road: road, ptIdx: j });
      }
    }

    var cylCache = new Map();
    nodeMap.forEach(function (entry) {
      if (entry.roads.length < 2) return;
      var bestTier = 3;
      var maxW = 0;
      var allHistoric = true;
      for (var k = 0; k < entry.roads.length; k++) {
        var r = entry.roads[k].road;
        if (r.tier < bestTier) bestTier = r.tier;
        if (r.width > maxW) maxW = r.width;
        if (!r.isHistoric) allHistoric = false;
      }
      var gy = Geo.getGroundHeight(entry.x, entry.z) + getTierOffset(bestTier) + 0.002;
      var radKey = maxW.toFixed(1);
      var padGeo = cylCache.get(radKey);
      if (!padGeo) {
        padGeo = new THREE.CylinderGeometry(maxW * 0.50, maxW * 0.50, 0.22, 16);
        cylCache.set(radKey, padGeo);
      }
      appendGeometryTransformed(
        allHistoric ? historicBucket : asphaltPlainBucket,
        padGeo,
        entry.x,
        gy - 0.11,
        entry.z,
        0
      );
    });

    // 主要路口斑马线贴花
    var cwMat = new THREE.MeshStandardMaterial({
      color: 0xf0f2f4,
      roughness: 0.72,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });

    var cwJunctions = [
      Geo.NODES.YINGBIN_MIANHU,
      Geo.NODES.HUXI_MIANHU,
      Geo.NODES.HUDONG_MIANHU,
      Geo.NODES.XINGHUA_MIANHU,
      Geo.NODES.HUANCHENG_DAOJIANG,
      Geo.NODES.NANMEN_DAOJIANG,
      Geo.NODES.HUXI_DAOJIANG,
      Geo.NODES.HUDONG_DAOJIANG,
      Geo.NODES.XINGHUA_DAOJIANG,
      Geo.NODES.YINGBIN_RING,
      Geo.NODES.YANJIANG_JIEFANG,
      Geo.NODES.DAOJIANG_E_OUT,
      Geo.NODES.XINGHUA_N
    ];

    var cwPositions = [];
    var cwNormals = [];
    var cwIndices = [];

    function addStripeQuad(cx, cz, ux, uz, nx, nz, halfL, halfW, y) {
      var b = cwPositions.length / 3;
      cwPositions.push(
        cx - ux * halfL + nx * halfW, y, cz - uz * halfL + nz * halfW,
        cx - ux * halfL - nx * halfW, y, cz - uz * halfL - nz * halfW,
        cx + ux * halfL - nx * halfW, y, cz + uz * halfL - nz * halfW,
        cx + ux * halfL + nx * halfW, y, cz + uz * halfL + nz * halfW
      );
      for (var v = 0; v < 4; v++) cwNormals.push(0, 1, 0);
      cwIndices.push(b, b + 2, b + 1, b, b + 3, b + 2);
    }

    for (var jIdx = 0; jIdx < cwJunctions.length; jIdx++) {
      var jPt = cwJunctions[jIdx];
      if (!jPt) continue;
      var jKey = jPt[0] + ',' + jPt[1];
      var info = nodeMap.get(jKey);
      if (!info) continue;

      for (var rIdx = 0; rIdx < info.roads.length; rIdx++) {
        var item = info.roads[rIdx];
        var rd = item.road;
        if (rd.width < 8) continue;
        var pIdx = item.ptIdx;
        var neighbors = [];
        if (pIdx > 0) neighbors.push(rd.points[pIdx - 1]);
        if (pIdx < rd.points.length - 1) neighbors.push(rd.points[pIdx + 1]);

        for (var nIdx = 0; nIdx < neighbors.length; nIdx++) {
          var nb = neighbors[nIdx];
          var dx = nb[0] - jPt[0];
          var dz = nb[1] - jPt[1];
          var dLen = Math.hypot(dx, dz);
          if (dLen < 24) continue;
          var ux = dx / dLen;
          var uz = dz / dLen;
          var nx = -uz;
          var nz = ux;

          var offsetDist = Math.max(11.5, rd.width * 0.65);
          var cx = jPt[0] + ux * offsetDist;
          var cz = jPt[1] + uz * offsetDist;
          var yTop = Geo.getGroundHeight(cx, cz) + getTierOffset(rd.tier) + 0.012;

          var usableW = rd.width - 2.4;
          var stripeCount = Math.max(3, Math.floor(usableW / 1.55));
          var stepW = usableW / stripeCount;
          for (var s = 0; s < stripeCount; s++) {
            var lat = -usableW * 0.5 + (s + 0.5) * stepW;
            if (rd.hasMedian && Math.abs(lat) < 1.5) continue;
            addStripeQuad(cx + nx * lat, cz + nz * lat, ux, uz, nx, nz, 1.85, 0.34, yTop);
          }
        }
      }
    }

    if (cwPositions.length === 0) return null;
    var cwGeo = new THREE.BufferGeometry();
    cwGeo.setAttribute('position', new THREE.Float32BufferAttribute(cwPositions, 3));
    cwGeo.setAttribute('normal', new THREE.Float32BufferAttribute(cwNormals, 3));
    cwGeo.setIndex(cwIndices);
    var cwMesh = new THREE.Mesh(cwGeo, cwMat);
    cwMesh.name = 'road_crosswalks';
    cwMesh.receiveShadow = true;
    return cwMesh;
  }

  function buildMedians(THREE, Geo, graniteBucket, turfBucket, colliders) {
    for (var ri = 0; ri < Geo.ROADS.length; ri++) {
      var road = Geo.ROADS[ri];
      if (!road.hasMedian || road.isBridge) continue;

      var medianW = road.width >= 26 ? 2.4 : 1.5;
      var turfW = medianW - 0.45;
      var pts = road.points;

      for (var i = 0; i < pts.length - 1; i++) {
        var a = pts[i], b = pts[i + 1];
        var dx = b[0] - a[0], dz = b[1] - a[1];
        var len = Math.hypot(dx, dz);
        var trim = 18.0;
        if (len <= trim * 2 + 10) continue;

        var ux = dx / len, uz = dz / len;
        var yaw = Math.atan2(dx, dz);
        var steps = Math.max(1, Math.ceil((len - trim * 2) / 42));
        var usableLen = len - trim * 2;
        var subLen = usableLen / steps;

        var curbGeo = new THREE.BoxGeometry(medianW, 0.34, subLen - 0.6);
        var turfGeo = new THREE.BoxGeometry(turfW, 0.08, subLen - 1.1);

        for (var s = 0; s < steps; s++) {
          var dMid = trim + (s + 0.5) * subLen;
          var mx = a[0] + ux * dMid;
          var mz = a[1] + uz * dMid;
          // 跳过跨溪桥或水域附近
          if (Geo.getCanalDistance(mx, mz) < 20) continue;
          var gy = Geo.getGroundHeight(mx, mz) + getTierOffset(road.tier);

          appendGeometryTransformed(graniteBucket, curbGeo, mx, gy + 0.10, mz, yaw);
          appendGeometryTransformed(turfBucket, turfGeo, mx, gy + 0.28, mz, yaw);
          colliders.push(createObbCollider(mx, mz, medianW * 0.5 + 0.05, subLen * 0.5, yaw, gy - 0.2, gy + 0.6));
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 1B. 主城区花岗岩人行道与路缘石（严格净空避让桥跨、路口、地标与骑楼柱廊）
  // ---------------------------------------------------------------------------
  function buildUrbanSidewalksAndCurbs(THREE, Geo, sidewalkBucket, curbBucket) {
    var specs = {
      jiefang:    { inner: 4.75, outer: 5.30, isCurbDrain: true },
      nanmen:     { inner: 3.75, outer: 5.05, isCurbDrain: false },
      hubin_w:    { inner: 4.50, outer: 6.30, isCurbDrain: false },
      daojiang_w: { inner: 8.00, outer: 10.00, isCurbDrain: false },
      yingbin:    { inner: 7.00, outer: 9.00, isCurbDrain: false },
      xinghua:    { inner: 7.50, outer: 9.50, isCurbDrain: false },
      mianhu_ave: { inner: 14.00, outer: 16.20, isCurbDrain: false }
    };

    // 预计算主路交叉口圆盘范围
    var nodeMap = new Map();
    for (var ri = 0; ri < Geo.ROADS.length; ri++) {
      var rd = Geo.ROADS[ri];
      if (rd.isBridge) continue;
      for (var pi = 0; pi < rd.points.length; pi++) {
        var pt = rd.points[pi];
        var key = pt[0] + ',' + pt[1];
        if (!nodeMap.has(key)) nodeMap.set(key, { x: pt[0], z: pt[1], count: 0, maxW: 0 });
        var ent = nodeMap.get(key);
        ent.count++;
        if (rd.width > ent.maxW) ent.maxW = rd.width;
      }
    }
    var junctions = [];
    nodeMap.forEach(function (ent) {
      if (ent.count >= 2) junctions.push({ x: ent.x, z: ent.z, r: ent.maxW * 0.5 + 2.8 });
    });

    // 预计算桥跨与引道列表
    var bridgeRoads = [];
    for (var bi = 0; bi < Geo.ROADS.length; bi++) {
      if (Geo.ROADS[bi].isBridge) bridgeRoads.push(Geo.ROADS[bi]);
    }

    // 预计算非山体地标 OBB 列表
    var lmObbs = [];
    for (var li = 0; li < Geo.LANDMARKS.length; li++) {
      var lm = Geo.LANDMARKS[li];
      if (lm.category === 'mountain') continue;
      lmObbs.push(lm);
    }

    // 预计算次级街巷 AABB，快速排除街巷交汇口
    var minorList = [];
    var minors = Geo.OSM_MINOR_ROADS || [];
    for (var mi = 0; mi < minors.length; mi++) {
      var mr = minors[mi];
      if (mr.br || !mr.pts || mr.pts.length < 2) continue;
      var minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (var mp = 0; mp < mr.pts.length; mp++) {
        var px = mr.pts[mp][0], pz = mr.pts[mp][1];
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
      }
      var hwM = mr._halfW || (mr.width ? mr.width * 0.5 : 2.3);
      minorList.push({ pts: mr.pts, hw: hwM, aabb: [minX - 6, minZ - 6, maxX + 6, maxZ + 6] });
    }

    function isSidewalkClear(px, pz, roadId) {
      // 主城区核心及棉湖大道城市段范围
      if (px < -870 || px > 1420 || pz < -620 || pz > 1450) return false;
      if (roadId === 'mianhu_ave' && px < -840) return false;

      // 1) 跳过水域（榕江南河、云湖、湖东溪流）
      var rInfo = Geo.getRiverInfo(px, pz);
      if (rInfo.inside || rInfo.signedDist < 7.0) return false;
      if (Geo.isInYunhu(px, pz, 1.5)) return false;
      if (Geo.getCanalDistance(px, pz) < Geo.CANAL_HALF_WIDTH + 1.8) return false;

      // 2) 跳过桥梁及引道
      for (var b = 0; b < bridgeRoads.length; b++) {
        var br = bridgeRoads[b];
        var ab = br._aabb;
        if (ab && (px < ab[0] || px > ab[2] || pz < ab[1] || pz > ab[3])) continue;
        var brClr = br.width * 0.5 + (br.isCreekBridge ? 4.5 : 8.5);
        if (Geo.closestOnPolyline(px, pz, br.points).dist < brClr) return false;
      }

      // 3) 跳过主路交叉口圆盘与其它主路路面
      for (var j = 0; j < junctions.length; j++) {
        var jc = junctions[j];
        if (Math.hypot(px - jc.x, pz - jc.z) < jc.r) return false;
      }
      for (var o = 0; o < Geo.ROADS.length; o++) {
        var ord = Geo.ROADS[o];
        if (ord.id === roadId || ord.isBridge) continue;
        var oab = ord._aabb;
        if (oab && (px < oab[0] || px > oab[2] || pz < oab[1] || pz > oab[3])) continue;
        if (Geo.closestOnPolyline(px, pz, ord.points).dist < ord.width * 0.5 + 0.5) return false;
      }

      // 4) 跳过支路街巷交汇口
      for (var m = 0; m < minorList.length; m++) {
        var ml = minorList[m];
        if (px < ml.aabb[0] || px > ml.aabb[2] || pz < ml.aabb[1] || pz > ml.aabb[3]) continue;
        if (Geo.closestOnPolyline(px, pz, ml.pts).dist < ml.hw + 0.45) return false;
      }

      // 5) 跳过地标 OBB 占用（等效 isOccupied(..., 0.2, { allowShoulder: false }) 地标台基部分）
      for (var l = 0; l < lmObbs.length; l++) {
        var lm = lmObbs[l];
        var lab = lm._aabb;
        if (px < lab[0] || px > lab[2] || pz < lab[1] || pz > lab[3]) continue;
        var dx = px - lm.x;
        var dz = pz - lm.z;
        var lx = dx * lm._cosNeg - dz * lm._sinNeg;
        var lz = dx * lm._sinNeg + dz * lm._cosNeg;
        if (Math.abs(lx) < lm.halfW + 0.25 && Math.abs(lz) < lm.halfD + 0.25) return false;
      }

      // 6) 跳过沿江老码头与南门大街北口石牌坊柱墩（覆盖 ±4.85m 外柱基座）
      if (Math.hypot(px - 55, pz - (-295)) < 18.0) return false;
      if (roadId === 'nanmen' && Math.hypot(px - 249.7, pz - (-342.0)) < 5.5) return false;

      return true;
    }

    function emitSidewalkStrip(bucket, runPts, roadHw, innerOff, outerOff, yOffsetAboveRoad, tierOff, skirtDrop) {
      if (runPts.length < 2) return;
      var pos = [];
      var uvs = [];
      var idx = [];
      var stripW = Math.max(0.15, outerOff - innerOff);

      for (var i = 0; i < runPts.length; i++) {
        var st = runPts[i];
        var lx = st.x + st.nx * roadHw;
        var lz = st.z + st.nz * roadHw;
        var rx = st.x - st.nx * roadHw;
        var rz = st.z - st.nz * roadHw;
        var yC = Geo.getGroundHeight(st.x, st.z);
        var yMidRoad = (Math.max(yC, Geo.getGroundHeight(lx, lz)) + Math.max(yC, Geo.getGroundHeight(rx, rz))) * 0.5 + tierOff;

        var inX = st.x + st.nx * st.side * innerOff;
        var inZ = st.z + st.nz * st.side * innerOff;
        var outX = st.x + st.nx * st.side * outerOff;
        var outZ = st.z + st.nz * st.side * outerOff;
        var yTop = Math.max(yMidRoad + yOffsetAboveRoad, Geo.getGroundHeight(outX, outZ) + 0.07);
        var yBot = yTop - skirtDrop;

        pos.push(
          inX, yBot, inZ,
          inX, yTop, inZ,
          outX, yTop, outZ,
          outX, yBot, outZ
        );
        var vCoord = st.dist / 2.2;
        var uMax = Math.max(0.4, stripW / 1.4);
        uvs.push(
          0, vCoord,
          0, vCoord,
          uMax, vCoord,
          uMax, vCoord
        );

        if (i < runPts.length - 1) {
          var b0 = i * 4;
          var b1 = (i + 1) * 4;
          if (st.side > 0) {
            idx.push(b0 + 1, b1 + 1, b0 + 2, b0 + 2, b1 + 1, b1 + 2);
            idx.push(b0 + 0, b1 + 0, b0 + 1, b0 + 1, b1 + 0, b1 + 1);
            idx.push(b0 + 2, b1 + 2, b0 + 3, b0 + 3, b1 + 2, b1 + 3);
          } else {
            idx.push(b0 + 2, b1 + 2, b0 + 1, b0 + 1, b1 + 2, b1 + 1);
            idx.push(b0 + 1, b1 + 1, b0 + 0, b0 + 0, b1 + 1, b1 + 0);
            idx.push(b0 + 3, b1 + 3, b0 + 2, b0 + 2, b1 + 3, b1 + 2);
          }
        }
      }

      // 两端封口避免悬空切面
      var lastB = (runPts.length - 1) * 4;
      if (runPts[0].side > 0) {
        idx.push(0, 1, 2, 0, 2, 3);
        idx.push(lastB + 2, lastB + 1, lastB + 0, lastB + 3, lastB + 2, lastB + 0);
      } else {
        idx.push(2, 1, 0, 3, 2, 0);
        idx.push(lastB + 0, lastB + 1, lastB + 2, lastB + 0, lastB + 2, lastB + 3);
      }

      var tempGeo = new THREE.BufferGeometry();
      tempGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      tempGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      tempGeo.setIndex(idx);
      tempGeo.computeVertexNormals();
      appendGeometryTransformed(bucket, tempGeo, 0, 0, 0, 0);
    }

    var targetIds = Object.keys(specs);
    for (var ti = 0; ti < targetIds.length; ti++) {
      var rId = targetIds[ti];
      var road = Geo.getRoadById(rId);
      if (!road || road.isBridge) continue;

      var spec = specs[rId];
      var pts = subdividePolyline(road.points, 5.0);
      var norms = computePointNormals(pts);
      var roadHw = road.width * 0.5;
      var tierOff = getTierOffset(road.tier);
      var curbW = spec.isCurbDrain ? 0.17 : 0.22;

      for (var side = -1; side <= 1; side += 2) {
        var run = [];
        for (var k = 0; k < pts.length; k++) {
          var p = pts[k];
          var nm = norms[k];
          var midOff = (spec.inner + spec.outer) * 0.5;
          var cx = p.x + nm.x * side * midOff;
          var cz = p.z + nm.z * side * midOff;
          var inCheckX = p.x + nm.x * side * (spec.inner + 0.12);
          var inCheckZ = p.z + nm.z * side * (spec.inner + 0.12);
          var outCheckX = p.x + nm.x * side * (spec.outer - 0.08);
          var outCheckZ = p.z + nm.z * side * (spec.outer - 0.08);

          var ok = isSidewalkClear(cx, cz, rId) &&
                   isSidewalkClear(inCheckX, inCheckZ, rId) &&
                   isSidewalkClear(outCheckX, outCheckZ, rId);

          if (ok) {
            run.push({ x: p.x, z: p.z, dist: p.dist, nx: nm.x, nz: nm.z, side: side });
          } else {
            if (run.length >= 2) {
              emitSidewalkStrip(curbBucket, run, roadHw, spec.inner, spec.inner + curbW, 0.115, tierOff, 0.26);
              emitSidewalkStrip(sidewalkBucket, run, roadHw, spec.inner + curbW - 0.02, spec.outer, spec.isCurbDrain ? 0.075 : 0.095, tierOff, 0.24);
            }
            run = [];
          }
        }
        if (run.length >= 2) {
          emitSidewalkStrip(curbBucket, run, roadHw, spec.inner, spec.inner + curbW, 0.115, tierOff, 0.26);
          emitSidewalkStrip(sidewalkBucket, run, roadHw, spec.inner + curbW - 0.02, spec.outer, spec.isCurbDrain ? 0.075 : 0.095, tierOff, 0.24);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2. 跨江公路大桥（棉湖大桥 & 棉湖大道西跨江大桥，遵循 portalAtStart/portalAtEnd）
  // ---------------------------------------------------------------------------
  function buildHighwayBridge(THREE, Geo, road, deckBucket, concreteBucket, graniteBucket, metalBucket, bulbBucket, colliders, nightEmitters) {
    var pts = road.points;
    var sStart = road.spanStartIdx != null ? road.spanStartIdx : 1;
    var sEnd = road.spanEndIdx != null ? road.spanEndIdx : 2;
    var rEnd = road.rampEndIdx != null ? road.rampEndIdx : 3;
    var width = road.width;
    var hw = width * 0.5;

    var stations = [];
    var cumDist = 0;
    for (var segIdx = 0; segIdx < rEnd; segIdx++) {
      var pA = pts[segIdx], pB = pts[segIdx + 1];
      var segLen = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]);
      var steps = Math.max(4, Math.ceil(segLen / 8.0));
      for (var s = 0; s < steps; s++) {
        var t = s / steps;
        var sx = pA[0] + (pB[0] - pA[0]) * t;
        var sz = pA[1] + (pB[1] - pA[1]) * t;
        var sy = Geo.getBridgeDeckY(road, segIdx, t);
        if (stations.length > 0) {
          var prev = stations[stations.length - 1];
          cumDist += Math.hypot(sx - prev.x, sz - prev.z);
        }
        stations.push({ x: sx, y: sy, z: sz, dist: cumDist, segIdx: segIdx, t: t });
      }
    }
    var endPt = pts[rEnd];
    var endY = Geo.getBridgeDeckY(road, rEnd - 1, 1.0);
    if (stations.length > 0) {
      var lastSt = stations[stations.length - 1];
      cumDist += Math.hypot(endPt[0] - lastSt.x, endPt[1] - lastSt.z);
    }
    stations.push({ x: endPt[0], y: endY, z: endPt[1], dist: cumDist, segIdx: rEnd - 1, t: 1.0 });

    var normals = computePointNormals(stations);

    // A. 沥青桥面铺装 + 混凝土箱梁底腹板
    var deckPos = [], deckUv = [], deckIdx = [];
    var boxPos = [], boxUv = [], boxIdx = [];

    for (var i = 0; i < stations.length; i++) {
      var st = stations[i];
      var nm = normals[i];
      var lx = st.x + nm.x * hw;
      var lz = st.z + nm.z * hw;
      var rx = st.x - nm.x * hw;
      var rz = st.z - nm.z * hw;

      deckPos.push(lx, st.y + 0.02, lz, rx, st.y + 0.02, rz);
      deckUv.push(0, st.dist / 16.0, 1, st.dist / 16.0);
      if (i < stations.length - 1) {
        var db = i * 2;
        deckIdx.push(db, db + 2, db + 1, db + 1, db + 2, db + 3);
      }

      var topHw = hw + 0.55;
      var botHw = hw * 0.62;
      var girderDepth = 1.55;
      if (st.segIdx >= sStart && st.segIdx < sEnd) {
        girderDepth = 1.45 + 0.85 * Math.pow(Math.cos(st.t * Math.PI), 2);
      }
      var gyGround = Geo.getGroundHeight(st.x, st.z);
      var botY = st.y - girderDepth;
      if (st.y - gyGround < 2.2) {
        botY = Math.min(botY, gyGround - 1.2);
      }

      var tlx = st.x + nm.x * topHw, tlz = st.z + nm.z * topHw;
      var trx = st.x - nm.x * topHw, trz = st.z - nm.z * topHw;
      var blx = st.x + nm.x * botHw, blz = st.z + nm.z * botHw;
      var brx = st.x - nm.x * botHw, brz = st.z - nm.z * botHw;
      var lipY = st.y - 0.34;

      boxPos.push(
        tlx, st.y, tlz,
        trx, st.y, trz,
        brx, botY, brz,
        blx, botY, blz,
        tlx, lipY, tlz,
        trx, lipY, trz
      );
      var vBox = st.dist / 8.0;
      boxUv.push(0, vBox, 1, vBox, 0.8, vBox + 0.5, 0.2, vBox + 0.5, 0, vBox + 0.1, 1, vBox + 0.1);

      if (i < stations.length - 1) {
        var b0 = i * 6, b1 = (i + 1) * 6;
        boxIdx.push(b0 + 0, b1 + 0, b0 + 1, b0 + 1, b1 + 0, b1 + 1);
        boxIdx.push(b0 + 4, b1 + 4, b0 + 0, b0 + 0, b1 + 4, b1 + 0);
        boxIdx.push(b0 + 3, b1 + 3, b0 + 4, b0 + 4, b1 + 3, b1 + 4);
        boxIdx.push(b0 + 1, b1 + 1, b0 + 5, b0 + 5, b1 + 1, b1 + 5);
        boxIdx.push(b0 + 5, b1 + 5, b0 + 2, b0 + 2, b1 + 5, b1 + 2);
        boxIdx.push(b0 + 2, b1 + 2, b0 + 3, b0 + 3, b1 + 2, b1 + 3);
      }
    }

    var deckGeo = new THREE.BufferGeometry();
    deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(deckUv, 2));
    deckGeo.setIndex(deckIdx);
    deckGeo.computeVertexNormals();
    appendGeometryTransformed(deckBucket, deckGeo, 0, 0, 0, 0);

    var boxGeo = new THREE.BufferGeometry();
    boxGeo.setAttribute('position', new THREE.Float32BufferAttribute(boxPos, 3));
    boxGeo.setAttribute('uv', new THREE.Float32BufferAttribute(boxUv, 2));
    boxGeo.setIndex(boxIdx);
    boxGeo.computeVertexNormals();
    appendGeometryTransformed(concreteBucket, boxGeo, 0, 0, 0, 0);

    // B. 防撞护栏、分段立柱、双层圆管扶手与桥面伸缩缝 + 分节碰撞体
    var guardOffset = hw + 0.25;
    for (var side = -1; side <= 1; side += 2) {
      var gPos = [], gIdx = [];
      for (var k = 0; k < stations.length; k++) {
        var st2 = stations[k];
        var nm2 = normals[k];
        var gx = st2.x + nm2.x * guardOffset * side;
        var gz = st2.z + nm2.z * guardOffset * side;
        var outX = nm2.x * 0.20 * side;
        var outZ = nm2.z * 0.20 * side;

        gPos.push(
          gx - outX, st2.y, gz - outZ,
          gx + outX, st2.y, gz + outZ,
          gx + outX, st2.y + 0.62, gz + outZ,
          gx - outX, st2.y + 0.62, gz - outZ
        );
        if (k < stations.length - 1) {
          var gb = k * 4, gn = (k + 1) * 4;
          if (side > 0) {
            gIdx.push(gb + 3, gb + 2, gn + 3, gb + 2, gn + 2, gn + 3);
            gIdx.push(gb + 0, gb + 3, gn + 0, gb + 3, gn + 3, gn + 0);
            gIdx.push(gb + 2, gb + 1, gn + 2, gb + 1, gn + 1, gn + 2);
          } else {
            gIdx.push(gb + 2, gb + 3, gn + 2, gb + 3, gn + 3, gn + 2);
            gIdx.push(gb + 3, gb + 0, gn + 3, gb + 0, gn + 0, gn + 3);
            gIdx.push(gb + 1, gb + 2, gn + 1, gb + 2, gn + 2, gn + 1);
          }
        }
      }
      var gGeo = new THREE.BufferGeometry();
      gGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
      gGeo.setIndex(gIdx);
      gGeo.computeVertexNormals();
      appendGeometryTransformed(concreteBucket, gGeo, 0, 0, 0, 0);

      // 分段护栏立柱 + 顶部双道圆管扶手（Tube/Cylinder 沿桥跨贴合坡度）
      var postBox = new THREE.BoxGeometry(0.10, 0.44, 0.10);
      var lastPostDist = -10;
      for (var kp = 0; kp < stations.length; kp++) {
        var stp = stations[kp];
        var nmp = normals[kp];
        var gyaw = Math.atan2(nmp.tx, nmp.tz);
        if (stp.dist - lastPostDist >= 2.6 || kp === 0 || kp === stations.length - 1) {
          lastPostDist = stp.dist;
          appendGeometryTransformed(
            metalBucket, postBox,
            stp.x + nmp.x * guardOffset * side, stp.y + 0.84, stp.z + nmp.z * guardOffset * side,
            gyaw
          );
        }
        if (kp < stations.length - 1) {
          var stNext = stations[kp + 1];
          var nmNext = normals[kp + 1];
          var ax = stp.x + nmp.x * guardOffset * side;
          var az = stp.z + nmp.z * guardOffset * side;
          var bx = stNext.x + nmNext.x * guardOffset * side;
          var bz = stNext.z + nmNext.z * guardOffset * side;
          var segDx = bx - ax, segDy = stNext.y - stp.y, segDz = bz - az;
          var seg3Len = Math.hypot(segDx, segDy, segDz);
          if (seg3Len > 0.05) {
            var segYaw = Math.atan2(segDx, segDz);
            var pitch = -Math.asin(Geo.clamp(segDy / seg3Len, -0.95, 0.95));
            var mx = (ax + bx) * 0.5, my = (stp.y + stNext.y) * 0.5, mz = (az + bz) * 0.5;

            var topTube = new THREE.CylinderGeometry(0.055, 0.055, seg3Len + 0.06, 8);
            topTube.rotateX(Math.PI * 0.5 + pitch);
            appendGeometryTransformed(metalBucket, topTube, mx, my + 1.03, mz, segYaw);

            var midTube = new THREE.CylinderGeometry(0.036, 0.036, seg3Len + 0.06, 8);
            midTube.rotateX(Math.PI * 0.5 + pitch);
            appendGeometryTransformed(metalBucket, midTube, mx, my + 0.82, mz, segYaw);
          }
        }
      }
    }

    // 桥面伸缩缝钢条（位于桥台/门式墩及主跨中墩接缝处）
    var expJointSpots = [
      { seg: sStart, t: 0.0 },
      { seg: sStart, t: 0.25 },
      { seg: sStart, t: 0.50 },
      { seg: sStart, t: 0.75 },
      { seg: Math.max(0, sEnd - 1), t: 1.0 }
    ];
    var expJointGeo = new THREE.BoxGeometry(width - 0.16, 0.035, 0.24);
    for (var ej = 0; ej < expJointSpots.length; ej++) {
      var sp = expJointSpots[ej];
      var pA = pts[sp.seg], pB = pts[sp.seg + 1];
      if (!pA || !pB) continue;
      var ex = pA[0] + (pB[0] - pA[0]) * sp.t;
      var ez = pA[1] + (pB[1] - pA[1]) * sp.t;
      var ey = Geo.getBridgeDeckY(road, sp.seg, sp.t);
      var eyaw = Math.atan2(pB[0] - pA[0], pB[1] - pA[1]);
      appendGeometryTransformed(metalBucket, expJointGeo, ex, ey + 0.025, ez, eyaw);
    }

    // 桥头堡花岗岩石柱（落于桥梁起讫引道入口护栏外侧，避开地面交汇道路）
    var pierHeadCap = new THREE.BoxGeometry(1.30, 0.22, 1.30);
    var pierHeadBall = new THREE.SphereGeometry(0.24, 10, 8);
    var headIndices = [
      Math.min(1, stations.length - 1),
      Math.max(0, stations.length - 2)
    ];
    for (var hi = 0; hi < headIndices.length; hi++) {
      var hst = stations[headIndices[hi]];
      var hnm = normals[headIndices[hi]];
      var hyaw = Math.atan2(hnm.tx, hnm.tz);
      for (var hs = -1; hs <= 1; hs += 2) {
        var hx = hst.x + hnm.x * (hw + 0.85) * hs;
        var hz = hst.z + hnm.z * (hw + 0.85) * hs;
        var clearOther = true;
        for (var ori = 0; ori < Geo.ROADS.length; ori++) {
          var ord = Geo.ROADS[ori];
          if (ord.id === road.id || ord.isBridge) continue;
          if (Geo.closestOnPolyline(hx, hz, ord.points).dist < ord.width * 0.5 + 0.9) {
            clearOther = false;
            break;
          }
        }
        if (!clearOther) continue;
        var hGround = Geo.getGroundHeight(hx, hz);
        var hBot = Math.min(hGround - 0.5, hst.y - 1.2);
        var hTop = hst.y + 1.45;
        var hHeight = Math.max(1.6, hTop - hBot);
        var colBox = new THREE.BoxGeometry(1.12, hHeight, 1.12);
        appendGeometryTransformed(graniteBucket, colBox, hx, hBot + hHeight * 0.5, hz, hyaw);
        appendGeometryTransformed(graniteBucket, pierHeadCap, hx, hTop + 0.11, hz, hyaw);
        appendGeometryTransformed(graniteBucket, pierHeadBall, hx, hTop + 0.44, hz, 0);
      }
    }

    for (var ck = 0; ck < stations.length - 1; ck += 2) {
      var stA = stations[ck];
      var stB = stations[Math.min(ck + 2, stations.length - 1)];
      var cmx = (stA.x + stB.x) * 0.5;
      var cmz = (stA.z + stB.z) * 0.5;
      var cLen = Math.hypot(stB.x - stA.x, stB.z - stA.z);
      var cyaw = Math.atan2(stB.x - stA.x, stB.z - stA.z);
      var cnx = Math.cos(cyaw);
      var cnz = -Math.sin(cyaw);
      var minY = Math.min(stA.y, stB.y) - 0.5;
      var maxY = Math.max(stA.y, stB.y) + 2.2;
      colliders.push(createObbCollider(cmx + cnx * guardOffset, cmz + cnz * guardOffset, 0.55, cLen * 0.52, cyaw, minY, maxY));
      colliders.push(createObbCollider(cmx - cnx * guardOffset, cmz - cnz * guardOffset, 0.55, cLen * 0.52, cyaw, minY, maxY));
    }

    // C. 桥台与开放式双柱门式墩（严格遵循 portalAtStart / portalAtEnd，确保沿江路绝不被封堵）
    function addAbutment(pt, nextPt, deckH) {
      var yaw = Math.atan2(nextPt[0] - pt[0], nextPt[1] - pt[1]);
      var groundY = Geo.getGroundHeight(pt[0], pt[1]);
      var botY = Math.min(groundY - 3.5, -3.5);
      var h = deckH - 0.1 - botY;
      var abutGeo = new THREE.BoxGeometry(width + 2.2, h, 8.5);
      appendGeometryTransformed(concreteBucket, abutGeo, pt[0], botY + h * 0.5, pt[1], yaw);
      colliders.push(createObbCollider(pt[0], pt[1], hw + 1.1, 4.25, yaw, botY, deckH - 1.5));
    }

    function addPortalBent(anchorIdx) {
      var isAtStart = anchorIdx === sStart;
      var spanA = pts[sStart];
      var spanB = pts[sEnd];
      var spanDx = spanB[0] - spanA[0];
      var spanDz = spanB[1] - spanA[1];
      var spanLen = Math.hypot(spanDx, spanDz) || 1;
      // 方向指向跨内（start -> end 为正，end -> start 为负）
      var dirX = isAtStart ? spanDx / spanLen : -spanDx / spanLen;
      var dirZ = isAtStart ? spanDz / spanLen : -spanDz / spanLen;
      var yaw = Math.atan2(spanDx, spanDz);
      var nx = Math.cos(yaw);
      var nz = -Math.sin(yaw);

      var anchorPt = pts[anchorIdx];
      var colLatOffset = Math.max(hw + 1.4, 10.6);

      // 优先选择跨内或微偏移处，使两根立柱完全避开沿江路等地面道路且落在陆岸
      var bestOffset = 0;
      var candidateOffsets = [0];
      for (var step = 1; step <= 28; step++) {
        candidateOffsets.push(step);
        candidateOffsets.push(-step);
      }
      for (var ci = 0; ci < candidateOffsets.length; ci++) {
        var off = candidateOffsets[ci];
        var bxTry = anchorPt[0] + dirX * off;
        var bzTry = anchorPt[1] + dirZ * off;
        if (Geo.getRiverInfo(bxTry, bzTry).inside) continue;

        var clearAll = true;
        for (var sideTry = -1; sideTry <= 1; sideTry += 2) {
          var cxTry = bxTry + nx * colLatOffset * sideTry;
          var czTry = bzTry + nz * colLatOffset * sideTry;
          if (Geo.getRiverInfo(cxTry, czTry).inside) {
            clearAll = false;
            break;
          }
          for (var ri = 0; ri < Geo.ROADS.length; ri++) {
            var rd = Geo.ROADS[ri];
            if (rd.isBridge) continue;
            var dRoad = Geo.closestOnPolyline(cxTry, czTry, rd.points).dist;
            if (dRoad < rd.width * 0.5 + 3.6) {
              clearAll = false;
              break;
            }
          }
          if (!clearAll) break;
        }
        if (clearAll) {
          bestOffset = off;
          break;
        }
      }

      var bx = anchorPt[0] + dirX * bestOffset;
      var bz = anchorPt[1] + dirZ * bestOffset;
      var segQuery = isAtStart ? sStart : Math.max(0, sEnd - 1);
      var tQuery = isAtStart ? Geo.clamp(bestOffset / spanLen, 0, 1) : Geo.clamp(1.0 - bestOffset / spanLen, 0, 1);
      var deckH = Geo.getBridgeDeckY(road, segQuery, tQuery);
      var girderDepth = 1.45 + 0.85 * Math.pow(Math.cos(tQuery * Math.PI), 2);

      var capBotY = deckH - Math.max(2.55, girderDepth + 0.25);
      var capTopY = deckH - 1.25;
      var capH = capTopY - capBotY;
      var capWidth = (colLatOffset + 1.15) * 2;
      var capBeamGeo = new THREE.BoxGeometry(capWidth, capH, 2.35);
      appendGeometryTransformed(concreteBucket, capBeamGeo, bx, capBotY + capH * 0.5, bz, yaw);

      for (var s = -1; s <= 1; s += 2) {
        var cx = bx + nx * colLatOffset * s;
        var cz = bz + nz * colLatOffset * s;
        var colGroundY = Geo.getGroundHeight(cx, cz);
        var botY = Math.min(colGroundY - 3.5, -3.5);
        var colTopY = capBotY + 0.15;
        var colH = Math.max(1.0, colTopY - botY);
        var colGeo = new THREE.BoxGeometry(1.85, colH, 2.25);
        appendGeometryTransformed(concreteBucket, colGeo, cx, botY + colH * 0.5, cz, yaw);
        colliders.push(createObbCollider(cx, cz, 1.05, 1.25, yaw, botY, capBotY));
      }
    }

    if (road.portalAtStart) {
      addPortalBent(sStart);
    } else {
      addAbutment(pts[sStart], pts[sStart + 1], Geo.getBridgeDeckY(road, sStart, 0.0));
    }

    if (road.portalAtEnd) {
      addPortalBent(sEnd);
    } else {
      addAbutment(pts[sEnd], pts[sEnd - 1], Geo.getBridgeDeckY(road, sEnd - 1, 1.0));
    }

    // D. 桥墩与深桩基础（水中深桩深入 y <= -6.4m）
    function addPierAt(segIdx, t, forceRiverCheck) {
      var pA = pts[segIdx], pB = pts[segIdx + 1];
      var px = pA[0] + (pB[0] - pA[0]) * t;
      var pz = pA[1] + (pB[1] - pA[1]) * t;

      // 防止桥墩落入地面道路
      for (var ri = 0; ri < Geo.ROADS.length; ri++) {
        var rd = Geo.ROADS[ri];
        if (rd.isBridge) continue;
        if (Geo.closestOnPolyline(px, pz, rd.points).dist < rd.width * 0.5 + 4.5) {
          return;
        }
      }

      var isRiverPier = forceRiverCheck ? Geo.getRiverInfo(px, pz).inside : false;
      var py = Geo.getBridgeDeckY(road, segIdx, t);
      var groundY = Geo.getGroundHeight(px, pz);
      var yaw = Math.atan2(pB[0] - pA[0], pB[1] - pA[1]);
      var nx = Math.cos(yaw), nz = -Math.sin(yaw);

      var topY = py - 1.45;
      var capHeight = 0.85;
      var haunchHeight = 0.45;
      var pileCapTopY = isRiverPier ? Geo.RIVER_WATER_Y - 0.45 : groundY - 0.3;
      var pileFootMinY = isRiverPier ? -6.4 : groundY - 3.6;

      // 倒角两阶盖梁墩帽（上宽檐盖梁 + 下收分倒角托座）
      var capGeo = new THREE.BoxGeometry(width * 0.88, capHeight, 2.55);
      appendGeometryTransformed(concreteBucket, capGeo, px, topY - capHeight * 0.5, pz, yaw);
      var haunchGeo = new THREE.BoxGeometry(width * 0.76, haunchHeight, 1.92);
      appendGeometryTransformed(concreteBucket, haunchGeo, px, topY - capHeight - haunchHeight * 0.5, pz, yaw);

      var colTop = topY - capHeight - haunchHeight + 0.12;
      var colH = Math.max(1.0, colTop - pileCapTopY);
      var colOff = hw * 0.52;
      var colCylGeo = new THREE.CylinderGeometry(0.85, 0.95, colH, 12);
      var skirtCylGeo = isRiverPier ? new THREE.CylinderGeometry(1.36, 1.48, 1.25, 12) : null;
      for (var s = -1; s <= 1; s += 2) {
        var cx = px + nx * colOff * s;
        var cz = pz + nz * colOff * s;
        appendGeometryTransformed(concreteBucket, colCylGeo, cx, pileCapTopY + colH * 0.5, cz, 0);
        if (skirtCylGeo) {
          // 水位防撞护墩裙（覆盖水位上下防船撞击带）
          appendGeometryTransformed(concreteBucket, skirtCylGeo, cx, Geo.RIVER_WATER_Y - 0.05, cz, 0);
        }
        colliders.push(createObbCollider(cx, cz, 1.05, 1.05, 0, pileFootMinY, colTop));
      }

      var baseH = Math.max(1.8, pileCapTopY - pileFootMinY);
      var pileBaseGeo = new THREE.BoxGeometry(width * 0.78, baseH, 4.2);
      appendGeometryTransformed(concreteBucket, pileBaseGeo, px, pileFootMinY + baseH * 0.5, pz, yaw);
      if (isRiverPier) {
        var fenderEndGeo = new THREE.CylinderGeometry(1.95, 2.15, baseH, 12);
        for (var fs = -1; fs <= 1; fs += 2) {
          appendGeometryTransformed(
            concreteBucket, fenderEndGeo,
            px + nx * (width * 0.38) * fs, pileFootMinY + baseH * 0.5, pz + nz * (width * 0.38) * fs, 0
          );
        }
      }
    }

    // 主跨 3 座深水桥墩
    addPierAt(sStart, 0.25, true);
    addPierAt(sStart, 0.50, true);
    addPierAt(sStart, 0.75, true);

    // 引桥高架墩（净空 > 2.6m 处）
    for (var rp = 0; rp < 2; rp++) {
      var rSeg = rp === 0 ? 0 : sEnd;
      var rTs = rp === 0 ? [0.45, 0.72] : [0.28, 0.55];
      for (var rt = 0; rt < rTs.length; rt++) {
        var p0 = pts[rSeg], p1 = pts[rSeg + 1];
        var rxp = p0[0] + (p1[0] - p0[0]) * rTs[rt];
        var rzp = p0[1] + (p1[1] - p0[1]) * rTs[rt];
        if (Geo.getBridgeDeckY(road, rSeg, rTs[rt]) - Geo.getGroundHeight(rxp, rzp) > 2.6) {
          addPierAt(rSeg, rTs[rt], false);
        }
      }
    }

    // E. 桥面路灯与华灯初上夜景光源（全桥保留发光灯泡网格，仅在棉湖大桥中心设 1 盏 PointLight 以控着色器开销）
    var lampOffset = hw + 0.32;
    var nextLampDist = 20;
    var poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 5.2, 8);
    var armGeo = new THREE.BoxGeometry(0.10, 0.10, 1.4);
    var bulbGeo = new THREE.BoxGeometry(0.45, 0.16, 0.72);
    var lightHolder = new THREE.Group();
    lightHolder.name = 'bridge_lights_' + road.id;

    for (var li = 0; li < stations.length; li++) {
      var lst = stations[li];
      if (lst.dist < nextLampDist) continue;
      nextLampDist += 36;
      var lnm = normals[li];
      var lampYaw = Math.atan2(lnm.tx, lnm.tz);

      for (var lSide = -1; lSide <= 1; lSide += 2) {
        var lx2 = lst.x + lnm.x * lampOffset * lSide;
        var lz2 = lst.z + lnm.z * lampOffset * lSide;
        var inX = -lnm.x * lSide;
        var inZ = -lnm.z * lSide;
        var inYaw = Math.atan2(inX, inZ);

        appendGeometryTransformed(metalBucket, poleGeo, lx2, lst.y + 0.65 + 2.6, lz2, 0);
        appendGeometryTransformed(metalBucket, armGeo, lx2 + inX * 0.65, lst.y + 5.8, lz2 + inZ * 0.65, inYaw);
        appendGeometryTransformed(bulbBucket, bulbGeo, lx2 + inX * 1.25, lst.y + 5.72, lz2 + inZ * 1.25, lampYaw);
      }
    }

    if (road.id === 'mianhu_bridge' && stations.length > 0) {
      var midSt = stations[Math.floor(stations.length * 0.5)];
      var ptLight = new THREE.PointLight(0xffb85c, 0, 120, 1.6);
      ptLight.position.set(midSt.x, midSt.y + 6.0, midSt.z);
      lightHolder.add(ptLight);
      nightEmitters.lights.push(ptLight);
    }

    if (rEnd < pts.length - 1) {
      appendRoadRibbon(THREE, Geo, deckBucket, pts.slice(rEnd), road.width, getTierOffset(road.tier), 1.0, 16.0, 12, 0.35);
    }

    return lightHolder;
  }

  // ---------------------------------------------------------------------------
  // 3. 全镇 8 座跨溪桥（完整跨越 CANAL_SEGMENTS 绝不泡水）
  // ---------------------------------------------------------------------------
  function buildCreekBridge(THREE, Geo, road, deckBucket, graniteBucket, metalBucket, colliders) {
    var pts = road.points;
    var sStart = road.spanStartIdx != null ? road.spanStartIdx : 1;
    var sEnd = road.spanEndIdx != null ? road.spanEndIdx : 2;
    var rEnd = road.rampEndIdx != null ? road.rampEndIdx : pts.length - 1;
    var width = road.width;
    var hw = width * 0.5;

    var stations = [];
    var cumDist = 0;
    for (var segIdx = 0; segIdx < rEnd; segIdx++) {
      var pA = pts[segIdx], pB = pts[segIdx + 1];
      var segLen = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]);
      var steps = Math.max(3, Math.ceil(segLen / 5.0));
      for (var s = 0; s < steps; s++) {
        var t = s / steps;
        var sx = pA[0] + (pB[0] - pA[0]) * t;
        var sz = pA[1] + (pB[1] - pA[1]) * t;
        var sy = Geo.getBridgeDeckY(road, segIdx, t);
        if (stations.length > 0) {
          var prev = stations[stations.length - 1];
          cumDist += Math.hypot(sx - prev.x, sz - prev.z);
        }
        stations.push({ x: sx, y: sy, z: sz, dist: cumDist, segIdx: segIdx, t: t });
      }
    }
    var lastPt = pts[rEnd];
    var lastY = Geo.getBridgeDeckY(road, rEnd - 1, 1.0);
    if (stations.length > 0) {
      var lPrev = stations[stations.length - 1];
      cumDist += Math.hypot(lastPt[0] - lPrev.x, lastPt[1] - lPrev.z);
    }
    stations.push({ x: lastPt[0], y: lastY, z: lastPt[1], dist: cumDist, segIdx: rEnd - 1, t: 1.0 });

    var normals = computePointNormals(stations);

    // 沥青桥面 + 石砌梁板底边
    var deckPos = [], deckUv = [], deckIdx = [];
    var slabPos = [], slabUv = [], slabIdx = [];
    for (var i = 0; i < stations.length; i++) {
      var st = stations[i];
      var nm = normals[i];
      var lx = st.x + nm.x * hw, lz = st.z + nm.z * hw;
      var rx = st.x - nm.x * hw, rz = st.z - nm.z * hw;

      deckPos.push(lx, st.y + 0.02, lz, rx, st.y + 0.02, rz);
      deckUv.push(0, st.dist / 12.0, 1, st.dist / 12.0);
      if (i < stations.length - 1) {
        var db = i * 2;
        deckIdx.push(db, db + 2, db + 1, db + 1, db + 2, db + 3);
      }

      var slabHw = hw + 0.35;
      var slx = st.x + nm.x * slabHw, slz = st.z + nm.z * slabHw;
      var srx = st.x - nm.x * slabHw, srz = st.z - nm.z * slabHw;
      var gyGround = Geo.getGroundHeight(st.x, st.z);
      var botY = st.y - 0.62;
      if (st.segIdx < sStart || st.segIdx >= sEnd) {
        botY = Math.min(botY, gyGround - 0.8);
      }
      slabPos.push(slx, st.y, slz, srx, st.y, srz, srx, botY, srz, slx, botY, slz);
      slabUv.push(0, st.dist / 4.0, 1, st.dist / 4.0, 1, st.dist / 4.0 + 0.4, 0, st.dist / 4.0 + 0.4);
      if (i < stations.length - 1) {
        var sb0 = i * 4, sb1 = (i + 1) * 4;
        slabIdx.push(
          sb0 + 0, sb1 + 0, sb0 + 1, sb0 + 1, sb1 + 0, sb1 + 1,
          sb0 + 3, sb1 + 3, sb0 + 0, sb0 + 0, sb1 + 3, sb1 + 0,
          sb0 + 1, sb1 + 1, sb0 + 2, sb0 + 2, sb1 + 1, sb1 + 2,
          sb0 + 2, sb1 + 2, sb0 + 3, sb0 + 3, sb1 + 2, sb1 + 3
        );
      }
    }

    var dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    dGeo.setAttribute('uv', new THREE.Float32BufferAttribute(deckUv, 2));
    dGeo.setIndex(deckIdx);
    dGeo.computeVertexNormals();
    appendGeometryTransformed(deckBucket, dGeo, 0, 0, 0, 0);

    var sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.Float32BufferAttribute(slabPos, 3));
    sGeo.setAttribute('uv', new THREE.Float32BufferAttribute(slabUv, 2));
    sGeo.setIndex(slabIdx);
    sGeo.computeVertexNormals();
    appendGeometryTransformed(graniteBucket, sGeo, 0, 0, 0, 0);

    // 两侧低矮花岗岩防撞坎 + 钢护栏 + 碰撞体
    var railOff = hw + 0.18;
    for (var side = -1; side <= 1; side += 2) {
      var cPos = [], cIdx = [], rPos = [], rIdx = [];
      for (var k = 0; k < stations.length; k++) {
        var sk = stations[k];
        var nmk = normals[k];
        var cx = sk.x + nmk.x * railOff * side;
        var cz = sk.z + nmk.z * railOff * side;
        var ox = nmk.x * 0.16 * side;
        var oz = nmk.z * 0.16 * side;
        cPos.push(
          cx - ox, sk.y, cz - oz,
          cx + ox, sk.y, cz + oz,
          cx + ox, sk.y + 0.45, cz + oz,
          cx - ox, sk.y + 0.45, cz - oz
        );
        rPos.push(
          cx - ox * 0.45, sk.y + 0.72, cz - oz * 0.45,
          cx + ox * 0.45, sk.y + 0.72, cz + oz * 0.45,
          cx + ox * 0.45, sk.y + 0.84, cz + oz * 0.45,
          cx - ox * 0.45, sk.y + 0.84, cz - oz * 0.45
        );
        if (k < stations.length - 1) {
          var cb = k * 4, cn = (k + 1) * 4;
          if (side > 0) {
            cIdx.push(cb + 3, cb + 2, cn + 3, cb + 2, cn + 2, cn + 3);
            cIdx.push(cb + 0, cb + 3, cn + 0, cb + 3, cn + 3, cn + 0);
            cIdx.push(cb + 2, cb + 1, cn + 2, cb + 1, cn + 1, cn + 2);
            rIdx.push(cb + 3, cb + 2, cn + 3, cb + 2, cn + 2, cn + 3);
            rIdx.push(cb + 0, cb + 3, cn + 0, cb + 3, cn + 3, cn + 0);
            rIdx.push(cb + 2, cb + 1, cn + 2, cb + 1, cn + 1, cn + 2);
          } else {
            cIdx.push(cb + 2, cb + 3, cn + 2, cb + 3, cn + 3, cn + 2);
            cIdx.push(cb + 3, cb + 0, cn + 3, cb + 0, cn + 0, cn + 3);
            cIdx.push(cb + 1, cb + 2, cn + 1, cb + 2, cn + 2, cn + 1);
            rIdx.push(cb + 2, cb + 3, cn + 2, cb + 3, cn + 3, cn + 2);
            rIdx.push(cb + 3, cb + 0, cn + 3, cb + 0, cn + 0, cn + 3);
            rIdx.push(cb + 1, cb + 2, cn + 1, cb + 2, cn + 2, cn + 1);
          }
        }
      }
      var cg = new THREE.BufferGeometry();
      cg.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
      cg.setIndex(cIdx);
      cg.computeVertexNormals();
      appendGeometryTransformed(graniteBucket, cg, 0, 0, 0, 0);

      var rg = new THREE.BufferGeometry();
      rg.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
      rg.setIndex(rIdx);
      rg.computeVertexNormals();
      appendGeometryTransformed(metalBucket, rg, 0, 0, 0, 0);
    }

    // 跨溪两端桥台（深锚至 -2.2m，低于河床 -1.35m）
    var abutPairs = [
      { pt: pts[sStart], next: pts[sStart + 1], y: Geo.getBridgeDeckY(road, sStart, 0) },
      { pt: pts[sEnd], next: pts[sEnd - 1], y: Geo.getBridgeDeckY(road, sEnd - 1, 1) }
    ];
    for (var ai = 0; ai < abutPairs.length; ai++) {
      var ab = abutPairs[ai];
      var yaw = Math.atan2(ab.next[0] - ab.pt[0], ab.next[1] - ab.pt[1]);
      var botY = -2.2;
      var abutH = ab.y - 0.1 - botY;
      var abutGeo = new THREE.BoxGeometry(width + 1.4, abutH, 3.2);
      appendGeometryTransformed(graniteBucket, abutGeo, ab.pt[0], botY + abutH * 0.5, ab.pt[1], yaw);
    }

    // 栏杆 OBB 碰撞体（逐段贴合桥跨曲线，避免弦线切入引道弯曲处）
    for (var ck = 0; ck < stations.length - 1; ck += 2) {
      var stA = stations[ck];
      var stB = stations[Math.min(ck + 2, stations.length - 1)];
      var mX = (stA.x + stB.x) * 0.5, mZ = (stA.z + stB.z) * 0.5;
      var spanLenC = Math.hypot(stB.x - stA.x, stB.z - stA.z);
      if (spanLenC < 0.2) continue;
      var cyaw = Math.atan2(stB.x - stA.x, stB.z - stA.z);
      var cnx = Math.cos(cyaw), cnz = -Math.sin(cyaw);
      var minY = Math.min(stA.y, stB.y) - 0.4;
      var maxY = Math.max(stA.y, stB.y) + 1.5;
      colliders.push(createObbCollider(mX + cnx * railOff, mZ + cnz * railOff, 0.32, spanLenC * 0.5, cyaw, minY, maxY));
      colliders.push(createObbCollider(mX - cnx * railOff, mZ - cnz * railOff, 0.32, spanLenC * 0.5, cyaw, minY, maxY));
    }
  }

  // ---------------------------------------------------------------------------
  // 4. 云湖两座真实古桥：S 型云湖古桥（圆孔雕花望柱）+ 曲折红栏九曲桥
  // ---------------------------------------------------------------------------
  function buildYunhuNorthBridge(THREE, Geo, graniteMat, colliders) {
    var bucket = createMergeBucket(true);
    var rawPts = Geo.YUNHU.northBridge;
    var vecs = [];
    for (var i = 0; i < rawPts.length; i++) {
      vecs.push(new THREE.Vector3(rawPts[i][0], 0, rawPts[i][1]));
    }
    var curve = new THREE.CatmullRomCurve3(vecs);
    var samples = 56;
    var spans = 5;
    var pts = [];
    var totalDist = 0;

    for (var s = 0; s <= samples; s++) {
      var t = s / samples;
      var v = curve.getPoint(t);
      if (s > 0) totalDist += Math.hypot(v.x - pts[s - 1].x, v.z - pts[s - 1].z);
      // 整体微拱 + 多跨微弧（y = 1.08 .. 2.02）
      var archOverall = 0.72 * Math.sin(t * Math.PI);
      var archLocal = 0.14 * Math.abs(Math.sin(t * Math.PI * spans));
      var y = 1.08 + archOverall + archLocal;
      pts.push({ x: v.x, z: v.z, y: y, dist: totalDist, t: t });
    }

    var normals = computePointNormals(pts);
    var width = 3.4;
    var hw = width * 0.5;

    // 1) 花岗岩多跨拱券桥面梁板与五跨拱券石弧环（Voussoir rings）
    var deckPos = [], deckUv = [], deckIdx = [];
    for (var j = 0; j < pts.length; j++) {
      var p = pts[j];
      var nm = normals[j];
      var lx = p.x + nm.x * hw, lz = p.z + nm.z * hw;
      var rx = p.x - nm.x * hw, rz = p.z - nm.z * hw;
      var archSoffit = 0.36 + 0.28 * (1.0 - Math.abs(Math.sin(p.t * Math.PI * spans)));
      var topY = p.y;
      var botY = p.y - archSoffit;

      deckPos.push(lx, topY, lz, rx, topY, rz, rx, botY, rz, lx, botY, lz);
      deckUv.push(0, p.dist / 2.2, 1, p.dist / 2.2, 1, p.dist / 2.2 + 0.3, 0, p.dist / 2.2 + 0.3);
      if (j < pts.length - 1) {
        var b0 = j * 4, b1 = (j + 1) * 4;
        deckIdx.push(
          b0 + 0, b1 + 0, b0 + 1, b0 + 1, b1 + 0, b1 + 1,
          b0 + 3, b1 + 3, b0 + 0, b0 + 0, b1 + 3, b1 + 0,
          b0 + 1, b1 + 1, b0 + 2, b0 + 2, b1 + 1, b1 + 2,
          b0 + 2, b1 + 2, b0 + 3, b0 + 3, b1 + 2, b1 + 3
        );
      }
    }
    var dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    dGeo.setAttribute('uv', new THREE.Float32BufferAttribute(deckUv, 2));
    dGeo.setIndex(deckIdx);
    dGeo.computeVertexNormals();
    appendGeometryTransformed(bucket, dGeo, 0, 0, 0, 0);

    // 拱券外缘条石券环块（严格外置 hw + 0.09m，避开拱腹底面与桥侧共面重叠，零 Z-fighting）
    for (var vk = 0; vk < pts.length - 1; vk++) {
      var pv = pts[vk], pvNext = pts[vk + 1];
      var nma = normals[vk], nmb = normals[vk + 1];
      var midX = (pv.x + pvNext.x) * 0.5;
      var midZ = (pv.z + pvNext.z) * 0.5;
      var midY = (pv.y + pvNext.y) * 0.5;
      var nmx = (nma.x + nmb.x) * 0.5;
      var nmz = (nma.z + nmb.z) * 0.5;
      var nmLen = Math.hypot(nmx, nmz) || 1;
      nmx /= nmLen;
      nmz /= nmLen;

      var segDx = pvNext.x - pv.x, segDz = pvNext.z - pv.z;
      var segPlanar = Math.max(0.2, Math.hypot(segDx, segDz));
      var vyaw = Math.atan2(segDx, segDz);
      var midT = (pv.t + pvNext.t) * 0.5;
      var soffA = 0.36 + 0.28 * (1.0 - Math.abs(Math.sin(pv.t * Math.PI * spans)));
      var soffB = 0.36 + 0.28 * (1.0 - Math.abs(Math.sin(pvNext.t * Math.PI * spans)));
      var midBotY = ((pv.y - soffA) + (pvNext.y - soffB)) * 0.5;
      var botSlope = Math.atan2((pvNext.y - soffB) - (pv.y - soffA), segPlanar);
      var archDepth = vk % 2 === 0 ? 0.11 : 0.135;
      var latCenter = hw + 0.035 + archDepth * 0.5;
      var vBox = new THREE.BoxGeometry(archDepth, 0.22, Math.min(0.62, segPlanar * 0.84));
      vBox.rotateX(-botSlope);

      for (var vs = -1; vs <= 1; vs += 2) {
        var vx = midX + nmx * latCenter * vs;
        var vz = midZ + nmz * latCenter * vs;
        appendGeometryTransformed(bucket, vBox, vx, midBotY + 0.145, vz, vyaw);
      }
    }

    // 2) 两侧镂雕石栏板（底枋 + 上扶手 + 雕花望柱间透雕竖棂与圆孔花窗心）
    var railOff = hw - 0.16;
    var postStep = 4;
    var baySillGeo = new THREE.BoxGeometry(0.16, 0.13, 1.0);
    var bayRailGeo = new THREE.BoxGeometry(0.18, 0.11, 1.0);
    var bayMullionGeo = new THREE.BoxGeometry(0.08, 0.42, 0.08);
    var bayMedallionGeo = new THREE.TorusGeometry(0.13, 0.036, 8, 14);

    for (var mBay = 0; mBay < pts.length - postStep; mBay += postStep) {
      var pA = pts[mBay];
      var pB = pts[Math.min(mBay + postStep, pts.length - 1)];
      var nmA = normals[mBay], nmB = normals[Math.min(mBay + postStep, pts.length - 1)];
      for (var sBay = -1; sBay <= 1; sBay += 2) {
        var ax = pA.x + nmA.x * railOff * sBay;
        var az = pA.z + nmA.z * railOff * sBay;
        var bx = pB.x + nmB.x * railOff * sBay;
        var bz = pB.z + nmB.z * railOff * sBay;
        var bdx = bx - ax, bdy = pB.y - pA.y, bdz = bz - az;
        var bLen = Math.hypot(bdx, bdz);
        if (bLen < 0.3) continue;
        var bYaw = Math.atan2(bdx, bdz);
        var bPitch = -Math.atan2(bdy, bLen);
        var bmx = (ax + bx) * 0.5, bmy = (pA.y + pB.y) * 0.5, bmz = (az + bz) * 0.5;

        var sillClone = baySillGeo.clone();
        sillClone.scale(1, 1, Math.max(0.4, bLen - 0.18));
        sillClone.rotateX(bPitch);
        appendGeometryTransformed(bucket, sillClone, bmx, bmy + 0.08, bmz, bYaw);

        var topClone = bayRailGeo.clone();
        topClone.scale(1, 1, Math.max(0.4, bLen - 0.18));
        topClone.rotateX(bPitch);
        appendGeometryTransformed(bucket, topClone, bmx, bmy + 0.60, bmz, bYaw);

        // 透雕栏板中央圆环石雕 + 两侧立棂
        appendGeometryTransformed(bucket, bayMedallionGeo, bmx, bmy + 0.34, bmz, bYaw + Math.PI * 0.5);
        for (var mSign = -1; mSign <= 1; mSign += 2) {
          var mxOff = bmx + (bdx / bLen) * (bLen * 0.27) * mSign;
          var mzOff = bmz + (bdz / bLen) * (bLen * 0.27) * mSign;
          var myOff = bmy + (bdy * 0.27) * mSign;
          appendGeometryTransformed(bucket, bayMullionGeo, mxOff, myOff + 0.34, mzOff, bYaw);
        }
      }
    }

    // 3) 特色“北阙佛灯”带圆孔雕花望柱 + 多跨倒角桥墩（深锚 -2.2m）
    var shaftGeo = new THREE.BoxGeometry(0.28, 0.72, 0.28);
    var collarGeo = new THREE.BoxGeometry(0.34, 0.08, 0.34);
    var ringGeo = new THREE.TorusGeometry(0.15, 0.056, 10, 18); // 真实圆孔望柱透雕构件（北阙佛灯）
    var capGeo = new THREE.SphereGeometry(0.11, 10, 8);
    capGeo.scale(1, 1.32, 1);

    for (var m = 0; m < pts.length; m += postStep) {
      var pm = pts[m];
      var nmm = normals[m];
      var yaw = Math.atan2(nmm.tx, nmm.tz);

      for (var s2 = -1; s2 <= 1; s2 += 2) {
        var wx = pm.x + nmm.x * railOff * s2;
        var wz = pm.z + nmm.z * railOff * s2;
        appendGeometryTransformed(bucket, shaftGeo, wx, pm.y + 0.36, wz, yaw);
        appendGeometryTransformed(bucket, collarGeo, wx, pm.y + 0.71, wz, yaw);
        // 圆孔环朝向与桥向垂直/沿栏布置，清晰可见“北阙佛灯”透雕圆孔
        appendGeometryTransformed(bucket, ringGeo, wx, pm.y + 0.89, wz, yaw + Math.PI * 0.5);
        appendGeometryTransformed(bucket, capGeo, wx, pm.y + 1.12, wz, 0);
      }
    }

    // 在各拱跨分墩处设置条石桥墩、倒角墩帽与分水尖（严格位于拱腹底面下方，绝不穿插 Z-fighting，深锚 -2.2m）
    for (var sp = 0; sp <= spans; sp++) {
      var pIdx = Math.min(pts.length - 1, Math.round((sp / spans) * samples));
      var ps = pts[pIdx];
      var nms = normals[pIdx];
      var pyaw = Math.atan2(nms.tx, nms.tz);
      var pierBot = -2.2;
      var pierTop = ps.y - 0.66;
      var pierH = Math.max(0.8, pierTop - pierBot);
      var pierGeo = new THREE.BoxGeometry(width + 0.42, pierH, 0.96);
      appendGeometryTransformed(bucket, pierGeo, ps.x, pierBot + pierH * 0.5, ps.z, pyaw);
      var pierCapGeo = new THREE.BoxGeometry(width + 0.62, 0.18, 1.18);
      appendGeometryTransformed(bucket, pierCapGeo, ps.x, pierTop - 0.09, ps.z, pyaw);
      var cutwaterGeo = new THREE.CylinderGeometry(0.46, 0.52, pierH * 0.78, 3);
      for (var cs = -1; cs <= 1; cs += 2) {
        appendGeometryTransformed(
          bucket, cutwaterGeo,
          ps.x + nms.x * (hw + 0.24) * cs, pierBot + pierH * 0.39, ps.z + nms.z * (hw + 0.24) * cs,
          pyaw + (cs > 0 ? Math.PI * 0.5 : -Math.PI * 0.5)
        );
      }
    }

    for (var c = 0; c < pts.length - 1; c += 4) {
      var pA = pts[c];
      var pB = pts[Math.min(c + 4, pts.length - 1)];
      var mx = (pA.x + pB.x) * 0.5;
      var mz = (pA.z + pB.z) * 0.5;
      var len = Math.hypot(pB.x - pA.x, pB.z - pA.z);
      var cyaw = Math.atan2(pB.x - pA.x, pB.z - pA.z);
      var cnx = Math.cos(cyaw), cnz = -Math.sin(cyaw);
      var minY = Math.min(pA.y, pB.y) - 0.4;
      var maxY = Math.max(pA.y, pB.y) + 1.6;
      colliders.push(createObbCollider(mx + cnx * railOff, mz + cnz * railOff, 0.24, len * 0.52, cyaw, minY, maxY));
      colliders.push(createObbCollider(mx - cnx * railOff, mz - cnz * railOff, 0.24, len * 0.52, cyaw, minY, maxY));
    }

    // 4) 两端约 2.4m 花岗岩落岸引踏板，严密咬合湖岸花岗岩驳岸压顶，消除桥头接缝与重叠
    var apronGeo = new THREE.BoxGeometry(width + 0.24, 0.90, 2.4);
    var pStart = pts[0], nStart = normals[0];
    var sYaw = Math.atan2(nStart.tx, nStart.tz);
    appendGeometryTransformed(
      bucket, apronGeo,
      pStart.x - nStart.tx * 1.24, pStart.y - 0.47, pStart.z - nStart.tz * 1.24,
      sYaw
    );
    var pEnd = pts[pts.length - 1], nEnd = normals[normals.length - 1];
    var eYaw = Math.atan2(nEnd.tx, nEnd.tz);
    appendGeometryTransformed(
      bucket, apronGeo,
      pEnd.x + nEnd.tx * 1.24, pEnd.y - 0.47, pEnd.z + nEnd.tz * 1.24,
      eYaw
    );

    return finalizeBucketMesh(THREE, bucket, graniteMat, 'yunhu_north_bridge_granite', true, true);
  }

  function buildYunhuNineTurnBridge(THREE, Geo, graniteMat, redRailMat, colliders) {
    var stoneBucket = createMergeBucket(true);
    var railBucket = createMergeBucket(false);
    var rawPts = Geo.YUNHU.nineTurnBridge;

    // 采样桥宽范围内的最大地形及 10m 网格三角面高程，确保湖心岛及两岸草坡绝不穿出九曲桥面
    function getTerrainDeckClearY(px, pz) {
      var maxG = Geo.getGroundHeight(px, pz);
      var offsets = [-1.5, 0, 1.5];
      for (var ox = 0; ox < offsets.length; ox++) {
        for (var oz = 0; oz < offsets.length; oz++) {
          var sx = px + offsets[ox], sz = pz + offsets[oz];
          var h = Geo.getGroundHeight(sx, sz);
          if (h > maxG) maxG = h;
          var gx = Math.floor((sx + 2400) / 10) * 10 - 2400;
          var gz = Math.floor((sz + 2400) / 10) * 10 - 2400;
          var fx = (sx - gx) / 10, fz = (sz - gz) / 10;
          var mh = (Geo.getGroundHeight(gx, gz) * (1 - fx) + Geo.getGroundHeight(gx + 10, gz) * fx) * (1 - fz) +
                   (Geo.getGroundHeight(gx, gz + 10) * (1 - fx) + Geo.getGroundHeight(gx + 10, gz + 10) * fx) * fz;
          if (mh > maxG) maxG = mh;
        }
      }
      return maxG;
    }

    // 保留九曲桥鲜明曲折转角，仅计算累计里程与抬升后防穿模高程
    var pts = [];
    var totalDist = 0;
    for (var i = 0; i < rawPts.length; i++) {
      if (i > 0) {
        totalDist += Math.hypot(rawPts[i][0] - rawPts[i - 1][0], rawPts[i][1] - rawPts[i - 1][1]);
      }
      pts.push({ x: rawPts[i][0], z: rawPts[i][1], dist: totalDist });
    }
    for (var j = 0; j < pts.length; j++) {
      var u = totalDist > 0 ? pts[j].dist / totalDist : 0;
      var baseArchY = 1.20 + 0.28 * Math.sin(u * Math.PI);
      var groundMax = getTerrainDeckClearY(pts[j].x, pts[j].z);
      pts[j].y = Math.max(baseArchY, groundMax + 0.20);
    }

    var width = 2.8;
    var hw = width * 0.5;
    var railOff = hw - 0.14;

    // 按逐段坡度桥板 + 转角方墩构建 crisp zigzag 九曲桥
    var postGeo = new THREE.BoxGeometry(0.17, 0.90, 0.17);
    var postCollarGeo = new THREE.BoxGeometry(0.22, 0.06, 0.22);
    var finialGeo = new THREE.SphereGeometry(0.10, 10, 8);

    for (var k = 0; k < pts.length - 1; k++) {
      var a = pts[k], b = pts[k + 1];
      var dx = b.x - a.x, dz = b.z - a.z, dy = b.y - a.y;
      var segLen = Math.hypot(dx, dz);
      if (segLen < 0.2) continue;
      var seg3Len = Math.hypot(segLen, dy);
      var mx = (a.x + b.x) * 0.5;
      var mz = (a.z + b.z) * 0.5;
      var my = (a.y + b.y) * 0.5;
      var yaw = Math.atan2(dx, dz);
      var segPitch = -Math.atan2(dy, segLen);
      var nx = Math.cos(yaw), nz = -Math.sin(yaw);

      // 花岗岩曲折桥板（随段坡度俯仰，严密贴合转角高程且避免草坪穿出）
      var slabGeo = new THREE.BoxGeometry(width, 0.44, seg3Len + 0.36);
      slabGeo.rotateX(segPitch);
      appendGeometryTransformed(stoneBucket, slabGeo, mx, my - 0.22, mz, yaw);

      // 朱红护栏双横梁（上扶手 + 中横梁 + 底槛）与密排立柱
      var topBarGeo = new THREE.BoxGeometry(0.12, 0.10, seg3Len + 0.16);
      topBarGeo.rotateX(segPitch);
      var midBarGeo = new THREE.BoxGeometry(0.085, 0.075, seg3Len + 0.16);
      midBarGeo.rotateX(segPitch);
      var botBarGeo = new THREE.BoxGeometry(0.10, 0.08, seg3Len + 0.16);
      botBarGeo.rotateX(segPitch);
      var balusterCount = Math.max(3, Math.floor(segLen / 0.55));
      var balGeo = new THREE.BoxGeometry(0.055, 0.66, 0.055);

      for (var side = -1; side <= 1; side += 2) {
        var rcx = mx + nx * railOff * side;
        var rcz = mz + nz * railOff * side;
        appendGeometryTransformed(railBucket, topBarGeo, rcx, my + 0.78, rcz, yaw);
        appendGeometryTransformed(railBucket, midBarGeo, rcx, my + 0.44, rcz, yaw);
        appendGeometryTransformed(railBucket, botBarGeo, rcx, my + 0.12, rcz, yaw);

        for (var bi = 1; bi < balusterCount; bi++) {
          var bt = bi / balusterCount - 0.5;
          var bx = rcx + (dx * bt);
          var by = my + (dy * bt);
          var bz = rcz + (dz * bt);
          appendGeometryTransformed(railBucket, balGeo, bx, by + 0.44, bz, yaw);
        }

        colliders.push(createObbCollider(rcx, rcz, 0.22, segLen * 0.5, yaw, Math.min(a.y, b.y) - 0.3, Math.max(a.y, b.y) + 1.4));
      }
    }

    // 曲折转角点折角石墩帽与深锚水下石柱（严格按前后段角平分线朝向）
    for (var m = 0; m < pts.length; m++) {
      var pm = pts[m];
      var tx = 0, tz = 0;
      if (m > 0) {
        var d1x = pm.x - pts[m - 1].x, d1z = pm.z - pts[m - 1].z;
        var l1 = Math.hypot(d1x, d1z) || 1;
        tx += d1x / l1; tz += d1z / l1;
      }
      if (m < pts.length - 1) {
        var d2x = pts[m + 1].x - pm.x, d2z = pts[m + 1].z - pm.z;
        var l2 = Math.hypot(d2x, d2z) || 1;
        tx += d2x / l2; tz += d2z / l2;
      }
      var tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen; tz /= tLen;
      var vyaw = Math.atan2(tx, tz);
      var vnx = Math.cos(vyaw), vnz = -Math.sin(vyaw);

      var pierBot = -2.2;
      var pierTop = pm.y - 0.38;
      var pierH = Math.max(0.8, pierTop - pierBot);
      var pierGeo = new THREE.BoxGeometry(width + 0.26, pierH, 0.68);
      appendGeometryTransformed(stoneBucket, pierGeo, pm.x, pierBot + pierH * 0.5, pm.z, vyaw);
      var capStoneGeo = new THREE.BoxGeometry(width + 0.44, 0.16, 0.90);
      appendGeometryTransformed(stoneBucket, capStoneGeo, pm.x, pierTop + 0.04, pm.z, vyaw);

      for (var s3 = -1; s3 <= 1; s3 += 2) {
        var px = pm.x + vnx * railOff * s3;
        var pz = pm.z + vnz * railOff * s3;
        appendGeometryTransformed(railBucket, postGeo, px, pm.y + 0.45, pz, vyaw);
        appendGeometryTransformed(railBucket, postCollarGeo, px, pm.y + 0.87, pz, vyaw);
        appendGeometryTransformed(railBucket, finialGeo, px, pm.y + 0.99, pz, 0);
      }
    }

    // 两端桥头花岗岩引步踏阶（3级台阶+深锚底基，严密搭接东西岸驳岸与湖心岛）
    function addApproachSteps(endPt, adjPt) {
      var ox = endPt.x - adjPt.x, oz = endPt.z - adjPt.z;
      var olen = Math.hypot(ox, oz) || 1;
      var ux = ox / olen, uz = oz / olen;
      var ayaw = Math.atan2(ux, uz);
      var stepGeo = new THREE.BoxGeometry(width + 0.22, 0.95, 0.85);
      for (var st = 0; st < 3; st++) {
        var dist = 0.45 + st * 0.72;
        var sx = endPt.x + ux * dist;
        var sz = endPt.z + uz * dist;
        var yStep = Math.max(endPt.y - (st + 1) * 0.14, getTerrainDeckClearY(sx, sz) + 0.08);
        appendGeometryTransformed(stoneBucket, stepGeo, sx, yStep - 0.475, sz, ayaw);
      }
    }
    addApproachSteps(pts[0], pts[1]);
    addApproachSteps(pts[pts.length - 1], pts[pts.length - 2]);

    var stoneMesh = finalizeBucketMesh(THREE, stoneBucket, graniteMat, 'yunhu_nine_turn_stone', true, true);
    var railMesh = finalizeBucketMesh(THREE, railBucket, redRailMat, 'yunhu_nine_turn_red_rails', true, true);
    return { stoneMesh: stoneMesh, railMesh: railMesh };
  }

  function buildYunhuBridges(THREE, Geo, Textures, colliders, context) {
    var yunhuGroup = new THREE.Group();
    yunhuGroup.name = 'yunhu_bridge_group';

    var graniteKey = Textures.hasTexture && Textures.hasTexture('granite_block') ? 'granite_block' : 'granite';
    var graniteMat = Textures.getMaterial(graniteKey, { repeatX: 2, repeatY: 2, roughness: 0.78 });
    var redRailMat = new THREE.MeshStandardMaterial({ color: 0x9e241d, roughness: 0.52, metalness: 0.08 });

    var northBridgeMesh = buildYunhuNorthBridge(THREE, Geo, graniteMat, colliders);
    if (northBridgeMesh) yunhuGroup.add(northBridgeMesh);

    var nineTurn = buildYunhuNineTurnBridge(THREE, Geo, graniteMat, redRailMat, colliders);
    if (nineTurn.stoneMesh) yunhuGroup.add(nineTurn.stoneMesh);
    if (nineTurn.railMesh) yunhuGroup.add(nineTurn.railMesh);

    if (context && context.landmarkers) {
      context.landmarkers.yunhu_bridge = yunhuGroup;
    }

    return yunhuGroup;
  }

  // ---------------------------------------------------------------------------
  // 5. 沿江老码头旧址广场（锚定 (+55, -295)，纵深 d ≈ 0..26m 适配真实 27.8m 岸距）
  // ---------------------------------------------------------------------------
  function buildOldWharfPlaza(THREE, Geo, Textures, graniteMat, historicMat, metalMat, colliders, nightEmitters, context) {
    var group = new THREE.Group();
    group.name = 'yanjiang_old_wharf_plaza';

    var graniteBucket = createMergeBucket(true);
    var historicBucket = createMergeBucket(true);
    var metalBucket = createMergeBucket(false);

    var anchor = [55, -295];
    var res = Geo.closestOnPolyline(anchor[0], anchor[1], Geo.RIVER_EAST_BANK);
    var rA = Geo.RIVER_EAST_BANK[res.segIdx];
    var rB = Geo.RIVER_EAST_BANK[res.segIdx + 1];
    var bankX = rA[0] + (rB[0] - rA[0]) * res.t;
    var bankZ = rA[1] + (rB[1] - rA[1]) * res.t;

    var dx = bankX - anchor[0];
    var dz = bankZ - anchor[1];
    var bankDist = Math.hypot(dx, dz) || 20.0;
    var ux = dx / bankDist;
    var uz = dz / bankDist;
    var nx = -uz;
    var nz = ux;
    var yaw = Math.atan2(ux, uz);

    var lanternMat = new THREE.MeshStandardMaterial({
      color: 0xd93829,
      emissive: new THREE.Color(0xff5a2a),
      emissiveIntensity: 0.15,
      roughness: 0.4
    });
    nightEmitters.emissiveMaterials.push({
      material: lanternMat,
      dayIntensity: 0.15,
      duskIntensity: 2.2
    });

    function posAt(d, lat) {
      return [anchor[0] + ux * d + nx * (lat || 0), anchor[1] + uz * d + nz * (lat || 0)];
    }

    // 总纵深 d ≈ 0..26m：平台 (0..10.5m) -> 亲水台阶 (10.5..20.5m) -> 水际石墩平台 (20.5..25.8m)
    var pMid = posAt(5.2, 0);
    var pBaseY = Geo.getGroundHeight(pMid[0], pMid[1]);
    var plazaTopY = Math.max(pBaseY + 0.16, 2.38);

    // 1) 临江石板广场平台 (d = 0 .. 10.5m, 宽 16m)
    var plazaBox = new THREE.BoxGeometry(16, 1.8, 10.5);
    appendGeometryTransformed(historicBucket, plazaBox, pMid[0], plazaTopY - 0.9, pMid[1], yaw);

    // 2) "棉湖老码头" 纪念石牌坊 (d = 4.2m) —— 带阶梯鼓形柱础、雕花石雀替与脊饰屋檐
    var archD = 4.2;
    var colOffsets = [-4.4, -2.3, 2.3, 4.4];

    for (var c = 0; c < colOffsets.length; c++) {
      var isInner = Math.abs(colOffsets[c]) < 2.8;
      var colH = isInner ? 5.2 : 4.2;
      var wPos = posAt(archD, colOffsets[c]);
      // 柱身
      appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(0.50, colH, 0.50), wPos[0], plazaTopY + colH * 0.5, wPos[1], yaw);
      // 两阶石柱础（下大方座 + 上收分抱鼓石础）
      appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(0.86, 0.24, 0.86), wPos[0], plazaTopY + 0.12, wPos[1], yaw);
      appendGeometryTransformed(graniteBucket, new THREE.CylinderGeometry(0.36, 0.44, 0.34, 8), wPos[0], plazaTopY + 0.41, wPos[1], yaw);
      // 柱头斗盘
      appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(0.68, 0.16, 0.68), wPos[0], plazaTopY + colH - 0.08, wPos[1], yaw);
      colliders.push(createObbCollider(wPos[0], wPos[1], 0.45, 0.45, yaw, plazaTopY, plazaTopY + colH));
    }

    // 梁枋与石雕雀替托座
    var archCenter = posAt(archD, 0);
    appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(9.8, 0.72, 0.56), archCenter[0], plazaTopY + 4.12, archCenter[1], yaw);
    appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(4.6, 0.42, 0.48), archCenter[0], plazaTopY + 3.55, archCenter[1], yaw);
    var corbelGeo = new THREE.BoxGeometry(0.46, 0.38, 0.36);
    var corbelOffsets = [-4.05, -2.65, -1.92, 1.92, 2.65, 4.05];
    for (var cb = 0; cb < corbelOffsets.length; cb++) {
      var cbPos = posAt(archD, corbelOffsets[cb]);
      var cbY = Math.abs(corbelOffsets[cb]) < 2.2 ? plazaTopY + 3.52 : plazaTopY + 3.60;
      appendGeometryTransformed(graniteBucket, corbelGeo, cbPos[0], cbY, cbPos[1], yaw);
    }

    // 主跨及边跨牌坊石檐与正脊饰
    appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(6.0, 0.34, 1.52), archCenter[0], plazaTopY + 5.40, archCenter[1], yaw);
    appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(5.6, 0.24, 0.92), archCenter[0], plazaTopY + 5.66, archCenter[1], yaw);
    appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(5.8, 0.20, 0.30), archCenter[0], plazaTopY + 5.86, archCenter[1], yaw);
    for (var side = -1; side <= 1; side += 2) {
      var wingPos = posAt(archD, side * 3.45);
      appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(3.1, 0.28, 1.24), wingPos[0], plazaTopY + 4.44, wingPos[1], yaw);
      appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(2.8, 0.18, 0.72), wingPos[0], plazaTopY + 4.65, wingPos[1], yaw);
      var ridgeFinPos = posAt(archD, side * 2.85);
      appendGeometryTransformed(graniteBucket, new THREE.SphereGeometry(0.14, 8, 6), ridgeFinPos[0], plazaTopY + 6.02, ridgeFinPos[1], 0);
    }

    var plaqueMat = Textures.createSignMaterial('棉湖老码头', 'stone_carved');
    var plaqueF = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.92, 0.62), plaqueMat);
    plaqueF.name = 'wharf_arch_plaque';
    plaqueF.position.set(archCenter[0], plazaTopY + 4.82, archCenter[1]);
    plaqueF.rotation.y = yaw;
    group.add(plaqueF);

    // 3) 侧翼 "榕江古渡" 纪念碑 (d = 6.2m, lat = +6.4m)
    var stelePos = posAt(6.2, 6.4);
    appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(2.2, 0.55, 1.4), stelePos[0], plazaTopY + 0.275, stelePos[1], yaw + Math.PI * 0.5);
    var steleBody = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 2.3, 0.42),
      Textures.createSignMaterial('榕江古渡', 'gold_black')
    );
    steleBody.name = 'wharf_stele';
    steleBody.position.set(stelePos[0], plazaTopY + 1.68, stelePos[1]);
    steleBody.rotation.y = yaw + Math.PI * 0.5;
    steleBody.castShadow = true;
    group.add(steleBody);
    colliders.push(createObbCollider(stelePos[0], stelePos[1], 1.2, 0.8, yaw + Math.PI * 0.5, plazaTopY, plazaTopY + 3.0));

    // 系船石桩（蘑菇头石桩 + 铸铁系船环）辅助函数
    var bolShaftGeo = new THREE.CylinderGeometry(0.18, 0.23, 0.56, 12);
    var bolCapGeo = new THREE.SphereGeometry(0.22, 10, 8);
    bolCapGeo.scale(1, 0.55, 1);
    var bolBaseGeo = new THREE.BoxGeometry(0.56, 0.14, 0.56);
    var ironRingGeo = new THREE.TorusGeometry(0.13, 0.032, 8, 14);
    ironRingGeo.rotateX(-0.22);
    var ironLugGeo = new THREE.BoxGeometry(0.10, 0.10, 0.12);

    function addMooringBollard(bx, by, bz) {
      appendGeometryTransformed(graniteBucket, bolBaseGeo, bx, by + 0.07, bz, yaw);
      appendGeometryTransformed(graniteBucket, bolShaftGeo, bx, by + 0.42, bz, 0);
      appendGeometryTransformed(graniteBucket, bolCapGeo, bx, by + 0.70, bz, 0);
      // 面向河道的系船铁环与铁耳
      var ringX = bx + ux * 0.21;
      var ringZ = bz + uz * 0.21;
      appendGeometryTransformed(metalBucket, ironLugGeo, ringX, by + 0.48, ringZ, yaw);
      appendGeometryTransformed(metalBucket, ironRingGeo, bx + ux * 0.26, by + 0.40, bz + uz * 0.26, yaw);
    }

    // 4) 广场两侧防坠压顶矮墙与上广场系船石桩 (d = 5 .. 10.5m)
    for (var bSide = -1; bSide <= 1; bSide += 2) {
      var railPos = posAt(7.8, bSide * 7.6);
      appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(0.42, 0.80, 5.4), railPos[0], plazaTopY + 0.40, railPos[1], yaw);
      appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(0.54, 0.14, 5.5), railPos[0], plazaTopY + 0.84, railPos[1], yaw);
      colliders.push(createObbCollider(railPos[0], railPos[1], 0.3, 2.7, yaw, plazaTopY - 0.2, plazaTopY + 1.2));

      var bolPos = posAt(9.2, bSide * 6.0);
      addMooringBollard(bolPos[0], plazaTopY, bolPos[1]);
    }

    // 5) 亲水下行花岗岩码头石梯 (d = 10.5 .. bankDist + 0.5 ≈ 20.6m, y = plazaTopY -> -0.35m)
    var stepStart = 10.5;
    var stepEnd = Math.min(21.2, Math.max(18.5, bankDist + 0.5));
    var downSteps = 12;
    var downStepD = (stepEnd - stepStart) / downSteps;
    for (var ds = 0; ds < downSteps; ds++) {
      var dsd = stepStart + (ds + 0.5) * downStepD;
      var dsy = plazaTopY - ((ds + 1) / downSteps) * (plazaTopY - (-0.35));
      var dsp = posAt(dsd, 0);
      var blockH = Math.max(1.8, dsy - (-3.2));
      var stGeo = new THREE.BoxGeometry(10.0, blockH, downStepD + 0.22);
      appendGeometryTransformed(graniteBucket, stGeo, dsp[0], dsy - blockH * 0.5, dsp[1], yaw);
    }

    // 石梯两侧阶梯式挡墙与花岗岩压顶、上下端望柱球头
    var cheekSpan = stepEnd - stepStart;
    var cheekPitch = Math.atan2(plazaTopY - (-0.35), cheekSpan);
    var cheekDiagLen = Math.hypot(cheekSpan, plazaTopY - (-0.35));
    var cheekPostGeo = new THREE.BoxGeometry(0.56, 1.05, 0.56);
    var cheekCapGeo = new THREE.BoxGeometry(0.66, 0.14, 0.66);
    var cheekBallGeo = new THREE.SphereGeometry(0.16, 10, 8);
    for (var cSide = -1; cSide <= 1; cSide += 2) {
      var latC = cSide * 5.22;
      // 阶梯挡墙墙体（每2级一阶）
      for (var cw = 0; cw < downSteps; cw += 2) {
        var cwd = stepStart + (cw + 1.0) * downStepD;
        var cwy = plazaTopY - ((cw + 1.2) / downSteps) * (plazaTopY - (-0.35)) + 0.55;
        var cwp = posAt(cwd, latC);
        var cwH = Math.max(2.2, cwy - (-3.0));
        appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(0.46, cwH, downStepD * 2.15), cwp[0], cwy - cwH * 0.5, cwp[1], yaw);
      }
      // 斜坡连续花岗岩压顶石条
      var copeMid = posAt((stepStart + stepEnd) * 0.5, latC);
      var copeMidY = (plazaTopY + (-0.35)) * 0.5 + 0.64;
      var copeGeo = new THREE.BoxGeometry(0.58, 0.16, cheekDiagLen + 0.45);
      copeGeo.rotateX(cheekPitch);
      appendGeometryTransformed(graniteBucket, copeGeo, copeMid[0], copeMidY, copeMid[1], yaw);

      // 石梯顶部与底部望柱球头
      var topPostP = posAt(stepStart, latC);
      appendGeometryTransformed(graniteBucket, cheekPostGeo, topPostP[0], plazaTopY + 0.42, topPostP[1], yaw);
      appendGeometryTransformed(graniteBucket, cheekCapGeo, topPostP[0], plazaTopY + 1.00, topPostP[1], yaw);
      appendGeometryTransformed(graniteBucket, cheekBallGeo, topPostP[0], plazaTopY + 1.20, topPostP[1], 0);

      var botPostP = posAt(stepEnd, latC);
      appendGeometryTransformed(graniteBucket, cheekPostGeo, botPostP[0], -0.35 + 0.42, botPostP[1], yaw);
      appendGeometryTransformed(graniteBucket, cheekCapGeo, botPostP[0], -0.35 + 1.00, botPostP[1], yaw);
      appendGeometryTransformed(graniteBucket, cheekBallGeo, botPostP[0], -0.35 + 1.20, botPostP[1], 0);
    }

    // 6) 水际下码头石墩平台 (d = stepEnd .. stepEnd + 4.8 <= 26m，贴岸水际而不跨越河道) + 水际系船桩
    var lowerD = stepEnd + 2.4;
    var lowerPos = posAt(lowerD, 0);
    appendGeometryTransformed(graniteBucket, new THREE.BoxGeometry(11.4, 3.45, 4.8), lowerPos[0], -0.35 - 1.725, lowerPos[1], yaw);
    for (var lSide = -1; lSide <= 1; lSide += 2) {
      var lowBolP = posAt(lowerD + 1.4, lSide * 4.5);
      addMooringBollard(lowBolP[0], -0.35, lowBolP[1]);
    }

    // 合并两盏牌坊红灯笼为单个 Mesh
    var lanternBucket = createMergeBucket(false);
    var lSphere = new THREE.SphereGeometry(0.24, 10, 8);
    lSphere.scale(1.0, 1.25, 1.0);
    for (var ls = -1; ls <= 1; ls += 2) {
      var lntPos = posAt(archD + 0.34, ls * 1.9);
      appendGeometryTransformed(lanternBucket, lSphere, lntPos[0], plazaTopY + 3.55, lntPos[1], 0);
    }

    var wGraniteMesh = finalizeBucketMesh(THREE, graniteBucket, graniteMat, 'wharf_granite_masonry', true, true);
    if (wGraniteMesh) group.add(wGraniteMesh);
    var wHistoricMesh = finalizeBucketMesh(THREE, historicBucket, historicMat, 'wharf_plaza_paving', false, true);
    if (wHistoricMesh) group.add(wHistoricMesh);
    var wMetalMesh = finalizeBucketMesh(THREE, metalBucket, metalMat, 'wharf_mooring_iron', true, false);
    if (wMetalMesh) group.add(wMetalMesh);
    var lanternMesh = finalizeBucketMesh(THREE, lanternBucket, lanternMat, 'wharf_lanterns', false, false);
    if (lanternMesh) group.add(lanternMesh);

    var postLight = new THREE.PointLight(0xff9944, 0, 48, 1.8);
    postLight.position.set(archCenter[0], plazaTopY + 4.0, archCenter[1]);
    group.add(postLight);
    nightEmitters.lights.push(postLight);

    if (context && context.landmarkers) {
      context.landmarkers.old_wharf = group;
    }

    return group;
  }

  // ---------------------------------------------------------------------------
  // 6. 模块主入口 build(scene, context)
  // ---------------------------------------------------------------------------
  function build(scene, context) {
    var THREE = global.THREE;
    var Geo = (context && context.geo) || MianhuApp.Geo;
    var Textures = (context && context.textures) || MianhuApp.Textures;

    var group = new THREE.Group();
    group.name = 'roads_bridges_group';

    var colliders = [];
    var nightEmitters = {
      lights: [],
      emissiveMaterials: []
    };

    var asphaltLanedMat = Textures.getMaterial('asphalt_laned', {
      repeatX: 1,
      repeatY: 1,
      roughness: 0.82,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    var asphaltPlainMat = Textures.getMaterial('asphalt', {
      repeatX: 1,
      repeatY: 1,
      roughness: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    var stoneRoadMat = Textures.getMaterial('stone_paving', {
      repeatX: 1,
      repeatY: 1,
      roughness: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    var oldAlleyMat = Textures.getMaterial('old_alley_stone', {
      repeatX: 1,
      repeatY: 1,
      roughness: 0.89,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    var graniteKey = Textures.hasTexture && Textures.hasTexture('granite_block') ? 'granite_block' : 'granite';
    var graniteMat = Textures.getMaterial('granite', {
      repeatX: 2,
      repeatY: 2,
      roughness: 0.78
    });
    var graniteBlockMat = Textures.getMaterial(graniteKey, {
      repeatX: 2,
      repeatY: 2,
      roughness: 0.78
    });
    var sidewalkMat = Textures.getMaterial(graniteKey, {
      repeatX: 1,
      repeatY: 1,
      roughness: 0.80,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    var curbMat = Textures.getMaterial('granite', {
      repeatX: 1,
      repeatY: 1,
      roughness: 0.76,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    var concreteMat = Textures.getMaterial('granite', {
      color: 0xc8c5bc,
      repeatX: 2,
      repeatY: 2,
      roughness: 0.85
    });
    var grassMat = new THREE.MeshStandardMaterial({ color: 0x4c823f, roughness: 0.9, metalness: 0.02 });
    var railMetalMat = new THREE.MeshStandardMaterial({ color: 0x6f7882, roughness: 0.45, metalness: 0.65 });
    var lampBulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff0c8,
      emissive: new THREE.Color(0xffbe55),
      emissiveIntensity: 0.05,
      roughness: 0.2
    });
    nightEmitters.emissiveMaterials.push({
      material: lampBulbMat,
      dayIntensity: 0.05,
      duskIntensity: 2.6
    });

    // 合并几何桶（控制总 Draw Calls <= 28）
    var asphaltRoadBucket = createMergeBucket(true);
    var historicBucket = createMergeBucket(true);
    var asphaltPlainBucket = createMergeBucket(true);
    var oldAlleyBucket = createMergeBucket(true);
    var graniteBucket = createMergeBucket(true);
    var sidewalkBucket = createMergeBucket(true);
    var curbBucket = createMergeBucket(true);
    var turfBucket = createMergeBucket(false);
    var concreteBucket = createMergeBucket(true);
    var metalBucket = createMergeBucket(false);
    var bulbBucket = createMergeBucket(false);

    // 1. 主次干道与历史街巷
    for (var i = 0; i < Geo.ROADS.length; i++) {
      var road = Geo.ROADS[i];
      if (road.isBridge) continue;
      var targetBucket = road.isHistoric ? historicBucket : asphaltRoadBucket;
      var uvU = road.isHistoric ? Math.max(1.0, road.width / 5.0) : 1.0;
      var uvV = road.isHistoric ? 5.0 : 16.0;
      appendRoadRibbon(THREE, Geo, targetBucket, road.points, road.width, getTierOffset(road.tier), uvU, uvV, 12, 0.35);
    }

    // 2. OSM 次级街巷网 (192 条合批为 2 个网格：老城青石巷 + 住宅/凤江铺装巷)
    buildMinorRoads(THREE, Geo, oldAlleyBucket, asphaltPlainBucket);

    // 3. 交叉口圆盘垫片与斑马线
    var crosswalkMesh = buildIntersectionPadsAndCrosswalks(THREE, Geo, historicBucket, asphaltPlainBucket);

    // 3B. 主城区花岗岩人行道与路缘石/排水明沟带
    buildUrbanSidewalksAndCurbs(THREE, Geo, sidewalkBucket, curbBucket);

    // 4. 棉湖大道 / 京棉公路中央绿化隔离带
    buildMedians(THREE, Geo, graniteBucket, turfBucket, colliders);

    // 5. 跨江公路大桥 & 全网 8 座跨溪桥（将棉湖大桥独立成组并注册至 context.landmarkers.mianhu_bridge）
    var bridgeLightGroup = new THREE.Group();
    bridgeLightGroup.name = 'bridge_point_lights';
    for (var b = 0; b < Geo.ROADS.length; b++) {
      var bRoad = Geo.ROADS[b];
      if (!bRoad.isBridge || bRoad.isFootbridge) continue;
      if (bRoad.isCreekBridge) {
        buildCreekBridge(THREE, Geo, bRoad, asphaltRoadBucket, graniteBucket, metalBucket, colliders);
      } else if (bRoad.id === 'mianhu_bridge') {
        var mbGroup = new THREE.Group();
        mbGroup.name = 'mianhu_bridge';
        var mbDeck = createMergeBucket(true);
        var mbConcrete = createMergeBucket(true);
        var mbGranite = createMergeBucket(true);
        var mbMetal = createMergeBucket(false);
        var mbBulb = createMergeBucket(false);
        var mbLights = buildHighwayBridge(THREE, Geo, bRoad, mbDeck, mbConcrete, mbGranite, mbMetal, mbBulb, colliders, nightEmitters);
        mbGroup.add(mbLights);
        var mbParts = [
          { b: mbDeck, mat: asphaltLanedMat, n: 'mianhu_bridge_deck', c: false, r: true },
          { b: mbConcrete, mat: concreteMat, n: 'mianhu_bridge_concrete', c: true, r: true },
          { b: mbGranite, mat: graniteBlockMat, n: 'mianhu_bridge_granite_piers', c: true, r: true },
          { b: mbMetal, mat: railMetalMat, n: 'mianhu_bridge_metal_rails', c: true, r: false },
          { b: mbBulb, mat: lampBulbMat, n: 'mianhu_bridge_lamp_bulbs', c: false, r: false }
        ];
        for (var mp = 0; mp < mbParts.length; mp++) {
          var pm = finalizeBucketMesh(THREE, mbParts[mp].b, mbParts[mp].mat, mbParts[mp].n, mbParts[mp].c, mbParts[mp].r);
          if (pm) mbGroup.add(pm);
        }
        group.add(mbGroup);
        if (context && context.landmarkers) {
          context.landmarkers.mianhu_bridge = mbGroup;
        }
      } else {
        bridgeLightGroup.add(
          buildHighwayBridge(THREE, Geo, bRoad, asphaltRoadBucket, concreteBucket, graniteBucket, metalBucket, bulbBucket, colliders, nightEmitters)
        );
      }
    }
    group.add(bridgeLightGroup);

    // 6. 云湖两座真实古桥（S 型云湖古桥 + 九曲桥）
    group.add(buildYunhuBridges(THREE, Geo, Textures, colliders, context));

    // 7. 沿江老码头旧址广场 (+55, -295)（注册至 context.landmarkers.old_wharf）
    group.add(buildOldWharfPlaza(THREE, Geo, Textures, graniteBlockMat, stoneRoadMat, railMetalMat, colliders, nightEmitters, context));

    // 装配全部合并后的高效 Mesh
    var meshDefs = [
      { bucket: asphaltRoadBucket, mat: asphaltLanedMat, name: 'road_network_asphalt', cast: false, recv: true },
      { bucket: historicBucket, mat: stoneRoadMat, name: 'road_network_historic', cast: false, recv: true },
      { bucket: asphaltPlainBucket, mat: asphaltPlainMat, name: 'osm_minor_paved_and_pads', cast: false, recv: true },
      { bucket: oldAlleyBucket, mat: oldAlleyMat, name: 'osm_minor_old_alleys', cast: false, recv: true },
      { bucket: sidewalkBucket, mat: sidewalkMat, name: 'urban_core_sidewalks', cast: false, recv: true },
      { bucket: curbBucket, mat: curbMat, name: 'urban_core_curbs', cast: false, recv: true },
      { bucket: graniteBucket, mat: graniteMat, name: 'bridge_median_wharf_granite', cast: true, recv: true },
      { bucket: turfBucket, mat: grassMat, name: 'median_turf', cast: false, recv: true },
      { bucket: concreteBucket, mat: concreteMat, name: 'highway_bridges_concrete', cast: true, recv: true },
      { bucket: metalBucket, mat: railMetalMat, name: 'bridges_metal_rails', cast: true, recv: false },
      { bucket: bulbBucket, mat: lampBulbMat, name: 'bridges_lamp_bulbs', cast: false, recv: false }
    ];

    for (var mi = 0; mi < meshDefs.length; mi++) {
      var md = meshDefs[mi];
      var m = finalizeBucketMesh(THREE, md.bucket, md.mat, md.name, md.cast, md.recv);
      if (m) group.add(m);
    }
    if (crosswalkMesh) group.add(crosswalkMesh);

    if (scene) {
      scene.add(group);
    }

    function update() {
      // 桥梁夜景灯具由 app.js 统一驱动 nightEmitters，此处预留帧更新钩子
    }

    return {
      group: group,
      colliders: colliders,
      nightEmitters: nightEmitters,
      update: update
    };
  }

  MianhuApp.RoadsBridges = {
    build: build
  };
})(typeof window !== 'undefined' ? window : globalThis);
