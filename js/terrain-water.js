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
    parkLawn:       hexToLinearRgb(0x4e8a42),
    parkLawnVar:    hexToLinearRgb(0x5c9649),
    oldTownGround:  hexToLinearRgb(0x8e8676),
    newTownGround:  hexToLinearRgb(0x84877d),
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

  function computeTerrainColor(Geo, x, z, y, out) {
    var river = Geo.getRiverInfo(x, z);
    var dRiver = river.dist;
    var side = river.side;
    var uYunhu = Geo.getYunhuNormalizedRadius(x, z);
    var noise1 = 0.5 + 0.5 * Math.sin(x * 0.017 + z * 0.013);
    var noise2 = 0.5 + 0.5 * Math.cos(x * 0.031 - z * 0.027);
    var tmp = [0, 0, 0];

    // 1. 榕江南河河槽与堤坡
    if (dRiver <= Geo.RIVER_HALF_WIDTH + 32) {
      if (dRiver <= Geo.RIVER_HALF_WIDTH) {
        var tBed = Geo.smoothstep(54, Geo.RIVER_HALF_WIDTH, dRiver);
        lerp3(PAL.riverBedDeep, PAL.riverBedEdge, tBed, out);
        return out;
      }
      if (dRiver <= Geo.RIVER_HALF_WIDTH + 10) {
        var tRevet = Geo.smoothstep(Geo.RIVER_HALF_WIDTH, Geo.RIVER_HALF_WIDTH + 10, dRiver);
        lerp3(PAL.embankStone, PAL.embankGrass, tRevet, out);
        return out;
      }
      if (dRiver <= Geo.RIVER_HALF_WIDTH + 26) {
        var tSlope = Geo.smoothstep(Geo.RIVER_HALF_WIDTH + 10, Geo.RIVER_HALF_WIDTH + 26, dRiver);
        lerp3(PAL.embankGrass, side >= 0 ? PAL.embankCrest : PAL.embankGrass, tSlope, out);
        return out;
      }
      lerp3(PAL.embankCrest, PAL.oldTownGround, Geo.smoothstep(Geo.RIVER_HALF_WIDTH + 26, Geo.RIVER_HALF_WIDTH + 32, dRiver), out);
      return out;
    }

    // 2. 云湖湖底与日月双岛
    if (uYunhu < 1.06) {
      var isIsland = false;
      for (var i = 0; i < Geo.YUNHU.islands.length; i++) {
        var isl = Geo.YUNHU.islands[i];
        var dIsl = Math.hypot((x - isl.x) / isl.rx, (z - isl.z) / isl.rz);
        if (dIsl < 1.15 && y > Geo.YUNHU.waterY - 0.1) {
          isIsland = true;
          var tIsl = Geo.smoothstep(0.65, 1.15, dIsl);
          lerp3(PAL.parkLawnVar, PAL.embankStone, tIsl * 0.45, out);
          break;
        }
      }
      if (!isIsland) {
        var tLake = Geo.smoothstep(0.65, 1.05, uYunhu);
        lerp3(PAL.lakeBedDeep, PAL.lakeBedShore, tLake, out);
      }
      return out;
    }

    // 3. 鲤鱼沟水渠边坡
    if (x > 740 && x < 1920 && z > -1080 && z < -820) {
      var dCanal = Geo.getLiyugouDistance(x, z);
      if (dCanal < 19) {
        if (dCanal <= Geo.LIYUGOU_HALF_WIDTH) {
          lerp3(PAL.lakeBedDeep, PAL.canalBank, dCanal / Geo.LIYUGOU_HALF_WIDTH, out);
        } else {
          lerp3(PAL.canalBank, PAL.paddyA, Geo.smoothstep(Geo.LIYUGOU_HALF_WIDTH, 19, dCanal), out);
        }
        return out;
      }
    }

    // 4. 山体与丘陵（铁山笔架峰及远丘）
    if (y > 9.0) {
      if (y < 38) {
        lerp3(PAL.paddyB, PAL.forestFoot, Geo.smoothstep(9, 38, y), out);
      } else if (y < 125) {
        lerp3(PAL.forestFoot, PAL.forestMid, Geo.smoothstep(38, 125, y), out);
      } else {
        lerp3(PAL.forestMid, PAL.forestRidge, Geo.smoothstep(125, 195, y), out);
        if (y > 165) {
          lerp3(out, PAL.rockPeak, Geo.smoothstep(165, 240, y) * (0.35 + 0.35 * noise2), out);
        }
      }
      out[0] *= 0.92 + 0.14 * noise1;
      out[1] *= 0.92 + 0.14 * noise1;
      out[2] *= 0.92 + 0.14 * noise1;
      return out;
    }

    // 5. 云湖周边公园绿地
    if (uYunhu < 1.48 || (x > 266 && x < 604 && z > 145 && z < 435)) {
      var inParkBox = x > 266 && x < 604 && z > 145 && z < 435;
      var parkStrength = inParkBox ? 1.0 : 1.0 - Geo.smoothstep(1.06, 1.48, uYunhu);
      lerp3(PAL.parkLawn, PAL.parkLawnVar, noise1 * 0.65 + noise2 * 0.35, tmp);
      if (parkStrength >= 0.99) {
        out[0] = tmp[0]; out[1] = tmp[1]; out[2] = tmp[2];
        return out;
      }
      lerp3(PAL.oldTownGround, tmp, parkStrength, out);
      return out;
    }

    // 6. 主城区地面（东南岸城镇核心范围）
    var inUrbanCore = side > 0 && x > -1280 && x < 1560 && z > -1150 && z < 1150;
    if (inUrbanCore) {
      var tNew = Geo.smoothstep(-20, 120, z);
      lerp3(PAL.oldTownGround, PAL.newTownGround, tNew, out);
      var urbanMod = 0.94 + 0.10 * noise1;
      out[0] *= urbanMod;
      out[1] *= urbanMod;
      out[2] *= urbanMod;
      // 城郊过渡带逐渐混入农田绿意
      var edgeX = Math.max(Geo.smoothstep(1150, 1560, x), Geo.smoothstep(-850, -1280, x));
      var edgeZ = Geo.smoothstep(860, 1150, z);
      var edgeBlend = Math.max(edgeX, edgeZ);
      if (edgeBlend > 0.01) {
        lerp3(PAL.paddyA, PAL.paddyB, noise2, tmp);
        lerp3(out, tmp, edgeBlend * 0.78, out);
      }
      return out;
    }

    // 7. 外围农田水田拼块与江北低丘缓坡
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
  // 1. 双层地形网格（核心 3000m 420x420 + 外围 6000m 无缝环形裙边）
  // ---------------------------------------------------------------------------
  function buildCoreTerrain(THREE, Geo, mat) {
    var segs = 420;
    var size = 3000;
    var half = 1500;
    var stride = segs + 1;
    var vertCount = stride * stride;

    var positions = new Float32Array(vertCount * 3);
    var colors = new Float32Array(vertCount * 3);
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
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();

    // 统一 ±1500m 边界法线，彻底消除接缝明暗线
    var normals = geo.attributes.normal.array;
    for (var i = 0; i <= segs; i++) {
      var borderIndices = [
        i,                      // z = -1500
        segs * stride + i,      // z = +1500
        i * stride,             // x = -1500
        i * stride + segs       // x = +1500
      ];
      for (var k = 0; k < borderIndices.length; k++) {
        var bi = borderIndices[k] * 3;
        var n = computeAnalyticalNormal(Geo, positions[bi], positions[bi + 2], 3.0);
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
    // 空心方形外环网格：内圈严格对齐 ±1500m 的 420 段顶点，外圈延展至 ±3000m
    var segPerSide = 420;
    var perimCount = segPerSide * 4;
    var rings = 26;
    var vertCount = (rings + 1) * perimCount;

    var positions = new Float32Array(vertCount * 3);
    var colors = new Float32Array(vertCount * 3);
    var rgb = [0, 0, 0];

    for (var r = 0; r <= rings; r++) {
      var s = r / rings;
      var L = r === 0 ? 1500 : (r === rings ? 3000 : 1500 + 1500 * (0.36 * s + 0.64 * s * s));
      for (var u = 0; u < perimCount; u++) {
        var sideIdx = Math.floor(u / segPerSide);
        var stepIdx = u - sideIdx * segPerSide;
        var t = stepIdx / segPerSide;
        var coord = -L + 2 * L * t;
        var x, z;
        if (sideIdx === 0) {
          // North edge: (-L,-L) -> (+L,-L)
          x = stepIdx === 0 ? -L : coord;
          z = -L;
        } else if (sideIdx === 1) {
          // East edge: (+L,-L) -> (+L,+L)
          x = L;
          z = stepIdx === 0 ? -L : coord;
        } else if (sideIdx === 2) {
          // South edge: (+L,+L) -> (-L,+L)
          x = stepIdx === 0 ? L : (L - 2 * L * t);
          z = L;
        } else {
          // West edge: (-L,+L) -> (-L,-L)
          x = -L;
          z = stepIdx === 0 ? L : (L - 2 * L * t);
        }

        var y = Geo.getGroundHeight(x, z);
        var vIdx = r * perimCount + u;
        var i3 = vIdx * 3;
        positions[i3] = x;
        positions[i3 + 1] = y;
        positions[i3 + 2] = z;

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
        // 朝上 (+Y) 绕序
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
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();

    // 内圈 r=0 顶点对齐核心区同一点解析法线
    var normals = geo.attributes.normal.array;
    for (var u0 = 0; u0 < perimCount; u0++) {
      var i30 = u0 * 3;
      var n = computeAnalyticalNormal(Geo, positions[i30], positions[i30 + 2], 3.0);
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
  // 2. 自定义 GLSL 水面着色器与水系几何
  // ---------------------------------------------------------------------------
  function createWaterMaterial(THREE, isRiver, flowDirX, flowDirZ) {
    var uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime:         { value: 0 },
        uIsRiver:      { value: isRiver ? 1.0 : 0.0 },
        uFlowDir:      { value: new THREE.Vector2(flowDirX, flowDirZ) },
        uDeepColor:    { value: new THREE.Color(0x1b4b54).convertSRGBToLinear() },
        uShallowColor: { value: new THREE.Color(0x36756b).convertSRGBToLinear() },
        uSkyColor:     { value: new THREE.Color(0x7caad6).convertSRGBToLinear() },
        uHorizonColor: { value: new THREE.Color(0xe8d1ae).convertSRGBToLinear() },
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
      '    h += sin(q1.x * 0.14 + q1.y * 0.09 + t * 1.4) * 0.35;',
      '    h += cos(q2.x * 0.08 - q2.y * 0.17 - t * 1.1) * 0.30;',
      '    h += sin((q1.x + q1.y) * 0.34 + t * 2.3) * 0.16;',
      '    h += cos((q2.x * 0.48 - q2.y * 0.42) + t * 2.8) * 0.10;',
      '  } else {',
      '    float r = length(p - vec2(430.0, 280.0));',
      '    h += sin(r * 0.18 - t * 1.6) * 0.25;',
      '    h += sin(p.x * 0.16 + p.y * 0.12 + t * 1.3) * 0.28;',
      '    h += cos(p.x * 0.28 - p.y * 0.24 - t * 1.7) * 0.20;',
      '    h += sin((p.x - p.y) * 0.46 + t * 2.2) * 0.12;',
      '  }',
      '  return h;',
      '}',
      '',
      'void main() {',
      '  vec2 p = vWorldPos.xz;',
      '  float eps = 0.45;',
      '  float h0 = waveHeight(p, uTime);',
      '  float hx = waveHeight(p + vec2(eps, 0.0), uTime);',
      '  float hz = waveHeight(p + vec2(0.0, eps), uTime);',
      '  float amp = mix(0.055, 0.075, uIsRiver);',
      '  vec3 N = normalize(vec3((h0 - hx) * amp / eps, 1.0, (h0 - hz) * amp / eps));',
      '  vec3 V = normalize(cameraPosition - vWorldPos);',
      '  float ndotv = clamp(dot(N, V), 0.0, 1.0);',
      '  float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.0);',
      '',
      '  float shoreMix = clamp(vShore, 0.0, 1.0);',
      '  vec3 baseWater = mix(uDeepColor, uShallowColor, shoreMix * 0.85);',
      '  baseWater *= 0.94 + 0.10 * h0;',
      '',
      '  vec3 R = reflect(-V, N);',
      '  float skyT = clamp(R.y * 1.35 + 0.12, 0.0, 1.0);',
      '  vec3 envRefl = mix(uHorizonColor, uSkyColor, skyT);',
      '',
      '  vec3 col = mix(baseWater, envRefl, clamp(fresnel * 0.88, 0.08, 0.88));',
      '',
      '  vec3 H = normalize(uSunDir + V);',
      '  float spec = pow(max(dot(N, H), 0.0), 150.0);',
      '  float specBroad = pow(max(dot(N, H), 0.0), 28.0) * 0.12;',
      '  col += uSunColor * (spec * 1.35 + specBroad) * uSunIntensity;',
      '',
      '  float foam = smoothstep(0.76, 0.98, shoreMix) * (0.4 + 0.6 * sin(h0 * 4.0 + uTime * 2.0));',
      '  col = mix(col, uShallowColor * 1.35 + vec3(0.06), foam * 0.22);',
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

  function buildWaterRibbonGeometry(THREE, points, halfWidth, yLevel, crossSegs, maxStep) {
    var pts = resamplePolyline(points, maxStep || 22);
    var cols = crossSegs + 1;
    var vertCount = pts.length * cols;

    var positions = new Float32Array(vertCount * 3);
    var uvs = new Float32Array(vertCount * 2);
    var shores = new Float32Array(vertCount);
    var cumDist = 0;

    for (var i = 0; i < pts.length; i++) {
      if (i > 0) {
        cumDist += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      }
      var tx = 0, tz = 0;
      if (i === 0) {
        tx = pts[1][0] - pts[0][0];
        tz = pts[1][1] - pts[0][1];
      } else if (i === pts.length - 1) {
        tx = pts[i][0] - pts[i - 1][0];
        tz = pts[i][1] - pts[i - 1][1];
      } else {
        tx = pts[i + 1][0] - pts[i - 1][0];
        tz = pts[i + 1][1] - pts[i - 1][1];
      }
      var tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen;
      tz /= tLen;
      // 垂直于流向的水平法线
      var nx = -tz;
      var nz = tx;

      for (var c = 0; c <= crossSegs; c++) {
        var u = c / crossSegs;
        var lat = (u * 2 - 1) * halfWidth;
        var idx = i * cols + c;
        positions[idx * 3] = pts[i][0] + nx * lat;
        positions[idx * 3 + 1] = yLevel;
        positions[idx * 3 + 2] = pts[i][1] + nz * lat;

        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = cumDist / 100.0;

        var absLat = Math.abs(u * 2 - 1);
        shores[idx] = Math.max(0, Math.min(1, (absLat - 0.55) / 0.45));
      }
    }

    var indices = new Uint32Array((pts.length - 1) * crossSegs * 6);
    var ptr = 0;
    for (var i2 = 0; i2 < pts.length - 1; i2++) {
      for (var c2 = 0; c2 < crossSegs; c2++) {
        var a = i2 * cols + c2;
        var b = a + 1;
        var cIdx = a + cols;
        var d = cIdx + 1;
        indices[ptr++] = a;
        indices[ptr++] = b;
        indices[ptr++] = cIdx;
        indices[ptr++] = b;
        indices[ptr++] = d;
        indices[ptr++] = cIdx;
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('aShore', new THREE.BufferAttribute(shores, 1));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    return geo;
  }

  function buildYunhuWaterGeometry(THREE, Geo) {
    var poly = Geo.YUNHU_POLY;
    var angCount = poly.length;
    var rings = 14;
    var cx = Geo.YUNHU.center[0];
    var cz = Geo.YUNHU.center[1];
    var y = Geo.YUNHU.waterY;
    var tuckScale = 1.075; // 外扩 ~10m 严密嵌入驳岸护坡下，杜绝岸边露缝

    var vertCount = 1 + rings * angCount;
    var positions = new Float32Array(vertCount * 3);
    var uvs = new Float32Array(vertCount * 2);
    var shores = new Float32Array(vertCount);

    positions[0] = cx;
    positions[1] = y;
    positions[2] = cz;
    uvs[0] = 0.5;
    uvs[1] = 0.5;
    shores[0] = 0.0;

    for (var r = 1; r <= rings; r++) {
      var frac = (r / rings) * tuckScale;
      for (var a = 0; a < angCount; a++) {
        var px = cx + (poly[a][0] - cx) * frac;
        var pz = cz + (poly[a][1] - cz) * frac;
        var idx = 1 + (r - 1) * angCount + a;
        positions[idx * 3] = px;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = pz;
        uvs[idx * 2] = 0.5 + (px - cx) / (Geo.YUNHU.rx * 2.2);
        uvs[idx * 2 + 1] = 0.5 + (pz - cz) / (Geo.YUNHU.rz * 2.2);

        var shoreVal = Math.max(0, Math.min(1, (frac - 0.72) / 0.30));
        // 日月双岛周边同样呈现浅水岸线过渡
        for (var k = 0; k < Geo.YUNHU.islands.length; k++) {
          var isl = Geo.YUNHU.islands[k];
          var dIsl = Math.hypot((px - isl.x) / isl.rx, (pz - isl.z) / isl.rz);
          if (dIsl < 1.35) {
            shoreVal = Math.max(shoreVal, 1.0 - Math.max(0, (dIsl - 0.75) / 0.60));
          }
        }
        shores[idx] = shoreVal;
      }
    }

    var indices = new Uint32Array(angCount * 3 + (rings - 1) * angCount * 6);
    var ptr = 0;
    for (var a0 = 0; a0 < angCount; a0++) {
      var aNext = (a0 + 1) % angCount;
      indices[ptr++] = 0;
      indices[ptr++] = 1 + aNext;
      indices[ptr++] = 1 + a0;
    }
    for (var r2 = 1; r2 < rings; r2++) {
      var base0 = 1 + (r2 - 1) * angCount;
      var base1 = 1 + r2 * angCount;
      for (var a1 = 0; a1 < angCount; a1++) {
        var a1Next = (a1 + 1) % angCount;
        var p0 = base0 + a1;
        var p1 = base0 + a1Next;
        var p2 = base1 + a1;
        var p3 = base1 + a1Next;
        indices[ptr++] = p0;
        indices[ptr++] = p1;
        indices[ptr++] = p2;
        indices[ptr++] = p1;
        indices[ptr++] = p3;
        indices[ptr++] = p2;
      }
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('aShore', new THREE.BufferAttribute(shores, 1));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    return geo;
  }

  // ---------------------------------------------------------------------------
  // 3. 沿江路防洪堤墙、石砌护岸压顶、云湖驳岸石栏 & 铁山标志峰
  // ---------------------------------------------------------------------------
  function buildEmbankmentAndCurbs(THREE, Geo, Textures, colliders) {
    var detailGroup = new THREE.Group();
    detailGroup.name = 'embankment_waterfront_details';

    var stoneWallMat = Textures.getMaterial('embankment_stone', { repeatX: 4, repeatY: 1, roughness: 0.88 });
    var graniteMat = Textures.getMaterial('granite', { repeatX: 2, repeatY: 1, roughness: 0.72 });

    // A. 沿江路临江侧防洪墙压顶 (跳过老码头广场口、棉湖大桥南桥台、S237南桥台)
    var yjRoad = Geo.getRoadById('yanjiang');
    if (yjRoad) {
      var pts = resamplePolyline(yjRoad.points, 14);
      var wallHalfW = 0.28;
      var wallOffset = yjRoad.width * 0.5 + 1.1; // 8.1m 临江侧路肩外缘
      var wharfPt = Geo.NODES.YANJIANG_JIEFANG;
      var bridgePt = Geo.NODES.YANJIANG_BRIDGE;
      var s237Pt = Geo.NODES.S237_NE_ABUT_S;

      // 计算沿江路临江侧偏移点序列
      var wallPts = [];
      for (var i = 0; i < pts.length; i++) {
        var ax = i === 0 ? pts[0][0] : pts[i - 1][0];
        var az = i === 0 ? pts[0][1] : pts[i - 1][1];
        var bx = i === pts.length - 1 ? pts[i][0] : pts[i + 1][0];
        var bz = i === pts.length - 1 ? pts[i][1] : pts[i + 1][1];
        var dx = bx - ax;
        var dz = bz - az;
        var len = Math.hypot(dx, dz) || 1;
        // 尝试左侧法线 (+dz, -dx) 与右侧法线 (-dz, +dx)，选择离河更近的一侧
        var lx = pts[i][0] + (dz / len) * wallOffset;
        var lz = pts[i][1] - (dx / len) * wallOffset;
        var rx = pts[i][0] - (dz / len) * wallOffset;
        var rz = pts[i][1] + (dx / len) * wallOffset;
        var useLeft = Geo.getRiverDistance(lx, lz) <= Geo.getRiverDistance(rx, rz);
        var wx = useLeft ? lx : rx;
        var wz = useLeft ? lz : rz;
        wallPts.push([wx, wz]);
      }

      var wallPositions = [];
      var wallNormals = [];
      var wallUvs = [];
      var wallIndices = [];
      var capPositions = [];
      var capNormals = [];
      var capUvs = [];
      var capIndices = [];

      function pushBoxSegment(posArr, normArr, uvArr, idxArr, x0, z0, y0Bot, y0Top, x1, z1, y1Bot, y1Top, hw, uLen) {
        var sx = x1 - x0;
        var sz = z1 - z0;
        var sLen = Math.hypot(sx, sz) || 1;
        var px = (-sz / sLen) * hw;
        var pz = (sx / sLen) * hw;

        // 4 个截面顶点 (0:L_top, 1:R_top, 2:R_bot, 3:L_bot) x 2 端 + 顶/侧各自展开
        var base = posArr.length / 3;
        var corners = [
          [x0 + px, y0Top, z0 + pz], [x0 - px, y0Top, z0 - pz],
          [x1 - px, y1Top, z1 - pz], [x1 + px, y1Top, z1 + pz],
          [x0 + px, y0Bot, z0 + pz], [x0 - px, y0Bot, z0 - pz],
          [x1 - px, y1Bot, z1 - pz], [x1 + px, y1Bot, z1 + pz]
        ];
        var faces = [
          { idx: [0, 3, 2, 1], n: [0, 1, 0], uMax: uLen, vMax: 1 }, // top
          { idx: [0, 4, 7, 3], n: [px / hw, 0, pz / hw], uMax: uLen, vMax: 1 }, // left
          { idx: [2, 6, 5, 1], n: [-px / hw, 0, -pz / hw], uMax: uLen, vMax: 1 } // right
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
        return base;
      }

      var postMatrices = [];
      for (var j = 0; j < wallPts.length - 1; j++) {
        var ax2 = wallPts[j][0], az2 = wallPts[j][1];
        var bx2 = wallPts[j + 1][0], bz2 = wallPts[j + 1][1];
        var mx = (ax2 + bx2) * 0.5;
        var mz = (az2 + bz2) * 0.5;

        // 老码头广场与桥台入口处留出通道缺口
        if (Math.hypot(mx - wharfPt[0], mz - wharfPt[1]) < 24) continue;
        if (Math.hypot(mx - bridgePt[0], mz - bridgePt[1]) < 16) continue;
        if (Math.hypot(mx - s237Pt[0], mz - s237Pt[1]) < 16) continue;

        var g0 = Geo.getGroundHeight(ax2, az2);
        var g1 = Geo.getGroundHeight(bx2, bz2);
        var segLen = Math.hypot(bx2 - ax2, bz2 - az2);

        pushBoxSegment(
          wallPositions, wallNormals, wallUvs, wallIndices,
          ax2, az2, g0 - 0.7, g0 + 0.92,
          bx2, bz2, g1 - 0.7, g1 + 0.92,
          wallHalfW, segLen / 4.0
        );
        pushBoxSegment(
          capPositions, capNormals, capUvs, capIndices,
          ax2, az2, g0 + 0.90, g0 + 1.06,
          bx2, bz2, g1 + 0.90, g1 + 1.06,
          wallHalfW + 0.08, segLen / 3.0
        );

        // 每两段设置一根望柱墩头
        if (j % 2 === 0) {
          var ang = Math.atan2(bx2 - ax2, bz2 - az2);
          postMatrices.push({ x: ax2, y: g0 + 0.62, z: az2, rotY: ang });
        }

        // 每两段合并一个防穿模碰撞体（避免过多碎片）
        if (j % 2 === 0) {
          var yaw = Math.atan2(bx2 - ax2, bz2 - az2);
          colliders.push({
            cx: mx,
            cz: mz,
            halfW: wallHalfW + 0.35,
            halfD: segLen * 0.55,
            rotY: yaw,
            minY: Math.min(g0, g1) - 0.5,
            maxY: Math.max(g0, g1) + 1.4
          });
        }
      }

      if (wallPositions.length > 0) {
        var wallGeo = new THREE.BufferGeometry();
        wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPositions, 3));
        wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wallNormals, 3));
        wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUvs, 2));
        wallGeo.setIndex(wallIndices);
        var wallMesh = new THREE.Mesh(wallGeo, stoneWallMat);
        wallMesh.name = 'yanjiang_floodwall';
        wallMesh.castShadow = true;
        wallMesh.receiveShadow = true;
        detailGroup.add(wallMesh);

        var capGeo = new THREE.BufferGeometry();
        capGeo.setAttribute('position', new THREE.Float32BufferAttribute(capPositions, 3));
        capGeo.setAttribute('normal', new THREE.Float32BufferAttribute(capNormals, 3));
        capGeo.setAttribute('uv', new THREE.Float32BufferAttribute(capUvs, 2));
        capGeo.setIndex(capIndices);
        var capMesh = new THREE.Mesh(capGeo, graniteMat);
        capMesh.name = 'yanjiang_floodwall_cap';
        capMesh.castShadow = true;
        capMesh.receiveShadow = true;
        detailGroup.add(capMesh);

        if (postMatrices.length > 0) {
          var postGeo = new THREE.BoxGeometry(0.76, 1.32, 0.76);
          var postInst = new THREE.InstancedMesh(postGeo, graniteMat, postMatrices.length);
          postInst.name = 'yanjiang_floodwall_posts';
          postInst.castShadow = true;
          postInst.receiveShadow = true;
          var dummy = new THREE.Object3D();
          for (var p = 0; p < postMatrices.length; p++) {
            dummy.position.set(postMatrices[p].x, postMatrices[p].y, postMatrices[p].z);
            dummy.rotation.set(0, postMatrices[p].rotY, 0);
            dummy.updateMatrix();
            postInst.setMatrixAt(p, dummy.matrix);
          }
          postInst.instanceMatrix.needsUpdate = true;
          detailGroup.add(postInst);
        }
      }
    }

    // B. 榕江南河东南堤顶石砌压顶条（沿 crest dist=112m 连续收边，跳过老码头台阶与桥台）
    var crestCurve = Geo.RIVER_CURVE_POINTS;
    var crestPts = resamplePolyline(crestCurve, 26);
    var revetPos = [];
    var revetNorm = [];
    var revetUv = [];
    var revetIdx = [];
    var crestOff = Geo.RIVER_HALF_WIDTH + 27.5; // 112.5m 堤顶护坡肩缘
    var stairPos = [-756, -459];
    var mBridgeAbut = Geo.NODES.BRIDGE_S_ABUT;
    var sBridgeAbut = Geo.NODES.S237_NE_ABUT_S;

    var crestLine = [];
    for (var ci = 0; ci < crestPts.length; ci++) {
      var ca = ci === 0 ? crestPts[0] : crestPts[ci - 1];
      var cb = ci === crestPts.length - 1 ? crestPts[ci] : crestPts[ci + 1];
      var cdx = cb[0] - ca[0];
      var cdz = cb[1] - ca[1];
      var clen = Math.hypot(cdx, cdz) || 1;
      // SW->NE 流向，右侧法线 (-dz, +dx) 为东南城镇岸
      var cx = crestPts[ci][0] - (cdz / clen) * crestOff;
      var cz = crestPts[ci][1] + (cdx / clen) * crestOff;
      if (Math.hypot(cx, cz) < 2200) {
        crestLine.push([cx, cz]);
      }
    }
    for (var cj = 0; cj < crestLine.length - 1; cj++) {
      var pA = crestLine[cj];
      var pB = crestLine[cj + 1];
      var cmx = (pA[0] + pB[0]) * 0.5;
      var cmz = (pA[1] + pB[1]) * 0.5;
      if (Math.hypot(cmx - stairPos[0], cmz - stairPos[1]) < 16) continue;
      if (Math.hypot(cmx - mBridgeAbut[0], cmz - mBridgeAbut[1]) < 18) continue;
      if (Math.hypot(cmx - sBridgeAbut[0], cmz - sBridgeAbut[1]) < 18) continue;

      var yg0 = Geo.getGroundHeight(pA[0], pA[1]);
      var yg1 = Geo.getGroundHeight(pB[0], pB[1]);
      var slen = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]);
      var sx2 = pB[0] - pA[0];
      var sz2 = pB[1] - pA[1];
      var sl2 = slen || 1;
      var px2 = (-sz2 / sl2) * 0.45;
      var pz2 = (sx2 / sl2) * 0.45;
      var base2 = revetPos.length / 3;
      revetPos.push(
        pA[0] + px2, yg0 + 0.16, pA[1] + pz2,
        pA[0] - px2, yg0 + 0.16, pA[1] - pz2,
        pB[0] - px2, yg1 + 0.16, pB[1] - pz2,
        pB[0] + px2, yg1 + 0.16, pB[1] + pz2,
        pA[0] + px2, yg0 - 0.65, pA[1] + pz2,
        pB[0] + px2, yg1 - 0.65, pB[1] + pz2
      );
      for (var nIdx = 0; nIdx < 4; nIdx++) revetNorm.push(0, 1, 0);
      revetNorm.push(px2 / 0.45, 0, pz2 / 0.45, px2 / 0.45, 0, pz2 / 0.45);
      revetUv.push(0, 0, 1, 0, 1, slen / 4, 0, slen / 4, 0, 1, slen / 4, 1);
      revetIdx.push(
        base2, base2 + 3, base2 + 2,
        base2, base2 + 2, base2 + 1,
        base2, base2 + 4, base2 + 5,
        base2, base2 + 5, base2 + 3
      );
    }
    if (revetPos.length > 0) {
      var revGeo = new THREE.BufferGeometry();
      revGeo.setAttribute('position', new THREE.Float32BufferAttribute(revetPos, 3));
      revGeo.setAttribute('normal', new THREE.Float32BufferAttribute(revetNorm, 3));
      revGeo.setAttribute('uv', new THREE.Float32BufferAttribute(revetUv, 2));
      revGeo.setIndex(revetIdx);
      var revMesh = new THREE.Mesh(revGeo, stoneWallMat);
      revMesh.name = 'embankment_crest_revetment';
      revMesh.receiveShadow = true;
      detailGroup.add(revMesh);
    }

    // C. 云湖环湖花岗岩驳岸护坎 (y ≈ 0.0 -> 1.15，在西北桥头留出缺口)
    var poly = Geo.YUNHU_POLY;
    var ycx = Geo.YUNHU.center[0];
    var ycz = Geo.YUNHU.center[1];
    var curbPos = [];
    var curbUv = [];
    var curbIdx = [];
    var curbHalf = 0.55;

    for (var yi = 0; yi < poly.length; yi++) {
      var yNext = (yi + 1) % poly.length;
      var q0x = ycx + (poly[yi][0] - ycx) * 1.008;
      var q0z = ycz + (poly[yi][1] - ycz) * 1.008;
      var q1x = ycx + (poly[yNext][0] - ycx) * 1.008;
      var q1z = ycz + (poly[yNext][1] - ycz) * 1.008;
      var qmx = (q0x + q1x) * 0.5;
      var qmz = (q0z + q1z) * 0.5;

      // 云湖古桥西北落脚点 (+315, +225) 留出 7m 桥头接口
      if (Math.hypot(qmx - 315, qmz - 225) < 4.5) continue;

      var qdx = q1x - q0x;
      var qdz = q1z - q0z;
      var qlen = Math.hypot(qdx, qdz) || 1;
      var qnx = (-qdz / qlen) * curbHalf;
      var qnz = (qdx / qlen) * curbHalf;

      var gA = Math.max(Geo.getGroundHeight(q0x, q0z), Geo.YUNHU.waterY + 0.55);
      var gB = Math.max(Geo.getGroundHeight(q1x, q1z), Geo.YUNHU.waterY + 0.55);
      var topA = Math.min(1.18, gA + 0.30);
      var topB = Math.min(1.18, gB + 0.30);
      var botY = -0.25;

      var cbBase = curbPos.length / 3;
      curbPos.push(
        q0x + qnx, topA, q0z + qnz,
        q0x - qnx, topA, q0z - qnz,
        q1x - qnx, topB, q1z - qnz,
        q1x + qnx, topB, q1z + qnz,
        q0x + qnx, botY, q0z + qnz,
        q0x - qnx, botY, q0z - qnz,
        q1x - qnx, botY, q1z - qnz,
        q1x + qnx, botY, q1z + qnz
      );
      curbUv.push(
        0, 0, 1, 0, 1, qlen / 3, 0, qlen / 3,
        0, 1, 1, 1, 1, qlen / 3 + 1, 0, qlen / 3 + 1
      );
      curbIdx.push(
        cbBase + 0, cbBase + 3, cbBase + 2, cbBase + 0, cbBase + 2, cbBase + 1,
        cbBase + 0, cbBase + 4, cbBase + 7, cbBase + 0, cbBase + 7, cbBase + 3,
        cbBase + 2, cbBase + 6, cbBase + 5, cbBase + 2, cbBase + 5, cbBase + 1
      );
    }
    if (curbPos.length > 0) {
      var curbGeo = new THREE.BufferGeometry();
      curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPos, 3));
      curbGeo.setAttribute('uv', new THREE.Float32BufferAttribute(curbUv, 2));
      curbGeo.setIndex(curbIdx);
      curbGeo.computeVertexNormals();
      var curbMesh = new THREE.Mesh(curbGeo, graniteMat);
      curbMesh.name = 'yunhu_lakeside_curb';
      curbMesh.castShadow = true;
      curbMesh.receiveShadow = true;
      detailGroup.add(curbMesh);
    }

    return detailGroup;
  }

  function buildTieshanPeakLandmark(THREE, Geo, Textures) {
    var group = new THREE.Group();
    group.name = 'tieshan_peak';

    var rockMat = Textures.getMaterial('granite', {
      color: 0x6f7560,
      repeatX: 4,
      repeatY: 4,
      roughness: 0.94
    });

    // 铁山笔架峰三座山顶的天然花岗岩山脊石组（锚入山顶 -8m 杜绝悬空，同时为 tieshan_peak 提供精确屏幕包围盒）
    var summits = [
      { x: 2350, z: 2150, sx: 85, sy: 18, sz: 58, rot: Math.PI * 0.25 },
      { x: 2630, z: 1870, sx: 64, sy: 14, sz: 46, rot: Math.PI * 0.22 },
      { x: 2070, z: 2430, sx: 62, sy: 14, sz: 44, rot: Math.PI * 0.28 }
    ];

    for (var i = 0; i < summits.length; i++) {
      var sm = summits[i];
      var gy = Geo.getGroundHeight(sm.x, sm.z);
      var ridgeGeo = new THREE.DodecahedronGeometry(1.0, 1);
      var ridge = new THREE.Mesh(ridgeGeo, rockMat);
      ridge.scale.set(sm.sx, sm.sy, sm.sz);
      ridge.position.set(sm.x, gy - sm.sy * 0.35, sm.z);
      ridge.rotation.y = sm.rot;
      ridge.receiveShadow = true;
      group.add(ridge);
    }
    return group;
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

    var terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02
    });

    // 1. 双层地形网格
    var coreTerrain = buildCoreTerrain(THREE, Geo, terrainMat);
    var outerSkirt = buildOuterSkirt(THREE, Geo, terrainMat);
    group.add(coreTerrain);
    group.add(outerSkirt);

    // 2. 水系网格与自定义着色器
    var riverMat = createWaterMaterial(THREE, true, 0.84, -0.54);
    var riverGeo = buildWaterRibbonGeometry(
      THREE,
      Geo.RIVER_CURVE_POINTS,
      Geo.RIVER_HALF_WIDTH + 24,
      Geo.RIVER_WATER_Y,
      8,
      20
    );
    var riverMesh = new THREE.Mesh(riverGeo, riverMat);
    riverMesh.name = 'rongjiang_river_water';
    group.add(riverMesh);

    var yunhuMat = createWaterMaterial(THREE, false, 0.25, 0.15);
    var yunhuGeo = buildYunhuWaterGeometry(THREE, Geo);
    var yunhuMesh = new THREE.Mesh(yunhuGeo, yunhuMat);
    yunhuMesh.name = 'yunhu_lake_water';
    group.add(yunhuMesh);

    var liyugouMat = createWaterMaterial(THREE, true, 0.98, 0.18);
    var liyugouGeo = buildWaterRibbonGeometry(
      THREE,
      Geo.LIYUGOU_POINTS,
      Geo.LIYUGOU_HALF_WIDTH + 4,
      Geo.LIYUGOU_WATER_Y,
      4,
      24
    );
    var liyugouMesh = new THREE.Mesh(liyugouGeo, liyugouMat);
    liyugouMesh.name = 'liyugou_canal_water';
    group.add(liyugouMesh);

    // 3. 防洪墙、石砌护岸压顶、云湖驳岸与铁山标志
    var colliders = [];
    var details = buildEmbankmentAndCurbs(THREE, Geo, Textures, colliders);
    group.add(details);

    var tieshanGroup = buildTieshanPeakLandmark(THREE, Geo, Textures);
    group.add(tieshanGroup);
    if (context && context.landmarkers) {
      context.landmarkers.tieshan_peak = tieshanGroup;
    }

    if (scene) {
      scene.add(group);
    }

    // 4. 三时段水面自适应参数
    var presets = {
      afternoon: {
        deep: 0x1b4b54,
        shallow: 0x36756b,
        sky: 0x7caad6,
        horizon: 0xe8d1ae,
        sunDir: [0.55, 0.42, 0.72],
        sunColor: 0xffdfb0,
        sunInt: 1.15
      },
      daylight: {
        deep: 0x185364,
        shallow: 0x2e807a,
        sky: 0x6ba6e0,
        horizon: 0xc9e2f5,
        sunDir: [0.35, 0.85, 0.40],
        sunColor: 0xfff8ea,
        sunInt: 1.0
      },
      dusk: {
        deep: 0x112438,
        shallow: 0x1f3e4f,
        sky: 0x2d4069,
        horizon: 0xd97a4a,
        sunDir: [-0.65, 0.14, 0.74],
        sunColor: 0xff914d,
        sunInt: 1.35
      }
    };

    var waterMats = [riverMat, yunhuMat, liyugouMat];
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
      update: update
    };
  }

  MianhuApp.TerrainWater = {
    build: build
  };
})(typeof window !== 'undefined' ? window : globalThis);
