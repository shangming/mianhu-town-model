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

  // ---------------------------------------------------------------------------
  // 潮汕传统建筑程序化构件工厂（硬山坡顶、反宇燕尾脊、五行山墙、嵌瓷装饰、牌匾、灯笼）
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
      // u in [-1, 1] along ridge X; vAbs in [0, 1] from ridge to eave
      var ridgeBoost = swallowLift * Math.pow(Math.abs(u), 2.4) * (1.0 - vAbs * 0.45);
      var slopeBase = ridgeH * (1.0 - vAbs);
      var curveSag = -sag * Math.sin(vAbs * Math.PI);
      return slopeBase + curveSag + ridgeBoost;
    }

    function addSlope(sideSign) {
      var baseVert = positions.length / 3;
      for (var ix = 0; ix <= segX; ix++) {
        var tx = ix / segX;
        var u = tx * 2 - 1;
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
          if (sideSign > 0) {
            indices.push(a, b, c, b, d, c);
          } else {
            indices.push(a, c, b, b, c, d);
          }
        }
      }
    }

    addSlope(1);
    addSlope(-1);

    // 檐口厚实封边，避免薄片背面穿帮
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
        if (side > 0) {
          indices.push(ea, eb, ec, eb, ed, ec);
        } else {
          indices.push(ea, ec, eb, eb, ec, ed);
        }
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
    // 填充山墙上方三角形区域（局部 X=0，Z 跨 [-spanZ/2, +spanZ/2]）
    var hz = spanZ * 0.5;
    var shape = new THREE.Shape();
    shape.moveTo(-hz, 0);
    shape.lineTo(hz, 0);
    shape.lineTo(0, ridgeH);
    shape.closePath();

    var geo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.36,
      bevelEnabled: false,
      steps: 1
    });
    // 默认挤压在 XY 平面沿 +Z；旋转到 ZY 平面并居中 X
    geo.translate(0, 0, -0.18);
    geo.rotateY(Math.PI * 0.5);
    geo.translate(0, wallTopY, 0);
    geo.computeVertexNormals();
    return geo;
  }

  function buildWuxingGableWall(THREE, spanZ, wallTopY, ridgeH, mats) {
    // 潮汕五行山墙厝头（单网格挤压阶梯山墙 + 嵌瓷顶部点缀）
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

    var wallMesh = new THREE.Mesh(wallGeo, mats.whiteWall);
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    g.add(wallMesh);

    // 山墙顶部正中嵌瓷装饰
    var crest = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.28, Math.min(2.4, spanZ * 0.26)), mats.qianci);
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

    var g = new THREE.Group();

    // 1. 墙体（后墙、左右山墙；前立面可选廊柱式敞开或实体带门洞）
    var backWall = new THREE.Mesh(new THREE.BoxGeometry(width, wallH, 0.42), mats.whiteWall);
    backWall.position.set(0, baseY + wallH * 0.5, -depth * 0.5 + 0.21);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    g.add(backWall);

    // 底部花岗岩勒脚
    var dadoBack = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, 1.05, 0.48), mats.granite);
    dadoBack.position.set(0, baseY + 0.525, -depth * 0.5 + 0.21);
    g.add(dadoBack);

    for (var s = -1; s <= 1; s += 2) {
      var sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.42, wallH, depth), mats.whiteWall);
      sideWall.position.set(s * (width * 0.5 - 0.21), baseY + wallH * 0.5, 0);
      sideWall.castShadow = true;
      sideWall.receiveShadow = true;
      g.add(sideWall);

      var dadoSide = new THREE.Mesh(new THREE.BoxGeometry(0.48, 1.05, depth + 0.06), mats.granite);
      dadoSide.position.set(s * (width * 0.5 - 0.21), baseY + 0.525, 0);
      g.add(dadoSide);

      // 三角山墙填充
      var gableFill = new THREE.Mesh(createGableFillGeometry(THREE, depth, baseY + wallH, ridgeH), mats.whiteWall);
      gableFill.position.x = s * (width * 0.5 - 0.21);
      gableFill.castShadow = true;
      g.add(gableFill);

      if (withWuxing) {
        var wx = buildWuxingGableWall(THREE, depth, baseY + wallH, ridgeH, mats);
        wx.position.x = s * (width * 0.5 - 0.16);
        g.add(wx);
      }
    }

    // 2. 前立面（敞开柱廊或半壁带门洞）
    var porchZ = depth * 0.5 - 0.25;
    if (openFront) {
      var colCount = Math.max(4, Math.round(width / 3.8));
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
      var eaveBeam = new THREE.Mesh(new THREE.BoxGeometry(width - 0.4, 0.45, 0.38), mats.goldBeam || mats.darkWood);
      eaveBeam.position.set(0, baseY + wallH - 0.25, porchZ);
      g.add(eaveBeam);
    } else {
      var doorW = Math.min(3.6, width * 0.24);
      var sideW = (width - doorW) * 0.5;
      for (var fs = -1; fs <= 1; fs += 2) {
        var fWall = new THREE.Mesh(new THREE.BoxGeometry(sideW, wallH, 0.4), mats.whiteWall);
        fWall.position.set(fs * (doorW * 0.5 + sideW * 0.5), baseY + wallH * 0.5, porchZ);
        fWall.castShadow = true;
        fWall.receiveShadow = true;
        g.add(fWall);
      }
      var lintelH = Math.max(0.9, wallH - 3.0);
      var fLintel = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.4, lintelH, 0.42), mats.whiteWall);
      fLintel.position.set(0, baseY + wallH - lintelH * 0.5, porchZ);
      g.add(fLintel);
    }

    // 3. 潮式凹曲线瓦顶 + 嵌瓷正脊 + 燕尾脊角
    var swallowLift = withSwallowtail ? (opts.swallowLift != null ? opts.swallowLift : 0.48) : 0.08;
    var roofGeo = createChaoshanRoofGeometry(THREE, width, depth, ridgeH, {
      overhangX: opts.overhangX != null ? opts.overhangX : 0.55,
      overhangZ: opts.overhangZ != null ? opts.overhangZ : 0.9,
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

  function addPlaque(THREE, Textures, parent, text, style, w, h, x, y, z, rotY) {
    var mat = Textures.createSignMaterial(text, style, {
      roughness: 0.45,
      emissive: style === 'gold_black' ? 0x2c2008 : 0x221008,
      emissiveIntensity: 0.08
    });
    var mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.16), mat);
    mesh.position.set(x, y, z);
    if (rotY) mesh.rotation.y = rotY;
    parent.add(mesh);
    return mesh;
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
    var botY = minGroundY - 0.65;
    var h = Math.max(0.6, topY - botY);
    var mesh = new THREE.Mesh(new THREE.BoxGeometry(width, h, depth), mat);
    mesh.position.y = botY + h * 0.5;
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    return mesh;
  }

  // ---------------------------------------------------------------------------
  // L1: 郭氏大楼（郭氏大夫第）“百鸟朝凰”五落院堂 + 四条花巷 + 从厝 + 琼楼“去天尺五”
  // ---------------------------------------------------------------------------
  function buildGuoMansion(THREE, Geo, Textures, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('guo_mansion');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY; // Math.PI / 4 (SE 135°)

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.38;

    // 整体花岗岩石砌台基（深入 minY - 0.65m，零悬空）
    group.add(createPlinth(THREE, 48, 92, fp.minY, topY, mats.stonePaving));

    // 前阳埕低矮石围栏与旗杆石墩 (Z ∈ [+34, +46])
    for (var s = -1; s <= 1; s += 2) {
      var lowWall = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.75, 12), mats.granite);
      lowWall.position.set(s * 23.6, topY + 0.375, 40);
      group.add(lowWall);

      var frontCurb = new THREE.Mesh(new THREE.BoxGeometry(17.5, 0.75, 0.45), mats.granite);
      frontCurb.position.set(s * 14.8, topY + 0.375, 45.7);
      group.add(frontCurb);

      // 阳埕一对花岗岩旗杆夹/石鼓
      var pier = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.2, 1.1), mats.granite);
      pier.position.set(s * 8.2, topY + 1.1, 41.5);
      pier.castShadow = true;
      group.add(pier);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, s * 8.2, 41.5, 0.6, 0.6, topY, topY + 2.2);
    }

    // 中轴正座五落院堂（四进三天井 + 后座琼楼）
    // 第一落：凹肚门厅 (Z = +30)
    var hall1 = buildChaoshanHall(THREE, {
      width: 21, depth: 7.2, wallH: 4.5, ridgeH: 2.3, baseY: topY, openFront: false, swallowLift: 0.48
    }, mats);
    hall1.position.z = 30.0;
    group.add(hall1);
    addPlaque(THREE, Textures, group, '郭氏大夫第', 'gold_black', 3.6, 1.05, 0, topY + 3.45, 33.75);
    addLantern(THREE, group, -2.3, topY + 3.0, 33.8, mats.lantern, 1.05);
    addLantern(THREE, group, 2.3, topY + 3.0, 33.8, mats.lantern, 1.05);
    // 门厅左右实体墙碰撞体（留出中间 3.8m 门洞可漫游进入天井）
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, -6.4, 30.0, 4.1, 3.6, topY, topY + 5.5);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 6.4, 30.0, 4.1, 3.6, topY, topY + 5.5);

    // 第二落：中厅 (Z = +16.5)
    var hall2 = buildChaoshanHall(THREE, {
      width: 21, depth: 7.6, wallH: 4.9, ridgeH: 2.5, baseY: topY, openFront: true, swallowLift: 0.52
    }, mats);
    hall2.position.z = 16.5;
    group.add(hall2);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 12.9, 10.5, 0.5, topY, topY + 5.5);

    // 第三落：大堂/祖厅 (Z = +2.5)
    var hall3 = buildChaoshanHall(THREE, {
      width: 21, depth: 8.6, wallH: 5.5, ridgeH: 2.8, baseY: topY, openFront: true, swallowLift: 0.58
    }, mats);
    hall3.position.z = 2.5;
    group.add(hall3);
    addPlaque(THREE, Textures, group, '大夫第', 'red_gold', 3.0, 0.9, 0, topY + 4.3, 6.65);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -1.6, 10.5, 0.5, topY, topY + 6.0);

    // 第四落：内厅 (Z = -12.0)
    var hall4 = buildChaoshanHall(THREE, {
      width: 21, depth: 7.8, wallH: 5.2, ridgeH: 2.6, baseY: topY, openFront: true, swallowLift: 0.54
    }, mats);
    hall4.position.z = -12.0;
    group.add(hall4);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -15.7, 10.5, 0.5, topY, topY + 5.8);

    // 第五落：后座二层高大琼楼 (Z = -31.5, 宽 23.5m × 深 15m, 总高 ~14.2m, 悬“去天尺五”匾)
    var qlW = 23.5;
    var qlD = 14.5;
    var qlWallH = 9.4; // 二层高墙
    var qlRidgeH = 3.8; // 大坡顶 (9.4 + 3.8 + 0.38 = 13.58m, 燕尾脊顶达 14.3m)
    var qlZ = -31.5;

    var qlBody = new THREE.Mesh(new THREE.BoxGeometry(qlW, qlWallH, qlD - 2.4), mats.whiteWall);
    qlBody.position.set(0, topY + qlWallH * 0.5, qlZ - 1.2);
    qlBody.castShadow = true;
    qlBody.receiveShadow = true;
    group.add(qlBody);

    // 琼楼一层石砌基座与二层木质出挑廊台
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
      vCol.position.set(vc * 4.8, topY + qlWallH * 0.5, qlZ + qlD * 0.5 - 0.2);
      vCol.castShadow = true;
      group.add(vCol);
    }

    // 琼楼山墙、五行厝头与高耸燕尾脊屋顶
    for (var qs = -1; qs <= 1; qs += 2) {
      var qGable = new THREE.Mesh(createGableFillGeometry(THREE, qlD, topY + qlWallH, qlRidgeH), mats.whiteWall);
      qGable.position.x = qs * (qlW * 0.5 - 0.22);
      qGable.castShadow = true;
      group.add(qGable);

      var qWx = buildWuxingGableWall(THREE, qlD, topY + qlWallH, qlRidgeH, mats);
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

    // “去天尺五”金字黑匾高悬琼楼正立面（朝 SE 135°）
    addPlaque(THREE, Textures, group, '去天尺五', 'gold_black', 5.2, 1.55, 0, topY + 7.95, qlZ + qlD * 0.5 - 2.3);
    addLantern(THREE, group, -3.5, topY + 7.4, qlZ + qlD * 0.5 - 0.35, mats.lantern, 1.2);
    addLantern(THREE, group, 3.5, topY + 7.4, qlZ + qlD * 0.5 - 0.35, mats.lantern, 1.2);

    // 琼楼整体碰撞体
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, qlZ, qlW * 0.5, qlD * 0.5, topY, topY + 14.0);

    // 两侧双排从厝与四条花巷 (X = ±14.8 与 X = ±21.2, 间隔出 |X|=11.5 和 |X|=18.2 四条花巷)
    var wingCols = [-21.2, -14.8, 14.8, 21.2];
    var wingSegsZ = [26, 12, -2, -16, -30];
    for (var wc = 0; wc < wingCols.length; wc++) {
      var wxPos = wingCols[wc];
      var isOuter = Math.abs(wxPos) > 18;
      var wDepth = isOuter ? 4.4 : 4.8;
      var wWallH = isOuter ? 3.8 : 4.2;

      for (var wz = 0; wz < wingSegsZ.length; wz++) {
        var cz = wingSegsZ[wz];
        var segHall = buildChaoshanHall(THREE, {
          width: wDepth,
          depth: 10.6,
          wallH: wWallH,
          ridgeH: 1.6,
          baseY: topY,
          openFront: false,
          withWuxing: true,
          withSwallowtail: false,
          overhangX: 0.35,
          overhangZ: 0.45
        }, mats);
        segHall.position.set(wxPos, 0, cz);
        group.add(segHall);
      }

      // 花巷口过街门楼拱门
      if (wxPos > 0) {
        for (var lIdx = 0; lIdx < 2; lIdx++) {
          var laneX = lIdx === 0 ? 11.45 : 18.0;
          for (var sideSign = -1; sideSign <= 1; sideSign += 2) {
            var archBar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.9, 0.45), mats.whiteWall);
            archBar.position.set(sideSign * laneX, topY + 3.45, 33.0);
            group.add(archBar);
            var archCap = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.25, 0.75), mats.greyTile);
            archCap.position.set(sideSign * laneX, topY + 3.98, 33.0);
            group.add(archCap);
          }
        }
      }

      // 整列从厝碰撞体
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, wxPos, -2.0, wDepth * 0.5, 33.5, topY, topY + 5.8);
    }

    // 战略夜景暖光（门楼 + 琼楼）
    var l1 = new THREE.PointLight(0xffb55a, 0, 42, 1.8);
    l1.position.set(0, topY + 3.8, 34.5);
    group.add(l1);
    nightEmitters.lights.push(l1);

    var l2 = new THREE.PointLight(0xffb55a, 0, 48, 1.8);
    l2.position.set(0, topY + 8.5, qlZ + qlD * 0.5 + 1.5);
    group.add(l2);
    nightEmitters.lights.push(l2);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L2: 永昌古庙 (195, 340), rotY = Math.PI/4
  // ---------------------------------------------------------------------------
  function buildYongchangTemple(THREE, Geo, Textures, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('yongchang_temple');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.35;

    group.add(createPlinth(THREE, 32, 40, fp.minY, topY, mats.stonePaving));

    // 前埕香炉 (Z = +14.5)
    var burnerBase = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 0.75, 8), mats.granite);
    burnerBase.position.set(0, topY + 0.375, 14.5);
    group.add(burnerBase);
    var burnerBody = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.72, 1.15, 12), mats.bronze);
    burnerBody.position.set(0, topY + 1.32, 14.5);
    burnerBody.castShadow = true;
    group.add(burnerBody);
    var ember = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.12, 12), mats.lantern);
    ember.position.set(0, topY + 1.9, 14.5);
    group.add(ember);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 14.5, 1.4, 1.4, topY, topY + 2.2);

    // 门前一对石狮墩
    for (var s = -1; s <= 1; s += 2) {
      var lionPed = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.2, 1.1), mats.granite);
      lionPed.position.set(s * 3.8, topY + 0.6, 11.2);
      group.add(lionPed);
      var lionBody = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), mats.granite);
      lionBody.position.set(s * 3.8, topY + 1.55, 11.2);
      group.add(lionBody);
    }

    // 前殿山门 (Z = +5.5)
    var frontHall = buildChaoshanHall(THREE, {
      width: 24, depth: 8.2, wallH: 4.8, ridgeH: 2.6, baseY: topY, openFront: true, swallowLift: 0.65
    }, mats);
    frontHall.position.z = 5.5;
    group.add(frontHall);
    addPlaque(THREE, Textures, group, '永昌古庙', 'red_gold', 3.6, 1.05, 0, topY + 3.9, 9.55);
    addLantern(THREE, group, -2.6, topY + 3.3, 9.65, mats.lantern, 1.1);
    addLantern(THREE, group, 2.6, topY + 3.3, 9.65, mats.lantern, 1.1);

    // 东西厢廊 (X = ±10.2, Z = -2.2)
    for (var cs = -1; cs <= 1; cs += 2) {
      var sideCorridor = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.8, 7.6), mats.whiteWall);
      sideCorridor.position.set(cs * 10.4, topY + 1.9, -2.2);
      sideCorridor.castShadow = true;
      group.add(sideCorridor);
      var sideRoof = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.35, 7.8), mats.greyTile);
      sideRoof.position.set(cs * 10.4, topY + 3.95, -2.2);
      group.add(sideRoof);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, cs * 10.4, -2.2, 1.7, 3.8, topY, topY + 4.5);
    }

    // 正殿大雄宝殿 (Z = -10.5, 重檐飞翘顶 ~10.6m)
    var mainHall = buildChaoshanHall(THREE, {
      width: 25, depth: 11.0, wallH: 6.2, ridgeH: 3.4, baseY: topY + 0.4, openFront: true, swallowLift: 0.78
    }, mats);
    mainHall.position.z = -10.5;
    group.add(mainHall);
    var mainPlinth = new THREE.Mesh(new THREE.BoxGeometry(26, 0.5, 12.2), mats.granite);
    mainPlinth.position.set(0, topY + 0.25, -10.5);
    group.add(mainPlinth);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -10.5, 12.5, 5.5, topY, topY + 10.5);

    var light = new THREE.PointLight(0xffaa44, 0, 42, 1.8);
    light.position.set(0, topY + 4.2, 12.0);
    group.add(light);
    nightEmitters.lights.push(light);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L3: 兴道书院（三乐堂）(205, 135), rotY = 0 —— 西式砖拱门楼 + 潮汕三合院
  // ---------------------------------------------------------------------------
  function buildXingdaoAcademy(THREE, Geo, Textures, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('xingdao_academy');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.35;

    group.add(createPlinth(THREE, 36, 42, fp.minY, topY, mats.stonePaving));

    // A. 前方中西合璧西式砖拱正门楼 (Z = +16.2, 面向道江路或南面正门)
    // 注意：此处局部 +Z 为南侧正立面（朝南入口）
    var gateZ = 16.5;
    var gateGroup = new THREE.Group();
    gateGroup.position.set(0, topY, gateZ);

    // 三开间砖拱门楼墩柱（留出中间 3.6m 主拱门可穿行）
    var piers = [
      { x: -6.8, w: 2.2, h: 6.2 },
      { x: -3.1, w: 1.6, h: 6.8 },
      { x: 3.1, w: 1.6, h: 6.8 },
      { x: 6.8, w: 2.2, h: 6.2 }
    ];
    for (var p = 0; p < piers.length; p++) {
      var pr = piers[p];
      var pierMesh = new THREE.Mesh(new THREE.BoxGeometry(pr.w, pr.h, 3.6), mats.redBrick);
      pierMesh.position.set(pr.x, pr.h * 0.5, 0);
      pierMesh.castShadow = true;
      pierMesh.receiveShadow = true;
      gateGroup.add(pierMesh);

      var trim = new THREE.Mesh(new THREE.BoxGeometry(pr.w + 0.2, 0.45, 3.85), mats.whiteWall);
      trim.position.set(pr.x, pr.h - 0.2, 0);
      gateGroup.add(trim);

      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, pr.x, gateZ, pr.w * 0.5, 1.8, topY, topY + pr.h);
    }

    // 门楼上部山花女儿墙与挑檐
    var upperArch = new THREE.Mesh(new THREE.BoxGeometry(15.8, 2.2, 3.6), mats.redBrick);
    upperArch.position.set(0, 6.9, 0);
    upperArch.castShadow = true;
    gateGroup.add(upperArch);

    var cornice = new THREE.Mesh(new THREE.BoxGeometry(16.4, 0.42, 4.1), mats.whiteWall);
    cornice.position.set(0, 8.05, 0);
    gateGroup.add(cornice);

    var pediment = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.4, 0.9), mats.whiteWall);
    pediment.position.set(0, 8.9, 1.2);
    gateGroup.add(pediment);

    // 两侧小拱窗封闭体
    for (var gs = -1; gs <= 1; gs += 2) {
      var sideBase = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.2, 1.2), mats.redBrick);
      sideBase.position.set(gs * 4.95, 1.1, 0);
      gateGroup.add(sideBase);
    }

    addPlaque(THREE, Textures, gateGroup, '兴道书院', 'stone_carved', 4.4, 1.2, 0, 6.8, 1.9);
    addLantern(THREE, gateGroup, -2.0, 5.1, 1.95, mats.lantern, 1.0);
    addLantern(THREE, gateGroup, 2.0, 5.1, 1.95, mats.lantern, 1.0);
    group.add(gateGroup);

    // 院墙围合（东西两侧衔接门楼与书院）
    for (var ws = -1; ws <= 1; ws += 2) {
      var fence = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3.4, 16), mats.whiteWall);
      fence.position.set(ws * 15.8, topY + 1.7, 8.5);
      fence.castShadow = true;
      group.add(fence);
      var fFront = new THREE.Mesh(new THREE.BoxGeometry(8.6, 3.4, 0.5), mats.whiteWall);
      fFront.position.set(ws * 11.7, topY + 1.7, gateZ);
      group.add(fFront);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, ws * 15.8, 8.5, 0.4, 8.0, topY, topY + 3.6);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, ws * 11.7, gateZ, 4.3, 0.4, topY, topY + 3.6);
    }

    // B. 内部潮汕三合院书斋（三乐堂）：东西斋舍 + 后座讲堂
    for (var xs = -1; xs <= 1; xs += 2) {
      var wing = buildChaoshanHall(THREE, {
        width: 5.5, depth: 16.0, wallH: 4.0, ridgeH: 1.7, baseY: topY, openFront: false, withWuxing: true, withSwallowtail: false
      }, mats);
      wing.position.set(xs * 12.6, 0, -1.0);
      group.add(wing);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, xs * 12.6, -1.0, 2.8, 8.0, topY, topY + 5.8);
    }

    var mainStudy = buildChaoshanHall(THREE, {
      width: 24.0, depth: 10.2, wallH: 5.2, ridgeH: 2.7, baseY: topY, openFront: true, swallowLift: 0.55
    }, mats);
    mainStudy.position.z = -12.5;
    group.add(mainStudy);
    addPlaque(THREE, Textures, group, '三乐堂', 'gold_black', 3.4, 1.0, 0, topY + 4.1, -7.45);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -12.5, 12.0, 5.1, topY, topY + 8.0);

    var light = new THREE.PointLight(0xffb866, 0, 38, 1.8);
    light.position.set(0, topY + 5.2, gateZ + 1.5);
    group.add(light);
    nightEmitters.lights.push(light);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L4: 日岛八角重檐常月亭 (380, 270) + 月岛赏月石台景观 (485, 290)
  // ---------------------------------------------------------------------------
  function buildChangyuePavilionAndMoonIsland(THREE, Geo, Textures, mats, colliders, nightEmitters) {
    var group = new THREE.Group();
    group.name = 'changyue_pavilion_group';

    // 1. 日岛常月亭 (380, 270)
    var sx = 380;
    var sz = 270;
    var fpSun = sampleFootprintGround(Geo, sx, sz, 6.2, 6.2, 0);
    var sunTopY = Math.max(fpSun.maxY + 0.14, 1.96); // 与云湖S型古石桥端头 y=1.88m 顺畅衔接
    var botSunY = fpSun.minY - 0.65;

    var pav = new THREE.Group();
    pav.name = 'changyue_pavilion';
    pav.position.set(sx, 0, sz);

    var plinthH = sunTopY - botSunY;
    var octPlinth = new THREE.Mesh(new THREE.CylinderGeometry(6.0, 6.4, plinthH, 8), mats.granite);
    octPlinth.position.y = botSunY + plinthH * 0.5;
    octPlinth.receiveShadow = true;
    octPlinth.castShadow = true;
    pav.add(octPlinth);

    // 上层八角台面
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

      // 8 根柱子独立小碰撞体，保留 4 个通道进入亭内
      addLocalObb(colliders, sx, sz, 0, cx, cz, 0.28, 0.28, deckY, deckY + colH);

      // 奇数面设美人靠石栏凳，偶数面留出入通道
      if (i % 2 === 1) {
        var nextAng = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
        var midAng = (ang + nextAng) * 0.5;
        var seat = new THREE.Mesh(seatGeo, mats.granite);
        seat.position.set(Math.cos(midAng) * (colRadius - 0.1), deckY + 0.3, Math.sin(midAng) * (colRadius - 0.1));
        seat.rotation.y = -midAng + Math.PI * 0.5;
        pav.add(seat);
      }
    }

    // 下层八角飞檐
    var lowerEave = new THREE.Mesh(new THREE.ConeGeometry(6.3, 1.85, 8, 1, false), mats.greyTile);
    lowerEave.position.y = deckY + colH + 0.72;
    lowerEave.rotation.y = Math.PI / 8;
    lowerEave.castShadow = true;
    lowerEave.receiveShadow = true;
    pav.add(lowerEave);

    // 上层八角藻井鼓座
    var drum = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 3.0, 1.35, 8), mats.redWood);
    drum.position.y = deckY + colH + 1.55;
    drum.rotation.y = Math.PI / 8;
    pav.add(drum);

    // 上层重檐尖顶与金色宝顶
    var upperEave = new THREE.Mesh(new THREE.ConeGeometry(4.35, 2.1, 8), mats.greyTile);
    upperEave.position.y = deckY + colH + 2.95;
    upperEave.rotation.y = Math.PI / 8;
    upperEave.castShadow = true;
    pav.add(upperEave);

    var finial = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), mats.goldAccent);
    finial.scale.set(1, 1.6, 1);
    finial.position.y = deckY + colH + 4.22;
    pav.add(finial);

    // “常月亭”匾额（东西向各悬一块，方便古桥及湖岸观赏）
    addPlaque(THREE, Textures, pav, '常月亭', 'gold_black', 2.2, 0.72, 0, deckY + colH + 0.18, colRadius + 0.25, 0);
    addPlaque(THREE, Textures, pav, '常月亭', 'gold_black', 2.2, 0.72, -colRadius - 0.25, deckY + colH + 0.18, 0, -Math.PI * 0.5);

    // 亭心暖灯笼与点光源
    addLantern(THREE, pav, 0, deckY + colH - 0.35, 0, mats.lantern, 1.25);
    var pavLight = new THREE.PointLight(0xffb454, 0, 36, 1.8);
    pavLight.position.set(0, deckY + colH - 0.5, 0);
    pav.add(pavLight);
    nightEmitters.lights.push(pavLight);

    group.add(pav);

    // 2. 月岛赏月石台与太湖石灯塔景观 (485, 290)
    var mx = 485;
    var mz = 290;
    var fpMoon = sampleFootprintGround(Geo, mx, mz, 5.2, 5.2, 0);
    var moonTopY = fpMoon.maxY + 0.12;
    var moonBotY = fpMoon.minY - 0.65;

    var moonGroup = new THREE.Group();
    moonGroup.name = 'moon_island_garden';
    moonGroup.position.set(mx, 0, mz);

    var mPlinthH = moonTopY - moonBotY;
    var moonPad = new THREE.Mesh(new THREE.CylinderGeometry(5.0, 5.4, mPlinthH, 16), mats.granite);
    moonPad.position.y = moonBotY + mPlinthH * 0.5;
    moonPad.receiveShadow = true;
    moonGroup.add(moonPad);

    // 石桌石凳
    var stoneTable = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.45, 0.76, 12), mats.granite);
    stoneTable.position.set(-1.4, moonTopY + 0.38, 0);
    moonGroup.add(stoneTable);
    for (var st = 0; st < 4; st++) {
      var sa = (st / 4) * Math.PI * 2;
      var stool = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.46, 10), mats.granite);
      stool.position.set(-1.4 + Math.cos(sa) * 1.25, moonTopY + 0.23, Math.sin(sa) * 1.25);
      moonGroup.add(stool);
    }

    // 石灯笼/小石塔 + 太湖景观石
    var towerBase = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.95, 1.2, 6), mats.granite);
    towerBase.position.set(2.1, moonTopY + 0.6, -1.2);
    moonGroup.add(towerBase);
    var towerLantern = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.75, 6), mats.lantern);
    towerLantern.position.set(2.1, moonTopY + 1.55, -1.2);
    moonGroup.add(towerLantern);
    var towerCap = new THREE.Mesh(new THREE.ConeGeometry(0.9, 0.85, 6), mats.granite);
    towerCap.position.set(2.1, moonTopY + 2.32, -1.2);
    moonGroup.add(towerCap);

    var rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.15, 0), mats.granite);
    rock.scale.set(1.1, 1.6, 0.9);
    rock.position.set(1.8, moonTopY + 0.9, 1.8);
    rock.castShadow = true;
    moonGroup.add(rock);

    addLocalObb(colliders, mx, mz, 0, 2.0, 0, 1.4, 2.4, moonTopY, moonTopY + 3.0);
    group.add(moonGroup);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L5: 洪氏爱祖祠 (-310, -90), rotY = Math.PI/2 (坐西向东)
  // ---------------------------------------------------------------------------
  function buildHongAncestral(THREE, Geo, Textures, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('hong_ancestral');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY; // Math.PI / 2 -> +Z faces East (+X)

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.35;

    group.add(createPlinth(THREE, 32, 44, fp.minY, topY, mats.stonePaving));

    // 前埕花岗岩围边 (Z ∈ [+12, +22])
    for (var s = -1; s <= 1; s += 2) {
      var sideFence = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.72, 10), mats.granite);
      sideFence.position.set(s * 15.6, topY + 0.36, 17.0);
      group.add(sideFence);
    }

    // 五开间凹肚门楼 (Z = +9.2, 宽 28m)
    var frontGate = buildChaoshanHall(THREE, {
      width: 28, depth: 7.2, wallH: 4.7, ridgeH: 2.3, baseY: topY, openFront: false, swallowLift: 0.55
    }, mats);
    frontGate.position.z = 9.2;
    group.add(frontGate);

    // 花砖壁饰彩带
    for (var fs = -1; fs <= 1; fs += 2) {
      var trimBand = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.65, 0.48), mats.qianci);
      trimBand.position.set(fs * 8.2, topY + 3.65, 12.65);
      group.add(trimBand);
    }

    addPlaque(THREE, Textures, group, '洪氏爱祖祠', 'gold_black', 3.8, 1.1, 0, topY + 3.55, 12.9);
    addLantern(THREE, group, -2.2, topY + 3.0, 13.0, mats.lantern, 1.05);
    addLantern(THREE, group, 2.2, topY + 3.0, 13.0, mats.lantern, 1.05);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, -7.8, 9.2, 6.2, 3.6, topY, topY + 6.0);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 7.8, 9.2, 6.2, 3.6, topY, topY + 6.0);

    // 东西廊庑 (X = ±12.2, Z = -0.5)
    for (var cs = -1; cs <= 1; cs += 2) {
      var corridor = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.9, 12.0), mats.whiteWall);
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
      width: 28, depth: 11.0, wallH: 5.4, ridgeH: 2.9, baseY: topY + 0.25, openFront: true, swallowLift: 0.62
    }, {
      whiteWall: mats.whiteWall,
      granite: mats.granite,
      redWood: mats.redWood,
      darkWood: mats.darkWood,
      goldBeam: mats.goldAccent,
      greyTile: mats.greyTile,
      qianci: mats.qianci,
      lantern: mats.lantern
    });
    rearHall.position.z = -11.5;
    group.add(rearHall);
    addPlaque(THREE, Textures, group, '爱祖祠', 'red_gold', 2.8, 0.85, 0, topY + 4.5, -6.2);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -11.5, 14.0, 5.5, topY, topY + 9.0);

    var light = new THREE.PointLight(0xffb55a, 0, 38, 1.8);
    light.position.set(0, topY + 4.0, 14.5);
    group.add(light);
    nightEmitters.lights.push(light);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L6: 棉湖基督教会礼拜堂 & 花果寺 (解放路51号) (-410, -382), rotY = 0 (朝南面向解放路)
  // ---------------------------------------------------------------------------
  function buildChapelAndHuaguo(THREE, Geo, Textures, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('chapel_huaguo');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY; // 0 (faces South +Z toward 解放路)

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.30;

    group.add(createPlinth(THREE, 36, 22, fp.minY, topY, mats.stonePaving));

    // A. 东侧：棉湖基督教会礼拜堂 (X ∈ [+2, +16], 地方灰砖白灰墙双坡小礼拜堂 + 屋顶十字架)
    var cx = 9.5;
    var cw = 12.8;
    var cd = 15.6;
    var cWallH = 6.2;
    var cRidgeH = 3.2;

    var chapelGroup = new THREE.Group();
    chapelGroup.position.set(cx, 0, -0.5);

    // 主体灰砖与白灰墙结合
    var chapelBody = new THREE.Mesh(new THREE.BoxGeometry(cw, cWallH, cd), mats.whiteWall);
    chapelBody.position.y = topY + cWallH * 0.5;
    chapelBody.castShadow = true;
    chapelBody.receiveShadow = true;
    chapelGroup.add(chapelBody);

    // 灰砖墙裙与四角壁柱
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

    // 南正立面三角山墙（朝 +Z 面向解放路）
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

    // 东西双坡屋顶（脊线沿 Z 轴南北走向）
    var slopeLen = Math.hypot(cw * 0.5 + 0.6, cRidgeH);
    var slopeAng = Math.atan2(cRidgeH, cw * 0.5 + 0.6);
    for (var rs = -1; rs <= 1; rs += 2) {
      var roofSlope = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.22, cd + 0.9), mats.greyTile);
      roofSlope.position.set(rs * (cw * 0.25 + 0.15), topY + cWallH + cRidgeH * 0.5 - 0.08, 0);
      roofSlope.rotation.z = -rs * slopeAng;
      roofSlope.castShadow = true;
      roofSlope.receiveShadow = true;
      chapelGroup.add(roofSlope);
    }

    // 正面简洁尖拱门与两侧长拱窗
    var archDoor = new THREE.Mesh(new THREE.BoxGeometry(2.4, 3.4, 0.26), mats.darkWood);
    archDoor.position.set(0, topY + 1.7, cd * 0.5 + 0.06);
    chapelGroup.add(archDoor);
    var doorPeak = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.26, 12), mats.darkWood);
    doorPeak.rotation.x = Math.PI * 0.5;
    doorPeak.position.set(0, topY + 3.4, cd * 0.5 + 0.06);
    chapelGroup.add(doorPeak);

    for (var ws = -1; ws <= 1; ws += 2) {
      var frontWin = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.5, 0.22), mats.warmWindow);
      frontWin.position.set(ws * 3.8, topY + 3.2, cd * 0.5 + 0.05);
      chapelGroup.add(frontWin);

      // 两侧墙 3 扇长拱窗
      for (var sw = -1; sw <= 1; sw++) {
        var sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.5, 1.2), mats.warmWindow);
        sideWin.position.set(ws * (cw * 0.5 + 0.05), topY + 3.2, sw * 4.2);
        chapelGroup.add(sideWin);
      }
    }

    // 屋顶前端简洁十字架（适度高度，绝非高耸哥特尖塔）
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

    addPlaque(THREE, Textures, chapelGroup, '基督教礼拜堂', 'stone_carved', 3.4, 0.82, 0, topY + 5.15, cd * 0.5 + 0.14);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, cx, -0.5, cw * 0.5, cd * 0.5, topY, topY + 10.5);
    group.add(chapelGroup);

    // B. 西侧：明末花果寺 (X ∈ [-16.5, -1.5], 传统潮式两进硬山佛殿 + 前天井)
    var hx = -9.2;
    var huaguoGroup = new THREE.Group();
    huaguoGroup.position.set(hx, 0, 0);

    // 前进山门殿 (Z = +3.5)
    var hFront = buildChaoshanHall(THREE, {
      width: 14.5, depth: 5.8, wallH: 4.1, ridgeH: 2.0, baseY: topY, openFront: false, swallowLift: 0.45
    }, mats);
    hFront.position.z = 3.5;
    huaguoGroup.add(hFront);
    addPlaque(THREE, Textures, huaguoGroup, '花果寺', 'red_gold', 2.8, 0.86, 0, topY + 3.25, 6.5);
    addLantern(THREE, huaguoGroup, -1.8, topY + 2.8, 6.6, mats.lantern, 0.95);
    addLantern(THREE, huaguoGroup, 1.8, topY + 2.8, 6.6, mats.lantern, 0.95);

    // 小香炉在山门前阶
    var hBurner = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.45, 0.85, 10), mats.bronze);
    hBurner.position.set(0, topY + 0.425, 8.2);
    huaguoGroup.add(hBurner);

    // 后进大雄宝殿 (Z = -5.5)
    var hRear = buildChaoshanHall(THREE, {
      width: 15.2, depth: 7.4, wallH: 4.8, ridgeH: 2.5, baseY: topY, openFront: true, swallowLift: 0.52
    }, mats);
    hRear.position.z = -5.5;
    huaguoGroup.add(hRear);

    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, hx, -1.0, 7.6, 8.4, topY, topY + 7.5);
    group.add(huaguoGroup);

    var light = new THREE.PointLight(0xffbe6b, 0, 36, 1.8);
    light.position.set(0, topY + 4.5, 9.5);
    group.add(light);
    nightEmitters.lights.push(light);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L7: 棉湖镇人民政府 (-430, 365), rotY = 0 (面向南侧迎宾路)
  // ---------------------------------------------------------------------------
  function buildTownGov(THREE, Geo, Textures, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('town_gov');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.32;

    group.add(createPlinth(THREE, 90, 68, fp.minY, topY, mats.stonePaving));

    // 对称前庭花坛 (X = ±25, Z = +18)
    for (var s = -1; s <= 1; s += 2) {
      var bedCurb = new THREE.Mesh(new THREE.BoxGeometry(24, 0.45, 11), mats.granite);
      bedCurb.position.set(s * 26, topY + 0.225, 17.5);
      group.add(bedCurb);
      var bedLawn = new THREE.Mesh(new THREE.BoxGeometry(22.8, 0.14, 9.8), mats.lawn);
      bedLawn.position.set(s * 26, topY + 0.48, 17.5);
      bedLawn.receiveShadow = true;
      group.add(bedLawn);
    }

    // 国旗台与红旗 (Z = +19)
    var flagPodium = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 4.2, 0.75, 16), mats.granite);
    flagPodium.position.set(0, topY + 0.375, 18.5);
    group.add(flagPodium);
    var flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.15, 16.5, 10), mats.metalSilver);
    flagPole.position.set(0, topY + 0.75 + 8.25, 18.5);
    flagPole.castShadow = true;
    group.add(flagPole);
    var redFlag = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.0, 0.06), mats.redFlag);
    redFlag.position.set(1.65, topY + 15.8, 18.5);
    group.add(redFlag);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 18.5, 3.8, 3.8, topY, topY + 6.0);

    // 迎宾路门岗与大院入口 (Z = +32.5, 留出 14m 主入口)
    for (var gs = -1; gs <= 1; gs += 2) {
      var fenceW = new THREE.Mesh(new THREE.BoxGeometry(35, 1.8, 0.6), mats.granite);
      fenceW.position.set(gs * 26.5, topY + 0.9, 32.8);
      group.add(fenceW);
      var gatePier = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3.8, 1.4), mats.granite);
      gatePier.position.set(gs * 8.5, topY + 1.9, 32.8);
      gatePier.castShadow = true;
      group.add(gatePier);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, gs * 26.5, 32.8, 17.5, 0.6, topY, topY + 3.0);
    }

    // 政务主楼 (Z = -12): 中央五层石材主楼 + 左右四层对称翼楼
    var centerH = 21.0;
    var centerMain = new THREE.Mesh(new THREE.BoxGeometry(28, centerH, 18), mats.modernWarm);
    centerMain.position.set(0, topY + centerH * 0.5, -12);
    centerMain.castShadow = true;
    centerMain.receiveShadow = true;
    group.add(centerMain);

    // 庄重石材门廊柱列
    for (var pc = -3; pc <= 3; pc++) {
      var pCol = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 12.5, 10), mats.granite);
      pCol.position.set(pc * 3.4, topY + 6.25, -2.0);
      pCol.castShadow = true;
      group.add(pCol);
    }
    var porticoTop = new THREE.Mesh(new THREE.BoxGeometry(24, 1.4, 4.2), mats.granite);
    porticoTop.position.set(0, topY + 12.8, -3.2);
    porticoTop.castShadow = true;
    group.add(porticoTop);

    // 顶层冠檐与国徽意象圆徽
    var crown = new THREE.Mesh(new THREE.BoxGeometry(29.5, 1.4, 19.2), mats.granite);
    crown.position.set(0, topY + centerH + 0.5, -12);
    group.add(crown);

    var emblem = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 0.28, 16), mats.redFlag);
    emblem.rotation.x = Math.PI * 0.5;
    emblem.position.set(0, topY + 17.8, -2.85);
    group.add(emblem);

    addPlaque(THREE, Textures, group, '棉湖镇人民政府', 'civic_blue', 12.0, 2.2, 0, topY + 13.0, -1.05);

    for (var ws = -1; ws <= 1; ws += 2) {
      var wingH = 16.0;
      var wing = new THREE.Mesh(new THREE.BoxGeometry(18, wingH, 16), mats.modernGrey);
      wing.position.set(ws * 23, topY + wingH * 0.5, -12.5);
      wing.castShadow = true;
      wing.receiveShadow = true;
      group.add(wing);

      var wingCrown = new THREE.Mesh(new THREE.BoxGeometry(18.8, 0.9, 16.8), mats.granite);
      wingCrown.position.set(ws * 23, topY + wingH + 0.4, -12.5);
      group.add(wingCrown);
    }

    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -12.0, 32.5, 10.0, topY, topY + 22.0);

    var light = new THREE.PointLight(0xffe0a0, 0, 65, 1.7);
    light.position.set(0, topY + 14.0, 2.0);
    group.add(light);
    nightEmitters.lights.push(light);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L8: 棉湖中学新校区 (440, 725), rotY = 0 (北面临棉湖大道)
  // ---------------------------------------------------------------------------
  function createOvalTrackGeometry(THREE, straightHalfZ, innerR, outerR, segsPerArc) {
    // 构建带沿跑道方向 UV 的标准 400m 环形塑胶跑道网格
    var pts = [];
    // 生成闭环中心采样点（内弧+外弧对应）
    // 1) 右半圆 (北->南, X>=0, Z = +straightHalfZ + R*sin) -> 拆分为四段:
    // 下半圆 (Z = +straightHalfZ, ang 0 -> PI)
    for (var i = 0; i <= segsPerArc; i++) {
      var a1 = (i / segsPerArc) * Math.PI;
      pts.push({ cx: 0, cz: straightHalfZ, ang: a1 });
    }
    // 上半圆 (Z = -straightHalfZ, ang PI -> 2*PI)
    for (var j = 0; j <= segsPerArc; j++) {
      var a2 = Math.PI + (j / segsPerArc) * Math.PI;
      pts.push({ cx: 0, cz: -straightHalfZ, ang: a2 });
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
      if (prevX !== null) {
        cumDist += Math.hypot(mx - prevX, mz - prevZ);
      }
      prevX = mx;
      prevZ = mz;

      positions.push(ix, 0, iz, ox, 0, oz);
      // U across lanes [0..1], V along running track
      uvs.push(0, cumDist / 16.0, 1, cumDist / 16.0);
    }

    // 闭合最后一段回到 0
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

  function buildMianhuSchool(THREE, Geo, Textures, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('mianhu_school');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.30;

    group.add(createPlinth(THREE, 190, 150, fp.minY, topY, mats.stonePaving));

    // A. 北向校门广场（Z = -72, 朝向 -Z 棉湖大道）
    for (var gs = -1; gs <= 1; gs += 2) {
      var gWall = new THREE.Mesh(new THREE.BoxGeometry(74, 2.4, 0.7), mats.orangeCream);
      gWall.position.set(gs * 54, topY + 1.2, -73.5);
      group.add(gWall);
      var gPier = new THREE.Mesh(new THREE.BoxGeometry(2.6, 5.4, 2.2), mats.orangeCream);
      gPier.position.set(gs * 11.5, topY + 2.7, -73.0);
      gPier.castShadow = true;
      group.add(gPier);
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, gs * 54, -73.5, 37, 0.6, topY, topY + 3.0);
    }
    var gateCanopy = new THREE.Mesh(new THREE.BoxGeometry(26, 1.4, 3.8), mats.whiteWall);
    gateCanopy.position.set(0, topY + 5.8, -73.0);
    gateCanopy.castShadow = true;
    group.add(gateCanopy);
    addPlaque(THREE, Textures, group, '棉湖中学', 'civic_blue', 9.0, 1.8, 0, topY + 5.8, -75.0, Math.PI);

    // B. 西半区：多栋橙白/米黄教学楼群 + 连廊 (X ∈ [-84, -4])
    var teachBlocks = [
      { x: -46, z: -42, w: 66, d: 13.5, h: 16.5 },
      { x: -46, z: -12, w: 66, d: 13.5, h: 18.0 },
      { x: -46, z: 18,  w: 66, d: 13.5, h: 16.5 },
      { x: -46, z: 48,  w: 58, d: 16.0, h: 19.5 } // 南侧科技实验综合楼
    ];
    for (var tb = 0; tb < teachBlocks.length; tb++) {
      var b = teachBlocks[tb];
      var bldg = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), mats.modernWarm);
      bldg.position.set(b.x, topY + b.h * 0.5, b.z);
      bldg.castShadow = true;
      bldg.receiveShadow = true;
      group.add(bldg);

      // 橙色建筑挑檐与立面水平装饰带
      var roofBand = new THREE.Mesh(new THREE.BoxGeometry(b.w + 1.2, 1.1, b.d + 1.2), mats.orangeCream);
      roofBand.position.set(b.x, topY + b.h + 0.3, b.z);
      roofBand.castShadow = true;
      group.add(roofBand);

      var midBand = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.6, 0.55, b.d + 0.6), mats.orangeCream);
      midBand.position.set(b.x, topY + b.h * 0.5, b.z);
      group.add(midBand);

      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, b.x, b.z, b.w * 0.5, b.d * 0.5, topY, topY + b.h);
    }

    // 南北向天桥连廊串联教学楼
    for (var cs = -1; cs <= 1; cs += 2) {
      var corrX = -46 + cs * 28;
      var corr = new THREE.Mesh(new THREE.BoxGeometry(4.2, 11.5, 92), mats.whiteWall);
      corr.position.set(corrX, topY + 7.2, 3);
      corr.castShadow = true;
      group.add(corr);
    }

    // C. 东半区：400米标准红色塑胶跑道田径场 + 绿茵足球场 + 观礼看台 (X = +48, Z = +4)
    var stX = 48;
    var stZ = 4;
    var straightHalfZ = 34;
    var innerR = 24;
    var outerR = 35;

    var trackGeo = createOvalTrackGeometry(THREE, straightHalfZ, innerR, outerR, 20);
    var trackMesh = new THREE.Mesh(trackGeo, mats.trackRed);
    trackMesh.position.set(stX, topY + 0.06, stZ);
    trackMesh.receiveShadow = true;
    group.add(trackMesh);

    // 内圈绿色草坪足球场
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

    // 足球场白线框与中圈
    var lineMat = mats.whiteLine;
    var boxLine = new THREE.Mesh(new THREE.BoxGeometry(36, 0.04, 62), lineMat);
    boxLine.position.set(stX, topY + 0.065, stZ);
    // 用镂空边线代替实心面：4条白线
    group.remove(boxLine);
    var lineSpecs = [
      [38, 0.35, 0, -32], [38, 0.35, 0, 32],
      [0.35, 64, -19, 0], [0.35, 64, 19, 0],
      [38, 0.35, 0, 0]
    ];
    for (var ls = 0; ls < lineSpecs.length; ls++) {
      var sp = lineSpecs[ls];
      var lmMesh = new THREE.Mesh(new THREE.BoxGeometry(sp[0], 0.03, sp[1]), lineMat);
      lmMesh.position.set(stX + sp[2], topY + 0.065, stZ + sp[3]);
      group.add(lmMesh);
    }
    var centerRing = new THREE.Mesh(new THREE.RingGeometry(5.6, 6.0, 24), lineMat);
    centerRing.rotation.x = -Math.PI * 0.5;
    centerRing.position.set(stX, topY + 0.07, stZ);
    group.add(centerRing);

    // 体育场西侧阶梯看台 (X = +8)
    for (var step = 0; step < 5; step++) {
      var tier = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.8 + step * 0.7, 72), mats.granite);
      tier.position.set(9.5 - step * 1.9, topY + (0.8 + step * 0.7) * 0.5, stZ);
      tier.castShadow = true;
      tier.receiveShadow = true;
      group.add(tier);
    }
    var standCanopy = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.5, 74), mats.whiteWall);
    standCanopy.position.set(6.0, topY + 6.8, stZ);
    standCanopy.castShadow = true;
    group.add(standCanopy);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 6.0, stZ, 4.8, 37.0, topY, topY + 7.2);

    var light = new THREE.PointLight(0xffe4b2, 0, 75, 1.7);
    light.position.set(0, topY + 10.0, -56);
    group.add(light);
    nightEmitters.lights.push(light);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L9: 棉湖人民广场 (825, 480), rotY = 0
  // ---------------------------------------------------------------------------
  function buildPeoplePlaza(THREE, Geo, Textures, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('people_plaza');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.28;

    group.add(createPlinth(THREE, 130, 110, fp.minY, topY, mats.stonePaving));

    // 四角绿化树池草坪
    var lawnCorners = [[-46, 36], [46, 36], [-46, -38], [46, -38]];
    for (var lc = 0; lc < lawnCorners.length; lc++) {
      var lcp = lawnCorners[lc];
      var lBed = new THREE.Mesh(new THREE.BoxGeometry(28, 0.35, 22), mats.granite);
      lBed.position.set(lcp[0], topY + 0.175, lcp[1]);
      group.add(lBed);
      var lGrass = new THREE.Mesh(new THREE.BoxGeometry(26.5, 0.1, 20.5), mats.lawn);
      lGrass.position.set(lcp[0], topY + 0.38, lcp[1]);
      lGrass.receiveShadow = true;
      group.add(lGrass);
    }

    // 中央喷泉水池与文化主题纪念雕塑 (0, 0)
    var poolWall = new THREE.Mesh(new THREE.CylinderGeometry(11.5, 12.0, 0.75, 28), mats.granite);
    poolWall.position.set(0, topY + 0.375, 2);
    poolWall.receiveShadow = true;
    group.add(poolWall);
    var poolWater = new THREE.Mesh(new THREE.CylinderGeometry(10.6, 10.6, 0.6, 28), mats.poolWater);
    poolWater.position.set(0, topY + 0.36, 2);
    group.add(poolWater);

    var sculpBase = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.0, 1.8, 12), mats.granite);
    sculpBase.position.set(0, topY + 0.9, 2);
    group.add(sculpBase);
    var obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.7, 12.5, 4), mats.redFlag);
    obelisk.position.set(0, topY + 8.0, 2);
    obelisk.rotation.y = Math.PI * 0.25;
    obelisk.castShadow = true;
    group.add(obelisk);
    var ring = new THREE.Mesh(new THREE.TorusGeometry(2.8, 0.28, 10, 24), mats.goldAccent);
    ring.position.set(0, topY + 7.5, 2);
    ring.castShadow = true;
    group.add(ring);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, 2, 4.2, 4.2, topY, topY + 14.5);

    // 南侧升旗台 (Z = +36, 面向棉湖大道)
    var flagStage = new THREE.Mesh(new THREE.BoxGeometry(16, 0.85, 8), mats.granite);
    flagStage.position.set(0, topY + 0.425, 36);
    group.add(flagStage);
    for (var f = -1; f <= 1; f++) {
      var fpole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, f === 0 ? 15 : 12.5, 8), mats.metalSilver);
      fpole.position.set(f * 3.8, topY + 0.85 + (f === 0 ? 7.5 : 6.25), 36);
      group.add(fpole);
    }
    var mainFlag = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.8, 0.06), mats.redFlag);
    mainFlag.position.set(1.45, topY + 14.6, 36);
    group.add(mainFlag);
    addPlaque(THREE, Textures, group, '棉湖人民广场', 'civic_blue', 9.0, 1.7, 0, topY + 1.4, 44.5);

    // 东西两侧休闲绿化廊架 (X = ±44, Z = +2)
    for (var ps = -1; ps <= 1; ps += 2) {
      var px = ps * 44;
      for (var pz = -12; pz <= 12; pz += 6) {
        var pCol = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.8, 0.45), mats.granite);
        pCol.position.set(px - 2.0, topY + 1.9, pz);
        group.add(pCol);
        var pCol2 = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.8, 0.45), mats.granite);
        pCol2.position.set(px + 2.0, topY + 1.9, pz);
        group.add(pCol2);
      }
      var beam = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.35, 28), mats.darkWood);
      beam.position.set(px, topY + 3.9, 0);
      beam.castShadow = true;
      group.add(beam);
    }

    // 北侧市民文化展馆低层公建 (Z = -34)
    var pavHall = new THREE.Mesh(new THREE.BoxGeometry(50, 9.2, 18), mats.glassCurtain);
    pavHall.position.set(0, topY + 4.6, -34);
    pavHall.castShadow = true;
    pavHall.receiveShadow = true;
    group.add(pavHall);
    var pavRoof = new THREE.Mesh(new THREE.BoxGeometry(54, 1.1, 22), mats.whiteWall);
    pavRoof.position.set(0, topY + 9.7, -34);
    pavRoof.castShadow = true;
    group.add(pavRoof);
    addPlaque(THREE, Textures, group, '市民文化中心', 'civic_blue', 8.5, 1.6, 0, topY + 8.4, -24.8);
    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -34, 25, 9, topY, topY + 10.5);

    var light = new THREE.PointLight(0xffcf82, 0, 72, 1.7);
    light.position.set(0, topY + 12.0, 2);
    group.add(light);
    nightEmitters.lights.push(light);

    return group;
  }

  // ---------------------------------------------------------------------------
  // L10: 棉湖客运站 (785, 140), rotY = 0 (道江路中东段南侧，北面朝道江路)
  // ---------------------------------------------------------------------------
  function buildBusStation(THREE, Geo, Textures, mats, colliders, nightEmitters) {
    var lm = Geo.getLandmarkById('bus_station');
    var group = new THREE.Group();
    group.name = lm.id;
    group.position.set(lm.x, 0, lm.z);
    group.rotation.y = lm.rotationY;

    var fp = sampleFootprintGround(Geo, lm.x, lm.z, lm.halfW, lm.halfD, lm.rotationY);
    var topY = fp.maxY + 0.25;

    group.add(createPlinth(THREE, 90, 70, fp.minY, topY, mats.stonePaving));

    // 南半区沥青发车场停机坪 (Z ∈ [+4, +34])
    var apron = new THREE.Mesh(new THREE.BoxGeometry(86, 0.12, 32), mats.asphalt);
    apron.position.set(0, topY + 0.06, 17);
    apron.receiveShadow = true;
    group.add(apron);

    // 标志性弧形拱顶候车大厅 (Z = -6)
    var hallW = 54;
    var hallD = 16;
    var hallH = 7.8;
    var hallBody = new THREE.Mesh(new THREE.BoxGeometry(hallW, hallH, hallD), mats.glassCurtain);
    hallBody.position.set(0, topY + hallH * 0.5, -6);
    hallBody.castShadow = true;
    hallBody.receiveShadow = true;
    group.add(hallBody);

    // 拱形金属大跨度波浪雨棚屋面
    var archRoof = new THREE.Mesh(
      new THREE.CylinderGeometry(hallD * 0.65, hallD * 0.65, hallW + 8, 16, 1, false, 0, Math.PI),
      mats.metalRoofBlue
    );
    archRoof.rotation.z = Math.PI * 0.5;
    archRoof.rotation.y = Math.PI * 0.5;
    archRoof.scale.set(1.0, 0.32, 1.0);
    archRoof.position.set(0, topY + hallH - 0.3, -6);
    archRoof.castShadow = true;
    group.add(archRoof);

    // 站前挑出式迎宾雨棚与“棉湖客运站”醒目标识 (朝北 -Z 面向道江路)
    var frontCanopy = new THREE.Mesh(new THREE.BoxGeometry(34, 0.6, 5.5), mats.metalSilver);
    frontCanopy.position.set(0, topY + 5.2, -16.5);
    frontCanopy.castShadow = true;
    group.add(frontCanopy);
    addPlaque(THREE, Textures, group, '棉湖客运站', 'civic_blue', 10.5, 2.0, 0, topY + 6.4, -19.2, Math.PI);
    addPlaque(THREE, Textures, group, '棉湖客运站', 'civic_blue', 10.5, 2.0, 0, topY + 6.4, 2.2, 0);

    addLocalObb(colliders, lm.x, lm.z, lm.rotationY, 0, -6, hallW * 0.5, hallD * 0.5, topY, topY + 11.5);

    // 发车区柱列雨棚 (Z = +6)
    var bayCanopy = new THREE.Mesh(new THREE.BoxGeometry(62, 0.45, 7.5), mats.metalSilver);
    bayCanopy.position.set(0, topY + 4.8, 6);
    bayCanopy.castShadow = true;
    group.add(bayCanopy);
    for (var bc = -24; bc <= 24; bc += 12) {
      var bPost = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 4.8, 8), mats.metalSilver);
      bPost.position.set(bc, topY + 2.4, 5.5);
      group.add(bPost);
    }

    // 6 辆停靠发车位的简化长途大巴客车模型
    var busBodyColors = [0xf2f4f7, 0x2a699e, 0xd9e3ec, 0x3b7a57, 0xf2f4f7, 0x2a699e];
    var busGeo = new THREE.BoxGeometry(2.6, 2.6, 9.6);
    var glassGeo = new THREE.BoxGeometry(2.66, 1.0, 9.2);
    var wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.35, 10);
    for (var bi = 0; bi < 6; bi++) {
      var bx = -25 + bi * 10;
      var bz = 14.5 + (bi % 2) * 2.2;
      var bMat = new THREE.MeshStandardMaterial({ color: busBodyColors[bi], roughness: 0.45, metalness: 0.15 });
      var busBody = new THREE.Mesh(busGeo, bMat);
      busBody.position.set(bx, topY + 1.65, bz);
      busBody.castShadow = true;
      group.add(busBody);

      var busGlass = new THREE.Mesh(glassGeo, mats.glassCurtain);
      busGlass.position.set(bx, topY + 2.15, bz);
      group.add(busGlass);

      for (var wz = -1; wz <= 1; wz += 2) {
        for (var wx = -1; wx <= 1; wx += 2) {
          var wh = new THREE.Mesh(wheelGeo, mats.darkWheel);
          wh.rotation.z = Math.PI * 0.5;
          wh.position.set(bx + wx * 1.18, topY + 0.45, bz + wz * 2.9);
          group.add(wh);
        }
      }
      addLocalObb(colliders, lm.x, lm.z, lm.rotationY, bx, bz, 1.35, 4.9, topY, topY + 3.2);
    }

    var light = new THREE.PointLight(0xffe0b0, 0, 60, 1.7);
    light.position.set(0, topY + 6.5, -17.0);
    group.add(light);
    nightEmitters.lights.push(light);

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

    // 共享地标材质集合
    var lanternMat = new THREE.MeshStandardMaterial({
      color: 0xd93526,
      emissive: new THREE.Color(0xff5a28),
      emissiveIntensity: 0.15,
      roughness: 0.4
    });
    var warmWindowMat = new THREE.MeshStandardMaterial({
      color: 0x3b4d5e,
      emissive: new THREE.Color(0xffcf78),
      emissiveIntensity: 0.05,
      roughness: 0.3
    });
    var glassCurtainMat = Textures.getMaterial('glass_curtain', {
      repeatX: 2,
      repeatY: 1,
      roughness: 0.25,
      metalness: 0.35
    });
    var modernWarmMat = Textures.getMaterial('modern_facade_warm', { repeatX: 3, repeatY: 2, roughness: 0.72 });
    var modernGreyMat = Textures.getMaterial('modern_facade_grey', { repeatX: 2, repeatY: 2, roughness: 0.75 });

    nightEmitters.emissiveMaterials.push(
      { material: lanternMat, dayIntensity: 0.15, duskIntensity: 2.4 },
      { material: warmWindowMat, dayIntensity: 0.05, duskIntensity: 1.75 },
      { material: glassCurtainMat, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: modernWarmMat, dayIntensity: 0.0, duskIntensity: 1.35 },
      { material: modernGreyMat, dayIntensity: 0.0, duskIntensity: 1.35 }
    );

    var mats = {
      whiteWall: Textures.getMaterial('white_plaster', { repeatX: 2, repeatY: 1, roughness: 0.88 }),
      greyTile: Textures.getMaterial('grey_tile', { repeatX: 2, repeatY: 2, roughness: 0.86 }),
      greyBrick: Textures.getMaterial('grey_brick', { repeatX: 2, repeatY: 2, roughness: 0.88 }),
      redBrick: Textures.getMaterial('red_brick', { repeatX: 2, repeatY: 2, roughness: 0.85 }),
      qianci: Textures.getMaterial('qianci_trim', { repeatX: 3, repeatY: 1, roughness: 0.45 }),
      stonePaving: Textures.getMaterial('stone_paving', { repeatX: 4, repeatY: 4, roughness: 0.86 }),
      granite: Textures.getMaterial('granite', { repeatX: 2, repeatY: 2, roughness: 0.74 }),
      darkWood: Textures.getMaterial('wood_dark', { repeatX: 1, repeatY: 1, roughness: 0.72 }),
      asphalt: Textures.getMaterial('asphalt', { repeatX: 4, repeatY: 2, roughness: 0.84 }),
      trackRed: Textures.getMaterial('track_red', { repeatX: 1, repeatY: 1, roughness: 0.85, side: THREE.DoubleSide }),
      modernWarm: modernWarmMat,
      modernGrey: modernGreyMat,
      glassCurtain: glassCurtainMat,
      warmWindow: warmWindowMat,
      lantern: lanternMat,
      redWood: new THREE.MeshStandardMaterial({ color: 0x82241e, roughness: 0.65 }),
      bronze: new THREE.MeshStandardMaterial({ color: 0x625036, roughness: 0.48, metalness: 0.65 }),
      goldAccent: new THREE.MeshStandardMaterial({ color: 0xdba83b, roughness: 0.35, metalness: 0.7 }),
      lawn: new THREE.MeshStandardMaterial({ color: 0x4c873f, roughness: 0.9 }),
      orangeCream: new THREE.MeshStandardMaterial({ color: 0xd87a46, roughness: 0.78 }),
      redFlag: new THREE.MeshStandardMaterial({ color: 0xc92522, roughness: 0.72 }),
      metalSilver: new THREE.MeshStandardMaterial({ color: 0xb6c0ca, roughness: 0.35, metalness: 0.75 }),
      metalRoofBlue: new THREE.MeshStandardMaterial({ color: 0x3b678c, roughness: 0.42, metalness: 0.55 }),
      poolWater: new THREE.MeshStandardMaterial({ color: 0x2f7d82, roughness: 0.18, metalness: 0.2 }),
      whiteLine: new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.7 }),
      darkWheel: new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.9 })
    };

    var builders = {
      guo_mansion: buildGuoMansion,
      yongchang_temple: buildYongchangTemple,
      xingdao_academy: buildXingdaoAcademy,
      hong_ancestral: buildHongAncestral,
      chapel_huaguo: buildChapelAndHuaguo,
      town_gov: buildTownGov,
      mianhu_school: buildMianhuSchool,
      people_plaza: buildPeoplePlaza,
      bus_station: buildBusStation
    };

    var keys = Object.keys(builders);
    for (var i = 0; i < keys.length; i++) {
      var id = keys[i];
      var lmGroup = builders[id](THREE, Geo, Textures, mats, colliders, nightEmitters);
      group.add(lmGroup);
      if (context && context.landmarkers) {
        context.landmarkers[id] = lmGroup;
      }
    }

    // 日月双岛常月亭与景观（注意：不覆盖 roads-bridges.js 已注册的 context.landmarkers.yunhu_bridge）
    var changyueGroup = buildChangyuePavilionAndMoonIsland(THREE, Geo, Textures, mats, colliders, nightEmitters);
    group.add(changyueGroup);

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
