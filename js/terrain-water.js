(function (global) {
  'use strict';

  var MianhuApp = (global.MianhuApp = global.MianhuApp || {});

  function srgbToLinearChannel(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function hexToLinearRgb(hex) {
    var r = ((hex >> 16) & 255) / 255;
    var g = ((hex >> 8) & 255) / 255;
    var b = (hex & 255) / 255;
    return [srgbToLinearChannel(r), srgbToLinearChannel(g), srgbToLinearChannel(b)];
  }

  function lerp3(a, b, t, out) {
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  }

  // 预计算线性色彩调色板（避免在每顶点色循环内重复创建 THREE.Color）
  var PAL = {
    riverBedDeep:   hexToLinearRgb(0x4c473e),
    riverBedEdge:   hexToLinearRgb(0x6c6556),
    embankStone:    hexToLinearRgb(0x888274),
    embankGrass:    hexToLinearRgb(0x658048),
    embankCrest:    hexToLinearRgb(0x948e80),
    lakeBedDeep:    hexToLinearRgb(0x43544b),
    lakeBedShore:   hexToLinearRgb(0x637359),
    parkLawn:       hexToLinearRgb(0x4c8a40),
    parkLawnVar:    hexToLinearRgb(0x5e994b),
    oldTownGround:  hexToLinearRgb(0x7c7468),
    oldTownDark:    hexToLinearRgb(0x6f685d),
    newTownGround:  hexToLinearRgb(0x878a80),
    fengjiangGround:hexToLinearRgb(0x828176),
    schoolPlaza:    hexToLinearRgb(0x9c988c),
    hospitalPlaza:  hexToLinearRgb(0x9ea4a0),
    canalBank:      hexToLinearRgb(0x5a6849),
    forestFoot:     hexToLinearRgb(0x497439),
    forestMid:      hexToLinearRgb(0x2f5a2b),
    forestRidge:    hexToLinearRgb(0x436a36),
    rockPeak:       hexToLinearRgb(0x6c725e),
    paddyA:         hexToLinearRgb(0x587e3f),
    paddyB:         hexToLinearRgb(0x6b8d49),
    paddyC:         hexToLinearRgb(0x7c8649),
    paddyD:         hexToLinearRgb(0x4b6e39),
    paddyBund:      hexToLinearRgb(0x797254)
  };

  var _colorTmp = [0, 0, 0];

  function computeTerrainColor(Geo, x, z, y, out) {
    var river = Geo.getRiverInfo(x, z);
    var side = river.side;
    var noise1 = 0.5 + 0.5 * Math.sin(x * 0.017 + z * 0.013);
    var noise2 = 0.5 + 0.5 * Math.cos(x * 0.031 - z * 0.027);

    // 1. 榕江南河河槽与堤坡（依据真实 RIVER_POLY 河岸有向距离）
    if (river.inside) {
      var dIn = -river.signedDist;
      var tBed = Geo.smoothstep(0, 26, dIn);
      lerp3(PAL.riverBedEdge, PAL.riverBedDeep, tBed, out);
      return out;
    }

    var dOut = river.signedDist;
    if (dOut <= 28) {
      if (dOut <= 10) {
        lerp3(PAL.embankStone, PAL.embankGrass, Geo.smoothstep(0, 10, dOut), out);
        return out;
      }
      if (dOut <= 24) {
        lerp3(PAL.embankGrass, side >= 0 ? PAL.embankCrest : PAL.embankGrass, Geo.smoothstep(10, 24, dOut), out);
        return out;
      }
      var crestBase = side >= 0 ? PAL.embankCrest : PAL.embankGrass;
      var landBase = side >= 0 ? PAL.oldTownGround : PAL.fengjiangGround;
      lerp3(crestBase, landBase, Geo.smoothstep(24, 28, dOut), out);
      return out;
    }

    // 2. 云湖湖底、湖心岛与云湖公园边界（依据真实 Geo.YUNHU 多边形）
    var inYunhuBounds = x > 260 && x < 620 && z > 55 && z < 490;
    if (inYunhuBounds) {
      var inOuter = Geo.pointInPolygon(x, z, Geo.YUNHU.outerPoly);
      if (inOuter) {
        var inIsl = Geo.pointInPolygon(x, z, Geo.YUNHU.islandPoly);
        if (inIsl) {
          var dIsl = Geo.distanceToPolygon(x, z, Geo.YUNHU.islandPoly);
          var tIsl = 1.0 - Geo.smoothstep(0, 6, dIsl);
          lerp3(PAL.parkLawnVar, PAL.embankStone, tIsl * 0.45, out);
          return out;
        }
        var dEdge = Math.min(
          Geo.distanceToPolygon(x, z, Geo.YUNHU.outerPoly),
          Geo.distanceToPolygon(x, z, Geo.YUNHU.islandPoly)
        );
        lerp3(PAL.lakeBedShore, PAL.lakeBedDeep, Geo.smoothstep(0, 18, dEdge), out);
        return out;
      }
      if (Geo.pointInPolygon(x, z, Geo.YUNHU.parkPoly)) {
        lerp3(PAL.parkLawn, PAL.parkLawnVar, noise1 * 0.65 + noise2 * 0.35, out);
        return out;
      }
    }

    // 3. 远山丘陵与铁山笔架峰
    if (y > 9.0) {
      if (y < 38) {
        lerp3(PAL.paddyB, PAL.forestFoot, Geo.smoothstep(9, 38, y), out);
      } else if (y < 135) {
        lerp3(PAL.forestFoot, PAL.forestMid, Geo.smoothstep(38, 135, y), out);
      } else {
        lerp3(PAL.forestMid, PAL.forestRidge, Geo.smoothstep(135, 240, y), out);
        if (y > 210) {
          lerp3(out, PAL.rockPeak, Geo.smoothstep(210, 340, y) * (0.35 + 0.35 * noise2), out);
        }
      }
      var mMod = 0.92 + 0.14 * noise1;
      out[0] *= mMod;
      out[1] *= mMod;
      out[2] *= mMod;
      return out;
    }

    // 4. 湖东溪流（CANAL_SEGMENTS）边坡（仅在云湖之外）
    var dCanal = Geo.getCanalDistance(x, z);
    if (dCanal < 17) {
      if (dCanal <= Geo.CANAL_HALF_WIDTH) {
        lerp3(PAL.lakeBedDeep, PAL.canalBank, dCanal / Geo.CANAL_HALF_WIDTH, out);
      } else {
        lerp3(PAL.canalBank, PAL.parkLawn, Geo.smoothstep(Geo.CANAL_HALF_WIDTH, 17, dCanal), out);
      }
      return out;
    }

    // 5. OSM 土地利用区块着色（公园绿地 / 学校 / 医院 / 商业 / 现代住宅区）
    var lu = Geo.getLanduseAt(x, z);
    if (lu) {
      if (lu.type === 'park') {
        lerp3(PAL.parkLawn, PAL.parkLawnVar, noise1 * 0.65 + noise2 * 0.35, out);
        return out;
      }
      if (lu.type === 'school') {
        lerp3(PAL.schoolPlaza, PAL.newTownGround, noise2 * 0.25, out);
        return out;
      }
      if (lu.type === 'hospital' || lu.type === 'commercial') {
        lerp3(PAL.hospitalPlaza, PAL.newTownGround, noise1 * 0.2, out);
        return out;
      }
      if (lu.type === 'residential') {
        lerp3(PAL.newTownGround, PAL.schoolPlaza, noise1 * 0.18, out);
        return out;
      }
    }

    // 6. 老城核心（深暖灰石板基调）与东南现代城区
    if (side > 0 && x > -1280 && x < 1920 && z > -1320 && z < 1780) {
      var oldMaskX = Geo.smoothstep(-140, 20, x) * (1.0 - Geo.smoothstep(540, 700, x));
      var oldMaskZ = Geo.smoothstep(-660, -500, z) * (1.0 - Geo.smoothstep(220, 380, z));
      var oldMask = oldMaskX * oldMaskZ;

      lerp3(PAL.oldTownGround, PAL.oldTownDark, noise2 * 0.45, _colorTmp);
      lerp3(PAL.newTownGround, _colorTmp, oldMask, out);

      var urbanMod = 0.94 + 0.10 * noise1;
      out[0] *= urbanMod;
      out[1] *= urbanMod;
      out[2] *= urbanMod;

      // 城郊过渡带平滑融入水田果林
      var edgeX = Math.max(Geo.smoothstep(1560, 1920, x), Geo.smoothstep(-960, -1280, x));
      var edgeZ = Math.max(Geo.smoothstep(1420, 1780, z), Geo.smoothstep(-1050, -1320, z));
      var edgeBlend = Math.max(edgeX, edgeZ);
      if (edgeBlend > 0.01) {
        lerp3(PAL.paddyA, PAL.paddyB, noise2, _colorTmp);
        lerp3(out, _colorTmp, edgeBlend * 0.85, out);
      }
      return out;
    }

    // 7. 榕江西岸凤江镇建成区
    if (side < 0 && x > -1560 && x < -140 && z > -780 && z < 460) {
      var fjMaskX = Geo.smoothstep(-1560, -1340, x) * (1.0 - Geo.smoothstep(-260, -140, x));
      var fjMaskZ = Geo.smoothstep(-780, -580, z) * (1.0 - Geo.smoothstep(260, 460, z));
      var fjMask = fjMaskX * fjMaskZ;
      if (fjMask > 0.05) {
        lerp3(PAL.paddyB, PAL.fengjiangGround, fjMask, out);
        var fjMod = 0.95 + 0.08 * noise1;
        out[0] *= fjMod;
        out[1] *= fjMod;
        out[2] *= fjMod;
        return out;
      }
    }

    // 8. 外围水田拼块与林坡
    var cellX = Math.floor(x / 64);
    var cellZ = Math.floor(z / 64);
    var fx = (x - cellX * 64) / 64;
    var fz = (z - cellZ * 64) / 64;
    var cellHash = Math.abs(Math.sin(cellX * 12.9898 + cellZ * 78.233) * 43758.5453) % 1;

    if (fx < 0.055 || fz < 0.055) {
      out[0] = PAL.paddyBund[0];
      out[1] = PAL.paddyBund[1];
      out[2] = PAL.paddyBund[2];
    } else if (cellHash < 0.28) {
      out[0] = PAL.paddyA[0]; out[1] = PAL.paddyA[1]; out[2] = PAL.paddyA[2];
    } else if (cellHash < 0.56) {
      out[0] = PAL.paddyB[0]; out[1] = PAL.paddyB[1]; out[2] = PAL.paddyB[2];
    } else if (cellHash < 0.80) {
      out[0] = PAL.paddyC[0]; out[1] = PAL.paddyC[1]; out[2] = PAL.paddyC[2];
    } else {
      out[0] = PAL.paddyD[0]; out[1] = PAL.paddyD[1]; out[2] = PAL.paddyD[2];
    }

    if (y > 3.2) {
      lerp3(out, PAL.forestFoot, Geo.smoothstep(3.2, 9.0, y) * 0.65, out);
    }
    return out;
  }

  function computeAnalyticalNormal(Geo, x, z, eps) {
    var hL = Geo.getGroundHeight(x - eps, z);
    var hR = Geo.getGroundHeight(x + eps, z);
    var hD = Geo.getGroundHeight(x, z - eps);
    var hU = Geo.getGroundHeight(x, z + eps);
    var nx = hL - hR;
    var ny = 2.0 * eps;
    var nz = hD - hU;
    var len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  }

  // ---------------------------------------------------------------------------
  // 1. 双层地形网格（核心 4800m 480×480 [10m步长] + 外围 ±4800m 无缝裙边）
  // ---------------------------------------------------------------------------
  function buildCoreTerrain(THREE, Geo, mat) {
    var segs = 480;
    var size = 4800;
    var half = 2400;
    var stride = segs + 1;
    var vertCount = stride * stride;

    var positions = new Float32Array(vertCount * 3);
    var colors = new Float32Array(vertCount * 3);
    var uvs = new Float32Array(vertCount * 2);
    var rgb = [0, 0, 0];

    for (var iz = 0; iz <= segs; iz++) {
      var z = iz === 0 ? -half : (iz === segs ? half : -half + (iz / segs) * size);
      for (var ix = 0; ix <= segs; ix++) {
        var x = ix === 0 ? -half : (ix === segs ? half : -half + (ix / segs) * size);
        var y = Geo.getGroundHeight(x, z);
        var idx = iz * stride + ix;
        var i3 = idx * 3;
        positions[i3] = x;
        positions[i3 + 1] = y;
        positions[i3 + 2] = z;

        uvs[idx * 2] = x / 24.0;
        uvs[idx * 2 + 1] = z / 24.0;

        computeTerrainColor(Geo, x, z, y, rgb);
        colors[i3] = rgb[0];
        colors[i3 + 1] = rgb[1];
        colors[i3 + 2] = rgb[2];
      }
    }

    var indices = new Uint32Array(segs * segs * 6);
    var ptr = 0;
    for (var gz = 0; gz < segs; gz++) {
      for (var gx = 0; gx < segs; gx++) {
        var a = gz * stride + gx;
        var b = a + 1;
        var c = a + stride;
        var d = c + 1;
        indices[ptr++] = a;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = d;
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();

    // 统一 ±2400m 边界法线，彻底消除核心与裙边接缝明暗线
    var normals = geo.attributes.normal.array;
    for (var i = 0; i <= segs; i++) {
      var borderIndices = [
        i,                      // z = -2400
        segs * stride + i,      // z = +2400
        i * stride,             // x = -2400
        i * stride + segs       // x = +2400
      ];
      for (var k = 0; k < borderIndices.length; k++) {
        var bi = borderIndices[k] * 3;
        var n = computeAnalyticalNormal(Geo, positions[bi], positions[bi + 2], 4.0);
        normals[bi] = n[0];
        normals[bi + 1] = n[1];
        normals[bi + 2] = n[2];
      }
    }

    var mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'terrain_core';
    mesh.receiveShadow = true;
    return mesh;
  }

  function buildOuterSkirt(THREE, Geo, mat) {
    // 空心方形外环网格：内圈严格对齐 ±2400m 的 480 段顶点，外圈无缝延展至 ±4800m
    var segPerSide = 480;
    var perimCount = segPerSide * 4;
    var rings = 24;
    var vertCount = (rings + 1) * perimCount;

    var positions = new Float32Array(vertCount * 3);
    var colors = new Float32Array(vertCount * 3);
    var uvs = new Float32Array(vertCount * 2);
    var rgb = [0, 0, 0];

    for (var r = 0; r <= rings; r++) {
      var s = r / rings;
      var L = r === 0 ? 2400 : (r === rings ? 4800 : 2400 + 2400 * (0.35 * s + 0.65 * s * s));
      for (var u = 0; u < perimCount; u++) {
        var sideIdx = Math.floor(u / segPerSide);
        var stepIdx = u - sideIdx * segPerSide;
        var t = stepIdx / segPerSide;
        var coord = -L + 2 * L * t;
        var x, z;
        if (sideIdx === 0) {
          x = stepIdx === 0 ? -L : coord;
          z = -L;
        } else if (sideIdx === 1) {
          x = L;
          z = stepIdx === 0 ? -L : coord;
        } else if (sideIdx === 2) {
          x = stepIdx === 0 ? L : (L - 2 * L * t);
          z = L;
        } else {
          x = -L;
          z = stepIdx === 0 ? L : (L - 2 * L * t);
        }

        var y = Geo.getGroundHeight(x, z);
        var vIdx = r * perimCount + u;
        var i3 = vIdx * 3;
        positions[i3] = x;
        positions[i3 + 1] = y;
        positions[i3 + 2] = z;

        uvs[vIdx * 2] = x / 24.0;
        uvs[vIdx * 2 + 1] = z / 24.0;

        computeTerrainColor(Geo, x, z, y, rgb);
        colors[i3] = rgb[0];
        colors[i3 + 1] = rgb[1];
        colors[i3 + 2] = rgb[2];
      }
    }

    var indices = new Uint32Array(rings * perimCount * 6);
    var ptr = 0;
    for (var rk = 0; rk < rings; rk++) {
      var row0 = rk * perimCount;
      var row1 = (rk + 1) * perimCount;
      for (var uk = 0; uk < perimCount; uk++) {
        var uNext = (uk + 1) % perimCount;
        var a = row0 + uk;
        var b = row0 + uNext;
        var c = row1 + uk;
        var d = row1 + uNext;
        indices[ptr++] = a;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = d;
        indices[ptr++] = c;
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();

    // 内圈 r=0 顶点对齐核心区同一点解析法线
    var normals = geo.attributes.normal.array;
    for (var u0 = 0; u0 < perimCount; u0++) {
      var i30 = u0 * 3;
      var n = computeAnalyticalNormal(Geo, positions[i30], positions[i30 + 2], 4.0);
      normals[i30] = n[0];
      normals[i30 + 1] = n[1];
      normals[i30 + 2] = n[2];
    }

    var mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'terrain_outer_skirt';
    mesh.receiveShadow = true;
    return mesh;
  }

  // ---------------------------------------------------------------------------
  // 2. 自定义 GLSL 水面着色器与真实水系几何
  // ---------------------------------------------------------------------------
  function createWaterMaterial(THREE, isRiver, flowDirX, flowDirZ) {
    var uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime:         { value: 0 },
        uIsRiver:      { value: isRiver ? 1.0 : 0.0 },
        uFlowDir:      { value: new THREE.Vector2(flowDirX, flowDirZ) },
        uDeepColor:    { value: new THREE.Color(0x16525e).convertSRGBToLinear() },
        uShallowColor: { value: new THREE.Color(0x2d7b74).convertSRGBToLinear() },
        uSkyColor:     { value: new THREE.Color(0x72a6d8).convertSRGBToLinear() },
        uHorizonColor: { value: new THREE.Color(0xaec4d4).convertSRGBToLinear() },
        uSunDir:       { value: new THREE.Vector3(0.55, 0.42, 0.72).normalize() },
        uSunColor:     { value: new THREE.Color(0xffdfb0).convertSRGBToLinear() },
        uSunIntensity: { value: 1.15 }
      }
    ]);

    var vertexShader = [
      '#include <common>',
      '#include <fog_pars_vertex>',
      'attribute float aShore;',
      'varying vec3 vWorldPos;',
      'varying vec2 vUv;',
      'varying float vShore;',
      'void main() {',
      '  vUv = uv;',
      '  vShore = aShore;',
      '  vec4 worldPos = modelMatrix * vec4(position, 1.0);',
      '  vWorldPos = worldPos.xyz;',
      '  vec4 mvPosition = viewMatrix * worldPos;',
      '  gl_Position = projectionMatrix * mvPosition;',
      '  #include <fog_vertex>',
      '}'
    ].join('\n');

    var fragmentShader = [
      '#include <common>',
      '#include <fog_pars_fragment>',
      'uniform float uTime;',
      'uniform float uIsRiver;',
      'uniform vec2 uFlowDir;',
      'uniform vec3 uDeepColor;',
      'uniform vec3 uShallowColor;',
      'uniform vec3 uSkyColor;',
      'uniform vec3 uHorizonColor;',
      'uniform vec3 uSunDir;',
      'uniform vec3 uSunColor;',
      'uniform float uSunIntensity;',
      'varying vec3 vWorldPos;',
      'varying vec2 vUv;',
      'varying float vShore;',
      '',
      'float waveHeight(vec2 p, float t) {',
      '  vec2 flow = uFlowDir * t * 14.0;',
      '  float h = 0.0;',
      '  if (uIsRiver > 0.5) {',
      '    vec2 q1 = p - flow;',
      '    vec2 q2 = p - flow * 0.65;',
      '    h += sin(q1.x * 0.14 + q1.y * 0.09 + t * 1.4) * 0.30;',
      '    h += cos(q2.x * 0.08 - q2.y * 0.17 - t * 1.1) * 0.26;',
      '    h += sin((q1.x + q1.y) * 0.38 + t * 2.4) * 0.15;',
      '    h += cos((q2.x * 0.62 - q2.y * 0.54) + t * 3.0) * 0.10;',
      '    h += sin((q1.x * 1.25 - q1.y * 0.95) - t * 3.6) * 0.055;',
      '    h += cos((q2.x * 1.65 + q2.y * 1.45) + t * 4.1) * 0.04;',
      '  } else {',
      '    float r = length(p - vec2(388.0, 285.0));',
      '    h += sin(r * 0.22 - t * 1.5) * 0.22;',
      '    h += sin(p.x * 0.18 + p.y * 0.14 + t * 1.3) * 0.24;',
      '    h += cos(p.x * 0.34 - p.y * 0.29 - t * 1.8) * 0.17;',
      '    h += sin((p.x - p.y) * 0.68 + t * 2.5) * 0.10;',
      '    h += cos((p.x * 1.45 + p.y * 1.25) - t * 3.4) * 0.055;',
      '  }',
      '  return h;',
      '}',
      '',
      'void main() {',
      '  vec2 p = vWorldPos.xz;',
      '  float eps = 0.24;',
      '  float h0 = waveHeight(p, uTime);',
      '  float hx = waveHeight(p + vec2(eps, 0.0), uTime);',
      '  float hz = waveHeight(p + vec2(0.0, eps), uTime);',
      '  float amp = mix(0.044, 0.060, uIsRiver);',
      '  vec3 N = normalize(vec3((h0 - hx) * amp / eps, 1.0, (h0 - hz) * amp / eps));',
      '  vec3 V = normalize(cameraPosition - vWorldPos);',
      '  float ndotv = clamp(dot(N, V), 0.0, 1.0);',
      '  float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.0);',
      '',
      '  float shoreMix = clamp(vShore, 0.0, 1.0);',
      '  vec3 baseWater = mix(uDeepColor, uShallowColor, shoreMix * 0.85);',
      '  baseWater *= 0.94 + 0.09 * h0;',
      '',
      '  vec3 R = reflect(-V, N);',
      '  float skyT = clamp(R.y * 1.35 + 0.12, 0.0, 1.0);',
      '  vec3 envRefl = mix(uHorizonColor, uSkyColor, skyT);',
      '',
      '  vec3 col = mix(baseWater, envRefl, clamp(fresnel * 0.45, 0.06, 0.46));',
      '',
      '  vec3 H = normalize(uSunDir + V);',
      '  float spec = pow(max(dot(N, H), 0.0), 160.0);',
      '  float specBroad = pow(max(dot(N, H), 0.0), 28.0) * 0.11;',
      '  col += uSunColor * (spec * 1.35 + specBroad) * uSunIntensity;',
      '',
      '  float foamBand = smoothstep(0.74, 0.98, shoreMix);',
      '  float foamRipple = 0.5 + 0.5 * sin(shoreMix * 26.0 - uTime * 2.4 + h0 * 3.5);',
      '  float foam = foamBand * (0.28 + 0.72 * foamRipple);',
      '  col = mix(col, mix(uShallowColor * 1.25, vec3(0.78, 0.85, 0.86), 0.35), foam * 0.18);',
      '',
      '  gl_FragColor = vec4(col, 1.0);',
      '  #include <tonemapping_fragment>',
      '  #include <encodings_fragment>',
      '  #include <fog_fragment>',
      '}'
    ].join('\n');

    return new THREE.ShaderMaterial({
      uniforms: uniforms,
      vertexShader: vertexShader,
      fragmentShader: fragmentShader,
      fog: true
    });
  }

  function resamplePolyline(points, maxStep) {
    var out = [];
    for (var i = 0; i < points.length - 1; i++) {
      var ax = points[i][0], az = points[i][1];
      var bx = points[i + 1][0], bz = points[i + 1][1];
      var len = Math.hypot(bx - ax, bz - az);
      var steps = Math.max(1, Math.ceil(len / maxStep));
      for (var s = 0; s < steps; s++) {
        var t = s / steps;
        out.push([ax + (bx - ax) * t, az + (bz - az) * t]);
      }
    }
    out.push(points[points.length - 1].slice());
    return out;
  }

  // A. 榕江南河变宽水面（直接配对采样 RIVER_WEST_BANK 与 RIVER_EAST_BANK，延伸至 ±5800m 覆盖 ±4800m 全域）
  function buildRongjiangWaterGeometry(THREE, Geo) {
    var cPts = resamplePolyline(Geo.RIVER_CURVE_POINTS, 28);
    var westBank = Geo.RIVER_WEST_BANK;
    var eastBank = Geo.RIVER_EAST_BANK;
    var crossSegs = 8;
    var cols = crossSegs + 1;
    var vertCount = cPts.length * cols;

    var positions = new Float32Array(vertCount * 3);
    var uvs = new Float32Array(vertCount * 2);
    var shores = new Float32Array(vertCount);
    var cumDist = 0;
    var yLevel = Geo.RIVER_WATER_Y;
    var tuck = 3.2; // 岸缘微嵌入河岸斜坡 3.2m 下方，杜绝弯道露缝

    var prevWParam = -1;
    var prevEParam = -1;

    for (var i = 0; i < cPts.length; i++) {
      var p = cPts[i];
      if (i > 0) {
        cumDist += Math.hypot(p[0] - cPts[i - 1][0], p[1] - cPts[i - 1][1]);
      }
      var wRes = Geo.closestOnPolyline(p[0], p[1], westBank);
      var wParam = wRes.segIdx + wRes.t;
      if (wParam < prevWParam) {
        wParam = prevWParam;
      } else {
        prevWParam = wParam;
      }
      var wSeg = Math.min(westBank.length - 2, Math.floor(wParam));
      var wT = wParam - wSeg;
      var wA = westBank[wSeg], wB = westBank[wSeg + 1];
      var wx = wA[0] + (wB[0] - wA[0]) * wT;
      var wz = wA[1] + (wB[1] - wA[1]) * wT;

      var eRes = Geo.closestOnPolyline(p[0], p[1], eastBank);
      var eParam = eRes.segIdx + eRes.t;
      if (eParam < prevEParam) {
        eParam = prevEParam;
      } else {
        prevEParam = eParam;
      }
      var eSeg = Math.min(eastBank.length - 2, Math.floor(eParam));
      var eT = eParam - eSeg;
      var eA = eastBank[eSeg], eB = eastBank[eSeg + 1];
      var ex = eA[0] + (eB[0] - eA[0]) * eT;
      var ez = eA[1] + (eB[1] - eA[1]) * eT;

      var dx = ex - wx;
      var dz = ez - wz;
      var spanLen = Math.hypot(dx, dz) || 1;
      var ux = dx / spanLen;
      var uz = dz / spanLen;
      var wExtX = wx - ux * tuck;
      var wExtZ = wz - uz * tuck;
      var eExtX = ex + ux * tuck;
      var eExtZ = ez + uz * tuck;

      for (var c = 0; c <= crossSegs; c++) {
        var u = c / crossSegs;
        var idx = i * cols + c;
        positions[idx * 3] = wExtX + (eExtX - wExtX) * u;
        positions[idx * 3 + 1] = yLevel;
        positions[idx * 3 + 2] = wExtZ + (eExtZ - wExtZ) * u;

        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = cumDist / 120.0;

        var absLat = Math.abs(u * 2 - 1);
        shores[idx] = Math.max(0, Math.min(1, (absLat - 0.52) / 0.48));
      }
    }

    var indices = [];
    function pushTriUp(ia, ib, ic) {
      var ax = positions[ia * 3], az = positions[ia * 3 + 2];
      var bx = positions[ib * 3], bz = positions[ib * 3 + 2];
      var cx = positions[ic * 3], cz = positions[ic * 3 + 2];
      var ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      if (Math.abs(ny) < 1e-4) return;
      if (ny > 0) {
        indices.push(ia, ib, ic);
      } else {
        indices.push(ia, ic, ib);
      }
    }
    for (var i2 = 0; i2 < cPts.length - 1; i2++) {
      for (var c2 = 0; c2 < crossSegs; c2++) {
        var a = i2 * cols + c2;
        var b = a + 1;
        var cIdx = a + cols;
        var d = cIdx + 1;
        pushTriUp(a, b, cIdx);
        pushTriUp(b, d, cIdx);
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('aShore', new THREE.BufferAttribute(shores, 1));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // B. 2D 含孔洞多边形耳切法（用于云湖真实 S 曲轮廓扣除湖心岛）
  function signedAreaXZ(poly) {
    var sum = 0;
    for (var i = 0; i < poly.length; i++) {
      var a = poly[i];
      var b = poly[(i + 1) % poly.length];
      sum += a[0] * b[1] - b[0] * a[1];
    }
    return sum * 0.5;
  }

  function cleanClosedPoly(raw) {
    var pts = [];
    for (var i = 0; i < raw.length; i++) {
      var p = raw[i];
      if (pts.length > 0 && Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) < 1e-4) {
        continue;
      }
      pts.push([p[0], p[1]]);
    }
    if (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-4) {
      pts.pop();
    }
    return pts;
  }

  // 按边向外（outwardSign = +1）或向内（outwardSign = -1）微偏置多边形，使水面严密咬合岸坡
  function offsetPolyXZ(poly, amount) {
    var ccw = signedAreaXZ(poly) > 0;
    var n = poly.length;
    var out = [];
    for (var i = 0; i < n; i++) {
      var prev = poly[(i - 1 + n) % n];
      var curr = poly[i];
      var next = poly[(i + 1) % n];
      var e1x = curr[0] - prev[0], e1z = curr[1] - prev[1];
      var l1 = Math.hypot(e1x, e1z) || 1;
      e1x /= l1; e1z /= l1;
      var e2x = next[0] - curr[0], e2z = next[1] - curr[1];
      var l2 = Math.hypot(e2x, e2z) || 1;
      e2x /= l2; e2z /= l2;
      // CCW 多边形在 XZ 平面右侧法线 (+dz, -dx) 为外法线
      var sign = ccw ? 1 : -1;
      var n1x = sign * e1z, n1z = -sign * e1x;
      var n2x = sign * e2z, n2z = -sign * e2x;
      var bx = n1x + n2x, bz = n1z + n2z;
      var bl = Math.hypot(bx, bz);
      if (bl < 1e-4) {
        out.push([curr[0] + n1x * amount, curr[1] + n1z * amount]);
      } else {
        bx /= bl; bz /= bl;
        var dot = bx * n1x + bz * n1z;
        var scale = Math.min(1.6, 1.0 / Math.max(0.45, dot));
        out.push([curr[0] + bx * amount * scale, curr[1] + bz * amount * scale]);
      }
    }
    return out;
  }

  function pointInTriXZ(px, pz, ax, az, bx, bz, cx, cz) {
    var v0x = cx - ax, v0z = cz - az;
    var v1x = bx - ax, v1z = bz - az;
    var v2x = px - ax, v2z = pz - az;
    var dot00 = v0x * v0x + v0z * v0z;
    var dot01 = v0x * v1x + v0z * v1z;
    var dot02 = v0x * v2x + v0z * v2z;
    var dot11 = v1x * v1x + v1z * v1z;
    var dot12 = v1x * v2x + v1z * v2z;
    var denom = dot00 * dot11 - dot01 * dot01;
    if (Math.abs(denom) < 1e-10) return false;
    var inv = 1 / denom;
    var u = (dot11 * dot02 - dot01 * dot12) * inv;
    var v = (dot00 * dot12 - dot01 * dot02) * inv;
    return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6;
  }

  function segsIntersectXZ(ax, az, bx, bz, cx, cz, dx, dz) {
    function ccw(p1x, p1z, p2x, p2z, p3x, p3z) {
      return (p3z - p1z) * (p2x - p1x) > (p2z - p1z) * (p3x - p1x);
    }
    return ccw(ax, az, cx, cz, dx, dz) !== ccw(bx, bz, cx, cz, dx, dz) &&
           ccw(ax, az, bx, bz, cx, cz) !== ccw(ax, az, bx, bz, dx, dz);
  }

  function bridgeHoleIntoOuter(outerCCW, holeCW) {
    // 找孔洞最右顶点（最大 X），向 +X 射线求与外环最近交点并桥接
    var hIdx = 0;
    for (var i = 1; i < holeCW.length; i++) {
      if (holeCW[i][0] > holeCW[hIdx][0]) hIdx = i;
    }
    var hx = holeCW[hIdx][0];
    var hz = holeCW[hIdx][1];

    var bestT = Infinity;
    var bestEdge = -1;
    var bestX = hx;
    for (var j = 0; j < outerCCW.length; j++) {
      var a = outerCCW[j];
      var b = outerCCW[(j + 1) % outerCCW.length];
      if ((a[1] <= hz && b[1] > hz) || (b[1] <= hz && a[1] > hz)) {
        var tEdge = (hz - a[1]) / (b[1] - a[1]);
        var ix = a[0] + tEdge * (b[0] - a[0]);
        if (ix >= hx && (ix - hx) < bestT) {
          bestT = ix - hx;
          bestEdge = j;
          bestX = ix;
        }
      }
    }

    if (bestEdge < 0) {
      // 兜底：最近外环顶点
      var minD = Infinity;
      var minV = 0;
      for (var v = 0; v < outerCCW.length; v++) {
        var d = Math.hypot(outerCCW[v][0] - hx, outerCCW[v][1] - hz);
        if (d < minD) { minD = d; minV = v; }
      }
      bestEdge = minV;
    } else {
      var eA = outerCCW[bestEdge];
      var eB = outerCCW[(bestEdge + 1) % outerCCW.length];
      var candIdx = eA[0] >= eB[0] ? bestEdge : (bestEdge + 1) % outerCCW.length;
      // 检查三角形 (H, M, cand) 内是否有反射外环点阻挡可见性
      var bestAng = Infinity;
      var mx = bestX, mz = hz;
      var cx = outerCCW[candIdx][0], cz = outerCCW[candIdx][1];
      for (var k = 0; k < outerCCW.length; k++) {
        if (k === candIdx) continue;
        var pk = outerCCW[k];
        if (pk[0] >= hx && pointInTriXZ(pk[0], pk[1], hx, hz, mx, mz, cx, cz)) {
          var ang = Math.abs(Math.atan2(pk[1] - hz, pk[0] - hx));
          if (ang < bestAng) {
            bestAng = ang;
            candIdx = k;
          }
        }
      }
      bestEdge = candIdx;
    }

    // 拼接环：outer[0..bestEdge] -> hole[hIdx..hIdx] -> outer[bestEdge..end]
    var merged = [];
    for (var o1 = 0; o1 <= bestEdge; o1++) {
      merged.push(outerCCW[o1]);
    }
    for (var h = 0; h < holeCW.length; h++) {
      merged.push(holeCW[(hIdx + h) % holeCW.length]);
    }
    merged.push(holeCW[hIdx]);
    for (var o2 = bestEdge; o2 < outerCCW.length; o2++) {
      merged.push(outerCCW[o2]);
    }
    return merged;
  }

  function earClipCCW(pts) {
    var n = pts.length;
    if (n < 3) return [];
    var idxList = [];
    for (var i = 0; i < n; i++) idxList.push(i);
    var tris = [];
    var guard = n * n * 2;
    var ptr = 0;

    while (idxList.length > 3 && guard-- > 0) {
      var len = idxList.length;
      var found = false;
      for (var k = 0; k < len; k++) {
        var i0 = idxList[(ptr + k) % len];
        var i1 = idxList[(ptr + k + 1) % len];
        var i2 = idxList[(ptr + k + 2) % len];
        var ax = pts[i0][0], az = pts[i0][1];
        var bx = pts[i1][0], bz = pts[i1][1];
        var cx = pts[i2][0], cz = pts[i2][1];
        // CCW 凸耳条件: cross((B-A), (C-A)) > 0
        var cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
        if (cross <= 1e-8) continue;

        var hasInside = false;
        for (var m = 0; m < len; m++) {
          var im = idxList[m];
          if (im === i0 || im === i1 || im === i2) continue;
          var px = pts[im][0], pz = pts[im][1];
          if (Math.abs(px - ax) < 1e-6 && Math.abs(pz - az) < 1e-6) continue;
          if (Math.abs(px - bx) < 1e-6 && Math.abs(pz - bz) < 1e-6) continue;
          if (Math.abs(px - cx) < 1e-6 && Math.abs(pz - cz) < 1e-6) continue;
          if (pointInTriXZ(px, pz, ax, az, bx, bz, cx, cz)) {
            hasInside = true;
            break;
          }
        }
        if (!hasInside) {
          tris.push(i0, i1, i2);
          idxList.splice((ptr + k + 1) % len, 1);
          ptr = (ptr + k) % idxList.length;
          found = true;
          break;
        }
      }
      if (!found) break;
    }
    if (idxList.length === 3) {
      tris.push(idxList[0], idxList[1], idxList[2]);
    }
    return tris;
  }

  function buildYunhuWaterGeometry(THREE, Geo) {
    var outerClean = cleanClosedPoly(Geo.YUNHU.outerPoly);
    var islandClean = cleanClosedPoly(Geo.YUNHU.islandPoly);

    // outer 向外偏置 1.6m、island 向内收缩 1.6m，使水面嵌入湖岸和岛岸下，零露缝且零 Z-fighting
    if (signedAreaXZ(outerClean) < 0) outerClean.reverse(); // outer -> CCW
    if (signedAreaXZ(islandClean) > 0) islandClean.reverse(); // island -> CW

    var outerTucked = offsetPolyXZ(outerClean, 1.6);
    var islandTucked = offsetPolyXZ(islandClean, 1.6); // CW 环向“外(即岛内)”偏移正量

    var mergedPoly = bridgeHoleIntoOuter(outerTucked, islandTucked);
    var baseTris = earClipCCW(mergedPoly);

    // 将每个三角形细分为 16 个子三角形（2 级中点细分），保证湖面顶点密度以细腻呈现浅水岸线、雾效与高光
    var vertMap = new Map();
    var vertsXZ = [];
    var finalIndices = [];

    function getOrAddVert(x, z) {
      var key = Math.round(x * 100) + '_' + Math.round(z * 100);
      var existing = vertMap.get(key);
      if (existing !== undefined) return existing;
      var idx = vertsXZ.length;
      vertsXZ.push([x, z]);
      vertMap.set(key, idx);
      return idx;
    }

    function subdivideTri(i0, i1, i2, depth) {
      if (depth <= 0) {
        // 确认绕序在 +Y 朝上（XZ CCW -> (B-A)x(C-A) < 0 in Three.js? Wait: in Three.js XZ, (x,0,z) cross:
        // v1 = (bx-ax, 0, bz-az), v2 = (cx-ax, 0, cz-az)
        // v1 x v2 . y = (bz-az)*(cx-ax) - (bx-ax)*(cz-az)
        // For +Y normal, we need (bz-az)*(cx-ax) - (bx-ax)*(cz-az) > 0, i.e., (bx-ax)*(cz-az) - (bz-az)*(cx-ax) < 0!
        // Since mergedPoly is CCW ((bx-ax)*(cz-az)-(bz-az)*(cx-ax) > 0), swap i1 and i2 for +Y normal!
        finalIndices.push(i0, i2, i1);
        return;
      }
      var p0 = vertsXZ[i0], p1 = vertsXZ[i1], p2 = vertsXZ[i2];
      var m01 = getOrAddVert((p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5);
      var m12 = getOrAddVert((p1[0] + p2[0]) * 0.5, (p1[1] + p2[1]) * 0.5);
      var m20 = getOrAddVert((p2[0] + p0[0]) * 0.5, (p2[1] + p0[1]) * 0.5);
      subdivideTri(i0, m01, m20, depth - 1);
      subdivideTri(m01, i1, m12, depth - 1);
      subdivideTri(m20, m12, i2, depth - 1);
      subdivideTri(m01, m12, m20, depth - 1);
    }

    for (var t = 0; t < baseTris.length; t += 3) {
      var a = mergedPoly[baseTris[t]];
      var b = mergedPoly[baseTris[t + 1]];
      var c = mergedPoly[baseTris[t + 2]];
      var ia = getOrAddVert(a[0], a[1]);
      var ib = getOrAddVert(b[0], b[1]);
      var ic = getOrAddVert(c[0], c[1]);
      subdivideTri(ia, ib, ic, 2);
    }

    var y = Geo.YUNHU.waterY;
    var cx = Geo.YUNHU.center[0];
    var cz = Geo.YUNHU.center[1];
    var vCount = vertsXZ.length;
    var positions = new Float32Array(vCount * 3);
    var uvs = new Float32Array(vCount * 2);
    var shores = new Float32Array(vCount);

    for (var v = 0; v < vCount; v++) {
      var px = vertsXZ[v][0];
      var pz = vertsXZ[v][1];
      positions[v * 3] = px;
      positions[v * 3 + 1] = y;
      positions[v * 3 + 2] = pz;

      uvs[v * 2] = 0.5 + (px - cx) / (Geo.YUNHU.rx * 2.2);
      uvs[v * 2 + 1] = 0.5 + (pz - cz) / (Geo.YUNHU.rz * 2.2);

      var dOuter = Geo.distanceToPolygon(px, pz, Geo.YUNHU.outerPoly);
      var dIsl = Geo.distanceToPolygon(px, pz, Geo.YUNHU.islandPoly);
      var dShore = Math.min(dOuter, dIsl);
      shores[v] = Math.max(0, Math.min(1, 1.0 - dShore / 14.0));
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('aShore', new THREE.BufferAttribute(shores, 1));
    geo.setIndex(finalIndices);
    geo.computeVertexNormals();
    return geo;
  }

  // C. 湖东溪流水带（仅沿 CANAL_SEGMENTS.south 与 CANAL_SEGMENTS.north，严禁落入云湖多边形内部）
  function buildCanalWaterGeometry(THREE, Geo) {
    var segments = [Geo.CANAL_SEGMENTS.south, Geo.CANAL_SEGMENTS.north];
    var crossSegs = 4;
    var cols = crossSegs + 1;
    var halfW = Geo.CANAL_HALF_WIDTH + 2.5;
    var yCanal = Geo.CANAL_WATER_Y;
    var yRiver = Geo.RIVER_WATER_Y;

    var allPos = [];
    var allUv = [];
    var allShore = [];
    var allIdx = [];

    for (var sIdx = 0; sIdx < segments.length; sIdx++) {
      var rawPts = segments[sIdx];
      if (!rawPts || rawPts.length < 2) continue;
      var pts = resamplePolyline(rawPts, 18);

      // 裁除严格位于云湖外边界内部的端点，保证云湖内绝无溪流水面
      var filtered = [];
      for (var fi = 0; fi < pts.length; fi++) {
        var fp = pts[fi];
        if (Geo.pointInPolygon(fp[0], fp[1], Geo.YUNHU.outerPoly)) {
          continue;
        }
        filtered.push(fp);
      }
      if (filtered.length < 2) continue;

      var baseVert = allPos.length / 3;
      var cumDist = 0;

      for (var i = 0; i < filtered.length; i++) {
        var pt = filtered[i];
        if (i > 0) {
          cumDist += Math.hypot(pt[0] - filtered[i - 1][0], pt[1] - filtered[i - 1][1]);
        }
        var tx = 0, tz = 0;
        if (i === 0) {
          tx = filtered[1][0] - pt[0];
          tz = filtered[1][1] - pt[1];
        } else if (i === filtered.length - 1) {
          tx = pt[0] - filtered[i - 1][0];
          tz = pt[1] - filtered[i - 1][1];
        } else {
          tx = filtered[i + 1][0] - filtered[i - 1][0];
          tz = filtered[i + 1][1] - filtered[i - 1][1];
        }
        var tLen = Math.hypot(tx, tz) || 1;
        var nx = -tz / tLen;
        var nz = tx / tLen;

        // 当北段溪流接近/汇入榕江时，水面高程平滑降至河面以下汇合，避免浮在榕江之上
        var rInfo = Geo.getRiverInfo(pt[0], pt[1]);
        var yCenter = yCanal;
        if (rInfo.inside) {
          yCenter = yRiver - 0.12;
        } else if (rInfo.signedDist < 24) {
          var tDrop = 1.0 - Geo.smoothstep(0, 24, rInfo.signedDist);
          yCenter = yCanal + (yRiver - 0.08 - yCanal) * tDrop;
        }

        for (var c = 0; c <= crossSegs; c++) {
          var u = c / crossSegs;
          var lat = (u * 2 - 1) * halfW;
          var vx = pt[0] + nx * lat;
          var vz = pt[1] + nz * lat;
          // 防止边角顶点伸入云湖水面产生 Z-fighting
          if (Geo.pointInPolygon(vx, vz, Geo.YUNHU.outerPoly)) {
            vx = pt[0];
            vz = pt[1];
          }
          allPos.push(vx, yCenter, vz);
          allUv.push(u, cumDist / 80.0);
          var absLat = Math.abs(u * 2 - 1);
          allShore.push(Math.max(0, Math.min(1, (absLat - 0.45) / 0.55)));
        }

        if (i < filtered.length - 1) {
          for (var c2 = 0; c2 < crossSegs; c2++) {
            var a = baseVert + i * cols + c2;
            var b = a + 1;
            var cIdx = a + cols;
            var d = cIdx + 1;
            allIdx.push(a, b, cIdx, b, d, cIdx);
          }
        }
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(allPos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(allUv, 2));
    geo.setAttribute('aShore', new THREE.Float32BufferAttribute(allShore, 1));
    geo.setIndex(allIdx);
    geo.computeVertexNormals();
    return geo;
  }

  // ---------------------------------------------------------------------------
  // 3. 沿江路防洪堤墙、石砌护岸、云湖驳岸石栏 & 铁山远景山脊（合并降低 Draw Calls）
  // ---------------------------------------------------------------------------
  function pushBoxSegment(posArr, normArr, uvArr, idxArr, x0, z0, y0Bot, y0Top, x1, z1, y1Bot, y1Top, hw, uLen) {
    var sx = x1 - x0;
    var sz = z1 - z0;
    var sLen = Math.hypot(sx, sz) || 1;
    var px = (-sz / sLen) * hw;
    var pz = (sx / sLen) * hw;

    var corners = [
      [x0 + px, y0Top, z0 + pz], [x0 - px, y0Top, z0 - pz],
      [x1 - px, y1Top, z1 - pz], [x1 + px, y1Top, z1 + pz],
      [x0 + px, y0Bot, z0 + pz], [x0 - px, y0Bot, z0 - pz],
      [x1 - px, y1Bot, z1 - pz], [x1 + px, y1Bot, z1 + pz]
    ];
    var faces = [
      { idx: [0, 3, 2, 1], n: [0, 1, 0], uMax: uLen, vMax: 1 },
      { idx: [0, 4, 7, 3], n: [px / hw, 0, pz / hw], uMax: uLen, vMax: 1 },
      { idx: [2, 6, 5, 1], n: [-px / hw, 0, -pz / hw], uMax: uLen, vMax: 1 }
    ];
    for (var f = 0; f < faces.length; f++) {
      var fc = faces[f];
      var fb = posArr.length / 3;
      var uvQuad = [[0, 0], [fc.uMax, 0], [fc.uMax, fc.vMax], [0, fc.vMax]];
      for (var v = 0; v < 4; v++) {
        var p = corners[fc.idx[v]];
        posArr.push(p[0], p[1], p[2]);
        normArr.push(fc.n[0], fc.n[1], fc.n[2]);
        uvArr.push(uvQuad[v][0], uvQuad[v][1]);
      }
      idxArr.push(fb, fb + 1, fb + 2, fb, fb + 2, fb + 3);
    }
  }

  function appendGeoTransformed(THREE, posArr, normArr, uvArr, idxArr, boxGeo, cx, cy, cz, rotY) {
    var g = boxGeo;
    var pAttr = g.attributes.position;
    var nAttr = g.attributes.normal;
    var uAttr = g.attributes.uv;
    var index = g.index;
    var base = posArr.length / 3;
    var cosR = Math.cos(rotY || 0);
    var sinR = Math.sin(rotY || 0);

    for (var i = 0; i < pAttr.count; i++) {
      var lx = pAttr.getX(i), ly = pAttr.getY(i), lz = pAttr.getZ(i);
      posArr.push(
        cx + lx * cosR + lz * sinR,
        cy + ly,
        cz - lx * sinR + lz * cosR
      );
      if (nAttr) {
        var nx = nAttr.getX(i), ny = nAttr.getY(i), nz = nAttr.getZ(i);
        normArr.push(
          nx * cosR + nz * sinR,
          ny,
          -nx * sinR + nz * cosR
        );
      } else {
        normArr.push(0, 1, 0);
      }
      uvArr.push(uAttr ? uAttr.getX(i) : 0, uAttr ? uAttr.getY(i) : 0);
    }
    if (index) {
      for (var k = 0; k < index.count; k++) {
        idxArr.push(base + index.getX(k));
      }
    } else {
      for (var k2 = 0; k2 < pAttr.count; k2++) {
        idxArr.push(base + k2);
      }
    }
  }

  function buildEmbankmentAndCurbs(THREE, Geo, Textures, colliders) {
    var detailGroup = new THREE.Group();
    detailGroup.name = 'embankment_waterfront_details';

    var stoneWallMat = Textures.getMaterial('embankment_stone', { repeatX: 4, repeatY: 1, roughness: 0.88 });
    var graniteKey = Textures.hasTexture && Textures.hasTexture('granite_block') ? 'granite_block' : 'granite';
    var graniteMat = Textures.getMaterial(graniteKey, { repeatX: 2, repeatY: 1, roughness: 0.78 });

    var wallPositions = [], wallNormals = [], wallUvs = [], wallIndices = [];
    var granPositions = [], granNormals = [], granUvs = [], granIndices = [];

    // 关键缺口坐标：老码头广场 (+55,-295) / 解放路沿江口、棉湖大桥东端、棉湖大道西桥东端、沿江北端跨溪桥
    var wharfCenter = [55, -295];
    var jiefangNode = Geo.NODES.YANJIANG_JIEFANG;
    var mBridgeEnd = Geo.NODES.BRIDGE_N_ABUT;
    var yjBridgePt = Geo.NODES.YANJIANG_BRIDGE;
    var aveBridgeEnd = Geo.NODES.AVE_E_ABUT;
    var yjAvePt = Geo.NODES.YANJIANG_SW;
    var creekBridgeS = Geo.NODES.YANJIANG_NE;

    function isInGap(mx, mz) {
      if (Math.hypot(mx - wharfCenter[0], mz - wharfCenter[1]) < 22) return true;
      if (Math.hypot(mx - jiefangNode[0], mz - jiefangNode[1]) < 22) return true;
      if (Math.hypot(mx - mBridgeEnd[0], mz - mBridgeEnd[1]) < 22) return true;
      if (Math.hypot(mx - yjBridgePt[0], mz - yjBridgePt[1]) < 20) return true;
      if (Math.hypot(mx - aveBridgeEnd[0], mz - aveBridgeEnd[1]) < 24) return true;
      if (Math.hypot(mx - yjAvePt[0], mz - yjAvePt[1]) < 22) return true;
      if (Math.hypot(mx - creekBridgeS[0], mz - creekBridgeS[1]) < 20) return true;
      return false;
    }

    var postBox = new THREE.BoxGeometry(0.74, 1.32, 0.74);
    var postCapBox = new THREE.BoxGeometry(0.86, 0.14, 0.86);
    var postBall = new THREE.SphereGeometry(0.17, 10, 8);

    // A. 沿江路临江侧花岗岩防洪堤墙、压顶线脚与望柱球头（市区主段 Z ∈ [-1220, 1450]）
    var yjRoad = Geo.getRoadById('yanjiang');
    if (yjRoad) {
      var urbanYjPts = [];
      for (var ui = 0; ui < yjRoad.points.length; ui++) {
        if (yjRoad.points[ui][1] <= 1560 && yjRoad.points[ui][1] >= -1220) {
          urbanYjPts.push(yjRoad.points[ui]);
        }
      }
      if (urbanYjPts.length >= 2) {
        var pts = resamplePolyline(urbanYjPts, 14);
        var wallHalfW = 0.28;
        var wallOffset = yjRoad.width * 0.5 + 1.1; // 7.1m 临江侧路肩外缘
        var wallPts = [];

        for (var i = 0; i < pts.length; i++) {
          var ax = i === 0 ? pts[0][0] : pts[i - 1][0];
          var az = i === 0 ? pts[0][1] : pts[i - 1][1];
          var bx = i === pts.length - 1 ? pts[i][0] : pts[i + 1][0];
          var bz = i === pts.length - 1 ? pts[i][1] : pts[i + 1][1];
          var dx = bx - ax;
          var dz = bz - az;
          var len = Math.hypot(dx, dz) || 1;
          var lx = pts[i][0] + (dz / len) * wallOffset;
          var lz = pts[i][1] - (dx / len) * wallOffset;
          var rx = pts[i][0] - (dz / len) * wallOffset;
          var rz = pts[i][1] + (dx / len) * wallOffset;
          var useLeft = Geo.getRiverDistance(lx, lz) <= Geo.getRiverDistance(rx, rz);
          wallPts.push([useLeft ? lx : rx, useLeft ? lz : rz]);
        }

        // 老码头南侧防洪堤亲水石阶开口 (距老码头约 34m 南侧)
        var riverStepSpot = [45.5, -260.5];
        var riverStepBuilt = false;

        for (var j = 0; j < wallPts.length - 1; j++) {
          var ax2 = wallPts[j][0], az2 = wallPts[j][1];
          var bx2 = wallPts[j + 1][0], bz2 = wallPts[j + 1][1];
          var mx = (ax2 + bx2) * 0.5;
          var mz = (az2 + bz2) * 0.5;

          if (isInGap(mx, mz) || isInGap(ax2, az2) || isInGap(bx2, bz2)) continue;

          var g0 = Geo.getGroundHeight(ax2, az2);
          var g1 = Geo.getGroundHeight(bx2, bz2);
          var segLen = Math.hypot(bx2 - ax2, bz2 - az2);
          var ang = Math.atan2(bx2 - ax2, bz2 - az2);

          // 老码头旁亲水石阶入口（预留 6m 梯口，砌筑 6 级下行花岗岩亲水台阶至水际）
          if (!riverStepBuilt && Math.hypot(mx - riverStepSpot[0], mz - riverStepSpot[1]) < 9.5) {
            riverStepBuilt = true;
            var sdx = (bx2 - ax2) / (segLen || 1);
            var sdz = (bz2 - az2) / (segLen || 1);
            // 指向河道法线
            var snxA = -sdz, snzA = sdx;
            var dA = Geo.getRiverDistance(mx + snxA * 8, mz + snzA * 8);
            var dB = Geo.getRiverDistance(mx - snxA * 8, mz - snzA * 8);
            var rivSign = dA <= dB ? 1 : -1;
            var rivNx = snxA * rivSign, rivNz = snzA * rivSign;
            var stepYaw = Math.atan2(rivNx, rivNz);
            var gMid = (g0 + g1) * 0.5;

            // 开口两侧望柱与球头
            for (var pEnd = 0; pEnd < 2; pEnd++) {
              var pxEnd = pEnd === 0 ? ax2 : bx2;
              var pzEnd = pEnd === 0 ? az2 : bz2;
              var gyEnd = pEnd === 0 ? g0 : g1;
              appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, postBox, pxEnd, gyEnd + 0.62, pzEnd, ang);
              appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, postCapBox, pxEnd, gyEnd + 1.31, pzEnd, ang);
              appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, postBall, pxEnd, gyEnd + 1.52, pzEnd, 0);
            }

            // 8 级花岗岩亲水石阶直抵水际，与两侧压顶护坎衔接
            var bankRes = Geo.closestOnPolyline(mx, mz, Geo.RIVER_EAST_BANK);
            var nRivSteps = 8;
            var totalRun = Math.min(18.5, Math.max(8.5, bankRes.dist + 0.8));
            var stepRun = totalRun / nRivSteps;
            var stepW = Math.min(4.8, Math.max(3.6, segLen * 0.45));
            for (var rs = 0; rs < nRivSteps; rs++) {
              var distOut = 0.5 + (rs + 0.5) * stepRun;
              var sx = mx + rivNx * distOut;
              var sz = mz + rivNz * distOut;
              var linearY = gMid - ((rs + 1) / nRivSteps) * (gMid - (Geo.RIVER_WATER_Y - 0.22));
              var stTopY = Math.max(linearY, Geo.getGroundHeight(sx, sz) + 0.14);
              var stH = Math.max(1.4, stTopY - (Geo.RIVER_WATER_Y - 1.5));
              appendGeoTransformed(
                THREE, granPositions, granNormals, granUvs, granIndices,
                new THREE.BoxGeometry(stepW, stH, stepRun + 0.18),
                sx, stTopY - stH * 0.5, sz, stepYaw
              );
            }
            // 石阶两侧挡墙压顶
            for (var chSide = -1; chSide <= 1; chSide += 2) {
              var latX = -rivNz * chSide * (stepW * 0.5 + 0.22);
              var latZ = rivNx * chSide * (stepW * 0.5 + 0.22);
              pushBoxSegment(
                granPositions, granNormals, granUvs, granIndices,
                mx + latX + rivNx * 0.2, mz + latZ + rivNz * 0.2, gMid - 1.2, gMid + 0.45,
                mx + latX + rivNx * (totalRun + 0.4), mz + latZ + rivNz * (totalRun + 0.4), Geo.RIVER_WATER_Y - 1.2, Geo.RIVER_WATER_Y + 0.42,
                0.24, 3.0
              );
            }
            continue;
          }

          pushBoxSegment(
            wallPositions, wallNormals, wallUvs, wallIndices,
            ax2, az2, g0 - 0.7, g0 + 0.90,
            bx2, bz2, g1 - 0.7, g1 + 0.90,
            wallHalfW, segLen / 4.0
          );
          // 花岗岩条石压顶线脚（下托沿 + 上压顶）
          pushBoxSegment(
            granPositions, granNormals, granUvs, granIndices,
            ax2, az2, g0 + 0.88, g0 + 1.04,
            bx2, bz2, g1 + 0.88, g1 + 1.04,
            wallHalfW + 0.10, segLen / 3.0
          );
          pushBoxSegment(
            granPositions, granNormals, granUvs, granIndices,
            ax2, az2, g0 + 1.02, g0 + 1.12,
            bx2, bz2, g1 + 1.02, g1 + 1.12,
            wallHalfW + 0.04, segLen / 3.0
          );

          if (j % 2 === 0) {
            appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, postBox, ax2, g0 + 0.62, az2, ang);
            appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, postCapBox, ax2, g0 + 1.31, az2, ang);
            appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, postBall, ax2, g0 + 1.52, az2, 0);
            colliders.push({
              cx: mx,
              cz: mz,
              halfW: wallHalfW + 0.35,
              halfD: segLen * 0.55,
              rotY: ang,
              minY: Math.min(g0, g1) - 0.5,
              maxY: Math.max(g0, g1) + 1.5
            });
          }
        }
      }
    }

    // B. 榕江南河东岸（RIVER_EAST_BANK）临水石砌护脚（紧贴水际岸脚线，缺口端平滑埋入土坡，绝不露出草坡断头）
    var eastPtsRaw = [];
    for (var ei = 0; ei < Geo.RIVER_EAST_BANK.length; ei++) {
      var ep = Geo.RIVER_EAST_BANK[ei];
      if (ep[1] >= -1240 && ep[1] <= 1450) {
        eastPtsRaw.push(ep);
      }
    }
    if (eastPtsRaw.length >= 2) {
      var ePts = resamplePolyline(eastPtsRaw, 12);
      var eastSegs = [];
      for (var ej = 0; ej < ePts.length - 1; ej++) {
        var pa = ePts[ej], pb = ePts[ej + 1];
        var edx = pb[0] - pa[0], edz = pb[1] - pa[1];
        var elen = Math.hypot(edx, edz) || 1;
        // RIVER_EAST_BANK 自南向北走，右侧法线 (-dz, dx) 指向东南陆岸；偏移 +1.4m 紧贴水际岸脚
        var enx = -edz / elen;
        var enz = edx / elen;
        var q0x = pa[0] + enx * 1.4, q0z = pa[1] + enz * 1.4;
        var q1x = pb[0] + enx * 1.4, q1z = pb[1] + enz * 1.4;
        var emx = (q0x + q1x) * 0.5, emz = (q0z + q1z) * 0.5;
        var skipSeg = isInGap(emx, emz) ||
                      isInGap(q0x, q0z) ||
                      isInGap(q1x, q1z) ||
                      Math.hypot(emx - wharfCenter[0], emz - wharfCenter[1]) < 28.0 ||
                      Geo.getRiverInfo(emx, emz).inside ||
                      Math.hypot(emx - 32.0, emz - (-260.0)) < 12.0;
        eastSegs.push({ q0x: q0x, q0z: q0z, q1x: q1x, q1z: q1z, elen: elen, skip: skipSeg });
      }

      for (var ek = 0; ek < eastSegs.length; ek++) {
        var es = eastSegs[ek];
        if (es.skip) continue;
        var buryStart = (ek === 0 || eastSegs[ek - 1].skip || Math.hypot(es.q0x - wharfCenter[0], es.q0z - wharfCenter[1]) < 34.0);
        var buryEnd = (ek === eastSegs.length - 1 || eastSegs[ek + 1].skip || Math.hypot(es.q1x - wharfCenter[0], es.q1z - wharfCenter[1]) < 34.0);
        var topOff0 = buryStart ? -0.65 : 0.08;
        var topOff1 = buryEnd ? -0.65 : 0.08;

        var gy0 = Geo.getGroundHeight(es.q0x, es.q0z);
        var gy1 = Geo.getGroundHeight(es.q1x, es.q1z);
        pushBoxSegment(
          wallPositions, wallNormals, wallUvs, wallIndices,
          es.q0x, es.q0z, gy0 - 0.9, gy0 + topOff0,
          es.q1x, es.q1z, gy1 - 0.9, gy1 + topOff1,
          0.48, es.elen / 4.0
        );
      }
    }

    // C. 云湖环湖花岗岩驳岸护坎、压顶线脚、望柱球头及东岸亲水石阶
    var poly = cleanClosedPoly(Geo.YUNHU.outerPoly);
    var outerCurb = offsetPolyXZ(poly, 0.45);
    var nPoly = outerCurb.length;
    var gapSpots = [
      Geo.YUNHU.northBridge[0],
      Geo.YUNHU.northBridge[Geo.YUNHU.northBridge.length - 1],
      Geo.YUNHU.nineTurnBridge[0],
      Geo.YUNHU.nineTurnBridge[Geo.YUNHU.nineTurnBridge.length - 1],
      Geo.CANAL_SEGMENTS.south[Geo.CANAL_SEGMENTS.south.length - 1],
      Geo.CANAL_SEGMENTS.north[0]
    ];

    var yunhuPostBox = new THREE.BoxGeometry(0.46, 0.82, 0.46);
    var yunhuPostCap = new THREE.BoxGeometry(0.56, 0.12, 0.56);
    var yunhuPostBall = new THREE.SphereGeometry(0.14, 10, 8);
    var yunhuStepsBuilt = false;

    for (var yi = 0; yi < nPoly; yi++) {
      var yNext = (yi + 1) % nPoly;
      var q0 = outerCurb[yi];
      var q1 = outerCurb[yNext];
      var qmx = (q0[0] + q1[0]) * 0.5;
      var qmz = (q0[1] + q1[1]) * 0.5;

      var skipCurb = false;
      for (var gs = 0; gs < gapSpots.length; gs++) {
        if (Math.hypot(qmx - gapSpots[gs][0], qmz - gapSpots[gs][1]) < 6.5) {
          skipCurb = true;
          break;
        }
      }
      if (skipCurb) continue;

      var qlen = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]) || 1;
      var qyaw = Math.atan2(q1[0] - q0[0], q1[1] - q0[1]);
      var gA = Math.max(Geo.getGroundHeight(q0[0], q0[1]), Geo.YUNHU.waterY + 0.52);
      var gB = Math.max(Geo.getGroundHeight(q1[0], q1[1]), Geo.YUNHU.waterY + 0.52);
      var topA = Math.min(1.18, gA + 0.28);
      var topB = Math.min(1.18, gB + 0.28);

      // 云湖东岸公园草坪前缘增设 5 级花岗岩亲水观湖石阶 (近 [456, 266])
      if (!yunhuStepsBuilt && qmx > 442 && qmx < 474 && qmz > 250 && qmz < 280 && qlen > 14) {
        yunhuStepsBuilt = true;
        var tux = (q1[0] - q0[0]) / qlen;
        var tuz = (q1[1] - q0[1]) / qlen;
        // outerPoly 为 CCW，内向湖心法线在 XZ 平面左侧 (-tuz, tux)? 验证向内方向
        var testLx = qmx - tuz * 4.0, testLz = qmz + tux * 4.0;
        var inLakeSign = Geo.pointInPolygon(testLx, testLz, Geo.YUNHU.outerPoly) ? 1 : -1;
        var lakeNx = -tuz * inLakeSign;
        var lakeNz = tux * inLakeSign;
        var lStepYaw = Math.atan2(lakeNx, lakeNz);
        var topMid = (topA + topB) * 0.5;
        var yStepW = 5.4;
        var nLakeSteps = 5;
        var lakeRun = 3.2;
        var sStepRun = lakeRun / nLakeSteps;

        // 留出 5.8m 石阶口，两端砌筑驳岸衔接段与望柱球头
        var halfGap = 2.9;
        if (qlen > halfGap * 2 + 2.0) {
          var gL0 = [qmx - tux * halfGap, qmz - tuz * halfGap];
          var gR0 = [qmx + tux * halfGap, qmz + tuz * halfGap];
          pushBoxSegment(granPositions, granNormals, granUvs, granIndices, q0[0], q0[1], -0.25, topA, gL0[0], gL0[1], -0.25, topMid, 0.52, qlen * 0.3);
          pushBoxSegment(granPositions, granNormals, granUvs, granIndices, q0[0], q0[1], topA - 0.04, topA + 0.10, gL0[0], gL0[1], topMid - 0.04, topMid + 0.10, 0.62, qlen * 0.3);
          pushBoxSegment(granPositions, granNormals, granUvs, granIndices, gR0[0], gR0[1], -0.25, topMid, q1[0], q1[1], -0.25, topB, 0.52, qlen * 0.3);
          pushBoxSegment(granPositions, granNormals, granUvs, granIndices, gR0[0], gR0[1], topMid - 0.04, topMid + 0.10, q1[0], q1[1], topB - 0.04, topB + 0.10, 0.62, qlen * 0.3);

          var pierPts = [gL0, gR0];
          for (var pp = 0; pp < 2; pp++) {
            appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, yunhuPostBox, pierPts[pp][0], topMid + 0.32, pierPts[pp][1], qyaw);
            appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, yunhuPostCap, pierPts[pp][0], topMid + 0.77, pierPts[pp][1], qyaw);
            appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, yunhuPostBall, pierPts[pp][0], topMid + 0.94, pierPts[pp][1], 0);
          }
        }
        for (var ls = 0; ls < nLakeSteps; ls++) {
          var ld = 0.25 + (ls + 0.5) * sStepRun;
          var lTopY = topMid - ((ls + 1) / nLakeSteps) * (topMid - (Geo.YUNHU.waterY - 0.12));
          var lH = Math.max(0.8, lTopY - (-0.45));
          appendGeoTransformed(
            THREE, granPositions, granNormals, granUvs, granIndices,
            new THREE.BoxGeometry(yStepW, lH, sStepRun + 0.14),
            qmx + lakeNx * ld, lTopY - lH * 0.5, qmz + lakeNz * ld, lStepYaw
          );
        }
        continue;
      }

      // 驳岸墙体 + 外挑花岗岩压顶线脚
      pushBoxSegment(
        granPositions, granNormals, granUvs, granIndices,
        q0[0], q0[1], -0.25, topA,
        q1[0], q1[1], -0.25, topB,
        0.52, qlen / 3.0
      );
      pushBoxSegment(
        granPositions, granNormals, granUvs, granIndices,
        q0[0], q0[1], topA - 0.04, topA + 0.10,
        q1[0], q1[1], topB - 0.04, topB + 0.10,
        0.62, qlen / 2.5
      );

      // 环湖望柱与圆球头
      if (yi % 2 === 0 || qlen > 16) {
        appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, yunhuPostBox, q0[0], topA + 0.30, q0[1], qyaw);
        appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, yunhuPostCap, q0[0], topA + 0.75, q0[1], qyaw);
        appendGeoTransformed(THREE, granPositions, granNormals, granUvs, granIndices, yunhuPostBall, q0[0], topA + 0.92, q0[1], 0);
      }
    }

    if (wallPositions.length > 0) {
      var wallGeo = new THREE.BufferGeometry();
      wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPositions, 3));
      wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wallNormals, 3));
      wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUvs, 2));
      wallGeo.setIndex(wallIndices);
      var wallMesh = new THREE.Mesh(wallGeo, stoneWallMat);
      wallMesh.name = 'waterfront_stone_walls';
      wallMesh.castShadow = true;
      wallMesh.receiveShadow = true;
      detailGroup.add(wallMesh);
    }

    if (granPositions.length > 0) {
      var granGeo = new THREE.BufferGeometry();
      granGeo.setAttribute('position', new THREE.Float32BufferAttribute(granPositions, 3));
      granGeo.setAttribute('normal', new THREE.Float32BufferAttribute(granNormals, 3));
      granGeo.setAttribute('uv', new THREE.Float32BufferAttribute(granUvs, 2));
      granGeo.setIndex(granIndices);
      var granMesh = new THREE.Mesh(granGeo, graniteMat);
      granMesh.name = 'waterfront_granite_curbs';
      granMesh.castShadow = true;
      granMesh.receiveShadow = true;
      detailGroup.add(granMesh);
    }

    return detailGroup;
  }

  // ---------------------------------------------------------------------------
  // 4. 模块主入口 build(scene, context)
  // ---------------------------------------------------------------------------
  function build(scene, context) {
    var THREE = global.THREE;
    var Geo = (context && context.geo) || MianhuApp.Geo;
    var Textures = (context && context.textures) || MianhuApp.Textures;

    var group = new THREE.Group();
    group.name = 'terrain_water_group';

    var terrainMat = (Textures && Textures.hasTexture && Textures.hasTexture('terrain_micro'))
      ? Textures.getMaterial('terrain_micro', {
          vertexColors: true,
          repeatX: 1,
          repeatY: 1,
          roughness: 0.92,
          bumpScale: 0.08
        })
      : new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.92,
          metalness: 0.02
        });

    // 1. 480×480 核心地形 + ±4800m 无缝裙边
    var coreTerrain = buildCoreTerrain(THREE, Geo, terrainMat);
    var outerSkirt = buildOuterSkirt(THREE, Geo, terrainMat);
    group.add(coreTerrain);
    group.add(outerSkirt);

    // 2. 动态 GLSL 水面（变宽榕江南河 + 含湖心岛抠空云湖 + 分段湖东溪流）
    var riverMat = createWaterMaterial(THREE, true, 0.84, -0.54);
    var riverGeo = buildRongjiangWaterGeometry(THREE, Geo);
    var riverMesh = new THREE.Mesh(riverGeo, riverMat);
    riverMesh.name = 'rongjiang_river_water';
    group.add(riverMesh);

    var yunhuMat = createWaterMaterial(THREE, false, 0.25, 0.15);
    var yunhuGeo = buildYunhuWaterGeometry(THREE, Geo);
    var yunhuMesh = new THREE.Mesh(yunhuGeo, yunhuMat);
    yunhuMesh.name = 'yunhu_lake_water';
    group.add(yunhuMesh);

    var canalMat = createWaterMaterial(THREE, true, -0.45, -0.89);
    var canalGeo = buildCanalWaterGeometry(THREE, Geo);
    var canalMesh = new THREE.Mesh(canalGeo, canalMat);
    canalMesh.name = 'liyugou_canal_water';
    group.add(canalMesh);

    // 3. 沿江路防洪堤、护岸石栏与云湖驳岸（铁山主峰群由 landmarks.js 独立精雕并注册）
    var colliders = [];
    var details = buildEmbankmentAndCurbs(THREE, Geo, Textures, colliders);
    group.add(details);

    if (scene) {
      scene.add(group);
    }

    // 4. 三时段水面自适应参数
    var presets = {
      afternoon: {
        deep: 0x16525e,
        shallow: 0x2d7b74,
        sky: 0x72a6d8,
        horizon: 0xaec4d4,
        sunDir: [0.55, 0.42, 0.72],
        sunColor: 0xffdfb0,
        sunInt: 1.15
      },
      daylight: {
        deep: 0x14586a,
        shallow: 0x2a8580,
        sky: 0x62a2de,
        horizon: 0x9cb8d4,
        sunDir: [0.35, 0.85, 0.40],
        sunColor: 0xfff8ea,
        sunInt: 1.0
      },
      dusk: {
        deep: 0x112438,
        shallow: 0x1f3e4f,
        sky: 0x2d4069,
        horizon: 0xd49664,
        sunDir: [-0.65, 0.14, 0.74],
        sunColor: 0xff914d,
        sunInt: 1.35
      }
    };

    var waterMats = [riverMat, yunhuMat, canalMat];
    var currentTod = null;

    function applyTimeOfDay(tod) {
      var p = presets[tod] || presets.afternoon;
      for (var i = 0; i < waterMats.length; i++) {
        var u = waterMats[i].uniforms;
        u.uDeepColor.value.setHex(p.deep).convertSRGBToLinear();
        u.uShallowColor.value.setHex(p.shallow).convertSRGBToLinear();
        u.uSkyColor.value.setHex(p.sky).convertSRGBToLinear();
        u.uHorizonColor.value.setHex(p.horizon).convertSRGBToLinear();
        u.uSunDir.value.set(p.sunDir[0], p.sunDir[1], p.sunDir[2]).normalize();
        u.uSunColor.value.setHex(p.sunColor).convertSRGBToLinear();
        u.uSunIntensity.value = p.sunInt;
      }
      currentTod = tod;
    }

    applyTimeOfDay((context && context.timeOfDay) || 'afternoon');

    function update(time, dt, state) {
      for (var i = 0; i < waterMats.length; i++) {
        waterMats[i].uniforms.uTime.value = time;
      }
      var tod = state && state.timeOfDay ? state.timeOfDay : 'afternoon';
      if (tod !== currentTod) {
        applyTimeOfDay(tod);
      }
    }

    return {
      group: group,
      colliders: colliders,
      nightEmitters: { lights: [], emissiveMaterials: [] },
      update: update,
      applyTimeOfDay: applyTimeOfDay
    };
  }

  MianhuApp.TerrainWater = {
    build: build
  };
})(typeof window !== 'undefined' ? window : globalThis);
