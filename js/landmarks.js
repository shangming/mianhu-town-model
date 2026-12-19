(function (global) {
  'use strict';

  var MianhuApp = (global.MianhuApp = global.MianhuApp || {});

  // ---------------------------------------------------------------------------
  // 通用几何、地形接地与 OBB 碰撞辅助
  // ---------------------------------------------------------------------------
  function sampleFootprintGround(Geo, cx, cz, hw, hd, rotY) {
    var c = Math.cos(rotY || 0);
    var s = Math.sin(rotY || 0);
    var pts = [
      [0, 0],
      [-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd],
      [0, -hd], [0, hd], [-hw, 0], [hw, 0]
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
    return {
      minY: minY,
      maxY: maxY,
      centerY: Geo.getGroundHeight(cx, cz)
    };
  }

  function addLocalObb(colliders, gx, gz, rotY, lx, lz, halfW, halfD, minY, maxY, localRotY) {
    var c = Math.cos(rotY);
    var s = Math.sin(rotY);
    var wx = gx + lx * c + lz * s;
    var wz = gz - lx * s + lz * c;
    colliders.push({
      cx: wx,
      cz: wz,
      halfW: halfW,
      halfD: halfD,
      rotY: rotY + (localRotY || 0),
      minY: minY,
      maxY: maxY
    });
  }

  function computePolygonCentroid(poly) {
    var n = poly.length > 1 && poly[0][0] === poly[poly.length - 1][0] && poly[0][1] === poly[poly.length - 1][1]
      ? poly.length - 1
      : poly.length;
    var area = 0;
    var cx = 0;
    var cz = 0;
    for (var i = 0; i < n; i++) {
      var a = poly[i];
      var b = poly[(i + 1) % n];
      var cross = a[0] * b[1] - b[0] * a[1];
      area += cross;
      cx += (a[0] + b[0]) * cross;
      cz += (a[1] + b[1]) * cross;
    }
    area *= 0.5;
    if (Math.abs(area) < 1e-5) {
      var sx = 0, sz = 0;
      for (var k = 0; k < n; k++) { sx += poly[k][0]; sz += poly[k][1]; }
      return [sx / Math.max(1, n), sz / Math.max(1, n)];
    }
    return [cx / (6 * area), cz / (6 * area)];
  }

  // ---------------------------------------------------------------------------
  // 全局按材质合并批处理器（将地标群总 Draw Call 压缩至 <= 55）
  // ---------------------------------------------------------------------------
  function createMaterialMerger(THREE) {
    var buckets = new Map();
    var matToKey = new Map();
    var keySeq = 0;
    var _normMat = new THREE.Matrix3();
    var _v = new THREE.Vector3();
    var _n = new THREE.Vector3();

    function getBucket(mat) {
      var id = matToKey.get(mat);
      if (id == null) {
        id = keySeq++;
        matToKey.set(mat, id);
      }
      var b = buckets.get(id);
      if (!b) {
        b = {
          material: mat,
          positions: [],
          normals: [],
          uvs: [],
          indices: [],
          castShadow: false,
          receiveShadow: false
        };
        buckets.set(id, b);
      }
      return b;
    }

    function appendMesh(mesh) {
      var geo = mesh.geometry;
      var mat = mesh.material;
      if (!geo || !mat || Array.isArray(mat)) return;

      var posAttr = geo.attributes && geo.attributes.position;
      if (!posAttr || posAttr.count === 0) return;

      if (!geo.attributes.normal) {
        geo.computeVertexNormals();
      }
      var normAttr = geo.attributes.normal;
      var uvAttr = geo.attributes.uv;

      var b = getBucket(mat);
      if (mesh.castShadow) b.castShadow = true;
      if (mesh.receiveShadow) b.receiveShadow = true;

      var baseVert = b.positions.length / 3;
      var mw = mesh.matrixWorld;
      _normMat.getNormalMatrix(mw);

      var count = posAttr.count;
      for (var i = 0; i < count; i++) {
        _v.fromBufferAttribute(posAttr, i).applyMatrix4(mw);
        b.positions.push(_v.x, _v.y, _v.z);

        if (normAttr) {
          _n.fromBufferAttribute(normAttr, i).applyMatrix3(_normMat).normalize();
          b.normals.push(_n.x, _n.y, _n.z);
        } else {
          b.normals.push(0, 1, 0);
        }

        if (uvAttr) {
          b.uvs.push(uvAttr.getX(i), uvAttr.getY(i));
        } else {
          b.uvs.push(0, 0);
        }
      }

      if (geo.index) {
        var idxArr = geo.index.array;
        for (var k = 0; k < idxArr.length; k++) {
          b.indices.push(baseVert + idxArr[k]);
        }
      } else {
        for (var k2 = 0; k2 < count; k2++) {
          b.indices.push(baseVert + k2);
        }
      }
    }

    function absorbGroup(rootGroup, lmGroupForBounds, extraWorldBoxes) {
      rootGroup.updateMatrixWorld(true);
      var invRoot = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();
      var localMat = new THREE.Matrix4();
      var localBox = new THREE.Box3();
      var meshBox = new THREE.Box3();

      rootGroup.traverse(function (obj) {
        if (!obj.isMesh || obj.userData.noMerge) return;
        if (obj.geometry) {
          if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
          localMat.multiplyMatrices(invRoot, obj.matrixWorld);
          meshBox.copy(obj.geometry.boundingBox).applyMatrix4(localMat);
          localBox.union(meshBox);
        }
        appendMesh(obj);
      });

      if (extraWorldBoxes && extraWorldBoxes.length) {
        var corner = new THREE.Vector3();
        for (var eb = 0; eb < extraWorldBoxes.length; eb++) {
          var wb = extraWorldBoxes[eb];
          if (!wb || wb.isEmpty()) continue;
          var xs = [wb.min.x, wb.max.x];
          var ys = [wb.min.y, wb.max.y];
          var zs = [wb.min.z, wb.max.z];
          for (var ix = 0; ix < 2; ix++) {
            for (var iy = 0; iy < 2; iy++) {
              for (var iz = 0; iz < 2; iz++) {
                corner.set(xs[ix], ys[iy], zs[iz]).applyMatrix4(invRoot);
                localBox.expandByPoint(corner);
              }
            }
          }
        }
      }

      if (lmGroupForBounds && !localBox.isEmpty()) {
        var sz = new THREE.Vector3();
        var ctr = new THREE.Vector3();
        localBox.getSize(sz);
        localBox.getCenter(ctr);
        var proxyGeo = new THREE.BoxGeometry(
          Math.max(0.5, sz.x),
          Math.max(0.5, sz.y),
          Math.max(0.5, sz.z)
        );
        var proxy = new THREE.Mesh(proxyGeo, new THREE.MeshBasicMaterial({ visible: false }));
        proxy.position.copy(ctr);
        proxy.visible = false;
        proxy.castShadow = false;
        proxy.receiveShadow = false;
        lmGroupForBounds.add(proxy);
      }
    }

    function flushTo(targetGroup) {
      var idx = 0;
      buckets.forEach(function (b) {
        if (b.indices.length === 0) return;
        if (b.material.vertexColors) {
          b.material.vertexColors = false;
        }
        var geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(b.positions, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.normals, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uvs, 2));
        var vertCount = b.positions.length / 3;
        if (vertCount > 65535) {
          geo.setIndex(new THREE.Uint32BufferAttribute(b.indices, 1));
        } else {
          geo.setIndex(new THREE.Uint16BufferAttribute(b.indices, 1));
        }
        geo.computeBoundingSphere();

        var mesh = new THREE.Mesh(geo, b.material);
        mesh.name = 'landmarks_merged_' + (idx++);
        mesh.castShadow = b.castShadow;
        mesh.receiveShadow = b.receiveShadow;
        targetGroup.add(mesh);
      });
    }

    return {
      absorbGroup: absorbGroup,
      flushTo: flushTo
    };
  }

  // ---------------------------------------------------------------------------
  // 单图集牌匾工厂（4×10 = 40 槽位，512×192 高清槽位，合并为 1 次 Draw Call）
  // ---------------------------------------------------------------------------
  function createPlaqueAtlas(THREE) {
    var COLS = 4;
    var ROWS = 10;
    var SLOT_W = 512;
    var SLOT_H = 192;
    var W = COLS * SLOT_W;
    var H = ROWS * SLOT_H;

    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#1c1814';
    ctx.fillRect(0, 0, W, H);

    var slots = new Map();
    var nextSlot = 0;

    var STYLES = {
      gold_black:   { bg: '#1b1713', fg: '#f4ce56', border: '#daa636', stone: false },
      red_gold:     { bg: '#8d1b17', fg: '#f9db70', border: '#f2ca4c', stone: false },
      stone_carved: { bg: '#bcb5a8', fg: '#26211c', border: '#777064', stone: true },
      stone_gold:   { bg: '#c9bfae', fg: '#443219', border: '#8b7d69', stone: true },
      civic_blue:   { bg: '#1a4776', fg: '#ffffff', border: '#92c3f4', stone: false }
    };

    function drawSlot(slotIdx, text, styleKey) {
      var st = STYLES[styleKey] || STYLES.gold_black;
      var col = slotIdx % COLS;
      var row = Math.floor(slotIdx / COLS);
      var x0 = col * SLOT_W;
      var y0 = row * SLOT_H;

      ctx.fillStyle = st.bg;
      ctx.fillRect(x0, y0, SLOT_W, SLOT_H);

      var grad = ctx.createLinearGradient(x0, y0, x0, y0 + SLOT_H);
      grad.addColorStop(0, 'rgba(255,255,255,0.08)');
      grad.addColorStop(0.25, 'rgba(0,0,0,0)');
      grad.addColorStop(0.75, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.16)');
      ctx.fillStyle = grad;
      ctx.fillRect(x0, y0, SLOT_W, SLOT_H);

      ctx.strokeStyle = 'rgba(0,0,0,0.32)';
      ctx.lineWidth = 8;
      ctx.strokeRect(x0 + 11, y0 + 11, SLOT_W - 22, SLOT_H - 22);

      ctx.strokeStyle = st.border;
      ctx.lineWidth = 7;
      ctx.strokeRect(x0 + 9, y0 + 9, SLOT_W - 18, SLOT_H - 18);
      ctx.lineWidth = 3;
      ctx.strokeRect(x0 + 18, y0 + 18, SLOT_W - 36, SLOT_H - 36);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var len = Math.max(Array.from(text).length, 1);
      var fSize = Math.floor(Math.min(SLOT_H * 0.50, (SLOT_W - 64) / len * 0.94));
      ctx.font = 'bold ' + fSize + 'px "STKaiti", "KaiTi", "Songti SC", "PingFang SC", "Microsoft YaHei", serif';

      var tx = x0 + SLOT_W * 0.5;
      var ty = y0 + SLOT_H * 0.52;
      if (st.stone) {
        ctx.fillStyle = 'rgba(255,252,244,0.34)';
        ctx.fillText(text, tx + 2, ty + 2);
      } else {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.68)';
        ctx.shadowBlur = 4;
        ctx.shadowOffsetX = 2;
        ctx.shadowOffsetY = 3;
        ctx.fillStyle = st.fg;
        ctx.fillText(text, tx, ty);
        ctx.restore();
      }
      ctx.fillStyle = st.fg;
      ctx.fillText(text, tx, ty);
    }

    function getSlot(text, styleKey) {
      var key = text + '|' + (styleKey || 'gold_black');
      if (slots.has(key)) return slots.get(key);
      var maxSlots = COLS * ROWS;
      var idx = nextSlot < maxSlots ? nextSlot++ : maxSlots - 1;
      drawSlot(idx, text, styleKey);
      slots.set(key, idx);
      return idx;
    }

    var specs = [
      ['郭氏大夫第', 'gold_black'],
      ['去天尺五', 'gold_black'],
      ['大夫第', 'red_gold'],
      ['永昌古庙', 'red_gold'],
      ['玄天古庙', 'gold_black'],
      ['云湖庵', 'red_gold'],
      ['天后宫', 'red_gold'],
      ['云湖境庵', 'gold_black'],
      ['永昌门', 'stone_carved'],
      ['流芳亭', 'gold_black'],
      ['兴道书院', 'stone_carved'],
      ['棉湖战役东征军指挥部旧址', 'gold_black'],
      ['三乐堂', 'gold_black'],
      ['东征军纪念碑', 'stone_carved'],
      ['常月亭', 'gold_black'],
      ['洪氏爱祖祠', 'stone_gold'],
      ['爱祖祠', 'red_gold'],
      ['基督教礼拜堂', 'stone_carved'],
      ['花果寺', 'red_gold'],
      ['棉湖镇人民政府', 'civic_blue'],
      ['棉湖中学', 'civic_blue'],
      ['棉湖人民广场', 'civic_blue'],
      ['市民文化中心', 'civic_blue'],
      ['棉湖客运站', 'civic_blue'],
      ['棉湖第二中学', 'civic_blue'],
      ['棉湖华侨医院', 'civic_blue'],
      ['柴港心园', 'stone_carved'],
      ['柴港亭', 'gold_black']
    ];
    for (var i = 0; i < specs.length; i++) {
      getSlot(specs[i][0], specs[i][1]);
    }

    var tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 8;
    tex.needsUpdate = true;

    var mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.45,
      metalness: 0.08,
      vertexColors: false,
      emissive: new THREE.Color(0xffe09c),
      emissiveMap: tex,
      emissiveIntensity: 0.08
    });

    function addPlaque(parent, text, styleKey, w, h, x, y, z, rotY) {
      var idx = getSlot(text, styleKey);
      var col = idx % COLS;
      var row = Math.floor(idx / COLS);
      var padU = 2.5 / W;
      var padV = 2.5 / H;
      var u0 = (col * SLOT_W) / W + padU;
      var u1 = ((col + 1) * SLOT_W) / W - padU;
      var v1 = 1.0 - (row * SLOT_H) / H - padV;
      var v0 = 1.0 - ((row + 1) * SLOT_H) / H + padV;

      var geo = new THREE.BoxGeometry(w, h, 0.16);
      var uv = geo.attributes.uv;
      var norm = geo.attributes.normal;
      for (var vi = 0; vi < uv.count; vi++) {
        var nz = Math.abs(norm.getZ(vi));
        if (nz > 0.5) {
          var su = uv.getX(vi);
          var sv = uv.getY(vi);
          uv.setXY(vi, u0 + su * (u1 - u0), v0 + sv * (v1 - v0));
        } else {
          uv.setXY(vi, u0 + (u1 - u0) * 0.03, v0 + (v1 - v0) * 0.06);
        }
      }
      uv.needsUpdate = true;

      var mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      if (rotY) mesh.rotation.y = rotY;
      parent.add(mesh);
      return mesh;
    }

    return {
      material: mat,
      addPlaque: addPlaque
    };
  }

  // ---------------------------------------------------------------------------
  // 可复用潮汕传统建筑精细构件工厂（均含完整 position/normal/uv）
  // ---------------------------------------------------------------------------

  // 1. 连续绿色/金色琉璃瓦当滴水锯齿檐带 (world-scaled UV 保持不同跨度共享同一材质)
  function createEaveDripRow(THREE, length, dripMat, opts) {
    var o = opts || {};
    var h = o.height || 0.24;
    var depth = o.depth || 0.12;
    var tilt = o.tilt != null ? o.tilt : 0.16;
    var tilePeriod = o.tilePeriod || 1.1;

    var hw = length * 0.5;
    var hd = depth * 0.5;
    var uMax = Math.max(0.5, length / tilePeriod);

    // 梯形断面斜挂瓦当带，正面朝 +Z，略向前倾斜
    var positions = [
      // 前面 (+Z)
      -hw,  h * 0.5,  hd - tilt * 0.3,
       hw,  h * 0.5,  hd - tilt * 0.3,
       hw, -h * 0.5,  hd + tilt * 0.7,
      -hw, -h * 0.5,  hd + tilt * 0.7,
      // 背面 (-Z)
       hw,  h * 0.5, -hd,
      -hw,  h * 0.5, -hd,
      -hw, -h * 0.5, -hd + tilt * 0.4,
       hw, -h * 0.5, -hd + tilt * 0.4,
      // 顶面 (+Y)
      -hw,  h * 0.5, -hd,
       hw,  h * 0.5, -hd,
       hw,  h * 0.5,  hd - tilt * 0.3,
      -hw,  h * 0.5,  hd - tilt * 0.3,
      // 底面 (-Y)
      -hw, -h * 0.5,  hd + tilt * 0.7,
       hw, -h * 0.5,  hd + tilt * 0.7,
       hw, -h * 0.5, -hd + tilt * 0.4,
      -hw, -h * 0.5, -hd + tilt * 0.4
    ];
    var uvs = [
      0, 1, uMax, 1, uMax, 0, 0, 0,
      0, 1, uMax, 1, uMax, 0, 0, 0,
      0, 1, uMax, 1, uMax, 0.55, 0, 0.55,
      0, 0.35, uMax, 0.35, uMax, 0, 0, 0
    ];
    var indices = [
      0, 3, 2, 0, 2, 1,
      4, 7, 6, 4, 6, 5,
      8, 11, 10, 8, 10, 9,
      12, 15, 14, 12, 14, 13
    ];

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    var mesh = new THREE.Mesh(geo, dripMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  // 2. 檐枋下方朱红/蓝底彩绘雀替斗拱 + 檐椽挑头
  function createCarvedBracketRow(THREE, parent, spanW, count, y, z, mats, opts) {
    var o = opts || {};
    var bracketMat = o.bracketMat || mats.redWood;
    var accentMat = o.accentMat || mats.goldAccent;
    var beamMat = o.beamMat || mats.redWood;
    var rafterMat = o.rafterMat || mats.darkWood;
    var withRafters = o.withRafters !== false;
    var withPendants = !!o.withPendants;

    var beam = new THREE.Mesh(new THREE.BoxGeometry(spanW, 0.34, 0.34), beamMat);
    beam.position.set(0, y, z);
    beam.castShadow = true;
    parent.add(beam);

    var n = Math.max(2, count);
    var capGeo = new THREE.BoxGeometry(0.46, 0.16, 0.44);
    var armGeo = new THREE.BoxGeometry(0.76, 0.20, 0.26);
    var wingGeo = new THREE.BoxGeometry(0.32, 0.28, 0.18);
    var pendGeo = new THREE.CylinderGeometry(0.06, 0.12, 0.36, 8);

    for (var i = 0; i < n; i++) {
      var bx = n === 1 ? 0 : -spanW * 0.5 + 0.45 + (i / (n - 1)) * (spanW - 0.9);
      var cap = new THREE.Mesh(capGeo, bracketMat);
      cap.position.set(bx, y + 0.22, z + 0.06);
      parent.add(cap);

      var arm = new THREE.Mesh(armGeo, bracketMat);
      arm.position.set(bx, y + 0.34, z + 0.10);
      parent.add(arm);

      var wing = new THREE.Mesh(wingGeo, accentMat);
      wing.position.set(bx, y - 0.22, z + 0.08);
      parent.add(wing);

      if (withPendants && (i === 0 || i === n - 1)) {
        var pend = new THREE.Mesh(pendGeo, bracketMat);
        pend.position.set(bx, y - 0.32, z + 0.26);
        parent.add(pend);
      }
    }

    if (withRafters) {
      var rStep = 0.68;
      var rCount = Math.max(4, Math.floor((spanW - 0.4) / rStep));
      var rGeo = new THREE.BoxGeometry(0.09, 0.09, 0.52);
      for (var r = 0; r <= rCount; r++) {
        var rx = -spanW * 0.5 + 0.25 + (r / rCount) * (spanW - 0.5);
        var rafter = new THREE.Mesh(rGeo, rafterMat);
        rafter.position.set(rx, y + 0.44, z + 0.22);
        rafter.rotation.x = 0.18;
        parent.add(rafter);
      }
    }
  }

  // 3. 多扇潮式木格扇门（或金色竖拼大门）+ 石门槛与门框
  function createLatticeDoorSet(THREE, width, height, mats, opts) {
    var o = opts || {};
    var g = new THREE.Group();
    var frameMat = o.frameMat || mats.darkWood;
    var leafMat = o.solidGolden ? mats.goldenWood : (o.leafMat || mats.latticeDoor);
    var leaves = o.leaves || (o.solidGolden ? 2 : 4);
    var openCenter = !!o.openCenter;

    // 花岗岩条石门槛与门枕石
    var thresh = new THREE.Mesh(new THREE.BoxGeometry(width + 0.28, 0.22, 0.44), mats.graniteBlock);
    thresh.position.set(0, 0.11, 0);
    thresh.receiveShadow = true;
    g.add(thresh);

    // 门框左右立柱与上横梁
    var jambGeo = new THREE.BoxGeometry(0.16, height, 0.28);
    for (var js = -1; js <= 1; js += 2) {
      var jamb = new THREE.Mesh(jambGeo, frameMat);
      jamb.position.set(js * (width * 0.5 - 0.08), height * 0.5, 0);
      jamb.castShadow = true;
      g.add(jamb);
    }
    var head = new THREE.Mesh(new THREE.BoxGeometry(width, 0.18, 0.30), frameMat);
    head.position.set(0, height - 0.09, 0);
    g.add(head);

    var innerW = width - 0.32;
    var innerH = height - 0.36;
    var leafW = innerW / leaves;
    var leafGeo = new THREE.BoxGeometry(leafW - 0.03, innerH, 0.08);
    var grooveGeo = new THREE.BoxGeometry(0.03, innerH - 0.12, 0.10);

    for (var i = 0; i < leaves; i++) {
      var lx = -innerW * 0.5 + leafW * (i + 0.5);
      var isMid = openCenter && (i === Math.floor(leaves / 2) - 1 || i === Math.floor(leaves / 2));
      var leaf = new THREE.Mesh(leafGeo, leafMat);
      if (isMid) {
        var sideSign = i < leaves / 2 ? -1 : 1;
        leaf.rotation.y = sideSign * 1.15;
        leaf.position.set(lx + sideSign * (-leafW * 0.22), 0.20 + innerH * 0.5, -leafW * 0.38);
      } else {
        leaf.position.set(lx, 0.20 + innerH * 0.5, 0);
      }
      leaf.castShadow = true;
      leaf.receiveShadow = true;
      g.add(leaf);

      if (o.solidGolden) {
        for (var p = -1; p <= 1; p++) {
          var groove = new THREE.Mesh(grooveGeo, mats.darkWood);
          groove.position.set(lx + p * (leafW * 0.28), 0.20 + innerH * 0.5, 0.01);
          g.add(groove);
        }
        var ring = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.018, 6, 12), mats.goldAccent);
        ring.position.set(lx + (i === 0 ? leafW * 0.32 : -leafW * 0.32), 0.20 + innerH * 0.45, 0.06);
        g.add(ring);
      }
    }

    return g;
  }

  // 4. 传统中式窗（支持 square 方石框直棂窗 / pen 三乐堂尖拱“笔形窗” / arched 深凹拱窗）
  function createChineseWindow(THREE, width, height, mats, opts) {
    var o = opts || {};
    var style = o.style || 'square';
    var frameMat = o.frameMat || mats.granite;
    var paneMat = o.paneMat || mats.warmWindow;
    var mullionMat = o.mullionMat || mats.darkWood;
    var g = new THREE.Group();

    if (style === 'pen') {
      // 尖拱“笔形窗”：下矩形 + 上尖拱，对照 xingdao_academy_xkb.jpg
      var rectH = height * 0.68;
      var hw = width * 0.5;
      var fThick = 0.09;

      var outerShape = new THREE.Shape();
      outerShape.moveTo(-hw, 0);
      outerShape.lineTo(hw, 0);
      outerShape.lineTo(hw, rectH);
      outerShape.lineTo(0, height);
      outerShape.lineTo(-hw, rectH);
      outerShape.closePath();

      var innerHole = new THREE.Path();
      innerHole.moveTo(-hw + fThick, fThick);
      innerHole.lineTo(hw - fThick, fThick);
      innerHole.lineTo(hw - fThick, rectH - 0.02);
      innerHole.lineTo(0, height - fThick * 1.3);
      innerHole.lineTo(-hw + fThick, rectH - 0.02);
      innerHole.closePath();
      outerShape.holes.push(innerHole);

      var frameGeo = new THREE.ExtrudeGeometry(outerShape, { depth: 0.14, bevelEnabled: false, steps: 1 });
      frameGeo.translate(0, -height * 0.5, -0.07);
      frameGeo.computeVertexNormals();
      var frame = new THREE.Mesh(frameGeo, mullionMat);
      g.add(frame);

      var glassShape = new THREE.Shape();
      glassShape.moveTo(-hw + fThick, fThick);
      glassShape.lineTo(hw - fThick, fThick);
      glassShape.lineTo(hw - fThick, rectH - 0.02);
      glassShape.lineTo(0, height - fThick * 1.3);
      glassShape.lineTo(-hw + fThick, rectH - 0.02);
      glassShape.closePath();
      var glassGeo = new THREE.ExtrudeGeometry(glassShape, { depth: 0.04, bevelEnabled: false, steps: 1 });
      glassGeo.translate(0, -height * 0.5, -0.04);
      glassGeo.computeVertexNormals();
      var glass = new THREE.Mesh(glassGeo, paneMat);
      g.add(glass);

      var barGeo = new THREE.BoxGeometry(0.04, rectH * 0.92, 0.08);
      for (var m = -1; m <= 1; m++) {
        var bar = new THREE.Mesh(barGeo, mullionMat);
        bar.position.set(m * (width * 0.22), -height * 0.5 + rectH * 0.5, 0);
        g.add(bar);
      }
      var trans = new THREE.Mesh(new THREE.BoxGeometry(width - fThick * 2, 0.05, 0.08), mullionMat);
      trans.position.set(0, -height * 0.5 + rectH, 0);
      g.add(trans);
      return g;
    }

    if (style === 'arched') {
      var r = width * 0.5;
      var springH = Math.max(0.4, height - r);
      var fW = 0.12;
      var aShape = new THREE.Shape();
      aShape.moveTo(-r, 0);
      aShape.lineTo(-r, springH);
      aShape.absarc(0, springH, r, Math.PI, 0, true);
      aShape.lineTo(r, 0);
      aShape.closePath();

      var aHole = new THREE.Path();
      var ir = Math.max(0.15, r - fW);
      aHole.moveTo(-ir, fW);
      aHole.lineTo(-ir, springH);
      aHole.absarc(0, springH, ir, Math.PI, 0, true);
      aHole.lineTo(ir, fW);
      aHole.closePath();
      aShape.holes.push(aHole);

      var aGeo = new THREE.ExtrudeGeometry(aShape, { depth: 0.22, bevelEnabled: false, curveSegments: 12, steps: 1 });
      aGeo.translate(0, -height * 0.5, -0.05);
      aGeo.computeVertexNormals();
      var aFrame = new THREE.Mesh(aGeo, frameMat);
      g.add(aFrame);

      var pShape = new THREE.Shape();
      pShape.moveTo(-ir, fW);
      pShape.lineTo(-ir, springH);
      pShape.absarc(0, springH, ir, Math.PI, 0, true);
      pShape.lineTo(ir, fW);
      pShape.closePath();
      var pGeo = new THREE.ExtrudeGeometry(pShape, { depth: 0.05, bevelEnabled: false, curveSegments: 12, steps: 1 });
      pGeo.translate(0, -height * 0.5, -0.05);
      pGeo.computeVertexNormals();
      var pMesh = new THREE.Mesh(pGeo, paneMat);
      g.add(pMesh);

      var midV = new THREE.Mesh(new THREE.BoxGeometry(0.05, height - fW * 1.5, 0.08), mullionMat);
      midV.position.set(0, -0.04, 0.02);
      g.add(midV);
      var midH = new THREE.Mesh(new THREE.BoxGeometry(ir * 2, 0.05, 0.08), mullionMat);
      midH.position.set(0, -height * 0.5 + springH, 0.02);
      g.add(midH);
      return g;
    }

    // 默认 'square': 花岗岩条石外框 + 深色直棂 + 嵌窗
    var f = 0.11;
    var depth = 0.18;
    var sill = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, f, depth + 0.04), frameMat);
    sill.position.set(0, -height * 0.5 + f * 0.5, 0.02);
    g.add(sill);
    var lintel = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, f, depth + 0.04), frameMat);
    lintel.position.set(0, height * 0.5 - f * 0.5, 0.02);
    g.add(lintel);
    for (var s = -1; s <= 1; s += 2) {
      var sideF = new THREE.Mesh(new THREE.BoxGeometry(f, height - f * 2, depth), frameMat);
      sideF.position.set(s * (width * 0.5 - f * 0.5), 0, 0);
      g.add(sideF);
    }
    var pane = new THREE.Mesh(new THREE.BoxGeometry(width - f * 2, height - f * 2, 0.06), paneMat);
    pane.position.set(0, 0, -0.03);
    g.add(pane);

    var mCount = Math.max(2, Math.round((width - f * 2) / 0.24));
    var mGeo = new THREE.BoxGeometry(0.045, height - f * 2, 0.08);
    for (var mi = 1; mi < mCount; mi++) {
      var mx = -width * 0.5 + f + (mi / mCount) * (width - f * 2);
      var mul = new THREE.Mesh(mGeo, mullionMat);
      mul.position.set(mx, 0, 0.02);
      g.add(mul);
    }
    return g;
  }

  // 5. 真正反曲飞檐翘角多边形中式亭顶（替代所有 ConeGeometry！）
  function createCurvedPavilionRoof(THREE, sides, radius, height, roofMat, dripMat, finialMat, mats, opts) {
    var o = opts || {};
    var eaveLift = o.eaveLift != null ? o.eaveLift : Math.max(0.32, height * 0.24);
    var rotOffset = o.rotOffset != null ? o.rotOffset : Math.PI / sides;
    var segR = o.segR || 7;
    var segU = o.segU || 5;
    var withFinial = o.withFinial !== false;
    var thick = 0.13;

    var g = new THREE.Group();
    var positions = [];
    var uvs = [];
    var indices = [];

    function roofPoint(a0, a1, rFrac, uFrac, yOffset) {
      var uEdge = Math.abs(uFrac * 2 - 1); // 0 面中 -> 1 翼角
      var cx0 = Math.cos(a0);
      var cz0 = Math.sin(a0);
      var cx1 = Math.cos(a1);
      var cz1 = Math.sin(a1);
      var dx = cx0 * (1 - uFrac) + cx1 * uFrac;
      var dz = cz0 * (1 - uFrac) + cz1 * uFrac;
      var flare = 1.0 + 0.075 * Math.pow(uEdge, 2.0) * Math.pow(rFrac, 1.8);
      var px = dx * radius * rFrac * flare;
      var pz = dz * radius * rFrac * flare;
      var concaveY = height * Math.pow(1.0 - rFrac, 1.55);
      var liftY = eaveLift * Math.pow(rFrac, 2.2) * Math.pow(uEdge, 2.1);
      return [px, concaveY + liftY + (yOffset || 0), pz];
    }

    for (var s = 0; s < sides; s++) {
      var a0 = (s / sides) * Math.PI * 2 + rotOffset;
      var a1 = ((s + 1) / sides) * Math.PI * 2 + rotOffset;

      // 顶面瓦坡
      var topBase = positions.length / 3;
      for (var ir = 0; ir <= segR; ir++) {
        var rFrac = ir / segR;
        for (var iu = 0; iu <= segU; iu++) {
          var uFrac = iu / segU;
          var pt = roofPoint(a0, a1, rFrac, uFrac, 0);
          positions.push(pt[0], pt[1], pt[2]);
          uvs.push((uFrac - 0.5) * rFrac * radius * 0.9, rFrac * (height * 0.65));
        }
      }
      var rowW = segU + 1;
      for (var ir2 = 0; ir2 < segR; ir2++) {
        for (var iu2 = 0; iu2 < segU; iu2++) {
          var v0 = topBase + ir2 * rowW + iu2;
          var v1 = v0 + 1;
          var v2 = v0 + rowW;
          var v3 = v2 + 1;
          indices.push(v0, v1, v2, v1, v3, v2);
        }
      }

      // 底面檐板（仰视防透明）
      var botBase = positions.length / 3;
      for (var irb = 0; irb <= segR; irb++) {
        var rFb = irb / segR;
        for (var iub = 0; iub <= segU; iub++) {
          var uFb = iub / segU;
          var ptb = roofPoint(a0, a1, rFb, uFb, -thick);
          positions.push(ptb[0], ptb[1], ptb[2]);
          uvs.push((uFb - 0.5) * rFb * radius * 0.9, rFb * (height * 0.65));
        }
      }
      for (var irb2 = 0; irb2 < segR; irb2++) {
        for (var iub2 = 0; iub2 < segU; iub2++) {
          var b0 = botBase + irb2 * rowW + iub2;
          var b1 = b0 + 1;
          var b2 = b0 + rowW;
          var b3 = b2 + 1;
          indices.push(b0, b2, b1, b1, b2, b3);
        }
      }
    }

    var roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    roofGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    roofGeo.setIndex(indices);
    roofGeo.computeVertexNormals();

    var roofMesh = new THREE.Mesh(roofGeo, roofMat);
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    g.add(roofMesh);

    // 檐口绿色/金色琉璃瓦当滴水带（贴合多边形反曲檐口）
    if (dripMat) {
      var dPos = [];
      var dUvs = [];
      var dIdx = [];
      var dripH = 0.22;
      for (var ds = 0; ds < sides; ds++) {
        var da0 = (ds / sides) * Math.PI * 2 + rotOffset;
        var da1 = ((ds + 1) / sides) * Math.PI * 2 + rotOffset;
        var faceW = 2 * radius * Math.sin(Math.PI / sides);
        var uSpan = Math.max(0.8, faceW / 1.05);
        var dBase = dPos.length / 3;
        for (var du = 0; du <= segU; du++) {
          var uf = du / segU;
          var pTop = roofPoint(da0, da1, 1.0, uf, -0.02);
          var lenXZ = Math.max(0.01, Math.hypot(pTop[0], pTop[2]));
          var ox = pTop[0] / lenXZ * 0.04;
          var oz = pTop[2] / lenXZ * 0.04;
          dPos.push(pTop[0] + ox, pTop[1], pTop[2] + oz);
          dPos.push(pTop[0] + ox * 1.6, pTop[1] - dripH, pTop[2] + oz * 1.6);
          dUvs.push(uf * uSpan, 1, uf * uSpan, 0);
        }
        for (var du2 = 0; du2 < segU; du2++) {
          var k0 = dBase + du2 * 2;
          var k1 = k0 + 1;
          var k2 = k0 + 2;
          var k3 = k0 + 3;
          dIdx.push(k0, k2, k1, k1, k2, k3);
          dIdx.push(k0, k1, k2, k1, k3, k2);
        }
      }
      var dGeo = new THREE.BufferGeometry();
      dGeo.setAttribute('position', new THREE.Float32BufferAttribute(dPos, 3));
      dGeo.setAttribute('uv', new THREE.Float32BufferAttribute(dUvs, 2));
      dGeo.setIndex(dIdx);
      dGeo.computeVertexNormals();
      var dMesh = new THREE.Mesh(dGeo, dripMat);
      dMesh.castShadow = true;
      g.add(dMesh);
    }

    // 放射状角脊 + 翼角起翘脊吻 + 檐下木椽
    var ridgeMat = (mats && mats.qianci) ? mats.qianci : roofMat;
    var rafterMat = (mats && mats.redWood) ? mats.redWood : roofMat;
    for (var rs = 0; rs < sides; rs++) {
      var ra = (rs / sides) * Math.PI * 2 + rotOffset;
      var ribSegs = 4;
      for (var rk = 0; rk < ribSegs; rk++) {
        var r0 = rk / ribSegs;
        var r1 = (rk + 1) / ribSegs;
        var p0 = roofPoint(ra, ra, r0, 0, 0.08);
        var p1 = roofPoint(ra, ra, r1, 0, 0.08);
        var segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
        var segMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, segLen + 0.06), ridgeMat);
        segMesh.position.set((p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5, (p0[2] + p1[2]) * 0.5);
        segMesh.lookAt(p1[0], p1[1], p1[2]);
        segMesh.castShadow = true;
        g.add(segMesh);
      }
      // 翼角翘尖
      var tip = roofPoint(ra, ra, 1.0, 0, 0.16);
      var tipMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 0.24), ridgeMat);
      tipMesh.position.set(tip[0] * 1.02, tip[1] + 0.06, tip[2] * 1.02);
      tipMesh.rotation.y = -ra + Math.PI * 0.5;
      tipMesh.rotation.x = -0.55;
      g.add(tipMesh);

      // 檐下木椽
      var rafLen = radius * 0.52;
      var rafMid = roofPoint(ra + Math.PI / sides, ra + Math.PI / sides, 0.72, 0, -0.18);
      var raf = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, rafLen), rafterMat);
      raf.position.set(rafMid[0], rafMid[1], rafMid[2]);
      raf.rotation.y = -(ra + Math.PI / sides) + Math.PI * 0.5;
      raf.rotation.x = 0.22;
      g.add(raf);
    }

    // 葫芦宝顶
    if (withFinial && finialMat) {
      var finBase = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.44, 0.22, sides), mats ? mats.granite : finialMat);
      finBase.position.y = height + 0.06;
      g.add(finBase);
      var lowerBulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), finialMat);
      lowerBulb.position.y = height + 0.34;
      g.add(lowerBulb);
      var upperBulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), finialMat);
      upperBulb.scale.set(1, 1.35, 1);
      upperBulb.position.y = height + 0.66;
      g.add(upperBulb);
      var spire = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.07, 0.28, 8), finialMat);
      spire.position.y = height + 0.90;
      g.add(spire);
    }

    return g;
  }

  // 6. 精细石狮（莲瓣须弥座 + 蹲伏躯干 + 卷鬃狮头 + 绣球）
  function createSculptedStoneLion(THREE, parent, x, y, z, mats, rotY) {
    var g = new THREE.Group();
    g.position.set(x, y, z);
    if (rotY) g.rotation.y = rotY;

    // 莲瓣须弥座
    var plinthBot = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.28, 1.28), mats.graniteBlock);
    plinthBot.position.y = 0.14;
    plinthBot.castShadow = true;
    plinthBot.receiveShadow = true;
    g.add(plinthBot);

    var waist = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.42, 1.02), mats.stoneRelief);
    waist.position.y = 0.49;
    waist.castShadow = true;
    g.add(waist);

    var lotusCap = new THREE.Mesh(new THREE.BoxGeometry(1.10, 0.22, 1.20), mats.graniteBlock);
    lotusCap.position.y = 0.81;
    lotusCap.castShadow = true;
    g.add(lotusCap);

    // 蹲伏躯干与前足
    var haunch = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), mats.granite);
    haunch.scale.set(0.9, 0.85, 1.15);
    haunch.position.set(0, 1.14, -0.16);
    haunch.castShadow = true;
    g.add(haunch);

    var chest = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.56, 10), mats.granite);
    chest.rotation.x = 0.32;
    chest.position.set(0, 1.36, 0.08);
    chest.castShadow = true;
    g.add(chest);

    for (var fs = -1; fs <= 1; fs += 2) {
      var leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.46, 8), mats.granite);
      leg.position.set(fs * 0.19, 1.15, 0.24);
      g.add(leg);
    }

    // 绣球
    var ball = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), mats.granite);
    ball.position.set(0.16, 1.04, 0.34);
    g.add(ball);

    // 卷鬃狮头与口鼻
    var mane = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 1), mats.granite);
    mane.position.set(0, 1.72, 0.18);
    mane.castShadow = true;
    g.add(mane);

    var snout = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.18), mats.granite);
    snout.position.set(0, 1.68, 0.38);
    g.add(snout);

    for (var es = -1; es <= 1; es += 2) {
      var ear = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), mats.granite);
      ear.position.set(es * 0.19, 1.92, 0.16);
      g.add(ear);
    }

    parent.add(g);
    return g;
  }

  // 7. 镂空竖棂 / 回纹栏杆（替代实心方块栏板！）
  function createBalustradeStrip(THREE, length, height, mats, opts) {
    var o = opts || {};
    var style = o.style || 'wood_lattice';
    var g = new THREE.Group();

    if (style === 'stone_carved') {
      var postMat = o.mat || mats.graniteBlock;
      var railMat = o.railMat || mats.granite;
      var botRail = new THREE.Mesh(new THREE.BoxGeometry(length, 0.14, 0.18), railMat);
      botRail.position.y = 0.07;
      g.add(botRail);
      var topRail = new THREE.Mesh(new THREE.BoxGeometry(length, 0.12, 0.22), railMat);
      topRail.position.y = height - 0.06;
      topRail.castShadow = true;
      g.add(topRail);

      var bStep = 0.34;
      var bCount = Math.max(2, Math.floor((length - 0.3) / bStep));
      var balGeo = new THREE.CylinderGeometry(0.045, 0.055, height - 0.22, 8);
      for (var bi = 1; bi < bCount; bi++) {
        var bx = -length * 0.5 + (bi / bCount) * length;
        var bal = new THREE.Mesh(balGeo, railMat);
        bal.position.set(bx, height * 0.5, 0);
        g.add(bal);
      }

      if (o.withPosts !== false) {
        var pCount = Math.max(2, Math.round(length / 2.2) + 1);
        var pGeo = new THREE.BoxGeometry(0.24, height + 0.18, 0.24);
        var capGeo = new THREE.SphereGeometry(0.11, 8, 6);
        for (var pi = 0; pi < pCount; pi++) {
          var px = -length * 0.5 + (pi / (pCount - 1)) * length;
          var post = new THREE.Mesh(pGeo, postMat);
          post.position.set(px, (height + 0.18) * 0.5, 0);
          post.castShadow = true;
          g.add(post);
          var cap = new THREE.Mesh(capGeo, postMat);
          cap.position.set(px, height + 0.25, 0);
          g.add(cap);
        }
      }
      return g;
    }

    // 'wood_lattice': 潮式朱红竖棂+回纹格心栏杆（对照 guo_mansion_xkb.jpg）
    var wMat = o.mat || mats.redWood;
    var topR = new THREE.Mesh(new THREE.BoxGeometry(length, 0.09, 0.12), wMat);
    topR.position.y = height - 0.045;
    topR.castShadow = true;
    g.add(topR);

    var subR = new THREE.Mesh(new THREE.BoxGeometry(length, 0.06, 0.09), wMat);
    subR.position.y = height - 0.22;
    g.add(subR);

    var botR = new THREE.Mesh(new THREE.BoxGeometry(length, 0.10, 0.12), wMat);
    botR.position.y = 0.05;
    g.add(botR);

    var spStep = 0.17;
    var spCount = Math.max(3, Math.floor(length / spStep));
    var spGeo = new THREE.BoxGeometry(0.042, height - 0.28, 0.045);
    var fretGeo = new THREE.BoxGeometry(0.14, 0.12, 0.045);

    for (var si = 0; si <= spCount; si++) {
      var sx = -length * 0.5 + 0.06 + (si / Math.max(1, spCount)) * (length - 0.12);
      var sp = new THREE.Mesh(spGeo, wMat);
      sp.position.set(sx, (height - 0.14) * 0.5 + 0.04, 0);
      sp.castShadow = true;
      g.add(sp);
    }

    // 隔段回纹格心饰条
    var bayCenters = Math.max(1, Math.round(length / 3.8));
    for (var bk = 0; bk < bayCenters; bk++) {
      var fx = -length * 0.5 + (bk + 0.5) * (length / bayCenters);
      var fret = new THREE.Mesh(fretGeo, wMat);
      fret.position.set(fx, height - 0.13, 0);
      g.add(fret);
    }

    return g;
  }

  // 三足鼎耳青铜大香炉
  function createBronzeBurner(THREE, parent, x, y, z, mats, scale) {
    var sc = scale || 1.0;
    var g = new THREE.Group();
    g.position.set(x, y, z);

    var base = new THREE.Mesh(new THREE.CylinderGeometry(0.95 * sc, 1.18 * sc, 0.45 * sc, 8), mats.graniteBlock);
    base.position.y = 0.225 * sc;
    base.receiveShadow = true;
    g.add(base);

    for (var l = 0; l < 3; l++) {
      var a = (l / 3) * Math.PI * 2 + Math.PI / 6;
      var leg = new THREE.Mesh(new THREE.CylinderGeometry(0.11 * sc, 0.09 * sc, 0.52 * sc, 8), mats.bronze);
      leg.position.set(Math.cos(a) * 0.48 * sc, 0.68 * sc, Math.sin(a) * 0.48 * sc);
      leg.castShadow = true;
      g.add(leg);
    }

    var bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.72 * sc, 0.56 * sc, 0.72 * sc, 12), mats.bronze);
    bowl.position.y = 1.18 * sc;
    bowl.castShadow = true;
    g.add(bowl);

    var rim = new THREE.Mesh(new THREE.TorusGeometry(0.68 * sc, 0.07 * sc, 6, 14), mats.bronze);
    rim.rotation.x = Math.PI * 0.5;
    rim.position.y = 1.54 * sc;
    g.add(rim);

    for (var hs = -1; hs <= 1; hs += 2) {
      var ear = new THREE.Mesh(new THREE.BoxGeometry(0.14 * sc, 0.36 * sc, 0.10 * sc), mats.bronze);
      ear.position.set(hs * 0.74 * sc, 1.56 * sc, 0);
      g.add(ear);
    }

    var ashBed = new THREE.Mesh(new THREE.CylinderGeometry(0.56 * sc, 0.56 * sc, 0.08 * sc, 12), mats.darkWheel);
    ashBed.position.y = 1.53 * sc;
    g.add(ashBed);

    var emberCore = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * sc, 0.22 * sc, 0.04 * sc, 10), mats.lantern);
    emberCore.position.y = 1.57 * sc;
    g.add(emberCore);

    for (var ic = -1; ic <= 1; ic++) {
      var stick = new THREE.Mesh(new THREE.CylinderGeometry(0.018 * sc, 0.018 * sc, 0.32 * sc, 5), mats.goldAccent);
      stick.position.set(ic * 0.08 * sc, 1.72 * sc, (ic === 0 ? 0.05 : -0.04) * sc);
      stick.rotation.z = ic * 0.08;
      g.add(stick);
    }

    parent.add(g);
    return g;
  }

  // 流线尖首乌篷船身
  function createBoatHullGeometry(THREE, width, depth, length) {
    var hw = width * 0.5;
    var hl = length * 0.5;
    var shape = new THREE.Shape();
    shape.moveTo(0, hl);
    shape.quadraticCurveTo(hw * 1.05, hl * 0.45, hw, -hl * 0.4);
    shape.lineTo(hw * 0.65, -hl);
    shape.lineTo(-hw * 0.65, -hl);
    shape.lineTo(-hw, -hl * 0.4);
    shape.quadraticCurveTo(-hw * 1.05, hl * 0.45, 0, hl);
    shape.closePath();

    var geo = new THREE.ExtrudeGeometry(shape, { depth: depth, bevelEnabled: false, curveSegments: 8, steps: 1 });
    geo.rotateX(Math.PI * 0.5);
    geo.translate(0, depth * 0.5, 0);
    geo.computeVertexNormals();
    return geo;
  }

  function addLantern(THREE, parent, x, y, z, lanternMat, scale) {
    var sc = scale || 1.0;
    var body = new THREE.Mesh(new THREE.SphereGeometry(0.28 * sc, 10, 8), lanternMat);
    body.scale.set(1.0, 1.25, 1.0);
    body.position.set(x, y, z);
    parent.add(body);
    return body;
  }

  function createPlinth(THREE, width, depth, minGroundY, topY, mat) {
    var botY = minGroundY - 0.70;
    var h = Math.max(0.6, topY - botY);
    var mesh = new THREE.Mesh(new THREE.BoxGeometry(width, h, depth), mat);
    mesh.position.y = botY + h * 0.5;
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    return mesh;
  }

  function createChaoshanRoofGeometry(THREE, spanX, spanZ, ridgeH, opts) {
    var o = opts || {};
    var overhangX = o.overhangX != null ? o.overhangX : 0.75;
    var overhangZ = o.overhangZ != null ? o.overhangZ : 0.85;
    var sag = o.sag != null ? o.sag : 0.22;
    var swallowLift = o.swallowLift != null ? o.swallowLift : 0.45;

    var halfX = spanX * 0.5 + overhangX;
    var halfZ = spanZ * 0.5 + overhangZ;
    var segX = 10;
    var segZ = 4;

    var positions = [];
    var uvs = [];
    var indices = [];

    function roofSurfaceY(u, vAbs) {
      var ridgeBoost = swallowLift * Math.pow(Math.abs(u), 2.4) * (1.0 - vAbs * 0.45);
      var slopeBase = ridgeH * (1.0 - vAbs);
      var curveSag = -sag * Math.sin(vAbs * Math.PI);
      return slopeBase + curveSag + ridgeBoost;
    }

    function addSlope(sideSign) {
      var baseVert = positions.length / 3;
      for (var ix = 0; ix <= segX; ix++) {
        var u = (ix / segX) * 2 - 1;
        var px = u * halfX;
        for (var iz = 0; iz <= segZ; iz++) {
          var vAbs = iz / segZ;
          var pz = sideSign * vAbs * halfZ;
          var py = roofSurfaceY(u, vAbs);
          positions.push(px, py, pz);
          uvs.push((px + halfX) / 3.0, vAbs * (halfZ / 3.0));
        }
      }
      var rowStride = segZ + 1;
      for (var ix2 = 0; ix2 < segX; ix2++) {
        for (var iz2 = 0; iz2 < segZ; iz2++) {
          var a = baseVert + ix2 * rowStride + iz2;
          var b = a + 1;
          var c = a + rowStride;
          var d = c + 1;
          if (sideSign > 0) indices.push(a, b, c, b, d, c);
          else indices.push(a, c, b, b, c, d);
        }
      }
    }

    addSlope(1);
    addSlope(-1);

    var thick = 0.22;
    for (var side = -1; side <= 1; side += 2) {
      var eBase = positions.length / 3;
      for (var ix3 = 0; ix3 <= segX; ix3++) {
        var u3 = (ix3 / segX) * 2 - 1;
        var px3 = u3 * halfX;
        var py3 = roofSurfaceY(u3, 1.0);
        positions.push(px3, py3, side * halfZ);
        positions.push(px3, py3 - thick, side * halfZ);
        uvs.push(ix3 / segX, 0, ix3 / segX, 0.2);
      }
      for (var ix4 = 0; ix4 < segX; ix4++) {
        var ea = eBase + ix4 * 2;
        var eb = ea + 1;
        var ec = ea + 2;
        var ed = ea + 3;
        if (side > 0) indices.push(ea, eb, ec, eb, ed, ec);
        else indices.push(ea, ec, eb, eb, ec, ed);
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  function createGableFillGeometry(THREE, spanZ, wallTopY, ridgeH) {
    var hz = spanZ * 0.5;
    var shape = new THREE.Shape();
    shape.moveTo(-hz, 0);
    shape.lineTo(hz, 0);
    shape.lineTo(0, ridgeH);
    shape.closePath();

    var geo = new THREE.ExtrudeGeometry(shape, { depth: 0.36, bevelEnabled: false, steps: 1 });
    geo.translate(0, 0, -0.18);
    geo.rotateY(Math.PI * 0.5);
    geo.translate(0, wallTopY, 0);
    geo.computeVertexNormals();
    return geo;
  }

  function buildWuxingGableWall(THREE, spanZ, wallTopY, ridgeH, wallMat, qianciMat) {
    var g = new THREE.Group();
    var hz = spanZ * 0.5 + 0.12;
    var s1 = spanZ * 0.12;
    var s2 = spanZ * 0.31;
    var hMid = ridgeH * 0.68 + 0.45;
    var hLow = ridgeH * 0.32 + 0.35;
    var hTop = ridgeH + 0.65;

    var shape = new THREE.Shape();
    shape.moveTo(-hz, -0.1);
    shape.lineTo(hz, -0.1);
    shape.lineTo(hz, hLow);
    shape.lineTo(s2, hLow);
    shape.lineTo(s2, hMid);
    shape.lineTo(s1, hMid);
    shape.lineTo(s1, hTop);
    shape.lineTo(-s1, hTop);
    shape.lineTo(-s1, hMid);
    shape.lineTo(-s2, hMid);
    shape.lineTo(-s2, hLow);
    shape.lineTo(-hz, hLow);
    shape.closePath();

    var wallGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.42, bevelEnabled: false, steps: 1 });
    wallGeo.translate(0, 0, -0.21);
    wallGeo.rotateY(Math.PI * 0.5);
    wallGeo.translate(0, wallTopY, 0);
    wallGeo.computeVertexNormals();

    var wallMesh = new THREE.Mesh(wallGeo, wallMat);
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    g.add(wallMesh);

    var crest = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.28, Math.min(2.4, spanZ * 0.26)), qianciMat);
    crest.position.set(0, wallTopY + hTop + 0.14, 0);
    g.add(crest);
    return g;
  }

  function buildChaoshanHall(THREE, opts, mats) {
    var width = opts.width || 18;
    var depth = opts.depth || 9;
    var wallH = opts.wallH || 4.8;
    var ridgeH = opts.ridgeH || 2.6;
    var baseY = opts.baseY || 0;
    var openFront = !!opts.openFront;
    var withWuxing = opts.withWuxing !== false;
    var withSwallowtail = opts.withSwallowtail !== false;
    var wallMat = opts.wallMat || mats.whiteWall;
    var frontMat = opts.frontWallMat || wallMat;
    var dripMat = opts.dripMat || mats.dripGreen;
    var overhangX = opts.overhangX != null ? opts.overhangX : 0.55;
    var overhangZ = opts.overhangZ != null ? opts.overhangZ : 0.85;

    var g = new THREE.Group();

    var backWall = new THREE.Mesh(new THREE.BoxGeometry(width, wallH, 0.42), wallMat);
    backWall.position.set(0, baseY + wallH * 0.5, -depth * 0.5 + 0.21);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    g.add(backWall);

    var dadoBack = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, 1.05, 0.48), mats.graniteBlock);
    dadoBack.position.set(0, baseY + 0.525, -depth * 0.5 + 0.21);
    g.add(dadoBack);

    for (var s = -1; s <= 1; s += 2) {
      var sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.42, wallH, depth), wallMat);
      sideWall.position.set(s * (width * 0.5 - 0.21), baseY + wallH * 0.5, 0);
      sideWall.castShadow = true;
      sideWall.receiveShadow = true;
      g.add(sideWall);

      var dadoSide = new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.05, depth + 0.06), mats.graniteBlock);
      dadoSide.position.set(s * (width * 0.5 - 0.21), baseY + 0.525, 0);
      g.add(dadoSide);

      var gableFill = new THREE.Mesh(createGableFillGeometry(THREE, depth, baseY + wallH, ridgeH), wallMat);
      gableFill.position.x = s * (width * 0.5 - 0.21);
      gableFill.castShadow = true;
      g.add(gableFill);

      if (withWuxing) {
        var wx = buildWuxingGableWall(THREE, depth, baseY + wallH, ridgeH, wallMat, mats.qianci);
        wx.position.x = s * (width * 0.5 - 0.16);
        g.add(wx);
      }
    }

    var porchZ = depth * 0.5 - 0.25;
    if (openFront) {
      var colCount = Math.max(4, Math.round(width / 3.6));
      if (colCount % 2 !== 0) colCount++;
      var colGeo = opts.squareCols
        ? new THREE.BoxGeometry(0.34, wallH - 0.3, 0.34)
        : new THREE.CylinderGeometry(0.18, 0.21, wallH - 0.3, 10);
      var colMat = opts.colMat || mats.granite;
      var baseGeo = new THREE.BoxGeometry(0.56, 0.34, 0.56);
      for (var c = 0; c <= colCount; c++) {
        var cx = -width * 0.5 + 0.6 + (c / colCount) * (width - 1.2);
        var pBase = new THREE.Mesh(baseGeo, mats.graniteBlock);
        pBase.position.set(cx, baseY + 0.17, porchZ);
        g.add(pBase);

        var col = new THREE.Mesh(colGeo, colMat);
        col.position.set(cx, baseY + 0.34 + (wallH - 0.3) * 0.5, porchZ);
        col.castShadow = true;
        g.add(col);
      }
      createCarvedBracketRow(THREE, g, width - 0.4, colCount + 1, baseY + wallH - 0.34, porchZ, mats, {
        beamMat: opts.beamMat || mats.redWood,
        bracketMat: opts.bracketMat || mats.redWood,
        accentMat: opts.accentMat || mats.goldAccent,
        withRafters: true
      });
      if (opts.withDoor !== false && width >= 10) {
        var innerDoors = createLatticeDoorSet(THREE, Math.min(4.6, width * 0.32), Math.min(3.5, wallH - 0.8), mats, {
          leaves: 4
        });
        innerDoors.position.set(0, baseY, porchZ - 1.6);
        g.add(innerDoors);
      }
    } else {
      var doorW = Math.min(3.4, width * 0.25);
      var sideW = (width - doorW) * 0.5;
      for (var fs = -1; fs <= 1; fs += 2) {
        var fWall = new THREE.Mesh(new THREE.BoxGeometry(sideW, wallH, 0.4), frontMat);
        fWall.position.set(fs * (doorW * 0.5 + sideW * 0.5), baseY + wallH * 0.5, porchZ);
        fWall.castShadow = true;
        fWall.receiveShadow = true;
        g.add(fWall);

        var dadoF = new THREE.Mesh(new THREE.BoxGeometry(sideW + 0.04, 1.0, 0.46), mats.graniteBlock);
        dadoF.position.set(fs * (doorW * 0.5 + sideW * 0.5), baseY + 0.5, porchZ);
        g.add(dadoF);

        if (opts.withWindows !== false && sideW >= 2.8) {
          var win = createChineseWindow(THREE, 1.15, 1.35, mats, { style: 'square' });
          win.position.set(fs * (doorW * 0.5 + sideW * 0.5), baseY + 2.35, porchZ + 0.14);
          g.add(win);
        }
      }
      var lintelH = Math.max(0.9, wallH - 2.9);
      var fLintel = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.4, lintelH, 0.42), frontMat);
      fLintel.position.set(0, baseY + wallH - lintelH * 0.5, porchZ);
      g.add(fLintel);

      if (opts.withDoor !== false && doorW >= 1.6) {
        var fDoor = createLatticeDoorSet(THREE, doorW, Math.min(2.9, wallH - lintelH), mats, { leaves: 2 });
        fDoor.position.set(0, baseY, porchZ + 0.05);
        g.add(fDoor);
      }

      if (width >= 9) {
        createCarvedBracketRow(THREE, g, width - 0.3, Math.max(4, Math.round(width / 3.8)), baseY + wallH - 0.25, porchZ + 0.15, mats, {
          beamMat: mats.redWood,
          bracketMat: mats.redWood,
          withRafters: true
        });
      }
    }

    var swallowLift = withSwallowtail ? (opts.swallowLift != null ? opts.swallowLift : 0.48) : 0.08;
    var roofGeo = createChaoshanRoofGeometry(THREE, width, depth, ridgeH, {
      overhangX: overhangX,
      overhangZ: overhangZ,
      sag: 0.22,
      swallowLift: swallowLift
    });
    var roofMesh = new THREE.Mesh(roofGeo, mats.greyTile);
    roofMesh.position.y = baseY + wallH;
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    g.add(roofMesh);

    // 檐口琉璃瓦当滴水连续带
    if (opts.withDrip !== false && dripMat) {
      var eaveSpan = width + overhangX * 2;
      var eaveZ = depth * 0.5 + overhangZ;
      var dripF = createEaveDripRow(THREE, eaveSpan, dripMat);
      dripF.position.set(0, baseY + wallH - 0.16, eaveZ);
      g.add(dripF);

      if (opts.dripBothSides) {
        var dripB = createEaveDripRow(THREE, eaveSpan, dripMat);
        dripB.rotation.y = Math.PI;
        dripB.position.set(0, baseY + wallH - 0.16, -eaveZ);
        g.add(dripB);
      }
    }

    var ridgeLen = width + overhangX * 1.4;
    var ridgeBar = new THREE.Mesh(new THREE.BoxGeometry(ridgeLen, 0.34, 0.42), mats.qianci);
    ridgeBar.position.set(0, baseY + wallH + ridgeH + 0.12, 0);
    ridgeBar.castShadow = true;
    g.add(ridgeBar);

    if (withSwallowtail) {
      for (var rs = -1; rs <= 1; rs += 2) {
        var tail = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.32, 0.32), mats.qianci);
        tail.position.set(rs * (ridgeLen * 0.5 + 0.15), baseY + wallH + ridgeH + swallowLift * 0.82, 0);
        tail.rotation.z = rs * 0.55;
        tail.castShadow = true;
        g.add(tail);
      }
    }

    return g;
  }

  function createOvalTrackGeometry(THREE, straightHalfZ, innerR, outerR, segsPerArc) {
    var pts = [];
    for (var i = 0; i <= segsPerArc; i++) {
      pts.push({ cx: 0, cz: straightHalfZ, ang: (i / segsPerArc) * Math.PI });
    }
    for (var j = 0; j <= segsPerArc; j++) {
      pts.push({ cx: 0, cz: -straightHalfZ, ang: Math.PI + (j / segsPerArc) * Math.PI });
    }

    var positions = [];
    var uvs = [];
    var indices = [];
    var cumDist = 0;
    var midR = (innerR + outerR) * 0.5;
    var prevX = null;
    var prevZ = null;

    for (var k = 0; k < pts.length; k++) {
      var p = pts[k];
      var cosA = Math.cos(p.ang);
      var sinA = Math.sin(p.ang);
      var ix = p.cx + cosA * innerR;
      var iz = p.cz + sinA * innerR;
      var ox = p.cx + cosA * outerR;
      var oz = p.cz + sinA * outerR;
      var mx = p.cx + cosA * midR;
      var mz = p.cz + sinA * midR;
      if (prevX !== null) cumDist += Math.hypot(mx - prevX, mz - prevZ);
      prevX = mx;
      prevZ = mz;
      positions.push(ix, 0, iz, ox, 0, oz);
      uvs.push(0, cumDist / 16.0, 1, cumDist / 16.0);
    }

    var p0 = pts[0];
    var ix0 = p0.cx + Math.cos(p0.ang) * innerR;
    var iz0 = p0.cz + Math.sin(p0.ang) * innerR;
    var ox0 = p0.cx + Math.cos(p0.ang) * outerR;
    var oz0 = p0.cz + Math.sin(p0.ang) * outerR;
    cumDist += Math.hypot((ix0 + ox0) * 0.5 - prevX, (iz0 + oz0) * 0.5 - prevZ);
    positions.push(ix0, 0, iz0, ox0, 0, oz0);
    uvs.push(0, cumDist / 16.0, 1, cumDist / 16.0);

    for (var m = 0; m < pts.length; m++) {
      var b = m * 2;
      indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // ---------------------------------------------------------------------------
  // L1: 郭氏大楼（郭氏大夫第）(360, 42), rotY = Math.PI/4
  // 对照 guo_mansion_xkb.jpg：老石板阳埕、泮池石栏、照壁、四进厅堂与二层“去天尺五”琼楼
  // ---------------------------------------------------------------------------
  function buildGuoMansion(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('guo_mansion');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.38;

    group.add(createPlinth(THREE, lm.halfW * 2, lm.halfD * 2, fp.minY, topY, mats.stonePaving));

    // 前阳埕老花岗岩大石板拼缝路面 + 石围栏 + 旗杆夹 + 精细石狮
    var apronCourtyard = new THREE.Mesh(new THREE.BoxGeometry(44, 0.10, 16), mats.graniteBlock);
    apronCourtyard.position.set(0, topY + 0.05, 33.5);
    apronCourtyard.receiveShadow = true;
    group.add(apronCourtyard);

    for (var s = -1; s <= 1; s += 2) {
      var lowWall = createBalustradeStrip(THREE, 16.0, 0.82, mats, { style: 'stone_carved' });
      lowWall.rotation.y = Math.PI * 0.5;
      lowWall.position.set(s * 23.5, topY, 34);
      group.add(lowWall);

      var frontCurb = createBalustradeStrip(THREE, 15.5, 0.82, mats, { style: 'stone_carved' });
      frontCurb.position.set(s * 15.8, topY, 41.7);
      group.add(frontCurb);

      // 花岗岩石旗杆夹（双石夹 + 底座）
      var flagBase = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.38, 1.3), mats.graniteBlock);
      flagBase.position.set(s * 11.2, topY + 0.19, 31.2);
      group.add(flagBase);
      for (var fc = -1; fc <= 1; fc += 2) {
        var clampStone = new THREE.Mesh(new THREE.BoxGeometry(0.26, 2.25, 0.62), mats.graniteBlock);
        clampStone.position.set(s * 11.2 + fc * 0.24, topY + 1.3, 31.2);
        clampStone.castShadow = true;
        group.add(clampStone);
      }
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, s * 11.2, 31.2, 0.65, 0.65, topY, topY + 2.4);

      // 精细雕刻门前石狮
      createSculptedStoneLion(THREE, group, s * 3.1, topY, 27.4, mats, 0);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, s * 3.1, 27.4, 0.65, 0.65, topY, topY + 2.2);
    }

    // 半月泮池（风水半月池 + 弧形花岗岩望柱石栏）
    var pondZ = 31.2;
    var pondR = 5.4;
    var pondShape = new THREE.Shape();
    pondShape.moveTo(-pondR - 0.55, 0);
    pondShape.lineTo(pondR + 0.55, 0);
    pondShape.absarc(0, 0, pondR + 0.55, 0, Math.PI, false);
    pondShape.closePath();

    var innerHole = new THREE.Path();
    innerHole.moveTo(-pondR, 0.55);
    innerHole.lineTo(pondR, 0.55);
    innerHole.absarc(0, 0.55, pondR - 0.55, 0, Math.PI, false);
    innerHole.closePath();
    pondShape.holes.push(innerHole);

    var rimGeo = new THREE.ExtrudeGeometry(pondShape, { depth: 0.48, bevelEnabled: false, steps: 1 });
    rimGeo.rotateX(Math.PI * 0.5);
    var pondRim = new THREE.Mesh(rimGeo, mats.graniteBlock);
    pondRim.position.set(0, topY + 0.48, pondZ);
    pondRim.receiveShadow = true;
    pondRim.castShadow = true;
    group.add(pondRim);

    // 泮池弧形镂空石栏杆
    var pondSegs = 10;
    for (var ps = 0; ps < pondSegs; ps++) {
      var pa0 = (ps / pondSegs) * Math.PI;
      var pa1 = ((ps + 1) / pondSegs) * Math.PI;
      var ax = Math.cos(pa0) * (pondR + 0.25);
      var az = pondZ + Math.sin(pa0) * (pondR + 0.25);
      var bx = Math.cos(pa1) * (pondR + 0.25);
      var bz = pondZ + Math.sin(pa1) * (pondR + 0.25);
      var segW = Math.hypot(bx - ax, bz - az);
      var strip = createBalustradeStrip(THREE, segW, 0.72, mats, { style: 'stone_carved', withPosts: false });
      strip.position.set((ax + bx) * 0.5, topY + 0.48, (az + bz) * 0.5);
      strip.rotation.y = Math.atan2(bx - ax, bz - az) + Math.PI * 0.5;
      group.add(strip);

      var pPost = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.85, 0.22), mats.graniteBlock);
      pPost.position.set(ax, topY + 0.88, az);
      group.add(pPost);
    }

    var waterShape = new THREE.Shape();
    waterShape.moveTo(-pondR + 0.1, 0.35);
    waterShape.lineTo(pondR - 0.1, 0.35);
    waterShape.absarc(0, 0.35, pondR - 0.25, 0, Math.PI, false);
    waterShape.closePath();
    var pondWaterGeo = new THREE.ExtrudeGeometry(waterShape, { depth: 0.22, bevelEnabled: false, steps: 1 });
    pondWaterGeo.rotateX(Math.PI * 0.5);
    var pondWater = new THREE.Mesh(pondWaterGeo, mats.poolWater);
    pondWater.position.set(0, topY + 0.32, pondZ);
    group.add(pondWater);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, pondZ + 2.8, pondR + 0.4, 2.8, topY, topY + 1.0);

    // 前阳埕照壁 (Z = +40.4)
    var screenZ = 40.4;
    var screenWall = new THREE.Mesh(new THREE.BoxGeometry(12.6, 3.6, 0.65), mats.sanhetuWall);
    screenWall.position.set(0, topY + 1.8, screenZ);
    screenWall.castShadow = true;
    screenWall.receiveShadow = true;
    group.add(screenWall);

    var screenBase = new THREE.Mesh(new THREE.BoxGeometry(13.0, 0.78, 0.85), mats.graniteBlock);
    screenBase.position.set(0, topY + 0.39, screenZ);
    group.add(screenBase);

    var screenRoof = new THREE.Mesh(
      createChaoshanRoofGeometry(THREE, 12.6, 0.9, 0.85, { overhangX: 0.35, overhangZ: 0.35, sag: 0.05, swallowLift: 0.24 }),
      mats.greyTile
    );
    screenRoof.position.set(0, topY + 3.6, screenZ);
    screenRoof.castShadow = true;
    group.add(screenRoof);

    var scrDrip = createEaveDripRow(THREE, 13.3, mats.dripGreen);
    scrDrip.position.set(0, topY + 3.44, screenZ + 0.80);
    group.add(scrDrip);

    var screenCrest = new THREE.Mesh(new THREE.BoxGeometry(12.8, 0.22, 0.26), mats.qianci);
    screenCrest.position.set(0, topY + 4.5, screenZ);
    group.add(screenCrest);

    var medFrame = new THREE.Mesh(new THREE.CylinderGeometry(1.22, 1.22, 0.70, 8), mats.graniteBlock);
    medFrame.rotation.x = Math.PI * 0.5;
    medFrame.position.set(0, topY + 2.1, screenZ);
    group.add(medFrame);

    var medDiscGeo = new THREE.CircleGeometry(1.02, 20);
    var medFront = new THREE.Mesh(medDiscGeo, mats.qianci);
    medFront.position.set(0, topY + 2.1, screenZ + 0.365);
    group.add(medFront);
    var medBack = new THREE.Mesh(medDiscGeo, mats.qianci);
    medBack.rotation.y = Math.PI;
    medBack.position.set(0, topY + 2.1, screenZ - 0.365);
    group.add(medBack);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, screenZ, 6.4, 0.5, topY, topY + 4.6);

    // 五落中轴正座：四进三天井
    var wallOpt = { wallMat: mats.whiteWall, frontWallMat: mats.whiteWall, dripMat: mats.dripGold, squareCols: true, colMat: mats.granite };

    var hall1 = buildChaoshanHall(THREE, Object.assign({
      width: 21, depth: 6.8, wallH: 4.5, ridgeH: 2.3, baseY: topY, openFront: false, swallowLift: 0.48
    }, wallOpt), mats);
    hall1.position.z = 22.4;
    group.add(hall1);
    addPlaque(group, '郭氏大夫第', 'gold_black', 3.6, 1.05, 0, topY + 3.45, 26.0);
    addLantern(THREE, group, -2.3, topY + 3.0, 26.05, mats.lantern, 1.05);
    addLantern(THREE, group, 2.3, topY + 3.0, 26.05, mats.lantern, 1.05);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, -6.4, 22.4, 4.1, 3.4, topY, topY + 5.5);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 6.4, 22.4, 4.1, 3.4, topY, topY + 5.5);

    var hall2 = buildChaoshanHall(THREE, Object.assign({
      width: 21, depth: 7.2, wallH: 4.9, ridgeH: 2.5, baseY: topY, openFront: true, swallowLift: 0.52
    }, wallOpt), mats);
    hall2.position.z = 10.4;
    group.add(hall2);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 7.0, 10.5, 0.5, topY, topY + 5.5);

    var hall3 = buildChaoshanHall(THREE, Object.assign({
      width: 21, depth: 8.2, wallH: 5.5, ridgeH: 2.8, baseY: topY, openFront: true, swallowLift: 0.58
    }, wallOpt), mats);
    hall3.position.z = -2.2;
    group.add(hall3);
    addPlaque(group, '大夫第', 'red_gold', 3.0, 0.9, 0, topY + 4.3, 1.75);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -6.1, 10.5, 0.5, topY, topY + 6.0);

    var hall4 = buildChaoshanHall(THREE, Object.assign({
      width: 21, depth: 7.4, wallH: 5.2, ridgeH: 2.6, baseY: topY, openFront: true, swallowLift: 0.54
    }, wallOpt), mats);
    hall4.position.z = -15.2;
    group.add(hall4);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -18.7, 10.5, 0.5, topY, topY + 5.8);

    // 第五落：二层琼楼“去天尺五” (直接对照 guo_mansion_xkb.jpg)
    var qlW = 23.2;
    var qlD = 14.0;
    var qlWallH = 9.4;
    var qlRidgeH = 3.8;
    var qlZ = -32.0;
    var qlFrontZ = qlZ + qlD * 0.5 - 0.25;
    var qlInnerZ = qlZ + qlD * 0.5 - 2.4;

    // 主体白灰贝灰粉墙退后形成 2.2m 深两层挑廊
    var qlBody = new THREE.Mesh(new THREE.BoxGeometry(qlW, qlWallH, qlD - 2.4), mats.whiteWall);
    qlBody.position.set(0, topY + qlWallH * 0.5, qlZ - 1.2);
    qlBody.castShadow = true;
    qlBody.receiveShadow = true;
    group.add(qlBody);

    // 底层花岗岩台阶与勒脚
    var qlPlinth = new THREE.Mesh(new THREE.BoxGeometry(qlW + 0.5, 0.42, qlD + 0.6), mats.graniteBlock);
    qlPlinth.position.set(0, topY + 0.21, qlZ);
    qlPlinth.receiveShadow = true;
    group.add(qlPlinth);

    var qlDado = new THREE.Mesh(new THREE.BoxGeometry(qlW + 0.1, 1.05, qlD - 2.3), mats.graniteBlock);
    qlDado.position.set(0, topY + 0.525, qlZ - 1.2);
    group.add(qlDado);

    // 一层方石柱廊 + 深色木檐枋 + 雀替 + 一层伸出灰瓦檐与黄青琉璃瓦当滴水
    var bayXs = [-10.8, -6.5, -2.2, 2.2, 6.5, 10.8];
    var gColGeo = new THREE.BoxGeometry(0.36, 4.15, 0.36);
    var gBaseGeo = new THREE.BoxGeometry(0.54, 0.34, 0.54);
    for (var bi = 0; bi < bayXs.length; bi++) {
      var bx = bayXs[bi];
      var gBase = new THREE.Mesh(gBaseGeo, mats.graniteBlock);
      gBase.position.set(bx, topY + 0.42 + 0.17, qlFrontZ);
      group.add(gBase);

      var gCol = new THREE.Mesh(gColGeo, mats.granite);
      gCol.position.set(bx, topY + 0.42 + 0.34 + 2.075, qlFrontZ);
      gCol.castShadow = true;
      group.add(gCol);

      // 柱脚盆栽（对照 guo_mansion_xkb.jpg）
      if (bi === 1 || bi === 2 || bi === 3 || bi === 4) {
        var pot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 0.32, 8), mats.terracotta);
        pot.position.set(bx + (bi < 3 ? 0.55 : -0.55), topY + 0.58, qlFrontZ + 0.45);
        group.add(pot);
        var shrub = new THREE.Mesh(new THREE.SphereGeometry(0.34, 8, 6), mats.lawn);
        shrub.position.set(bx + (bi < 3 ? 0.55 : -0.55), topY + 0.96, qlFrontZ + 0.45);
        group.add(shrub);
      }
    }

    createCarvedBracketRow(THREE, group, qlW - 0.6, bayXs.length, topY + 4.45, qlFrontZ, mats, {
      beamMat: mats.darkWood,
      bracketMat: mats.darkWood,
      accentMat: mats.redWood,
      withRafters: true
    });

    // 一层前伸小檐瓦坡 + 黄/青琉璃瓦当滴水
    var lowerSlope = new THREE.Mesh(new THREE.BoxGeometry(qlW + 0.4, 0.18, 2.75), mats.greyTile);
    lowerSlope.position.set(0, topY + 4.82, qlFrontZ - 0.65);
    lowerSlope.rotation.x = 0.24;
    lowerSlope.castShadow = true;
    group.add(lowerSlope);

    var lowerDrip = createEaveDripRow(THREE, qlW + 0.4, mats.dripGold);
    lowerDrip.position.set(0, topY + 4.42, qlFrontZ + 0.72);
    group.add(lowerDrip);

    // 一层后退白墙上的木格扇大门、石框直棂窗、黑底碑刻嵌板
    var qlDoor1 = createLatticeDoorSet(THREE, 3.2, 3.4, mats, { leaves: 4, openCenter: true });
    qlDoor1.position.set(0, topY + 0.42, qlInnerZ + 0.08);
    group.add(qlDoor1);

    for (var ws = -1; ws <= 1; ws += 2) {
      var qWin1 = createChineseWindow(THREE, 1.15, 1.35, mats, { style: 'square' });
      qWin1.position.set(ws * 5.2, topY + 2.65, qlInnerZ + 0.06);
      group.add(qWin1);

      var steleFrame = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.45, 0.12), mats.darkWood);
      steleFrame.position.set(ws * 8.4, topY + 2.05, qlInnerZ + 0.05);
      group.add(steleFrame);
      var steleFace = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.22, 0.14), mats.graniteBlock);
      steleFace.position.set(ws * 8.4, topY + 2.05, qlInnerZ + 0.06);
      group.add(steleFace);

      // 一层檐下红灯笼
      addLantern(THREE, group, ws * 4.35, topY + 3.85, qlFrontZ + 0.25, mats.lantern, 0.95);
      addLantern(THREE, group, ws * 8.65, topY + 3.85, qlFrontZ + 0.25, mats.lantern, 0.95);
    }

    // 二层通长挑廊 + 白色方砖柱 + 朱红木竖棂回纹栏杆 + 红木雀替
    var verandaFloor = new THREE.Mesh(new THREE.BoxGeometry(qlW - 0.2, 0.32, 2.75), mats.darkWood);
    verandaFloor.position.set(0, topY + 5.05, qlFrontZ - 0.95);
    group.add(verandaFloor);

    // 二层正立面镂空朱红栏杆（每跨一段，嵌于白色方砖柱之间）
    for (var rb = 0; rb < bayXs.length - 1; rb++) {
      var xL = bayXs[rb];
      var xR = bayXs[rb + 1];
      var rLen = (xR - xL) - 0.36;
      var railStrip = createBalustradeStrip(THREE, rLen, 1.02, mats, { style: 'wood_lattice' });
      railStrip.position.set((xL + xR) * 0.5, topY + 5.21, qlFrontZ);
      group.add(railStrip);

      // 二层栏杆上方朱红吊灯笼
      addLantern(THREE, group, (xL + xR) * 0.5, topY + 8.35, qlFrontZ + 0.12, mats.lantern, 0.95);
    }

    var uColGeo = new THREE.BoxGeometry(0.36, 4.10, 0.36);
    var uBaseGeo = new THREE.BoxGeometry(0.46, 0.28, 0.46);
    for (var ui = 0; ui < bayXs.length; ui++) {
      var ux = bayXs[ui];
      var uBase = new THREE.Mesh(uBaseGeo, mats.graniteBlock);
      uBase.position.set(ux, topY + 5.21 + 0.14, qlFrontZ);
      group.add(uBase);

      var uCol = new THREE.Mesh(uColGeo, mats.whiteWall);
      uCol.position.set(ux, topY + 5.21 + 0.28 + 2.05, qlFrontZ);
      uCol.castShadow = true;
      group.add(uCol);
    }

    // 二层朱红檐枋与红木雕花雀替
    createCarvedBracketRow(THREE, group, qlW - 0.4, bayXs.length, topY + 9.15, qlFrontZ, mats, {
      beamMat: mats.redWood,
      bracketMat: mats.redWood,
      accentMat: mats.redWood,
      withRafters: true
    });

    // 二层内墙门窗
    var qlDoor2 = createLatticeDoorSet(THREE, 3.0, 3.1, mats, { leaves: 4 });
    qlDoor2.position.set(0, topY + 5.21, qlInnerZ + 0.08);
    group.add(qlDoor2);
    for (var ws2 = -1; ws2 <= 1; ws2 += 2) {
      var qWin2 = createChineseWindow(THREE, 1.35, 1.55, mats, { style: 'square' });
      qWin2.position.set(ws2 * 5.2, topY + 6.95, qlInnerZ + 0.06);
      group.add(qWin2);
    }

    for (var qs = -1; qs <= 1; qs += 2) {
      var qGable = new THREE.Mesh(createGableFillGeometry(THREE, qlD, topY + qlWallH, qlRidgeH), mats.whiteWall);
      qGable.position.x = qs * (qlW * 0.5 - 0.22);
      qGable.castShadow = true;
      group.add(qGable);

      var qWx = buildWuxingGableWall(THREE, qlD, topY + qlWallH, qlRidgeH, mats.whiteWall, mats.qianci);
      qWx.position.x = qs * (qlW * 0.5 - 0.15);
      group.add(qWx);
    }

    var qlRoof = new THREE.Mesh(
      createChaoshanRoofGeometry(THREE, qlW, qlD, qlRidgeH, {
        overhangX: 0.75, overhangZ: 1.1, sag: 0.28, swallowLift: 0.75
      }),
      mats.greyTile
    );
    qlRoof.position.set(0, topY + qlWallH, qlZ);
    qlRoof.castShadow = true;
    qlRoof.receiveShadow = true;
    group.add(qlRoof);

    // 二层屋檐绿/金琉璃瓦当滴水
    var qlDrip = createEaveDripRow(THREE, qlW + 1.5, mats.dripGreen);
    qlDrip.position.set(0, topY + qlWallH - 0.16, qlZ + qlD * 0.5 + 1.1);
    group.add(qlDrip);

    // 重脊五彩嵌瓷与高翘燕尾脊
    var qlRidge = new THREE.Mesh(new THREE.BoxGeometry(qlW + 1.0, 0.45, 0.52), mats.qianci);
    qlRidge.position.set(0, topY + qlWallH + qlRidgeH + 0.16, qlZ);
    qlRidge.castShadow = true;
    group.add(qlRidge);

    var qlSubRidge = new THREE.Mesh(new THREE.BoxGeometry(qlW - 1.2, 0.26, 0.36), mats.qianci);
    qlSubRidge.position.set(0, topY + qlWallH + qlRidgeH + 0.52, qlZ);
    group.add(qlSubRidge);

    for (var qts = -1; qts <= 1; qts += 2) {
      var qTail = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.38, 0.38), mats.qianci);
      qTail.position.set(qts * (qlW * 0.5 + 0.65), topY + qlWallH + qlRidgeH + 0.65, qlZ);
      qTail.rotation.z = qts * 0.58;
      group.add(qTail);
    }

    addPlaque(group, '去天尺五', 'gold_black', 4.6, 1.25, 0, topY + 8.15, qlFrontZ + 0.25);
    addPlaque(group, '去天尺五', 'gold_black', 3.4, 0.95, 0, topY + 3.95, qlInnerZ + 0.20);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, qlZ, qlW * 0.5, qlD * 0.5, topY, topY + 14.0);

    // 两侧双排从厝与四条花巷（加装彩绘巷门框与黄色瓦当滴水）
    var wingCols = [-21.2, -14.8, 14.8, 21.2];
    var wingSegsZ = [20, 7, -6, -19, -32];
    for (var wc = 0; wc < wingCols.length; wc++) {
      var wxPos = wingCols[wc];
      var isOuter = Math.abs(wxPos) > 18;
      var wDepth = isOuter ? 4.4 : 4.8;
      var wWallH = isOuter ? 3.8 : 4.2;

      for (var wz = 0; wz < wingSegsZ.length; wz++) {
        var cz = wingSegsZ[wz];
        var segHall = buildChaoshanHall(THREE, Object.assign({
          width: wDepth,
          depth: 10.2,
          wallH: wWallH,
          ridgeH: 1.6,
          baseY: topY,
          openFront: false,
          withWuxing: true,
          withSwallowtail: false,
          withWindows: true,
          overhangX: 0.35,
          overhangZ: 0.45
        }, wallOpt), mats);
        segHall.position.set(wxPos, 0, cz);
        group.add(segHall);
      }

      if (wxPos > 0) {
        for (var lIdx = 0; lIdx < 2; lIdx++) {
          var laneX = lIdx === 0 ? 11.45 : 18.0;
          for (var sideSign = -1; sideSign <= 1; sideSign += 2) {
            var archBar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.9, 0.45), mats.whiteWall);
            archBar.position.set(sideSign * laneX, topY + 3.45, 25.0);
            group.add(archBar);
            var archPanel = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.56, 0.50), mats.qianci);
            archPanel.position.set(sideSign * laneX, topY + 3.45, 25.02);
            group.add(archPanel);
            var archCap = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.25, 0.75), mats.greyTile);
            archCap.position.set(sideSign * laneX, topY + 3.98, 25.0);
            group.add(archCap);
            var archDrip = createEaveDripRow(THREE, 2.3, mats.dripGold);
            archDrip.position.set(sideSign * laneX, topY + 3.84, 25.38);
            group.add(archDrip);
            addLantern(THREE, group, sideSign * laneX, topY + 2.85, 25.25, mats.lantern, 0.78);
          }
        }
      }

      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, wxPos, -6.0, wDepth * 0.5, 31.0, topY, topY + 5.8);
    }

    var l1 = new THREE.PointLight(0xffb55a, 0, 56, 1.7);
    l1.position.set(0, topY + 6.0, 12.0);
    group.add(l1);
    nightEmitters.lights.push(l1);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L2: 永昌古庙（云湖庵·四联体）(340, 136), rotY = 0.68
  // 四联体潮式硬山庙宇（青石浮雕+木格扇+双层嵌瓷龙凤脊）+ 永昌门 + 反曲飞檐流芳亭
  // ---------------------------------------------------------------------------
  function buildYongchangTemple(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('yongchang_temple');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.35;

    group.add(createPlinth(THREE, lm.halfW * 2, lm.halfD * 2, fp.minY, topY, mats.stonePaving));

    var approachApron = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.45, 19.0), mats.stonePaving);
    approachApron.position.set(0, fp.minY + (topY - fp.minY) * 0.5 - 0.12, 27.5);
    approachApron.receiveShadow = true;
    group.add(approachApron);

    var baySpecs = [
      { x: -15.3, name: '玄天古庙', style: 'gold_black', h: 4.9, r: 2.7 },
      { x: -5.1,  name: '云湖庵',   style: 'red_gold',   h: 5.3, r: 2.9 },
      { x: 5.1,   name: '天后宫',   style: 'red_gold',   h: 5.1, r: 2.8 },
      { x: 15.3,  name: '云湖境庵', style: 'gold_black', h: 4.8, r: 2.6 }
    ];

    for (var b = 0; b < baySpecs.length; b++) {
      var bs = baySpecs[b];
      var bayHall = buildChaoshanHall(THREE, {
        width: 9.6,
        depth: 13.4,
        wallH: bs.h,
        ridgeH: bs.r,
        baseY: topY,
        openFront: false,
        withWuxing: true,
        withSwallowtail: true,
        withWindows: false,
        swallowLift: 0.72,
        overhangX: 0.42,
        overhangZ: 0.85,
        wallMat: mats.sanhetuWall,
        frontWallMat: mats.graniteBlock,
        dripMat: mats.dripGreen
      }, mats);
      bayHall.position.set(bs.x, 0, -7.8);
      group.add(bayHall);

      // 屋脊双层繁复嵌瓷龙凤脊饰
      var subCrest = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.28, 0.36), mats.qianci);
      subCrest.position.set(bs.x, topY + bs.h + bs.r + 0.44, -7.8);
      group.add(subCrest);
      var pearl = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), mats.goldAccent);
      pearl.position.set(bs.x, topY + bs.h + bs.r + 0.74, -7.8);
      group.add(pearl);
      for (var ds = -1; ds <= 1; ds += 2) {
        var dragonHorn = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.42, 0.22), mats.qianci);
        dragonHorn.position.set(bs.x + ds * 1.45, topY + bs.h + bs.r + 0.72, -7.8);
        dragonHorn.rotation.z = -ds * 0.4;
        group.add(dragonHorn);
      }

      // 前壁嵌青石浮雕嵌板 + 朱红雕花石柱与柱础 + 格扇大门
      for (var fs = -1; fs <= 1; fs += 2) {
        var reliefFrame = new THREE.Mesh(new THREE.BoxGeometry(2.65, 2.25, 0.20), mats.graniteBlock);
        reliefFrame.position.set(bs.x + fs * 2.95, topY + 2.35, -1.06);
        group.add(reliefFrame);

        var carvePanel = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.95, 0.24), mats.stoneRelief);
        carvePanel.position.set(bs.x + fs * 2.95, topY + 2.35, -1.04);
        group.add(carvePanel);

        var pBase = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.36, 0.46), mats.graniteBlock);
        pBase.position.set(bs.x + fs * 1.55, topY + 0.18, -0.62);
        group.add(pBase);

        var porchCol = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, bs.h - 0.36, 10), mats.redWood);
        porchCol.position.set(bs.x + fs * 1.55, topY + 0.36 + (bs.h - 0.36) * 0.5, -0.62);
        porchCol.castShadow = true;
        group.add(porchCol);
      }

      addPlaque(group, bs.name, bs.style, 2.8, 0.82, bs.x, topY + bs.h - 0.65, -0.82);
      addLantern(THREE, group, bs.x - 1.35, topY + 3.0, -0.55, mats.lantern, 0.9);
      addLantern(THREE, group, bs.x + 1.35, topY + 3.0, -0.55, mats.lantern, 0.9);
    }

    addPlaque(group, '永昌古庙', 'red_gold', 4.4, 1.15, 0, topY + 6.1, -0.75);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -7.8, 20.5, 6.9, topY, topY + 8.5);

    // 前埕三足鼎耳青铜大香炉 (Z = +4.8)
    createBronzeBurner(THREE, group, 0, topY, 4.8, mats, 1.15);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 4.8, 1.25, 1.25, topY, topY + 2.2);

    // 门前精细雕刻石狮 (Z = +12.2)
    for (var s = -1; s <= 1; s += 2) {
      createSculptedStoneLion(THREE, group, s * 4.2, topY, 12.2, mats, 0);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, s * 4.2, 12.2, 0.65, 0.65, topY, topY + 2.2);
    }

    // 永昌门花岗岩双柱门楼 (Z = +16.0)
    var gateZ = 16.0;
    for (var gs = -1; gs <= 1; gs += 2) {
      var gBase = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.45, 2.15), mats.graniteBlock);
      gBase.position.set(gs * 3.6, topY + 0.225, gateZ);
      group.add(gBase);

      var gPier = new THREE.Mesh(new THREE.BoxGeometry(1.38, 4.25, 1.78), mats.graniteBlock);
      gPier.position.set(gs * 3.6, topY + 2.35, gateZ);
      gPier.castShadow = true;
      group.add(gPier);

      var sideWall = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2.6, 0.6), mats.sanhetuWall);
      sideWall.position.set(gs * 7.4, topY + 1.3, gateZ);
      sideWall.castShadow = true;
      group.add(sideWall);

      var sideCap = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.22, 0.9), mats.greyTile);
      sideCap.position.set(gs * 7.4, topY + 2.68, gateZ);
      group.add(sideCap);

      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, gs * 6.8, gateZ, 3.8, 0.9, topY, topY + 4.4);
    }
    var gateBeam = new THREE.Mesh(new THREE.BoxGeometry(9.2, 1.25, 1.9), mats.graniteBlock);
    gateBeam.position.set(0, topY + 4.5, gateZ);
    gateBeam.castShadow = true;
    group.add(gateBeam);

    var gateRelief = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.55, 1.96), mats.stoneRelief);
    gateRelief.position.set(0, topY + 5.0, gateZ);
    group.add(gateRelief);

    var gateRoof = new THREE.Mesh(
      createChaoshanRoofGeometry(THREE, 9.6, 2.2, 1.65, { overhangX: 0.65, overhangZ: 0.55, sag: 0.14, swallowLift: 0.52 }),
      mats.greyTile
    );
    gateRoof.position.set(0, topY + 5.2, gateZ);
    gateRoof.castShadow = true;
    group.add(gateRoof);

    var gateDripF = createEaveDripRow(THREE, 10.9, mats.dripGreen);
    gateDripF.position.set(0, topY + 5.02, gateZ + 1.65);
    group.add(gateDripF);

    var gateRidge = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.3, 0.36), mats.qianci);
    gateRidge.position.set(0, topY + 6.92, gateZ);
    group.add(gateRidge);

    addPlaque(group, '永昌门', 'stone_carved', 3.0, 0.85, 0, topY + 4.45, gateZ + 1.0);
    addLantern(THREE, group, -2.2, topY + 3.6, gateZ + 1.05, mats.lantern, 1.0);
    addLantern(THREE, group, 2.2, topY + 3.6, gateZ + 1.05, mats.lantern, 1.0);

    // 流芳亭（反曲飞檐六角亭顶 + 花岗岩柱础 + 石坐凳栏杆）
    var lfX = 14.8;
    var lfZ = 10.2;
    var lfBase = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.5, 0.45, 6), mats.graniteBlock);
    lfBase.position.set(lfX, topY + 0.225, lfZ);
    lfBase.receiveShadow = true;
    group.add(lfBase);

    for (var li = 0; li < 6; li++) {
      var la = (li / 6) * Math.PI * 2;
      var lColBase = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.24, 8), mats.graniteBlock);
      lColBase.position.set(lfX + Math.cos(la) * 2.35, topY + 0.45 + 0.12, lfZ + Math.sin(la) * 2.35);
      group.add(lColBase);

      var lCol = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.0, 10), mats.redWood);
      lCol.position.set(lfX + Math.cos(la) * 2.35, topY + 0.45 + 0.24 + 1.5, lfZ + Math.sin(la) * 2.35);
      lCol.castShadow = true;
      group.add(lCol);

      if (li !== 1) {
        var na = ((li + 1) / 6) * Math.PI * 2;
        var ma = (la + na) * 0.5;
        var lBench = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.42, 0.36), mats.graniteBlock);
        lBench.position.set(lfX + Math.cos(ma) * 2.02, topY + 0.66, lfZ + Math.sin(ma) * 2.02);
        lBench.rotation.y = -ma + Math.PI * 0.5;
        group.add(lBench);
      }
    }
    var lfRoof = createCurvedPavilionRoof(THREE, 6, 3.8, 2.25, mats.greyTile, mats.dripGreen, mats.goldAccent, mats, {
      eaveLift: 0.56,
      rotOffset: 0
    });
    lfRoof.position.set(lfX, topY + 3.68, lfZ);
    group.add(lfRoof);

    addPlaque(group, '流芳亭', 'gold_black', 1.8, 0.56, lfX, topY + 3.45, lfZ + 2.35);
    addLantern(THREE, group, lfX, topY + 3.25, lfZ, mats.lantern, 0.9);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, lfX, lfZ, 2.8, 2.8, topY, topY + 6.0);

    var light = new THREE.PointLight(0xffaa44, 0, 44, 1.8);
    light.position.set(0, topY + 4.5, 8.0);
    group.add(light);
    nightEmitters.lights.push(light);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L3: 兴道书院（三乐堂）(446, 28), rotY = 0.68
  // 直接对照 xingdao_academy_xkb.jpg：红砖门楼铁艺木门/窗框 + 六角红砖地坪 + 方石柱倒角础 +
  // 朱红梁枋蓝底彩绘雀替 + 深木格扇折叠门 + 尖拱“笔形窗” + 双匾额
  // ---------------------------------------------------------------------------
  function buildXingdaoAcademy(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('xingdao_academy');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.35;

    group.add(createPlinth(THREE, lm.halfW * 2, lm.halfD * 2, fp.minY, topY, mats.stonePaving));

    // A. 中西合璧红砖白灰三开间真半圆砖拱正门楼 (Z = +17.2)
    var gateZ = 17.2;
    var gateGroup = new THREE.Group();
    gateGroup.position.set(0, topY, gateZ);

    var gw = 16.0;
    var gh = 7.4;
    var gd = 2.8;
    var archShape = new THREE.Shape();
    archShape.moveTo(-gw * 0.5, 0);
    archShape.lineTo(gw * 0.5, 0);
    archShape.lineTo(gw * 0.5, gh);
    archShape.lineTo(-gw * 0.5, gh);
    archShape.closePath();

    var mainHole = new THREE.Path();
    var mr = 1.8;
    var mSpring = 3.2;
    mainHole.moveTo(-mr, 0);
    mainHole.lineTo(-mr, mSpring);
    mainHole.absarc(0, mSpring, mr, Math.PI, 0, true);
    mainHole.lineTo(mr, 0);
    mainHole.closePath();
    archShape.holes.push(mainHole);

    var sideCenters = [-5.0, 5.0];
    var sr = 1.15;
    var sSpring = 2.55;
    for (var si = 0; si < sideCenters.length; si++) {
      var sx = sideCenters[si];
      var sHole = new THREE.Path();
      sHole.moveTo(sx - sr, 0);
      sHole.lineTo(sx - sr, sSpring);
      sHole.absarc(sx, sSpring, sr, Math.PI, 0, true);
      sHole.lineTo(sx + sr, 0);
      sHole.closePath();
      archShape.holes.push(sHole);
    }

    var gateGeo = new THREE.ExtrudeGeometry(archShape, {
      depth: gd,
      bevelEnabled: false,
      curveSegments: 16,
      steps: 1
    });
    gateGeo.translate(0, 0, -gd * 0.5);
    gateGeo.computeVertexNormals();
    var gateBody = new THREE.Mesh(gateGeo, mats.redBrick);
    gateBody.castShadow = true;
    gateBody.receiveShadow = true;
    gateGroup.add(gateBody);

    function makeArchTrim(cx, springY, innerR, outerR) {
      var ring = new THREE.Shape();
      ring.absarc(cx, springY, outerR, 0, Math.PI, false);
      ring.lineTo(cx - innerR, springY);
      ring.absarc(cx, springY, innerR, Math.PI, 0, true);
      ring.closePath();
      var gTrim = new THREE.ExtrudeGeometry(ring, { depth: gd + 0.24, bevelEnabled: false, curveSegments: 16, steps: 1 });
      gTrim.translate(0, 0, -(gd + 0.24) * 0.5);
      gTrim.computeVertexNormals();
      return gTrim;
    }
    var mainTrim = new THREE.Mesh(makeArchTrim(0, mSpring, mr, mr + 0.34), mats.whiteWall);
    mainTrim.castShadow = true;
    gateGroup.add(mainTrim);

    // 主拱洞内敞开的双扇铁艺/木栅格门扇（留出中间通道畅行）
    for (var ds = -1; ds <= 1; ds += 2) {
      var gLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.10, 3.1, 1.35), mats.darkIron);
      gLeaf.position.set(ds * (mr - 0.14), 1.55, -0.55);
      gateGroup.add(gLeaf);
      var gPanel = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.4, 1.25), mats.darkWood);
      gPanel.position.set(ds * (mr - 0.14), 0.72, -0.55);
      gateGroup.add(gPanel);
    }
    // 拱门上部铁艺扇形花格
    var fanBar = new THREE.Mesh(new THREE.BoxGeometry(mr * 1.9, 0.12, 0.14), mats.darkIron);
    fanBar.position.set(0, mSpring, 0);
    gateGroup.add(fanBar);
    for (var fr = -2; fr <= 2; fr++) {
      var spoke = new THREE.Mesh(new THREE.BoxGeometry(0.06, mr * 0.92, 0.08), mats.darkIron);
      spoke.position.set(Math.sin(fr * 0.45) * 0.85, mSpring + Math.cos(fr * 0.45) * 0.85, 0);
      spoke.rotation.z = -fr * 0.45;
      gateGroup.add(spoke);
    }

    // 侧拱窗：白灰花窗线脚 + 深木百叶窗棂 + 花岗岩矮栏
    for (var ti = 0; ti < sideCenters.length; ti++) {
      var scx = sideCenters[ti];
      var sideTrim = new THREE.Mesh(makeArchTrim(scx, sSpring, sr, sr + 0.26), mats.whiteWall);
      sideTrim.castShadow = true;
      gateGroup.add(sideTrim);

      var lowSill = new THREE.Mesh(new THREE.BoxGeometry(sr * 2, 1.05, 0.48), mats.graniteBlock);
      lowSill.position.set(scx, 0.525, 0);
      gateGroup.add(lowSill);

      var archWin = createChineseWindow(THREE, sr * 1.9, 2.55, mats, {
        style: 'arched',
        frameMat: mats.whiteWall,
        paneMat: mats.warmWindow,
        mullionMat: mats.darkWood
      });
      archWin.position.set(scx, 2.35, 0);
      gateGroup.add(archWin);
    }

    var pilasterXs = [-7.7, -2.6, 2.6, 7.7];
    for (var px = 0; px < pilasterXs.length; px++) {
      var pil = new THREE.Mesh(new THREE.BoxGeometry(0.65, gh, gd + 0.28), mats.whiteWall);
      pil.position.set(pilasterXs[px], gh * 0.5, 0);
      gateGroup.add(pil);
      var pilBase = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.65, gd + 0.42), mats.graniteBlock);
      pilBase.position.set(pilasterXs[px], 0.325, 0);
      gateGroup.add(pilBase);
    }
    var cornice = new THREE.Mesh(new THREE.BoxGeometry(gw + 0.8, 0.45, gd + 0.6), mats.whiteWall);
    cornice.position.set(0, gh + 0.22, 0);
    gateGroup.add(cornice);

    var pedShape = new THREE.Shape();
    pedShape.moveTo(-4.4, 0);
    pedShape.lineTo(4.4, 0);
    pedShape.lineTo(3.4, 0.9);
    pedShape.absarc(0, 0.5, 1.8, 0.2, Math.PI - 0.2, false);
    pedShape.lineTo(-3.4, 0.9);
    pedShape.closePath();
    var pedGeo = new THREE.ExtrudeGeometry(pedShape, { depth: 0.75, bevelEnabled: false, curveSegments: 14, steps: 1 });
    pedGeo.translate(0, 0, -0.375);
    pedGeo.computeVertexNormals();
    var pediment = new THREE.Mesh(pedGeo, mats.whiteWall);
    pediment.position.set(0, gh + 0.45, 0.7);
    pediment.castShadow = true;
    gateGroup.add(pediment);

    var pedSeal = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.82, 12), mats.qianci);
    pedSeal.rotation.x = Math.PI * 0.5;
    pedSeal.position.set(0, gh + 1.35, 0.72);
    gateGroup.add(pedSeal);

    addPlaque(gateGroup, '兴道书院', 'stone_carved', 4.2, 1.15, 0, 6.25, gd * 0.5 + 0.16);
    addLantern(THREE, gateGroup, -2.2, 4.4, gd * 0.5 + 0.25, mats.lantern, 0.95);
    addLantern(THREE, gateGroup, 2.2, 4.4, gd * 0.5 + 0.25, mats.lantern, 0.95);
    group.add(gateGroup);

    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, -5.0, gateZ, 3.1, 1.4, topY, topY + gh);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 5.0, gateZ, 3.1, 1.4, topY, topY + gh);

    // 院墙围合
    for (var ws = -1; ws <= 1; ws += 2) {
      var fence = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3.4, 34), mats.sanhetuWall);
      fence.position.set(ws * 16.5, topY + 1.7, 0);
      fence.castShadow = true;
      group.add(fence);
      var fFront = new THREE.Mesh(new THREE.BoxGeometry(8.6, 3.4, 0.5), mats.sanhetuWall);
      fFront.position.set(ws * 12.3, topY + 1.7, gateZ);
      group.add(fFront);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, ws * 16.5, 0, 0.4, 17.0, topY, topY + 3.6);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, ws * 12.3, gateZ, 4.3, 0.4, topY, topY + 3.6);
    }

    // B. 东征军指挥部纪念碑 (X = +8.5, Z = +9.2)
    var stX = 8.5;
    var stZ = 9.2;
    var stBase = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.42, 2.0), mats.graniteBlock);
    stBase.position.set(stX, topY + 0.21, stZ);
    group.add(stBase);
    var stTier = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.38, 1.3), mats.graniteBlock);
    stTier.position.set(stX, topY + 0.61, stZ);
    group.add(stTier);
    var stBody = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.75, 0.42), mats.granite);
    stBody.position.set(stX, topY + 2.15, stZ);
    stBody.castShadow = true;
    group.add(stBody);
    addPlaque(group, '东征军纪念碑', 'stone_carved', 1.5, 0.55, stX, topY + 2.35, stZ + 0.25);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, stX, stZ, 1.4, 1.0, topY, topY + 3.6);

    // C. 院内六角红土砖地坪 + 三乐堂三合院 (直接对照 xingdao_academy_xkb.jpg)
    var hexFloor = new THREE.Mesh(new THREE.BoxGeometry(24.0, 0.14, 30.0), mats.hexBrick);
    hexFloor.position.set(0, topY + 0.07, -1.5);
    hexFloor.receiveShadow = true;
    group.add(hexFloor);

    // 东西厢房：白灰粉墙配尖拱“笔形窗” + 绿瓦当滴水
    for (var xs = -1; xs <= 1; xs += 2) {
      var wing = buildChaoshanHall(THREE, {
        width: 5.0,
        depth: 20.0,
        wallH: 3.9,
        ridgeH: 1.6,
        baseY: topY,
        openFront: false,
        withWuxing: true,
        withSwallowtail: false,
        withWindows: false,
        withDoor: false,
        wallMat: mats.whiteWall,
        dripMat: mats.dripGreen
      }, mats);
      wing.position.set(xs * 13.0, 0, -2.5);
      group.add(wing);

      // 朝向中庭的尖拱“笔形窗”
      for (var pw = -6; pw <= 6; pw += 4) {
        var penWin = createChineseWindow(THREE, 0.85, 1.65, mats, { style: 'pen' });
        penWin.rotation.y = -xs * Math.PI * 0.5;
        penWin.position.set(xs * 10.45, topY + 2.2, -2.5 + pw);
        group.add(penWin);
      }
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, xs * 13.0, -2.5, 2.5, 10.0, topY, topY + 5.6);
    }

    // 前过厅（保留中轴视觉通透，精雕绿瓦当）
    var frontPav = buildChaoshanHall(THREE, {
      width: 20.0,
      depth: 4.8,
      wallH: 4.1,
      ridgeH: 1.9,
      baseY: topY,
      openFront: true,
      withDoor: false,
      swallowLift: 0.42,
      wallMat: mats.whiteWall,
      colMat: mats.granite,
      squareCols: true,
      beamMat: mats.redWood,
      bracketMat: mats.blueBracket,
      dripMat: mats.dripGreen
    }, mats);
    frontPav.position.z = 5.6;
    group.add(frontPav);

    // 三乐堂正厅（对照 xingdao_academy_xkb.jpg 核心实景特写！）
    var slZ = -4.2;
    var slW = 20.5;
    var slD = 7.8;
    var slWallH = 4.9;
    var slRidgeH = 2.6;
    var slPlatformY = topY + 0.36;

    // 花岗岩条石台阶与台基（六角红砖铺面）
    var slPlatform = new THREE.Mesh(new THREE.BoxGeometry(slW, 0.36, slD + 2.2), mats.hexBrick);
    slPlatform.position.set(0, topY + 0.18, slZ + 0.9);
    slPlatform.receiveShadow = true;
    group.add(slPlatform);

    var slStep1 = new THREE.Mesh(new THREE.BoxGeometry(slW - 0.8, 0.18, 0.65), mats.graniteBlock);
    slStep1.position.set(0, topY + 0.09, slZ + slD * 0.5 + 2.25);
    group.add(slStep1);
    var slStep2 = new THREE.Mesh(new THREE.BoxGeometry(slW - 0.4, 0.18, 0.55), mats.graniteBlock);
    slStep2.position.set(0, topY + 0.27, slZ + slD * 0.5 + 1.85);
    group.add(slStep2);

    // 后墙与山墙
    var slBack = new THREE.Mesh(new THREE.BoxGeometry(slW, slWallH, 0.42), mats.whiteWall);
    slBack.position.set(0, slPlatformY + slWallH * 0.5, slZ - slD * 0.5 + 0.21);
    slBack.castShadow = true;
    group.add(slBack);
    for (var sls = -1; sls <= 1; sls += 2) {
      var slSide = new THREE.Mesh(new THREE.BoxGeometry(0.42, slWallH, slD), mats.whiteWall);
      slSide.position.set(sls * (slW * 0.5 - 0.21), slPlatformY + slWallH * 0.5, slZ);
      group.add(slSide);

      var slGable = new THREE.Mesh(createGableFillGeometry(THREE, slD, slPlatformY + slWallH, slRidgeH), mats.whiteWall);
      slGable.position.set(sls * (slW * 0.5 - 0.21), 0, slZ);
      group.add(slGable);

      var slWx = buildWuxingGableWall(THREE, slD, slPlatformY + slWallH, slRidgeH, mats.whiteWall, mats.qianci);
      slWx.position.set(sls * (slW * 0.5 - 0.15), 0, slZ);
      group.add(slWx);
    }

    // 前檐四根方石柱（前排外柱 + 廊中内柱）+ 倒角柱础
    var slColXs = [-4.6, 4.6];
    var slColZs = [slZ + slD * 0.5 + 1.4, slZ + slD * 0.5 - 0.2];
    for (var ci = 0; ci < slColXs.length; ci++) {
      for (var cj = 0; cj < slColZs.length; cj++) {
        var cx = slColXs[ci];
        var cz = slColZs[cj];
        var cBaseBot = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.22, 0.56), mats.graniteBlock);
        cBaseBot.position.set(cx, slPlatformY + 0.11, cz);
        group.add(cBaseBot);
        var cBaseTop = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.14, 4), mats.graniteBlock);
        cBaseTop.rotation.y = Math.PI * 0.25;
        cBaseTop.position.set(cx, slPlatformY + 0.29, cz);
        group.add(cBaseTop);

        var sCol = new THREE.Mesh(new THREE.BoxGeometry(0.32, slWallH - 0.45, 0.32), mats.granite);
        sCol.position.set(cx, slPlatformY + 0.36 + (slWallH - 0.45) * 0.5, cz);
        sCol.castShadow = true;
        group.add(sCol);
      }
    }

    // 朱红梁枋 + 蓝底彩绘雀替斗拱 + 垂莲柱
    createCarvedBracketRow(THREE, group, 11.2, 4, slPlatformY + slWallH - 0.35, slColZs[0], mats, {
      beamMat: mats.redWood,
      bracketMat: mats.blueBracket,
      accentMat: mats.redWood,
      withRafters: true,
      withPendants: true
    });
    // 两侧纵向蓝红梁枋连结前柱与内墙
    for (var bs = -1; bs <= 1; bs += 2) {
      var sideBeam = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 2.2), mats.redWood);
      sideBeam.position.set(bs * 4.6, slPlatformY + slWallH - 0.35, (slColZs[0] + slColZs[1]) * 0.5);
      group.add(sideBeam);
      var blueBrace = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.38, 1.4), mats.blueBracket);
      blueBrace.position.set(bs * 4.6, slPlatformY + slWallH - 0.68, (slColZs[0] + slColZs[1]) * 0.5);
      group.add(blueBrace);
    }

    // 正中六扇深棕木格扇落地门 + 左右四扇格扇门 + 灰白壁配尖拱“笔形窗”
    var doorWallZ = slZ + slD * 0.5 - 1.5;
    var mainDoors = createLatticeDoorSet(THREE, 5.2, 3.8, mats, { leaves: 6, openCenter: true });
    mainDoors.position.set(0, slPlatformY, doorWallZ);
    group.add(mainDoors);

    for (var sds = -1; sds <= 1; sds += 2) {
      var sideWallFill = new THREE.Mesh(new THREE.BoxGeometry(6.8, slWallH, 0.34), mats.whiteWall);
      sideWallFill.position.set(sds * 6.8, slPlatformY + slWallH * 0.5, doorWallZ);
      group.add(sideWallFill);

      var sideDoors = createLatticeDoorSet(THREE, 2.6, 3.5, mats, { leaves: 4 });
      sideDoors.position.set(sds * 5.9, slPlatformY, doorWallZ + 0.08);
      group.add(sideDoors);

      var penW = createChineseWindow(THREE, 0.92, 1.75, mats, { style: 'pen' });
      penW.position.set(sds * 8.6, slPlatformY + 2.3, doorWallZ + 0.14);
      group.add(penW);
    }

    // 三乐堂正屋顶 + 绿琉璃瓦当滴水 + 燕尾脊
    var slRoof = new THREE.Mesh(
      createChaoshanRoofGeometry(THREE, slW, slD + 1.8, slRidgeH, {
        overhangX: 0.65, overhangZ: 1.05, sag: 0.24, swallowLift: 0.65
      }),
      mats.greyTile
    );
    slRoof.position.set(0, slPlatformY + slWallH, slZ + 0.7);
    slRoof.castShadow = true;
    slRoof.receiveShadow = true;
    group.add(slRoof);

    var slDrip = createEaveDripRow(THREE, slW + 1.3, mats.dripGreen);
    slDrip.position.set(0, slPlatformY + slWallH - 0.16, slZ + 0.7 + (slD + 1.8) * 0.5 + 1.05);
    group.add(slDrip);

    var slRidge = new THREE.Mesh(new THREE.BoxGeometry(slW + 1.1, 0.36, 0.44), mats.qianci);
    slRidge.position.set(0, slPlatformY + slWallH + slRidgeH + 0.14, slZ + 0.7);
    group.add(slRidge);
    for (var sts = -1; sts <= 1; sts += 2) {
      var slTail = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.34, 0.34), mats.qianci);
      slTail.position.set(sts * (slW * 0.5 + 0.65), slPlatformY + slWallH + slRidgeH + 0.55, slZ + 0.7);
      slTail.rotation.z = sts * 0.56;
      group.add(slTail);
    }

    // 檐下悬黑底金字“棉湖战役东征军指挥部旧址” + 厅内悬“三乐堂”匾
    addPlaque(group, '棉湖战役东征军指挥部旧址', 'gold_black', 5.4, 1.05, 0, slPlatformY + slWallH - 1.12, slColZs[0] + 0.05);
    addPlaque(group, '三乐堂', 'gold_black', 3.4, 1.0, 0, slPlatformY + 4.1, doorWallZ - 0.8);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -7.2, 10.0, 0.5, topY, topY + 6.0);

    // 后进讲堂
    var rearHall = buildChaoshanHall(THREE, {
      width: 22.0,
      depth: 8.2,
      wallH: 5.3,
      ridgeH: 2.7,
      baseY: topY + 0.25,
      openFront: true,
      swallowLift: 0.62,
      wallMat: mats.whiteWall,
      colMat: mats.granite,
      squareCols: true,
      beamMat: mats.redWood,
      bracketMat: mats.blueBracket,
      dripMat: mats.dripGreen
    }, mats);
    rearHall.position.z = -15.2;
    group.add(rearHall);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -15.2, 11.0, 4.1, topY, topY + 8.5);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L4: 云湖公园湖心岛常月亭 + 环岛石栏 + 石桌凳 + 乌篷小游船
  // 八角重檐反曲飞檐常月亭（完全替代 ConeGeometry！）
  // ---------------------------------------------------------------------------
  function buildYunhuIslandAndPavilion(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('yunhu_bridge');
    var group = new THREE.Group();
    group.name = lm.id;

    var islPoly = Geo.YUNHU.islandPoly;
    var ctr = computePolygonCentroid(islPoly);
    var sx = ctr[0];
    var sz = ctr[1];

    var fpSun = sampleFootprintGround(Geo, sx, sz, 6.2, 6.2, 0);
    var sunTopY = Math.max(fpSun.maxY + 0.14, 1.98);
    var botSunY = fpSun.minY - 0.70;

    // 1. 湖心岛八角重檐常月亭
    var pav = new THREE.Group();
    pav.name = 'changyue_pavilion';
    pav.position.set(sx, 0, sz);

    var plinthH = sunTopY - botSunY;
    var octPlinth = new THREE.Mesh(new THREE.CylinderGeometry(6.0, 6.4, plinthH, 8), mats.graniteBlock);
    octPlinth.position.y = botSunY + plinthH * 0.5;
    octPlinth.receiveShadow = true;
    octPlinth.castShadow = true;
    pav.add(octPlinth);

    var stepDeck = new THREE.Mesh(new THREE.CylinderGeometry(5.1, 5.4, 0.28, 8), mats.graniteBlock);
    stepDeck.position.y = sunTopY + 0.14;
    stepDeck.receiveShadow = true;
    pav.add(stepDeck);

    var deckY = sunTopY + 0.28;
    var colRadius = 4.15;
    var colH = 3.55;
    var colGeo = new THREE.CylinderGeometry(0.16, 0.19, colH - 0.26, 10);
    var colBaseGeo = new THREE.CylinderGeometry(0.24, 0.29, 0.26, 8);
    var seatGeo = new THREE.BoxGeometry(2.6, 0.48, 0.42);
    var backRailGeo = new THREE.BoxGeometry(2.6, 0.08, 0.08);
    var slatGeo = new THREE.BoxGeometry(0.06, 0.48, 0.04);

    for (var i = 0; i < 8; i++) {
      var ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      var cx = Math.cos(ang) * colRadius;
      var cz = Math.sin(ang) * colRadius;

      var cBase = new THREE.Mesh(colBaseGeo, mats.graniteBlock);
      cBase.position.set(cx, deckY + 0.13, cz);
      pav.add(cBase);

      var col = new THREE.Mesh(colGeo, mats.redWood);
      col.position.set(cx, deckY + 0.26 + (colH - 0.26) * 0.5, cz);
      col.castShadow = true;
      pav.add(col);
      addLocalObb(colliders, sx, sz, 0, cx, cz, 0.28, 0.28, deckY, deckY + colH);

      // 美人靠坐凳栏杆（留出北向桥入口通道）
      var nextAng = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
      var midAng = (ang + nextAng) * 0.5;
      if (Math.sin(midAng) > -0.82) {
        var bx = Math.cos(midAng) * (colRadius - 0.16);
        var bz = Math.sin(midAng) * (colRadius - 0.16);
        var byaw = -midAng + Math.PI * 0.5;

        var seat = new THREE.Mesh(seatGeo, mats.redWood);
        seat.position.set(bx, deckY + 0.34, bz);
        seat.rotation.y = byaw;
        pav.add(seat);

        var backRail = new THREE.Mesh(backRailGeo, mats.redWood);
        backRail.position.set(Math.cos(midAng) * (colRadius + 0.04), deckY + 0.92, Math.sin(midAng) * (colRadius + 0.04));
        backRail.rotation.y = byaw;
        pav.add(backRail);

        for (var sl = -1.0; sl <= 1.0; sl += 0.28) {
          var sxOff = Math.cos(byaw) * sl;
          var szOff = -Math.sin(byaw) * sl;
          var slat = new THREE.Mesh(slatGeo, mats.redWood);
          slat.position.set(Math.cos(midAng) * (colRadius + 0.04) + sxOff, deckY + 0.68, Math.sin(midAng) * (colRadius + 0.04) + szOff);
          slat.rotation.y = byaw;
          pav.add(slat);
        }
      }
    }

    // 底层八角反曲飞檐亭顶（含琉璃瓦当、角脊与檐椽）
    var lowerRoof = createCurvedPavilionRoof(THREE, 8, 6.5, 2.25, mats.greyTile, mats.dripGreen, null, mats, {
      eaveLift: 0.72,
      rotOffset: Math.PI / 8,
      withFinial: false
    });
    lowerRoof.position.y = deckY + colH;
    pav.add(lowerRoof);

    // 上层朱红八角鼓座与斗拱窗棂
    var drum = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 3.0, 1.35, 8), mats.redWood);
    drum.position.y = deckY + colH + 1.55;
    drum.rotation.y = Math.PI / 8;
    pav.add(drum);

    // 上层八角反曲飞檐亭顶 + 金色葫芦宝顶
    var upperRoof = createCurvedPavilionRoof(THREE, 8, 4.55, 2.45, mats.greyTile, mats.dripGreen, mats.goldAccent, mats, {
      eaveLift: 0.64,
      rotOffset: Math.PI / 8,
      withFinial: true
    });
    upperRoof.position.y = deckY + colH + 2.15;
    pav.add(upperRoof);

    addPlaque(pav, '常月亭', 'gold_black', 2.2, 0.72, 0, deckY + colH + 0.05, colRadius + 0.28, 0);
    addPlaque(pav, '常月亭', 'gold_black', 2.2, 0.72, colRadius + 0.28, deckY + colH + 0.05, 0, Math.PI * 0.5);

    addLantern(THREE, pav, 0, deckY + colH - 0.35, 0, mats.lantern, 1.25);
    var pavLight = new THREE.PointLight(0xffb454, 0, 38, 1.8);
    pavLight.position.set(0, deckY + colH - 0.5, 0);
    pav.add(pavLight);
    nightEmitters.lights.push(pavLight);
    group.add(pav);

    // 2. 环岛花岗岩镂空石栏（圆顶望柱）
    var nPoly = islPoly.length - 1;
    var postGeo = new THREE.BoxGeometry(0.28, 0.96, 0.28);
    var postBallGeo = new THREE.SphereGeometry(0.13, 8, 6);
    for (var pi = 0; pi < nPoly; pi++) {
      var a = islPoly[pi];
      var b = islPoly[(pi + 1) % nPoly];
      var ax = sx + (a[0] - sx) * 0.84;
      var az = sz + (a[1] - sz) * 0.84;
      var bx = sx + (b[0] - sx) * 0.84;
      var bz = sz + (b[1] - sz) * 0.84;
      var mx = (ax + bx) * 0.5;
      var mz = (az + bz) * 0.5;

      if (mz < 373 || (mx > 351 && mz > 403 && mz < 423)) continue;

      var segLen = Math.hypot(bx - ax, bz - az);
      if (segLen < 1.0) continue;
      var yaw = Math.atan2(bx - ax, bz - az);
      var gyA = Math.max(Geo.getGroundHeight(ax, az), Geo.YUNHU.waterY + 0.45);
      var gyB = Math.max(Geo.getGroundHeight(bx, bz), Geo.YUNHU.waterY + 0.45);
      var gyM = (gyA + gyB) * 0.5;

      var rStrip = createBalustradeStrip(THREE, segLen, 0.78, mats, { style: 'stone_carved', withPosts: false });
      rStrip.position.set(mx, gyM + 0.08, mz);
      rStrip.rotation.y = yaw + Math.PI * 0.5;
      group.add(rStrip);

      var post = new THREE.Mesh(postGeo, mats.graniteBlock);
      post.position.set(ax, gyA + 0.48, az);
      group.add(post);
      var pBall = new THREE.Mesh(postBallGeo, mats.graniteBlock);
      pBall.position.set(ax, gyA + 1.02, az);
      group.add(pBall);
    }

    // 3. 岛南游憩台石桌石凳
    var tblX = sx + 0.5;
    var tblZ = sz + 18.5;
    var tblY = Math.max(Geo.getGroundHeight(tblX, tblZ), 1.65);
    var plazaPad = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.4, 0.4, 16), mats.parkPaving);
    plazaPad.position.set(tblX, tblY - 0.12, tblZ);
    plazaPad.receiveShadow = true;
    group.add(plazaPad);

    var sTable = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.48, 0.78, 12), mats.granite);
    sTable.position.set(tblX, tblY + 0.46, tblZ);
    group.add(sTable);
    for (var st = 0; st < 4; st++) {
      var sa = (st / 4) * Math.PI * 2;
      var stool = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.46, 10), mats.granite);
      stool.position.set(tblX + Math.cos(sa) * 1.25, tblY + 0.31, tblZ + Math.sin(sa) * 1.25);
      group.add(stool);
    }
    addLocalObb(colliders, tblX, tblZ, 0, 0, 0, 1.5, 1.5, tblY, tblY + 1.5);

    // 4. 岛东亲水木码头（加设登岸斜坡木桥、系船立桩与流线乌篷小游船）
    var pierX = sx + 18.0;
    var pierZ = sz + 10.0;
    var pierDeckY = Geo.YUNHU.waterY + 0.42;
    var pierW = 12.0;
    var pierD = 3.6;
    var pierYaw = -0.15;
    var pCos = Math.cos(pierYaw);
    var pSin = Math.sin(pierYaw);

    var pierDeck = new THREE.Mesh(new THREE.BoxGeometry(pierW, 0.24, pierD), mats.darkWood);
    pierDeck.position.set(pierX, pierDeckY, pierZ);
    pierDeck.rotation.y = pierYaw;
    pierDeck.castShadow = true;
    pierDeck.receiveShadow = true;
    group.add(pierDeck);

    // 水下承重桩与伸出甲板的系船立柱
    for (var px = -5.0; px <= 5.0; px += 5.0) {
      for (var pz = -1.45; pz <= 1.45; pz += 2.9) {
        var wxP = pierX + px * pCos + pz * pSin;
        var wzP = pierZ - px * pSin + pz * pCos;
        var piling = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 2.8, 8), mats.darkWood);
        piling.position.set(wxP, pierDeckY - 1.2, wzP);
        group.add(piling);

        if (px >= 0) {
          var bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.78, 8), mats.darkWood);
          bollard.position.set(wxP, pierDeckY + 0.51, wzP);
          bollard.castShadow = true;
          group.add(bollard);
          var bolCap = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), mats.goldAccent);
          bolCap.position.set(wxP, pierDeckY + 0.92, wzP);
          group.add(bolCap);
        }
      }
    }

    // 登岸斜坡引桥：从码头西端平稳衔接至湖心岛岸坡草坪内部
    var rampStartX = pierX - (pierW * 0.5 - 0.2) * pCos;
    var rampStartZ = pierZ + (pierW * 0.5 - 0.2) * pSin;
    var rampEndX = sx + 9.2;
    var rampEndZ = pierZ - 0.8;
    var rampEndY = Math.max(Geo.getGroundHeight(rampEndX, rampEndZ), Geo.YUNHU.waterY + 1.15) + 0.04;
    var rampDx = rampEndX - rampStartX;
    var rampDy = rampEndY - pierDeckY;
    var rampDz = rampEndZ - rampStartZ;
    var rampLen = Math.hypot(rampDx, rampDy, rampDz);
    var rampMesh = new THREE.Mesh(new THREE.BoxGeometry(rampLen + 0.6, 0.22, 3.0), mats.darkWood);
    rampMesh.position.set((rampStartX + rampEndX) * 0.5, (pierDeckY + rampEndY) * 0.5, (rampStartZ + rampEndZ) * 0.5);
    rampMesh.rotation.y = Math.atan2(-(rampEndZ - rampStartZ), rampEndX - rampStartX);
    rampMesh.rotation.z = Math.atan2(rampDy, Math.hypot(rampDx, rampDz));
    rampMesh.castShadow = true;
    rampMesh.receiveShadow = true;
    group.add(rampMesh);

    var rampSupport = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.2, 3.0), mats.graniteBlock);
    rampSupport.position.set(rampEndX, rampEndY - 1.05, rampEndZ);
    group.add(rampSupport);

    var hullGeo = createBoatHullGeometry(THREE, 1.48, 0.44, 4.6);
    var boats = [
      { x: pierX + 7.6, z: pierZ - 2.6, rot: 0.45 },
      { x: pierX + 7.2, z: pierZ + 3.4, rot: -0.35 },
      { x: sx - 16.5, z: sz + 8.0, rot: 1.15 }
    ];
    for (var bi = 0; bi < boats.length; bi++) {
      var bt = boats[bi];
      var bGroup = new THREE.Group();
      bGroup.position.set(bt.x, Geo.YUNHU.waterY + 0.06, bt.z);
      bGroup.rotation.y = bt.rot;

      var hull = new THREE.Mesh(hullGeo, mats.darkWood);
      hull.castShadow = true;
      bGroup.add(hull);

      var canopy = new THREE.Mesh(
        new THREE.CylinderGeometry(0.72, 0.72, 2.15, 10, 1, false, 0, Math.PI),
        mats.darkIron
      );
      canopy.rotation.z = Math.PI * 0.5;
      canopy.rotation.y = Math.PI * 0.5;
      canopy.position.set(0, 0.24, -0.1);
      bGroup.add(canopy);
      group.add(bGroup);
    }

    return group;
  }

  // ---------------------------------------------------------------------------
  // L5: 洪氏爱祖祠 (204, -125), rotY = Math.PI/2 (坐西向东)
  // 严格对照 hong_ancestral_ycwb.jpg：五开间凹肚门楼（明间内凹1.8m+细长花岗岩石柱+石梁托+
  // 金黄色竖拼木板大门+两侧外凸南洋绿白红花砖大框与菱格裙墙+绿琉璃瓦当+三级花岗岩台阶）
  // ---------------------------------------------------------------------------
  function buildHongAncestral(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('hong_ancestral');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.35;

    group.add(createPlinth(THREE, lm.halfW * 2, lm.halfD * 2, fp.minY, topY, mats.stonePaving));

    for (var s = -1; s <= 1; s += 2) {
      var sideFence = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.72, 10), mats.graniteBlock);
      sideFence.position.set(s * 15.6, topY + 0.36, 17.0);
      group.add(sideFence);
    }

    // 五开间凹肚门楼 (基准 Z = +9.2, 宽 28m, 深 7.2m)
    var gateZ = 9.2;
    var gw = 28.0;
    var gd = 7.2;
    var gWallH = 5.25;
    var gRidgeH = 2.4;
    var frontEdgeZ = gateZ + gd * 0.5;     // +12.8
    var recessWallZ = frontEdgeZ - 1.85;   // +10.95 (凹肚门廊退凹 1.85m!)
    var porchDeckY = topY + 0.42;

    // 门前花岗岩三级入口台阶（对照 hong_ancestral_ycwb.jpg）
    var stepSpecs = [
      { w: 28.4, d: 1.5, h: 0.14, y: topY + 0.07, z: frontEdgeZ + 0.72 },
      { w: 28.2, d: 1.0, h: 0.14, y: topY + 0.21, z: frontEdgeZ + 0.42 },
      { w: 28.0, d: 0.55, h: 0.14, y: topY + 0.35, z: frontEdgeZ + 0.15 }
    ];
    for (var st = 0; st < stepSpecs.length; st++) {
      var sp = stepSpecs[st];
      var stepMesh = new THREE.Mesh(new THREE.BoxGeometry(sp.w, sp.h, sp.d), mats.graniteBlock);
      stepMesh.position.set(0, sp.y, sp.z);
      stepMesh.receiveShadow = true;
      group.add(stepMesh);
    }
    var porchApron = new THREE.Mesh(new THREE.BoxGeometry(gw, 0.42, gd), mats.graniteBlock);
    porchApron.position.set(0, topY + 0.21, gateZ);
    porchApron.receiveShadow = true;
    group.add(porchApron);

    // 后墙与山墙（全跨 28m）
    var gBackWall = new THREE.Mesh(new THREE.BoxGeometry(gw, gWallH, 0.42), mats.sanhetuWall);
    gBackWall.position.set(0, porchDeckY + gWallH * 0.5, gateZ - gd * 0.5 + 0.21);
    gBackWall.castShadow = true;
    group.add(gBackWall);

    for (var gs = -1; gs <= 1; gs += 2) {
      var gSide = new THREE.Mesh(new THREE.BoxGeometry(0.42, gWallH, gd), mats.sanhetuWall);
      gSide.position.set(gs * (gw * 0.5 - 0.21), porchDeckY + gWallH * 0.5, gateZ);
      gSide.castShadow = true;
      group.add(gSide);

      var gGable = new THREE.Mesh(createGableFillGeometry(THREE, gd, porchDeckY + gWallH, gRidgeH), mats.sanhetuWall);
      gGable.position.set(gs * (gw * 0.5 - 0.21), 0, gateZ);
      group.add(gGable);

      var gWx = buildWuxingGableWall(THREE, gd, porchDeckY + gWallH, gRidgeH, mats.sanhetuWall, mats.qianci);
      gWx.position.set(gs * (gw * 0.5 - 0.15), 0, gateZ);
      group.add(gWx);
    }

    // 1. 中间三开间凹肚门廊（内凹 1.85m 墙面 + 金黄色竖拼木板大门 + 两侧石雕框）
    var centerSpanW = 11.8;
    var recBack = new THREE.Mesh(new THREE.BoxGeometry(centerSpanW, gWallH, 0.42), mats.sanhetuWall);
    recBack.position.set(0, porchDeckY + gWallH * 0.5, recessWallZ);
    recBack.castShadow = true;
    recBack.receiveShadow = true;
    group.add(recBack);

    // 凹肚两翼内侧回折墙面（连接外凸次间与内凹门廊墙）
    for (var ws = -1; ws <= 1; ws += 2) {
      var cheekWall = new THREE.Mesh(new THREE.BoxGeometry(0.38, gWallH, 1.95), mats.sanhetuWall);
      cheekWall.position.set(ws * (centerSpanW * 0.5), porchDeckY + gWallH * 0.5, (frontEdgeZ + recessWallZ) * 0.5);
      cheekWall.castShadow = true;
      group.add(cheekWall);

      // 凹肚壁面双层石雕框饰
      var upBox = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.45, 0.14), mats.stoneRelief);
      upBox.position.set(ws * 3.8, porchDeckY + 2.75, recessWallZ + 0.18);
      group.add(upBox);
      var lowBox = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.05, 0.14), mats.stoneRelief);
      lowBox.position.set(ws * 3.8, porchDeckY + 1.05, recessWallZ + 0.18);
      group.add(lowBox);
    }

    // 正中金黄色竖拼木板大门 + 石门槛与石门框
    var goldDoors = createLatticeDoorSet(THREE, 2.75, 3.35, mats, {
      solidGolden: true,
      leaves: 2,
      frameMat: mats.graniteBlock
    });
    goldDoors.position.set(0, porchDeckY, recessWallZ + 0.24);
    group.add(goldDoors);

    // 门廊前两根细长花岗岩石柱 + 雕花柱础 + 镂雕石梁托 + 上方门额匾“洪氏爱祖祠” + 双红灯笼
    for (var ps = -1; ps <= 1; ps += 2) {
      var colX = ps * 3.05;
      var pBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, 0.36, 8), mats.graniteBlock);
      pBase.position.set(colX, porchDeckY + 0.18, frontEdgeZ - 0.15);
      group.add(pBase);

      var pCol = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 3.65, 10), mats.granite);
      pCol.position.set(colX, porchDeckY + 0.36 + 1.825, frontEdgeZ - 0.15);
      pCol.castShadow = true;
      group.add(pCol);

      // 镂雕石梁托（斗拱雀替）
      var corbel = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.48, 0.56), mats.graniteBlock);
      corbel.position.set(colX, porchDeckY + 4.05, frontEdgeZ - 0.15);
      group.add(corbel);
      var corbelWing = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.28, 0.34), mats.stoneRelief);
      corbelWing.position.set(colX, porchDeckY + 4.22, frontEdgeZ - 0.12);
      group.add(corbelWing);
    }

    // 门廊上方横额梁与“洪氏爱祖祠”石雕匾额 + 两侧悬大红灯笼（留足屋檐下方净空，严防被滴水瓦遮挡）
    var porchFrieze = new THREE.Mesh(new THREE.BoxGeometry(centerSpanW, 0.96, 0.46), mats.sanhetuWall);
    porchFrieze.position.set(0, porchDeckY + 4.22, frontEdgeZ - 0.16);
    group.add(porchFrieze);

    addPlaque(group, '洪氏爱祖祠', 'stone_gold', 3.5, 0.74, 0, porchDeckY + 4.04, frontEdgeZ + 0.08);
    addLantern(THREE, group, -2.25, porchDeckY + 3.35, frontEdgeZ - 0.55, mats.lantern, 1.15);
    addLantern(THREE, group, 2.25, porchDeckY + 3.35, frontEdgeZ - 0.55, mats.lantern, 1.15);

    // 2. 左右外凸次间：大片绿白红南洋花砖框 + 下部菱格花砖裙墙 + 盆栽
    var wingBayW = (gw - centerSpanW) * 0.5; // 8.1m
    for (var wb = -1; wb <= 1; wb += 2) {
      var bx = wb * (centerSpanW * 0.5 + wingBayW * 0.5);
      var frontWingWall = new THREE.Mesh(new THREE.BoxGeometry(wingBayW, gWallH, 0.44), mats.sanhetuWall);
      frontWingWall.position.set(bx, porchDeckY + gWallH * 0.5, frontEdgeZ - 0.22);
      frontWingWall.castShadow = true;
      frontWingWall.receiveShadow = true;
      group.add(frontWingWall);

      // 上部灰塑壁饰挑檐带
      var topFrieze = new THREE.Mesh(new THREE.BoxGeometry(wingBayW - 0.6, 0.66, 0.16), mats.stoneRelief);
      topFrieze.position.set(bx, porchDeckY + 4.46, frontEdgeZ + 0.02);
      group.add(topFrieze);

      // 大片绿白红南洋花砖墙框 (5.6m × 2.15m)
      var tileOuter = new THREE.Mesh(new THREE.BoxGeometry(5.85, 2.40, 0.12), mats.graniteBlock);
      tileOuter.position.set(bx, porchDeckY + 2.66, frontEdgeZ + 0.02);
      group.add(tileOuter);
      var tilePanel = new THREE.Mesh(new THREE.BoxGeometry(5.45, 2.08, 0.16), mats.floralTile);
      tilePanel.position.set(bx, porchDeckY + 2.66, frontEdgeZ + 0.04);
      group.add(tilePanel);

      // 下部三联米黄菱格花砖裙墙
      for (var dIdx = -1; dIdx <= 1; dIdx++) {
        var dadoBox = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.85, 0.14), mats.nanyangDado);
        dadoBox.position.set(bx + dIdx * 1.85, porchDeckY + 0.72, frontEdgeZ + 0.03);
        group.add(dadoBox);
      }

      // 两侧门前盆栽
      var bPot = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.24, 0.42, 8), mats.terracotta);
      bPot.position.set(wb * 12.6, topY + 0.21, frontEdgeZ + 1.45);
      group.add(bPot);
      var bLeaf = new THREE.Mesh(new THREE.SphereGeometry(0.52, 8, 6), mats.lawn);
      bLeaf.position.set(wb * 12.6, topY + 0.76, frontEdgeZ + 1.45);
      group.add(bLeaf);
    }

    // 3. 门楼凹曲灰瓦坡屋顶 + 绿琉璃瓦当滴水 + 五彩嵌瓷燕尾脊
    var gateRoof = new THREE.Mesh(
      createChaoshanRoofGeometry(THREE, gw, gd, gRidgeH, {
        overhangX: 0.65, overhangZ: 0.95, sag: 0.26, swallowLift: 0.62
      }),
      mats.greyTile
    );
    gateRoof.position.set(0, porchDeckY + gWallH, gateZ);
    gateRoof.castShadow = true;
    gateRoof.receiveShadow = true;
    group.add(gateRoof);

    var gDrip = createEaveDripRow(THREE, gw + 1.3, mats.dripGreen);
    gDrip.position.set(0, porchDeckY + gWallH - 0.16, gateZ + gd * 0.5 + 0.95);
    group.add(gDrip);

    var gRidge = new THREE.Mesh(new THREE.BoxGeometry(gw + 0.9, 0.36, 0.44), mats.qianci);
    gRidge.position.set(0, porchDeckY + gWallH + gRidgeH + 0.12, gateZ);
    group.add(gRidge);
    for (var ts = -1; ts <= 1; ts += 2) {
      var gTail = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.32, 0.34), mats.qianci);
      gTail.position.set(ts * (gw * 0.5 + 0.55), porchDeckY + gWallH + gRidgeH + 0.52, gateZ);
      gTail.rotation.z = ts * 0.55;
      group.add(gTail);
    }

    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, -7.8, gateZ, 6.2, 3.6, topY, topY + 6.5);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 7.8, gateZ, 6.2, 3.6, topY, topY + 6.5);

    // 东西廊庑
    for (var cs = -1; cs <= 1; cs += 2) {
      var corridor = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.9, 12.0), mats.sanhetuWall);
      corridor.position.set(cs * 12.2, topY + 1.95, -0.5);
      corridor.castShadow = true;
      group.add(corridor);
      var cRoof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.35, 12.2), mats.greyTile);
      cRoof.position.set(cs * 12.2, topY + 4.05, -0.5);
      group.add(cRoof);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, cs * 12.2, -0.5, 1.8, 6.0, topY, topY + 4.6);
    }

    // 后座五开间祖堂（硬山顶 + 金漆梁架 + 绿瓦当）
    var rearHall = buildChaoshanHall(THREE, {
      width: 28,
      depth: 11.0,
      wallH: 5.4,
      ridgeH: 2.9,
      baseY: topY + 0.25,
      openFront: true,
      swallowLift: 0.62,
      wallMat: mats.sanhetuWall,
      beamMat: mats.goldAccent,
      bracketMat: mats.goldAccent,
      dripMat: mats.dripGreen
    }, mats);
    rearHall.position.z = -11.5;
    group.add(rearHall);
    addPlaque(group, '爱祖祠', 'red_gold', 2.8, 0.85, 0, topY + 4.5, -6.2);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -11.5, 14.0, 5.5, topY, topY + 9.0);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L6: 棉湖基督教会礼拜堂 & 花果寺 (201, -372), rotY = +0.27
  // 礼拜堂（砖砌壁柱+深凹拱券窗框+彩色格窗+山墙锯齿砖檐+百叶钟窗+立体十字架）+ 花果寺
  // ---------------------------------------------------------------------------
  function buildChapelAndHuaguo(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('chapel_huaguo');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.30;

    group.add(createPlinth(THREE, lm.halfW * 2, lm.halfD * 2, fp.minY, topY, mats.stonePaving));

    // A. 东侧：棉湖基督教会礼拜堂 (X = +8.8)
    var cx = 8.8;
    var cw = 13.0;
    var cd = 14.8;
    var cWallH = 6.0;
    var cRidgeH = 3.1;

    var chapelGroup = new THREE.Group();
    chapelGroup.position.set(cx, 0, -0.4);

    var chapelBody = new THREE.Mesh(new THREE.BoxGeometry(cw, cWallH, cd), mats.whiteWall);
    chapelBody.position.y = topY + cWallH * 0.5;
    chapelBody.castShadow = true;
    chapelBody.receiveShadow = true;
    chapelGroup.add(chapelBody);

    var brickPlinth = new THREE.Mesh(new THREE.BoxGeometry(cw + 0.25, 1.35, cd + 0.25), mats.greyBrick);
    brickPlinth.position.y = topY + 0.675;
    chapelGroup.add(brickPlinth);

    // 外凸青砖壁柱（转角 + 侧墙中分柱）
    for (var px = -1; px <= 1; px += 2) {
      for (var pz = -1; pz <= 1; pz++) {
        var pilaster = new THREE.Mesh(new THREE.BoxGeometry(0.68, cWallH, 0.68), mats.greyBrick);
        pilaster.position.set(px * (cw * 0.5 - 0.05), topY + cWallH * 0.5, pz * (cd * 0.5 - 0.1));
        pilaster.castShadow = true;
        chapelGroup.add(pilaster);
      }
      var frontPil = new THREE.Mesh(new THREE.BoxGeometry(0.55, cWallH, 0.36), mats.greyBrick);
      frontPil.position.set(px * 2.2, topY + cWallH * 0.5, cd * 0.5 + 0.05);
      chapelGroup.add(frontPil);
    }

    var gableShape = new THREE.Shape();
    gableShape.moveTo(-cw * 0.5, 0);
    gableShape.lineTo(cw * 0.5, 0);
    gableShape.lineTo(0, cRidgeH);
    gableShape.closePath();
    var gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: cd, bevelEnabled: false, steps: 1 });
    gableGeo.translate(0, topY + cWallH, -cd * 0.5);
    gableGeo.computeVertexNormals();
    var chapelGable = new THREE.Mesh(gableGeo, mats.whiteWall);
    chapelGable.castShadow = true;
    chapelGroup.add(chapelGable);

    var slopeLen = Math.hypot(cw * 0.5 + 0.6, cRidgeH);
    var slopeAng = Math.atan2(cRidgeH, cw * 0.5 + 0.6);
    for (var rs = -1; rs <= 1; rs += 2) {
      var roofSlope = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.22, cd + 0.8), mats.greyTile);
      roofSlope.position.set(rs * (cw * 0.25 + 0.15), topY + cWallH + cRidgeH * 0.5 - 0.08, 0);
      roofSlope.rotation.z = -rs * slopeAng;
      roofSlope.castShadow = true;
      roofSlope.receiveShadow = true;
      chapelGroup.add(roofSlope);

      // 顶部山墙锯齿砖檐线
      var toothCount = 7;
      for (var t = 0; t < toothCount; t++) {
        var frac = (t + 0.5) / toothCount;
        var tx = rs * (cw * 0.5 * (1 - frac));
        var ty = topY + cWallH + cRidgeH * frac - 0.18;
        var tooth = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.26), mats.greyBrick);
        tooth.position.set(tx, ty, cd * 0.5 + 0.08);
        tooth.rotation.z = Math.PI * 0.25;
        chapelGroup.add(tooth);
      }
    }

    // 入口花岗岩台阶与深凹半圆拱门
    var cStep = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.30, 1.1), mats.graniteBlock);
    cStep.position.set(0, topY + 0.15, cd * 0.5 + 0.55);
    chapelGroup.add(cStep);

    var archDoor = createChineseWindow(THREE, 2.35, 3.6, mats, {
      style: 'arched',
      frameMat: mats.whiteWall,
      paneMat: mats.darkWood,
      mullionMat: mats.darkWood
    });
    archDoor.position.set(0, topY + 1.85, cd * 0.5 + 0.08);
    chapelGroup.add(archDoor);

    // 深凹拱券窗框 + 彩色玻璃格窗
    for (var ws = -1; ws <= 1; ws += 2) {
      var frontWin = createChineseWindow(THREE, 1.25, 2.55, mats, {
        style: 'arched',
        frameMat: mats.whiteWall,
        paneMat: mats.stainedGlass,
        mullionMat: mats.darkWood
      });
      frontWin.position.set(ws * 4.1, topY + 3.1, cd * 0.5 + 0.08);
      chapelGroup.add(frontWin);

      for (var sw = -1; sw <= 1; sw++) {
        var sideWin = createChineseWindow(THREE, 1.25, 2.55, mats, {
          style: 'arched',
          frameMat: mats.whiteWall,
          paneMat: mats.stainedGlass,
          mullionMat: mats.darkWood
        });
        sideWin.rotation.y = ws * Math.PI * 0.5;
        sideWin.position.set(ws * (cw * 0.5 + 0.08), topY + 3.1, sw * 4.0);
        chapelGroup.add(sideWin);
      }
    }

    // 顶部百叶钟窗
    var bellRim = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.18, 12), mats.greyBrick);
    bellRim.rotation.x = Math.PI * 0.5;
    bellRim.position.set(0, topY + cWallH + 1.35, cd * 0.5 + 0.05);
    chapelGroup.add(bellRim);
    var bellCore = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.22, 12), mats.darkWood);
    bellCore.rotation.x = Math.PI * 0.5;
    bellCore.position.set(0, topY + cWallH + 1.35, cd * 0.5 + 0.07);
    chapelGroup.add(bellCore);

    // 立体石十字架
    var crossBase = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.55, 0.95), mats.graniteBlock);
    crossBase.position.set(0, topY + cWallH + cRidgeH + 0.22, cd * 0.5 - 0.5);
    chapelGroup.add(crossBase);
    var crossV = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.0, 0.24), mats.whiteWall);
    crossV.position.set(0, topY + cWallH + cRidgeH + 1.3, cd * 0.5 - 0.5);
    crossV.castShadow = true;
    chapelGroup.add(crossV);
    var crossH = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.24, 0.24), mats.whiteWall);
    crossH.position.set(0, topY + cWallH + cRidgeH + 1.72, cd * 0.5 - 0.5);
    crossH.castShadow = true;
    chapelGroup.add(crossH);

    addPlaque(chapelGroup, '基督教礼拜堂', 'stone_carved', 3.4, 0.82, 0, topY + 5.05, cd * 0.5 + 0.16);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, cx, -0.4, cw * 0.5, cd * 0.5, topY, topY + 10.5);
    group.add(chapelGroup);

    // B. 西侧：明末花果寺 (X = -8.8)
    var hx = -8.8;
    var huaguoGroup = new THREE.Group();
    huaguoGroup.position.set(hx, 0, 0);

    var hFront = buildChaoshanHall(THREE, {
      width: 14.5, depth: 5.4, wallH: 4.0, ridgeH: 1.95, baseY: topY, openFront: false, swallowLift: 0.45,
      wallMat: mats.sanhetuWall, dripMat: mats.dripGreen
    }, mats);
    hFront.position.z = 3.8;
    huaguoGroup.add(hFront);

    // 门楼双花岗岩柱与柱础
    for (var hps = -1; hps <= 1; hps += 2) {
      var hBase = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.32, 0.46), mats.graniteBlock);
      hBase.position.set(hps * 1.9, topY + 0.16, 6.75);
      huaguoGroup.add(hBase);
      var hCol = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 3.6, 8), mats.granite);
      hCol.position.set(hps * 1.9, topY + 0.32 + 1.8, 6.75);
      huaguoGroup.add(hCol);
    }

    addPlaque(huaguoGroup, '花果寺', 'red_gold', 2.8, 0.86, 0, topY + 3.15, 6.82);
    addLantern(THREE, huaguoGroup, -1.8, topY + 2.75, 6.9, mats.lantern, 0.95);
    addLantern(THREE, huaguoGroup, 1.8, topY + 2.75, 6.9, mats.lantern, 0.95);

    // 三足鼎耳青铜香炉
    createBronzeBurner(THREE, huaguoGroup, 0, topY, 8.2, mats, 0.85);

    var hRear = buildChaoshanHall(THREE, {
      width: 15.0, depth: 6.8, wallH: 4.8, ridgeH: 2.4, baseY: topY, openFront: true, swallowLift: 0.52,
      wallMat: mats.sanhetuWall, dripMat: mats.dripGreen
    }, mats);
    hRear.position.z = -4.6;
    huaguoGroup.add(hRear);

    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, hx, -0.6, 7.5, 7.8, topY, topY + 7.5);
    group.add(huaguoGroup);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L7: 棉湖镇人民政府 (126, 545), rotY = Math.PI
  // 柱廊柱础柱头 + 入口大台阶 + 3D外凸石材窗框网格 + 屋顶女儿墙格栅与HVAC设备盒
  // ---------------------------------------------------------------------------
  function buildTownGov(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('town_gov');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.32;

    group.add(createPlinth(THREE, lm.halfW * 2, lm.halfD * 2, fp.minY, topY, mats.stonePaving));

    for (var s = -1; s <= 1; s += 2) {
      var bedCurb = new THREE.Mesh(new THREE.BoxGeometry(18, 0.42, 9), mats.graniteBlock);
      bedCurb.position.set(s * 20, topY + 0.21, 14.5);
      group.add(bedCurb);
      var bedLawn = new THREE.Mesh(new THREE.BoxGeometry(16.8, 0.14, 7.8), mats.lawn);
      bedLawn.position.set(s * 20, topY + 0.46, 14.5);
      bedLawn.receiveShadow = true;
      group.add(bedLawn);
    }

    var flagPodium = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.8, 0.72, 16), mats.graniteBlock);
    flagPodium.position.set(0, topY + 0.36, 15.0);
    group.add(flagPodium);
    var flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.15, 16.0, 10), mats.metalSilver);
    flagPole.position.set(0, topY + 0.72 + 8.0, 15.0);
    flagPole.castShadow = true;
    group.add(flagPole);
    var redFlag = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.9, 0.06), mats.redFlag);
    redFlag.position.set(1.55, topY + 15.4, 15.0);
    group.add(redFlag);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 15.0, 3.4, 3.4, topY, topY + 5.0);

    for (var gs = -1; gs <= 1; gs += 2) {
      var fenceW = new THREE.Mesh(new THREE.BoxGeometry(25, 1.8, 0.6), mats.graniteBlock);
      fenceW.position.set(gs * 20.5, topY + 0.9, 26.5);
      group.add(fenceW);
      var gatePier = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3.8, 1.4), mats.graniteBlock);
      gatePier.position.set(gs * 7.5, topY + 1.9, 26.5);
      gatePier.castShadow = true;
      group.add(gatePier);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, gs * 20.5, 26.5, 12.5, 0.6, topY, topY + 3.0);
    }
    var guardHouse = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.1, 3.4), mats.civicBay);
    guardHouse.position.set(-10.5, topY + 1.55, 24.8);
    guardHouse.castShadow = true;
    group.add(guardHouse);

    // 入口花岗岩大台阶
    for (var st = 0; st < 4; st++) {
      var gStep = new THREE.Mesh(new THREE.BoxGeometry(24 - st * 0.6, 0.22, 4.6 - st * 0.9), mats.graniteBlock);
      gStep.position.set(0, topY + 0.11 + st * 0.22, -2.0);
      gStep.receiveShadow = true;
      group.add(gStep);
    }

    // 五层庄重石材政务主楼
    var centerH = 20.5;
    var centerMain = new THREE.Mesh(new THREE.BoxGeometry(26, centerH, 16), mats.civicBay);
    centerMain.position.set(0, topY + centerH * 0.5, -11.5);
    centerMain.castShadow = true;
    centerMain.receiveShadow = true;
    group.add(centerMain);

    // 主楼正立面外凸横竖石材线条网格（真实窗格进深）
    for (var fl = 1; fl <= 4; fl++) {
      var spandrel = new THREE.Mesh(new THREE.BoxGeometry(26.4, 0.42, 16.4), mats.granite);
      spandrel.position.set(0, topY + fl * 4.0, -11.5);
      group.add(spandrel);
    }
    for (var gp = -12; gp <= 12; gp += 4) {
      var pil = new THREE.Mesh(new THREE.BoxGeometry(0.55, centerH, 0.35), mats.granite);
      pil.position.set(gp, topY + centerH * 0.5, -3.4);
      group.add(pil);
    }

    // 三层通高门厅柱廊（含柱础与柱头）
    for (var pc = -3; pc <= 3; pc++) {
      var px = pc * 3.1;
      var pBase = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.65, 1.15), mats.graniteBlock);
      pBase.position.set(px, topY + 0.88 + 0.325, -2.2);
      group.add(pBase);

      var pCol = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.46, 10.6, 12), mats.granite);
      pCol.position.set(px, topY + 1.53 + 5.3, -2.2);
      pCol.castShadow = true;
      group.add(pCol);

      var pCap = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.48, 1.15), mats.graniteBlock);
      pCap.position.set(px, topY + 11.95, -2.2);
      group.add(pCap);
    }
    var porticoTop = new THREE.Mesh(new THREE.BoxGeometry(22.4, 1.35, 3.9), mats.graniteBlock);
    porticoTop.position.set(0, topY + 12.7, -3.2);
    porticoTop.castShadow = true;
    group.add(porticoTop);

    var crown = new THREE.Mesh(new THREE.BoxGeometry(27.5, 1.35, 17.2), mats.graniteBlock);
    crown.position.set(0, topY + centerH + 0.5, -11.5);
    group.add(crown);

    // 屋顶女儿墙格栅与 HVAC 设备盒
    var hvac1 = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.8, 4.2), mats.metalSilver);
    hvac1.position.set(-6.5, topY + centerH + 2.0, -11.5);
    group.add(hvac1);
    var hvac2 = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.8, 4.2), mats.metalSilver);
    hvac2.position.set(6.5, topY + centerH + 2.0, -11.5);
    group.add(hvac2);

    var emblem = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.28, 16), mats.redFlag);
    emblem.rotation.x = Math.PI * 0.5;
    emblem.position.set(0, topY + 17.2, -3.25);
    group.add(emblem);

    addPlaque(group, '棉湖镇人民政府', 'civic_blue', 11.2, 2.0, 0, topY + 12.8, -1.2);

    // 左右四层对称翼楼 + 横竖石材线脚框
    for (var ws = -1; ws <= 1; ws += 2) {
      var wingH = 15.5;
      var wingX = ws * 21.2;
      var wing = new THREE.Mesh(new THREE.BoxGeometry(16.5, wingH, 14.5), mats.civicBay);
      wing.position.set(wingX, topY + wingH * 0.5, -12.0);
      wing.castShadow = true;
      wing.receiveShadow = true;
      group.add(wing);

      for (var wfl = 1; wfl <= 3; wfl++) {
        var wLedge = new THREE.Mesh(new THREE.BoxGeometry(16.9, 0.35, 14.9), mats.granite);
        wLedge.position.set(wingX, topY + wfl * 3.85, -12.0);
        group.add(wLedge);
      }

      var wingCrown = new THREE.Mesh(new THREE.BoxGeometry(17.2, 0.9, 15.2), mats.graniteBlock);
      wingCrown.position.set(wingX, topY + wingH + 0.4, -12.0);
      group.add(wingCrown);
    }

    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -11.5, 29.5, 8.8, topY, topY + 21.5);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L8: 棉湖中学新校区 (1775, 1245), halfW=155, halfD=88, rotY = -0.18
  // campus_facade_v2 + 逐层外挑遮阳挑檐走廊栏板 + 柱网 + 张拉膜看台斜柱桁架 + 篮球架
  // ---------------------------------------------------------------------------
  function buildMianhuSchool(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('mianhu_school');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.30;

    group.add(createPlinth(THREE, lm.halfW * 2 - 12, lm.halfD * 2 - 10, fp.minY, topY, mats.stonePaving));

    // A. 北向校门广场
    for (var gs = -1; gs <= 1; gs += 2) {
      var gWall = new THREE.Mesh(new THREE.BoxGeometry(122, 2.4, 0.7), mats.orangeCream);
      gWall.position.set(gs * 82, topY + 1.2, -81.5);
      group.add(gWall);
      var gPier = new THREE.Mesh(new THREE.BoxGeometry(3.0, 5.6, 2.4), mats.orangeCream);
      gPier.position.set(gs * 14.0, topY + 2.8, -81.0);
      gPier.castShadow = true;
      group.add(gPier);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, gs * 82, -81.5, 61, 0.6, topY, topY + 3.0);
    }
    var gateCanopy = new THREE.Mesh(new THREE.BoxGeometry(32, 1.5, 4.2), mats.whiteWall);
    gateCanopy.position.set(0, topY + 6.0, -81.0);
    gateCanopy.castShadow = true;
    group.add(gateCanopy);
    addPlaque(group, '棉湖中学', 'civic_blue', 10.5, 2.0, 0, topY + 6.0, -83.2, Math.PI);

    // B. 西半区：多栋教学楼群 + 逐层外挑遮阳走廊与栏板 + 柱网 + 科技馆
    var teachBlocks = [
      { x: -78, z: -48, w: 92, d: 14.0, h: 16.5, floors: 4 },
      { x: -78, z: -18, w: 92, d: 14.0, h: 18.0, floors: 5 },
      { x: -78, z: 12,  w: 92, d: 14.0, h: 16.5, floors: 4 },
      { x: -84, z: 48,  w: 76, d: 18.0, h: 20.0, floors: 5 }
    ];
    for (var tb = 0; tb < teachBlocks.length; tb++) {
      var b = teachBlocks[tb];
      var bldg = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), mats.campusFacadeV2);
      bldg.position.set(b.x, topY + b.h * 0.5, b.z);
      bldg.castShadow = true;
      bldg.receiveShadow = true;
      group.add(bldg);

      // 逐层外挑白色遮阳挑檐/走廊栏板
      var fH = b.h / b.floors;
      for (var fl = 1; fl < b.floors; fl++) {
        var slab = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.6, 0.32, b.d + 1.8), mats.whiteWall);
        slab.position.set(b.x, topY + fl * fH, b.z);
        slab.castShadow = true;
        group.add(slab);

        var parapet = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.6, 0.85, 0.22), mats.orangeCream);
        parapet.position.set(b.x, topY + fl * fH + 0.55, b.z + b.d * 0.5 + 0.8);
        group.add(parapet);
      }

      // 柱网立柱
      for (var cx = -b.w * 0.5 + 4; cx <= b.w * 0.5 - 4; cx += 12) {
        var col = new THREE.Mesh(new THREE.BoxGeometry(0.65, b.h, b.d + 1.7), mats.whiteWall);
        col.position.set(b.x + cx, topY + b.h * 0.5, b.z);
        group.add(col);
      }

      var roofBand = new THREE.Mesh(new THREE.BoxGeometry(b.w + 1.6, 1.15, b.d + 1.8), mats.orangeCream);
      roofBand.position.set(b.x, topY + b.h + 0.3, b.z);
      roofBand.castShadow = true;
      group.add(roofBand);

      var rStair = new THREE.Mesh(new THREE.BoxGeometry(10, 2.6, 6.5), mats.whiteWall);
      rStair.position.set(b.x, topY + b.h + 1.4, b.z);
      group.add(rStair);

      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, b.x, b.z, b.w * 0.5, b.d * 0.5, topY, topY + b.h);
    }

    var libBldg = new THREE.Mesh(new THREE.BoxGeometry(24, 17.0, 32), mats.campusFacadeV2);
    libBldg.position.set(-18, topY + 8.5, -34);
    libBldg.castShadow = true;
    libBldg.receiveShadow = true;
    group.add(libBldg);
    for (var lfl = 1; lfl <= 3; lfl++) {
      var lSlab = new THREE.Mesh(new THREE.BoxGeometry(25.2, 0.35, 33.2), mats.whiteWall);
      lSlab.position.set(-18, topY + lfl * 4.2, -34);
      group.add(lSlab);
    }
    var libCrown = new THREE.Mesh(new THREE.BoxGeometry(25.2, 1.1, 33.2), mats.orangeCream);
    libCrown.position.set(-18, topY + 17.3, -34);
    group.add(libCrown);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, -18, -34, 12, 16, topY, topY + 18);

    // 南北向双天桥连廊 + 玻璃护栏
    for (var cs = -1; cs <= 1; cs += 2) {
      var corrX = -78 + cs * 34;
      var corr = new THREE.Mesh(new THREE.BoxGeometry(4.4, 11.5, 102), mats.whiteWall);
      corr.position.set(corrX, topY + 7.2, 0);
      corr.castShadow = true;
      group.add(corr);
      var cGlass = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.2, 102), mats.glassCurtain);
      cGlass.position.set(corrX, topY + 13.4, 0);
      group.add(cGlass);
    }

    // C. 东半区：400m 标准红色塑胶跑道田径场 + 绿茵足球场 + 钢构斜柱看台顶棚
    var stX = 70;
    var stZ = 2;
    var straightHalfZ = 28;
    var innerR = 26;
    var outerR = 37;

    var trackGeo = createOvalTrackGeometry(THREE, straightHalfZ, innerR, outerR, 20);
    var trackMesh = new THREE.Mesh(trackGeo, mats.trackRed);
    trackMesh.position.set(stX, topY + 0.06, stZ);
    trackMesh.receiveShadow = true;
    group.add(trackMesh);

    var pitchRect = new THREE.Mesh(new THREE.BoxGeometry(innerR * 2, 0.04, straightHalfZ * 2), mats.lawn);
    pitchRect.position.set(stX, topY + 0.025, stZ);
    pitchRect.receiveShadow = true;
    group.add(pitchRect);

    for (var ps = -1; ps <= 1; ps += 2) {
      var semiPitch = new THREE.Mesh(
        new THREE.CylinderGeometry(innerR, innerR, 0.04, 24, 1, false, ps > 0 ? -Math.PI * 0.5 : Math.PI * 0.5, Math.PI),
        mats.lawn
      );
      semiPitch.position.set(stX, topY + 0.025, stZ + ps * straightHalfZ);
      semiPitch.receiveShadow = true;
      group.add(semiPitch);
    }

    var lineSpecs = [
      [40, 0.38, 0, -28], [40, 0.38, 0, 28],
      [0.38, 56, -20, 0], [0.38, 56, 20, 0],
      [40, 0.38, 0, 0]
    ];
    for (var ls = 0; ls < lineSpecs.length; ls++) {
      var sp = lineSpecs[ls];
      var lmMesh = new THREE.Mesh(new THREE.BoxGeometry(sp[0], 0.03, sp[1]), mats.whiteLine);
      lmMesh.position.set(stX + sp[2], topY + 0.065, stZ + sp[3]);
      group.add(lmMesh);
    }
    var centerRing = new THREE.Mesh(new THREE.RingGeometry(5.8, 6.2, 24), mats.whiteLine);
    centerRing.rotation.x = -Math.PI * 0.5;
    centerRing.position.set(stX, topY + 0.07, stZ);
    group.add(centerRing);

    for (var step = 0; step < 5; step++) {
      var tier = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.8 + step * 0.7, 68), mats.graniteBlock);
      tier.position.set(27.5 - step * 1.9, topY + (0.8 + step * 0.7) * 0.5, stZ);
      tier.castShadow = true;
      tier.receiveShadow = true;
      group.add(tier);
    }
    var standCanopy = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.45, 70), mats.whiteWall);
    standCanopy.position.set(24.2, topY + 7.2, stZ);
    standCanopy.rotation.z = -0.10;
    standCanopy.castShadow = true;
    group.add(standCanopy);

    // 体育场看台斜向钢结构立柱与张拉膜桁架肋
    for (var szp = -30; szp <= 30; szp += 12) {
      var sPost = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 6.8, 8), mats.metalSilver);
      sPost.position.set(19.6, topY + 3.4, stZ + szp);
      sPost.castShadow = true;
      group.add(sPost);

      var trussArm = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.26, 0.26), mats.metalSilver);
      trussArm.position.set(24.2, topY + 6.95, stZ + szp);
      trussArm.rotation.z = -0.10;
      group.add(trussArm);
    }
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 24.0, stZ, 4.9, 35.0, topY, topY + 7.2);

    // 东侧篮球场组 + 篮球架
    for (var bci = -1; bci <= 1; bci += 2) {
      var court = new THREE.Mesh(new THREE.BoxGeometry(16, 0.06, 28), mats.metalRoofBlue);
      court.position.set(126, topY + 0.04, bci * 20);
      court.receiveShadow = true;
      group.add(court);

      for (var hz = -1; hz <= 1; hz += 2) {
        var hPost = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 3.2, 6), mats.metalSilver);
        hPost.position.set(126, topY + 1.6, bci * 20 + hz * 13.5);
        group.add(hPost);
        var hBoard = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.05, 0.08), mats.whiteLine);
        hBoard.position.set(126, topY + 3.05, bci * 20 + hz * 12.6);
        group.add(hBoard);
      }
    }

    return group;
  }

  // ---------------------------------------------------------------------------
  // L9: 棉湖人民广场 & 市民文化中心 (995, 395), halfW=52, halfD=46
  // 分层跌水喷泉池 + 廊架木格栅格条 + 文化中心玻璃幕墙铝合金立挺与入口雨棚桁架
  // ---------------------------------------------------------------------------
  function buildPeoplePlaza(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('people_plaza');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.28;

    group.add(createPlinth(THREE, lm.halfW * 2, lm.halfD * 2, fp.minY, topY, mats.stonePaving));

    var lawnCorners = [[-36, 30], [36, 30], [-36, -32], [36, -32]];
    for (var lc = 0; lc < lawnCorners.length; lc++) {
      var lcp = lawnCorners[lc];
      var lBed = new THREE.Mesh(new THREE.BoxGeometry(20, 0.35, 16), mats.graniteBlock);
      lBed.position.set(lcp[0], topY + 0.175, lcp[1]);
      group.add(lBed);
      var lGrass = new THREE.Mesh(new THREE.BoxGeometry(18.6, 0.1, 14.6), mats.lawn);
      lGrass.position.set(lcp[0], topY + 0.38, lcp[1]);
      lGrass.receiveShadow = true;
      group.add(lGrass);
    }

    // 中央喷泉水池与分层跌水盘
    var poolWall = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 11.0, 0.72, 28), mats.graniteBlock);
    poolWall.position.set(0, topY + 0.36, 4);
    poolWall.receiveShadow = true;
    group.add(poolWall);
    var poolWater = new THREE.Mesh(new THREE.CylinderGeometry(9.6, 9.6, 0.58, 28), mats.poolWater);
    poolWater.position.set(0, topY + 0.34, 4);
    group.add(poolWater);

    var midBasin = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 5.2, 0.35, 24), mats.granite);
    midBasin.position.set(0, topY + 0.85, 4);
    group.add(midBasin);
    var midWater = new THREE.Mesh(new THREE.CylinderGeometry(5.1, 5.1, 0.28, 24), mats.poolWater);
    midWater.position.set(0, topY + 0.92, 4);
    group.add(midWater);

    // 喷泉周圈喷水柱剪影
    for (var nj = 0; nj < 8; nj++) {
      var na = (nj / 8) * Math.PI * 2;
      var nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.35, 6), mats.whiteLine);
      nozzle.position.set(Math.cos(na) * 7.2, topY + 1.15, 4 + Math.sin(na) * 7.2);
      group.add(nozzle);
    }

    var sculpBase = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 3.8, 1.7, 12), mats.graniteBlock);
    sculpBase.position.set(0, topY + 0.85, 4);
    group.add(sculpBase);
    var obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.65, 12.2, 4), mats.redFlag);
    obelisk.position.set(0, topY + 7.8, 4);
    obelisk.rotation.y = Math.PI * 0.25;
    obelisk.castShadow = true;
    group.add(obelisk);
    var ring = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.26, 10, 24), mats.goldAccent);
    ring.position.set(0, topY + 7.4, 4);
    ring.castShadow = true;
    group.add(ring);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 4, 4.0, 4.0, topY, topY + 14.5);

    var flagStage = new THREE.Mesh(new THREE.BoxGeometry(15, 0.82, 7.5), mats.graniteBlock);
    flagStage.position.set(0, topY + 0.41, 34);
    group.add(flagStage);
    for (var f = -1; f <= 1; f++) {
      var fpole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, f === 0 ? 15 : 12.5, 8), mats.metalSilver);
      fpole.position.set(f * 3.6, topY + 0.82 + (f === 0 ? 7.5 : 6.25), 34);
      group.add(fpole);
    }
    var mainFlag = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.8, 0.06), mats.redFlag);
    mainFlag.position.set(1.45, topY + 14.6, 34);
    group.add(mainFlag);
    addPlaque(group, '棉湖人民广场', 'civic_blue', 8.8, 1.65, 0, topY + 1.35, 42.5);

    // 东西两侧休闲绿化廊架（加装真实纵向主梁与横向木格栅格条）
    for (var ps = -1; ps <= 1; ps += 2) {
      var px = ps * 38;
      for (var pz = -10; pz <= 14; pz += 6) {
        var pCol = new THREE.Mesh(new THREE.BoxGeometry(0.42, 3.6, 0.42), mats.graniteBlock);
        pCol.position.set(px - 1.8, topY + 1.8, pz);
        group.add(pCol);
        var pCol2 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 3.6, 0.42), mats.graniteBlock);
        pCol2.position.set(px + 1.8, topY + 1.8, pz);
        group.add(pCol2);
      }
      for (var bs = -1; bs <= 1; bs += 2) {
        var longBeam = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 26), mats.darkWood);
        longBeam.position.set(px + bs * 1.8, topY + 3.62, 2);
        longBeam.castShadow = true;
        group.add(longBeam);
      }
      for (var slatZ = -10.5; slatZ <= 14.5; slatZ += 1.2) {
        var slat = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.22, 0.16), mats.darkWood);
        slat.position.set(px, topY + 3.88, slatZ);
        slat.castShadow = true;
        group.add(slat);
      }
    }

    // 北侧市民文化展馆：玻璃幕墙竖向铝合金立挺 + 入口雨棚桁架
    var pavHall = new THREE.Mesh(new THREE.BoxGeometry(44, 9.2, 16), mats.glassCurtain);
    pavHall.position.set(0, topY + 4.6, -29);
    pavHall.castShadow = true;
    pavHall.receiveShadow = true;
    group.add(pavHall);

    for (var mx = -20; mx <= 20; mx += 4) {
      var mullion = new THREE.Mesh(new THREE.BoxGeometry(0.22, 9.2, 0.34), mats.metalSilver);
      mullion.position.set(mx, topY + 4.6, -20.95);
      group.add(mullion);
    }
    var pavRoof = new THREE.Mesh(new THREE.BoxGeometry(48, 1.1, 20), mats.whiteWall);
    pavRoof.position.set(0, topY + 9.7, -29);
    pavRoof.castShadow = true;
    group.add(pavRoof);

    // 文化中心入口悬挑钢雨棚与拉杆
    var entryCanopy = new THREE.Mesh(new THREE.BoxGeometry(16, 0.36, 4.5), mats.metalSilver);
    entryCanopy.position.set(0, topY + 4.8, -18.8);
    entryCanopy.castShadow = true;
    group.add(entryCanopy);
    for (var rod = -1; rod <= 1; rod += 2) {
      var tieRod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.4, 6), mats.metalSilver);
      tieRod.position.set(rod * 5.5, topY + 6.4, -19.2);
      tieRod.rotation.x = 0.72;
      group.add(tieRod);
    }

    addPlaque(group, '市民文化中心', 'civic_blue', 8.2, 1.55, 0, topY + 8.3, -20.6);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -29, 22, 8, topY, topY + 10.5);

    return group;
  }

  // ---------------------------------------------------------------------------
  // 柴港心园：滨溪口袋公园亭廊与步道
  // 柴港亭完全替换 ConeGeometry -> createCurvedPavilionRoof 六角反曲飞檐亭顶 + 廊架木格栅 + 景石碑
  // ---------------------------------------------------------------------------
  function buildChaigangXinyuan(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lu = null;
    for (var i = 0; i < Geo.LANDUSES.length; i++) {
      if (Geo.LANDUSES[i].name === '柴港心园') {
        lu = Geo.LANDUSES[i];
        break;
      }
    }
    var ctr = lu ? computePolygonCentroid(lu.pts) : [746, 1225];
    var cx = ctr[0];
    var cz = ctr[1];

    var group = new THREE.Group();
    group.name = 'chaigang_xinyuan';
    group.position.set(cx, 0, cz);

    var fp = sampleFootprintGround(Geo, cx, cz, 42, 36, 0);
    var topY = fp.maxY + 0.16;
    var botY = fp.minY - 0.65;

    var hPath = Math.max(0.5, (topY + 0.06) - botY);
    var pathEW = new THREE.Mesh(new THREE.BoxGeometry(64, hPath, 3.6), mats.parkPaving);
    pathEW.position.set(0, botY + hPath * 0.5, 0);
    pathEW.receiveShadow = true;
    group.add(pathEW);

    var pathNS = new THREE.Mesh(new THREE.BoxGeometry(3.6, hPath, 54), mats.parkPaving);
    pathNS.position.set(0, botY + hPath * 0.5, 0);
    pathNS.receiveShadow = true;
    group.add(pathNS);

    var hDisc = Math.max(0.5, (topY + 0.09) - botY);
    var centerDisc = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 8.8, hDisc, 20), mats.parkPaving);
    centerDisc.position.set(0, botY + hDisc * 0.5, 0);
    centerDisc.receiveShadow = true;
    group.add(centerDisc);

    // 东侧亲水小亭“柴港亭”（六角反曲飞檐亭顶 + 绿琉璃瓦当 + 柱础坐凳 + 深埋防浮空基座）
    var px = 24.0;
    var pz = -6.0;
    var hPav = Math.max(0.6, (topY + 0.48) - botY);
    var pavDeck = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.6, hPav, 6), mats.graniteBlock);
    pavDeck.position.set(px, botY + hPav * 0.5, pz);
    pavDeck.receiveShadow = true;
    group.add(pavDeck);

    for (var k = 0; k < 6; k++) {
      var ang = (k / 6) * Math.PI * 2;
      var cBase = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.24, 8), mats.graniteBlock);
      cBase.position.set(px + Math.cos(ang) * 3.1, topY + 0.48 + 0.12, pz + Math.sin(ang) * 3.1);
      group.add(cBase);

      var col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.05, 10), mats.redWood);
      col.position.set(px + Math.cos(ang) * 3.1, topY + 0.72 + 1.525, pz + Math.sin(ang) * 3.1);
      col.castShadow = true;
      group.add(col);

      if (k !== 1) {
        var na = ((k + 1) / 6) * Math.PI * 2;
        var ma = (ang + na) * 0.5;
        var bench = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.42, 0.38), mats.redWood);
        bench.position.set(px + Math.cos(ma) * 2.68, topY + 0.68, pz + Math.sin(ma) * 2.68);
        bench.rotation.y = -ma + Math.PI * 0.5;
        group.add(bench);
      }
    }

    var pavRoof = createCurvedPavilionRoof(THREE, 6, 4.8, 2.35, mats.greyTile, mats.dripGreen, mats.goldAccent, mats, {
      eaveLift: 0.62,
      rotOffset: 0
    });
    pavRoof.position.set(px, topY + 3.76, pz);
    group.add(pavRoof);

    addPlaque(group, '柴港亭', 'gold_black', 1.8, 0.55, px, topY + 3.45, pz + 3.2);
    addLantern(THREE, group, px, topY + 3.25, pz, mats.lantern, 1.0);
    addLocalObb(colliders, cx, cz, 0, px, pz, 3.6, 3.6, topY, topY + 6.2);

    // 西侧木构休闲廊架（铺地台基深埋防浮空 + 木格栅顶架）与“柴港心园”花岗岩景石碑座
    var pgX = -18.0;
    var pgZ = 8.0;
    var hPgPad = Math.max(0.5, (topY + 0.14) - botY);
    var pgPad = new THREE.Mesh(new THREE.BoxGeometry(4.8, hPgPad, 21.0), mats.parkPaving);
    pgPad.position.set(pgX, botY + hPgPad * 0.5, pgZ);
    pgPad.receiveShadow = true;
    group.add(pgPad);

    for (var pgz = pgZ - 9; pgz <= pgZ + 9; pgz += 4.5) {
      var p1 = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.2, 0.35), mats.graniteBlock);
      p1.position.set(pgX - 1.6, topY + 1.6, pgz);
      group.add(p1);
      var p2 = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.2, 0.35), mats.graniteBlock);
      p2.position.set(pgX + 1.6, topY + 1.6, pgz);
      group.add(p2);
    }
    for (var bs = -1; bs <= 1; bs += 2) {
      var pgBeam = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 20), mats.darkWood);
      pgBeam.position.set(pgX + bs * 1.6, topY + 3.25, pgZ);
      pgBeam.castShadow = true;
      group.add(pgBeam);
    }
    for (var slZ = pgZ - 9.5; slZ <= pgZ + 9.5; slZ += 1.05) {
      var pgSlat = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.18, 0.14), mats.darkWood);
      pgSlat.position.set(pgX, topY + 3.45, slZ);
      pgSlat.castShadow = true;
      group.add(pgSlat);
    }

    var hSteleBase = Math.max(0.6, (topY + 0.55) - botY);
    var steleBase = new THREE.Mesh(new THREE.BoxGeometry(4.0, hSteleBase, 1.3), mats.graniteBlock);
    steleBase.position.set(-28.0, botY + hSteleBase * 0.5, 0);
    steleBase.receiveShadow = true;
    group.add(steleBase);
    var stele = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, 0.7), mats.granite);
    stele.position.set(-28.0, topY + 1.4, 0);
    stele.castShadow = true;
    group.add(stele);
    addPlaque(group, '柴港心园', 'stone_carved', 2.6, 0.8, -28.0, topY + 1.5, 0.4);
    addLocalObb(colliders, cx, cz, 0, -28.0, 0, 1.8, 0.5, topY, topY + 2.5);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L10: 棉湖客运站 (730, 560), halfW=40, halfD=32, rotY = Math.PI
  // 弧形拱顶横向钢桁架肋拱 + 幕墙金属竖框 + 雨棚拉杆 + 站台护栏 + 大巴车灯前挡风细节
  // ---------------------------------------------------------------------------
  function buildBusStation(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('bus_station');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.25;

    group.add(createPlinth(THREE, lm.halfW * 2, lm.halfD * 2, fp.minY, topY, mats.stonePaving));

    var apron = new THREE.Mesh(new THREE.BoxGeometry(74, 0.12, 28), mats.asphalt);
    apron.position.set(0, topY + 0.06, -16);
    apron.receiveShadow = true;
    group.add(apron);

    var hallW = 50;
    var hallD = 15;
    var hallH = 7.6;
    var hallBody = new THREE.Mesh(new THREE.BoxGeometry(hallW, hallH, hallD), mats.glassCurtain);
    hallBody.position.set(0, topY + hallH * 0.5, 7);
    hallBody.castShadow = true;
    hallBody.receiveShadow = true;
    group.add(hallBody);

    // 幕墙金属竖框与横梁
    for (var mx = -24; mx <= 24; mx += 4) {
      var mBar = new THREE.Mesh(new THREE.BoxGeometry(0.22, hallH, 0.28), mats.metalSilver);
      mBar.position.set(mx, topY + hallH * 0.5, 14.55);
      group.add(mBar);
    }

    var archRoof = new THREE.Mesh(
      new THREE.CylinderGeometry(hallD * 0.65, hallD * 0.65, hallW + 6, 16, 1, false, 0, Math.PI),
      mats.metalRoofBlue
    );
    archRoof.rotation.z = Math.PI * 0.5;
    archRoof.scale.set(0.32, 1.0, 1.0);
    archRoof.position.set(0, topY + hallH - 0.3, 7);
    archRoof.castShadow = true;
    group.add(archRoof);

    // 拱顶横向钢桁架肋拱
    for (var rx = -24; rx <= 24; rx += 6) {
      var rib = new THREE.Mesh(
        new THREE.CylinderGeometry(hallD * 0.67, hallD * 0.67, 0.45, 16, 1, false, 0, Math.PI),
        mats.metalSilver
      );
      rib.rotation.z = Math.PI * 0.5;
      rib.scale.set(0.33, 1.0, 1.0);
      rib.position.set(rx, topY + hallH - 0.28, 7);
      group.add(rib);
    }

    // 北向门斗雨棚 + 金属斜拉杆
    var frontCanopy = new THREE.Mesh(new THREE.BoxGeometry(32, 0.6, 5.5), mats.metalSilver);
    frontCanopy.position.set(0, topY + 5.2, 17.5);
    frontCanopy.castShadow = true;
    group.add(frontCanopy);
    for (var cr = -12; cr <= 12; cr += 6) {
      var cRod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.6, 6), mats.metalSilver);
      cRod.position.set(cr, topY + 6.7, 16.5);
      cRod.rotation.x = 0.72;
      group.add(cRod);
    }

    addPlaque(group, '棉湖客运站', 'civic_blue', 10.2, 1.9, 0, topY + 6.35, 20.3, 0);
    addPlaque(group, '棉湖客运站', 'civic_blue', 10.2, 1.9, 0, topY + 6.35, -0.6, Math.PI);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 7, hallW * 0.5, hallD * 0.5, topY, topY + 11.2);

    // 南侧发车区柱列雨棚 + 站台防撞护栏
    var bayCanopy = new THREE.Mesh(new THREE.BoxGeometry(58, 0.45, 7.0), mats.metalSilver);
    bayCanopy.position.set(0, topY + 4.8, -4.5);
    bayCanopy.castShadow = true;
    group.add(bayCanopy);
    for (var bc = -24; bc <= 24; bc += 12) {
      var bPost = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 4.8, 8), mats.metalSilver);
      bPost.position.set(bc, topY + 2.4, -4.0);
      group.add(bPost);
    }
    for (var gr = -25; gr <= 25; gr += 10) {
      var guard = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.85, 0.14), mats.metalSilver);
      guard.position.set(gr, topY + 0.45, -7.2);
      group.add(guard);
    }

    // 6 辆精细化长途客运大巴（含前后挡风窗、车灯与线路牌）
    var busGeo = new THREE.BoxGeometry(2.6, 2.5, 9.4);
    var glassGeo = new THREE.BoxGeometry(2.66, 0.95, 8.9);
    var frontGlassGeo = new THREE.BoxGeometry(2.38, 1.15, 0.12);
    var headLightGeo = new THREE.BoxGeometry(0.38, 0.22, 0.12);
    var wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.35, 10);
    for (var bi = 0; bi < 6; bi++) {
      var bx = -25 + bi * 10;
      var bz = -15.5 - (bi % 2) * 2.0;
      var bMat = bi % 2 === 0 ? mats.whiteWall : mats.metalRoofBlue;
      var busBody = new THREE.Mesh(busGeo, bMat);
      busBody.position.set(bx, topY + 1.6, bz);
      busBody.castShadow = true;
      group.add(busBody);

      var busGlass = new THREE.Mesh(glassGeo, mats.glassCurtain);
      busGlass.position.set(bx, topY + 2.1, bz);
      group.add(busGlass);

      var fWind = new THREE.Mesh(frontGlassGeo, mats.glassCurtain);
      fWind.position.set(bx, topY + 2.05, bz - 4.72);
      group.add(fWind);

      for (var hl = -1; hl <= 1; hl += 2) {
        var lamp = new THREE.Mesh(headLightGeo, mats.warmWindow);
        lamp.position.set(bx + hl * 0.88, topY + 0.95, bz - 4.72);
        group.add(lamp);
      }

      for (var wz = -1; wz <= 1; wz += 2) {
        for (var wx = -1; wx <= 1; wx += 2) {
          var wh = new THREE.Mesh(wheelGeo, mats.darkWheel);
          wh.rotation.z = Math.PI * 0.5;
          wh.position.set(bx + wx * 1.18, topY + 0.45, bz + wz * 2.8);
          group.add(wh);
        }
      }
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, bx, bz, 1.35, 4.8, topY, topY + 3.2);
    }

    return group;
  }

  // ---------------------------------------------------------------------------
  // L11: 棉湖第二中学 (708, 290), halfW=70, halfD=48, rotY = -0.65
  // campus_facade_v2 + 逐层外挑遮阳外廊与栏板 + 柱网 + 篮球架
  // ---------------------------------------------------------------------------
  function buildMianhuSecondSchool(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('mianhu_second_school');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.28;

    group.add(createPlinth(THREE, lm.halfW * 2 - 4, lm.halfD * 2 - 4, fp.minY, topY, mats.stonePaving));

    for (var gs = -1; gs <= 1; gs += 2) {
      var gWall = new THREE.Mesh(new THREE.BoxGeometry(52, 2.1, 0.6), mats.orangeCream);
      gWall.position.set(gs * 38, topY + 1.05, 43.5);
      group.add(gWall);
      var gPier = new THREE.Mesh(new THREE.BoxGeometry(2.0, 4.6, 1.8), mats.orangeCream);
      gPier.position.set(gs * 9.5, topY + 2.3, 43.2);
      gPier.castShadow = true;
      group.add(gPier);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, gs * 38, 43.5, 26, 0.5, topY, topY + 2.8);
    }
    var gateTop = new THREE.Mesh(new THREE.BoxGeometry(21, 1.2, 3.0), mats.whiteWall);
    gateTop.position.set(0, topY + 5.0, 43.2);
    group.add(gateTop);
    addPlaque(group, '棉湖第二中学', 'civic_blue', 8.4, 1.65, 0, topY + 5.0, 44.8);

    var wings = [
      { x: -26, z: 18,  w: 62, d: 12.0, h: 14.5, floors: 4 },
      { x: -26, z: -8,  w: 62, d: 12.0, h: 16.0, floors: 4 },
      { x: -26, z: -32, w: 54, d: 12.5, h: 15.0, floors: 4 }
    ];
    for (var wi = 0; wi < wings.length; wi++) {
      var b = wings[wi];
      var mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), mats.campusFacadeV2);
      mesh.position.set(b.x, topY + b.h * 0.5, b.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);

      var fh = b.h / b.floors;
      for (var fl = 1; fl < b.floors; fl++) {
        var slab = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.5, 0.30, b.d + 1.5), mats.whiteWall);
        slab.position.set(b.x, topY + fl * fh, b.z);
        group.add(slab);
        var para = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.5, 0.78, 0.2), mats.orangeCream);
        para.position.set(b.x, topY + fl * fh + 0.48, b.z + b.d * 0.5 + 0.65);
        group.add(para);
      }

      var band = new THREE.Mesh(new THREE.BoxGeometry(b.w + 1.0, 0.9, b.d + 1.0), mats.orangeCream);
      band.position.set(b.x, topY + b.h + 0.25, b.z);
      group.add(band);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, b.x, b.z, b.w * 0.5, b.d * 0.5, topY, topY + b.h);
    }
    var corr = new THREE.Mesh(new THREE.BoxGeometry(4.0, 10.5, 56), mats.whiteWall);
    corr.position.set(-48, topY + 6.5, -7);
    group.add(corr);

    var trackGeo = createOvalTrackGeometry(THREE, 14, 12, 17.5, 14);
    var trackMesh = new THREE.Mesh(trackGeo, mats.trackRed);
    trackMesh.position.set(36, topY + 0.06, -10);
    trackMesh.receiveShadow = true;
    group.add(trackMesh);
    var pitch = new THREE.Mesh(new THREE.BoxGeometry(24, 0.04, 28), mats.lawn);
    pitch.position.set(36, topY + 0.03, -10);
    pitch.receiveShadow = true;
    group.add(pitch);
    var court = new THREE.Mesh(new THREE.BoxGeometry(24, 0.06, 13), mats.metalRoofBlue);
    court.position.set(36, topY + 0.04, 32.5);
    court.receiveShadow = true;
    group.add(court);

    for (var bx = -1; bx <= 1; bx += 2) {
      var hp = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 3.0, 6), mats.metalSilver);
      hp.position.set(36 + bx * 11.4, topY + 1.5, 32.5);
      group.add(hp);
      var hb = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, 1.5), mats.whiteLine);
      hb.position.set(36 + bx * 10.7, topY + 2.9, 32.5);
      group.add(hb);
    }

    return group;
  }

  // ---------------------------------------------------------------------------
  // L12: 揭西县棉湖华侨医院 (1545, -220), halfW=58, halfD=48, rotY = 0.32
  // hospital_facade + 水平挑檐遮阳板 + 玻璃连廊竖框 + 急诊雨棚柱墩 + 屋顶设备间
  // ---------------------------------------------------------------------------
  function buildOverseasHospital(THREE, Geo, addPlaque, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('overseas_hospital');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.28;

    group.add(createPlinth(THREE, lm.halfW * 2 - 4, lm.halfD * 2 - 4, fp.minY, topY, mats.stonePaving));

    for (var ls = -1; ls <= 1; ls += 2) {
      var curb = new THREE.Mesh(new THREE.BoxGeometry(24, 0.36, 9), mats.graniteBlock);
      curb.position.set(ls * 28, topY + 0.18, 34);
      group.add(curb);
      var lawn = new THREE.Mesh(new THREE.BoxGeometry(22.6, 0.12, 7.6), mats.lawn);
      lawn.position.set(ls * 28, topY + 0.38, 34);
      lawn.receiveShadow = true;
      group.add(lawn);
    }

    // 门诊急诊主裙楼
    var outpH = 12.2;
    var outp = new THREE.Mesh(new THREE.BoxGeometry(70, outpH, 20), mats.hospitalFacade);
    outp.position.set(0, topY + outpH * 0.5, 12);
    outp.castShadow = true;
    outp.receiveShadow = true;
    group.add(outp);

    for (var ofl = 1; ofl <= 3; ofl++) {
      var oLedge = new THREE.Mesh(new THREE.BoxGeometry(71.2, 0.34, 21.2), mats.whiteWall);
      oLedge.position.set(0, topY + ofl * 3.05, 12);
      group.add(oLedge);
    }
    for (var op = -32; op <= 32; op += 8) {
      var oPil = new THREE.Mesh(new THREE.BoxGeometry(0.55, outpH, 0.36), mats.whiteWall);
      oPil.position.set(op, topY + outpH * 0.5, 22.1);
      group.add(oPil);
    }

    var outpRoof = new THREE.Mesh(new THREE.BoxGeometry(72, 1.0, 21.5), mats.whiteWall);
    outpRoof.position.set(0, topY + outpH + 0.3, 12);
    group.add(outpRoof);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 12, 35, 10, topY, topY + outpH + 1);

    // 急诊大门挑出雨棚 + 石柱墩
    var emCanopy = new THREE.Mesh(new THREE.BoxGeometry(22, 0.85, 7.0), mats.whiteWall);
    emCanopy.position.set(0, topY + 5.2, 25.5);
    emCanopy.castShadow = true;
    group.add(emCanopy);
    for (var cp = -1; cp <= 1; cp += 2) {
      var cPier = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.75, 0.95), mats.graniteBlock);
      cPier.position.set(cp * 9.0, topY + 0.375, 28.0);
      group.add(cPier);
      var cCol = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 4.5, 10), mats.metalSilver);
      cCol.position.set(cp * 9.0, topY + 0.75 + 2.25, 28.0);
      group.add(cCol);
    }
    addPlaque(group, '棉湖华侨医院', 'civic_blue', 9.6, 1.85, 0, topY + 6.45, 29.0);

    var crossBack = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.8, 0.3), mats.whiteWall);
    crossBack.position.set(0, topY + 10.2, 22.15);
    group.add(crossBack);
    var crossV = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.7, 0.36), mats.redFlag);
    crossV.position.set(0, topY + 10.2, 22.25);
    group.add(crossV);
    var crossH = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.85, 0.36), mats.redFlag);
    crossH.position.set(0, topY + 10.2, 22.25);
    group.add(crossH);

    // 高层住院主楼 + 逐层水平遮阳挑檐 + 屋顶设备间
    var inpH = 22.0;
    var inp = new THREE.Mesh(new THREE.BoxGeometry(62, inpH, 18), mats.hospitalFacade);
    inp.position.set(4, topY + inpH * 0.5, -20);
    inp.castShadow = true;
    inp.receiveShadow = true;
    group.add(inp);
    for (var ifl = 1; ifl <= 6; ifl++) {
      var iLedge = new THREE.Mesh(new THREE.BoxGeometry(63.2, 0.30, 19.2), mats.whiteWall);
      iLedge.position.set(4, topY + ifl * 3.1, -20);
      group.add(iLedge);
    }
    var inpCrown = new THREE.Mesh(new THREE.BoxGeometry(64, 1.2, 19.5), mats.whiteWall);
    inpCrown.position.set(4, topY + inpH + 0.4, -20);
    group.add(inpCrown);

    var pent = new THREE.Mesh(new THREE.BoxGeometry(16, 2.6, 8.0), mats.whiteWall);
    pent.position.set(4, topY + inpH + 1.8, -22);
    group.add(pent);

    var topSign = new THREE.Mesh(new THREE.BoxGeometry(5.2, 5.2, 0.8), mats.whiteWall);
    topSign.position.set(4, topY + inpH + 3.2, -11.5);
    group.add(topSign);
    var topCV = new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.6, 0.9), mats.redFlag);
    topCV.position.set(4, topY + inpH + 3.2, -11.5);
    group.add(topCV);
    var topCH = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.1, 0.9), mats.redFlag);
    topCH.position.set(4, topY + inpH + 3.2, -11.5);
    group.add(topCH);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 4, -20, 31, 9, topY, topY + inpH + 1);

    // 玻璃连廊与竖框
    var bridge = new THREE.Mesh(new THREE.BoxGeometry(14, 9.5, 14), mats.glassCurtain);
    bridge.position.set(0, topY + 6.5, -4);
    group.add(bridge);
    for (var bmx = -6; bmx <= 6; bmx += 3) {
      var bMul = new THREE.Mesh(new THREE.BoxGeometry(0.18, 9.5, 14.2), mats.metalSilver);
      bMul.position.set(bmx, topY + 6.5, -4);
      group.add(bMul);
    }

    var westWing = new THREE.Mesh(new THREE.BoxGeometry(20, 15.5, 34), mats.hospitalFacade);
    westWing.position.set(-40, topY + 7.75, -10);
    westWing.castShadow = true;
    westWing.receiveShadow = true;
    group.add(westWing);
    for (var wfl = 1; wfl <= 4; wfl++) {
      var wLedge = new THREE.Mesh(new THREE.BoxGeometry(21.0, 0.3, 35.0), mats.whiteWall);
      wLedge.position.set(-40, topY + wfl * 3.1, -10);
      group.add(wLedge);
    }
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, -40, -10, 10, 17, topY, topY + 16);

    return group;
  }

  // ---------------------------------------------------------------------------
  // P1: 铁山（笔架峰）(3150, 3450), rotY = Math.PI/4
  // ---------------------------------------------------------------------------
  function createMountainSummitGeometry(THREE, Geo, cx, cz, rx, rz, baseDrop, crestBoost, seed) {
    var segR = 16;
    var segRing = 4;
    var pos = [];
    var uvs = [];
    var idx = [];

    for (var r = 0; r <= segRing; r++) {
      var frac = r / segRing;
      for (var a = 0; a <= segR; a++) {
        var ang = (a / segR) * Math.PI * 2;
        var crag = 1.0 + 0.16 * Math.sin(ang * 3 + seed) + 0.09 * Math.cos(ang * 5 - seed * 1.7);
        var px = cx + Math.cos(ang) * rx * frac * crag;
        var pz = cz + Math.sin(ang) * rz * frac * crag;
        var gy = Geo.getGroundHeight(px, pz);
        var py = gy + crestBoost * Math.pow(1.0 - frac, 1.6) - baseDrop * Math.pow(frac, 2.2);
        pos.push(px, py, pz);
        uvs.push(0.5 + Math.cos(ang) * frac * 0.5, 0.5 + Math.sin(ang) * frac * 0.5);
      }
    }

    var stride = segR + 1;
    for (var r2 = 0; r2 < segRing; r2++) {
      for (var a2 = 0; a2 < segR; a2++) {
        var i0 = r2 * stride + a2;
        var i1 = i0 + 1;
        var i2 = i0 + stride;
        var i3 = i2 + 1;
        idx.push(i0, i2, i1, i1, i2, i3);
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  function buildTieshanPeak(THREE, Geo, mats) {
    var lm = Geo.getLandmarkById('tieshan_peak');
    var group = new THREE.Group();
    group.name = lm.id;
    var peaks = [
      { wx: lm.x, wz: lm.z, rx: 320, rz: 260, drop: 48, boost: 22, seed: 1.1, mat: mats.mountainRock },
      { wx: 3520, wz: 3080, rx: 250, rz: 210, drop: 42, boost: 18, seed: 2.4, mat: mats.mountainForest },
      { wx: 2780, wz: 3820, rx: 245, rz: 205, drop: 42, boost: 18, seed: 3.7, mat: mats.mountainForest },
      { wx: 3335, wz: 3265, rx: 190, rz: 165, drop: 36, boost: 12, seed: 4.5, mat: mats.mountainForest },
      { wx: 2965, wz: 3635, rx: 190, rz: 165, drop: 36, boost: 12, seed: 5.2, mat: mats.mountainForest }
    ];

    for (var i = 0; i < peaks.length; i++) {
      var pk = peaks[i];
      var mGeo = createMountainSummitGeometry(THREE, Geo, pk.wx, pk.wz, pk.rx, pk.rz, pk.drop, pk.boost, pk.seed);
      var mMesh = new THREE.Mesh(mGeo, pk.mat);
      mMesh.receiveShadow = true;
      mMesh.castShadow = false;
      group.add(mMesh);
    }
    return group;
  }

  // ---------------------------------------------------------------------------
  // 模块主入口 build(scene, context)
  // ---------------------------------------------------------------------------
  function build(scene, context) {
    var THREE = global.THREE;
    var Geo = (context && context.geo) || MianhuApp.Geo;
    var Textures = (context && context.textures) || MianhuApp.Textures;

    var group = new THREE.Group();
    group.name = 'landmarks_group';

    var colliders = [];
    var nightEmitters = {
      lights: [],
      emissiveMaterials: []
    };

    var atlas = createPlaqueAtlas(THREE);

    var lanternMat = new THREE.MeshStandardMaterial({
      color: 0xd93526,
      emissive: new THREE.Color(0xff5a28),
      emissiveIntensity: 0.15,
      roughness: 0.4,
      vertexColors: false
    });
    var warmWindowMat = new THREE.MeshStandardMaterial({
      color: 0x3b4d5e,
      emissive: new THREE.Color(0xffcf78),
      emissiveIntensity: 0.05,
      roughness: 0.3,
      vertexColors: false
    });
    var stainedGlassMat = new THREE.MeshStandardMaterial({
      color: 0x456b92,
      emissive: new THREE.Color(0xffcf78),
      emissiveIntensity: 0.05,
      roughness: 0.25,
      metalness: 0.1,
      vertexColors: false
    });
    var glassCurtainMat = Textures.getMaterial('glass_curtain', {
      repeatX: 2,
      repeatY: 1,
      roughness: 0.25,
      metalness: 0.35
    });

    function getTexMat(key, fallbackKey, opts) {
      var useKey = (Textures.hasTexture && Textures.hasTexture(key)) ? key : fallbackKey;
      return Textures.getMaterial(useKey, opts);
    }

    var campusV2Mat = getTexMat('campus_facade_v2', 'campus_facade', { repeatX: 3, repeatY: 2, roughness: 0.72 });
    var civicBayMat = getTexMat('civic_window_bay', 'modern_facade_warm', { repeatX: 3, repeatY: 2, roughness: 0.72 });
    var hospitalMat = getTexMat('hospital_facade', 'modern_facade_grey', { repeatX: 3, repeatY: 2, roughness: 0.72 });

    nightEmitters.emissiveMaterials.push(
      { material: lanternMat, dayIntensity: 0.15, duskIntensity: 2.4 },
      { material: warmWindowMat, dayIntensity: 0.05, duskIntensity: 1.75 },
      { material: stainedGlassMat, dayIntensity: 0.05, duskIntensity: 1.55 },
      { material: glassCurtainMat, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: campusV2Mat, dayIntensity: 0.0, duskIntensity: 1.30 },
      { material: civicBayMat, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: hospitalMat, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: atlas.material, dayIntensity: 0.08, duskIntensity: 0.55 }
    );

    var mats = {
      sanhetuWall: Textures.getMaterial('sanhetu_wall', { repeatX: 2, repeatY: 1, roughness: 0.88 }),
      whiteWall: Textures.getMaterial('white_plaster', { repeatX: 2, repeatY: 1, roughness: 0.88 }),
      greyTile: Textures.getMaterial('grey_tile', { repeatX: 2, repeatY: 2, roughness: 0.86 }),
      greyBrick: Textures.getMaterial('grey_brick', { repeatX: 2, repeatY: 2, roughness: 0.88 }),
      redBrick: Textures.getMaterial('red_brick', { repeatX: 2, repeatY: 2, roughness: 0.85 }),
      qianci: Textures.getMaterial('qianci_trim', { repeatX: 3, repeatY: 1, roughness: 0.45 }),
      stonePaving: Textures.getMaterial('stone_paving', { repeatX: 6, repeatY: 6, roughness: 0.86 }),
      parkPaving: Textures.getMaterial('park_paving', { repeatX: 4, repeatY: 4, roughness: 0.86 }),
      granite: Textures.getMaterial('granite', { repeatX: 2, repeatY: 2, roughness: 0.74 }),
      graniteBlock: getTexMat('granite_block', 'granite', { repeatX: 2, repeatY: 2, roughness: 0.78 }),
      floralTile: getTexMat('floral_cement_tile', 'qianci_trim', { repeatX: 2, repeatY: 1, roughness: 0.65 }),
      nanyangDado: getTexMat('floral_cement_tile', 'qianci_trim', { color: 0xe6d4a4, repeatX: 1, repeatY: 1, roughness: 0.72 }),
      hexBrick: getTexMat('hex_red_brick', 'red_brick', { repeatX: 4, repeatY: 4, roughness: 0.84 }),
      dripGreen: getTexMat('glazed_drip_green', 'qianci_trim', { repeatX: 1, repeatY: 1, roughness: 0.42 }),
      dripGold: getTexMat('glazed_drip_gold', 'qianci_trim', { repeatX: 1, repeatY: 1, roughness: 0.42 }),
      latticeDoor: getTexMat('lattice_wood_door', 'wood_dark', { repeatX: 1, repeatY: 1, roughness: 0.64 }),
      stoneRelief: getTexMat('stone_relief_panel', 'granite', { repeatX: 1, repeatY: 1, roughness: 0.76 }),
      darkWood: Textures.getMaterial('wood_dark', { repeatX: 1, repeatY: 1, roughness: 0.72 }),
      goldenWood: Textures.getMaterial('wood_dark', { color: 0xe4a53d, repeatX: 1, repeatY: 1, roughness: 0.58 }),
      asphalt: Textures.getMaterial('asphalt', { repeatX: 4, repeatY: 2, roughness: 0.84 }),
      trackRed: Textures.getMaterial('track_red', { repeatX: 1, repeatY: 1, roughness: 0.85, side: THREE.DoubleSide }),
      campusFacadeV2: campusV2Mat,
      civicBay: civicBayMat,
      hospitalFacade: hospitalMat,
      glassCurtain: glassCurtainMat,
      warmWindow: warmWindowMat,
      stainedGlass: stainedGlassMat,
      lantern: lanternMat,
      redWood: new THREE.MeshStandardMaterial({ color: 0x82241e, roughness: 0.65, vertexColors: false }),
      blueBracket: new THREE.MeshStandardMaterial({ color: 0x22517d, roughness: 0.62, vertexColors: false }),
      bronze: new THREE.MeshStandardMaterial({ color: 0x625036, roughness: 0.48, metalness: 0.65, vertexColors: false }),
      goldAccent: new THREE.MeshStandardMaterial({ color: 0xdba83b, roughness: 0.35, metalness: 0.7, vertexColors: false }),
      lawn: new THREE.MeshStandardMaterial({ color: 0x4c873f, roughness: 0.9, vertexColors: false }),
      terracotta: new THREE.MeshStandardMaterial({ color: 0x904e38, roughness: 0.78, vertexColors: false }),
      orangeCream: new THREE.MeshStandardMaterial({ color: 0xd87a46, roughness: 0.78, vertexColors: false }),
      redFlag: new THREE.MeshStandardMaterial({ color: 0xc92522, roughness: 0.72, vertexColors: false }),
      metalSilver: new THREE.MeshStandardMaterial({ color: 0xb6c0ca, roughness: 0.35, metalness: 0.75, vertexColors: false }),
      metalRoofBlue: new THREE.MeshStandardMaterial({ color: 0x3b678c, roughness: 0.42, metalness: 0.55, vertexColors: false }),
      darkIron: new THREE.MeshStandardMaterial({ color: 0x262a30, roughness: 0.52, metalness: 0.48, vertexColors: false }),
      poolWater: new THREE.MeshStandardMaterial({ color: 0x2f7d82, roughness: 0.18, metalness: 0.2, vertexColors: false }),
      whiteLine: new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.7, vertexColors: false }),
      darkWheel: new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.9, vertexColors: false }),
      mountainRock: Textures.getMaterial('granite', { color: 0x5c6650, repeatX: 6, repeatY: 6, roughness: 0.94 }),
      mountainForest: new THREE.MeshStandardMaterial({ color: 0x375f31, roughness: 0.94, metalness: 0.02, vertexColors: false })
    };

    var merger = createMaterialMerger(THREE);

    function registerLandmark(id, builtGroup, extraWorldBoxes) {
      var regGroup = new THREE.Group();
      regGroup.name = builtGroup.name || id;
      regGroup.position.copy(builtGroup.position);
      regGroup.rotation.copy(builtGroup.rotation);
      regGroup.scale.copy(builtGroup.scale);

      var lights = [];
      builtGroup.traverse(function (obj) {
        if (obj.isLight) {
          lights.push(obj);
        }
      });
      builtGroup.updateMatrixWorld(true);
      var invReg = new THREE.Matrix4().copy(builtGroup.matrixWorld).invert();
      var wPos = new THREE.Vector3();
      for (var li = 0; li < lights.length; li++) {
        var lt = lights[li];
        lt.getWorldPosition(wPos);
        wPos.applyMatrix4(invReg);
        lt.position.copy(wPos);
        regGroup.add(lt);
      }

      merger.absorbGroup(builtGroup, regGroup, extraWorldBoxes);
      group.add(regGroup);

      if (context && context.landmarkers) {
        context.landmarkers[id] = regGroup;
      }
      return regGroup;
    }

    var builderList = [
      ['guo_mansion', buildGuoMansion],
      ['yongchang_temple', buildYongchangTemple],
      ['xingdao_academy', buildXingdaoAcademy],
      ['hong_ancestral', buildHongAncestral],
      ['chapel_huaguo', buildChapelAndHuaguo],
      ['town_gov', buildTownGov],
      ['mianhu_school', buildMianhuSchool],
      ['people_plaza', buildPeoplePlaza],
      ['bus_station', buildBusStation],
      ['mianhu_second_school', buildMianhuSecondSchool],
      ['overseas_hospital', buildOverseasHospital]
    ];

    for (var bi = 0; bi < builderList.length; bi++) {
      var id = builderList[bi][0];
      var built = builderList[bi][1](THREE, Geo, atlas.addPlaque, mats, colliders, nightEmitters);
      registerLandmark(id, built);
    }

    // L4: 云湖湖心常月亭、环岛石栏、游船码头
    var l4Extra = [];
    if (context && context.landmarkers && context.landmarkers.yunhu_bridge) {
      context.landmarkers.yunhu_bridge.updateMatrixWorld(true);
      l4Extra.push(new THREE.Box3().setFromObject(context.landmarkers.yunhu_bridge));
    }
    var l4Built = buildYunhuIslandAndPavilion(THREE, Geo, atlas.addPlaque, mats, colliders, nightEmitters);
    registerLandmark('yunhu_bridge', l4Built, l4Extra);

    // P1: 铁山（笔架峰）
    var tieshanBuilt = buildTieshanPeak(THREE, Geo, mats);
    registerLandmark('tieshan_peak', tieshanBuilt);

    // 柴港心园口袋公园
    var chaigangBuilt = buildChaigangXinyuan(THREE, Geo, atlas.addPlaque, mats, colliders, nightEmitters);
    registerLandmark('chaigang_xinyuan', chaigangBuilt);

    var mergedGroup = new THREE.Group();
    mergedGroup.name = 'landmarks_merged';
    merger.flushTo(mergedGroup);
    group.add(mergedGroup);

    if (scene) {
      scene.add(group);
    }

    return {
      group: group,
      colliders: colliders,
      nightEmitters: nightEmitters
    };
  }

  MianhuApp.Landmarks = {
    build: build
  };
})(typeof window !== 'undefined' ? window : globalThis);
