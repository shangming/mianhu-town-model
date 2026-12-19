(function (global) {
  'use strict';

  var MianhuApp = (global.MianhuApp = global.MianhuApp || {});

  var textureCache = new Map();
  var materialCache = new Map();
  var signCache = new Map();

  // 确定性伪随机，保证每次刷新纹理一致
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

  function clampByte(v) {
    return v < 0 ? 0 : (v > 255 ? 255 : v | 0);
  }

  function makeCanvas(w, h) {
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }

  function makeCanvasTexture(canvas, isColor, repeatX, repeatY, clampEdge) {
    var THREE = global.THREE;
    var tex = new THREE.CanvasTexture(canvas);
    tex.encoding = isColor ? THREE.sRGBEncoding : THREE.LinearEncoding;
    tex.wrapS = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapT = clampEdge ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    if (repeatX || repeatY) {
      tex.repeat.set(repeatX || 1, repeatY || 1);
    }
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  }

  // 生成可无缝平铺的小块噪点图案，避免在 1024x1024 画布上做百万次 fillRect
  function makeGrainPattern(ctx, size, seed, pixelFn) {
    var pat = makeCanvas(size, size);
    var pctx = pat.getContext('2d');
    var img = pctx.createImageData(size, size);
    var data = img.data;
    var rand = mulberry32(seed);
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        var idx = (y * size + x) * 4;
        pixelFn(data, idx, x, y, size, rand);
      }
    }
    pctx.putImageData(img, 0, 0);
    return ctx.createPattern(pat, 'repeat');
  }

  function fillGrainOverlay(ctx, w, h, size, seed, pixelFn) {
    var pattern = makeGrainPattern(ctx, size, seed, pixelFn);
    if (pattern) {
      ctx.save();
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  // ---------------------------------------------------------------------------
  // 1. 传统建筑材质：灰瓦、白灰墙、贝灰三合土、青红砖、嵌瓷、花砖、六角砖、琉璃瓦当、木格门
  // ---------------------------------------------------------------------------

  // 潮汕灰瓦（1024x1024 立体半圆筒瓦与板瓦交替排布 + 512x512 bump/roughness）
  function buildGreyTilePair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(101);

    ctx.fillStyle = '#43484f';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#606060';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#dcdcdc';
    rctx.fillRect(0, 0, bw, bh);

    var cols = 20;
    var rows = 20;
    var cw = w / cols;
    var rh = h / rows;
    var bcw = bw / cols;
    var brh = bh / rows;

    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var x = c * cw;
        var y = r * rh;
        var bx = c * bcw;
        var by = r * brh;
        var shade = Math.floor(66 + rand() * 26 - (r % 2) * 3);
        var moss = rand() > 0.84 ? 10 : 0;

        // 板瓦凹槽 + 半圆筒瓦脊渐变
        var grad = ctx.createLinearGradient(x, 0, x + cw, 0);
        grad.addColorStop(0.0, 'rgb(' + (shade - 20) + ',' + (shade - 18) + ',' + (shade - 14) + ')');
        grad.addColorStop(0.28, 'rgb(' + (shade - 6) + ',' + (shade - 4 + moss) + ',' + shade + ')');
        grad.addColorStop(0.5, 'rgb(' + (shade + 18) + ',' + (shade + 20 + moss) + ',' + (shade + 24) + ')');
        grad.addColorStop(0.72, 'rgb(' + (shade - 4) + ',' + (shade - 2 + moss) + ',' + (shade + 2) + ')');
        grad.addColorStop(1.0, 'rgb(' + (shade - 22) + ',' + (shade - 20) + ',' + (shade - 16) + ')');
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, cw, rh);

        // 瓦片搭接水平影线与亮沿
        ctx.fillStyle = 'rgba(14, 16, 20, 0.48)';
        ctx.fillRect(x, y + rh - 5, cw, 5);
        ctx.fillStyle = 'rgba(176, 184, 194, 0.18)';
        ctx.fillRect(x, y, cw, 3);

        // 凹凸图 (512x512)
        var bGrad = bctx.createLinearGradient(bx, 0, bx + bcw, 0);
        bGrad.addColorStop(0.0, '#2e2e2e');
        bGrad.addColorStop(0.28, '#787878');
        bGrad.addColorStop(0.5, '#ededed');
        bGrad.addColorStop(0.72, '#787878');
        bGrad.addColorStop(1.0, '#2a2a2a');
        bctx.fillStyle = bGrad;
        bctx.fillRect(bx, by, bcw, brh);
        bctx.fillStyle = '#181818';
        bctx.fillRect(bx, by + brh - 3, bcw, 3);

        // 粗糙度校准 [208, 252] -> [0.81, 0.99]
        var rv = Math.floor(214 + rand() * 24 + (moss > 0 ? 12 : 0));
        rctx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
        rctx.fillRect(bx, by, bcw, brh);
        rctx.fillStyle = '#f8f8f8';
        rctx.fillRect(bx, by + brh - 3, bcw, 3);
      }
    }

    // 细微苔斑与窑烧石粒质感
    fillGrainOverlay(ctx, w, h, 128, 109, function (d, idx, x, y, sz, rn) {
      var n = (rn() - 0.5) * 44;
      d[idx] = clampByte(128 + n);
      d[idx + 1] = clampByte(130 + n + (rn() > 0.92 ? 12 : 0));
      d[idx + 2] = clampByte(134 + n);
      d[idx + 3] = 28;
    });

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 岭南白灰抹面老墙（1024x1024 color + 512x512 bump/roughness [210, 254]）
  function buildWhitePlasterPair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(202);

    ctx.fillStyle = '#ece6d9';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#e4e4e4';
    rctx.fillRect(0, 0, bw, bh);

    // 柔和抹灰云斑
    for (var i = 0; i < 650; i++) {
      var x = rand() * w;
      var y = rand() * h;
      var rad = 12 + rand() * 44;
      var v = Math.floor(228 + rand() * 20);
      ctx.fillStyle = 'rgba(' + v + ',' + (v - 6) + ',' + (v - 14) + ', 0.14)';
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();

      var bx = x * 0.5;
      var by = y * 0.5;
      var bv = Math.floor(110 + rand() * 36);
      bctx.fillStyle = 'rgba(' + bv + ',' + bv + ',' + bv + ', 0.22)';
      bctx.beginPath();
      bctx.arc(bx, by, rad * 0.45, 0, Math.PI * 2);
      bctx.fill();

      var rv = Math.floor(214 + rand() * 36);
      rctx.fillStyle = 'rgba(' + rv + ',' + rv + ',' + rv + ', 0.25)';
      rctx.beginPath();
      rctx.arc(bx, by, rad * 0.45, 0, Math.PI * 2);
      rctx.fill();
    }

    // 细粒石灰沙感平铺
    fillGrainOverlay(ctx, w, h, 128, 207, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(218 + (rn() - 0.5) * 44);
      d[idx] = v;
      d[idx + 1] = v - 4;
      d[idx + 2] = v - 10;
      d[idx + 3] = 24;
    });
    fillGrainOverlay(bctx, bw, bh, 128, 208, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(112 + rn() * 34);
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 42;
    });

    // 轻微雨水垂流隐痕
    for (var s = 0; s < 18; s++) {
      var sx = rand() * w;
      var slen = 120 + rand() * 260;
      var sGrad = ctx.createLinearGradient(0, 0, 0, slen);
      sGrad.addColorStop(0, 'rgba(130, 122, 108, 0.14)');
      sGrad.addColorStop(1, 'rgba(130, 122, 108, 0)');
      ctx.fillStyle = sGrad;
      ctx.fillRect(sx, 0, 6 + rand() * 14, slen);
    }

    // 墙脚潮气微暗
    var baseGrad = ctx.createLinearGradient(0, h * 0.74, 0, h);
    baseGrad.addColorStop(0, 'rgba(128, 122, 108, 0)');
    baseGrad.addColorStop(1, 'rgba(114, 108, 96, 0.18)');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, h * 0.74, w, h * 0.26);

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 贝灰三合土老墙（1024x1024 color + 512x512 bump/roughness [212, 255]）
  function buildSanhetuWallPair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(255);

    ctx.fillStyle = '#e5dccb';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#e6e6e6';
    rctx.fillRect(0, 0, bw, bh);

    // 夯筑分层隐痕
    for (var row = 0; row < 24; row++) {
      var ry = row * (h / 24);
      ctx.fillStyle = 'rgba(178, 164, 138, 0.08)';
      ctx.fillRect(0, ry, w, 6);
      bctx.fillStyle = 'rgba(102, 102, 102, 0.22)';
      bctx.fillRect(0, ry * 0.5, bw, 3);
    }

    // 灰浆温润斑驳
    for (var i = 0; i < 800; i++) {
      var x = rand() * w;
      var y = rand() * h;
      var rad = 8 + rand() * 34;
      var warm = rand() > 0.45;
      var vr = Math.floor(warm ? 222 + rand() * 22 : 196 + rand() * 20);
      var vg = Math.floor(vr - 8 - rand() * 6);
      var vb = Math.floor(vg - 14 - rand() * 8);
      ctx.fillStyle = 'rgba(' + vr + ',' + vg + ',' + vb + ', 0.16)';
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // 贝灰颗粒与粗砂微理
    fillGrainOverlay(ctx, w, h, 128, 259, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(204 + (rn() - 0.5) * 62);
      d[idx] = v;
      d[idx + 1] = clampByte(v - 9);
      d[idx + 2] = clampByte(v - 22);
      d[idx + 3] = 34;
    });
    fillGrainOverlay(bctx, bw, bh, 128, 260, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(108 + rn() * 44);
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 48;
    });
    fillGrainOverlay(rctx, bw, bh, 128, 261, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(214 + rn() * 40);
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 160;
    });

    // 细微岁月风化龟裂
    ctx.strokeStyle = 'rgba(128, 115, 94, 0.20)';
    ctx.lineWidth = 1.6;
    bctx.strokeStyle = 'rgba(65, 65, 65, 0.35)';
    bctx.lineWidth = 1.0;
    for (var k = 0; k < 16; k++) {
      var cx = rand() * w;
      var cy = rand() * h * 0.85;
      ctx.beginPath();
      bctx.beginPath();
      ctx.moveTo(cx, cy);
      bctx.moveTo(cx * 0.5, cy * 0.5);
      for (var seg = 0; seg < 4; seg++) {
        cx += (rand() - 0.5) * 44;
        cy += 18 + rand() * 38;
        ctx.lineTo(cx, cy);
        bctx.lineTo(cx * 0.5, cy * 0.5);
      }
      ctx.stroke();
      bctx.stroke();
    }

    // 底部岭南潮气青苔脚线
    var footGrad = ctx.createLinearGradient(0, h * 0.74, 0, h);
    footGrad.addColorStop(0, 'rgba(95, 98, 82, 0)');
    footGrad.addColorStop(0.65, 'rgba(96, 100, 82, 0.16)');
    footGrad.addColorStop(1, 'rgba(78, 84, 66, 0.34)');
    ctx.fillStyle = footGrad;
    ctx.fillRect(0, h * 0.74, w, h * 0.26);

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  function buildBrickPair(isRed) {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(isRed ? 303 : 304);

    ctx.fillStyle = isRed ? '#c6bdb2' : '#9aa0a6';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#383838';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#f8f8f8';
    rctx.fillRect(0, 0, w, h);

    var rows = 16;
    var cols = 8;
    var bh = h / rows;
    var bw = w / cols;
    var mortar = 3;

    for (var r = 0; r < rows; r++) {
      var offset = (r % 2) * (bw * 0.5);
      for (var c = -1; c <= cols; c++) {
        var x = c * bw + offset;
        var y = r * bh;
        var tint = rand();
        if (isRed) {
          var cr = Math.floor(136 + tint * 36);
          var cg = Math.floor(60 + tint * 22);
          var cb = Math.floor(44 + tint * 16);
          ctx.fillStyle = 'rgb(' + cr + ',' + cg + ',' + cb + ')';
        } else {
          var g = Math.floor(86 + tint * 28);
          ctx.fillStyle = 'rgb(' + g + ',' + (g + 3) + ',' + (g + 7) + ')';
        }
        ctx.fillRect(x + mortar * 0.5, y + mortar * 0.5, bw - mortar, bh - mortar);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(x + mortar * 0.5, y + mortar * 0.5, bw - mortar, 2);

        var bv = Math.floor(165 + rand() * 45);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(x + mortar * 0.5, y + mortar * 0.5, bw - mortar, bh - mortar);

        var rv = Math.floor(212 + rand() * 28);
        rctx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
        rctx.fillRect(x + mortar * 0.5, y + mortar * 0.5, bw - mortar, bh - mortar);
      }
    }

    fillGrainOverlay(ctx, w, h, 128, isRed ? 311 : 312, function (d, idx, x, y, sz, rn) {
      var n = Math.floor((rn() - 0.5) * 46);
      d[idx] = clampByte(128 + n);
      d[idx + 1] = clampByte(128 + n);
      d[idx + 2] = clampByte(128 + n);
      d[idx + 3] = 26;
    });

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 潮汕五彩嵌瓷屋脊饰带（1024x256 color + 512x128 bump/roughness）
  function buildQianciTrimPair() {
    var w = 1024, h = 256;
    var bw = 512, bh = 128;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');

    ctx.fillStyle = '#243244';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#505050';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#dedede';
    rctx.fillRect(0, 0, bw, bh);

    // 上下压金边线与朱红腰线
    ctx.fillStyle = '#d6a438';
    ctx.fillRect(0, 10, w, 12);
    ctx.fillRect(0, h - 22, w, 12);
    ctx.fillStyle = '#b4352c';
    ctx.fillRect(0, 26, w, 10);
    ctx.fillRect(0, h - 36, w, 10);
    ctx.fillStyle = '#e7eef4';
    ctx.fillRect(0, 38, w, 4);
    ctx.fillRect(0, h - 42, w, 4);

    bctx.fillStyle = '#c8c8c8';
    bctx.fillRect(0, 5, bw, 6);
    bctx.fillRect(0, bh - 11, bw, 6);
    bctx.fillRect(0, 13, bw, 5);
    bctx.fillRect(0, bh - 18, bw, 5);

    var colors = ['#1f78b4', '#2ca25f', '#e34a33', '#f4c430', '#f7f7f7', '#255da8'];
    var unit = 128;
    for (var i = 0; i < w / unit; i++) {
      var x = i * unit;
      var cx = x + unit * 0.5;
      var cy = h * 0.5;

      // 卷草缠枝纹底衬
      ctx.strokeStyle = '#319b63';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(x + 6, cy + 28);
      ctx.bezierCurveTo(x + 28, cy - 42, x + unit - 28, cy + 42, x + unit - 6, cy - 28);
      ctx.stroke();

      // 外圈 8 瓣青花/五彩瓷片花瓣
      for (var p = 0; p < 8; p++) {
        var ang = (p / 8) * Math.PI * 2;
        var px = cx + Math.cos(ang) * 34;
        var py = cy + Math.sin(ang) * 34;
        ctx.fillStyle = colors[(p + i) % 5];
        ctx.beginPath();
        ctx.ellipse(px, py, 16, 10, ang, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(18, 24, 32, 0.55)';
        ctx.lineWidth = 2;
        ctx.stroke();

        // 瓷片高光点
        ctx.fillStyle = 'rgba(255,255,255,0.42)';
        ctx.beginPath();
        ctx.arc(px - 3, py - 3, 3.5, 0, Math.PI * 2);
        ctx.fill();

        bctx.fillStyle = '#e6e6e6';
        bctx.beginPath();
        bctx.arc(px * 0.5, py * 0.5, 6.5, 0, Math.PI * 2);
        bctx.fill();

        rctx.fillStyle = '#9a9a9a';
        rctx.beginPath();
        rctx.arc(px * 0.5, py * 0.5, 6.5, 0, Math.PI * 2);
        rctx.fill();
      }

      // 花芯金黄釉瓷片
      ctx.fillStyle = '#f5cf47';
      ctx.beginPath();
      ctx.arc(cx, cy, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#9e3824';
      ctx.lineWidth = 3;
      ctx.stroke();

      bctx.fillStyle = '#ffffff';
      bctx.beginPath();
      bctx.arc(cx * 0.5, cy * 0.5, 7.5, 0, Math.PI * 2);
      bctx.fill();
      rctx.fillStyle = '#949494';
      rctx.beginPath();
      rctx.arc(cx * 0.5, cy * 0.5, 7.5, 0, Math.PI * 2);
      rctx.fill();

      // 两侧翡翠绿叶片
      ctx.fillStyle = '#2ca25f';
      ctx.beginPath();
      ctx.ellipse(x + 16, cy - 16, 10, 22, 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(x + unit - 16, cy + 16, 10, 22, 0.35, 0, Math.PI * 2);
      ctx.fill();
    }

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 南洋绿白红几何花砖（1024x1024 color + 512x512 bump/roughness，直接对照 hong_ancestral_ycwb.jpg）
  function buildFloralCementTilePair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(341);

    ctx.fillStyle = '#c8c2b6';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#4a4a4a';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#f2f2f2';
    rctx.fillRect(0, 0, bw, bh);

    var n = 8;
    var s = w / n;
    var bs = bw / n;

    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        var x = c * s;
        var y = r * s;
        var bx = c * bs;
        var by = r * bs;
        var cx = x + s * 0.5;
        var cy = y + s * 0.5;
        var age = Math.floor((rand() - 0.5) * 10);

        // 象牙白水泥砖底面
        ctx.fillStyle = 'rgb(' + (236 + age) + ',' + (233 + age) + ',' + (224 + age) + ')';
        ctx.fillRect(x + 2, y + 2, s - 4, s - 4);

        bctx.fillStyle = '#dcdcdc';
        bctx.fillRect(bx + 1, by + 1, bs - 2, bs - 2);
        var rv = Math.floor(204 + rand() * 18);
        rctx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
        rctx.fillRect(bx + 1, by + 1, bs - 2, bs - 2);

        ctx.save();
        ctx.beginPath();
        ctx.rect(x + 2, y + 2, s - 4, s - 4);
        ctx.clip();

        // 绿色斜交织锦网格带（形成四方连续菱格）
        ctx.strokeStyle = '#1d7255';
        ctx.lineWidth = 11;
        ctx.beginPath();
        ctx.moveTo(x, cy);
        ctx.lineTo(cx, y);
        ctx.lineTo(x + s, cy);
        ctx.lineTo(cx, y + s);
        ctx.closePath();
        ctx.stroke();

        // 细金赭内描边
        ctx.strokeStyle = '#c09545';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // 四角墨绿莲瓣角花（拼接成完整菱形花团）
        ctx.fillStyle = '#217d5e';
        var corners = [
          [x, y],
          [x + s, y],
          [x + s, y + s],
          [x, y + s]
        ];
        for (var k = 0; k < 4; k++) {
          ctx.beginPath();
          ctx.arc(corners[k][0], corners[k][1], s * 0.21, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#b73c31';
          ctx.beginPath();
          ctx.arc(corners[k][0], corners[k][1], s * 0.08, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#217d5e';
        }

        // 中心朱红十字海棠花纹
        ctx.fillStyle = '#b73c31';
        for (var p = 0; p < 4; p++) {
          var ang = (p * Math.PI) / 2;
          ctx.beginPath();
          ctx.ellipse(
            cx + Math.cos(ang) * (s * 0.16),
            cy + Math.sin(ang) * (s * 0.16),
            s * 0.13,
            s * 0.075,
            ang,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
        // 中心深绿圆点 + 白芯
        ctx.fillStyle = '#1b654c';
        ctx.beginPath();
        ctx.arc(cx, cy, s * 0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ebe8de';
        ctx.beginPath();
        ctx.arc(cx, cy, s * 0.032, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }
    }

    // 年代微磨砂水泥质感
    fillGrainOverlay(ctx, w, h, 128, 349, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(195 + (rn() - 0.5) * 60);
      d[idx] = v;
      d[idx + 1] = v - 2;
      d[idx + 2] = v - 6;
      d[idx + 3] = 22;
    });

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 六角形红土砖地面（1024x1024 color + 512x512 bump/roughness，直接对照 xingdao_academy_xkb.jpg）
  function buildHexRedBrickPair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(366);

    // 石灰灰缝底色
    ctx.fillStyle = '#c5bbb0';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#404040';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#f6f6f6';
    rctx.fillRect(0, 0, bw, bh);

    var cols = 10;
    var rows = 12; // 偶数保证无缝周期平铺
    var dx = w / cols;
    var dy = h / rows;
    var rx = dx * 0.52;
    var ry = dy * 0.61;

    function drawHex(tctx, cx, cy, radX, radY) {
      tctx.beginPath();
      for (var k = 0; k < 6; k++) {
        var a = (Math.PI / 3) * k + Math.PI / 6;
        var px = cx + Math.cos(a) * radX;
        var py = cy + Math.sin(a) * radY;
        if (k === 0) tctx.moveTo(px, py);
        else tctx.lineTo(px, py);
      }
      tctx.closePath();
    }

    for (var r = 0; r < rows; r++) {
      var xOff = (r % 2) * (dx * 0.5);
      for (var c = 0; c < cols; c++) {
        var cx = c * dx + xOff;
        var cy = r * dy;
        var t = rand();
        var cr = Math.floor(156 + t * 38);
        var cg = Math.floor(78 + t * 28);
        var cb = Math.floor(58 + t * 22);
        var fillCol = 'rgb(' + cr + ',' + cg + ',' + cb + ')';
        var bv = Math.floor(178 + rand() * 38);
        var bCol = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        var rv = Math.floor(208 + rand() * 36);
        var rCol = 'rgb(' + rv + ',' + rv + ',' + rv + ')';

        // 周期平铺镜像偏移绘制，确保边缘 100% 无缝
        for (var ox = -1; ox <= 1; ox++) {
          for (var oy = -1; oy <= 1; oy++) {
            var px = cx + ox * w;
            var py = cy + oy * h;
            if (px < -dx || px > w + dx || py < -dy || py > h + dy) continue;

            drawHex(ctx, px, py, rx, ry);
            ctx.fillStyle = fillCol;
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,240,220,0.10)';
            ctx.lineWidth = 2;
            ctx.stroke();

            drawHex(bctx, px * 0.5, py * 0.5, rx * 0.5, ry * 0.5);
            bctx.fillStyle = bCol;
            bctx.fill();

            drawHex(rctx, px * 0.5, py * 0.5, rx * 0.5, ry * 0.5);
            rctx.fillStyle = rCol;
            rctx.fill();
          }
        }
      }
    }

    // 陶土颗粒与脚踩磨旧感
    fillGrainOverlay(ctx, w, h, 128, 371, function (d, idx, x, y, sz, rn) {
      var n = Math.floor((rn() - 0.5) * 48);
      d[idx] = clampByte(138 + n);
      d[idx + 1] = clampByte(120 + n);
      d[idx + 2] = clampByte(110 + n);
      d[idx + 3] = 28;
    });

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 潮汕琉璃瓦当滴水檐口带（512x512 color/bump/roughness，variant: 'green' | 'gold'）
  function buildGlazedDripPair(variant) {
    var w = 512, h = 512;
    var isGold = variant === 'gold';
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');

    // 暗檐口阴影底色
    ctx.fillStyle = '#181d1c';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#202020';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#e2e2e2';
    rctx.fillRect(0, 0, w, h);

    var cols = 8;
    var cw = w / cols;

    var darkCol = isGold ? '#8d6218' : '#185434';
    var midCol = isGold ? '#c9932c' : '#297e4f';
    var hiCol = isGold ? '#f0ca5c' : '#4ab576';

    for (var c = 0; c < cols; c++) {
      var x = c * cw;
      var cx = x + cw * 0.5;

      // 1. 上半部琉璃筒瓦背脊
      var tileGrad = ctx.createLinearGradient(x, 0, x + cw, 0);
      tileGrad.addColorStop(0.0, '#2a2e33');
      tileGrad.addColorStop(0.25, darkCol);
      tileGrad.addColorStop(0.5, hiCol);
      tileGrad.addColorStop(0.75, darkCol);
      tileGrad.addColorStop(1.0, '#22262b');
      ctx.fillStyle = tileGrad;
      ctx.fillRect(x, 0, cw, h * 0.56);

      var bTile = bctx.createLinearGradient(x, 0, x + cw, 0);
      bTile.addColorStop(0, '#363636');
      bTile.addColorStop(0.5, '#e8e8e8');
      bTile.addColorStop(1, '#363636');
      bctx.fillStyle = bTile;
      bctx.fillRect(x, 0, cw, h * 0.56);

      rctx.fillStyle = '#9e9e9e';
      rctx.fillRect(x, 0, cw, h * 0.56);

      // 2. 下垂琉璃滴水尖角（位于两筒瓦之间）
      var dx = x + cw;
      ctx.fillStyle = midCol;
      ctx.beginPath();
      ctx.moveTo(dx - cw * 0.42, h * 0.54);
      ctx.lineTo(dx + cw * 0.42, h * 0.54);
      ctx.lineTo(dx, h * 0.96);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = hiCol;
      ctx.lineWidth = 3;
      ctx.stroke();

      bctx.fillStyle = '#cccccc';
      bctx.beginPath();
      bctx.moveTo(dx - cw * 0.42, h * 0.54);
      bctx.lineTo(dx + cw * 0.42, h * 0.54);
      bctx.lineTo(dx, h * 0.96);
      bctx.closePath();
      bctx.fill();

      rctx.fillStyle = '#949494';
      rctx.beginPath();
      rctx.moveTo(dx - cw * 0.42, h * 0.54);
      rctx.lineTo(dx + cw * 0.42, h * 0.54);
      rctx.lineTo(dx, h * 0.96);
      rctx.closePath();
      rctx.fill();

      // 3. 圆形琉璃瓦当（压在檐口正中）
      var wy = h * 0.56;
      var wr = cw * 0.42;
      ctx.fillStyle = darkCol;
      ctx.beginPath();
      ctx.arc(cx, wy, wr + 3, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = midCol;
      ctx.beginPath();
      ctx.arc(cx, wy, wr, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = hiCol;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, wy, wr * 0.72, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = hiCol;
      ctx.beginPath();
      ctx.arc(cx, wy, wr * 0.28, 0, Math.PI * 2);
      ctx.fill();

      bctx.fillStyle = '#f2f2f2';
      bctx.beginPath();
      bctx.arc(cx, wy, wr, 0, Math.PI * 2);
      bctx.fill();
      bctx.strokeStyle = '#888888';
      bctx.lineWidth = 3;
      bctx.beginPath();
      bctx.arc(cx, wy, wr * 0.7, 0, Math.PI * 2);
      bctx.stroke();

      rctx.fillStyle = '#8e8e8e';
      rctx.beginPath();
      rctx.arc(cx, wy, wr, 0, Math.PI * 2);
      rctx.fill();
    }

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 深棕/金漆潮式木格扇门窗（512x512 color/bump/roughness）
  function buildLatticeWoodDoorPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');

    ctx.fillStyle = '#4a2818';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#a0a0a0';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#c8c8c8';
    rctx.fillRect(0, 0, w, h);

    // 垂直木纹质感
    fillGrainOverlay(ctx, w, h, 128, 391, function (d, idx, x, y, sz, rn) {
      var streak = Math.sin(x * 0.45) * 14 + (rn() - 0.5) * 20;
      d[idx] = clampByte(78 + streak);
      d[idx + 1] = clampByte(42 + streak * 0.55);
      d[idx + 2] = clampByte(25 + streak * 0.35);
      d[idx + 3] = 95;
    });

    var leaves = 2;
    var lw = w / leaves;
    for (var l = 0; l < leaves; l++) {
      var lx = l * lw;
      // 门扇外框边挺
      ctx.strokeStyle = '#2a150b';
      ctx.lineWidth = 8;
      ctx.strokeRect(lx + 4, 4, lw - 8, h - 8);
      ctx.strokeStyle = '#7c482c';
      ctx.lineWidth = 3;
      ctx.strokeRect(lx + 14, 14, lw - 28, h - 28);

      bctx.strokeStyle = '#dcdcdc';
      bctx.lineWidth = 10;
      bctx.strokeRect(lx + 12, 12, lw - 24, h - 24);

      // 上部格心镂空区
      var gx = lx + 28;
      var gy = 28;
      var gw = lw - 56;
      var gh = h * 0.46;
      ctx.fillStyle = '#1b1310';
      ctx.fillRect(gx, gy, gw, gh);
      bctx.fillStyle = '#383838';
      bctx.fillRect(gx, gy, gw, gh);
      rctx.fillStyle = '#a8a8a8';
      rctx.fillRect(gx, gy, gw, gh);

      // 细密直棂与万字格线
      ctx.fillStyle = '#5e3420';
      bctx.fillStyle = '#d4d4d4';
      var bars = 5;
      for (var b = 1; b < bars; b++) {
        var bx = gx + (gw / bars) * b - 3;
        ctx.fillRect(bx, gy, 6, gh);
        bctx.fillRect(bx, gy, 6, gh);
      }
      var hbars = 6;
      for (var hb = 1; hb < hbars; hb++) {
        var hy = gy + (gh / hbars) * hb - 3;
        ctx.fillRect(gx, hy, gw, 6);
        bctx.fillRect(gx, hy, gw, 6);
      }
      // 格心四角金漆点缀
      ctx.strokeStyle = '#c8963c';
      ctx.lineWidth = 2;
      ctx.strokeRect(gx + 8, gy + 8, gw - 16, gh - 16);

      // 中段绦环板（带金漆描线）
      var my = gy + gh + 18;
      var mh = h * 0.11;
      ctx.fillStyle = '#3b1f12';
      ctx.fillRect(gx, my, gw, mh);
      ctx.strokeStyle = '#c8963c';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(gx + 4, my + 4, gw - 8, mh - 8);
      bctx.fillStyle = '#c6c6c6';
      bctx.fillRect(gx + 4, my + 4, gw - 8, mh - 8);

      // 下部裙板
      var ay = my + mh + 18;
      var ah = h - ay - 26;
      ctx.fillStyle = '#552f1d';
      ctx.fillRect(gx, ay, gw, ah);
      ctx.strokeStyle = '#2d170c';
      ctx.lineWidth = 4;
      ctx.strokeRect(gx, ay, gw, ah);
      ctx.strokeStyle = '#8b5332';
      ctx.lineWidth = 2;
      ctx.strokeRect(gx + 10, ay + 10, gw - 20, ah - 20);
      bctx.fillStyle = '#e0e0e0';
      bctx.fillRect(gx + 10, ay + 10, gw - 20, ah - 20);

      // 黄铜门环扣
      var pullX = l === 0 ? lx + lw - 26 : lx + 26;
      var pullY = my + mh * 0.5;
      ctx.fillStyle = '#d4a33e';
      ctx.beginPath();
      ctx.arc(pullX, pullY, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // ---------------------------------------------------------------------------
  // 2. 石材与浮雕：花岗岩、条石砌筑、青石浮雕、街巷地面、透水砖、防洪堤石
  // ---------------------------------------------------------------------------

  function buildGranitePair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');

    ctx.fillStyle = '#aba498';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#dedede';
    rctx.fillRect(0, 0, w, h);

    fillGrainOverlay(ctx, w, h, 128, 1201, function (d, idx, x, y, sz, rn) {
      var pick = rn();
      var v = pick > 0.85 ? 92 + rn() * 25 : (pick < 0.25 ? 202 + rn() * 26 : 155 + rn() * 38);
      d[idx] = clampByte(v);
      d[idx + 1] = clampByte(v - 4);
      d[idx + 2] = clampByte(v - 11);
      d[idx + 3] = 220;
    });
    fillGrainOverlay(bctx, w, h, 128, 1202, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(105 + rn() * 48);
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 160;
    });
    fillGrainOverlay(rctx, w, h, 128, 1203, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(204 + rn() * 44);
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 255;
    });

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 带清晰灰缝的花岗岩条石砌筑纹理（512x512 color/bump/roughness，牌坊/桥墩/勒脚/石柱专用）
  function buildGraniteBlockPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(1240);

    ctx.fillStyle = '#6c6860';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#303030';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#f6f6f6';
    rctx.fillRect(0, 0, w, h);

    var rows = 8;
    var cols = 4;
    var rh = h / rows;
    var rw = w / cols;
    var gap = 4;

    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * (rw * 0.5);
      for (var c = -1; c <= cols; c++) {
        var x = c * rw + off;
        var y = r * rh;
        var base = Math.floor(168 + (rand() - 0.5) * 26);
        ctx.fillStyle = 'rgb(' + base + ',' + (base - 4) + ',' + (base - 10) + ')';
        ctx.fillRect(x + gap * 0.5, y + gap * 0.5, rw - gap, rh - gap);

        // 凿面顶部亮沿与底暗沿
        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(x + gap * 0.5, y + gap * 0.5, rw - gap, 3);
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(x + gap * 0.5, y + rh - gap * 0.5 - 3, rw - gap, 3);

        var bv = Math.floor(175 + rand() * 40);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(x + gap * 0.5, y + gap * 0.5, rw - gap, rh - gap);

        var rv = Math.floor(208 + rand() * 34);
        rctx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
        rctx.fillRect(x + gap * 0.5, y + gap * 0.5, rw - gap, rh - gap);
      }
    }

    // 麻石颗粒叠加
    fillGrainOverlay(ctx, w, h, 128, 1244, function (d, idx, x, y, sz, rn) {
      var pick = rn();
      var v = pick > 0.88 ? 85 : (pick < 0.2 ? 225 : 170);
      d[idx] = v;
      d[idx + 1] = v - 2;
      d[idx + 2] = v - 6;
      d[idx + 3] = 48;
    });

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 永昌古庙/宗祠壁面青石浮雕纹样（512x512 color/bump/roughness）
  function buildStoneReliefPanelPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');

    ctx.fillStyle = '#8b9094';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#b4b4b4';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#dcdcdc';
    rctx.fillRect(0, 0, w, h);

    // 外双层石雕边框
    ctx.strokeStyle = '#62676b';
    ctx.lineWidth = 14;
    ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.strokeStyle = '#a9aeb2';
    ctx.lineWidth = 6;
    ctx.strokeRect(26, 26, w - 52, h - 52);

    bctx.strokeStyle = '#f0f0f0';
    bctx.lineWidth = 14;
    bctx.strokeRect(12, 12, w - 24, h - 24);

    // 浮雕深凹池底
    ctx.fillStyle = '#63686c';
    ctx.fillRect(42, 42, w - 84, h - 84);
    bctx.fillStyle = '#404040';
    bctx.fillRect(42, 42, w - 84, h - 84);
    rctx.fillStyle = '#efefef';
    rctx.fillRect(42, 42, w - 84, h - 84);

    // 四角回纹云饰
    var cs = 48;
    var corners = [
      [48, 48],
      [w - 48 - cs, 48],
      [48, h - 48 - cs],
      [w - 48 - cs, h - 48 - cs]
    ];
    ctx.strokeStyle = '#9ea4a8';
    ctx.lineWidth = 4;
    bctx.strokeStyle = '#dcdcdc';
    bctx.lineWidth = 4;
    for (var i = 0; i < corners.length; i++) {
      ctx.strokeRect(corners[i][0], corners[i][1], cs, cs);
      ctx.strokeRect(corners[i][0] + 10, corners[i][1] + 10, cs - 20, cs - 20);
      bctx.strokeRect(corners[i][0], corners[i][1], cs, cs);
      bctx.strokeRect(corners[i][0] + 10, corners[i][1] + 10, cs - 20, cs - 20);
    }

    // 中心对称祥云与宝相花浮雕
    var cx = w * 0.5, cy = h * 0.5;
    for (var p = 0; p < 8; p++) {
      var ang = (p / 8) * Math.PI * 2;
      var px = cx + Math.cos(ang) * 76;
      var py = cy + Math.sin(ang) * 76;
      ctx.fillStyle = '#9ea3a6';
      ctx.beginPath();
      ctx.ellipse(px, py, 34, 18, ang, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#4c5054';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      bctx.fillStyle = '#eaeaea';
      bctx.beginPath();
      bctx.ellipse(px, py, 34, 18, ang, 0, Math.PI * 2);
      bctx.fill();
    }

    // 缠枝对称纹路
    ctx.strokeStyle = '#a4a9ac';
    ctx.lineWidth = 10;
    bctx.strokeStyle = '#dcdcdc';
    bctx.lineWidth = 10;
    for (var side = -1; side <= 1; side += 2) {
      ctx.beginPath();
      ctx.moveTo(cx + side * 65, cy);
      ctx.bezierCurveTo(cx + side * 140, cy - 110, cx + side * 175, cy - 30, cx + side * 120, cy + 75);
      ctx.stroke();

      bctx.beginPath();
      bctx.moveTo(cx + side * 65, cy);
      bctx.bezierCurveTo(cx + side * 140, cy - 110, cx + side * 175, cy - 30, cx + side * 120, cy + 75);
      bctx.stroke();
    }

    // 中心花蕊圆雕
    ctx.fillStyle = '#afb4b8';
    ctx.beginPath();
    ctx.arc(cx, cy, 38, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#53585c';
    ctx.lineWidth = 4;
    ctx.stroke();
    bctx.fillStyle = '#ffffff';
    bctx.beginPath();
    bctx.arc(cx, cy, 38, 0, Math.PI * 2);
    bctx.fill();

    // 青石纹理叠加
    fillGrainOverlay(ctx, w, h, 128, 1291, function (d, idx, x, y, sz, rn) {
      var n = Math.floor((rn() - 0.5) * 44);
      d[idx] = clampByte(132 + n);
      d[idx + 1] = clampByte(136 + n);
      d[idx + 2] = clampByte(140 + n);
      d[idx + 3] = 36;
    });

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 院落/广场/人行道条石铺地（1024x1024 color + 512x512 bump/roughness）
  function buildStonePavingPair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(801);

    ctx.fillStyle = '#736c61';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#303030';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#f8f8f8';
    rctx.fillRect(0, 0, bw, bh);

    var rows = 10, cols = 5;
    var rw = w / cols, rh = h / rows;
    var brw = bw / cols, brh = bh / rows;

    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * (rw * 0.5);
      var boff = (r % 2) * (brw * 0.5);
      for (var c = -1; c <= cols; c++) {
        var x = c * rw + off;
        var y = r * rh;
        var bx = c * brw + boff;
        var by = r * brh;
        var base = Math.floor(144 + (rand() - 0.5) * 24);
        ctx.fillStyle = 'rgb(' + base + ',' + (base - 8) + ',' + (base - 20) + ')';
        ctx.fillRect(x + 4, y + 4, rw - 8, rh - 8);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(x + 4, y + 4, rw - 8, 4);

        var bv = Math.floor(175 + rand() * 42);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(bx + 2, by + 2, brw - 4, brh - 4);

        var rv = Math.floor(208 + rand() * 38);
        rctx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
        rctx.fillRect(bx + 2, by + 2, brw - 4, brh - 4);
      }
    }

    fillGrainOverlay(ctx, w, h, 128, 809, function (d, idx, x, y, sz, rn) {
      var n = Math.floor((rn() - 0.5) * 44);
      d[idx] = clampByte(138 + n);
      d[idx + 1] = clampByte(132 + n);
      d[idx + 2] = clampByte(120 + n);
      d[idx + 3] = 28;
    });

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 老城窄巷青石板/麻石条铺地（1024x1024 color + 512x512 bump/roughness）
  function buildOldAlleyStonePair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(833);

    ctx.fillStyle = '#4c4f4c';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#282828';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#f8f8f8';
    rctx.fillRect(0, 0, bw, bh);

    var rows = 14, cols = 4;
    var rw = w / cols, rh = h / rows;
    var brw = bw / cols, brh = bh / rows;

    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * (rw * 0.5);
      var boff = (r % 2) * (brw * 0.5);
      for (var c = -1; c <= cols; c++) {
        var x = c * rw + off;
        var y = r * rh;
        var bx = c * brw + boff;
        var by = r * brh;
        var base = Math.floor(110 + (rand() - 0.5) * 26);
        var moss = rand() > 0.78 ? 10 : 0;
        ctx.fillStyle = 'rgb(' + (base - 4) + ',' + (base + moss) + ',' + (base + 4) + ')';
        ctx.fillRect(x + 5, y + 4, rw - 10, rh - 8);
        ctx.fillStyle = 'rgba(220, 226, 230, 0.14)';
        ctx.fillRect(x + 5, y + 4, rw - 10, 3);

        var bv = Math.floor(165 + rand() * 48);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(bx + 2, by + 2, brw - 4, brh - 4);

        var rv = Math.floor(206 + rand() * 42);
        rctx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
        rctx.fillRect(bx + 2, by + 2, brw - 4, brh - 4);
      }
    }

    fillGrainOverlay(ctx, w, h, 128, 839, function (d, idx, x, y, sz, rn) {
      var n = Math.floor((rn() - 0.5) * 44);
      d[idx] = clampByte(115 + n);
      d[idx + 1] = clampByte(118 + n);
      d[idx + 2] = clampByte(120 + n);
      d[idx + 3] = 30;
    });

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 公园广场透水砖地面（1024x1024 color + 512x512 bump/roughness）
  function buildParkPavingPair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(877);

    ctx.fillStyle = '#917e6b';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#3a3a3a';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#f6f6f6';
    rctx.fillRect(0, 0, bw, bh);

    var n = 12;
    var s = w / n;
    var bs = bw / n;
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        var x = c * s;
        var y = r * s;
        var bx = c * bs;
        var by = r * bs;
        var isAccent = ((r + c) % 4 === 0);
        var v = Math.floor((rand() - 0.5) * 18);
        if (isAccent) {
          ctx.fillStyle = 'rgb(' + (168 + v) + ',' + (116 + v) + ',' + (94 + v) + ')';
        } else {
          ctx.fillStyle = 'rgb(' + (188 + v) + ',' + (174 + v) + ',' + (152 + v) + ')';
        }
        ctx.fillRect(x + 4, y + 4, s - 8, s - 8);
        ctx.fillStyle = 'rgba(255,255,255,0.10)';
        ctx.fillRect(x + 4, y + 4, s - 8, 3);

        var bv = Math.floor(176 + rand() * 34);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(bx + 2, by + 2, bs - 4, bs - 4);

        var rv = Math.floor(210 + rand() * 38);
        rctx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
        rctx.fillRect(bx + 2, by + 2, bs - 4, bs - 4);
      }
    }

    fillGrainOverlay(ctx, w, h, 128, 881, function (d, idx, x, y, sz, rn) {
      var n2 = Math.floor((rn() - 0.5) * 44);
      d[idx] = clampByte(152 + n2);
      d[idx + 1] = clampByte(142 + n2);
      d[idx + 2] = clampByte(130 + n2);
      d[idx + 3] = 28;
    });

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  function buildEmbankmentStonePair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(1101);

    ctx.fillStyle = '#7d7a72';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#383838';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#f8f8f8';
    rctx.fillRect(0, 0, w, h);

    var rows = 10, cols = 8;
    var rw = w / cols, rh = h / rows;
    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * (rw * 0.45);
      for (var c = -1; c <= cols; c++) {
        var x = c * rw + off;
        var y = r * rh;
        var v = Math.floor(136 + (rand() - 0.5) * 34);
        ctx.fillStyle = 'rgb(' + v + ',' + (v - 3) + ',' + (v - 7) + ')';
        ctx.fillRect(x + 3, y + 3, rw - 6, rh - 6);
        var bv = Math.floor(170 + rand() * 55);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(x + 3, y + 3, rw - 6, rh - 6);
        var rv = Math.floor(210 + rand() * 38);
        rctx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
        rctx.fillRect(x + 3, y + 3, rw - 6, rh - 6);
      }
    }
    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // ---------------------------------------------------------------------------
  // 3. 骑楼街区、潮汕自建房（无窗纯净 / 绘窗双轨）、现代公建/校院/医院、金属材质
  // ---------------------------------------------------------------------------

  // 南洋骑楼二层立面（1024x1024 color + 512x512 bump/roughness/emissive）
  function buildQilouFacadePair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var cEmissive = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(405);

    ctx.fillStyle = '#dfd0b4';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#929292';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#e0e0e0';
    rctx.fillRect(0, 0, bw, bh);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, bw, bh);

    // 灰沙粉刷颗粒感
    fillGrainOverlay(ctx, w, h, 128, 408, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(216 + (rn() - 0.5) * 38);
      d[idx] = v;
      d[idx + 1] = v - 10;
      d[idx + 2] = v - 26;
      d[idx + 3] = 28;
    });

    // 灰塑壁柱、檐口线脚与腰线
    ctx.fillStyle = '#cbb896';
    ctx.fillRect(0, 0, 56, h);
    ctx.fillRect(w - 56, 0, 56, h);
    ctx.fillRect(w * 0.5 - 28, 0, 56, h);
    bctx.fillStyle = '#c4c4c4';
    bctx.fillRect(0, 0, 28, bh);
    bctx.fillRect(bw - 28, 0, 28, bh);
    bctx.fillRect(bw * 0.5 - 14, 0, 28, bh);

    ctx.fillStyle = '#eee3cc';
    ctx.fillRect(0, 32, w, 32);
    ctx.fillRect(0, h * 0.5 - 20, w, 36);
    ctx.fillRect(0, h - 46, w, 46);
    bctx.fillStyle = '#dcdcdc';
    bctx.fillRect(0, 16, bw, 16);
    bctx.fillRect(0, bh * 0.5 - 10, bw, 18);
    bctx.fillRect(0, bh - 23, bw, 23);

    var winCentersX = [w * 0.25, w * 0.75];
    var winCentersY = [h * 0.26, h * 0.73];

    for (var ry = 0; ry < winCentersY.length; ry++) {
      for (var rx = 0; rx < winCentersX.length; rx++) {
        var cx = winCentersX[rx];
        var cy = winCentersY[ry];
        var ww = 224;
        var wh = 272;

        ctx.fillStyle = '#f2ead8';
        ctx.fillRect(cx - ww * 0.5 - 16, cy - wh * 0.5 - 16, ww + 32, wh + 32);
        ctx.beginPath();
        ctx.arc(cx, cy - wh * 0.5, ww * 0.5 + 16, Math.PI, 0);
        ctx.fill();

        bctx.fillStyle = '#e8e8e8';
        bctx.fillRect((cx - ww * 0.5 - 16) * 0.5, (cy - wh * 0.5 - 16) * 0.5, (ww + 32) * 0.5, (wh + 32) * 0.5);

        // 满洲彩玻拱顶亮子
        ctx.fillStyle = '#2d5d6e';
        ctx.beginPath();
        ctx.arc(cx, cy - wh * 0.5, ww * 0.5, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = '#c44a35';
        ctx.beginPath();
        ctx.arc(cx, cy - wh * 0.5, ww * 0.26, Math.PI, 0);
        ctx.fill();

        // 墨绿百叶木窗
        ctx.fillStyle = '#234939';
        ctx.fillRect(cx - ww * 0.5, cy - wh * 0.5, ww, wh);
        bctx.fillStyle = '#484848';
        bctx.fillRect((cx - ww * 0.5) * 0.5, (cy - wh * 0.5) * 0.5, ww * 0.5, wh * 0.5);

        ctx.fillStyle = '#193328';
        for (var sy = cy - wh * 0.44; sy < cy + wh * 0.48; sy += 16) {
          ctx.fillRect(cx - ww * 0.46, sy, ww * 0.92, 6);
        }
        ctx.fillStyle = '#dfd0b4';
        ctx.fillRect(cx - 6, cy - wh * 0.5, 12, wh);

        if (rand() > 0.35) {
          ectx.fillStyle = rand() > 0.4 ? '#ffcf70' : '#ffe4a8';
          ectx.fillRect((cx - ww * 0.42) * 0.5, (cy - wh * 0.38) * 0.5, ww * 0.19, wh * 0.39);
          ectx.fillRect((cx + ww * 0.04) * 0.5, (cy - wh * 0.38) * 0.5, ww * 0.19, wh * 0.39);
        }
      }
    }
    return { color: cColor, bump: cBump, roughness: cRough, emissive: cEmissive };
  }

  // 解放路两层南洋骑楼券廊立面（1024x1024 color + 512x512 bump/roughness/emissive）
  function buildQilouArchFacadePair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var cEmissive = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(419);

    ctx.fillStyle = '#dfd1b6';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#969696';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#e0e0e0';
    rctx.fillRect(0, 0, bw, bh);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, bw, bh);

    fillGrainOverlay(ctx, w, h, 128, 421, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(216 + (rn() - 0.5) * 38);
      d[idx] = v;
      d[idx + 1] = v - 10;
      d[idx + 2] = v - 26;
      d[idx + 3] = 28;
    });

    // 灰塑壁柱、檐口线脚与腰线
    ctx.fillStyle = '#cbb998';
    ctx.fillRect(0, 0, 68, h);
    ctx.fillRect(w - 68, 0, 68, h);
    ctx.fillRect(w * 0.5 - 32, 0, 64, h);
    bctx.fillStyle = '#c8c8c8';
    bctx.fillRect(0, 0, 34, bh);
    bctx.fillRect(bw - 34, 0, 34, bh);
    bctx.fillRect(bw * 0.5 - 16, 0, 32, bh);

    ctx.fillStyle = '#f2e8d4';
    ctx.fillRect(0, 24, w, 40);
    ctx.fillRect(0, h * 0.46, w, 44);
    ctx.fillRect(0, h - 36, w, 36);
    bctx.fillStyle = '#e2e2e2';
    bctx.fillRect(0, 12, bw, 20);
    bctx.fillRect(0, bh * 0.46, bw, 22);
    bctx.fillRect(0, bh - 18, bw, 18);

    // 二层（上半）：双券拱木百叶窗 + 满洲彩玻亮子
    var winCentersX = [w * 0.25, w * 0.75];
    var upperY = h * 0.25;
    for (var i = 0; i < winCentersX.length; i++) {
      var cx = winCentersX[i];
      var ww = 228;
      var wh = 264;
      ctx.fillStyle = '#f4ecdb';
      ctx.fillRect(cx - ww * 0.5 - 20, upperY - wh * 0.5 - 12, ww + 40, wh + 28);
      ctx.beginPath();
      ctx.arc(cx, upperY - wh * 0.5, ww * 0.5 + 20, Math.PI, 0);
      ctx.fill();

      // 满洲彩玻拱顶
      ctx.fillStyle = '#2d5d6e';
      ctx.beginPath();
      ctx.arc(cx, upperY - wh * 0.5, ww * 0.5, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#c84b36';
      ctx.beginPath();
      ctx.arc(cx, upperY - wh * 0.5, ww * 0.26, Math.PI, 0);
      ctx.fill();

      // 墨绿木百叶
      ctx.fillStyle = '#224737';
      ctx.fillRect(cx - ww * 0.5, upperY - wh * 0.5, ww, wh);
      bctx.fillStyle = '#484848';
      bctx.fillRect((cx - ww * 0.5) * 0.5, (upperY - wh * 0.5) * 0.5, ww * 0.5, wh * 0.5);

      ctx.fillStyle = '#173126';
      for (var sy = upperY - wh * 0.45; sy < upperY + wh * 0.48; sy += 16) {
        ctx.fillRect(cx - ww * 0.46, sy, ww * 0.92, 6);
      }
      ctx.fillStyle = '#dfd1b6';
      ctx.fillRect(cx - 6, upperY - wh * 0.5, 12, wh);

      if (rand() > 0.30) {
        ectx.fillStyle = rand() > 0.4 ? '#ffd074' : '#ffe6ad';
        ectx.fillRect((cx - ww * 0.42) * 0.5, (upperY - wh * 0.40) * 0.5, ww * 0.19, wh * 0.40);
        ectx.fillRect((cx + ww * 0.04) * 0.5, (upperY - wh * 0.40) * 0.5, ww * 0.19, wh * 0.40);
      }
    }

    // 底层（下半）：连续半圆券拱廊洞与商铺木格门
    for (var j = 0; j < winCentersX.length; j++) {
      var ax = winCentersX[j];
      var aw = 284;
      var archTop = h * 0.54;
      var archRad = aw * 0.5;

      ctx.fillStyle = '#efe5d0';
      ctx.fillRect(ax - archRad - 20, archTop + archRad, aw + 40, h - (archTop + archRad));
      ctx.beginPath();
      ctx.arc(ax, archTop + archRad, archRad + 20, Math.PI, 0);
      ctx.fill();

      ctx.fillStyle = '#3b2b20';
      ctx.fillRect(ax - archRad, archTop + archRad, aw, h - (archTop + archRad) - 36);
      ctx.beginPath();
      ctx.arc(ax, archTop + archRad, archRad, Math.PI, 0);
      ctx.fill();

      bctx.fillStyle = '#2c2c2c';
      bctx.fillRect((ax - archRad) * 0.5, (archTop + archRad) * 0.5, aw * 0.5, (h - (archTop + archRad) - 36) * 0.5);

      ctx.fillStyle = '#5c3c28';
      for (var dx = ax - archRad + 20; dx < ax + archRad - 12; dx += 44) {
        ctx.fillRect(dx, archTop + archRad + 36, 32, h - (archTop + archRad) - 76);
      }

      if (rand() > 0.20) {
        ectx.fillStyle = '#ffbe5e';
        ectx.fillRect((ax - archRad + 28) * 0.5, (archTop + archRad + 44) * 0.5, (aw - 56) * 0.5, (h - (archTop + archRad) - 88) * 0.5);
      }
    }

    return { color: cColor, bump: cBump, roughness: cRough, emissive: cEmissive };
  }

  // 粤东潮汕自建房小条砖外墙（1024x1024 color + 512x512 bump/roughness）
  // windowed=false: 无绘窗纯净条砖+腰线+耐候雨痕（核心区配合 3D 实体窗框使用）
  // windowed=true: 保留绘窗+防盗网+夜间亮灯（外围简化区块使用）
  function buildChaoshanTileWallPair(variant, windowed) {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var cEmissive = windowed ? makeCanvas(bw, bh) : null;
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var ectx = windowed ? cEmissive.getContext('2d') : null;

    var isWarm = variant !== 'cool';
    var rand = mulberry32((isWarm ? 551 : 552) + (windowed ? 20 : 0));

    ctx.fillStyle = isWarm ? '#c2b5a0' : '#a9b1b9';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#404040';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#f6f6f6';
    rctx.fillRect(0, 0, bw, bh);
    if (ectx) {
      ectx.fillStyle = '#000000';
      ectx.fillRect(0, 0, bw, bh);
    }

    // 细长外墙条形磁砖工字缝（48行 x 20列 = 960块）
    var tRows = 48;
    var tCols = 20;
    var th = h / tRows;
    var tw = w / tCols;
    var bth = bh / tRows;
    var btw = bw / tCols;

    for (var r = 0; r < tRows; r++) {
      var off = (r % 2) * (tw * 0.5);
      var boff = (r % 2) * (btw * 0.5);
      for (var c = -1; c <= tCols; c++) {
        var tx = c * tw + off;
        var ty = r * th;
        var btx = c * btw + boff;
        var bty = r * bth;
        var v = (rand() - 0.5) * 16;
        if (isWarm) {
          ctx.fillStyle = 'rgb(' + Math.floor(220 + v) + ',' + Math.floor(204 + v) + ',' + Math.floor(178 + v) + ')';
        } else {
          ctx.fillStyle = 'rgb(' + Math.floor(204 + v) + ',' + Math.floor(210 + v) + ',' + Math.floor(216 + v) + ')';
        }
        ctx.fillRect(tx + 1.5, ty + 1.5, tw - 3, th - 3);

        var bv = Math.floor(176 + rand() * 32);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(btx + 0.8, bty + 0.8, btw - 1.6, bth - 1.6);

        var rv = Math.floor(194 + rand() * 24);
        rctx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
        rctx.fillRect(btx + 0.8, bty + 0.8, btw - 1.6, bth - 1.6);
      }
    }

    // 4 层混凝土腰线与雨水微痕
    var floors = 4;
    var fh = h / floors;
    var bfh = bh / floors;
    for (var f = 0; f < floors; f++) {
      var fy = f * fh;
      var bfy = f * bfh;
      ctx.fillStyle = isWarm ? '#dfd4c2' : '#d2d9e0';
      ctx.fillRect(0, fy, w, 20);
      ctx.fillStyle = 'rgba(72, 68, 60, 0.16)';
      ctx.fillRect(0, fy + 20, w, 8);
      bctx.fillStyle = '#e8e8e8';
      bctx.fillRect(0, bfy, bw, 10);
      rctx.fillStyle = '#eaeaea';
      rctx.fillRect(0, bfy, bw, 10);
    }

    // 耐候雨水垂流微痕
    for (var st = 0; st < 24; st++) {
      var sx = rand() * w;
      var sGrad = ctx.createLinearGradient(0, 0, 0, h * 0.4);
      sGrad.addColorStop(0, 'rgba(84, 80, 74, 0.09)');
      sGrad.addColorStop(1, 'rgba(84, 80, 74, 0)');
      ctx.fillStyle = sGrad;
      ctx.fillRect(sx, 0, 8 + rand() * 14, h * 0.4);
    }

    // 外围版本保留绘窗 + 防盗网 + 夜间亮灯
    if (windowed) {
      var cols = 3;
      var cw = w / cols;
      for (var f2 = 0; f2 < floors; f2++) {
        var fy2 = f2 * fh;
        for (var col = 0; col < cols; col++) {
          var cx = col * cw;
          var wx = cx + 48;
          var wy = fy2 + 48;
          var ww = cw - 96;
          var wh = fh - 88;

          ctx.fillStyle = '#4e5862';
          ctx.fillRect(wx - 8, wy - 8, ww + 16, wh + 16);
          ctx.fillStyle = '#243644';
          ctx.fillRect(wx, wy, ww, wh);
          ctx.fillStyle = '#8b95a0';
          ctx.fillRect(wx + ww * 0.5 - 4, wy, 8, wh);

          bctx.fillStyle = '#404040';
          bctx.fillRect(wx * 0.5, wy * 0.5, ww * 0.5, wh * 0.5);

          ctx.fillStyle = 'rgba(205, 214, 224, 0.72)';
          for (var gx = wx + 20; gx < wx + ww - 8; gx += 24) {
            ctx.fillRect(gx, wy - 4, 4, wh + 8);
          }
          ctx.fillRect(wx - 4, wy + wh * 0.34, ww + 8, 4);
          ctx.fillRect(wx - 4, wy + wh * 0.68, ww + 8, 4);

          if (rand() < 0.52) {
            ectx.fillStyle = rand() < 0.68 ? '#ffd37c' : '#d8eeff';
            ectx.fillRect((wx + 6) * 0.5, (wy + 6) * 0.5, (ww - 12) * 0.5, (wh - 12) * 0.5);
          }
        }
      }
    }

    return { color: cColor, bump: cBump, roughness: cRough, emissive: cEmissive };
  }

  // 底层商铺金属卷闸门（512x512 color/bump/roughness）
  function buildRollingShutterPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(569);

    ctx.fillStyle = '#8b949c';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#b0b0b0';
    rctx.fillRect(0, 0, w, h);

    var slats = 32;
    var sh = h / slats;
    for (var s = 0; s < slats; s++) {
      var y = s * sh;
      var shade = Math.floor(146 + (rand() - 0.5) * 14);
      var grad = ctx.createLinearGradient(0, y, 0, y + sh);
      grad.addColorStop(0.0, 'rgb(' + (shade - 26) + ',' + (shade - 24) + ',' + (shade - 20) + ')');
      grad.addColorStop(0.45, 'rgb(' + (shade + 18) + ',' + (shade + 20) + ',' + (shade + 24) + ')');
      grad.addColorStop(0.85, 'rgb(' + shade + ',' + (shade + 2) + ',' + (shade + 5) + ')');
      grad.addColorStop(1.0, 'rgb(' + (shade - 36) + ',' + (shade - 34) + ',' + (shade - 30) + ')');
      ctx.fillStyle = grad;
      ctx.fillRect(0, y, w, sh);

      var bGrad = bctx.createLinearGradient(0, y, 0, y + sh);
      bGrad.addColorStop(0.0, '#303030');
      bGrad.addColorStop(0.45, '#e8e8e8');
      bGrad.addColorStop(1.0, '#282828');
      bctx.fillStyle = bGrad;
      bctx.fillRect(0, y, w, sh);
    }

    // 两侧导槽与底部锁杠
    ctx.fillStyle = '#5e666e';
    ctx.fillRect(0, 0, 14, h);
    ctx.fillRect(w - 14, 0, 14, h);
    ctx.fillRect(0, h - 22, w, 22);
    ctx.fillStyle = '#474d54';
    ctx.fillRect(w * 0.5 - 12, h - 40, 24, 18);

    // 金属拉丝微纹
    fillGrainOverlay(ctx, w, h, 128, 571, function (d, idx, x, y, sz, rn) {
      var n = Math.floor((rn() - 0.5) * 28);
      d[idx] = clampByte(140 + n);
      d[idx + 1] = clampByte(145 + n);
      d[idx + 2] = clampByte(150 + n);
      d[idx + 3] = 24;
    });

    // 底部街尘风化
    var dust = ctx.createLinearGradient(0, h * 0.80, 0, h);
    dust.addColorStop(0, 'rgba(90, 82, 70, 0)');
    dust.addColorStop(1, 'rgba(90, 82, 70, 0.24)');
    ctx.fillStyle = dust;
    ctx.fillRect(0, h * 0.80, w, h * 0.20);

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 蓝/红彩钢铁皮波纹屋面（512x512 color/bump/roughness，浅灰蓝钢底色兼容不着色与红蓝着色）
  function buildCorrugatedMetalPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');

    ctx.fillStyle = '#c4d0dc';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#a8a8a8';
    rctx.fillRect(0, 0, w, h);

    var ribs = 16;
    var rw = w / ribs;
    for (var i = 0; i < ribs; i++) {
      var x = i * rw;
      var grad = ctx.createLinearGradient(x, 0, x + rw, 0);
      grad.addColorStop(0.0, '#96a5b5');
      grad.addColorStop(0.25, '#bccad8');
      grad.addColorStop(0.5, '#e8f0f8');
      grad.addColorStop(0.75, '#bccad8');
      grad.addColorStop(1.0, '#8d9cad');
      ctx.fillStyle = grad;
      ctx.fillRect(x, 0, rw, h);

      var bGrad = bctx.createLinearGradient(x, 0, x + rw, 0);
      bGrad.addColorStop(0.0, '#2a2a2a');
      bGrad.addColorStop(0.5, '#f0f0f0');
      bGrad.addColorStop(1.0, '#2a2a2a');
      bctx.fillStyle = bGrad;
      bctx.fillRect(x, 0, rw, h);

      var rGrad = rctx.createLinearGradient(x, 0, x + rw, 0);
      rGrad.addColorStop(0.0, '#d2d2d2');
      rGrad.addColorStop(0.5, '#929292');
      rGrad.addColorStop(1.0, '#d2d2d2');
      rctx.fillStyle = rGrad;
      rctx.fillRect(x, 0, rw, h);
    }

    // 横向搭接缝与铆钉
    ctx.fillStyle = 'rgba(40, 50, 62, 0.35)';
    ctx.fillRect(0, h * 0.5 - 2, w, 4);
    ctx.fillStyle = '#eef4fa';
    for (var i2 = 0; i2 < ribs; i2++) {
      ctx.beginPath();
      ctx.arc(i2 * rw + rw * 0.5, h * 0.5 - 6, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 512x512 无缝地面微颗粒质感（中性浅暖灰 225-250 保持 vertexColors 地形原色，消除塑料感）
  function buildTerrainMicroPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');

    var imgC = ctx.createImageData(w, h);
    var imgB = bctx.createImageData(w, h);
    var imgR = rctx.createImageData(w, h);
    var dc = imgC.data;
    var db = imgB.data;
    var dr = imgR.data;

    var twoPi = Math.PI * 2;
    // 基于确定性坐标哈希的无缝周期噪点
    function hash2(ix, iy) {
      var n = Math.imul((ix & 511) * 374761393 + (iy & 511) * 668265263, 1274126177);
      n = (n ^ (n >>> 13)) >>> 0;
      return (n & 0xffff) / 65535;
    }

    for (var y = 0; y < h; y++) {
      var v = (y / h) * twoPi;
      for (var x = 0; x < w; x++) {
        var u = (x / w) * twoPi;
        // 周期宏观起伏 + 高频颗粒
        var wave =
          0.45 * Math.sin(u * 3 + v * 2) +
          0.35 * Math.cos(u * 7 - v * 5 + 0.8) +
          0.20 * Math.sin(u * 13 + v * 11 - 1.1);
        var grain = hash2(x, y) - 0.5;
        var coarse = hash2(x >> 2, y >> 2) - 0.5;

        // 严格限定颜色均值在 238 左右，范围 [225, 250]
        var cVal = clampByte(Math.round(238 + wave * 6 + coarse * 8 + grain * 10));
        if (cVal < 225) cVal = 225;
        if (cVal > 250) cVal = 250;

        var idx = (y * w + x) * 4;
        dc[idx] = cVal;
        dc[idx + 1] = cVal;
        dc[idx + 2] = clampByte(cVal - 2);
        dc[idx + 3] = 255;

        var bVal = clampByte(Math.round(128 + wave * 18 + coarse * 18 + grain * 26));
        db[idx] = bVal;
        db[idx + 1] = bVal;
        db[idx + 2] = bVal;
        db[idx + 3] = 255;

        var rVal = clampByte(Math.round(238 + wave * 8 + grain * 18));
        if (rVal < 222) rVal = 222;
        dr[idx] = rVal;
        dr[idx + 1] = rVal;
        dr[idx + 2] = rVal;
        dr[idx + 3] = 255;
      }
    }

    ctx.putImageData(imgC, 0, 0);
    bctx.putImageData(imgB, 0, 0);
    rctx.putImageData(imgR, 0, 0);

    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 现代政务与文化中心石材幕墙窗格（1024x1024 color + 512x512 bump/roughness/emissive）
  function buildCivicWindowBayPair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var cEmissive = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(581);

    ctx.fillStyle = '#dad6cc';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#c8c8c8';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#dcdcdc';
    rctx.fillRect(0, 0, bw, bh);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, bw, bh);

    // 干挂石材接缝
    ctx.strokeStyle = 'rgba(130, 126, 118, 0.35)';
    ctx.lineWidth = 2;
    for (var gx = 0; gx <= w; gx += 128) {
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
    }

    var floors = 4;
    var cols = 4;
    var fh = h / floors;
    var cw = w / cols;
    for (var f = 0; f < floors; f++) {
      var fy = f * fh;
      ctx.fillStyle = '#c8c3b8';
      ctx.fillRect(0, fy, w, 28);
      ctx.fillStyle = '#efeae0';
      ctx.fillRect(0, fy + 28, w, 8);
      bctx.fillStyle = '#ececec';
      bctx.fillRect(0, fy * 0.5, bw, 18);

      for (var c = 0; c < cols; c++) {
        var cx = c * cw;
        var wx = cx + 22;
        var wy = fy + 50;
        var ww = cw - 44;
        var wh = fh - 74;

        // 深古铜铝合金窗框
        ctx.fillStyle = '#474c52';
        ctx.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);
        var gGrad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
        gGrad.addColorStop(0, '#365066');
        gGrad.addColorStop(1, '#1e3140');
        ctx.fillStyle = gGrad;
        ctx.fillRect(wx, wy, ww, wh);

        // 竖向窗挺与水平百叶
        ctx.fillStyle = '#6f7780';
        ctx.fillRect(wx + ww * 0.5 - 3, wy, 6, wh);
        ctx.fillStyle = 'rgba(200, 215, 228, 0.16)';
        ctx.fillRect(wx, wy + wh * 0.25, ww, 4);

        bctx.fillStyle = '#424242';
        bctx.fillRect(wx * 0.5, wy * 0.5, ww * 0.5, wh * 0.5);
        rctx.fillStyle = '#a4a4a4';
        rctx.fillRect(wx * 0.5, wy * 0.5, ww * 0.5, wh * 0.5);

        if (rand() < 0.56) {
          ectx.fillStyle = rand() < 0.6 ? '#ffe09e' : '#e2f2ff';
          ectx.fillRect((wx + 5) * 0.5, (wy + 5) * 0.5, (ww - 10) * 0.5, (wh - 10) * 0.5);
        }
      }
    }

    return { color: cColor, bump: cBump, roughness: cRough, emissive: cEmissive };
  }

  // 华侨医院现代化病房/门诊立面（1024x1024 color + 512x512 bump/roughness/emissive）
  function buildHospitalFacadePair() {
    var w = 1024, h = 1024;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var cEmissive = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(584);

    ctx.fillStyle = '#ebeef1';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#c4c4c4';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#dcdcdc';
    rctx.fillRect(0, 0, bw, bh);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, bw, bh);

    var floors = 4;
    var cols = 4;
    var fh = h / floors;
    var cw = w / cols;

    for (var f = 0; f < floors; f++) {
      var fy = f * fh;
      // 淡青蓝医疗层间色带
      ctx.fillStyle = '#8fa4b8';
      ctx.fillRect(0, fy, w, 34);
      ctx.fillStyle = '#d4dce3';
      ctx.fillRect(0, fy + 34, w, 8);
      bctx.fillStyle = '#e6e6e6';
      bctx.fillRect(0, fy * 0.5, bw, 20);

      for (var c = 0; c < cols; c++) {
        var cx = c * cw;
        var wx = cx + 20;
        var wy = fy + 54;
        var ww = cw - 40;
        var wh = fh - 78;

        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);
        var grad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, '#3a627a');
        grad.addColorStop(1, '#264457');
        ctx.fillStyle = grad;
        ctx.fillRect(wx, wy, ww, wh);
        ctx.fillStyle = '#d4dee6';
        ctx.fillRect(wx + ww * 0.5 - 3, wy, 6, wh);
        ctx.fillRect(wx, wy + wh * 0.36, ww, 4);

        bctx.fillStyle = '#484848';
        bctx.fillRect(wx * 0.5, wy * 0.5, ww * 0.5, wh * 0.5);
        rctx.fillStyle = '#a0a0a0';
        rctx.fillRect(wx * 0.5, wy * 0.5, ww * 0.5, wh * 0.5);

        if (rand() < 0.70) {
          ectx.fillStyle = rand() < 0.75 ? '#e4f4ff' : '#fff0c8';
          ectx.fillRect((wx + 5) * 0.5, (wy + 5) * 0.5, (ww - 10) * 0.5, (wh - 10) * 0.5);
        }
      }
    }

    return { color: cColor, bump: cBump, roughness: cRough, emissive: cEmissive };
  }

  // 升级版校园教学楼立面（1024x1024 color + 512x512 bump/roughness/emissive）
  function buildCampusFacadePair(v2) {
    var w = v2 ? 1024 : 512;
    var h = v2 ? 1024 : 512;
    var bw = 512, bh = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(bw, bh);
    var cRough = makeCanvas(bw, bh);
    var cEmissive = makeCanvas(bw, bh);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(v2 ? 592 : 588);

    ctx.fillStyle = '#f2ede4';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#c4c4c4';
    bctx.fillRect(0, 0, bw, bh);
    rctx.fillStyle = '#dcdcdc';
    rctx.fillRect(0, 0, bw, bh);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, bw, bh);

    var floors = 4;
    var cols = 4;
    var fh = h / floors;
    var cw = w / cols;
    var sc = w / 512;

    for (var f = 0; f < floors; f++) {
      var fy = f * fh;
      // 橙砖红水平外廊腰带
      ctx.fillStyle = '#cf6d44';
      ctx.fillRect(0, fy, w, 24 * sc);
      ctx.fillStyle = '#e5ded2';
      ctx.fillRect(0, fy + 24 * sc, w, 6 * sc);
      if (v2) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
        ctx.fillRect(0, fy + 30 * sc, w, 6 * sc);
      }
      bctx.fillStyle = '#e8e8e8';
      bctx.fillRect(0, fy / sc, bw, 24);

      for (var c = 0; c < cols; c++) {
        var cx = c * cw;
        var wx = cx + 12 * sc;
        var wy = fy + 36 * sc;
        var ww = cw - 24 * sc;
        var wh = fh - 50 * sc;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(wx - 4 * sc, wy - 4 * sc, ww + 8 * sc, wh + 8 * sc);
        var grad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, '#365a73');
        grad.addColorStop(1, '#253f52');
        ctx.fillStyle = grad;
        ctx.fillRect(wx, wy, ww, wh);
        ctx.fillStyle = '#d4dde6';
        ctx.fillRect(wx + ww * 0.5 - 2 * sc, wy, 4 * sc, wh);
        if (v2) {
          ctx.fillRect(wx, wy + wh * 0.34, ww, 3 * sc);
          ctx.fillStyle = '#b4c2ce';
          ctx.fillRect(wx + ww * 0.25 - 1.5 * sc, wy, 3 * sc, wh);
          ctx.fillRect(wx + ww * 0.75 - 1.5 * sc, wy, 3 * sc, wh);
        }

        bctx.fillStyle = '#484848';
        bctx.fillRect(wx / sc, wy / sc, ww / sc, wh / sc);
        rctx.fillStyle = '#a8a8a8';
        rctx.fillRect(wx / sc, wy / sc, ww / sc, wh / sc);

        if (rand() < 0.48) {
          ectx.fillStyle = '#e4f2ff';
          ectx.fillRect((wx + 3 * sc) / sc, (wy + 3 * sc) / sc, (ww - 6 * sc) / sc, (wh - 6 * sc) / sc);
        }
      }
    }
    return { color: cColor, bump: cBump, roughness: cRough, emissive: cEmissive };
  }

  function buildModernFacadePair(variant) {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var cEmissive = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(variant === 'warm' ? 501 : 502);

    var baseColor = variant === 'warm' ? '#dfd2be' : '#cfd5dc';
    var bandColor = variant === 'warm' ? '#c8b498' : '#b2bcc6';
    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#c0c0c0';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#dedede';
    rctx.fillRect(0, 0, w, h);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, w, h);

    fillGrainOverlay(ctx, w, h, 128, variant === 'warm' ? 505 : 506, function (d, idx, x, y, sz, rn) {
      var n = Math.floor((rn() - 0.5) * 32);
      d[idx] = clampByte(190 + n);
      d[idx + 1] = clampByte(188 + n);
      d[idx + 2] = clampByte(184 + n);
      d[idx + 3] = 24;
    });

    var floors = 4;
    var cols = 4;
    var fh = h / floors;
    var cw = w / cols;

    for (var f = 0; f < floors; f++) {
      var fy = f * fh;
      ctx.fillStyle = bandColor;
      ctx.fillRect(0, fy, w, 10);
      bctx.fillStyle = '#e4e4e4';
      bctx.fillRect(0, fy, w, 10);

      for (var c = 0; c < cols; c++) {
        var cx = c * cw;
        var wx = cx + 18;
        var wy = fy + 24;
        var ww = cw - 36;
        var wh = fh - 44;

        ctx.fillStyle = '#5f6873';
        ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
        var grad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, '#3a556a');
        grad.addColorStop(1, '#263a49');
        ctx.fillStyle = grad;
        ctx.fillRect(wx, wy, ww, wh);
        ctx.fillStyle = '#8b95a1';
        ctx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);

        bctx.fillStyle = '#484848';
        bctx.fillRect(wx, wy, ww, wh);
        rctx.fillStyle = '#a4a4a4';
        rctx.fillRect(wx, wy, ww, wh);

        if (rand() < 0.58) {
          ectx.fillStyle = rand() < 0.72 ? '#ffd27a' : '#dceeff';
          ectx.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);
        }
      }
    }
    return { color: cColor, bump: cBump, roughness: cRough, emissive: cEmissive };
  }

  function buildGlassCurtainPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cEmissive = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(601);

    var grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#305a78');
    grad.addColorStop(0.5, '#24455d');
    grad.addColorStop(1, '#1b3549');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    bctx.fillStyle = '#606060';
    bctx.fillRect(0, 0, w, h);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, w, h);

    var rows = 8, cols = 8;
    var rw = w / cols, rh = h / rows;
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var x = c * rw, y = r * rh;
        var tint = (rand() - 0.5) * 18;
        ctx.fillStyle = 'rgba(' + Math.floor(70 + tint) + ',' + Math.floor(135 + tint) + ',' + Math.floor(175 + tint) + ', 0.25)';
        ctx.fillRect(x + 3, y + 3, rw - 6, rh - 6);
        if (rand() < 0.45) {
          ectx.fillStyle = rand() < 0.5 ? '#ffe7aa' : '#b7e3ff';
          ectx.fillRect(x + 5, y + 5, rw - 10, rh - 10);
        }
      }
    }

    ctx.fillStyle = '#9aa8b4';
    bctx.fillStyle = '#dcdcdc';
    for (var c2 = 0; c2 <= cols; c2++) {
      ctx.fillRect(c2 * rw - 2, 0, 4, h);
      bctx.fillRect(c2 * rw - 2, 0, 4, h);
    }
    ctx.fillStyle = '#7e8c99';
    for (var r2 = 0; r2 <= rows; r2++) {
      ctx.fillRect(0, r2 * rh - 3, w, 6);
      bctx.fillRect(0, r2 * rh - 3, w, 6);
    }
    return { color: cColor, bump: cBump, emissive: cEmissive };
  }

  // ---------------------------------------------------------------------------
  // 4. 道路、水波、跑道、农田与木材
  // ---------------------------------------------------------------------------

  function buildAsphaltPair(withLanes) {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');

    ctx.fillStyle = '#3d434c';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#dcdcdc';
    rctx.fillRect(0, 0, w, h);

    fillGrainOverlay(ctx, w, h, 128, 701, function (d, idx, x, y, sz, rn) {
      var v = Math.floor(46 + rn() * 28);
      d[idx] = v;
      d[idx + 1] = v + 3;
      d[idx + 2] = v + 7;
      d[idx + 3] = 200;
    });
    fillGrainOverlay(bctx, w, h, 128, 702, function (d, idx, x, y, sz, rn) {
      var bv = Math.floor(95 + rn() * 70);
      d[idx] = bv;
      d[idx + 1] = bv;
      d[idx + 2] = bv;
      d[idx + 3] = 200;
    });
    fillGrainOverlay(rctx, w, h, 128, 703, function (d, idx, x, y, sz, rn) {
      var rv = Math.floor(206 + rn() * 44);
      d[idx] = rv;
      d[idx + 1] = rv;
      d[idx + 2] = rv;
      d[idx + 3] = 255;
    });

    if (withLanes) {
      ctx.fillStyle = 'rgba(235, 238, 240, 0.85)';
      ctx.fillRect(14, 0, 8, h);
      ctx.fillRect(w - 22, 0, 8, h);
      ctx.fillStyle = 'rgba(240, 195, 70, 0.9)';
      for (var y2 = 16; y2 < h; y2 += 96) {
        ctx.fillRect(w * 0.5 - 4, y2, 8, 52);
      }
    }
    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // 无缝周期水波法线贴图 (LinearEncoding)
  function buildWaterNormal() {
    var w = 256, h = 256;
    var canvas = makeCanvas(w, h);
    var ctx = canvas.getContext('2d');
    var img = ctx.createImageData(w, h);
    var data = img.data;
    var twoPi = Math.PI * 2;

    for (var y = 0; y < h; y++) {
      var v = (y / h) * twoPi;
      for (var x = 0; x < w; x++) {
        var u = (x / w) * twoPi;
        var dx =
          0.14 * Math.cos(u * 2 + v * 1) +
          0.10 * Math.cos(u * 3 - v * 2 + 1.1) +
          0.07 * Math.cos(u * 5 + v * 4 - 0.7);
        var dy =
          0.14 * Math.sin(v * 2 - u * 1 + 0.5) +
          0.10 * Math.sin(v * 4 + u * 2 - 0.8) +
          0.07 * Math.sin(v * 6 - u * 3 + 1.4);

        var nz = 1.0;
        var inv = 1.0 / Math.hypot(dx, dy, nz);
        var nx = -dx * inv;
        var ny = -dy * inv;
        var idx = (y * w + x) * 4;
        data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        data[idx + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  function buildTrackRedPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var rctx = cRough.getContext('2d');

    ctx.fillStyle = '#b5493a';
    ctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#dcdcdc';
    rctx.fillRect(0, 0, w, h);

    fillGrainOverlay(ctx, w, h, 128, 901, function (d, idx, x, y, sz, rn) {
      var n = Math.floor((rn() - 0.5) * 26);
      d[idx] = clampByte(181 + n);
      d[idx + 1] = clampByte(73 + n);
      d[idx + 2] = clampByte(58 + n);
      d[idx + 3] = 190;
    });

    ctx.fillStyle = 'rgba(248, 248, 248, 0.92)';
    var lanes = 6;
    for (var l = 0; l <= lanes; l++) {
      var lx = Math.round((l / lanes) * (w - 8)) + 2;
      ctx.fillRect(lx, 0, 5, h);
    }
    return { color: cColor, roughness: cRough };
  }

  function buildFarmland() {
    var w = 512, h = 512;
    var canvas = makeCanvas(w, h);
    var ctx = canvas.getContext('2d');
    var rand = mulberry32(1001);

    ctx.fillStyle = '#5f7b46';
    ctx.fillRect(0, 0, w, h);

    var greens = ['#5b7d43', '#6b8e4e', '#4d6f3c', '#7c9452', '#526e45'];
    var grid = 4;
    var cell = w / grid;
    for (var r = 0; r < grid; r++) {
      for (var c = 0; c < grid; c++) {
        var x = c * cell;
        var y = r * cell;
        ctx.fillStyle = greens[Math.floor(rand() * greens.length)];
        ctx.fillRect(x + 4, y + 4, cell - 8, cell - 8);
        ctx.strokeStyle = '#7b7454';
        ctx.lineWidth = 5;
        ctx.strokeRect(x + 2, y + 2, cell - 4, cell - 4);
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 2;
        for (var k = 14; k < cell - 10; k += 12) {
          ctx.beginPath();
          if ((r + c) % 2 === 0) {
            ctx.moveTo(x + 8, y + k);
            ctx.lineTo(x + cell - 8, y + k);
          } else {
            ctx.moveTo(x + k, y + 8);
            ctx.lineTo(x + k, y + cell - 8);
          }
          ctx.stroke();
        }
      }
    }
    return canvas;
  }

  function buildWoodDarkPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var cRough = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rctx = cRough.getContext('2d');
    var rand = mulberry32(1301);

    ctx.fillStyle = '#4e2c1b';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, w, h);
    rctx.fillStyle = '#c4c4c4';
    rctx.fillRect(0, 0, w, h);

    for (var y = 0; y < h; y += 3) {
      var d = Math.floor((rand() - 0.5) * 20);
      ctx.fillStyle = 'rgb(' + (78 + d) + ',' + (44 + Math.floor(d * 0.6)) + ',' + (27 + Math.floor(d * 0.4)) + ')';
      ctx.fillRect(0, y, w, 3);
      var bv = Math.floor(118 + d);
      bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
      bctx.fillRect(0, y, w, 3);
      var rv = Math.floor(190 + (rand() - 0.5) * 26);
      rctx.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
      rctx.fillRect(0, y, w, 3);
    }
    return { color: cColor, bump: cBump, roughness: cRough };
  }

  // ---------------------------------------------------------------------------
  // 惰性初始化纹理图集，确保在调用 getTexture 时 THREE 已就绪
  // ---------------------------------------------------------------------------
  var baseCanvasStore = null;
  function ensureBaseCanvases() {
    if (baseCanvasStore) return baseCanvasStore;

    var greyTile = buildGreyTilePair();
    var whitePlaster = buildWhitePlasterPair();
    var sanhetuWall = buildSanhetuWallPair();
    var greyBrick = buildBrickPair(false);
    var redBrick = buildBrickPair(true);
    var qianci = buildQianciTrimPair();
    var floralTile = buildFloralCementTilePair();
    var hexBrick = buildHexRedBrickPair();
    var dripGreen = buildGlazedDripPair('green');
    var dripGold = buildGlazedDripPair('gold');
    var latticeWood = buildLatticeWoodDoorPair();
    var shutter = buildRollingShutterPair();
    var corrMetal = buildCorrugatedMetalPair();
    var terrainMicro = buildTerrainMicroPair();
    var graniteBlock = buildGraniteBlockPair();
    var stoneRelief = buildStoneReliefPanelPair();

    var qilou = buildQilouFacadePair();
    var qilouArch = buildQilouArchFacadePair();
    var chaoshanPureWarm = buildChaoshanTileWallPair('warm', false);
    var chaoshanPureCool = buildChaoshanTileWallPair('cool', false);
    var chaoshanWinWarm = buildChaoshanTileWallPair('warm', true);
    var chaoshanWinCool = buildChaoshanTileWallPair('cool', true);

    var campus = buildCampusFacadePair(false);
    var campusV2 = buildCampusFacadePair(true);
    var civicBay = buildCivicWindowBayPair();
    var hospital = buildHospitalFacadePair();
    var modWarm = buildModernFacadePair('warm');
    var modGrey = buildModernFacadePair('grey');
    var glass = buildGlassCurtainPair();

    var asphalt = buildAsphaltPair(false);
    var asphaltLaned = buildAsphaltPair(true);
    var stone = buildStonePavingPair();
    var oldAlley = buildOldAlleyStonePair();
    var parkPaving = buildParkPavingPair();
    var emb = buildEmbankmentStonePair();
    var granite = buildGranitePair();
    var woodDark = buildWoodDarkPair();
    var trackRed = buildTrackRedPair();

    baseCanvasStore = {
      // 传统老城墙瓦与构件
      grey_tile:               { canvas: greyTile.color, isColor: true },
      grey_tile_bump:          { canvas: greyTile.bump, isColor: false },
      grey_tile_roughness:     { canvas: greyTile.roughness, isColor: false },
      white_plaster:           { canvas: whitePlaster.color, isColor: true },
      white_plaster_bump:      { canvas: whitePlaster.bump, isColor: false },
      white_plaster_roughness: { canvas: whitePlaster.roughness, isColor: false },
      sanhetu_wall:            { canvas: sanhetuWall.color, isColor: true },
      sanhetu_wall_bump:       { canvas: sanhetuWall.bump, isColor: false },
      sanhetu_wall_roughness:  { canvas: sanhetuWall.roughness, isColor: false },
      grey_brick:              { canvas: greyBrick.color, isColor: true },
      grey_brick_bump:         { canvas: greyBrick.bump, isColor: false },
      grey_brick_roughness:    { canvas: greyBrick.roughness, isColor: false },
      red_brick:               { canvas: redBrick.color, isColor: true },
      red_brick_bump:          { canvas: redBrick.bump, isColor: false },
      red_brick_roughness:     { canvas: redBrick.roughness, isColor: false },
      qianci_trim:             { canvas: qianci.color, isColor: true },
      qianci_trim_bump:        { canvas: qianci.bump, isColor: false },
      qianci_trim_roughness:   { canvas: qianci.roughness, isColor: false },

      // 冻结新增特色纹理
      floral_cement_tile:           { canvas: floralTile.color, isColor: true },
      floral_cement_tile_bump:      { canvas: floralTile.bump, isColor: false },
      floral_cement_tile_roughness: { canvas: floralTile.roughness, isColor: false },
      hex_red_brick:                { canvas: hexBrick.color, isColor: true },
      hex_red_brick_bump:           { canvas: hexBrick.bump, isColor: false },
      hex_red_brick_roughness:      { canvas: hexBrick.roughness, isColor: false },
      glazed_drip_green:            { canvas: dripGreen.color, isColor: true },
      glazed_drip_green_bump:       { canvas: dripGreen.bump, isColor: false },
      glazed_drip_green_roughness:  { canvas: dripGreen.roughness, isColor: false },
      glazed_drip_gold:             { canvas: dripGold.color, isColor: true },
      glazed_drip_gold_bump:        { canvas: dripGold.bump, isColor: false },
      glazed_drip_gold_roughness:   { canvas: dripGold.roughness, isColor: false },
      lattice_wood_door:            { canvas: latticeWood.color, isColor: true },
      lattice_wood_door_bump:       { canvas: latticeWood.bump, isColor: false },
      lattice_wood_door_roughness:  { canvas: latticeWood.roughness, isColor: false },
      rolling_shutter:              { canvas: shutter.color, isColor: true },
      rolling_shutter_bump:         { canvas: shutter.bump, isColor: false },
      rolling_shutter_roughness:    { canvas: shutter.roughness, isColor: false },
      corrugated_metal:             { canvas: corrMetal.color, isColor: true },
      corrugated_metal_bump:        { canvas: corrMetal.bump, isColor: false },
      corrugated_metal_roughness:   { canvas: corrMetal.roughness, isColor: false },
      terrain_micro:                { canvas: terrainMicro.color, isColor: true },
      terrain_micro_bump:           { canvas: terrainMicro.bump, isColor: false },
      terrain_micro_roughness:      { canvas: terrainMicro.roughness, isColor: false },
      granite_block:                { canvas: graniteBlock.color, isColor: true },
      granite_block_bump:           { canvas: graniteBlock.bump, isColor: false },
      granite_block_roughness:      { canvas: graniteBlock.roughness, isColor: false },
      stone_relief_panel:           { canvas: stoneRelief.color, isColor: true },
      stone_relief_panel_bump:      { canvas: stoneRelief.bump, isColor: false },
      stone_relief_panel_roughness: { canvas: stoneRelief.roughness, isColor: false },

      // 骑楼立面
      qilou_facade:               { canvas: qilou.color, isColor: true },
      qilou_facade_bump:          { canvas: qilou.bump, isColor: false },
      qilou_facade_roughness:     { canvas: qilou.roughness, isColor: false },
      qilou_facade_emissive:      { canvas: qilou.emissive, isColor: true },
      qilou_emissive:             { canvas: qilou.emissive, isColor: true },
      qilou_arch_facade:          { canvas: qilouArch.color, isColor: true },
      qilou_arch_facade_bump:     { canvas: qilouArch.bump, isColor: false },
      qilou_arch_facade_roughness:{ canvas: qilouArch.roughness, isColor: false },
      qilou_arch_facade_emissive: { canvas: qilouArch.emissive, isColor: true },

      // 潮汕自建房双轨贴图（无窗纯净条砖 vs 外围绘窗亮灯版）
      chaoshan_tile_wall:                { canvas: chaoshanPureWarm.color, isColor: true },
      chaoshan_tile_wall_bump:           { canvas: chaoshanPureWarm.bump, isColor: false },
      chaoshan_tile_wall_roughness:      { canvas: chaoshanPureWarm.roughness, isColor: false },
      chaoshan_tile_wall_warm:           { canvas: chaoshanPureWarm.color, isColor: true },
      chaoshan_tile_wall_warm_bump:      { canvas: chaoshanPureWarm.bump, isColor: false },
      chaoshan_tile_wall_warm_roughness: { canvas: chaoshanPureWarm.roughness, isColor: false },
      chaoshan_tile_wall_cool:           { canvas: chaoshanPureCool.color, isColor: true },
      chaoshan_tile_wall_cool_bump:      { canvas: chaoshanPureCool.bump, isColor: false },
      chaoshan_tile_wall_cool_roughness: { canvas: chaoshanPureCool.roughness, isColor: false },

      chaoshan_tile_wall_windowed_warm:           { canvas: chaoshanWinWarm.color, isColor: true },
      chaoshan_tile_wall_windowed_warm_bump:      { canvas: chaoshanWinWarm.bump, isColor: false },
      chaoshan_tile_wall_windowed_warm_roughness: { canvas: chaoshanWinWarm.roughness, isColor: false },
      chaoshan_tile_wall_windowed_warm_emissive:  { canvas: chaoshanWinWarm.emissive, isColor: true },
      chaoshan_tile_wall_windowed_cool:           { canvas: chaoshanWinCool.color, isColor: true },
      chaoshan_tile_wall_windowed_cool_bump:      { canvas: chaoshanWinCool.bump, isColor: false },
      chaoshan_tile_wall_windowed_cool_roughness: { canvas: chaoshanWinCool.roughness, isColor: false },
      chaoshan_tile_wall_windowed_cool_emissive:  { canvas: chaoshanWinCool.emissive, isColor: true },

      // 现代公建、校院与医院立面
      campus_facade:                { canvas: campus.color, isColor: true },
      campus_facade_bump:           { canvas: campus.bump, isColor: false },
      campus_facade_roughness:      { canvas: campus.roughness, isColor: false },
      campus_facade_emissive:       { canvas: campus.emissive, isColor: true },
      campus_facade_v2:             { canvas: campusV2.color, isColor: true },
      campus_facade_v2_bump:        { canvas: campusV2.bump, isColor: false },
      campus_facade_v2_roughness:   { canvas: campusV2.roughness, isColor: false },
      campus_facade_v2_emissive:    { canvas: campusV2.emissive, isColor: true },
      civic_window_bay:             { canvas: civicBay.color, isColor: true },
      civic_window_bay_bump:        { canvas: civicBay.bump, isColor: false },
      civic_window_bay_roughness:   { canvas: civicBay.roughness, isColor: false },
      civic_window_bay_emissive:    { canvas: civicBay.emissive, isColor: true },
      hospital_facade:              { canvas: hospital.color, isColor: true },
      hospital_facade_bump:         { canvas: hospital.bump, isColor: false },
      hospital_facade_roughness:    { canvas: hospital.roughness, isColor: false },
      hospital_facade_emissive:     { canvas: hospital.emissive, isColor: true },
      modern_facade_warm:           { canvas: modWarm.color, isColor: true },
      modern_facade_warm_bump:      { canvas: modWarm.bump, isColor: false },
      modern_facade_warm_roughness: { canvas: modWarm.roughness, isColor: false },
      modern_facade_warm_emissive:  { canvas: modWarm.emissive, isColor: true },
      modern_facade_grey:           { canvas: modGrey.color, isColor: true },
      modern_facade_grey_bump:      { canvas: modGrey.bump, isColor: false },
      modern_facade_grey_roughness: { canvas: modGrey.roughness, isColor: false },
      modern_facade_grey_emissive:  { canvas: modGrey.emissive, isColor: true },
      glass_curtain:                { canvas: glass.color, isColor: true },
      glass_curtain_bump:           { canvas: glass.bump, isColor: false },
      glass_curtain_emissive:       { canvas: glass.emissive, isColor: true },

      // 道路、铺装、水系、运动场与石木基础材质
      asphalt:                      { canvas: asphalt.color, isColor: true },
      asphalt_bump:                 { canvas: asphalt.bump, isColor: false },
      asphalt_roughness:            { canvas: asphalt.roughness, isColor: false },
      asphalt_laned:                { canvas: asphaltLaned.color, isColor: true },
      asphalt_laned_bump:           { canvas: asphalt.bump, isColor: false },
      asphalt_laned_roughness:      { canvas: asphalt.roughness, isColor: false },
      stone_paving:                 { canvas: stone.color, isColor: true },
      stone_paving_bump:            { canvas: stone.bump, isColor: false },
      stone_paving_roughness:       { canvas: stone.roughness, isColor: false },
      old_alley_stone:              { canvas: oldAlley.color, isColor: true },
      old_alley_stone_bump:         { canvas: oldAlley.bump, isColor: false },
      old_alley_stone_roughness:    { canvas: oldAlley.roughness, isColor: false },
      paving_old_alley:             { canvas: oldAlley.color, isColor: true },
      paving_old_alley_bump:        { canvas: oldAlley.bump, isColor: false },
      paving_old_alley_roughness:   { canvas: oldAlley.roughness, isColor: false },
      park_paving:                  { canvas: parkPaving.color, isColor: true },
      park_paving_bump:             { canvas: parkPaving.bump, isColor: false },
      park_paving_roughness:        { canvas: parkPaving.roughness, isColor: false },
      water_normal:                 { canvas: buildWaterNormal(), isColor: false },
      track_red:                    { canvas: trackRed.color, isColor: true },
      track_red_roughness:          { canvas: trackRed.roughness, isColor: false },
      farmland:                     { canvas: buildFarmland(), isColor: true },
      embankment_stone:             { canvas: emb.color, isColor: true },
      embankment_stone_bump:        { canvas: emb.bump, isColor: false },
      embankment_stone_roughness:   { canvas: emb.roughness, isColor: false },
      granite:                      { canvas: granite.color, isColor: true },
      granite_bump:                 { canvas: granite.bump, isColor: false },
      granite_roughness:            { canvas: granite.roughness, isColor: false },
      wood_dark:                    { canvas: woodDark.color, isColor: true },
      wood_dark_bump:               { canvas: woodDark.bump, isColor: false },
      wood_dark_roughness:          { canvas: woodDark.roughness, isColor: false }
    };
    return baseCanvasStore;
  }

  /**
   * 查询纹理 key 是否已注册
   */
  function hasTexture(key) {
    if (!key) return false;
    var store = ensureBaseCanvases();
    return Object.prototype.hasOwnProperty.call(store, key);
  }

  /**
   * 获取带缓存的 CanvasTexture（同一画布支持不同 repeatX/repeatY 变体）
   */
  function getTexture(key, opts) {
    var options = opts || {};
    var rx = options.repeatX || 1;
    var ry = options.repeatY || 1;
    var clampEdge = !!options.clamp;
    var cacheKey = key + '|' + rx + '|' + ry + '|' + (clampEdge ? 1 : 0);

    if (textureCache.has(cacheKey)) {
      return textureCache.get(cacheKey);
    }

    var store = ensureBaseCanvases();
    var entry = store[key];
    if (!entry) {
      throw new Error('MianhuApp.Textures: Unknown texture key "' + key + '"');
    }

    var tex = makeCanvasTexture(entry.canvas, entry.isColor, rx, ry, clampEdge);
    textureCache.set(cacheKey, tex);
    return tex;
  }

  /**
   * 获取缓存的 MeshStandardMaterial（默认 vertexColors: false 兼容 InstancedMesh.setColorAt）
   */
  function getMaterial(key, opts) {
    var THREE = global.THREE;
    var options = opts || {};
    var rx = options.repeatX || 1;
    var ry = options.repeatY || 1;
    var clampEdge = !!options.clamp;
    var colorHex = options.color != null ? options.color : null;
    var vc = options.vertexColors === true;
    var roughness = options.roughness != null ? options.roughness : 0.85;
    var metalness = options.metalness != null ? options.metalness : 0.04;
    var bumpScale = options.bumpScale != null ? options.bumpScale : 0.14;
    var side = options.side != null ? options.side : THREE.FrontSide;
    var polyOff = !!options.polygonOffset;
    var polyFactor = polyOff ? (options.polygonOffsetFactor != null ? options.polygonOffsetFactor : -1) : 0;
    var polyUnits = polyOff ? (options.polygonOffsetUnits != null ? options.polygonOffsetUnits : -1) : 0;
    var emissiveInt = options.emissiveIntensity != null ? options.emissiveIntensity : 0.0;

    var cacheKey = [
      key,
      rx,
      ry,
      clampEdge ? 1 : 0,
      colorHex != null ? colorHex : '',
      vc ? 1 : 0,
      roughness,
      metalness,
      bumpScale,
      side,
      polyOff ? 1 : 0,
      polyFactor,
      polyUnits,
      emissiveInt
    ].join('|');

    if (!options.unique && materialCache.has(cacheKey)) {
      return materialCache.get(cacheKey);
    }

    var matOpts = {
      map: getTexture(key, { repeatX: rx, repeatY: ry, clamp: clampEdge }),
      roughness: roughness,
      metalness: metalness,
      vertexColors: vc,
      side: side
    };

    if (colorHex != null) {
      matOpts.color = colorHex;
    }

    var store = ensureBaseCanvases();
    if (store[key + '_bump']) {
      matOpts.bumpMap = getTexture(key + '_bump', { repeatX: rx, repeatY: ry, clamp: clampEdge });
      matOpts.bumpScale = bumpScale;
    }
    if (store[key + '_roughness']) {
      matOpts.roughnessMap = getTexture(key + '_roughness', { repeatX: rx, repeatY: ry, clamp: clampEdge });
    }
    if (store[key + '_emissive']) {
      matOpts.emissiveMap = getTexture(key + '_emissive', { repeatX: rx, repeatY: ry, clamp: clampEdge });
      matOpts.emissive = new THREE.Color(0xffdfa0);
      matOpts.emissiveIntensity = emissiveInt;
    }

    if (polyOff) {
      matOpts.polygonOffset = true;
      matOpts.polygonOffsetFactor = polyFactor;
      matOpts.polygonOffsetUnits = polyUnits;
    }

    var mat = new THREE.MeshStandardMaterial(matOpts);
    if (!options.unique) {
      materialCache.set(cacheKey, mat);
    }
    return mat;
  }

  // ---------------------------------------------------------------------------
  // 牌匾与街巷店招生成器 (sRGBEncoding，高精木石边框与立体文字描边)
  // ---------------------------------------------------------------------------
  function createPlaqueTexture(text, bg, fg, opts) {
    var options = opts || {};
    var width = options.width || 1024;
    var height = options.height || 320;
    var borderColor = options.borderColor || fg || '#f4cc58';
    var vertical = !!options.vertical;
    var fontScale = options.fontScale || 1.0;
    var surface = options.surface || 'lacquer';

    var key = [text, bg, fg, width, height, borderColor, vertical ? 1 : 0, fontScale, surface].join('|');
    if (signCache.has(key)) {
      return signCache.get(key);
    }

    var canvas = makeCanvas(width, height);
    var ctx = canvas.getContext('2d');
    var minDim = Math.min(width, height);

    ctx.fillStyle = bg || '#1d1916';
    ctx.fillRect(0, 0, width, height);

    // 底纹质感：花岗岩石刻粒纹或漆木横纹
    if (surface === 'stone') {
      fillGrainOverlay(ctx, width, height, 64, 1501, function (d, idx, x, y, sz, rn) {
        var pick = rn();
        var v = pick > 0.86 ? 90 : (pick < 0.2 ? 225 : 175);
        d[idx] = v;
        d[idx + 1] = v - 3;
        d[idx + 2] = v - 8;
        d[idx + 3] = 36;
      });
    } else {
      fillGrainOverlay(ctx, width, height, 64, 1502, function (d, idx, x, y, sz, rn) {
        var streak = Math.sin(y * 0.55) * 14 + (rn() - 0.5) * 18;
        d[idx] = clampByte(110 + streak);
        d[idx + 1] = clampByte(100 + streak);
        d[idx + 2] = clampByte(90 + streak);
        d[idx + 3] = 18;
      });
    }

    // 四周微暗斜面晕影增加牌匾立体感
    var vignette = ctx.createLinearGradient(0, 0, 0, height);
    vignette.addColorStop(0, 'rgba(255,255,255,0.08)');
    vignette.addColorStop(0.18, 'rgba(0,0,0,0)');
    vignette.addColorStop(0.82, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,0.16)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);

    if (borderColor) {
      var padOuter = Math.max(8, Math.round(minDim * 0.05));
      var padInner = Math.max(18, Math.round(minDim * 0.10));
      var lwOuter = Math.max(4, Math.round(minDim * 0.036));
      var lwInner = Math.max(2, Math.round(minDim * 0.014));

      // 外雕框阴影 + 主框
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.lineWidth = lwOuter + 2;
      ctx.strokeRect(padOuter + 2, padOuter + 2, width - padOuter * 2, height - padOuter * 2);

      ctx.strokeStyle = borderColor;
      ctx.lineWidth = lwOuter;
      ctx.strokeRect(padOuter, padOuter, width - padOuter * 2, height - padOuter * 2);
      ctx.lineWidth = lwInner;
      ctx.strokeRect(padInner, padInner, width - padInner * 2, height - padInner * 2);

      // 四角回纹角饰
      var cLen = Math.max(12, Math.round(minDim * 0.11));
      var cPts = [
        [padInner, padInner, 1, 1],
        [width - padInner, padInner, -1, 1],
        [padInner, height - padInner, 1, -1],
        [width - padInner, height - padInner, -1, -1]
      ];
      ctx.lineWidth = Math.max(2, lwInner * 1.2);
      for (var cp = 0; cp < cPts.length; cp++) {
        var px = cPts[cp][0], py = cPts[cp][1], sx = cPts[cp][2], sy = cPts[cp][3];
        ctx.beginPath();
        ctx.moveTo(px + sx * cLen, py + sy * (cLen * 0.45));
        ctx.lineTo(px + sx * (cLen * 0.45), py + sy * (cLen * 0.45));
        ctx.lineTo(px + sx * (cLen * 0.45), py + sy * cLen);
        ctx.stroke();
      }
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var fontFamily = '"STKaiti", "KaiTi", "Songti SC", "PingFang SC", "Microsoft YaHei", serif';
    var textColor = fg || '#f4cc58';

    function drawCrispText(str, x, y, fSize) {
      ctx.font = 'bold ' + fSize + 'px ' + fontFamily;
      if (surface === 'stone') {
        // 阴刻石匾高光浅底缘 + 深色字槽
        ctx.fillStyle = 'rgba(255, 252, 245, 0.35)';
        ctx.fillText(str, x + 2, y + 2);
        ctx.strokeStyle = 'rgba(20, 18, 16, 0.35)';
        ctx.lineWidth = Math.max(1.5, fSize * 0.03);
        ctx.strokeText(str, x, y);
      } else {
        // 阳刻金/白字深沉投影 + 锐利描边
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
        ctx.shadowBlur = Math.max(3, fSize * 0.06);
        ctx.shadowOffsetX = Math.max(2, fSize * 0.03);
        ctx.shadowOffsetY = Math.max(2, fSize * 0.04);
        ctx.fillStyle = textColor;
        ctx.fillText(str, x, y);
        ctx.restore();
      }
      ctx.fillStyle = textColor;
      ctx.fillText(str, x, y);
    }

    if (vertical) {
      var chars = Array.from(text);
      var vPad = Math.round(height * 0.12);
      var fSize = Math.floor(Math.min(width * 0.58, (height - vPad * 2) / Math.max(chars.length, 1) * 0.88) * fontScale);
      var step = (height - vPad * 2) / Math.max(chars.length, 1);
      for (var i = 0; i < chars.length; i++) {
        drawCrispText(chars[i], width * 0.5, vPad + step * (i + 0.5), fSize);
      }
    } else {
      var len = Math.max(Array.from(text).length, 1);
      var hPad = Math.round(width * 0.08);
      var size = Math.floor(Math.min(height * 0.54, (width - hPad * 2) / len * 0.94) * fontScale);
      drawCrispText(text, width * 0.5, height * 0.52, size);
    }

    var tex = makeCanvasTexture(canvas, true, 1, 1, true);
    signCache.set(key, tex);
    return tex;
  }

  function createSignTexture(text, style) {
    var s = style || 'gold_black';
    if (s === 'gold_black') {
      return createPlaqueTexture(text, '#1c1814', '#f2ca52', { borderColor: '#d9a432', width: 1024, height: 320, surface: 'lacquer' });
    }
    if (s === 'red_gold') {
      return createPlaqueTexture(text, '#8e1c18', '#f8d86b', { borderColor: '#f2c84b', width: 1024, height: 320, surface: 'lacquer' });
    }
    if (s === 'stone_carved') {
      return createPlaqueTexture(text, '#b6b0a4', '#26221e', { borderColor: '#787268', width: 1024, height: 320, surface: 'stone' });
    }
    if (s === 'qilou_shop') {
      return createPlaqueTexture(text, '#1b3e33', '#f7e5a8', { borderColor: '#d8a648', width: 1024, height: 288, surface: 'lacquer' });
    }
    if (s === 'qilou_red') {
      return createPlaqueTexture(text, '#942820', '#fff1c9', { borderColor: '#f0c45d', width: 1024, height: 288, surface: 'lacquer' });
    }
    if (s === 'civic_blue') {
      return createPlaqueTexture(text, '#1b4776', '#ffffff', { borderColor: '#8ec0f2', width: 1024, height: 288, surface: 'lacquer' });
    }
    return createPlaqueTexture(text, '#22262c', '#f5f5f5', { borderColor: '#b0b8c2', width: 1024, height: 320, surface: 'lacquer' });
  }

  function createSignMaterial(text, style, opts) {
    var THREE = global.THREE;
    var options = opts || {};
    var tex = typeof style === 'object'
      ? createPlaqueTexture(text, style.bg, style.fg, style)
      : createSignTexture(text, style);

    return new THREE.MeshStandardMaterial({
      map: tex,
      roughness: options.roughness != null ? options.roughness : 0.62,
      metalness: options.metalness != null ? options.metalness : 0.08,
      vertexColors: false,
      emissive: options.emissive ? new THREE.Color(options.emissive) : new THREE.Color(0x000000),
      emissiveMap: options.emissive ? tex : null,
      emissiveIntensity: options.emissiveIntensity != null ? options.emissiveIntensity : 0
    });
  }

  MianhuApp.Textures = {
    hasTexture: hasTexture,
    getTexture: getTexture,
    getMaterial: getMaterial,
    createPlaqueTexture: createPlaqueTexture,
    createSignTexture: createSignTexture,
    createSignMaterial: createSignMaterial
  };
})(typeof window !== 'undefined' ? window : globalThis);
