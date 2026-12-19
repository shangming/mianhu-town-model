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

  function isCoreHighDetail(x, z) {
    return x >= -250 && x <= 950 && z >= -600 && z <= 750;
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
  // 几何合并工具：统一输出 position / normal / uv（无 color 属性，安全适配 r147）
  // ---------------------------------------------------------------------------
  function mergeUnitGeometries(THREE, parts) {
    var pos = [];
    var norm = [];
    var uvs = [];
    var _v = new THREE.Vector3();
    var _n = new THREE.Vector3();
    var _mat4 = new THREE.Matrix4();
    var _quat = new THREE.Quaternion();
    var _euler = new THREE.Euler();
    var _pos = new THREE.Vector3();
    var _scl = new THREE.Vector3();
    var _normMat = new THREE.Matrix3();

    for (var p = 0; p < parts.length; p++) {
      var part = parts[p];
      var src = part.geo;
      _pos.set(part.x || 0, part.y || 0, part.z || 0);
      _euler.set(part.rx || 0, part.ry || 0, part.rz || 0);
      _quat.setFromEuler(_euler);
      _scl.set(part.sx != null ? part.sx : 1, part.sy != null ? part.sy : 1, part.sz != null ? part.sz : 1);
      _mat4.compose(_pos, _quat, _scl);
      _normMat.getNormalMatrix(_mat4);

      var g = src.index ? src.toNonIndexed() : src;
      var pAttr = g.attributes.position;
      var nAttr = g.attributes.normal;
      var uAttr = g.attributes.uv;
      var uMulX = part.uvMulX != null ? part.uvMulX : 1;
      var uMulY = part.uvMulY != null ? part.uvMulY : 1;

      for (var i = 0; i < pAttr.count; i++) {
        _v.fromBufferAttribute(pAttr, i).applyMatrix4(_mat4);
        pos.push(_v.x, _v.y, _v.z);

        if (nAttr) {
          _n.fromBufferAttribute(nAttr, i).applyMatrix3(_normMat).normalize();
          norm.push(_n.x, _n.y, _n.z);
        } else {
          norm.push(0, 1, 0);
        }

        if (uAttr) {
          uvs.push(uAttr.getX(i) * uMulX, uAttr.getY(i) * uMulY);
        } else {
          uvs.push(0, 0);
        }
      }
      if (g !== src) g.dispose();
    }

    var out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return out;
  }

  // ---------------------------------------------------------------------------
  // 单位化程序化坡顶、山墙、骑楼券廊及精细立面构件库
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

  // 单位化解放路两层骑楼主体（X∈[-0.5,0.5], Y∈[0,1.02], Z∈[-0.5,0.5]，正面朝+Z）
  // 去掉粗笨方柱墩与实心女儿墙，改由独立圆柱与镂空栏杆配合，保证底层真券廊通透可行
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
      pushQuad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, fu0, fv0, fu1, fv1);
      pushQuad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, u0, v0, u1, v1);
      pushQuad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, u0, v0, u1, v1);
      pushQuad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, u0, v0, u1, v1);
      pushQuad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, u0, v0, u1, v1);
      pushQuad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, u0, v0, u1, v1);
    }

    // 二层主体挑空箱体 (Y ∈ [0.50, 1.00], Z ∈ [-0.50, 0.50])
    addBox(-0.5, 0.5, 0.50, 1.00, -0.50, 0.50, 0.01, 0.56, 0.05, 0.90, 0.0, 0.52, 1.0, 1.0);

    // 2F 与顶层外挑腰线线脚
    addBox(-0.505, 0.505, 0.485, 0.52, 0.43, 0.525, 0.02, 0.93, 0.06, 0.98);
    addBox(-0.505, 0.505, 0.985, 1.015, 0.43, 0.525, 0.02, 0.93, 0.06, 0.98);

    // 柱间上楣梁与双半圆拱券肩（Y ∈ [0.39, 0.49]，底层保留净高与圆柱衔接）
    addBox(-0.50, -0.44, 0.39, 0.49, 0.44, 0.505, 0.02, 0.93, 0.06, 0.98);
    addBox(-0.03, 0.03, 0.39, 0.49, 0.44, 0.505, 0.02, 0.93, 0.06, 0.98);
    addBox(0.44, 0.50, 0.39, 0.49, 0.44, 0.505, 0.02, 0.93, 0.06, 0.98);

    var archCenters = [-0.235, 0.235];
    var rx = 0.205;
    var ry = 0.085;
    var springY = 0.39;
    var topY = 0.49;
    var zBack = 0.44;
    var zFront = 0.505;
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

        pushQuad(x0, y0, zFront, x1, y1, zFront, x1, topY, zFront, x0, topY, zFront, 0.02, 0.93, 0.06, 0.98);
        pushQuad(x1, y1, zBack, x0, y0, zBack, x0, topY, zBack, x1, topY, zBack, 0.02, 0.93, 0.06, 0.98);
        pushQuad(x0, y0, zBack, x1, y1, zBack, x1, y1, zFront, x0, y0, zFront, 0.08, 0.94, 0.12, 0.98);
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  // 细长圆柱骑楼廊柱（Y ∈ [0, 1]，带方柱础、柱颈线脚、圆柱身与喇叭柱头）
  function createUnitQilouColumnGeometry(THREE) {
    var box = new THREE.BoxGeometry(1, 1, 1);
    var cylShaft = new THREE.CylinderGeometry(0.41, 0.47, 1, 12, 1);
    var cylBase = new THREE.CylinderGeometry(0.50, 0.58, 1, 12, 1);
    var cylCap = new THREE.CylinderGeometry(0.68, 0.41, 1, 12, 1);

    var geo = mergeUnitGeometries(THREE, [
      { geo: box, y: 0.065, sx: 1.32, sy: 0.13, sz: 1.32 },
      { geo: cylBase, y: 0.155, sx: 1.0, sy: 0.05, sz: 1.0 },
      { geo: cylShaft, y: 0.525, sx: 1.0, sy: 0.69, sz: 1.0 },
      { geo: cylCap, y: 0.91, sx: 1.0, sy: 0.08, sz: 1.0 },
      { geo: box, y: 0.975, sx: 1.34, sy: 0.05, sz: 1.34 }
    ]);
    box.dispose();
    cylShaft.dispose();
    cylBase.dispose();
    cylCap.dispose();
    return geo;
  }

  // 镂空花瓶/竖棂栏杆女儿墙单元（X ∈ [-0.5,0.5], Y ∈ [0,1], Z ∈ [-0.5,0.5]）
  function createUnitOpenBalustradeGeometry(THREE) {
    var box = new THREE.BoxGeometry(1, 1, 1);
    var cyl = new THREE.CylinderGeometry(0.5, 0.42, 1, 8, 1);
    var parts = [
      // 下槛与上扶手压顶
      { geo: box, y: 0.07, sx: 1.0, sy: 0.14, sz: 0.95 },
      { geo: box, y: 0.92, sx: 1.02, sy: 0.16, sz: 1.05 },
      // 柱头望柱（左、中、右）
      { geo: box, x: -0.47, y: 0.50, sx: 0.06, sy: 0.88, sz: 1.0 },
      { geo: box, x: 0.0,   y: 0.50, sx: 0.06, sy: 0.88, sz: 1.0 },
      { geo: box, x: 0.47,  y: 0.50, sx: 0.06, sy: 0.88, sz: 1.0 }
    ];
    // 两侧各 4 根镂空花瓶/方棂竖栏
    for (var side = -1; side <= 1; side += 2) {
      for (var i = 0; i < 4; i++) {
        var x = side * (0.11 + i * 0.095);
        parts.push({ geo: cyl, x: x, y: 0.49, sx: 0.038, sy: 0.70, sz: 0.55 });
      }
    }
    var geo = mergeUnitGeometries(THREE, parts);
    box.dispose();
    cyl.dispose();
    return geo;
  }

  // 山花冠顶（X ∈ [-0.5,0.5], Y ∈ [0,1]）
  function createUnitPedimentGeometry(THREE) {
    var shape = new THREE.Shape();
    shape.moveTo(-0.5, 0);
    shape.lineTo(0.5, 0);
    shape.lineTo(0.5, 0.25);
    shape.lineTo(0.18, 0.65);
    shape.quadraticCurveTo(0, 1.05, -0.18, 0.65);
    shape.lineTo(-0.5, 0.25);
    shape.closePath();

    var geo = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false, steps: 1 });
    geo.translate(0, 0, -0.5);
    geo.computeVertexNormals();
    return geo;
  }

  // 3D 外凸木框窗/百叶窗框（X ∈ [-0.5,0.5], Y ∈ [-0.5,0.5], Z ∈ [-0.5,0.5]）
  function createUnitWindowFrameGeometry(THREE) {
    var box = new THREE.BoxGeometry(1, 1, 1);
    var parts = [
      // 上眉线、下窗台、左右边框
      { geo: box, y: 0.47, z: 0.10, sx: 1.12, sy: 0.09, sz: 1.05 },
      { geo: box, y: -0.47, z: 0.15, sx: 1.14, sy: 0.10, sz: 1.15 },
      { geo: box, x: -0.46, sx: 0.09, sy: 0.94, sz: 0.92 },
      { geo: box, x: 0.46, sx: 0.09, sy: 0.94, sz: 0.92 },
      // 中竖梃与横档
      { geo: box, x: 0, z: 0.05, sx: 0.06, sy: 0.88, sz: 0.55 },
      { geo: box, y: 0.16, z: 0.05, sx: 0.88, sy: 0.05, sz: 0.55 }
    ];
    var geo = mergeUnitGeometries(THREE, parts);
    box.dispose();
    return geo;
  }

  // 黑铁艺镂空外挑阳台（X ∈ [-0.5,0.5], Y ∈ [0,1], Z ∈ [0,1] 从墙面朝 +Z 外挑）
  function createUnitIronBalconyGeometry(THREE) {
    var box = new THREE.BoxGeometry(1, 1, 1);
    var parts = [
      // 悬挑底板与压边
      { geo: box, y: 0.04, z: 0.50, sx: 1.0, sy: 0.08, sz: 1.0 },
      // 顶部扶手三边
      { geo: box, y: 0.96, z: 0.96, sx: 1.0, sy: 0.06, sz: 0.08 },
      { geo: box, x: -0.48, y: 0.96, z: 0.48, sx: 0.06, sy: 0.06, sz: 0.96 },
      { geo: box, x: 0.48,  y: 0.96, z: 0.48, sx: 0.06, sy: 0.06, sz: 0.96 },
      // 下横杆
      { geo: box, y: 0.22, z: 0.96, sx: 1.0, sy: 0.04, sz: 0.05 },
      // 四角立柱
      { geo: box, x: -0.48, y: 0.50, z: 0.96, sx: 0.05, sy: 0.92, sz: 0.06 },
      { geo: box, x: 0.48,  y: 0.50, z: 0.96, sx: 0.05, sy: 0.92, sz: 0.06 }
    ];
    for (var i = -3; i <= 3; i++) {
      parts.push({ geo: box, x: i * 0.125, y: 0.52, z: 0.96, sx: 0.025, sy: 0.86, sz: 0.04 });
    }
    for (var s = -1; s <= 1; s += 2) {
      parts.push({ geo: box, x: s * 0.48, y: 0.52, z: 0.35, sx: 0.03, sy: 0.86, sz: 0.04 });
      parts.push({ geo: box, x: s * 0.48, y: 0.52, z: 0.65, sx: 0.03, sy: 0.86, sz: 0.04 });
    }
    var geo = mergeUnitGeometries(THREE, parts);
    box.dispose();
    return geo;
  }

  // 斜坡商铺遮阳篷（Z ∈ [0,1] 朝 +Z 斜伸出）
  function createUnitAwningGeometry(THREE) {
    var shape = new THREE.Shape();
    shape.moveTo(0, 0.5);
    shape.lineTo(1.0, -0.35);
    shape.lineTo(1.0, -0.50);
    shape.lineTo(0, 0.36);
    shape.closePath();

    var geo = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false, steps: 1 });
    geo.translate(0, 0, -0.5);
    geo.rotateY(-Math.PI * 0.5);
    geo.computeVertexNormals();
    return geo;
  }

  // 潮汕自建房不锈钢外凸“鸟笼”防盗网（Z ∈ [0,1] 朝 +Z 外凸）
  function createUnitSecurityCageGeometry(THREE) {
    var box = new THREE.BoxGeometry(1, 1, 1);
    var parts = [
      // 外框四角立杆
      { geo: box, x: -0.49, y: 0, z: 0.94, sx: 0.04, sy: 1.0, sz: 0.08 },
      { geo: box, x: 0.49,  y: 0, z: 0.94, sx: 0.04, sy: 1.0, sz: 0.08 },
      // 顶/底横梁与雨篷顶板
      { geo: box, x: 0, y: 0.49, z: 0.50, sx: 1.02, sy: 0.05, sz: 1.0 },
      { geo: box, x: 0, y: -0.49, z: 0.50, sx: 1.0, sy: 0.04, sz: 0.98 },
      { geo: box, x: 0, y: 0.0, z: 0.95, sx: 1.0, sy: 0.035, sz: 0.05 },
      { geo: box, x: 0, y: 0.25, z: 0.95, sx: 1.0, sy: 0.03, sz: 0.04 },
      { geo: box, x: 0, y: -0.25, z: 0.95, sx: 1.0, sy: 0.03, sz: 0.04 }
    ];
    for (var i = -3; i <= 3; i++) {
      parts.push({ geo: box, x: i * 0.13, y: 0, z: 0.95, sx: 0.024, sy: 0.96, sz: 0.04 });
    }
    for (var s = -1; s <= 1; s += 2) {
      parts.push({ geo: box, x: s * 0.49, y: 0, z: 0.45, sx: 0.03, sy: 0.96, sz: 0.04 });
      parts.push({ geo: box, x: s * 0.49, y: 0.25, z: 0.48, sx: 0.03, sy: 0.035, sz: 0.94 });
      parts.push({ geo: box, x: s * 0.49, y: -0.25, z: 0.48, sx: 0.03, sy: 0.035, sz: 0.94 });
    }
    var geo = mergeUnitGeometries(THREE, parts);
    box.dispose();
    return geo;
  }

  // 空调外机（带黑色散热风扇圆网框与支架）
  function createUnitAcCondenserGeometry(THREE) {
    var box = new THREE.BoxGeometry(1, 1, 1);
    var fan = new THREE.CylinderGeometry(0.28, 0.28, 1, 10, 1);
    var parts = [
      { geo: box, y: 0.06, sx: 1.0, sy: 0.88, sz: 0.92 },
      { geo: fan, x: -0.18, y: 0.06, z: 0.46, rx: Math.PI * 0.5, sx: 1.0, sy: 0.10, sz: 1.0 },
      { geo: box, x: -0.38, y: -0.44, z: -0.04, sx: 0.08, sy: 0.12, sz: 1.02 },
      { geo: box, x: 0.38,  y: -0.44, z: -0.04, sx: 0.08, sy: 0.12, sz: 1.02 }
    ];
    var geo = mergeUnitGeometries(THREE, parts);
    box.dispose();
    fan.dispose();
    return geo;
  }

  // 屋顶水箱钢支架（Y ∈ [0,1]）
  function createUnitTankStandGeometry(THREE) {
    var box = new THREE.BoxGeometry(1, 1, 1);
    var parts = [
      { geo: box, y: 0.94, sx: 1.0, sy: 0.12, sz: 1.0 },
      { geo: box, x: -0.42, y: 0.47, z: -0.42, sx: 0.12, sy: 0.94, sz: 0.12 },
      { geo: box, x: 0.42,  y: 0.47, z: -0.42, sx: 0.12, sy: 0.94, sz: 0.12 },
      { geo: box, x: -0.42, y: 0.47, z: 0.42,  sx: 0.12, sy: 0.94, sz: 0.12 },
      { geo: box, x: 0.42,  y: 0.47, z: 0.42,  sx: 0.12, sy: 0.94, sz: 0.12 },
      { geo: box, y: 0.42, z: 0.42, sx: 0.92, sy: 0.08, sz: 0.08 },
      { geo: box, y: 0.42, z: -0.42, sx: 0.92, sy: 0.08, sz: 0.08 }
    ];
    var geo = mergeUnitGeometries(THREE, parts);
    box.dispose();
    return geo;
  }

  // 潮汕民居五行山墙阶梯/波浪脊饰端头（X ∈ [-0.5,0.5], Y ∈ [0,1], Z ∈ [-0.5,0.5]）
  function createUnitFiveElemGableGeometry(THREE) {
    var box = new THREE.BoxGeometry(1, 1, 1);
    var parts = [
      // 左侧阶梯厝角头
      { geo: box, x: -0.48, y: 0.18, sx: 0.04, sy: 0.36, sz: 0.96 },
      { geo: box, x: -0.48, y: 0.56, sx: 0.04, sy: 0.24, sz: 0.62 },
      { geo: box, x: -0.48, y: 0.88, sx: 0.04, sy: 0.26, sz: 0.28 },
      // 右侧阶梯厝角头
      { geo: box, x: 0.48, y: 0.18, sx: 0.04, sy: 0.36, sz: 0.96 },
      { geo: box, x: 0.48, y: 0.56, sx: 0.04, sy: 0.24, sz: 0.62 },
      { geo: box, x: 0.48, y: 0.88, sx: 0.04, sy: 0.26, sz: 0.28 }
    ];
    var geo = mergeUnitGeometries(THREE, parts);
    box.dispose();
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
  // 南门大街标志性四柱三间花岗岩“南门大街”石牌坊（精确锚定 nanmen 段0）
  // ---------------------------------------------------------------------------
  function buildNanmenStoneArchway(THREE, Geo, Textures, group, colliders, mats) {
    var ax = 249.7;
    var az = -342.0;
    var yaw = Math.atan2(25.9, 130.1); // 对齐 nanmen 第0段切线方向

    var fp = sampleFootprintGround(Geo, ax, az, 5.2, 1.2, yaw);
    var topY = fp.maxY + 0.12;
    var botY = fp.minY - 0.70;
    var plinthH = topY - botY;

    var archGroup = new THREE.Group();
    archGroup.name = 'nanmen_stone_archway';
    archGroup.position.set(ax, 0, az);
    archGroup.rotation.y = yaw;

    var box = new THREE.BoxGeometry(1, 1, 1);
    var roofUnit = createUnitPitchedRoofGeometry(THREE, 1.08, 1.15);
    var stoneParts = [];
    var roofParts = [];

    // 4 根花岗岩柱墩（内柱 ±3.55m 留出 ~6.6m 净宽车行道，外柱 ±4.85m）
    var piers = [
      { lx: -4.85, h: 5.15, w: 0.42 },
      { lx: -3.55, h: 6.45, w: 0.48 },
      { lx:  3.55, h: 6.45, w: 0.48 },
      { lx:  4.85, h: 5.15, w: 0.42 }
    ];
    for (var i = 0; i < piers.length; i++) {
      var pr = piers[i];
      // 柱脚台基（深埋 <= fp.minY - 0.50）与抱鼓石座
      stoneParts.push({ geo: box, x: pr.lx, y: botY + (plinthH + 0.65) * 0.5, z: 0, sx: pr.w + 0.22, sy: plinthH + 0.65, sz: 0.84 });
      stoneParts.push({ geo: box, x: pr.lx, y: topY + 0.78, z: 0, sx: pr.w + 0.14, sy: 0.24, sz: 0.62 });
      // 方柱身
      stoneParts.push({ geo: box, x: pr.lx, y: topY + pr.h * 0.5, z: 0, sx: pr.w, sy: pr.h, sz: pr.w });
      // 柱头石斗
      stoneParts.push({ geo: box, x: pr.lx, y: topY + pr.h - 0.08, z: 0, sx: pr.w + 0.18, sy: 0.22, sz: pr.w + 0.24 });
    }

    // 中间主跨横梁（底部净空 topY + 4.55m >= 4.5m）
    stoneParts.push({ geo: box, x: 0, y: topY + 4.78, z: 0, sx: 7.10, sy: 0.46, sz: 0.52 });
    // “南门大街”石匾框（两侧花窗斗拱衬托）
    stoneParts.push({ geo: box, x: 0, y: topY + 5.54, z: 0, sx: 3.60, sy: 1.06, sz: 0.44 });
    stoneParts.push({ geo: box, x: -2.65, y: topY + 5.54, z: 0, sx: 1.55, sy: 0.72, sz: 0.32 });
    stoneParts.push({ geo: box, x:  2.65, y: topY + 5.54, z: 0, sx: 1.55, sy: 0.72, sz: 0.32 });
    // 中跨上额枋与石雀替
    stoneParts.push({ geo: box, x: 0, y: topY + 6.26, z: 0, sx: 7.45, sy: 0.40, sz: 0.56 });

    // 左右次跨横梁与石花格板（±3.55m 至 ±4.85m）
    for (var s = -1; s <= 1; s += 2) {
      var sxMid = s * 4.20;
      stoneParts.push({ geo: box, x: sxMid, y: topY + 4.02, z: 0, sx: 1.32, sy: 0.34, sz: 0.42 });
      stoneParts.push({ geo: box, x: sxMid, y: topY + 4.48, z: 0, sx: 1.02, sy: 0.46, sz: 0.28 });
      stoneParts.push({ geo: box, x: sxMid, y: topY + 4.92, z: 0, sx: 1.44, sy: 0.34, sz: 0.48 });
    }

    // 三层石雕歇山屋檐（总宽严格 <= 10.2m，即 lx ∈ [-5.08, +5.08]，不侵入 ±5.3m 铺面）
    // 第一层：顶层主跨歇山顶（宽 5.2m）
    roofParts.push({ geo: roofUnit, x: 0, y: topY + 6.50, z: 0, sx: 5.0, sy: 1.15, sz: 1.52 });
    stoneParts.push({ geo: box, x: 0, y: topY + 7.62, z: 0, sx: 4.8, sy: 0.18, sz: 0.22 });
    stoneParts.push({ geo: box, x: 0, y: topY + 7.82, z: 0, sx: 0.38, sy: 0.34, sz: 0.38 });
    // 第二层：中跨挑檐下裙（宽 7.6m）
    roofParts.push({ geo: roofUnit, x: 0, y: topY + 6.08, z: 0, sx: 7.4, sy: 0.56, sz: 1.44 });
    // 第三层：左右次跨歇山翼檐（总外沿 ±5.04m => 总宽 10.08m <= 10.2m）
    for (var rs = -1; rs <= 1; rs += 2) {
      roofParts.push({ geo: roofUnit, x: rs * 4.18, y: topY + 5.08, z: 0, sx: 1.60, sy: 0.72, sz: 1.32 });
      stoneParts.push({ geo: box, x: rs * 4.18, y: topY + 5.78, z: 0, sx: 1.46, sy: 0.14, sz: 0.18 });
    }

    var stoneGeo = mergeUnitGeometries(THREE, stoneParts);
    var stoneMesh = new THREE.Mesh(stoneGeo, mats.graniteBlock);
    stoneMesh.name = 'nanmen_archway_stone';
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    archGroup.add(stoneMesh);

    var roofGeo = mergeUnitGeometries(THREE, roofParts);
    var roofMesh = new THREE.Mesh(roofGeo, mats.greyTile);
    roofMesh.name = 'nanmen_archway_roof';
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    archGroup.add(roofMesh);

    // “南门大街”石刻匾额（正反双面朝向，解放路口与大街内侧均清晰可读）
    var plaqueGeo = new THREE.BoxGeometry(3.32, 0.92, 0.48);
    var plaqueMesh = new THREE.Mesh(plaqueGeo, mats.nanmenPlaque);
    plaqueMesh.name = 'nanmen_archway_plaque';
    plaqueMesh.position.set(0, topY + 5.54, 0);
    archGroup.add(plaqueMesh);

    box.dispose();
    roofUnit.dispose();
    group.add(archGroup);

    // 拆分碰撞体：4 个独立柱墩 OBB + 1 个高空横额 OBB（minY = topY + 4.30m）确保漫游可自由穿行
    var cosY = Math.cos(yaw);
    var sinY = Math.sin(yaw);
    function pushArchObb(lx, lz, hw, hd, minY, maxY) {
      colliders.push(createObbCollider(
        ax + lx * cosY + lz * sinY,
        az - lx * sinY + lz * cosY,
        hw, hd, yaw, minY, maxY
      ));
    }
    for (var pi = 0; pi < piers.length; pi++) {
      pushArchObb(piers[pi].lx, 0, 0.34, 0.42, topY, topY + 7.2);
    }
    pushArchObb(0, 0, 4.95, 0.52, topY + 4.30, topY + 8.0);
  }

  // ---------------------------------------------------------------------------
  // 1. D1 + D2: 解放路圆柱骑楼、南门大街铺面、打铁街作坊 & 老城潮汕院落群
  // ---------------------------------------------------------------------------
  function buildD1AndD2OldTown(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters, registry, stats, getStreetYaw) {
    var rand = mulberry32(202611);

    // 4 组横挂复古店招 + 2 组柱旁垂挂竖匾（控制 draw calls <= 6）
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

    var vSignNames = ['棉湖特产', '南洋老铺'];
    var vSignMats = [];
    for (var vm = 0; vm < vSignNames.length; vm++) {
      var vsMat = Textures.createSignMaterial(
        vSignNames[vm],
        {
          bg: vm === 0 ? '#8e1c18' : '#1b3e33',
          fg: '#f8e2a0',
          borderColor: '#e6b84c',
          width: 256,
          height: 640,
          vertical: true,
          surface: 'lacquer'
        },
        { emissive: 0xffdf99, emissiveIntensity: 0.08, roughness: 0.48 }
      );
      vsMat.vertexColors = false;
      vSignMats.push(vsMat);
      nightEmitters.emissiveMaterials.push({
        material: vsMat,
        dayIntensity: 0.08,
        duskIntensity: 1.40
      });
    }

    var qilouPalette = [0xfff5e4, 0xf7ead0, 0xefe7d6, 0xf4e2cc, 0xe6eee5];
    var nanmenPalette = [0xefd59e, 0xe4c694, 0xede3d2, 0xd8c6b4];
    var plasterPalette = [0xf5efe3, 0xede5d6, 0xf2ece0, 0xe9e1d2];
    var awningPalette = [0x9f2f25, 0x2a5b48, 0xb86d2a, 0x35587a];

    // --- D1-A: 解放路连续圆柱骑楼老街（2层为主，局部3层，镂空栏杆 + 3D窗框 + 铁艺阳台 + 遮阳篷）---
    var jiefang = Geo.getRoadById('jiefang');
    if (jiefang) {
      var pts = jiefang.points;
      var bayW = 8.2;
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
            var frontDist = 5.4;
            var centerDist = frontDist + qDepth * 0.5; // 10.1m
            var rearBodyDist = 12.6;
            var rearBodyDepth = 5.6;

            var fx = rx + nx * side * centerDist;
            var fz = rz + nz * side * centerDist;
            var cx = rx + nx * side * rearBodyDist;
            var cz = rz + nz * side * rearBodyDist;
            var px = rx + nx * side * frontDist;
            var pz = rz + nz * side * frontDist;

            if (Geo.isOccupied(cx, cz, 2.8)) continue;
            if (Geo.isOccupied(fx, fz, 0.8)) continue;
            if (distToOtherRoads(Geo, px, pz, 'jiefang').clearDist < 3.4) continue;
            if (distToOtherRoads(Geo, cx, cz, 'jiefang').clearDist < 3.6) continue;
            if (registry.overlaps(fx, fz, 3.6, 0)) continue;

            var faceDirX = -nx * side;
            var faceDirZ = -nz * side;
            var yaw = Math.atan2(faceDirX, faceDirZ);
            var perpX = Math.cos(yaw), perpZ = -Math.sin(yaw);

            var fp = sampleFootprintGround(Geo, fx, fz, bayW * 0.48, qDepth * 0.48, yaw);
            if (fp.slope > 1.8) continue;
            var topY = fp.maxY + 0.14;
            var botY = fp.minY - 0.65;
            var plinthH = topY - botY;

            var is3F = rand() < 0.22;
            var twoFloorH = 7.4;
            var extra3FH = is3F ? 2.8 : 0.0;
            var ridgeH = 1.75;
            var tint = qilouPalette[Math.floor(rand() * qilouPalette.length)];

            // 1) 石板台基（深埋 <= fp.minY - 0.50）
            batcher.add('stone_plinth', geos.box, mats.stonePaving, fx, botY + plinthH * 0.5, fz, bayW + 0.06, plinthH, qDepth + 0.2, yaw);

            // 2) 二层骑楼本体（去除了方柱墩与实心女儿墙）
            batcher.add('qilou_arcade', geos.qilouBay, mats.qilouArch, fx, topY, fz, bayW, twoFloorH, qDepth, yaw, tint);

            // 3) 3根细长圆柱骑楼廊柱（统一圆柱缩放，不变形！）
            var colXs = [-bayW * 0.455, 0, bayW * 0.455];
            for (var ci = 0; ci < colXs.length; ci++) {
              var colX = px + perpX * colXs[ci];
              var colZ = pz + perpZ * colXs[ci];
              batcher.add('qilou_round_col', geos.qilouColumn, mats.graniteBlock, colX, topY, colZ, 0.44, 3.66, 0.44, yaw, tint);
            }

            if (is3F) {
              batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, fx, topY + twoFloorH + extra3FH * 0.5, fz, bayW - 0.06, extra3FH, qDepth - 0.08, yaw, tint);
            }

            // 4) 镂空花瓶/竖棂栏杆女儿墙 + 山花冠顶
            var roofBaseY = topY + twoFloorH + extra3FH;
            var paraFrontX = px - faceDirX * 0.14;
            var paraFrontZ = pz - faceDirZ * 0.14;
            batcher.add('qilou_balustrade', geos.openBalustrade, mats.whiteWall, paraFrontX, roofBaseY, paraFrontZ, bayW * 0.96, 0.88, 0.22, yaw, tint);
            if (shopIdx % 3 !== 2) {
              batcher.add('qilou_pediment', geos.pediment, mats.whiteWall, paraFrontX, roofBaseY + 0.88, paraFrontZ, bayW * 0.42, 0.72, 0.22, yaw, tint);
            }

            // 5) 3D 外凸木框百叶窗与铁艺小阳台（二层、三层及端头/转角山墙侧窗）
            var frontWallX = px - faceDirX * 0.02;
            var frontWallZ = pz - faceDirZ * 0.02;
            for (var wi = -1; wi <= 1; wi += 2) {
              var wx = frontWallX + perpX * (wi * bayW * 0.24);
              var wz = frontWallZ + perpZ * (wi * bayW * 0.24);
              batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, wx, topY + 5.55, wz, 1.52, 1.85, 0.22, yaw);
              batcher.add(rand() < 0.65 ? 'd3_win_glass_lit' : 'd3_win_glass_dark', geos.box, rand() < 0.65 ? mats.winGlassLit : mats.winGlassDark, wx - faceDirX * 0.04, topY + 5.55, wz - faceDirZ * 0.04, 1.32, 1.62, 0.06, yaw);
              if (is3F) {
                batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, wx, topY + 8.75, wz, 1.44, 1.52, 0.22, yaw);
                batcher.add(rand() < 0.5 ? 'd3_win_glass_lit' : 'd3_win_glass_dark', geos.box, rand() < 0.5 ? mats.winGlassLit : mats.winGlassDark, wx - faceDirX * 0.04, topY + 8.75, wz - faceDirZ * 0.04, 1.24, 1.32, 0.06, yaw);
              }
            }
            for (var qSide = -1; qSide <= 1; qSide += 2) {
              var qNbrX = fx + perpX * qSide * (bayW * 0.85);
              var qNbrZ = fz + perpZ * qSide * (bayW * 0.85);
              var qSideExposed = (k === 0 || k === count - 1) ||
                distToOtherRoads(Geo, qNbrX, qNbrZ, 'jiefang').clearDist < 10.0 ||
                Geo.isOccupied(qNbrX, qNbrZ, 1.0);
              if (qSideExposed) {
                var qSideYaw = yaw + qSide * Math.PI * 0.5;
                var qSideOutX = Math.sin(qSideYaw), qSideOutZ = Math.cos(qSideYaw);
                var qSideDepthOffs = [1.8, -1.8];
                for (var qsi = 0; qsi < qSideDepthOffs.length; qsi++) {
                  var qswx = fx + perpX * (qSide * bayW * 0.5) + faceDirX * qSideDepthOffs[qsi];
                  var qswz = fz + perpZ * (qSide * bayW * 0.5) + faceDirZ * qSideDepthOffs[qsi];
                  batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, qswx + qSideOutX * 0.02, topY + 5.55, qswz + qSideOutZ * 0.02, 1.36, 1.68, 0.20, qSideYaw);
                  batcher.add('d3_win_glass_lit', geos.box, mats.winGlassLit, qswx - qSideOutX * 0.02, topY + 5.55, qswz - qSideOutZ * 0.02, 1.18, 1.48, 0.06, qSideYaw);
                  if (is3F) {
                    batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, qswx + qSideOutX * 0.02, topY + 8.75, qswz + qSideOutZ * 0.02, 1.28, 1.42, 0.20, qSideYaw);
                    batcher.add('d3_win_glass_dark', geos.box, mats.winGlassDark, qswx - qSideOutX * 0.02, topY + 8.75, qswz - qSideOutZ * 0.02, 1.10, 1.22, 0.06, qSideYaw);
                  }
                }
              }
            }
            if (shopIdx % 2 === 0) {
              batcher.add('d1_iron_balcony', geos.ironBalcony, mats.wroughtIron, px, topY + 3.74, pz, 2.9, 0.92, 0.68, yaw);
            }

            // 6) 底层内退实体店面 & 木格扇门/金属卷闸门铺面
            batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, cx, topY + 1.85, cz, bayW - 0.12, 3.7, rearBodyDepth, yaw, tint);
            var doorX = cx + faceDirX * (rearBodyDepth * 0.5 + 0.05);
            var doorZ = cz + faceDirZ * (rearBodyDepth * 0.5 + 0.05);
            if (shopIdx % 3 === 1) {
              batcher.add('d3_rolling_shutter', geos.box, mats.rollingShutter, doorX, topY + 1.42, doorZ, 3.8, 2.84, 0.18, yaw);
            } else {
              batcher.add('old_wood_door', geos.box, mats.latticeWood, doorX, topY + 1.42, doorZ, 3.8, 2.84, 0.18, yaw);
            }

            // 7) 灰瓦坡顶 + 白色山墙 + 檐口遮阳篷（避让招牌垂直间距）
            batcher.add('old_grey_roof', geos.roof, mats.greyTile, fx, roofBaseY, fz, bayW, ridgeH, qDepth * 0.92, yaw);
            batcher.add('old_gable_white', geos.gable, mats.whiteWall, fx, roofBaseY, fz, bayW - 0.25, ridgeH, qDepth * 0.9, yaw, tint);

            if (shopIdx % 2 === 1) {
              var awTint = awningPalette[shopIdx % awningPalette.length];
              batcher.add('d1_awning', geos.awning, mats.awning, px + faceDirX * 0.08, topY + 2.68, pz + faceDirZ * 0.08, bayW * 0.70, 0.38, 0.96, yaw, awTint);
            }

            // 8) 复古横挂/竖挂商号店招 & 骑楼廊下吊灯笼
            var signIdx = shopIdx % signMats.length;
            batcher.add('qilou_sign_' + signIdx, geos.box, signMats[signIdx], px + faceDirX * 0.42, topY + 3.55, pz + faceDirZ * 0.42, 2.75, 0.56, 0.16, yaw);

            if (shopIdx % 3 === 0) {
              var vsIdx = shopIdx % vSignMats.length;
              var vsX = px + perpX * (bayW * 0.44) + faceDirX * 0.42;
              var vsZ = pz + perpZ * (bayW * 0.44) + faceDirZ * 0.42;
              batcher.add('qilou_vsign_' + vsIdx, geos.box, vSignMats[vsIdx], vsX, topY + 2.35, vsZ, 0.52, 1.48, 0.14, yaw);
            }

            // 廊下挂红灯笼（每间挂2盏形成老街纵深灯串）
            var lanX = px - faceDirX * 1.15;
            var lanZ = pz - faceDirZ * 1.15;
            batcher.add('old_lantern', geos.lantern, mats.lantern, lanX - perpX * 1.8, topY + 3.05, lanZ - perpZ * 1.8, 0.25, 0.34, 0.25, 0);
            if (shopIdx % 2 === 0) {
              batcher.add('old_lantern', geos.lantern, mats.lantern, lanX + perpX * 1.8, topY + 3.05, lanZ + perpZ * 1.8, 0.25, 0.34, 0.25, 0);
            }

            // 9) 碰撞体：后部实体铺面 + 2/3F骑楼挑空悬挑（保持底层外廊自由漫游）+ 3根圆柱墩
            colliders.push(createObbCollider(cx, cz, bayW * 0.49, rearBodyDepth * 0.5, yaw, topY, roofBaseY + ridgeH));
            colliders.push(createObbCollider(fx, fz, bayW * 0.49, qDepth * 0.5, yaw, topY + 3.6, roofBaseY + ridgeH));
            colliders.push(createObbCollider(px - perpX * 3.7, pz - perpZ * 3.7, 0.30, 0.30, yaw, topY, topY + 3.7));
            colliders.push(createObbCollider(px, pz, 0.28, 0.28, yaw, topY, topY + 3.7));
            colliders.push(createObbCollider(px + perpX * 3.7, pz + perpZ * 3.7, 0.30, 0.30, yaw, topY, topY + 3.7));

            registry.register(fx, fz, 5.2);
            stats.d1++;
            shopIdx++;
          }
        }
      }
    }

    // --- D1-B (原打铁街): 1-2层窄巷青砖传统作坊（花岗岩勒脚 + 木格门窗 + 绿瓦当檐口）---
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
            var dPerpX = Math.cos(dYaw), dPerpZ = -Math.sin(dYaw);
            var dfp = sampleFootprintGround(Geo, wsX, wsZ, 3.0, 2.5, dYaw);
            var dTopY = dfp.maxY + 0.12;
            var dBotY = dfp.minY - 0.65;
            var is2F = rand() < 0.48;
            var wallH = is2F ? 5.6 : 3.7;
            var rH = 1.45;

            batcher.add('stone_plinth', geos.box, mats.stonePaving, wsX, dBotY + (dTopY - dBotY) * 0.5, wsZ, 6.2, dTopY - dBotY, 5.2, dYaw);
            batcher.add('old_wall_greybrick', geos.box, mats.greyBrick, wsX, dTopY + wallH * 0.5, wsZ, 6.0, wallH, 5.0, dYaw);
            // 花岗岩勒脚与门框
            batcher.add('d2_stone_frame', geos.box, mats.graniteBlock, wsX, dTopY + 0.42, wsZ, 6.06, 0.84, 5.06, dYaw);
            batcher.add('d2_stone_frame', geos.box, mats.graniteBlock, wsX + dFaceX * 2.52, dTopY + 1.38, wsZ + dFaceZ * 2.52, 2.95, 2.76, 0.14, dYaw);
            batcher.add('old_wood_door', geos.box, mats.latticeWood, wsX + dFaceX * 2.56, dTopY + 1.32, wsZ + dFaceZ * 2.56, 2.6, 2.6, 0.16, dYaw);

            // 3D 木窗框 + 暖光作坊窗（含巷口/端头侧山墙窗）
            if (is2F) {
              for (var dwi = -1; dwi <= 1; dwi += 2) {
                var dwx = wsX + dFaceX * 2.52 + dPerpX * (dwi * 1.55);
                var dwz = wsZ + dFaceZ * 2.52 + dPerpZ * (dwi * 1.55);
                batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, dwx, dTopY + 4.35, dwz, 1.12, 1.28, 0.18, dYaw);
                batcher.add('d3_win_glass_lit', geos.box, mats.winGlassLit, dwx - dFaceX * 0.03, dTopY + 4.35, dwz - dFaceZ * 0.03, 0.94, 1.08, 0.06, dYaw);
              }
            }
            for (var dSideW = -1; dSideW <= 1; dSideW += 2) {
              var dNbrX = wsX + dPerpX * dSideW * 5.2;
              var dNbrZ = wsZ + dPerpZ * dSideW * 5.2;
              if (dk === 0 || dk === dCount - 1 || distToOtherRoads(Geo, dNbrX, dNbrZ, 'datie').clearDist < 8.5 || Geo.isOccupied(dNbrX, dNbrZ, 1.0)) {
                var dSideYaw = dYaw + dSideW * Math.PI * 0.5;
                var dSideOutX = Math.sin(dSideYaw), dSideOutZ = Math.cos(dSideYaw);
                var dswx = wsX + dPerpX * (dSideW * 3.0);
                var dswz = wsZ + dPerpZ * (dSideW * 3.0);
                batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, dswx + dSideOutX * 0.02, dTopY + 2.05, dswz + dSideOutZ * 0.02, 1.10, 1.22, 0.18, dSideYaw);
                batcher.add('d3_win_glass_lit', geos.box, mats.winGlassLit, dswx - dSideOutX * 0.02, dTopY + 2.05, dswz - dSideOutZ * 0.02, 0.92, 1.02, 0.06, dSideYaw);
                if (is2F) {
                  batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, dswx + dSideOutX * 0.02, dTopY + 4.35, dswz + dSideOutZ * 0.02, 1.05, 1.16, 0.18, dSideYaw);
                  batcher.add('d3_win_glass_dark', geos.box, mats.winGlassDark, dswx - dSideOutX * 0.02, dTopY + 4.35, dswz - dSideOutZ * 0.02, 0.88, 0.96, 0.06, dSideYaw);
                }
              }
            }

            // 灰瓦坡顶 + 绿琉璃瓦当出檐带 + 山墙
            batcher.add('old_grey_roof', geos.roof, mats.greyTile, wsX, dTopY + wallH, wsZ, 6.0, rH, 5.0, dYaw);
            batcher.add('d1_glazed_drip', geos.box, mats.glazedDripGreen, wsX + dFaceX * 2.72, dTopY + wallH - 0.10, wsZ + dFaceZ * 2.72, 6.18, 0.24, 0.18, dYaw);
            batcher.add('old_gable_brick', geos.gable, mats.greyBrick, wsX, dTopY + wallH, wsZ, 5.8, rH, 4.8, dYaw);

            if (dk % 2 === 0) {
              batcher.add('old_lantern', geos.lantern, mats.lantern, wsX + dFaceX * 2.95, dTopY + 2.85, wsZ + dFaceZ * 2.95, 0.24, 0.30, 0.24, 0);
              batcher.add('qilou_sign_' + (dk % signMats.length), geos.box, signMats[dk % signMats.length], wsX + dFaceX * 2.66, dTopY + 2.92, wsZ + dFaceZ * 2.66, 1.85, 0.44, 0.12, dYaw);
            }

            colliders.push(createObbCollider(wsX, wsZ, 3.0, 2.5, dYaw, dTopY, dTopY + wallH + rH));
            registry.register(wsX, wsZ, 3.4);
            stats.d1++;
          }
        }
      }
    }

    // --- D1-C: 南门大街（2–3层南洋混合铺面：底层花岗岩圆柱 + 棕红木格门 + 外挑黑铁艺阳台 + 多格木窗 + 空调外机）---
    var nanmen = Geo.getRoadById('nanmen');
    if (nanmen) {
      var nPts = nanmen.points;
      var nStep = 7.6;
      var nShopIdx = 0;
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
            // 临街柱廊前端位于 ±5.40m（避开 ±5.05m 街道人行道与 ±5.08m 石牌坊挑檐）
            var nCenterDist = 8.55; // depth 6.2 -> front = 5.45m
            var nDepth = 6.2;
            var nRearDist = 9.25;   // rear shop depth 4.8 -> front = 6.85m (留出1.4m骑楼廊)
            var nRearDepth = 4.8;

            var nsX = nrx + nnx * nSide * nCenterDist;
            var nsZ = nrz + nnz * nSide * nCenterDist;
            var ncx = nrx + nnx * nSide * nRearDist;
            var ncz = nrz + nnz * nSide * nRearDist;
            var npx = nrx + nnx * nSide * (nCenterDist - nDepth * 0.5);
            var npz = nrz + nnz * nSide * (nCenterDist - nDepth * 0.5);

            if (Geo.isOccupied(nsX, nsZ, 2.0, { allowShoulder: true })) continue;
            if (distToOtherRoads(Geo, nsX, nsZ, 'nanmen').clearDist < 3.8) continue;
            if (registry.overlaps(nsX, nsZ, 3.6, 0)) continue;

            var nFaceX = -nnx * nSide;
            var nFaceZ = -nnz * nSide;
            var nYaw = Math.atan2(nFaceX, nFaceZ);
            var nPerpX = Math.cos(nYaw), nPerpZ = -Math.sin(nYaw);

            var nfp = sampleFootprintGround(Geo, nsX, nsZ, 3.6, 3.1, nYaw);
            if (nfp.slope > 1.6) continue;
            var nTopY = nfp.maxY + 0.12;
            var nBotY = nfp.minY - 0.65;
            var nFloors = rand() < 0.44 ? 3 : 2;
            var nTwoH = 6.8;
            var nExtraH = nFloors === 3 ? 2.8 : 0.0;
            var nWallH = nTwoH + nExtraH;
            var nRH = 1.55;
            var nTint = nanmenPalette[Math.floor(rand() * nanmenPalette.length)];
            var nearArchway = Math.hypot(nrx - 249.7, nrz - (-342.0)) < 7.8;

            // 1) 台基
            batcher.add('stone_plinth', geos.box, mats.stonePaving, nsX, nBotY + (nTopY - nBotY) * 0.5, nsZ, 7.45, nTopY - nBotY, nDepth + 0.2, nYaw);

            // 2) 底层花岗岩圆柱 + 棕红木格门内退铺面
            batcher.add('qilou_round_col', geos.qilouColumn, mats.graniteBlock, npx - nPerpX * 3.15, nTopY, npz - nPerpZ * 3.15, 0.42, 3.40, 0.42, nYaw, 0xd4d0c8);
            batcher.add('qilou_round_col', geos.qilouColumn, mats.graniteBlock, npx + nPerpX * 3.15, nTopY, npz + nPerpZ * 3.15, 0.42, 3.40, 0.42, nYaw, 0xd4d0c8);
            batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, ncx, nTopY + 1.70, ncz, 7.3, 3.40, nRearDepth, nYaw, nTint);
            var nDoorX = ncx + nFaceX * (nRearDepth * 0.5 + 0.05);
            var nDoorZ = ncz + nFaceZ * (nRearDepth * 0.5 + 0.05);
            batcher.add('old_wood_door', geos.box, mats.latticeWood, nDoorX, nTopY + 1.38, nDoorZ, 4.4, 2.76, 0.16, nYaw);

            // 3) 二三层主体外墙（外挑至柱廊前缘）
            batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, nsX, nTopY + 3.40 + (nWallH - 3.40) * 0.5, nsZ, 7.4, nWallH - 3.40, nDepth, nYaw, nTint);
            batcher.add('d3_balcony_parapet', geos.box, mats.granite, nsX, nTopY + 3.45, nsZ, 7.52, 0.22, nDepth + 0.18, nYaw, 0xd8d3c8);

            // 4) 3D 多格木框窗 + 黑铁艺外挑阳台 + 空调外机 + 遮阳篷
            for (var fl = 2; fl <= nFloors; fl++) {
              var wy = nTopY + 3.40 + (fl - 2) * 2.95 + 1.55;
              for (var nwi = -1; nwi <= 1; nwi += 2) {
                var nwx = npx + nPerpX * (nwi * 1.95);
                var nwz = npz + nPerpZ * (nwi * 1.95);
                batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, nwx, wy, nwz, 1.48, 1.62, 0.20, nYaw);
                batcher.add(rand() < 0.6 ? 'd3_win_glass_lit' : 'd3_win_glass_dark', geos.box, rand() < 0.6 ? mats.winGlassLit : mats.winGlassDark, nwx - nFaceX * 0.03, wy, nwz - nFaceZ * 0.03, 1.28, 1.42, 0.06, nYaw);
              }
              if (!nearArchway && ((fl === 2 && nShopIdx % 2 === 0) || (fl === 3 && nShopIdx % 2 === 1))) {
                batcher.add('d1_iron_balcony', geos.ironBalcony, mats.wroughtIron, npx, nTopY + 3.42 + (fl - 2) * 2.95, npz, 2.55, 0.90, 0.62, nYaw);
              }
            }
            for (var nSideW = -1; nSideW <= 1; nSideW += 2) {
              var nNbrX = nsX + nPerpX * nSideW * 6.5;
              var nNbrZ = nsZ + nPerpZ * nSideW * 6.5;
              if (nk === 0 || nk === nCount - 1 || distToOtherRoads(Geo, nNbrX, nNbrZ, 'nanmen').clearDist < 9.5 || Geo.isOccupied(nNbrX, nNbrZ, 1.0)) {
                var nSideYaw = nYaw + nSideW * Math.PI * 0.5;
                var nSideOutX = Math.sin(nSideYaw), nSideOutZ = Math.cos(nSideYaw);
                for (var nfl = 2; nfl <= nFloors; nfl++) {
                  var nswy = nTopY + 3.40 + (nfl - 2) * 2.95 + 1.55;
                  var nswx = nsX + nPerpX * (nSideW * 3.7) + nFaceX * 0.8;
                  var nswz = nsZ + nPerpZ * (nSideW * 3.7) + nFaceZ * 0.8;
                  batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, nswx + nSideOutX * 0.02, nswy, nswz + nSideOutZ * 0.02, 1.32, 1.48, 0.18, nSideYaw);
                  batcher.add('d3_win_glass_lit', geos.box, mats.winGlassLit, nswx - nSideOutX * 0.02, nswy, nswz - nSideOutZ * 0.02, 1.14, 1.28, 0.06, nSideYaw);
                }
              }
            }
            if (!nearArchway && nShopIdx % 2 === 1) {
              batcher.add('d3_ac_unit', geos.acUnit, mats.acUnit, npx + nPerpX * 3.1 + nFaceX * 0.22, nTopY + 4.35, npz + nPerpZ * 3.1 + nFaceZ * 0.22, 0.86, 0.56, 0.34, nYaw);
              batcher.add('d1_awning', geos.awning, mats.awning, npx + nFaceX * 0.08, nTopY + 2.58, npz + nFaceZ * 0.08, 5.0, 0.36, 0.84, nYaw, awningPalette[nShopIdx % awningPalette.length]);
            }

            // 5) 灰瓦坡顶 / 平顶女儿墙 + 复古店招 & 红灯笼
            if (nFloors === 3) {
              batcher.add('qilou_balustrade', geos.openBalustrade, mats.whiteWall, npx - nFaceX * 0.12, nTopY + nWallH, npz - nFaceZ * 0.12, 7.2, 0.82, 0.22, nYaw, nTint);
              batcher.add('d3_balcony_parapet', geos.box, mats.granite, nsX, nTopY + nWallH + 0.32, nsZ, 7.45, 0.64, nDepth, nYaw, 0xd8d2c6);
            } else {
              batcher.add('old_grey_roof', geos.roof, mats.greyTile, nsX, nTopY + nWallH, nsZ, 7.4, nRH, nDepth, nYaw);
              batcher.add('old_gable_white', geos.gable, mats.whiteWall, nsX, nTopY + nWallH, nsZ, 7.2, nRH, nDepth - 0.2, nYaw, nTint);
            }

            if (!nearArchway) {
              batcher.add('qilou_sign_' + (nShopIdx % signMats.length), geos.box, signMats[nShopIdx % signMats.length], npx + nFaceX * 0.32, nTopY + 3.36, npz + nFaceZ * 0.32, 2.5, 0.52, 0.14, nYaw);
            }
            if (nk % 2 === 0) {
              batcher.add('old_lantern', geos.lantern, mats.lantern, npx - nFaceX * 0.65, nTopY + 2.88, npz - nFaceZ * 0.65, 0.25, 0.32, 0.25, 0);
            }

            colliders.push(createObbCollider(ncx, ncz, 3.65, nRearDepth * 0.5, nYaw, nTopY, nTopY + nWallH + nRH));
            colliders.push(createObbCollider(nsX, nsZ, 3.65, nDepth * 0.5, nYaw, nTopY + 3.35, nTopY + nWallH + nRH));
            colliders.push(createObbCollider(npx - nPerpX * 3.15, npz - nPerpZ * 3.15, 0.30, 0.30, nYaw, nTopY, nTopY + 3.45));
            colliders.push(createObbCollider(npx + nPerpX * 3.15, npz + nPerpZ * 3.15, 0.30, 0.30, nYaw, nTopY, nTopY + 3.45));

            registry.register(nsX, nsZ, 4.1);
            stats.d1++;
            nShopIdx++;
          }
        }
      }
    }

    // --- D2: 老城核心半岛高密度潮汕传统院落群（南门里、方围、新寨）---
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

      // 后座正厅 + 石门框 + 木门 + 嵌瓷脊端 + 五行山墙轮廓
      var pMain = toWorld(0, -3.2);
      batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, pMain[0], topY + mainWallH * 0.5, pMain[1], w - 0.3, mainWallH, 4.1, yaw, houseTint);
      batcher.add('old_grey_roof', geos.roof, mats.greyTile, pMain[0], topY + mainWallH, pMain[1], w - 0.3, mainRidgeH, 4.1, yaw);
      batcher.add('old_gable_white', geos.gable, mats.whiteWall, pMain[0], topY + mainWallH, pMain[1], w - 0.5, mainRidgeH, 3.9, yaw, houseTint);
      batcher.add('d2_five_elem_gable', geos.fiveElemGable, mats.whiteWall, pMain[0], topY + mainWallH - 0.05, pMain[1], w - 0.25, mainRidgeH + 0.35, 4.05, yaw, houseTint);

      var pMainDoor = toWorld(0, -1.12);
      batcher.add('d2_stone_frame', geos.box, mats.graniteBlock, pMainDoor[0], topY + 1.38, pMainDoor[1], 2.55, 2.76, 0.16, yaw);
      batcher.add('old_wood_door', geos.box, mats.latticeWood, pMainDoor[0], topY + 1.32, pMainDoor[1], 2.25, 2.56, 0.18, yaw);

      if (isSiDianJin) {
        batcher.add('old_qianci', geos.box, mats.qianci, pMain[0], topY + mainWallH + mainRidgeH + 0.08, pMain[1], w - 0.2, 0.22, 0.28, yaw);
      } else {
        var pEndL = toWorld(-(w * 0.44), -3.2);
        var pEndR = toWorld(w * 0.44, -3.2);
        batcher.add('old_qianci', geos.box, mats.qianci, pEndL[0], topY + mainWallH + mainRidgeH + 0.08, pEndL[1], 1.4, 0.24, 0.26, yaw);
        batcher.add('old_qianci', geos.box, mats.qianci, pEndR[0], topY + mainWallH + mainRidgeH + 0.08, pEndR[1], 1.4, 0.24, 0.26, yaw);
      }

      // 两侧厢房 + 五行山墙轮廓
      var wingH = 3.1;
      var wingRH = 1.25;
      for (var ws = -1; ws <= 1; ws += 2) {
        var pWing = toWorld(ws * 4.75, 1.5);
        batcher.add('old_wall_white', geos.box, mats.whiteWall, pWing[0], topY + wingH * 0.5, pWing[1], 6.4, wingH, 2.9, yaw + Math.PI * 0.5, houseTint);
        batcher.add('old_grey_roof', geos.roof, mats.greyTile, pWing[0], topY + wingH, pWing[1], 6.4, wingRH, 2.9, yaw + Math.PI * 0.5);
        batcher.add('old_gable_white', geos.gable, mats.whiteWall, pWing[0], topY + wingH, pWing[1], 6.2, wingRH, 2.7, yaw + Math.PI * 0.5, houseTint);
        batcher.add('d2_five_elem_gable', geos.fiveElemGable, mats.whiteWall, pWing[0], topY + wingH - 0.04, pWing[1], 6.35, wingRH + 0.25, 2.85, yaw + Math.PI * 0.5, houseTint);
      }

      // 前厅或门楼院墙（含石门框与深木门板）
      if (isSiDianJin) {
        var pFront = toWorld(0, 3.85);
        batcher.add('old_wall_sanhetu', geos.box, mats.sanhetuWall, pFront[0], topY + 1.65, pFront[1], 6.8, 3.3, 2.6, yaw, houseTint);
        batcher.add('old_grey_roof', geos.roof, mats.greyTile, pFront[0], topY + 3.3, pFront[1], 6.8, 1.25, 2.6, yaw);
        batcher.add('old_gable_white', geos.gable, mats.whiteWall, pFront[0], topY + 3.3, pFront[1], 6.6, 1.25, 2.4, yaw, houseTint);
        var pFrontDoor = toWorld(0, 5.18);
        batcher.add('d2_stone_frame', geos.box, mats.graniteBlock, pFrontDoor[0], topY + 1.32, pFrontDoor[1], 2.35, 2.64, 0.16, yaw);
        batcher.add('old_wood_door', geos.box, mats.latticeWood, pFrontDoor[0], topY + 1.26, pFrontDoor[1], 2.0, 2.48, 0.18, yaw);
      } else {
        var pGate = toWorld(0, 5.0);
        batcher.add('old_wall_white', geos.box, mats.whiteWall, pGate[0], topY + 1.4, pGate[1], 6.8, 2.8, 0.36, yaw, houseTint);
        var pGateDoor = toWorld(0, 5.20);
        batcher.add('d2_stone_frame', geos.box, mats.graniteBlock, pGateDoor[0], topY + 1.28, pGateDoor[1], 2.2, 2.56, 0.18, yaw);
        batcher.add('old_wood_door', geos.box, mats.latticeWood, pGateDoor[0], topY + 1.22, pGateDoor[1], 1.85, 2.4, 0.20, yaw);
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
      var fDirX = Math.sin(yaw), fDirZ = Math.cos(yaw);

      batcher.add('stone_plinth', geos.box, mats.stonePaving, cx, botY + (topY - botY) * 0.5, cz, w + 0.2, topY - botY, d + 0.2, yaw);

      if (isBrickWalkup) {
        var floors = rand() < 0.65 ? 2 : 3;
        var bH = floors * 3.0;
        var useRed = rand() < 0.35;
        var bPerpX = Math.cos(yaw), bPerpZ = -Math.sin(yaw);
        batcher.add(useRed ? 'old_wall_redbrick' : 'old_wall_greybrick', geos.box, useRed ? mats.redBrick : mats.greyBrick, cx, topY + bH * 0.5, cz, w, bH, d, yaw);
        batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, topY + bH + 0.28, cz, w + 0.2, 0.56, d + 0.2, yaw, 0xd8d3c8);
        batcher.add('d2_stone_frame', geos.box, mats.graniteBlock, cx + fDirX * (d * 0.5 + 0.02), topY + 1.28, cz + fDirZ * (d * 0.5 + 0.02), 2.35, 2.56, 0.14, yaw);
        batcher.add('old_wood_door', geos.box, mats.latticeWood, cx + fDirX * (d * 0.5 + 0.05), topY + 1.25, cz + fDirZ * (d * 0.5 + 0.05), 2.1, 2.5, 0.16, yaw);

        // 底层两侧窗 + 二/三层前后及两侧 3D 窗框与玻璃
        for (var bwi = -1; bwi <= 1; bwi += 2) {
          var gwx = cx + fDirX * (d * 0.5) + bPerpX * (bwi * 2.55);
          var gwz = cz + fDirZ * (d * 0.5) + bPerpZ * (bwi * 2.55);
          batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, gwx + fDirX * 0.03, topY + 1.55, gwz + fDirZ * 0.03, 1.22, 1.36, 0.18, yaw);
          batcher.add('d3_win_glass_lit', geos.box, mats.winGlassLit, gwx - fDirX * 0.01, topY + 1.55, gwz - fDirZ * 0.01, 1.04, 1.16, 0.06, yaw);
        }
        for (var bfl = 1; bfl < floors; bfl++) {
          var bwy = topY + bfl * 3.0 + 1.52;
          for (var bfSide = -1; bfSide <= 1; bfSide += 2) {
            var fbYaw = bfSide > 0 ? yaw : yaw + Math.PI;
            var fbDirX = Math.sin(fbYaw), fbDirZ = Math.cos(fbYaw);
            for (var bcol = -1; bcol <= 1; bcol += 2) {
              var bwx = cx + fbDirX * (d * 0.5) + bPerpX * (bcol * 2.15);
              var bwz = cz + fbDirZ * (d * 0.5) + bPerpZ * (bcol * 2.15);
              batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, bwx + fbDirX * 0.03, bwy, bwz + fbDirZ * 0.03, 1.28, 1.38, 0.18, fbYaw);
              var bLit = rand() < 0.55;
              batcher.add(bLit ? 'd3_win_glass_lit' : 'd3_win_glass_dark', geos.box, bLit ? mats.winGlassLit : mats.winGlassDark, bwx - fbDirX * 0.01, bwy, bwz - fbDirZ * 0.01, 1.10, 1.18, 0.06, fbYaw);
            }
          }
          for (var bsSide = -1; bsSide <= 1; bsSide += 2) {
            var bsYaw = yaw + bsSide * Math.PI * 0.5;
            var bsOutX = Math.sin(bsYaw), bsOutZ = Math.cos(bsYaw);
            var bswx = cx + bPerpX * (bsSide * w * 0.5);
            var bswz = cz + bPerpZ * (bsSide * w * 0.5);
            batcher.add('d1_window_frame', geos.winFrame, mats.darkWood, bswx + bsOutX * 0.03, bwy, bswz + bsOutZ * 0.03, 1.22, 1.34, 0.18, bsYaw);
            batcher.add('d3_win_glass_dark', geos.box, mats.winGlassDark, bswx - bsOutX * 0.01, bwy, bswz - bsOutZ * 0.01, 1.04, 1.14, 0.06, bsYaw);
          }
        }
        colliders.push(createObbCollider(cx, cz, w * 0.5, d * 0.5, yaw, topY, topY + bH + 0.5));
      } else {
        var wallH = 3.6 + rand() * 0.6;
        var rH = 1.5;
        var wallKey = rand() < 0.5 ? 'old_wall_sanhetu' : 'old_wall_white';
        var wallMat = wallKey === 'old_wall_sanhetu' ? mats.sanhetuWall : mats.whiteWall;
        batcher.add(wallKey, geos.box, wallMat, cx, topY + wallH * 0.5, cz, w, wallH, d, yaw, tint);
        batcher.add('old_grey_roof', geos.roof, mats.greyTile, cx, topY + wallH, cz, w, rH, d, yaw);
        batcher.add('old_gable_white', geos.gable, mats.whiteWall, cx, topY + wallH, cz, w - 0.2, rH, d - 0.2, yaw, tint);
        batcher.add('d2_five_elem_gable', geos.fiveElemGable, mats.whiteWall, cx, topY + wallH - 0.04, cz, w - 0.15, rH + 0.28, d - 0.1, yaw, tint);
        batcher.add('d2_stone_frame', geos.box, mats.graniteBlock, cx + fDirX * (d * 0.5 + 0.03), topY + 1.28, cz + fDirZ * (d * 0.5 + 0.03), 2.2, 2.56, 0.14, yaw);
        batcher.add('old_wood_door', geos.box, mats.latticeWood, cx + fDirX * (d * 0.5 + 0.06), topY + 1.22, cz + fDirZ * (d * 0.5 + 0.06), 1.9, 2.44, 0.16, yaw);
        colliders.push(createObbCollider(cx, cz, w * 0.5, d * 0.5, yaw, topY, topY + wallH + rH));
      }
      registry.register(cx, cz, 4.4);
      stats.d2++;
      return true;
    }

    var oldTownMask = function (x, z) {
      if (z > 250 || z < -620) return false;
      var rInfo = Geo.getRiverInfo(x, z);
      if (rInfo.inside || rInfo.side <= 0) return false;
      if (Geo.isInYunhu(x, z, 14)) return false;
      if (z > 40 && x > 305) return false;
      if (z <= 40 && z > -350 && x > 690) return false;
      if (z <= -350 && x > 710) return false;
      return true;
    };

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
  // 2. D3: 潮汕自建房“握手楼”（核心高精细 3D 构件 vs 外围轻量双轨分流）
  // ---------------------------------------------------------------------------
  function buildD3TownhouseDistrict(THREE, Geo, Textures, batcher, geos, mats, colliders, registry, stats, getStreetYaw) {
    var rand = mulberry32(202613);
    var warmTints = [0xffffff, 0xfaf1e2, 0xf8e7de, 0xf3ead8];
    var coolTints = [0xffffff, 0xeef3f7, 0xe6edf2, 0xf2f4f6];
    var shedTints = [0x2c6ba6, 0x265f96, 0x9e342b, 0x3574a8];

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
      var roofY = topY + h;
      var isCore = isCoreHighDetail(cx, cz);

      var roll = rand();
      var wallKey, wallMat, tint;
      if (roll < 0.44) {
        wallKey = isCore ? 'd3_tile_warm' : 'd3_tile_win_warm';
        wallMat = isCore ? mats.chaoshanWarm : mats.chaoshanWinWarm;
        tint = warmTints[Math.floor(rand() * warmTints.length)];
      } else if (roll < 0.82) {
        wallKey = isCore ? 'd3_tile_cool' : 'd3_tile_win_cool';
        wallMat = isCore ? mats.chaoshanCool : mats.chaoshanWinCool;
        tint = coolTints[Math.floor(rand() * coolTints.length)];
      } else {
        wallKey = isCore ? 'd3_plaster' : 'd3_tile_win_warm';
        wallMat = isCore ? mats.whiteWallTall : mats.chaoshanWinWarm;
        tint = warmTints[Math.floor(rand() * warmTints.length)];
      }

      var fDirX = Math.sin(yaw), fDirZ = Math.cos(yaw);
      var perpX = Math.cos(yaw), perpZ = -Math.sin(yaw);

      // 1) 石基 + 主楼体
      batcher.add('stone_plinth', geos.box, mats.stonePaving, cx, botY + (topY - botY) * 0.5, cz, w + 0.3, topY - botY, d + 0.3, yaw);
      batcher.add(wallKey, geos.box, wallMat, cx, topY + h * 0.5, cz, w, h, d, yaw, tint);

      if (isCore) {
        // 核心高精细区：真实 3D 构件化（腰线 + 凹凸窗框 + 发光玻璃 + 挑阳台 + 不锈钢防盗网 + 空调外机 + 卷闸门 + 水箱支架 + 彩钢斜棚）
        var frontZ = d * 0.5;
        var frontX = cx + fDirX * frontZ;
        var frontZc = cz + fDirZ * frontZ;

        // 底层商铺金属卷闸门（正面78%）& 背面首层门窗（65%）
        if (rand() < 0.78) {
          var gateCols = w > 13.0 ? [-w * 0.24, w * 0.24] : [0];
          for (var gi = 0; gi < gateCols.length; gi++) {
            var gx = frontX + perpX * gateCols[gi] + fDirX * 0.05;
            var gz = frontZc + perpZ * gateCols[gi] + fDirZ * 0.05;
            batcher.add('d3_rolling_shutter', geos.box, mats.rollingShutter, gx, topY + 1.45, gz, 3.4, 2.9, 0.14, yaw);
          }
        }
        var rearYaw = yaw + Math.PI;
        var rDirX = -fDirX, rDirZ = -fDirZ;
        var rearX = cx + rDirX * frontZ;
        var rearZc = cz + rDirZ * frontZ;
        if (rand() < 0.65) {
          batcher.add('old_wood_door', geos.box, mats.latticeWood, rearX + rDirX * 0.04, topY + 1.25, rearZc + rDirZ * 0.04, 1.8, 2.5, 0.14, rearYaw);
          batcher.add('d3_win_frame', geos.winFrame, mats.winFrameGrey, rearX + perpX * (-w * 0.28) + rDirX * 0.06, topY + 1.65, rearZc + perpZ * (-w * 0.28) + rDirZ * 0.06, 1.65, 1.45, 0.20, rearYaw);
          batcher.add('d3_win_glass_dark', geos.box, mats.winGlassDark, rearX + perpX * (-w * 0.28) + rDirX * 0.03, topY + 1.65, rearZc + perpZ * (-w * 0.28) + rDirZ * 0.03, 1.44, 1.24, 0.06, rearYaw);
        }

        // 逐层混凝土腰线 + 正面/背面/两侧全楼层 3D 窗框与玻璃 + 不锈钢防盗网 + 外挑阳台 + 空调外机
        for (var fl = 1; fl < floors; fl++) {
          var floorBaseY = topY + 3.3 + (fl - 1) * 2.9;
          // 楼层水平腰线
          batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, floorBaseY, cz, w + 0.22, 0.22, d + 0.22, yaw, 0xe4dfd5);

          var winY = floorBaseY + 1.48;
          var hasBalcony = (fl === 1 || fl === 2) && rand() < 0.62;

          // 正面 3 列开间
          var colOffsets = [-w * 0.30, 0, w * 0.30];
          for (var ci = 0; ci < colOffsets.length; ci++) {
            var wx = frontX + perpX * colOffsets[ci];
            var wz = frontZc + perpZ * colOffsets[ci];

            // 若本层中间+一侧为挑阳台，则仅最右/最左列放窗+防盗网
            if (hasBalcony && ci <= 1) {
              if (ci === 0) {
                var balCenterX = frontX + perpX * (-w * 0.15) + fDirX * 0.45;
                var balCenterZ = frontZc + perpZ * (-w * 0.15) + fDirZ * 0.45;
                var balW = w * 0.56;
                // 阳台底板 + 矮墙 + 不锈钢扶手
                batcher.add('d3_balcony_parapet', geos.box, mats.granite, balCenterX, floorBaseY + 0.08, balCenterZ, balW, 0.16, 0.92, yaw, 0xe2ded6);
                batcher.add('d3_balcony_parapet', geos.box, mats.granite, balCenterX + fDirX * 0.38, floorBaseY + 0.48, balCenterZ + fDirZ * 0.38, balW, 0.66, 0.14, yaw, tint);
                batcher.add('d3_steel_rail', geos.box, mats.steelTank, balCenterX + fDirX * 0.38, floorBaseY + 0.96, balCenterZ + fDirZ * 0.38, balW + 0.04, 0.08, 0.08, yaw);
              }
              continue;
            }

            // 3D 窗户框 + 发光玻璃片（大约 58% 夜间亮灯，其余暗窗形成层次感）
            batcher.add('d3_win_frame', geos.winFrame, mats.winFrameGrey, wx + fDirX * 0.06, winY, wz + fDirZ * 0.06, 1.85, 1.56, 0.22, yaw);
            var isLit = rand() < 0.58;
            batcher.add(isLit ? 'd3_win_glass_lit' : 'd3_win_glass_dark', geos.box, isLit ? mats.winGlassLit : mats.winGlassDark, wx + fDirX * 0.03, winY, wz + fDirZ * 0.03, 1.62, 1.34, 0.08, yaw);

            // 凸出不锈钢“鸟笼”防盗网
            if (rand() < 0.72) {
              batcher.add('d3_security_cage', geos.securityCage, mats.steelTank, wx + fDirX * 0.04, winY, wz + fDirZ * 0.04, 1.98, 1.66, 0.42, yaw);
            }

            // 外挂空调室外机
            if (rand() < 0.42) {
              batcher.add('d3_ac_unit', geos.acUnit, mats.acUnit, wx + perpX * 1.15 + fDirX * 0.24, floorBaseY + 0.68, wz + perpZ * 1.15 + fDirZ * 0.24, 0.86, 0.56, 0.34, yaw);
            }
          }

          // 背面 (-Z) 全楼层 2–3 列实体窗 + 防盗网 + 空调外机（彻底消除无窗空白背面）
          var rearCols = w > 12.6 ? [-w * 0.28, 0, w * 0.28] : [-w * 0.24, w * 0.24];
          for (var rci = 0; rci < rearCols.length; rci++) {
            var rwx = rearX + perpX * rearCols[rci];
            var rwz = rearZc + perpZ * rearCols[rci];
            batcher.add('d3_win_frame', geos.winFrame, mats.winFrameGrey, rwx + rDirX * 0.06, winY, rwz + rDirZ * 0.06, 1.75, 1.50, 0.22, rearYaw);
            var rLit = rand() < 0.52;
            batcher.add(rLit ? 'd3_win_glass_lit' : 'd3_win_glass_dark', geos.box, rLit ? mats.winGlassLit : mats.winGlassDark, rwx + rDirX * 0.03, winY, rwz + rDirZ * 0.03, 1.54, 1.28, 0.08, rearYaw);
            if (rand() < 0.65) {
              batcher.add('d3_security_cage', geos.securityCage, mats.steelTank, rwx + rDirX * 0.04, winY, rwz + rDirZ * 0.04, 1.88, 1.60, 0.38, rearYaw);
            }
            if (rand() < 0.28) {
              batcher.add('d3_ac_unit', geos.acUnit, mats.acUnit, rwx + perpX * 1.08 + rDirX * 0.24, floorBaseY + 0.68, rwz + perpZ * 1.08 + rDirZ * 0.24, 0.86, 0.56, 0.34, rearYaw);
            }
          }

          // 两侧 (±X) 全部上层均配置 1–2 个实体窗 + 防盗网 + 空调外机（消除偶数层空白）
          var sideOffsets = d >= 11.0 ? [-d * 0.22, d * 0.22] : [0];
          for (var sSide = -1; sSide <= 1; sSide += 2) {
            var sYaw = yaw + sSide * Math.PI * 0.5;
            var sfDirX = Math.sin(sYaw), sfDirZ = Math.cos(sYaw);
            for (var soi = 0; soi < sideOffsets.length; soi++) {
              var swx = cx + perpX * (sSide * (w * 0.5)) + fDirX * sideOffsets[soi];
              var swz = cz + perpZ * (sSide * (w * 0.5)) + fDirZ * sideOffsets[soi];
              batcher.add('d3_win_frame', geos.winFrame, mats.winFrameGrey, swx + sfDirX * 0.05, winY, swz + sfDirZ * 0.05, 1.62, 1.46, 0.20, sYaw);
              var sLit = rand() < 0.52;
              batcher.add(sLit ? 'd3_win_glass_lit' : 'd3_win_glass_dark', geos.box, sLit ? mats.winGlassLit : mats.winGlassDark, swx + sfDirX * 0.02, winY, swz + sfDirZ * 0.02, 1.42, 1.24, 0.06, sYaw);
              if (rand() < 0.58) {
                batcher.add('d3_security_cage', geos.securityCage, mats.steelTank, swx + sfDirX * 0.03, winY, swz + sfDirZ * 0.03, 1.74, 1.54, 0.36, sYaw);
              }
              if (soi === 0 && rand() < 0.25) {
                batcher.add('d3_ac_unit', geos.acUnit, mats.acUnit, swx + fDirX * 1.0 + sfDirX * 0.22, floorBaseY + 0.68, swz + fDirZ * 1.0 + sfDirZ * 0.22, 0.84, 0.54, 0.32, sYaw);
              }
            }
          }
        }
      } else {
        // 外围过渡区（凤江镇、东区、南区）：轻量单盒体 + 保留绘窗与夜间亮灯贴图 + 简化阳台
        if (floors >= 4) {
          var balY = topY + 3.3 + (floors >= 5 ? 2.9 : 0);
          batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx + fDirX * (d * 0.5 + 0.35), balY, cz + fDirZ * (d * 0.5 + 0.35), w * 0.72, 0.95, 0.85, yaw, 0xe4e2dc);
        }
      }

      // 3) 顶层女儿墙 + 凸出楼梯间
      batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, roofY + 0.35, cz, w + 0.32, 0.72, d + 0.32, yaw, 0xd9d6ce);
      var stairH = 2.05;
      batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx - fDirX * (d * 0.2), roofY + 0.7 + stairH * 0.5, cz - fDirZ * (d * 0.2), w * 0.36, stairH, d * 0.36, yaw, 0xdedbd4);

      // 4) 标志性屋顶蓝色塑料桶 / 不锈钢水箱（核心区加钢支架） & 彩钢铁皮隔热斜棚
      var tankRoll = rand();
      var tx = cx + fDirX * (d * 0.22) + fDirZ * (w * 0.2);
      var tz = cz + fDirZ * (d * 0.22) - fDirX * (w * 0.2);
      var standH = isCore ? 0.85 : 0.0;
      if (tankRoll < 0.78) {
        if (isCore) {
          batcher.add('d3_tank_stand', geos.tankStand, mats.steelTank, tx, roofY + 0.70, tz, 1.32, standH, 1.32, yaw);
        }
        if (tankRoll < 0.44) {
          batcher.add('d3_tank_blue', geos.tankCyl, mats.blueTank, tx, roofY + 0.70 + standH + 0.82, tz, 1.30, 1.64, 1.30, 0);
        } else {
          batcher.add('d3_tank_steel', geos.tankCyl, mats.steelTank, tx, roofY + 0.70 + standH + 0.78, tz, 1.22, 1.56, 1.22, 0);
        }
      }
      if (rand() < 0.36) {
        var shedCol = shedTints[Math.floor(rand() * shedTints.length)];
        batcher.add('d3_sunshade_roof', geos.roof, mats.corrugatedMetal, cx, roofY + 0.76, cz, w * 0.76, 1.05, d * 0.70, yaw, shedCol);
      }

      colliders.push(createObbCollider(cx, cz, w * 0.5, d * 0.5, yaw, topY, roofY + 2.4));
      registry.register(cx, cz, radius);
      stats.d3++;
      return true;
    }

    function isD3Zone(x, z) {
      if (x >= 290 && x <= 520 && z >= -10 && z <= 165) return false;

      var rInfo = Geo.getRiverInfo(x, z);
      if (!rInfo.inside && rInfo.side < 0) {
        if (x >= -1400 && x <= -340 && z >= -600 && z <= 400) return true;
      }
      if (rInfo.inside || rInfo.side <= 0) return false;

      if (x >= -640 && x <= 420 && z >= 250 && z <= 1280) return true;
      if (x >= 420 && x <= 1420 && z >= -480 && z <= 1280) return true;
      if (x >= 140 && x <= 680 && z >= -960 && z <= -620) return true;

      return false;
    }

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

    var gridZones = [
      { xMin: -1360, xMax: -350, zMin: -580, zMax: 380,  step: 29.0, skip: 0.20 },
      { xMin: -600,  xMax: 410,  zMin: 270,  zMax: 1240, step: 29.0, skip: 0.19 },
      { xMin: 430,   xMax: 1380, zMin: -460, zMax: 1240, step: 31.0, skip: 0.21 },
      { xMin: 160,   xMax: 660,  zMin: -940, zMax: -630, step: 32.0, skip: 0.22 }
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
  // 3. D4: 现代商住小区（棉湖大道/京棉公路/棉湖一号/棉湖新城）、校院及外围村落
  // ---------------------------------------------------------------------------
  function buildD4NewTownAndPeriphery(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters, registry, stats, group) {
    var rand = mulberry32(202614);

    // 按精确楼层倍数对齐贴图 repeatY（modern_facade 每瓦片含 4 层，glass_curtain 每瓦片含 8 层）
    // 确保外挑阳台底板精确落在楼层实心腰线处，严禁横切绘窗
    var facadeSets = {
      f8: {
        warm: Textures.getMaterial('modern_facade_warm', { repeatX: 2, repeatY: 2.0, roughness: 0.74 }),
        grey: Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 2.0, roughness: 0.76 })
      },
      f12: {
        warm: Textures.getMaterial('modern_facade_warm', { repeatX: 2, repeatY: 3.0, roughness: 0.74 }),
        grey: Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 3.0, roughness: 0.76 })
      },
      f14: {
        warm: Textures.getMaterial('modern_facade_warm', { repeatX: 2, repeatY: 3.5, roughness: 0.74 }),
        grey: Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 3.5, roughness: 0.76 })
      },
      f16: {
        warm: Textures.getMaterial('modern_facade_warm', { repeatX: 2, repeatY: 4.0, roughness: 0.74 }),
        grey: Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 4.0, roughness: 0.76 })
      }
    };
    var glassSets = {
      f12: Textures.getMaterial('glass_curtain', { repeatX: 2, repeatY: 1.5, roughness: 0.25, metalness: 0.35 }),
      f16: Textures.getMaterial('glass_curtain', { repeatX: 2, repeatY: 2.0, roughness: 0.25, metalness: 0.35 })
    };

    var tiers = ['f8', 'f12', 'f14', 'f16'];
    for (var ti = 0; ti < tiers.length; ti++) {
      var fs = facadeSets[tiers[ti]];
      fs.warm.vertexColors = false;
      fs.grey.vertexColors = false;
      nightEmitters.emissiveMaterials.push(
        { material: fs.warm, dayIntensity: 0.0, duskIntensity: 1.45 },
        { material: fs.grey, dayIntensity: 0.0, duskIntensity: 1.45 }
      );
    }
    glassSets.f12.vertexColors = false;
    glassSets.f16.vertexColors = false;
    nightEmitters.emissiveMaterials.push(
      { material: glassSets.f12, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: glassSets.f16, dayIntensity: 0.0, duskIntensity: 1.35 }
    );

    var podiumColors = [0xd6d2ca, 0xcac6be, 0xdfe2e5, 0xd4c9b8];

    function placeModernTower(cx, cz, rawStories, yaw, allowResidentialLanduse, isCommercialFront, add3DTrim) {
      var useGlass = isCommercialFront && rand() < 0.45;
      var stories;
      if (useGlass) {
        stories = rawStories >= 14 ? 16 : 12;
      } else {
        stories = rawStories >= 15 ? 16 : (rawStories >= 13 ? 14 : (rawStories >= 10 ? 12 : 8));
      }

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

      var tierKey = 'f' + stories;
      var styleKey = rand() < 0.55 ? 'warm' : 'grey';
      var towerMat = useGlass ? glassSets[tierKey] : facadeSets[tierKey][styleKey];
      var bucketKey = useGlass ? ('mod_tower_glass_' + tierKey) : ('mod_tower_' + tierKey + '_' + styleKey);

      var towerH = stories * 3.0;
      var shaftBaseY = topY + podH;
      var crownY = shaftBaseY + towerH;
      var pentH = 2.6 + rand() * 1.2;

      batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, botY + totalPodH * 0.5, cz, w + 2.4, totalPodH, d + 2.4, yaw, podColor);
      batcher.add(bucketKey, geos.box, towerMat, cx, shaftBaseY + towerH * 0.5, cz, w, towerH, d, yaw);
      batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, crownY + 0.45, cz, w + 0.9, 0.9, d + 0.9, yaw, podColor);
      batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx, crownY + 0.9 + pentH * 0.5, cz, w * 0.42, pentH, d * 0.45, yaw, podColor);

      // F6: 靠近核心主干道及“棉湖一号”“棉湖新城”塔楼增加 3D 外凸阳台挑板与竖向壁柱框
      if (add3DTrim) {
        var cosY = Math.cos(yaw), sinY = Math.sin(yaw);
        var pilXs = [-w * 0.49, -w * 0.16, w * 0.16, w * 0.49];
        for (var pi = 0; pi < pilXs.length; pi++) {
          for (var pzSide = -1; pzSide <= 1; pzSide += 2) {
            var lx = pilXs[pi];
            var lz = pzSide * (d * 0.5 + 0.12);
            batcher.add('d3_balcony_parapet', geos.box, mats.granite, cx + lx * cosY + lz * sinY, shaftBaseY + towerH * 0.5, cz - lx * sinY + lz * cosY, 0.52, towerH + 0.4, 0.36, yaw, podColor);
          }
        }
        // 外凸阳台挑板精确贴齐楼层腰线（by），护栏落在窗台下缘以内
        for (var f = 1; f < stories; f += 2) {
          var by = shaftBaseY + f * 3.0;
          for (var side = -1; side <= 1; side += 2) {
            for (var bxIdx = -1; bxIdx <= 1; bxIdx += 2) {
              var blx = bxIdx * (w * 0.28);
              var blz = side * (d * 0.5 + 0.55);
              var bwx = cx + blx * cosY + blz * sinY;
              var bwz = cz - blx * sinY + blz * cosY;
              batcher.add('d3_balcony_parapet', geos.box, mats.granite, bwx, by, bwz, w * 0.34, 0.18, 1.15, yaw, podColor);
              batcher.add('d3_steel_rail', geos.box, mats.steelTank, bwx + side * sinY * 0.52, by + 0.48, bwz + side * cosY * 0.52, w * 0.34, 0.72, 0.08, yaw);
            }
          }
        }
      }

      colliders.push(createObbCollider(cx, cz, w * 0.5 + 1.2, d * 0.5 + 1.2, yaw, topY, crownY + pentH));
      registry.register(cx, cz, r * 0.85);
      stats.d4++;
      return true;
    }

    // A. OSM 现代住宅小区（棉湖一号 & 棉湖新城）精确布置 12–18F 高层塔楼（全量 3D 阳台与壁柱框）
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
          var stories = 12 + Math.floor(rand() * 7);
          placeModernTower(px, pz, stories, 0, true, false, true);
        }
      }
    }

    // B. 棉湖大道 (Z≈1372) 与京棉公路沿线现代商住群（8–16F，近核心干道加 3D 阳台壁柱）
    var aveCorridors = [
      { xMin: -820, xMax: 1320, zMin: 1220, zMax: 1580, stepX: 66, stepZ: 62, highRate: 0.72 },
      { xMin: 1380, xMax: 1860, zMin: -160, zMax: 1120, stepX: 70, stepZ: 66, highRate: 0.55 }
    ];

    for (var ci = 0; ci < aveCorridors.length; ci++) {
      var cor = aveCorridors[ci];
      for (var gx = cor.xMin; gx <= cor.xMax; gx += cor.stepX) {
        for (var gz = cor.zMin; gz <= cor.zMax; gz += cor.stepZ) {
          if (rand() < 0.25) continue;
          var cx = gx + (rand() - 0.5) * 6.0;
          var cz = gz + (rand() - 0.5) * 6.0;
          var nearAve = Math.abs(cz - 1372) < 75 || Math.abs(cx - 1605) < 75;
          var stories = rand() < cor.highRate ? (10 + Math.floor(rand() * 7)) : (8 + Math.floor(rand() * 3));
          var yaw = nearAve ? 0 : (rand() < 0.25 ? Math.PI * 0.5 : 0);
          placeModernTower(cx, cz, stories, yaw, true, nearAve, nearAve || cx > 400);
        }
      }
    }

    // C. 补充非地标学校校园建筑（棉湖实验学校、揭西湖西中学、棉湖中学实验学校 -> 升级 campus_facade_v2 + 外挑走廊遮阳板与女儿墙）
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
          batcher.add('campus_building', geos.box, mats.campusFacadeV2, sx, sTopY + sH * 0.5, sz, 25, sH, 12.5, 0);

          // 逐层外挑走廊遮阳挑檐板与壁柱框
          for (var sf = 1; sf <= 3; sf++) {
            batcher.add('d3_balcony_parapet', geos.box, mats.granite, sx, sTopY + sf * 3.0, sz, 25.5, 0.24, 13.5, 0, 0xeae5dc);
            batcher.add('d3_balcony_parapet', geos.box, mats.granite, sx, sTopY + sf * 3.0 + 0.52, sz + 6.72, 25.3, 0.72, 0.14, 0, 0xd46d44);
          }
          batcher.add('d3_balcony_parapet', geos.box, mats.granite, sx, sTopY + sH + 0.35, sz, 25.6, 0.75, 13.2, 0, 0xd9d4c8);

          colliders.push(createObbCollider(sx, sz, 12.5, 6.25, 0, sTopY, sTopY + sH + 0.7));
          registry.register(sx, sz, 13.5);
          stats.d4++;
        }
      }
    }

    // D. 外围轻工业彩钢蓝顶厂房大棚
    var shedClusters = [
      { cx: 1850, cz: 660,  count: 8 },
      { cx: 1920, cz: 220,  count: 6 },
      { cx: 1820, cz: -280, count: 6 },
      { cx: 1880, cz: -850, count: 6 },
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
          batcher.add('d3_sunshade_roof', geos.roof, mats.corrugatedMetal, wx, wTopY + wH, wz, sw, rH, sd, yaw, 0x2b6296);
          batcher.add('old_gable_white', geos.gable, mats.whiteWall, wx, wTopY + wH, wz, sw - 0.3, rH, sd - 0.2, yaw, 0xe2e5e8);

          colliders.push(createObbCollider(wx, wz, sw * 0.5, sd * 0.5, yaw, wTopY, wTopY + wH + rH));
          registry.register(wx, wz, sr * 0.85);
          stats.d4++;
          break;
        }
      }
    }

    // E. 外围粤东乡村灰瓦/红砖聚落
    var villageCenters = [
      { cx: -1580, cz: -520, count: 10 },
      { cx: -920,  cz: -1020, count: 10 },
      { cx: -320,  cz: -1250, count: 9 },
      { cx: 520,   cz: -1540, count: 9 },
      { cx: 1220,  cz: -920,  count: 10 },
      { cx: 1620,  cz: -520,  count: 10 },
      { cx: 1920,  cz: -120,  count: 10 },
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

    // F. 外围农田水网拼块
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

    function safeMat(key, fallbackKey, opts) {
      var useKey = (Textures.hasTexture && Textures.hasTexture(key)) ? key : fallbackKey;
      var m = Textures.getMaterial(useKey, opts);
      m.vertexColors = false;
      return m;
    }

    var qilouArchMat = safeMat('qilou_arch_facade', 'qilou_facade', { repeatX: 1, repeatY: 1, roughness: 0.78 });
    var chaoshanWarmMat = safeMat('chaoshan_tile_wall_warm', 'chaoshan_tile_wall', { repeatX: 1, repeatY: 1.25, roughness: 0.74 });
    var chaoshanCoolMat = safeMat('chaoshan_tile_wall_cool', 'chaoshan_tile_wall', { repeatX: 1, repeatY: 1.25, roughness: 0.74 });
    var chaoshanWinWarmMat = safeMat('chaoshan_tile_wall_windowed_warm', 'chaoshan_tile_wall_warm', { repeatX: 1, repeatY: 1.25, roughness: 0.74 });
    var chaoshanWinCoolMat = safeMat('chaoshan_tile_wall_windowed_cool', 'chaoshan_tile_wall_cool', { repeatX: 1, repeatY: 1.25, roughness: 0.74 });
    var campusV2Mat = safeMat('campus_facade_v2', 'campus_facade', { repeatX: 3, repeatY: 1, roughness: 0.76 });

    var lanternMat = new THREE.MeshStandardMaterial({
      color: 0xd93526,
      emissive: new THREE.Color(0xff5a28),
      emissiveIntensity: 0.15,
      roughness: 0.4,
      vertexColors: false
    });

    // 核心区 3D 窗户共享玻璃材质（亮灯/暗窗双组，夜间“华灯初上”自发光层次分明）
    var winGlassLitMat = new THREE.MeshStandardMaterial({
      color: 0x294458,
      emissive: new THREE.Color(0xffd27a),
      emissiveIntensity: 0.0,
      roughness: 0.18,
      metalness: 0.34,
      vertexColors: false
    });
    var winGlassDarkMat = new THREE.MeshStandardMaterial({
      color: 0x1e3342,
      emissive: new THREE.Color(0x8bb6d6),
      emissiveIntensity: 0.0,
      roughness: 0.18,
      metalness: 0.38,
      vertexColors: false
    });

    nightEmitters.emissiveMaterials.push(
      { material: qilouArchMat, dayIntensity: 0.0, duskIntensity: 1.4 },
      { material: chaoshanWinWarmMat, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: chaoshanWinCoolMat, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: campusV2Mat, dayIntensity: 0.0, duskIntensity: 1.25 },
      { material: lanternMat, dayIntensity: 0.15, duskIntensity: 2.3 },
      { material: winGlassLitMat, dayIntensity: 0.0, duskIntensity: 1.45 },
      { material: winGlassDarkMat, dayIntensity: 0.0, duskIntensity: 0.12 }
    );

    var nanmenPlaqueMat = Textures.createSignMaterial('南门大街', 'stone_carved', { roughness: 0.72 });
    nanmenPlaqueMat.vertexColors = false;

    var mats = {
      whiteWall: safeMat('white_plaster', 'white_plaster', { repeatX: 2, repeatY: 1, roughness: 0.88, unique: true }),
      whiteWallTall: safeMat('white_plaster', 'white_plaster', { repeatX: 2, repeatY: 2, roughness: 0.86, unique: true }),
      sanhetuWall: safeMat('sanhetu_wall', 'white_plaster', { repeatX: 2, repeatY: 1, roughness: 0.88, unique: true }),
      greyTile: safeMat('grey_tile', 'grey_tile', { repeatX: 2, repeatY: 2, roughness: 0.86 }),
      greyBrick: safeMat('grey_brick', 'grey_brick', { repeatX: 2, repeatY: 1, roughness: 0.88 }),
      redBrick: safeMat('red_brick', 'red_brick', { repeatX: 2, repeatY: 1, roughness: 0.86 }),
      qianci: safeMat('qianci_trim', 'qianci_trim', { repeatX: 2, repeatY: 1, roughness: 0.45 }),
      stonePaving: safeMat('stone_paving', 'stone_paving', { repeatX: 2, repeatY: 2, roughness: 0.86 }),
      granite: safeMat('granite', 'granite', { repeatX: 2, repeatY: 2, roughness: 0.78, unique: true }),
      graniteBlock: safeMat('granite_block', 'granite', { repeatX: 1, repeatY: 2, roughness: 0.78 }),
      darkWood: safeMat('wood_dark', 'wood_dark', { repeatX: 1, repeatY: 1, roughness: 0.72 }),
      latticeWood: safeMat('lattice_wood_door', 'wood_dark', { repeatX: 1, repeatY: 1, roughness: 0.68 }),
      rollingShutter: safeMat('rolling_shutter', 'granite', { repeatX: 1, repeatY: 1, roughness: 0.46, metalness: 0.46 }),
      corrugatedMetal: safeMat('corrugated_metal', 'grey_tile', { repeatX: 2, repeatY: 2, roughness: 0.46, metalness: 0.40 }),
      glazedDripGreen: safeMat('glazed_drip_green', 'qianci_trim', { repeatX: 4, repeatY: 1, roughness: 0.36 }),
      farmland: safeMat('farmland', 'farmland', {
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
      chaoshanWinWarm: chaoshanWinWarmMat,
      chaoshanWinCool: chaoshanWinCoolMat,
      campusFacadeV2: campusV2Mat,
      lantern: lanternMat,
      winGlassLit: winGlassLitMat,
      winGlassDark: winGlassDarkMat,
      nanmenPlaque: nanmenPlaqueMat,
      winFrameGrey: new THREE.MeshStandardMaterial({ color: 0x525a64, roughness: 0.50, metalness: 0.35, vertexColors: false }),
      wroughtIron: new THREE.MeshStandardMaterial({ color: 0x20242a, roughness: 0.46, metalness: 0.62, vertexColors: false }),
      acUnit: new THREE.MeshStandardMaterial({ color: 0xe3e6ea, roughness: 0.54, metalness: 0.22, vertexColors: false }),
      awning: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.08, vertexColors: false }),
      blueTank: new THREE.MeshStandardMaterial({ color: 0x1b6bc2, roughness: 0.36, metalness: 0.14, vertexColors: false }),
      steelTank: new THREE.MeshStandardMaterial({ color: 0xd0d7df, roughness: 0.24, metalness: 0.78, vertexColors: false })
    };

    var geos = {
      box: new THREE.BoxGeometry(1, 1, 1),
      cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 6, 1),
      tankCyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 12, 1),
      lantern: new THREE.IcosahedronGeometry(0.5, 0),
      roof: createUnitPitchedRoofGeometry(THREE, 1.06, 1.12),
      gable: createUnitGablePrismGeometry(THREE),
      qilouBay: createUnitQilouBayGeometry(THREE),
      qilouColumn: createUnitQilouColumnGeometry(THREE),
      openBalustrade: createUnitOpenBalustradeGeometry(THREE),
      pediment: createUnitPedimentGeometry(THREE),
      winFrame: createUnitWindowFrameGeometry(THREE),
      ironBalcony: createUnitIronBalconyGeometry(THREE),
      awning: createUnitAwningGeometry(THREE),
      securityCage: createUnitSecurityCageGeometry(THREE),
      acUnit: createUnitAcCondenserGeometry(THREE),
      tankStand: createUnitTankStandGeometry(THREE),
      fiveElemGable: createUnitFiveElemGableGeometry(THREE)
    };

    var batcher = createInstanceBatcher(THREE);
    var registry = createSpatialRegistry(18);
    var getStreetYaw = createStreetYawLookup(Geo);
    var stats = { d1: 0, d2: 0, d3: 0, d4: 0 };

    buildNanmenStoneArchway(THREE, Geo, Textures, group, colliders, mats);
    buildD1AndD2OldTown(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters, registry, stats, getStreetYaw);
    buildD3TownhouseDistrict(THREE, Geo, Textures, batcher, geos, mats, colliders, registry, stats, getStreetYaw);
    buildD4NewTownAndPeriphery(THREE, Geo, Textures, batcher, geos, mats, colliders, nightEmitters, registry, stats, group);

    var noShadowKeys = new Set([
      'stone_plinth', 'old_lantern', 'old_qianci', 'old_wood_door',
      'd3_tank_blue', 'd3_tank_steel', 'd3_win_glass_lit', 'd3_win_glass_dark',
      'd3_rolling_shutter', 'd1_glazed_drip', 'd2_stone_frame', 'd3_ac_unit'
    ]);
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
