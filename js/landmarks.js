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
  // 全局按材质合并批处理器（将地标群总 Draw Call 压缩至 <= 35）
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
  // 单图集牌匾工厂（4×8 = 32 槽位合并为 1 次 Draw Call）
  // ---------------------------------------------------------------------------
  function createPlaqueAtlas(THREE) {
    var COLS = 4;
    var ROWS = 8;
    var SLOT_W = 256;
    var SLOT_H = 128;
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
      gold_black:   { bg: '#1c1814', fg: '#f2ca52', border: '#d9a432' },
      red_gold:     { bg: '#8e1c18', fg: '#f8d86b', border: '#f2c84b' },
      stone_carved: { bg: '#b6b0a4', fg: '#26221e', border: '#756f65' },
      civic_blue:   { bg: '#1b4776', fg: '#ffffff', border: '#8ec0f2' }
    };

    function drawSlot(slotIdx, text, styleKey) {
      var st = STYLES[styleKey] || STYLES.gold_black;
      var col = slotIdx % COLS;
      var row = Math.floor(slotIdx / COLS);
      var x0 = col * SLOT_W;
      var y0 = row * SLOT_H;

      ctx.fillStyle = st.bg;
      ctx.fillRect(x0, y0, SLOT_W, SLOT_H);

      ctx.strokeStyle = st.border;
      ctx.lineWidth = 5;
      ctx.strokeRect(x0 + 6, y0 + 6, SLOT_W - 12, SLOT_H - 12);
      ctx.lineWidth = 2;
      ctx.strokeRect(x0 + 12, y0 + 12, SLOT_W - 24, SLOT_H - 24);

      ctx.fillStyle = st.fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var len = Math.max(Array.from(text).length, 1);
      var fSize = Math.floor(Math.min(SLOT_H * 0.50, (SLOT_W - 38) / len * 0.92));
      ctx.font = 'bold ' + fSize + 'px "STKaiti", "KaiTi", "Songti SC", "PingFang SC", "Microsoft YaHei", serif';
      ctx.fillText(text, x0 + SLOT_W * 0.5, y0 + SLOT_H * 0.52);
    }

    function getSlot(text, styleKey) {
      var key = text + '|' + (styleKey || 'gold_black');
      if (slots.has(key)) return slots.get(key);
      var idx = Math.min(nextSlot++, COLS * ROWS - 1);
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
      ['三乐堂', 'gold_black'],
      ['东征军纪念碑', 'stone_carved'],
      ['常月亭', 'gold_black'],
      ['洪氏爱祖祠', 'gold_black'],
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
      var padU = 2.0 / W;
      var padV = 2.0 / H;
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
          // 侧面映射至牌匾边缘纯底色区域，避免串色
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
  // 潮汕传统建筑程序化构件工厂
  // ---------------------------------------------------------------------------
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

    var g = new THREE.Group();

    var backWall = new THREE.Mesh(new THREE.BoxGeometry(width, wallH, 0.42), wallMat);
    backWall.position.set(0, baseY + wallH * 0.5, -depth * 0.5 + 0.21);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    g.add(backWall);

    var dadoBack = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, 1.05, 0.48), mats.granite);
    dadoBack.position.set(0, baseY + 0.525, -depth * 0.5 + 0.21);
    g.add(dadoBack);

    for (var s = -1; s <= 1; s += 2) {
      var sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.42, wallH, depth), wallMat);
      sideWall.position.set(s * (width * 0.5 - 0.21), baseY + wallH * 0.5, 0);
      sideWall.castShadow = true;
      sideWall.receiveShadow = true;
      g.add(sideWall);

      var dadoSide = new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.05, depth + 0.06), mats.granite);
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
      var colGeo = new THREE.CylinderGeometry(0.18, 0.21, wallH, 10);
      var baseGeo = new THREE.CylinderGeometry(0.28, 0.32, 0.36, 10);
      for (var c = 0; c <= colCount; c++) {
        var cx = -width * 0.5 + 0.6 + (c / colCount) * (width - 1.2);
        var col = new THREE.Mesh(colGeo, mats.redWood);
        col.position.set(cx, baseY + wallH * 0.5, porchZ);
        col.castShadow = true;
        g.add(col);
        var pBase = new THREE.Mesh(baseGeo, mats.granite);
        pBase.position.set(cx, baseY + 0.18, porchZ);
        g.add(pBase);
      }
      var eaveBeam = new THREE.Mesh(new THREE.BoxGeometry(width - 0.4, 0.45, 0.38), opts.beamMat || mats.darkWood);
      eaveBeam.position.set(0, baseY + wallH - 0.25, porchZ);
      g.add(eaveBeam);
    } else {
      var doorW = Math.min(3.4, width * 0.25);
      var sideW = (width - doorW) * 0.5;
      for (var fs = -1; fs <= 1; fs += 2) {
        var fWall = new THREE.Mesh(new THREE.BoxGeometry(sideW, wallH, 0.4), frontMat);
        fWall.position.set(fs * (doorW * 0.5 + sideW * 0.5), baseY + wallH * 0.5, porchZ);
        fWall.castShadow = true;
        fWall.receiveShadow = true;
        g.add(fWall);
      }
      var lintelH = Math.max(0.9, wallH - 2.9);
      var fLintel = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.4, lintelH, 0.42), frontMat);
      fLintel.position.set(0, baseY + wallH - lintelH * 0.5, porchZ);
      g.add(fLintel);
    }

    var swallowLift = withSwallowtail ? (opts.swallowLift != null ? opts.swallowLift : 0.48) : 0.08;
    var roofGeo = createChaoshanRoofGeometry(THREE, width, depth, ridgeH, {
      overhangX: opts.overhangX != null ? opts.overhangX : 0.55,
      overhangZ: opts.overhangZ != null ? opts.overhangZ : 0.85,
      sag: 0.22,
      swallowLift: swallowLift
    });
    var roofMesh = new THREE.Mesh(roofGeo, mats.greyTile);
    roofMesh.position.y = baseY + wallH;
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    g.add(roofMesh);

    var ridgeLen = width + (opts.overhangX != null ? opts.overhangX * 1.4 : 0.8);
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

  function addStoneLion(THREE, parent, x, y, z, mats) {
    var ped = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.05, 1.15), mats.granite);
    ped.position.set(x, y + 0.525, z);
    ped.castShadow = true;
    ped.receiveShadow = true;
    parent.add(ped);

    var body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.68, 0.82), mats.granite);
    body.position.set(x, y + 1.38, z - 0.05);
    body.castShadow = true;
    parent.add(body);

    var head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.36, 0), mats.granite);
    head.position.set(x, y + 1.88, z + 0.22);
    head.castShadow = true;
    parent.add(head);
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

    var wallOpt = { wallMat: mats.sanhetuWall, frontWallMat: mats.sanhetuWall };

    // 前阳埕低矮石围栏与旗杆石墩 (Z ∈ [+26, +42])
    for (var s = -1; s <= 1; s += 2) {
      var lowWall = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.75, 16), mats.granite);
      lowWall.position.set(s * 23.6, topY + 0.375, 34);
      group.add(lowWall);

      var frontCurb = new THREE.Mesh(new THREE.BoxGeometry(15.5, 0.75, 0.45), mats.granite);
      frontCurb.position.set(s * 15.8, topY + 0.375, 41.7);
      group.add(frontCurb);

      // 阳埕花岗岩旗杆夹/石墩
      var pier = new THREE.Mesh(new THREE.BoxGeometry(1.05, 2.2, 1.05), mats.granite);
      pier.position.set(s * 11.2, topY + 1.1, 31.2);
      pier.castShadow = true;
      group.add(pier);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, s * 11.2, 31.2, 0.6, 0.6, topY, topY + 2.2);

      // 门前一对石狮
      addStoneLion(THREE, group, s * 3.1, topY, 27.4, mats);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, s * 3.1, 27.4, 0.6, 0.6, topY, topY + 2.2);
    }

    // 半月泮池（风水半月池，位于阳埕正中 Z = +31.2 .. +37.0）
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
    var pondRim = new THREE.Mesh(rimGeo, mats.granite);
    pondRim.position.set(0, topY + 0.48, pondZ);
    pondRim.receiveShadow = true;
    pondRim.castShadow = true;
    group.add(pondRim);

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

    var screenBase = new THREE.Mesh(new THREE.BoxGeometry(13.0, 0.75, 0.85), mats.granite);
    screenBase.position.set(0, topY + 0.375, screenZ);
    group.add(screenBase);

    var screenRoof = new THREE.Mesh(
      createChaoshanRoofGeometry(THREE, 12.6, 0.9, 0.85, { overhangX: 0.35, overhangZ: 0.35, sag: 0.05, swallowLift: 0.24 }),
      mats.greyTile
    );
    screenRoof.position.set(0, topY + 3.6, screenZ);
    screenRoof.castShadow = true;
    group.add(screenRoof);

    var screenCrest = new THREE.Mesh(new THREE.BoxGeometry(12.8, 0.22, 0.26), mats.qianci);
    screenCrest.position.set(0, topY + 4.5, screenZ);
    group.add(screenCrest);

    var screenMedallion = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 0.72, 16), mats.qianci);
    screenMedallion.rotation.x = Math.PI * 0.5;
    screenMedallion.position.set(0, topY + 2.1, screenZ);
    group.add(screenMedallion);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, screenZ, 6.4, 0.5, topY, topY + 4.6);

    // 五落中轴正座：四进三天井 + 后座二层琼楼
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

    // 第五落：二层琼楼 (Z = -32.0, 总高 ~14.2m)
    var qlW = 23.2;
    var qlD = 14.0;
    var qlWallH = 9.4;
    var qlRidgeH = 3.8;
    var qlZ = -32.0;

    var qlBody = new THREE.Mesh(new THREE.BoxGeometry(qlW, qlWallH, qlD - 2.4), mats.sanhetuWall);
    qlBody.position.set(0, topY + qlWallH * 0.5, qlZ - 1.2);
    qlBody.castShadow = true;
    qlBody.receiveShadow = true;
    group.add(qlBody);

    var qlPlinth = new THREE.Mesh(new THREE.BoxGeometry(qlW + 0.5, 1.4, qlD + 0.4), mats.granite);
    qlPlinth.position.set(0, topY + 0.7, qlZ);
    group.add(qlPlinth);

    var verandaFloor = new THREE.Mesh(new THREE.BoxGeometry(qlW - 0.6, 0.35, 2.8), mats.darkWood);
    verandaFloor.position.set(0, topY + 4.7, qlZ + qlD * 0.5 - 1.1);
    group.add(verandaFloor);

    var verandaRail = new THREE.Mesh(new THREE.BoxGeometry(qlW - 0.8, 0.95, 0.24), mats.redWood);
    verandaRail.position.set(0, topY + 5.3, qlZ + qlD * 0.5 - 0.12);
    group.add(verandaRail);

    for (var vc = -2; vc <= 2; vc++) {
      var vCol = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, qlWallH, 10), mats.redWood);
      vCol.position.set(vc * 4.7, topY + qlWallH * 0.5, qlZ + qlD * 0.5 - 0.2);
      vCol.castShadow = true;
      group.add(vCol);
    }

    for (var qs = -1; qs <= 1; qs += 2) {
      var qGable = new THREE.Mesh(createGableFillGeometry(THREE, qlD, topY + qlWallH, qlRidgeH), mats.sanhetuWall);
      qGable.position.x = qs * (qlW * 0.5 - 0.22);
      qGable.castShadow = true;
      group.add(qGable);

      var qWx = buildWuxingGableWall(THREE, qlD, topY + qlWallH, qlRidgeH, mats.sanhetuWall, mats.qianci);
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

    var qlRidge = new THREE.Mesh(new THREE.BoxGeometry(qlW + 1.0, 0.45, 0.52), mats.qianci);
    qlRidge.position.set(0, topY + qlWallH + qlRidgeH + 0.16, qlZ);
    qlRidge.castShadow = true;
    group.add(qlRidge);

    for (var qts = -1; qts <= 1; qts += 2) {
      var qTail = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.38, 0.38), mats.qianci);
      qTail.position.set(qts * (qlW * 0.5 + 0.65), topY + qlWallH + qlRidgeH + 0.65, qlZ);
      qTail.rotation.z = qts * 0.58;
      group.add(qTail);
    }

    addPlaque(group, '去天尺五', 'gold_black', 5.2, 1.55, 0, topY + 7.95, qlZ + qlD * 0.5 - 2.3);
    addLantern(THREE, group, -3.5, topY + 7.4, qlZ + qlD * 0.5 - 0.35, mats.lantern, 1.2);
    addLantern(THREE, group, 3.5, topY + 7.4, qlZ + qlD * 0.5 - 0.35, mats.lantern, 1.2);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, qlZ, qlW * 0.5, qlD * 0.5, topY, topY + 14.0);

    // 两侧双排从厝与四条花巷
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
            var archBar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.9, 0.45), mats.sanhetuWall);
            archBar.position.set(sideSign * laneX, topY + 3.45, 25.0);
            group.add(archBar);
            var archCap = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.25, 0.75), mats.greyTile);
            archCap.position.set(sideSign * laneX, topY + 3.98, 25.0);
            group.add(archCap);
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
  // 四座并排潮式硬山庙宇 + 永昌门古寨门 + 流芳亭 + 衔接湖滨西路与云湖古桥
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

    // 平整石板引道衔接至湖滨西路与云湖古桥北口（不阻塞道路通行）
    var approachApron = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.45, 19.0), mats.stonePaving);
    approachApron.position.set(0, fp.minY + (topY - fp.minY) * 0.5 - 0.12, 27.5);
    approachApron.receiveShadow = true;
    group.add(approachApron);

    // 四联体并排潮式硬山庙宇：玄天古庙、云湖庵、天后宫、云湖境庵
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
        swallowLift: 0.72,
        overhangX: 0.42,
        overhangZ: 0.85,
        wallMat: mats.sanhetuWall,
        frontWallMat: mats.granite
      }, mats);
      bayHall.position.set(bs.x, 0, -7.8);
      group.add(bayHall);

      // 屋脊双层嵌瓷装饰带
      var subCrest = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.24, 0.36), mats.qianci);
      subCrest.position.set(bs.x, topY + bs.h + bs.r + 0.42, -7.8);
      group.add(subCrest);

      // 石雕前壁浮雕花格与朱红门柱
      for (var fs = -1; fs <= 1; fs += 2) {
        var carvePanel = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 0.22), mats.qianci);
        carvePanel.position.set(bs.x + fs * 2.9, topY + 2.35, -1.05);
        group.add(carvePanel);
      }
      var porchColL = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, bs.h, 8), mats.redWood);
      porchColL.position.set(bs.x - 1.5, topY + bs.h * 0.5, -0.65);
      group.add(porchColL);
      var porchColR = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, bs.h, 8), mats.redWood);
      porchColR.position.set(bs.x + 1.5, topY + bs.h * 0.5, -0.65);
      group.add(porchColR);

      addPlaque(group, bs.name, bs.style, 2.8, 0.82, bs.x, topY + bs.h - 0.65, -0.82);
      addLantern(THREE, group, bs.x - 1.35, topY + 3.0, -0.55, mats.lantern, 0.9);
      addLantern(THREE, group, bs.x + 1.35, topY + 3.0, -0.55, mats.lantern, 0.9);
    }

    // 主匾悬于中间联体上方
    addPlaque(group, '永昌古庙', 'red_gold', 4.4, 1.15, 0, topY + 6.1, -0.75);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -7.8, 20.5, 6.9, topY, topY + 8.5);

    // 前埕香炉 (Z = +4.8)
    var burnerBase = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.25, 0.65, 8), mats.granite);
    burnerBase.position.set(0, topY + 0.325, 4.8);
    group.add(burnerBase);
    var burnerBody = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.66, 1.05, 12), mats.bronze);
    burnerBody.position.set(0, topY + 1.18, 4.8);
    burnerBody.castShadow = true;
    group.add(burnerBody);
    var ember = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.10, 12), mats.lantern);
    ember.position.set(0, topY + 1.72, 4.8);
    group.add(ember);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 4.8, 1.25, 1.25, topY, topY + 2.0);

    // 门前一对石狮 (Z = +12.5)
    for (var s = -1; s <= 1; s += 2) {
      addStoneLion(THREE, group, s * 4.2, topY, 12.2, mats);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, s * 4.2, 12.2, 0.6, 0.6, topY, topY + 2.1);
    }

    // 永昌门古寨门牌楼 (Z = +16.0, 面向湖滨西路与云湖古桥)
    var gateZ = 16.0;
    for (var gs = -1; gs <= 1; gs += 2) {
      var gPier = new THREE.Mesh(new THREE.BoxGeometry(1.4, 4.4, 1.8), mats.granite);
      gPier.position.set(gs * 3.6, topY + 2.2, gateZ);
      gPier.castShadow = true;
      group.add(gPier);

      var sideWall = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2.6, 0.6), mats.sanhetuWall);
      sideWall.position.set(gs * 7.4, topY + 1.3, gateZ);
      sideWall.castShadow = true;
      group.add(sideWall);

      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, gs * 6.8, gateZ, 3.8, 0.9, topY, topY + 4.4);
    }
    var gateBeam = new THREE.Mesh(new THREE.BoxGeometry(9.2, 1.25, 1.9), mats.granite);
    gateBeam.position.set(0, topY + 4.5, gateZ);
    gateBeam.castShadow = true;
    group.add(gateBeam);

    var gateRoof = new THREE.Mesh(
      createChaoshanRoofGeometry(THREE, 9.6, 2.2, 1.65, { overhangX: 0.65, overhangZ: 0.55, sag: 0.14, swallowLift: 0.52 }),
      mats.greyTile
    );
    gateRoof.position.set(0, topY + 5.1, gateZ);
    gateRoof.castShadow = true;
    group.add(gateRoof);

    var gateRidge = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.3, 0.36), mats.qianci);
    gateRidge.position.set(0, topY + 6.82, gateZ);
    group.add(gateRidge);

    addPlaque(group, '永昌门', 'stone_carved', 3.0, 0.85, 0, topY + 4.52, gateZ + 1.0);
    addLantern(THREE, group, -2.2, topY + 3.6, gateZ + 1.05, mats.lantern, 1.0);
    addLantern(THREE, group, 2.2, topY + 3.6, gateZ + 1.05, mats.lantern, 1.0);

    // 流芳亭（前埕东侧古亭 X = +14.8, Z = +10.2）
    var lfX = 14.8;
    var lfZ = 10.2;
    var lfBase = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.5, 0.45, 6), mats.granite);
    lfBase.position.set(lfX, topY + 0.225, lfZ);
    group.add(lfBase);

    for (var li = 0; li < 6; li++) {
      var la = (li / 6) * Math.PI * 2;
      var lCol = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.1, 8), mats.granite);
      lCol.position.set(lfX + Math.cos(la) * 2.35, topY + 0.45 + 1.55, lfZ + Math.sin(la) * 2.35);
      lCol.castShadow = true;
      group.add(lCol);
    }
    var lfRoof = new THREE.Mesh(new THREE.ConeGeometry(3.5, 1.85, 6), mats.greyTile);
    lfRoof.position.set(lfX, topY + 4.42, lfZ);
    lfRoof.castShadow = true;
    group.add(lfRoof);
    var lfFinial = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), mats.goldAccent);
    lfFinial.position.set(lfX, topY + 5.45, lfZ);
    group.add(lfFinial);
    addPlaque(group, '流芳亭', 'gold_black', 1.8, 0.56, lfX, topY + 3.55, lfZ + 2.45);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, lfX, lfZ, 2.8, 2.8, topY, topY + 5.5);

    var light = new THREE.PointLight(0xffaa44, 0, 44, 1.8);
    light.position.set(0, topY + 4.5, 8.0);
    group.add(light);
    nightEmitters.lights.push(light);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L3: 兴道书院（三乐堂）(446, 28), rotY = 0.68
  // 真半圆砖拱三开间中西合璧门楼 + 院内三进三乐堂 + 东征军纪念碑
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

    // 中间主半圆砖拱门洞 (净宽 3.6m, 拱肩 y=3.2m, 拱顶 y=5.0m)
    var mainHole = new THREE.Path();
    var mr = 1.8;
    var mSpring = 3.2;
    mainHole.moveTo(-mr, 0);
    mainHole.lineTo(-mr, mSpring);
    mainHole.absarc(0, mSpring, mr, Math.PI, 0, true);
    mainHole.lineTo(mr, 0);
    mainHole.closePath();
    archShape.holes.push(mainHole);

    // 左右两侧半圆券拱门/窗洞 (中心 x = ±5.0, 半径 1.15m)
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

    // 真实半圆弧白灰券拱线脚（Archivolts）与壁柱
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

    for (var ti = 0; ti < sideCenters.length; ti++) {
      var sideTrim = new THREE.Mesh(makeArchTrim(sideCenters[ti], sSpring, sr, sr + 0.26), mats.whiteWall);
      sideTrim.castShadow = true;
      gateGroup.add(sideTrim);

      // 侧拱窗半高花岗岩矮墙栏
      var lowSill = new THREE.Mesh(new THREE.BoxGeometry(sr * 2, 1.05, 0.45), mats.granite);
      lowSill.position.set(sideCenters[ti], 0.525, 0);
      gateGroup.add(lowSill);
    }

    // 西式白灰壁柱、檐口与弧形巴洛克山花
    var pilasterXs = [-7.7, -2.6, 2.6, 7.7];
    for (var px = 0; px < pilasterXs.length; px++) {
      var pil = new THREE.Mesh(new THREE.BoxGeometry(0.65, gh, gd + 0.28), mats.whiteWall);
      pil.position.set(pilasterXs[px], gh * 0.5, 0);
      gateGroup.add(pil);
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

    addPlaque(gateGroup, '兴道书院', 'stone_carved', 4.2, 1.15, 0, 6.25, gd * 0.5 + 0.16);
    addLantern(THREE, gateGroup, -2.2, 4.4, gd * 0.5 + 0.25, mats.lantern, 0.95);
    addLantern(THREE, gateGroup, 2.2, 4.4, gd * 0.5 + 0.25, mats.lantern, 0.95);
    group.add(gateGroup);

    // 砖拱门楼碰撞体（留出中间 3.6m 主拱门可穿行）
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

    // B. 东征军指挥部纪念碑 (前庭东侧 X = +8.5, Z = +9.2)
    var stX = 8.5;
    var stZ = 9.2;
    var stBase = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.65, 1.8), mats.granite);
    stBase.position.set(stX, topY + 0.325, stZ);
    group.add(stBase);
    var stBody = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.75, 0.42), mats.granite);
    stBody.position.set(stX, topY + 2.0, stZ);
    stBody.castShadow = true;
    group.add(stBody);
    addPlaque(group, '东征军纪念碑', 'stone_carved', 1.5, 0.55, stX, topY + 2.2, stZ + 0.25);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, stX, stZ, 1.35, 0.95, topY, topY + 3.4);

    // C. 内部三进潮汕三乐堂合院：前过厅 + 东西斋舍 + 中进三乐堂 + 后进讲堂
    var hallWallOpt = { wallMat: mats.sanhetuWall, frontWallMat: mats.sanhetuWall };
    for (var xs = -1; xs <= 1; xs += 2) {
      var wing = buildChaoshanHall(THREE, Object.assign({
        width: 5.0, depth: 20.0, wallH: 3.9, ridgeH: 1.6, baseY: topY, openFront: false, withWuxing: true, withSwallowtail: false
      }, hallWallOpt), mats);
      wing.position.set(xs * 13.0, 0, -2.5);
      group.add(wing);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, xs * 13.0, -2.5, 2.5, 10.0, topY, topY + 5.6);
    }

    var frontPav = buildChaoshanHall(THREE, Object.assign({
      width: 20.0, depth: 5.6, wallH: 4.2, ridgeH: 2.0, baseY: topY, openFront: true, swallowLift: 0.42
    }, hallWallOpt), mats);
    frontPav.position.z = 5.5;
    group.add(frontPav);

    var midHall = buildChaoshanHall(THREE, Object.assign({
      width: 20.5, depth: 7.4, wallH: 4.9, ridgeH: 2.5, baseY: topY, openFront: true, swallowLift: 0.55
    }, hallWallOpt), mats);
    midHall.position.z = -3.8;
    group.add(midHall);
    addPlaque(group, '三乐堂', 'gold_black', 3.4, 1.0, 0, topY + 3.95, 0.05);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -7.2, 10.0, 0.5, topY, topY + 6.0);

    var rearHall = buildChaoshanHall(THREE, Object.assign({
      width: 22.0, depth: 8.2, wallH: 5.3, ridgeH: 2.7, baseY: topY + 0.25, openFront: true, swallowLift: 0.62
    }, hallWallOpt), mats);
    rearHall.position.z = -15.2;
    group.add(rearHall);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -15.2, 11.0, 4.1, topY, topY + 8.5);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L4: 云湖公园湖心岛常月亭 + 环岛石栏 + 石桌凳 + 游船码头
  // 动态读取 Geo.YUNHU.islandPoly 几何质心 (~(343.6, 404.2))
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

    // 1. 湖心岛八角重檐常月亭（放置于岛屿真实质心）
    var pav = new THREE.Group();
    pav.name = 'changyue_pavilion';
    pav.position.set(sx, 0, sz);

    var plinthH = sunTopY - botSunY;
    var octPlinth = new THREE.Mesh(new THREE.CylinderGeometry(6.0, 6.4, plinthH, 8), mats.granite);
    octPlinth.position.y = botSunY + plinthH * 0.5;
    octPlinth.receiveShadow = true;
    octPlinth.castShadow = true;
    pav.add(octPlinth);

    var stepDeck = new THREE.Mesh(new THREE.CylinderGeometry(5.1, 5.4, 0.28, 8), mats.granite);
    stepDeck.position.y = sunTopY + 0.14;
    stepDeck.receiveShadow = true;
    pav.add(stepDeck);

    var deckY = sunTopY + 0.28;
    var colRadius = 4.15;
    var colH = 3.55;
    var colGeo = new THREE.CylinderGeometry(0.16, 0.19, colH, 10);
    var seatGeo = new THREE.BoxGeometry(2.6, 0.48, 0.42);

    for (var i = 0; i < 8; i++) {
      var ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      var cx = Math.cos(ang) * colRadius;
      var cz = Math.sin(ang) * colRadius;
      var col = new THREE.Mesh(colGeo, mats.redWood);
      col.position.set(cx, deckY + colH * 0.5, cz);
      col.castShadow = true;
      pav.add(col);
      addLocalObb(colliders, sx, sz, 0, cx, cz, 0.28, 0.28, deckY, deckY + colH);

      if (i % 2 === 1) {
        var nextAng = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
        var midAng = (ang + nextAng) * 0.5;
        var seat = new THREE.Mesh(seatGeo, mats.granite);
        seat.position.set(Math.cos(midAng) * (colRadius - 0.1), deckY + 0.3, Math.sin(midAng) * (colRadius - 0.1));
        seat.rotation.y = -midAng + Math.PI * 0.5;
        pav.add(seat);
      }
    }

    var lowerEave = new THREE.Mesh(new THREE.ConeGeometry(6.3, 1.85, 8, 1, false), mats.greyTile);
    lowerEave.position.y = deckY + colH + 0.72;
    lowerEave.rotation.y = Math.PI / 8;
    lowerEave.castShadow = true;
    lowerEave.receiveShadow = true;
    pav.add(lowerEave);

    var drum = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 3.0, 1.35, 8), mats.redWood);
    drum.position.y = deckY + colH + 1.55;
    drum.rotation.y = Math.PI / 8;
    pav.add(drum);

    var upperEave = new THREE.Mesh(new THREE.ConeGeometry(4.35, 2.1, 8), mats.greyTile);
    upperEave.position.y = deckY + colH + 2.95;
    upperEave.rotation.y = Math.PI / 8;
    upperEave.castShadow = true;
    pav.add(upperEave);

    var finial = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), mats.goldAccent);
    finial.scale.set(1, 1.6, 1);
    finial.position.y = deckY + colH + 4.22;
    pav.add(finial);

    addPlaque(pav, '常月亭', 'gold_black', 2.2, 0.72, 0, deckY + colH + 0.18, colRadius + 0.25, 0);
    addPlaque(pav, '常月亭', 'gold_black', 2.2, 0.72, colRadius + 0.25, deckY + colH + 0.18, 0, Math.PI * 0.5);

    addLantern(THREE, pav, 0, deckY + colH - 0.35, 0, mats.lantern, 1.25);
    var pavLight = new THREE.PointLight(0xffb454, 0, 38, 1.8);
    pavLight.position.set(0, deckY + colH - 0.5, 0);
    pav.add(pavLight);
    nightEmitters.lights.push(pavLight);
    group.add(pav);

    // 2. 环岛花岗岩石栏（沿岛屿多边形内缩，留出北端九曲桥接口与东侧游船码头接口）
    var nPoly = islPoly.length - 1;
    var postGeo = new THREE.BoxGeometry(0.28, 0.95, 0.28);
    for (var pi = 0; pi < nPoly; pi++) {
      var a = islPoly[pi];
      var b = islPoly[(pi + 1) % nPoly];
      var ax = sx + (a[0] - sx) * 0.84;
      var az = sz + (a[1] - sz) * 0.84;
      var bx = sx + (b[0] - sx) * 0.84;
      var bz = sz + (b[1] - sz) * 0.84;
      var mx = (ax + bx) * 0.5;
      var mz = (az + bz) * 0.5;

      // 北侧九曲桥上岛口 (z < 373) 与东侧木码头口 (x > 352 && z ∈ [404, 422]) 留出通道
      if (mz < 373 || (mx > 351 && mz > 403 && mz < 423)) continue;

      var segLen = Math.hypot(bx - ax, bz - az);
      if (segLen < 1.0) continue;
      var yaw = Math.atan2(bx - ax, bz - az);
      var gyA = Math.max(Geo.getGroundHeight(ax, az), Geo.YUNHU.waterY + 0.45);
      var gyB = Math.max(Geo.getGroundHeight(bx, bz), Geo.YUNHU.waterY + 0.45);
      var gyM = (gyA + gyB) * 0.5;

      var rail = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.58, segLen), mats.granite);
      rail.position.set(mx, gyM + 0.38, mz);
      rail.rotation.y = yaw;
      rail.castShadow = true;
      group.add(rail);

      var post = new THREE.Mesh(postGeo, mats.granite);
      post.position.set(ax, gyA + 0.48, az);
      group.add(post);
    }

    // 3. 岛南游憩台石桌石凳 (centroid + (0, +19))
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

    // 4. 岛东亲水木码头与小游船
    var pierX = sx + 16.5;
    var pierZ = sz + 10.0;
    var pierDeckY = Geo.YUNHU.waterY + 0.42;
    var pierDeck = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.24, 3.6), mats.darkWood);
    pierDeck.position.set(pierX, pierDeckY, pierZ);
    pierDeck.rotation.y = -0.15;
    pierDeck.castShadow = true;
    pierDeck.receiveShadow = true;
    group.add(pierDeck);

    for (var px = -4.0; px <= 4.0; px += 4.0) {
      for (var pz = -1.4; pz <= 1.4; pz += 2.8) {
        var piling = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 2.6, 8), mats.darkWood);
        piling.position.set(pierX + px * Math.cos(-0.15) + pz * Math.sin(-0.15), pierDeckY - 1.1, pierZ - px * Math.sin(-0.15) + pz * Math.cos(-0.15));
        group.add(piling);
      }
    }

    // 3 艘停泊小游船（泊于湖面 y = 0.35）
    var boats = [
      { x: pierX + 6.2, z: pierZ - 2.6, rot: 0.45 },
      { x: pierX + 5.8, z: pierZ + 3.4, rot: -0.35 },
      { x: sx - 16.5, z: sz + 8.0, rot: 1.15 }
    ];
    for (var bi = 0; bi < boats.length; bi++) {
      var bt = boats[bi];
      var bGroup = new THREE.Group();
      bGroup.position.set(bt.x, Geo.YUNHU.waterY + 0.08, bt.z);
      bGroup.rotation.y = bt.rot;

      var hull = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.45, 4.2), mats.darkWood);
      hull.castShadow = true;
      bGroup.add(hull);
      var canopy = new THREE.Mesh(
        new THREE.CylinderGeometry(0.75, 0.75, 2.1, 10, 1, false, 0, Math.PI),
        mats.sanhetuWall
      );
      canopy.rotation.z = Math.PI * 0.5;
      canopy.rotation.y = Math.PI * 0.5;
      canopy.position.set(0, 0.25, 0);
      bGroup.add(canopy);
      group.add(bGroup);
    }

    return group;
  }

  // ---------------------------------------------------------------------------
  // L5: 洪氏爱祖祠 (204, -125), rotY = Math.PI/2 (坐西向东)
  // 五开间凹肚门楼 + 金漆梁架斗拱 + 花砖彩壁细节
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
      var sideFence = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.72, 10), mats.granite);
      sideFence.position.set(s * 15.6, topY + 0.36, 17.0);
      group.add(sideFence);
    }

    // 五开间凹肚门楼 (Z = +9.2)
    var frontGate = buildChaoshanHall(THREE, {
      width: 28,
      depth: 7.2,
      wallH: 4.7,
      ridgeH: 2.3,
      baseY: topY,
      openFront: false,
      swallowLift: 0.55,
      wallMat: mats.sanhetuWall,
      frontWallMat: mats.sanhetuWall
    }, mats);
    frontGate.position.z = 9.2;
    group.add(frontGate);

    // 凹肚廊门柱、金漆梁架斗拱与花砖壁饰彩带
    for (var fs = -1; fs <= 1; fs += 2) {
      var trimBand = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.68, 0.48), mats.qianci);
      trimBand.position.set(fs * 8.2, topY + 3.65, 12.65);
      group.add(trimBand);

      // 花砖窗饰镶嵌板
      var tilePanel = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.5, 0.24), mats.qianci);
      tilePanel.position.set(fs * 7.8, topY + 2.1, 12.75);
      group.add(tilePanel);
    }
    var goldLintel = new THREE.Mesh(new THREE.BoxGeometry(10.0, 0.42, 0.56), mats.goldAccent);
    goldLintel.position.set(0, topY + 4.35, 12.65);
    group.add(goldLintel);

    for (var bx = -9; bx <= 9; bx += 3) {
      var bracket = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.42, 0.65), mats.goldAccent);
      bracket.position.set(bx, topY + 4.55, 12.85);
      group.add(bracket);
    }

    addPlaque(group, '洪氏爱祖祠', 'gold_black', 3.8, 1.1, 0, topY + 3.55, 12.95);
    addLantern(THREE, group, -2.2, topY + 3.0, 13.0, mats.lantern, 1.05);
    addLantern(THREE, group, 2.2, topY + 3.0, 13.0, mats.lantern, 1.05);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, -7.8, 9.2, 6.2, 3.6, topY, topY + 6.0);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 7.8, 9.2, 6.2, 3.6, topY, topY + 6.0);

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

    // 后座五开间祖堂（硬山顶 + 金漆梁架）
    var rearHall = buildChaoshanHall(THREE, {
      width: 28,
      depth: 11.0,
      wallH: 5.4,
      ridgeH: 2.9,
      baseY: topY + 0.25,
      openFront: true,
      swallowLift: 0.62,
      wallMat: mats.sanhetuWall,
      beamMat: mats.goldAccent
    }, mats);
    rearHall.position.z = -11.5;
    group.add(rearHall);
    addPlaque(group, '爱祖祠', 'red_gold', 2.8, 0.85, 0, topY + 4.5, -6.2);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -11.5, 14.0, 5.5, topY, topY + 9.0);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L6: 棉湖基督教会礼拜堂 & 花果寺 (201, -372), rotY = +0.27 (解放路北侧，面朝南东南)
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

    for (var px = -1; px <= 1; px += 2) {
      for (var pz = -1; pz <= 1; pz += 2) {
        var pilaster = new THREE.Mesh(new THREE.BoxGeometry(0.65, cWallH, 0.65), mats.greyBrick);
        pilaster.position.set(px * (cw * 0.5 - 0.1), topY + cWallH * 0.5, pz * (cd * 0.5 - 0.1));
        chapelGroup.add(pilaster);
      }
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
    }

    var archDoor = new THREE.Mesh(new THREE.BoxGeometry(2.3, 3.3, 0.26), mats.darkWood);
    archDoor.position.set(0, topY + 1.65, cd * 0.5 + 0.06);
    chapelGroup.add(archDoor);
    var doorPeak = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.26, 12), mats.darkWood);
    doorPeak.rotation.x = Math.PI * 0.5;
    doorPeak.position.set(0, topY + 3.3, cd * 0.5 + 0.06);
    chapelGroup.add(doorPeak);

    for (var ws = -1; ws <= 1; ws += 2) {
      var frontWin = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.4, 0.22), mats.warmWindow);
      frontWin.position.set(ws * 3.8, topY + 3.1, cd * 0.5 + 0.05);
      chapelGroup.add(frontWin);

      for (var sw = -1; sw <= 1; sw++) {
        var sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.4, 1.15), mats.warmWindow);
        sideWin.position.set(ws * (cw * 0.5 + 0.05), topY + 3.1, sw * 4.0);
        chapelGroup.add(sideWin);
      }
    }

    var crossBase = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.9), mats.whiteWall);
    crossBase.position.set(0, topY + cWallH + cRidgeH + 0.2, cd * 0.5 - 0.5);
    chapelGroup.add(crossBase);
    var crossV = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.9, 0.22), mats.whiteWall);
    crossV.position.set(0, topY + cWallH + cRidgeH + 1.25, cd * 0.5 - 0.5);
    crossV.castShadow = true;
    chapelGroup.add(crossV);
    var crossH = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.22, 0.22), mats.whiteWall);
    crossH.position.set(0, topY + cWallH + cRidgeH + 1.65, cd * 0.5 - 0.5);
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
      width: 14.5, depth: 5.4, wallH: 4.0, ridgeH: 1.95, baseY: topY, openFront: false, swallowLift: 0.45, wallMat: mats.sanhetuWall
    }, mats);
    hFront.position.z = 3.8;
    huaguoGroup.add(hFront);
    addPlaque(huaguoGroup, '花果寺', 'red_gold', 2.8, 0.86, 0, topY + 3.15, 6.65);
    addLantern(THREE, huaguoGroup, -1.8, topY + 2.75, 6.75, mats.lantern, 0.95);
    addLantern(THREE, huaguoGroup, 1.8, topY + 2.75, 6.75, mats.lantern, 0.95);

    var hBurner = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.44, 0.82, 10), mats.bronze);
    hBurner.position.set(0, topY + 0.41, 8.1);
    huaguoGroup.add(hBurner);

    var hRear = buildChaoshanHall(THREE, {
      width: 15.0, depth: 6.8, wallH: 4.8, ridgeH: 2.4, baseY: topY, openFront: true, swallowLift: 0.52, wallMat: mats.sanhetuWall
    }, mats);
    hRear.position.z = -4.6;
    huaguoGroup.add(hRear);

    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, hx, -0.6, 7.5, 7.8, topY, topY + 7.5);
    group.add(huaguoGroup);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L7: 棉湖镇人民政府 (126, 545), rotY = Math.PI (+Z 局部朝向正北道江西路/迎宾路)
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

    // 对称前庭花坛 (Z = +14.5)
    for (var s = -1; s <= 1; s += 2) {
      var bedCurb = new THREE.Mesh(new THREE.BoxGeometry(18, 0.42, 9), mats.granite);
      bedCurb.position.set(s * 20, topY + 0.21, 14.5);
      group.add(bedCurb);
      var bedLawn = new THREE.Mesh(new THREE.BoxGeometry(16.8, 0.14, 7.8), mats.lawn);
      bedLawn.position.set(s * 20, topY + 0.46, 14.5);
      bedLawn.receiveShadow = true;
      group.add(bedLawn);
    }

    // 国旗台与红旗 (Z = +15.0)
    var flagPodium = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.8, 0.72, 16), mats.granite);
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

    // 北向门岗与大院入口 (Z = +26.5, 朝北面向道江西路/迎宾路)
    for (var gs = -1; gs <= 1; gs += 2) {
      var fenceW = new THREE.Mesh(new THREE.BoxGeometry(25, 1.8, 0.6), mats.granite);
      fenceW.position.set(gs * 20.5, topY + 0.9, 26.5);
      group.add(fenceW);
      var gatePier = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3.8, 1.4), mats.granite);
      gatePier.position.set(gs * 7.5, topY + 1.9, 26.5);
      gatePier.castShadow = true;
      group.add(gatePier);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, gs * 20.5, 26.5, 12.5, 0.6, topY, topY + 3.0);
    }
    var guardHouse = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.1, 3.4), mats.granite);
    guardHouse.position.set(-10.5, topY + 1.55, 24.8);
    guardHouse.castShadow = true;
    group.add(guardHouse);

    // 五层庄重石材政务主楼 + 左右四层对称翼楼 (Z = -11.5)
    var centerH = 20.5;
    var centerMain = new THREE.Mesh(new THREE.BoxGeometry(26, centerH, 16), mats.modernWarm);
    centerMain.position.set(0, topY + centerH * 0.5, -11.5);
    centerMain.castShadow = true;
    centerMain.receiveShadow = true;
    group.add(centerMain);

    for (var pc = -3; pc <= 3; pc++) {
      var pCol = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 12.0, 10), mats.granite);
      pCol.position.set(pc * 3.1, topY + 6.0, -2.2);
      pCol.castShadow = true;
      group.add(pCol);
    }
    var porticoTop = new THREE.Mesh(new THREE.BoxGeometry(22, 1.35, 3.8), mats.granite);
    porticoTop.position.set(0, topY + 12.4, -3.2);
    porticoTop.castShadow = true;
    group.add(porticoTop);

    var crown = new THREE.Mesh(new THREE.BoxGeometry(27.5, 1.35, 17.2), mats.granite);
    crown.position.set(0, topY + centerH + 0.5, -11.5);
    group.add(crown);

    var emblem = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.28, 16), mats.redFlag);
    emblem.rotation.x = Math.PI * 0.5;
    emblem.position.set(0, topY + 17.2, -3.35);
    group.add(emblem);

    addPlaque(group, '棉湖镇人民政府', 'civic_blue', 11.2, 2.0, 0, topY + 12.5, -1.25);

    for (var ws = -1; ws <= 1; ws += 2) {
      var wingH = 15.5;
      var wing = new THREE.Mesh(new THREE.BoxGeometry(16.5, wingH, 14.5), mats.modernGrey);
      wing.position.set(ws * 21.2, topY + wingH * 0.5, -12.0);
      wing.castShadow = true;
      wing.receiveShadow = true;
      group.add(wing);

      var wingCrown = new THREE.Mesh(new THREE.BoxGeometry(17.2, 0.9, 15.2), mats.granite);
      wingCrown.position.set(ws * 21.2, topY + wingH + 0.4, -12.0);
      group.add(wingCrown);
    }

    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -11.5, 29.5, 8.8, topY, topY + 21.5);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L8: 棉湖中学新校区 (1775, 1245), halfW=155, halfD=88, rotY = -0.18
  // 北向校门广场 (-Z) + 橙白教学楼连廊 + 科技馆 + 标准400m塑胶田径场与看台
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

    // A. 北向校门广场（Z = -81, 朝向 -Z 北侧）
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

    // B. 西半区：多栋橙白教学楼群 + 连廊 + 科技馆 (X ∈ [-138, -12])
    var teachBlocks = [
      { x: -78, z: -48, w: 92, d: 14.0, h: 16.5 },
      { x: -78, z: -18, w: 92, d: 14.0, h: 18.0 },
      { x: -78, z: 12,  w: 92, d: 14.0, h: 16.5 },
      { x: -84, z: 48,  w: 76, d: 18.0, h: 20.0 } // 科技实验综合楼
    ];
    for (var tb = 0; tb < teachBlocks.length; tb++) {
      var b = teachBlocks[tb];
      var bldg = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), mats.campusFacade);
      bldg.position.set(b.x, topY + b.h * 0.5, b.z);
      bldg.castShadow = true;
      bldg.receiveShadow = true;
      group.add(bldg);

      var roofBand = new THREE.Mesh(new THREE.BoxGeometry(b.w + 1.4, 1.15, b.d + 1.4), mats.orangeCream);
      roofBand.position.set(b.x, topY + b.h + 0.3, b.z);
      roofBand.castShadow = true;
      group.add(roofBand);

      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, b.x, b.z, b.w * 0.5, b.d * 0.5, topY, topY + b.h);
    }

    // 东侧行政图书楼
    var libBldg = new THREE.Mesh(new THREE.BoxGeometry(24, 17.0, 32), mats.campusFacade);
    libBldg.position.set(-18, topY + 8.5, -34);
    libBldg.castShadow = true;
    libBldg.receiveShadow = true;
    group.add(libBldg);
    var libCrown = new THREE.Mesh(new THREE.BoxGeometry(25.2, 1.1, 33.2), mats.orangeCream);
    libCrown.position.set(-18, topY + 17.3, -34);
    group.add(libCrown);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, -18, -34, 12, 16, topY, topY + 18);

    // 南北向双天桥连廊串联教学楼
    for (var cs = -1; cs <= 1; cs += 2) {
      var corrX = -78 + cs * 34;
      var corr = new THREE.Mesh(new THREE.BoxGeometry(4.4, 11.5, 102), mats.whiteWall);
      corr.position.set(corrX, topY + 7.2, 0);
      corr.castShadow = true;
      group.add(corr);
    }

    // C. 东半区：400m 标准红色塑胶跑道田径场 + 绿茵足球场 + 观礼看台 (X = +70, Z = +2)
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

    // 体育场西侧阶梯看台 (X = +26)
    for (var step = 0; step < 5; step++) {
      var tier = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.8 + step * 0.7, 68), mats.granite);
      tier.position.set(27.5 - step * 1.9, topY + (0.8 + step * 0.7) * 0.5, stZ);
      tier.castShadow = true;
      tier.receiveShadow = true;
      group.add(tier);
    }
    var standCanopy = new THREE.Mesh(new THREE.BoxGeometry(9.8, 0.55, 70), mats.whiteWall);
    standCanopy.position.set(24.0, topY + 6.9, stZ);
    standCanopy.castShadow = true;
    group.add(standCanopy);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 24.0, stZ, 4.9, 35.0, topY, topY + 7.2);

    // 东侧篮球场组 (X = +126)
    for (var bci = -1; bci <= 1; bci += 2) {
      var court = new THREE.Mesh(new THREE.BoxGeometry(16, 0.06, 28), mats.metalRoofBlue);
      court.position.set(126, topY + 0.04, bci * 20);
      court.receiveShadow = true;
      group.add(court);
    }

    return group;
  }

  // ---------------------------------------------------------------------------
  // L9: 棉湖人民广场 & 市民文化中心 (995, 395), halfW=52, halfD=46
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
      var lBed = new THREE.Mesh(new THREE.BoxGeometry(20, 0.35, 16), mats.granite);
      lBed.position.set(lcp[0], topY + 0.175, lcp[1]);
      group.add(lBed);
      var lGrass = new THREE.Mesh(new THREE.BoxGeometry(18.6, 0.1, 14.6), mats.lawn);
      lGrass.position.set(lcp[0], topY + 0.38, lcp[1]);
      lGrass.receiveShadow = true;
      group.add(lGrass);
    }

    // 中央喷泉水池与纪念雕塑
    var poolWall = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 11.0, 0.72, 28), mats.granite);
    poolWall.position.set(0, topY + 0.36, 4);
    poolWall.receiveShadow = true;
    group.add(poolWall);
    var poolWater = new THREE.Mesh(new THREE.CylinderGeometry(9.6, 9.6, 0.58, 28), mats.poolWater);
    poolWater.position.set(0, topY + 0.34, 4);
    group.add(poolWater);

    var sculpBase = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 3.8, 1.7, 12), mats.granite);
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

    // 南侧升旗台 (Z = +34, 面向道江西路)
    var flagStage = new THREE.Mesh(new THREE.BoxGeometry(15, 0.82, 7.5), mats.granite);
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

    // 东西两侧休闲绿化廊架 (X = ±38)
    for (var ps = -1; ps <= 1; ps += 2) {
      var px = ps * 38;
      for (var pz = -10; pz <= 14; pz += 6) {
        var pCol = new THREE.Mesh(new THREE.BoxGeometry(0.42, 3.6, 0.42), mats.granite);
        pCol.position.set(px - 1.8, topY + 1.8, pz);
        group.add(pCol);
        var pCol2 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 3.6, 0.42), mats.granite);
        pCol2.position.set(px + 1.8, topY + 1.8, pz);
        group.add(pCol2);
      }
      var beam = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.35, 26), mats.darkWood);
      beam.position.set(px, topY + 3.7, 2);
      beam.castShadow = true;
      group.add(beam);
    }

    // 北侧市民文化展馆 (Z = -29)
    var pavHall = new THREE.Mesh(new THREE.BoxGeometry(44, 9.2, 16), mats.glassCurtain);
    pavHall.position.set(0, topY + 4.6, -29);
    pavHall.castShadow = true;
    pavHall.receiveShadow = true;
    group.add(pavHall);
    var pavRoof = new THREE.Mesh(new THREE.BoxGeometry(48, 1.1, 20), mats.whiteWall);
    pavRoof.position.set(0, topY + 9.7, -29);
    pavRoof.castShadow = true;
    group.add(pavRoof);
    addPlaque(group, '市民文化中心', 'civic_blue', 8.2, 1.55, 0, topY + 8.3, -20.8);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -29, 22, 8, topY, topY + 10.5);

    return group;
  }

  // ---------------------------------------------------------------------------
  // 柴港心园：滨溪口袋公园亭廊与步道（动态读取 LANDUSES 柴港心园 中心与范围）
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

    // 园内交叉透水石板步道与中心小圆广场
    var pathEW = new THREE.Mesh(new THREE.BoxGeometry(64, 0.36, 3.6), mats.parkPaving);
    pathEW.position.set(0, topY - 0.12, 0);
    pathEW.receiveShadow = true;
    group.add(pathEW);

    var pathNS = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.36, 54), mats.parkPaving);
    pathNS.position.set(0, topY - 0.12, 0);
    pathNS.receiveShadow = true;
    group.add(pathNS);

    var centerDisc = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 8.8, 0.38, 20), mats.parkPaving);
    centerDisc.position.set(0, topY - 0.10, 0);
    centerDisc.receiveShadow = true;
    group.add(centerDisc);

    // 东侧亲水小亭“柴港亭”（望向东侧溪流）
    var px = 24.0;
    var pz = -6.0;
    var pavDeck = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.5, 0.55, 6), mats.granite);
    pavDeck.position.set(px, topY + 0.2, pz);
    pavDeck.receiveShadow = true;
    group.add(pavDeck);
    for (var k = 0; k < 6; k++) {
      var ang = (k / 6) * Math.PI * 2;
      var col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3.2, 8), mats.redWood);
      col.position.set(px + Math.cos(ang) * 3.1, topY + 0.45 + 1.6, pz + Math.sin(ang) * 3.1);
      col.castShadow = true;
      group.add(col);
    }
    var pavRoof = new THREE.Mesh(new THREE.ConeGeometry(4.6, 2.0, 6), mats.greyTile);
    pavRoof.position.set(px, topY + 4.55, pz);
    pavRoof.castShadow = true;
    group.add(pavRoof);
    addPlaque(group, '柴港亭', 'gold_black', 1.8, 0.55, px, topY + 3.65, pz + 3.2);
    addLantern(THREE, group, px, topY + 3.4, pz, mats.lantern, 1.0);
    addLocalObb(colliders, cx, cz, 0, px, pz, 3.6, 3.6, topY, topY + 5.6);

    // 西侧木构休闲廊架与“柴港心园”景石碑
    var pgX = -18.0;
    var pgZ = 8.0;
    for (var pgz = pgZ - 9; pgz <= pgZ + 9; pgz += 4.5) {
      var p1 = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.2, 0.35), mats.granite);
      p1.position.set(pgX - 1.6, topY + 1.6, pgz);
      group.add(p1);
      var p2 = new THREE.Mesh(new THREE.BoxGeometry(0.35, 3.2, 0.35), mats.granite);
      p2.position.set(pgX + 1.6, topY + 1.6, pgz);
      group.add(p2);
    }
    var pgRoof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.28, 20), mats.darkWood);
    pgRoof.position.set(pgX, topY + 3.3, pgZ);
    pgRoof.castShadow = true;
    group.add(pgRoof);

    var stele = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, 0.7), mats.granite);
    stele.position.set(-28.0, topY + 1.1, 0);
    stele.castShadow = true;
    group.add(stele);
    addPlaque(group, '柴港心园', 'stone_carved', 2.6, 0.8, -28.0, topY + 1.4, 0.4);
    addLocalObb(colliders, cx, cz, 0, -28.0, 0, 1.8, 0.5, topY, topY + 2.5);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L10: 棉湖客运站 (730, 560), halfW=40, halfD=32, rotY = Math.PI
  // +Z 局部朝向正北道江西路，-Z 为南侧发车场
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

    // 南半区沥青发车场停机坪 (Z ∈ [-30, -2])
    var apron = new THREE.Mesh(new THREE.BoxGeometry(74, 0.12, 28), mats.asphalt);
    apron.position.set(0, topY + 0.06, -16);
    apron.receiveShadow = true;
    group.add(apron);

    // 北侧弧形拱顶候车大厅 (Z = +7, 正面朝 +Z 北侧道江西路)
    var hallW = 50;
    var hallD = 15;
    var hallH = 7.6;
    var hallBody = new THREE.Mesh(new THREE.BoxGeometry(hallW, hallH, hallD), mats.glassCurtain);
    hallBody.position.set(0, topY + hallH * 0.5, 7);
    hallBody.castShadow = true;
    hallBody.receiveShadow = true;
    group.add(hallBody);

    var archRoof = new THREE.Mesh(
      new THREE.CylinderGeometry(hallD * 0.65, hallD * 0.65, hallW + 6, 16, 1, false, 0, Math.PI),
      mats.metalRoofBlue
    );
    archRoof.rotation.z = Math.PI * 0.5;
    archRoof.rotation.y = Math.PI * 0.5;
    archRoof.scale.set(1.0, 0.32, 1.0);
    archRoof.position.set(0, topY + hallH - 0.3, 7);
    archRoof.castShadow = true;
    group.add(archRoof);

    // 北向站前挑出式迎宾雨棚与“棉湖客运站”醒目标识 (Z = +17.5, 朝 +Z 北侧)
    var frontCanopy = new THREE.Mesh(new THREE.BoxGeometry(32, 0.6, 5.5), mats.metalSilver);
    frontCanopy.position.set(0, topY + 5.2, 17.5);
    frontCanopy.castShadow = true;
    group.add(frontCanopy);
    addPlaque(group, '棉湖客运站', 'civic_blue', 10.2, 1.9, 0, topY + 6.35, 20.3, 0);
    addPlaque(group, '棉湖客运站', 'civic_blue', 10.2, 1.9, 0, topY + 6.35, -0.6, Math.PI);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 7, hallW * 0.5, hallD * 0.5, topY, topY + 11.2);

    // 南侧发车区柱列雨棚 (Z = -4)
    var bayCanopy = new THREE.Mesh(new THREE.BoxGeometry(58, 0.45, 7.0), mats.metalSilver);
    bayCanopy.position.set(0, topY + 4.8, -4.5);
    bayCanopy.castShadow = true;
    group.add(bayCanopy);
    for (var bc = -24; bc <= 24; bc += 12) {
      var bPost = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 4.8, 8), mats.metalSilver);
      bPost.position.set(bc, topY + 2.4, -4.0);
      group.add(bPost);
    }

    // 6 辆停靠发车位的简化长途大巴剪影 (Z = -15..-17)
    var busGeo = new THREE.BoxGeometry(2.6, 2.5, 9.4);
    var glassGeo = new THREE.BoxGeometry(2.66, 0.95, 9.0);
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

    // 正门校门 (Z = +43.5, 朝 +Z 西南面向云湖与湖东联络线)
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

    // 西侧教学楼群 (X = -26)
    var wings = [
      { x: -26, z: 18,  w: 62, d: 12.0, h: 14.5 },
      { x: -26, z: -8,  w: 62, d: 12.0, h: 16.0 },
      { x: -26, z: -32, w: 54, d: 12.5, h: 15.0 }
    ];
    for (var wi = 0; wi < wings.length; wi++) {
      var b = wings[wi];
      var mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), mats.campusFacade);
      mesh.position.set(b.x, topY + b.h * 0.5, b.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      var band = new THREE.Mesh(new THREE.BoxGeometry(b.w + 1.0, 0.9, b.d + 1.0), mats.orangeCream);
      band.position.set(b.x, topY + b.h + 0.25, b.z);
      group.add(band);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, b.x, b.z, b.w * 0.5, b.d * 0.5, topY, topY + b.h);
    }
    var corr = new THREE.Mesh(new THREE.BoxGeometry(4.0, 10.5, 56), mats.whiteWall);
    corr.position.set(-48, topY + 6.5, -7);
    group.add(corr);

    // 东侧运动跑道与球场 (X = +36, Z = 0)
    var trackGeo = createOvalTrackGeometry(THREE, 15, 13, 19.5, 14);
    var trackMesh = new THREE.Mesh(trackGeo, mats.trackRed);
    trackMesh.position.set(36, topY + 0.06, -4);
    trackMesh.receiveShadow = true;
    group.add(trackMesh);
    var pitch = new THREE.Mesh(new THREE.BoxGeometry(26, 0.04, 30), mats.lawn);
    pitch.position.set(36, topY + 0.03, -4);
    pitch.receiveShadow = true;
    group.add(pitch);
    var court = new THREE.Mesh(new THREE.BoxGeometry(26, 0.06, 14), mats.metalRoofBlue);
    court.position.set(36, topY + 0.04, 30);
    court.receiveShadow = true;
    group.add(court);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L12: 揭西县棉湖华侨医院 (1545, -220), halfW=58, halfD=48, rotY = 0.32
  // 门诊急诊裙楼 + 高层住院主楼 + 急诊雨棚 + 红十字医疗标志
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

    // 前庭绿化花坛 (Z = +34)
    for (var ls = -1; ls <= 1; ls += 2) {
      var curb = new THREE.Mesh(new THREE.BoxGeometry(24, 0.36, 9), mats.granite);
      curb.position.set(ls * 28, topY + 0.18, 34);
      group.add(curb);
      var lawn = new THREE.Mesh(new THREE.BoxGeometry(22.6, 0.12, 7.6), mats.lawn);
      lawn.position.set(ls * 28, topY + 0.38, 34);
      lawn.receiveShadow = true;
      group.add(lawn);
    }

    // 门诊急诊主裙楼 (Z = +12, 70 × 20 × 12m)
    var outpH = 12.2;
    var outp = new THREE.Mesh(new THREE.BoxGeometry(70, outpH, 20), mats.modernGrey);
    outp.position.set(0, topY + outpH * 0.5, 12);
    outp.castShadow = true;
    outp.receiveShadow = true;
    group.add(outp);

    var outpRoof = new THREE.Mesh(new THREE.BoxGeometry(72, 1.0, 21.5), mats.whiteWall);
    outpRoof.position.set(0, topY + outpH + 0.3, 12);
    group.add(outpRoof);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 12, 35, 10, topY, topY + outpH + 1);

    // 急诊大门挑出雨棚 (Z = +25.5, 朝 +Z 南东南面向道江东路)
    var emCanopy = new THREE.Mesh(new THREE.BoxGeometry(22, 0.85, 7.0), mats.whiteWall);
    emCanopy.position.set(0, topY + 5.2, 25.5);
    emCanopy.castShadow = true;
    group.add(emCanopy);
    for (var cp = -1; cp <= 1; cp += 2) {
      var cCol = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 5.2, 8), mats.granite);
      cCol.position.set(cp * 9.0, topY + 2.6, 28.0);
      group.add(cCol);
    }
    addPlaque(group, '棉湖华侨医院', 'civic_blue', 9.6, 1.85, 0, topY + 6.45, 29.0);

    // 门楼立面大型红十字标志
    var crossBack = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.8, 0.3), mats.whiteWall);
    crossBack.position.set(0, topY + 10.2, 22.15);
    group.add(crossBack);
    var crossV = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.7, 0.36), mats.redFlag);
    crossV.position.set(0, topY + 10.2, 22.25);
    group.add(crossV);
    var crossH = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.85, 0.36), mats.redFlag);
    crossH.position.set(0, topY + 10.2, 22.25);
    group.add(crossH);

    // 高层住院主楼 (Z = -20, 62 × 18 × 22m)
    var inpH = 22.0;
    var inp = new THREE.Mesh(new THREE.BoxGeometry(62, inpH, 18), mats.modernWarm);
    inp.position.set(4, topY + inpH * 0.5, -20);
    inp.castShadow = true;
    inp.receiveShadow = true;
    group.add(inp);
    var inpCrown = new THREE.Mesh(new THREE.BoxGeometry(64, 1.2, 19.5), mats.whiteWall);
    inpCrown.position.set(4, topY + inpH + 0.4, -20);
    group.add(inpCrown);

    // 住院主楼屋顶红十字塔牌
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

    // 医技连接连廊与西侧医技楼
    var bridge = new THREE.Mesh(new THREE.BoxGeometry(14, 9.5, 14), mats.glassCurtain);
    bridge.position.set(0, topY + 6.5, -4);
    group.add(bridge);

    var westWing = new THREE.Mesh(new THREE.BoxGeometry(20, 15.5, 34), mats.modernGrey);
    westWing.position.set(-40, topY + 7.75, -10);
    westWing.castShadow = true;
    westWing.receiveShadow = true;
    group.add(westWing);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, -40, -10, 10, 17, topY, topY + 16);

    return group;
  }

  // ---------------------------------------------------------------------------
  // P1: 铁山（笔架峰）(3150, 3450), rotY = Math.PI/4
  // 东南视廊三峰并峙山脊群，严密嵌合外围地形 Geo.getGroundHeight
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
    // 山脊顶点直接采用世界坐标采样地形，保持 lm 中心/旋转信息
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
    var glassCurtainMat = Textures.getMaterial('glass_curtain', {
      repeatX: 2,
      repeatY: 1,
      roughness: 0.25,
      metalness: 0.35
    });
    var modernWarmMat = Textures.getMaterial('modern_facade_warm', { repeatX: 3, repeatY: 2, roughness: 0.72 });
    var modernGreyMat = Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 2, roughness: 0.75 });
    var campusFacadeMat = Textures.getMaterial('campus_facade', { repeatX: 3, repeatY: 2, roughness: 0.72 });

    nightEmitters.emissiveMaterials.push(
      { material: lanternMat, dayIntensity: 0.15, duskIntensity: 2.4 },
      { material: warmWindowMat, dayIntensity: 0.05, duskIntensity: 1.75 },
      { material: glassCurtainMat, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: modernWarmMat, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: modernGreyMat, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: campusFacadeMat, dayIntensity: 0.0, duskIntensity: 1.30 },
      { material: atlas.material, dayIntensity: 0.08, duskIntensity: 0.55 }
    );

    var mats = {
      sanhetuWall: Textures.getMaterial('sanhetu_wall', { repeatX: 2, repeatY: 1, roughness: 0.88 }),
      whiteWall: Textures.getMaterial('white_plaster', { repeatX: 2, repeatY: 1, roughness: 0.88 }),
      greyTile: Textures.getMaterial('grey_tile', { repeatX: 2, repeatY: 2, roughness: 0.86 }),
      greyBrick: Textures.getMaterial('grey_brick', { repeatX: 2, repeatY: 2, roughness: 0.88 }),
      redBrick: Textures.getMaterial('red_brick', { repeatX: 2, repeatY: 2, roughness: 0.85 }),
      qianci: Textures.getMaterial('qianci_trim', { repeatX: 3, repeatY: 1, roughness: 0.45 }),
      stonePaving: Textures.getMaterial('stone_paving', { repeatX: 4, repeatY: 4, roughness: 0.86 }),
      parkPaving: Textures.getMaterial('park_paving', { repeatX: 4, repeatY: 4, roughness: 0.86 }),
      granite: Textures.getMaterial('granite', { repeatX: 2, repeatY: 2, roughness: 0.74 }),
      darkWood: Textures.getMaterial('wood_dark', { repeatX: 1, repeatY: 1, roughness: 0.72 }),
      asphalt: Textures.getMaterial('asphalt', { repeatX: 4, repeatY: 2, roughness: 0.84 }),
      trackRed: Textures.getMaterial('track_red', { repeatX: 1, repeatY: 1, roughness: 0.85, side: THREE.DoubleSide }),
      campusFacade: campusFacadeMat,
      modernWarm: modernWarmMat,
      modernGrey: modernGreyMat,
      glassCurtain: glassCurtainMat,
      warmWindow: warmWindowMat,
      lantern: lanternMat,
      redWood: new THREE.MeshStandardMaterial({ color: 0x82241e, roughness: 0.65, vertexColors: false }),
      bronze: new THREE.MeshStandardMaterial({ color: 0x625036, roughness: 0.48, metalness: 0.65, vertexColors: false }),
      goldAccent: new THREE.MeshStandardMaterial({ color: 0xdba83b, roughness: 0.35, metalness: 0.7, vertexColors: false }),
      lawn: new THREE.MeshStandardMaterial({ color: 0x4c873f, roughness: 0.9, vertexColors: false }),
      orangeCream: new THREE.MeshStandardMaterial({ color: 0xd87a46, roughness: 0.78, vertexColors: false }),
      redFlag: new THREE.MeshStandardMaterial({ color: 0xc92522, roughness: 0.72, vertexColors: false }),
      metalSilver: new THREE.MeshStandardMaterial({ color: 0xb6c0ca, roughness: 0.35, metalness: 0.75, vertexColors: false }),
      metalRoofBlue: new THREE.MeshStandardMaterial({ color: 0x3b678c, roughness: 0.42, metalness: 0.55, vertexColors: false }),
      poolWater: new THREE.MeshStandardMaterial({ color: 0x2f7d82, roughness: 0.18, metalness: 0.2, vertexColors: false }),
      whiteLine: new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.7, vertexColors: false }),
      darkWheel: new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.9, vertexColors: false }),
      mountainRock: Textures.getMaterial('granite', { color: 0x5c6650, repeatX: 6, repeatY: 6, roughness: 0.94 }),
      mountainForest: new THREE.MeshStandardMaterial({ color: 0x375f31, roughness: 0.94, metalness: 0.02, vertexColors: false })
    };

    var merger = createMaterialMerger(THREE);

    function registerLandmark(id, builtGroup, extraWorldBoxes) {
      // 将 PointLight 等非 Mesh 子节点迁移至注册组，几何体统一合批至全局共享 Draw Call 桶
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

    // L4: 云湖湖心常月亭、环岛石栏、游船码头（合并保留 roads-bridges.js 的两座云湖古桥包围盒）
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
