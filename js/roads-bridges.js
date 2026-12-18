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

      // 左侧水平法线
      var nx = -tz;
      var nz = tx;
      // 拐角斜接长度限制，防止锐角尖刺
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
    if (tier === 1) return 0.116; // +0.016m above 0.10m roadbed
    if (tier === 2) return 0.108; // +0.008m above 0.10m roadbed
    return 0.100;                 // +0.000m above 0.10m roadbed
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
  // 1. 普通地面道路网（分层防 Z-fighting + 路肩裙边 + 棉湖大道中央绿化带 + 斑马线）
  // ---------------------------------------------------------------------------
  function buildRoadSurfaceMesh(THREE, Geo, road, mat) {
    var pts = subdividePolyline(road.points, 12);
    var normals = computePointNormals(pts);
    var hw = road.width * 0.5;
    var yOff = getTierOffset(road.tier);
    var isHistoric = !!road.isHistoric;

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
      // 保持路面横坡平顺，避免局部凹凸
      var yMid = (yL + yR) * 0.5;
      yL = yMid;
      yR = yMid;

      var vCoord = isHistoric ? p.dist / 5.0 : p.dist / 16.0;
      var uMax = isHistoric ? Math.max(1.0, road.width / 5.0) : 1.0;

      // 4 verts per station: L_skirt_bot(0), L_top(1), R_top(2), R_skirt_bot(3)
      positions.push(
        lx, yL - 0.35, lz,
        lx, yL, lz,
        rx, yR, rz,
        rx, yR - 0.35, rz
      );
      uvs.push(
        0, vCoord,
        0, vCoord,
        uMax, vCoord,
        uMax, vCoord
      );

      if (i < pts.length - 1) {
        var b0 = i * 4;
        var b1 = (i + 1) * 4;
        // 顶面 (+Y)
        indices.push(b0 + 1, b1 + 1, b0 + 2, b0 + 2, b1 + 1, b1 + 2);
        // 左侧路肩护坡裙边 (+N)
        indices.push(b0 + 0, b1 + 0, b0 + 1, b0 + 1, b1 + 0, b1 + 1);
        // 右侧路肩护坡裙边 (-N)
        indices.push(b0 + 2, b1 + 2, b0 + 3, b0 + 3, b1 + 2, b1 + 3);
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    var mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'road_' + road.id;
    mesh.receiveShadow = true;
    return mesh;
  }

  function buildIntersectionPadsAndCrosswalks(THREE, Geo, Textures) {
    var group = new THREE.Group();
    group.name = 'road_intersections_markings';

    var asphaltPlainMat = Textures.getMaterial('asphalt', {
      repeatX: 2,
      repeatY: 2,
      roughness: 0.84,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    var stonePadMat = Textures.getMaterial('stone_paving', {
      repeatX: 2,
      repeatY: 2,
      roughness: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });

    // 统计各 NODES 处相交的普通道路最高层级与最大宽度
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

    // 交叉口平滑圆盘垫片（消除不同角度转角接缝）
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
      var padGeo = new THREE.CylinderGeometry(maxW * 0.50, maxW * 0.50, 0.22, 16);
      var pad = new THREE.Mesh(padGeo, allHistoric ? stonePadMat : asphaltPlainMat);
      pad.position.set(entry.x, gy - 0.11, entry.z);
      pad.receiveShadow = true;
      group.add(pad);
    });

    // 主要路口斑马线贴花（位于所属道路顶面 +0.012m 之上）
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
      Geo.NODES.YANJIANG_JIEFANG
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
      var jKey = jPt[0] + ',' + jPt[1];
      var info = nodeMap.get(jKey);
      if (!info) continue;

      for (var rIdx = 0; rIdx < info.roads.length; rIdx++) {
        var item = info.roads[rIdx];
        var rd = item.road;
        if (rd.width < 8) continue; // 打铁街窄巷不画机动车道斑马线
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
            // 棉湖大道中央绿化带区域跳过条纹
            if (rd.hasMedian && Math.abs(lat) < 1.5) continue;
            addStripeQuad(cx + nx * lat, cz + nz * lat, ux, uz, nx, nz, 1.85, 0.34, yTop);
          }
        }
      }
    }

    if (cwPositions.length > 0) {
      var cwGeo = new THREE.BufferGeometry();
      cwGeo.setAttribute('position', new THREE.Float32BufferAttribute(cwPositions, 3));
      cwGeo.setAttribute('normal', new THREE.Float32BufferAttribute(cwNormals, 3));
      cwGeo.setIndex(cwIndices);
      var cwMesh = new THREE.Mesh(cwGeo, cwMat);
      cwMesh.name = 'road_crosswalks';
      cwMesh.receiveShadow = true;
      group.add(cwMesh);
    }

    return group;
  }

  function buildMianhuAveMedian(THREE, Geo, Textures, colliders) {
    var ave = Geo.getRoadById('mianhu_ave');
    if (!ave) return null;

    var group = new THREE.Group();
    group.name = 'mianhu_ave_median';

    var curbMat = Textures.getMaterial('granite', { repeatX: 2, repeatY: 1, roughness: 0.78 });
    var grassMat = new THREE.MeshStandardMaterial({ color: 0x4c823f, roughness: 0.9, metalness: 0.02 });

    var pts = ave.points;
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1];
      var dx = b[0] - a[0], dz = b[1] - a[1];
      var len = Math.hypot(dx, dz);
      var trim = 18.0; // 路口退让 18m 供转弯与斑马线通行
      if (len <= trim * 2 + 10) continue;

      var ux = dx / len, uz = dz / len;
      var yaw = Math.atan2(dx, dz);
      var steps = Math.max(1, Math.ceil((len - trim * 2) / 40));
      var usableLen = len - trim * 2;
      var subLen = usableLen / steps;

      for (var s = 0; s < steps; s++) {
        var d0 = trim + s * subLen;
        var d1 = trim + (s + 1) * subLen;
        var dMid = (d0 + d1) * 0.5;
        var mx = a[0] + ux * dMid;
        var mz = a[1] + uz * dMid;
        var gy = Geo.getGroundHeight(mx, mz) + getTierOffset(ave.tier);

        var curbGeo = new THREE.BoxGeometry(2.4, 0.34, subLen - 0.6);
        var curb = new THREE.Mesh(curbGeo, curbMat);
        curb.position.set(mx, gy + 0.10, mz);
        curb.rotation.y = yaw;
        curb.castShadow = true;
        curb.receiveShadow = true;
        group.add(curb);

        var turfGeo = new THREE.BoxGeometry(1.9, 0.08, subLen - 1.1);
        var turf = new THREE.Mesh(turfGeo, grassMat);
        turf.position.set(mx, gy + 0.28, mz);
        turf.rotation.y = yaw;
        turf.receiveShadow = true;
        group.add(turf);

        colliders.push(createObbCollider(mx, mz, 1.25, subLen * 0.5, yaw, gy - 0.2, gy + 0.6));
      }
    }
    return group;
  }

  // ---------------------------------------------------------------------------
  // 2. 跨江公路大桥（棉湖大桥 & S237 东北跨江桥）
  // ---------------------------------------------------------------------------
  function buildHighwayBridge(THREE, Geo, Textures, road, colliders, nightEmitters) {
    var bridgeGroup = new THREE.Group();
    bridgeGroup.name = 'bridge_' + road.id;

    var pts = road.points;
    var sStart = road.spanStartIdx != null ? road.spanStartIdx : 1;
    var sEnd = road.spanEndIdx != null ? road.spanEndIdx : 2;
    var rEnd = road.rampEndIdx != null ? road.rampEndIdx : 3;
    var width = road.width;
    var hw = width * 0.5;

    var asphaltMat = Textures.getMaterial('asphalt_laned', {
      repeatX: 1,
      repeatY: 1,
      roughness: 0.80,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    var concreteMat = Textures.getMaterial('granite', {
      color: 0xc8c5bc,
      repeatX: 2,
      repeatY: 2,
      roughness: 0.85
    });
    var railMetalMat = new THREE.MeshStandardMaterial({ color: 0x6f7882, roughness: 0.45, metalness: 0.65 });
    var poleMat = new THREE.MeshStandardMaterial({ color: 0x56606b, roughness: 0.5, metalness: 0.6 });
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

    // A. 沿桥跨与引桥采样 (segIdx 0..rEnd-1)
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

    // 1) 沥青桥面铺装 + 混凝土箱梁底腹板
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

      // 箱梁截面：顶翼缘 ±(hw+0.55), 底板 ±(hw*0.62)
      var topHw = hw + 0.55;
      var botHw = hw * 0.62;
      var girderDepth = 1.55;
      if (st.segIdx >= sStart && st.segIdx < sEnd) {
        // 主跨桥墩/桥台加腋变截面箱梁
        girderDepth = 1.45 + 0.85 * Math.pow(Math.cos(st.t * Math.PI), 2);
      }
      var gyGround = Geo.getGroundHeight(st.x, st.z);
      var botY = st.y - girderDepth;
      // 接地段引桥直接延伸至地面以下避免悬空
      if (st.y - gyGround < 2.2) {
        botY = Math.min(botY, gyGround - 1.2);
      }

      var tlx = st.x + nm.x * topHw, tlz = st.z + nm.z * topHw;
      var trx = st.x - nm.x * topHw, trz = st.z - nm.z * topHw;
      var blx = st.x + nm.x * botHw, blz = st.z + nm.z * botHw;
      var brx = st.x - nm.x * botHw, brz = st.z - nm.z * botHw;

      // 6 vertices per station: TL(0), TR(1), BR(2), BL(3), EdgeL_bot(4), EdgeR_bot(5)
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
        // 顶面翼缘 (+Y)
        boxIdx.push(b0 + 0, b1 + 0, b0 + 1, b0 + 1, b1 + 0, b1 + 1);
        // 左侧竖沿 + 左斜腹板 (+N)
        boxIdx.push(b0 + 4, b1 + 4, b0 + 0, b0 + 0, b1 + 4, b1 + 0);
        boxIdx.push(b0 + 3, b1 + 3, b0 + 4, b0 + 4, b1 + 3, b1 + 4);
        // 右侧竖沿 + 右斜腹板 (-N)
        boxIdx.push(b0 + 1, b1 + 1, b0 + 5, b0 + 5, b1 + 1, b1 + 5);
        boxIdx.push(b0 + 5, b1 + 5, b0 + 2, b0 + 2, b1 + 5, b1 + 2);
        // 底板 (-Y)
        boxIdx.push(b0 + 2, b1 + 2, b0 + 3, b0 + 3, b1 + 2, b1 + 3);
      }
    }

    var deckGeo = new THREE.BufferGeometry();
    deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute(deckUv, 2));
    deckGeo.setIndex(deckIdx);
    deckGeo.computeVertexNormals();
    var deckMesh = new THREE.Mesh(deckGeo, asphaltMat);
    deckMesh.receiveShadow = true;
    bridgeGroup.add(deckMesh);

    var boxGeo = new THREE.BufferGeometry();
    boxGeo.setAttribute('position', new THREE.Float32BufferAttribute(boxPos, 3));
    boxGeo.setAttribute('uv', new THREE.Float32BufferAttribute(boxUv, 2));
    boxGeo.setIndex(boxIdx);
    boxGeo.computeVertexNormals();
    var boxMesh = new THREE.Mesh(boxGeo, concreteMat);
    boxMesh.castShadow = true;
    boxMesh.receiveShadow = true;
    bridgeGroup.add(boxMesh);

    // 2) 左右防撞护栏与钢管扶手 + 防穿模碰撞体
    var guardOffset = hw + 0.25;
    for (var side = -1; side <= 1; side += 2) {
      var gPos = [], gIdx = [], rPos = [], rIdx = [];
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
          gx + outX, st2.y + 0.65, gz + outZ,
          gx - outX, st2.y + 0.65, gz - outZ
        );
        rPos.push(
          gx - outX * 0.5, st2.y + 0.92, gz - outZ * 0.5,
          gx + outX * 0.5, st2.y + 0.92, gz + outZ * 0.5,
          gx + outX * 0.5, st2.y + 1.04, gz + outZ * 0.5,
          gx - outX * 0.5, st2.y + 1.04, gz - outZ * 0.5
        );
        if (k < stations.length - 1) {
          var gb = k * 4, gn = (k + 1) * 4;
          if (side > 0) {
            gIdx.push(gb + 3, gb + 2, gn + 3, gb + 2, gn + 2, gn + 3);
            gIdx.push(gb + 0, gb + 3, gn + 0, gb + 3, gn + 3, gn + 0);
            gIdx.push(gb + 2, gb + 1, gn + 2, gb + 1, gn + 1, gn + 2);
            rIdx.push(gb + 3, gb + 2, gn + 3, gb + 2, gn + 2, gn + 3);
            rIdx.push(gb + 0, gb + 3, gn + 0, gb + 3, gn + 3, gn + 0);
            rIdx.push(gb + 2, gb + 1, gn + 2, gb + 1, gn + 1, gn + 2);
          } else {
            gIdx.push(gb + 2, gb + 3, gn + 2, gb + 3, gn + 3, gn + 2);
            gIdx.push(gb + 3, gb + 0, gn + 3, gb + 0, gn + 0, gn + 3);
            gIdx.push(gb + 1, gb + 2, gn + 1, gb + 2, gn + 2, gn + 1);
            rIdx.push(gb + 2, gb + 3, gn + 2, gb + 3, gn + 3, gn + 2);
            rIdx.push(gb + 3, gb + 0, gn + 3, gb + 0, gn + 0, gn + 3);
            rIdx.push(gb + 1, gb + 2, gn + 1, gb + 2, gn + 2, gn + 1);
          }
        }
      }
      var gGeo = new THREE.BufferGeometry();
      gGeo.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
      gGeo.setIndex(gIdx);
      gGeo.computeVertexNormals();
      var gMesh = new THREE.Mesh(gGeo, concreteMat);
      gMesh.castShadow = true;
      bridgeGroup.add(gMesh);

      var rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
      rGeo.setIndex(rIdx);
      rGeo.computeVertexNormals();
      bridgeGroup.add(new THREE.Mesh(rGeo, railMetalMat));
    }

    // 桥梁护栏分节碰撞体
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

    // 3) 桥台、跨路门式墩与水中深桩基桥墩 (水中桥墩底部深入 y <= -5.5m，远低于河床 -4.0m)
    function addAbutment(pt, nextPt, deckH) {
      var yaw = Math.atan2(nextPt[0] - pt[0], nextPt[1] - pt[1]);
      var groundY = Geo.getGroundHeight(pt[0], pt[1]);
      var botY = Math.min(groundY - 3.5, -3.5);
      var h = deckH - 0.1 - botY;
      var abutGeo = new THREE.BoxGeometry(width + 2.2, h, 8.5);
      var abut = new THREE.Mesh(abutGeo, concreteMat);
      abut.position.set(pt[0], botY + h * 0.5, pt[1]);
      abut.rotation.y = yaw;
      abut.castShadow = true;
      abut.receiveShadow = true;
      bridgeGroup.add(abut);

      // 桥台下实心碰撞体（避免从桥下穿墙穿过桥台）
      colliders.push(createObbCollider(pt[0], pt[1], hw + 1.1, 4.25, yaw, botY, deckH - 1.5));
    }

    function addPortalBent(segIdx) {
      var pt = pts[segIdx];
      var nextPt = pts[segIdx + 1];
      var segDx = nextPt[0] - pt[0];
      var segDz = nextPt[1] - pt[1];
      var segLen = Math.hypot(segDx, segDz) || 1;
      var tx = segDx / segLen;
      var tz = segDz / segLen;
      var yaw = Math.atan2(segDx, segDz);
      var nx = Math.cos(yaw);
      var nz = -Math.sin(yaw);

      // 双立柱横向偏置置于桥面翼缘与下方道路之外，确保不侵占沿江路路面
      var colLatOffset = Math.max(hw + 1.0, 9.8);
      var fwdOffset = 0;
      for (var tryFwd = 0; tryFwd <= 24; tryFwd += 1) {
        var bxTry = pt[0] + tx * tryFwd;
        var bzTry = pt[1] + tz * tryFwd;
        var clearAll = true;
        for (var sideTry = -1; sideTry <= 1; sideTry += 2) {
          var cxTry = bxTry + nx * colLatOffset * sideTry;
          var czTry = bzTry + nz * colLatOffset * sideTry;
          for (var ri = 0; ri < Geo.ROADS.length; ri++) {
            var rd = Geo.ROADS[ri];
            if (rd.isBridge) continue;
            var dRoad = Geo.closestOnPolyline(cxTry, czTry, rd.points).dist;
            if (dRoad < rd.width * 0.5 + 5.0) {
              clearAll = false;
              break;
            }
          }
          if (!clearAll) break;
        }
        if (clearAll) {
          fwdOffset = tryFwd;
          break;
        }
      }

      var bx = pt[0] + tx * fwdOffset;
      var bz = pt[1] + tz * fwdOffset;
      var tOnSpan = Math.min(1, fwdOffset / segLen);
      var deckH = Geo.getBridgeDeckY(road, segIdx, tOnSpan);
      var girderDepth = 1.45 + 0.85 * Math.pow(Math.cos(tOnSpan * Math.PI), 2);

      // 门式墩横梁（托住变截面混凝土箱梁底腹板，底部留足沿江路净空）
      var capBotY = deckH - Math.max(2.55, girderDepth + 0.25);
      var capTopY = deckH - 1.25;
      var capH = capTopY - capBotY;
      var capWidth = (colLatOffset + 1.15) * 2;
      var capBeam = new THREE.Mesh(new THREE.BoxGeometry(capWidth, capH, 2.35), concreteMat);
      capBeam.position.set(bx, capBotY + capH * 0.5, bz);
      capBeam.rotation.y = yaw;
      capBeam.castShadow = true;
      capBeam.receiveShadow = true;
      bridgeGroup.add(capBeam);

      // 门式墩双侧混凝土立柱（仅对两侧立柱注册 OBB 碰撞体，桥下沿江路完全贯通）
      for (var s = -1; s <= 1; s += 2) {
        var cx = bx + nx * colLatOffset * s;
        var cz = bz + nz * colLatOffset * s;
        var colGroundY = Geo.getGroundHeight(cx, cz);
        var botY = Math.min(colGroundY - 3.5, -3.5);
        var colTopY = capBotY + 0.15;
        var colH = Math.max(1.0, colTopY - botY);
        var colMesh = new THREE.Mesh(new THREE.BoxGeometry(1.85, colH, 2.25), concreteMat);
        colMesh.position.set(cx, botY + colH * 0.5, cz);
        colMesh.rotation.y = yaw;
        colMesh.castShadow = true;
        colMesh.receiveShadow = true;
        bridgeGroup.add(colMesh);

        colliders.push(createObbCollider(cx, cz, 1.05, 1.25, yaw, botY, capBotY));
      }
    }

    // 南岸跨沿江路位置采用开放式双柱门式墩，北岸采用实体桥台接引桥
    addPortalBent(sStart);
    addAbutment(pts[sEnd], pts[sEnd - 1], Geo.getBridgeDeckY(road, sEnd - 1, 1.0));

    function addPierAt(segIdx, t, isRiverPier) {
      var pA = pts[segIdx], pB = pts[segIdx + 1];
      var px = pA[0] + (pB[0] - pA[0]) * t;
      var pz = pA[1] + (pB[1] - pA[1]) * t;
      var py = Geo.getBridgeDeckY(road, segIdx, t);
      var groundY = Geo.getGroundHeight(px, pz);
      var yaw = Math.atan2(pB[0] - pA[0], pB[1] - pA[1]);
      var nx = Math.cos(yaw), nz = -Math.sin(yaw);

      var topY = py - 1.45;
      var capHeight = 1.25;
      var pileCapTopY = isRiverPier ? Geo.RIVER_WATER_Y - 0.45 : groundY - 0.3;
      var pileFootMinY = isRiverPier ? -6.2 : groundY - 3.6;

      // 盖梁
      var capBeam = new THREE.Mesh(new THREE.BoxGeometry(width * 0.84, capHeight, 2.3), concreteMat);
      capBeam.position.set(px, topY - capHeight * 0.5, pz);
      capBeam.rotation.y = yaw;
      capBeam.castShadow = true;
      capBeam.receiveShadow = true;
      bridgeGroup.add(capBeam);

      // 双立柱墩身
      var colTop = topY - capHeight + 0.1;
      var colH = Math.max(1.0, colTop - pileCapTopY);
      var colOff = hw * 0.52;
      for (var s = -1; s <= 1; s += 2) {
        var cx = px + nx * colOff * s;
        var cz = pz + nz * colOff * s;
        var col = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.95, colH, 12), concreteMat);
        col.position.set(cx, pileCapTopY + colH * 0.5, cz);
        col.castShadow = true;
        col.receiveShadow = true;
        bridgeGroup.add(col);
        colliders.push(createObbCollider(cx, cz, 1.0, 1.0, 0, pileFootMinY, colTop));
      }

      // 承台与深桩基础（严守 minY <= -5.0）
      var baseH = Math.max(1.8, pileCapTopY - pileFootMinY);
      var pileBase = new THREE.Mesh(new THREE.BoxGeometry(width * 0.78, baseH, 4.2), concreteMat);
      pileBase.position.set(px, pileFootMinY + baseH * 0.5, pz);
      pileBase.rotation.y = yaw;
      pileBase.receiveShadow = true;
      bridgeGroup.add(pileBase);
    }

    // 主跨 3 座水中桥墩
    addPierAt(sStart, 0.25, true);
    addPierAt(sStart, 0.50, true);
    addPierAt(sStart, 0.75, true);

    // 引桥陆上高架桥墩（净空大于 2.4m 处设置）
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

    // 4) 桥面路灯与华灯初上夜景光源
    var lampOffset = hw + 0.32;
    var nextLampDist = 20;
    var lightCount = 0;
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

        var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 5.2, 8), poleMat);
        pole.position.set(lx2, lst.y + 0.65 + 2.6, lz2);
        pole.castShadow = true;
        bridgeGroup.add(pole);

        var arm = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.10, 1.4), poleMat);
        arm.position.set(lx2 + inX * 0.65, lst.y + 5.8, lz2 + inZ * 0.65);
        arm.rotation.y = Math.atan2(inX, inZ);
        bridgeGroup.add(arm);

        var bulb = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.16, 0.72), lampBulbMat);
        bulb.position.set(lx2 + inX * 1.25, lst.y + 5.72, lz2 + inZ * 1.25);
        bulb.rotation.y = lampYaw;
        bridgeGroup.add(bulb);
      }

      // 主桥与引桥关键位置配置真实点光源（总点数控制合理，保证帧率流畅）
      if (lightCount % 2 === 0 && lightCount < 8) {
        var ptLight = new THREE.PointLight(0xffb85c, 0, 85, 1.8);
        ptLight.position.set(lst.x, lst.y + 5.4, lst.z);
        bridgeGroup.add(ptLight);
        nightEmitters.lights.push(ptLight);
      }
      lightCount++;
    }

    // B. 北岸外延接地面省道段 (segIdx >= rEnd)
    if (rEnd < pts.length - 1) {
      var extRoad = {
        id: road.id + '_outer_approach',
        width: road.width,
        tier: road.tier,
        isHistoric: false,
        points: pts.slice(rEnd)
      };
      bridgeGroup.add(buildRoadSurfaceMesh(THREE, Geo, extRoad, asphaltMat));
    }

    return bridgeGroup;
  }

  // ---------------------------------------------------------------------------
  // 3. 云湖 S 型古石桥（西北岸 -> 日岛）与日月双岛连心石拱桥
  // ---------------------------------------------------------------------------
  function buildStoneArchBridge(THREE, Geo, graniteMat, curvePts, width, yFn, pierInterval, colliders, name) {
    var group = new THREE.Group();
    group.name = name;

    var samples = 36;
    var pts = [];
    var totalDist = 0;
    for (var i = 0; i <= samples; i++) {
      var t = i / samples;
      var v = curvePts.getPoint(t);
      if (i > 0) {
        totalDist += Math.hypot(v.x - pts[i - 1].x, v.z - pts[i - 1].z);
      }
      pts.push({ x: v.x, z: v.z, y: yFn(t), dist: totalDist, t: t });
    }
    var normals = computePointNormals(pts);
    var hw = width * 0.5;

    // 桥面与石拱梁板
    var deckPos = [], deckUv = [], deckIdx = [];
    for (var j = 0; j < pts.length; j++) {
      var p = pts[j];
      var nm = normals[j];
      var lx = p.x + nm.x * hw, lz = p.z + nm.z * hw;
      var rx = p.x - nm.x * hw, rz = p.z - nm.z * hw;
      var topY = p.y;
      var botY = p.y - 0.55;

      deckPos.push(
        lx, topY, lz,
        rx, topY, rz,
        rx, botY, rz,
        lx, botY, lz
      );
      deckUv.push(0, p.dist / 3.0, 1, p.dist / 3.0, 1, p.dist / 3.0 + 0.3, 0, p.dist / 3.0 + 0.3);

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
    var dMesh = new THREE.Mesh(dGeo, graniteMat);
    dMesh.castShadow = true;
    dMesh.receiveShadow = true;
    group.add(dMesh);

    // 两侧雕花石栏板
    var railOff = hw - 0.16;
    for (var side = -1; side <= 1; side += 2) {
      var rPos = [], rUv = [], rIdx = [];
      for (var k = 0; k < pts.length; k++) {
        var pk = pts[k];
        var nmk = normals[k];
        var cx = pk.x + nmk.x * railOff * side;
        var cz = pk.z + nmk.z * railOff * side;
        var ox = nmk.x * 0.12 * side;
        var oz = nmk.z * 0.12 * side;
        rPos.push(
          cx - ox, pk.y, cz - oz,
          cx + ox, pk.y, cz + oz,
          cx + ox, pk.y + 0.78, cz + oz,
          cx - ox, pk.y + 0.78, cz - oz
        );
        rUv.push(0, pk.dist / 2, 1, pk.dist / 2, 1, pk.dist / 2 + 0.5, 0, pk.dist / 2 + 0.5);
        if (k < pts.length - 1) {
          var rb = k * 4, rn = (k + 1) * 4;
          if (side > 0) {
            rIdx.push(rb + 3, rb + 2, rn + 3, rb + 2, rn + 2, rn + 3);
            rIdx.push(rb + 0, rb + 3, rn + 0, rb + 3, rn + 3, rn + 0);
            rIdx.push(rb + 2, rb + 1, rn + 2, rb + 1, rn + 1, rn + 2);
          } else {
            rIdx.push(rb + 2, rb + 3, rn + 2, rb + 3, rn + 3, rn + 2);
            rIdx.push(rb + 3, rb + 0, rn + 3, rb + 0, rn + 0, rn + 3);
            rIdx.push(rb + 1, rb + 2, rn + 1, rb + 2, rn + 2, rn + 1);
          }
        }
      }
      var rGeo = new THREE.BufferGeometry();
      rGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
      rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(rUv, 2));
      rGeo.setIndex(rIdx);
      rGeo.computeVertexNormals();
      var rMesh = new THREE.Mesh(rGeo, graniteMat);
      rMesh.castShadow = true;
      rMesh.receiveShadow = true;
      group.add(rMesh);
    }

    // 传统望柱与莲花柱头 + 深锚入湖底 (-2.1m) 的条石桥墩
    var postGeo = new THREE.BoxGeometry(0.32, 1.08, 0.32);
    var finialGeo = new THREE.SphereGeometry(0.16, 10, 8);
    for (var m = 0; m < pts.length; m += pierInterval) {
      var pm = pts[m];
      var nmm = normals[m];
      var yaw = Math.atan2(nmm.tx, nmm.tz);

      for (var s2 = -1; s2 <= 1; s2 += 2) {
        var wx = pm.x + nmm.x * railOff * s2;
        var wz = pm.z + nmm.z * railOff * s2;
        var post = new THREE.Mesh(postGeo, graniteMat);
        post.position.set(wx, pm.y + 0.52, wz);
        post.rotation.y = yaw;
        post.castShadow = true;
        group.add(post);

        var finial = new THREE.Mesh(finialGeo, graniteMat);
        finial.position.set(wx, pm.y + 1.14, wz);
        group.add(finial);
      }

      // 桥墩深入湖底 y = -2.1m（低于湖底 -1.4m，绝不悬空）
      var pierBot = -2.1;
      var pierTop = pm.y - 0.45;
      var pierH = Math.max(0.8, pierTop - pierBot);
      var pier = new THREE.Mesh(new THREE.BoxGeometry(width + 0.35, pierH, 0.85), graniteMat);
      pier.position.set(pm.x, pierBot + pierH * 0.5, pm.z);
      pier.rotation.y = yaw;
      pier.castShadow = true;
      pier.receiveShadow = true;
      group.add(pier);
    }

    // 石栏杆分节防穿模碰撞体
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
      colliders.push(createObbCollider(mx + cnx * railOff, mz + cnz * railOff, 0.25, len * 0.52, cyaw, minY, maxY));
      colliders.push(createObbCollider(mx - cnx * railOff, mz - cnz * railOff, 0.25, len * 0.52, cyaw, minY, maxY));
    }

    return group;
  }

  function buildYunhuBridges(THREE, Geo, Textures, colliders, context) {
    var yunhuGroup = new THREE.Group();
    yunhuGroup.name = 'yunhu_bridge_group';

    var graniteMat = Textures.getMaterial('granite', { repeatX: 2, repeatY: 2, roughness: 0.72 });

    // 1. 主S型九曲古石桥：西北岸 (+315,+225) -> 拱顶 y=2.2 -> 日岛 (+380,+270)
    var sCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(311, 0, 221),
      new THREE.Vector3(315, 0, 225),
      new THREE.Vector3(327, 0, 255),
      new THREE.Vector3(349, 0, 245),
      new THREE.Vector3(366, 0, 264),
      new THREE.Vector3(380, 0, 270)
    ]);
    var mainBridge = buildStoneArchBridge(
      THREE,
      Geo,
      graniteMat,
      sCurve,
      3.4,
      function (t) {
        var base = 1.05 + (1.88 - 1.05) * t;
        var arch = 0.85 * Math.sin(t * Math.PI);
        return base + arch; // 最高点约 y = 2.28m
      },
      4,
      colliders,
      'yunhu_s_bridge'
    );
    yunhuGroup.add(mainBridge);

    // 2. 日月双岛连心石拱小桥：日岛 (+398,+273) -> 月岛 (+468,+287)
    var islandCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(398, 0, 273),
      new THREE.Vector3(421, 0, 277),
      new THREE.Vector3(445, 0, 283),
      new THREE.Vector3(468, 0, 287)
    ]);
    var islandBridge = buildStoneArchBridge(
      THREE,
      Geo,
      graniteMat,
      islandCurve,
      2.8,
      function (t) {
        return 1.32 + 0.62 * Math.sin(t * Math.PI);
      },
      6,
      colliders,
      'yunhu_sun_moon_bridge'
    );
    yunhuGroup.add(islandBridge);

    if (context && context.landmarkers) {
      context.landmarkers.yunhu_bridge = yunhuGroup;
    }

    return yunhuGroup;
  }

  // ---------------------------------------------------------------------------
  // 4. 沿江老码头旧址广场 (NODES.YANJIANG_JIEFANG: -680, -400)
  // ---------------------------------------------------------------------------
  function buildOldWharfPlaza(THREE, Geo, Textures, colliders, nightEmitters) {
    var group = new THREE.Group();
    group.name = 'yanjiang_old_wharf_plaza';

    var node = Geo.NODES.YANJIANG_JIEFANG; // [-680, -400]
    var res = Geo.closestOnPolyline(node[0], node[1], Geo.RIVER_CURVE_POINTS);
    var rA = Geo.RIVER_CURVE_POINTS[res.segIdx];
    var rB = Geo.RIVER_CURVE_POINTS[res.segIdx + 1];
    var rcx = rA[0] + (rB[0] - rA[0]) * res.t;
    var rcz = rA[1] + (rB[1] - rA[1]) * res.t;
    var dx = rcx - node[0];
    var dz = rcz - node[1];
    var len = Math.hypot(dx, dz) || 1;
    var ux = dx / len;
    var uz = dz / len;
    var nx = -uz;
    var nz = ux;
    var yaw = Math.atan2(ux, uz);

    var graniteMat = Textures.getMaterial('granite', { color: 0xa8a092, repeatX: 3, repeatY: 3, roughness: 0.86 });
    var stonePaveMat = Textures.getMaterial('stone_paving', { color: 0xb6aea0, repeatX: 4, repeatY: 4, roughness: 0.88 });
    var tileMat = Textures.getMaterial('grey_tile', { repeatX: 3, repeatY: 1, roughness: 0.85 });
    var redWoodMat = new THREE.MeshStandardMaterial({ color: 0x7c2822, roughness: 0.65 });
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
      return [node[0] + ux * d + nx * (lat || 0), node[1] + uz * d + nz * (lat || 0)];
    }

    // 1) 花岗岩滨江广场地面 (d = 8 .. 48m, 宽 26m)
    var pMid = posAt(28, 0);
    var pBaseY = Geo.getGroundHeight(pMid[0], pMid[1]);
    var plazaTopY = Math.max(pBaseY + 0.14, 1.02);
    var plazaMesh = new THREE.Mesh(new THREE.BoxGeometry(26, 1.2, 40), stonePaveMat);
    plazaMesh.position.set(pMid[0], plazaTopY - 0.6, pMid[1]);
    plazaMesh.rotation.y = yaw;
    plazaMesh.receiveShadow = true;
    group.add(plazaMesh);

    // 2) 码头纪念石牌坊 ("棉湖老码头") 位于 d = 14m
    var archPos = posAt(14, 0);
    var archGroup = new THREE.Group();
    archGroup.position.set(archPos[0], plazaTopY, archPos[1]);
    archGroup.rotation.y = yaw;

    var colOffsets = [-4.8, -2.5, 2.5, 4.8];
    for (var c = 0; c < colOffsets.length; c++) {
      var isInner = Math.abs(colOffsets[c]) < 3.0;
      var colH = isInner ? 5.6 : 4.5;
      var colMesh = new THREE.Mesh(new THREE.BoxGeometry(0.55, colH, 0.55), graniteMat);
      colMesh.position.set(colOffsets[c], colH * 0.5, 0);
      colMesh.castShadow = true;
      colMesh.receiveShadow = true;
      archGroup.add(colMesh);

      var basePlinth = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.6, 0.85), graniteMat);
      basePlinth.position.set(colOffsets[c], 0.3, 0);
      archGroup.add(basePlinth);

      // 碰撞体留出中间 5m 主门洞可穿行
      var wPos = posAt(14, colOffsets[c]);
      colliders.push(createObbCollider(wPos[0], wPos[1], 0.5, 0.5, yaw, plazaTopY, plazaTopY + colH));
    }

    // 牌坊额枋与瓦顶
    var lintel = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.85, 0.62), graniteMat);
    lintel.position.set(0, 4.45, 0);
    lintel.castShadow = true;
    archGroup.add(lintel);

    var plaqueMat = Textures.createSignMaterial('棉湖老码头', 'stone_carved');
    var plaqueF = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.0, 0.68), plaqueMat);
    plaqueF.position.set(0, 5.15, 0);
    archGroup.add(plaqueF);

    var roofMain = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.45, 1.7), tileMat);
    roofMain.position.set(0, 5.85, 0);
    roofMain.castShadow = true;
    archGroup.add(roofMain);

    for (var side = -1; side <= 1; side += 2) {
      var sideRoof = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.35, 1.4), tileMat);
      sideRoof.position.set(side * 3.8, 4.75, 0);
      sideRoof.castShadow = true;
      archGroup.add(sideRoof);

      var lantern = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), lanternMat);
      lantern.scale.set(1.0, 1.25, 1.0);
      lantern.position.set(side * 2.1, 3.85, 0.36);
      archGroup.add(lantern);
    }
    group.add(archGroup);

    // 3) 广场侧翼老码头纪念碑 ("榕江古渡")
    var stelePos = posAt(28, 8.5);
    var steleGroup = new THREE.Group();
    steleGroup.position.set(stelePos[0], plazaTopY, stelePos[1]);
    steleGroup.rotation.y = yaw + Math.PI * 0.5;
    var steleBase = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.6, 1.6), graniteMat);
    steleBase.position.y = 0.3;
    steleGroup.add(steleBase);
    var steleBody = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 2.6, 0.48),
      Textures.createSignMaterial('榕江古渡', 'gold_black')
    );
    steleBody.position.y = 1.9;
    steleBody.castShadow = true;
    steleGroup.add(steleBody);
    group.add(steleGroup);
    colliders.push(createObbCollider(stelePos[0], stelePos[1], 1.35, 0.85, yaw + Math.PI * 0.5, plazaTopY, plazaTopY + 3.2));

    // 4) 登上防洪堤顶的缓坡花岗岩阶梯 (d = 48 .. 92m, y = 1.02 -> 2.68m)
    var climbSteps = 16;
    var climbStart = 48, climbEnd = 92;
    var climbStepD = (climbEnd - climbStart) / climbSteps;
    for (var s = 0; s < climbSteps; s++) {
      var sd = climbStart + (s + 0.5) * climbStepD;
      var sy = plazaTopY + ((s + 1) / climbSteps) * (2.68 - plazaTopY);
      var sp = posAt(sd, 0);
      var stMesh = new THREE.Mesh(new THREE.BoxGeometry(14, 1.6, climbStepD + 0.2), graniteMat);
      stMesh.position.set(sp[0], sy - 0.8, sp[1]);
      stMesh.rotation.y = yaw;
      stMesh.receiveShadow = true;
      group.add(stMesh);
    }

    // 5) 堤顶观江码头平台 (d = 92 .. 108m, y = 2.68m) + 系船石桩
    var terracePos = posAt(100, 0);
    var terrace = new THREE.Mesh(new THREE.BoxGeometry(16, 2.4, 16), graniteMat);
    terrace.position.set(terracePos[0], 2.68 - 1.2, terracePos[1]);
    terrace.rotation.y = yaw;
    terrace.receiveShadow = true;
    group.add(terrace);

    for (var bSide = -1; bSide <= 1; bSide += 2) {
      var railPos = posAt(100, bSide * 7.6);
      var sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.85, 16), graniteMat);
      sideWall.position.set(railPos[0], 2.68 + 0.425, railPos[1]);
      sideWall.rotation.y = yaw;
      sideWall.castShadow = true;
      group.add(sideWall);
      colliders.push(createObbCollider(railPos[0], railPos[1], 0.3, 8.0, yaw, 2.4, 3.8));

      for (var bd = 95; bd <= 105; bd += 5) {
        var bPos = posAt(bd, bSide * 6.5);
        var bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.72, 10), graniteMat);
        bollard.position.set(bPos[0], 2.68 + 0.36, bPos[1]);
        bollard.castShadow = true;
        group.add(bollard);
      }
    }

    // 6) 临江下行花岗岩码头石梯 (d = 108 .. 134m, y = 2.68m -> -0.35m) 与水际石墩平台
    var downSteps = 18;
    var downStart = 108, downEnd = 133;
    var downStepD = (downEnd - downStart) / downSteps;
    for (var ds = 0; ds < downSteps; ds++) {
      var dsd = downStart + (ds + 0.5) * downStepD;
      var dsy = 2.68 - ((ds + 1) / downSteps) * (2.68 - (-0.35));
      var dsp = posAt(dsd, 0);
      var blockH = Math.max(1.8, dsy - (-3.2));
      var dstMesh = new THREE.Mesh(new THREE.BoxGeometry(10.5, blockH, downStepD + 0.25), graniteMat);
      dstMesh.position.set(dsp[0], dsy - blockH * 0.5, dsp[1]);
      dstMesh.rotation.y = yaw;
      dstMesh.castShadow = true;
      dstMesh.receiveShadow = true;
      group.add(dstMesh);
    }

    // 亲水下码头平台（顶部 y = -0.35m，基座深埋 y = -3.8m 绝不悬空）
    var lowerPos = posAt(136.5, 0);
    var lowerPier = new THREE.Mesh(new THREE.BoxGeometry(12, 3.45, 7.5), graniteMat);
    lowerPier.position.set(lowerPos[0], -0.35 - 1.725, lowerPos[1]);
    lowerPier.rotation.y = yaw;
    lowerPier.castShadow = true;
    lowerPier.receiveShadow = true;
    group.add(lowerPier);

    // 码头入口两盏灯柱
    var postLight = new THREE.PointLight(0xff9944, 0, 48, 1.8);
    var lPos = posAt(14, 0);
    postLight.position.set(lPos[0], plazaTopY + 4.2, lPos[1]);
    group.add(postLight);
    nightEmitters.lights.push(postLight);

    var bollardWood = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.20, 0.9, 8), redWoodMat);
    var bwPos = posAt(138, 4.8);
    bollardWood.position.set(bwPos[0], -0.35 + 0.45, bwPos[1]);
    group.add(bollardWood);

    return group;
  }

  // ---------------------------------------------------------------------------
  // 5. 模块主入口 build(scene, context)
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
    var stoneRoadMat = Textures.getMaterial('stone_paving', {
      repeatX: 1,
      repeatY: 1,
      roughness: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });

    // 1. 地面道路网
    var roadsGroup = new THREE.Group();
    roadsGroup.name = 'road_network';
    for (var i = 0; i < Geo.ROADS.length; i++) {
      var road = Geo.ROADS[i];
      if (road.isBridge) continue;
      var mat = road.isHistoric ? stoneRoadMat : asphaltLanedMat;
      roadsGroup.add(buildRoadSurfaceMesh(THREE, Geo, road, mat));
    }
    group.add(roadsGroup);

    // 2. 交叉口垫片与斑马线
    group.add(buildIntersectionPadsAndCrosswalks(THREE, Geo, Textures));

    // 3. 棉湖大道中央绿化带
    var median = buildMianhuAveMedian(THREE, Geo, Textures, colliders);
    if (median) group.add(median);

    // 4. 棉湖大桥 & S237 东北跨江大桥
    for (var b = 0; b < Geo.ROADS.length; b++) {
      var bRoad = Geo.ROADS[b];
      if (!bRoad.isBridge) continue;
      group.add(buildHighwayBridge(THREE, Geo, Textures, bRoad, colliders, nightEmitters));
    }

    // 5. 云湖 S 型古石桥 & 日月双岛连心桥
    group.add(buildYunhuBridges(THREE, Geo, Textures, colliders, context));

    // 6. 沿江老码头旧址广场
    group.add(buildOldWharfPlaza(THREE, Geo, Textures, colliders, nightEmitters));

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
