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

  // ---------------------------------------------------------------------------
  // 程序化纹理生成工厂
  // ---------------------------------------------------------------------------
  function buildGreyTilePair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rand = mulberry32(101);

    ctx.fillStyle = '#484d54';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, w, h);

    var cols = 16;
    var rows = 16;
    var cw = w / cols;
    var rh = h / rows;

    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var x = c * cw;
        var y = r * rh;
        var shade = Math.floor(66 + rand() * 24 - (r % 2) * 4);
        var moss = rand() > 0.86 ? 8 : 0;

        // 瓦片凹槽到脊背的渐变
        var grad = ctx.createLinearGradient(x, 0, x + cw, 0);
        grad.addColorStop(0, 'rgb(' + (shade - 18) + ',' + (shade - 16) + ',' + (shade - 12) + ')');
        grad.addColorStop(0.5, 'rgb(' + (shade + 12) + ',' + (shade + 14 + moss) + ',' + (shade + 18) + ')');
        grad.addColorStop(1, 'rgb(' + (shade - 20) + ',' + (shade - 18) + ',' + (shade - 14) + ')');
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, cw, rh);

        // 瓦片搭接水平影线
        ctx.fillStyle = 'rgba(18, 20, 24, 0.42)';
        ctx.fillRect(x, y + rh - 3, cw, 3);
        ctx.fillStyle = 'rgba(165, 172, 180, 0.16)';
        ctx.fillRect(x, y, cw, 2);

        // 凹凸贴图
        var bGrad = bctx.createLinearGradient(x, 0, x + cw, 0);
        bGrad.addColorStop(0, '#383838');
        bGrad.addColorStop(0.5, '#e8e8e8');
        bGrad.addColorStop(1, '#343434');
        bctx.fillStyle = bGrad;
        bctx.fillRect(x, y, cw, rh);
        bctx.fillStyle = '#202020';
        bctx.fillRect(x, y + rh - 3, cw, 3);
      }
    }
    return { color: cColor, bump: cBump };
  }

  function buildWhitePlasterPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rand = mulberry32(202);

    ctx.fillStyle = '#ebe5d8';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, w, h);

    // 灰泥批荡肌理与轻微雨水痕
    for (var i = 0; i < 1400; i++) {
      var x = rand() * w;
      var y = rand() * h;
      var rad = 4 + rand() * 18;
      var v = Math.floor(228 + rand() * 20);
      ctx.fillStyle = 'rgba(' + v + ',' + (v - 6) + ',' + (v - 14) + ', 0.14)';
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();

      var bv = Math.floor(110 + rand() * 36);
      bctx.fillStyle = 'rgba(' + bv + ',' + bv + ',' + bv + ', 0.25)';
      bctx.fillRect(x, y, rad * 0.8, rad * 0.5);
    }

    // 底部轻微潮气斑驳
    var baseGrad = ctx.createLinearGradient(0, h * 0.72, 0, h);
    baseGrad.addColorStop(0, 'rgba(130, 124, 112, 0)');
    baseGrad.addColorStop(1, 'rgba(120, 114, 102, 0.16)');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, h * 0.72, w, h * 0.28);

    return { color: cColor, bump: cBump };
  }

  function buildBrickPair(isRed) {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rand = mulberry32(isRed ? 303 : 304);

    // 灰缝基底
    ctx.fillStyle = isRed ? '#c6bdb2' : '#9aa0a6';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#383838';
    bctx.fillRect(0, 0, w, h);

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
          var cr = Math.floor(136 + tint * 34);
          var cg = Math.floor(62 + tint * 20);
          var cb = Math.floor(46 + tint * 16);
          ctx.fillStyle = 'rgb(' + cr + ',' + cg + ',' + cb + ')';
        } else {
          var g = Math.floor(88 + tint * 26);
          ctx.fillStyle = 'rgb(' + g + ',' + (g + 3) + ',' + (g + 7) + ')';
        }
        ctx.fillRect(x + mortar * 0.5, y + mortar * 0.5, bw - mortar, bh - mortar);

        var bv = Math.floor(165 + rand() * 45);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(x + mortar * 0.5, y + mortar * 0.5, bw - mortar, bh - mortar);
      }
    }
    return { color: cColor, bump: cBump };
  }

  function buildQianciTrim() {
    var w = 512, h = 128;
    var canvas = makeCanvas(w, h);
    var ctx = canvas.getContext('2d');

    ctx.fillStyle = '#263445';
    ctx.fillRect(0, 0, w, h);

    // 上下金红边框
    ctx.fillStyle = '#d4a33b';
    ctx.fillRect(0, 6, w, 6);
    ctx.fillRect(0, h - 12, w, 6);
    ctx.fillStyle = '#b4352c';
    ctx.fillRect(0, 14, w, 6);
    ctx.fillRect(0, h - 20, w, 6);

    // 潮汕嵌瓷彩瓷片花纹（钴蓝、翠绿、绯红、金黄卷草纹）
    var colors = ['#1f78b4', '#2ca25f', '#e34a33', '#f4c430', '#f7f7f7'];
    var unit = 64;
    for (var x = 0; x < w; x += unit) {
      var cx = x + unit * 0.5;
      var cy = h * 0.5;
      // 彩瓷花朵
      for (var p = 0; p < 6; p++) {
        var ang = (p / 6) * Math.PI * 2;
        ctx.fillStyle = colors[(p + (x / unit)) % 4];
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * 18, cy + Math.sin(ang) * 18, 9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#f5cf47';
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.fill();

      // 左右青绿卷叶
      ctx.fillStyle = '#2ca25f';
      ctx.beginPath();
      ctx.ellipse(x + 10, cy, 7, 14, 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    return canvas;
  }

  function buildQilouFacadePair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cEmissive = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(405);

    // 暖米黄骑楼灰塑立面
    ctx.fillStyle = '#dfd0b4';
    ctx.fillRect(0, 0, w, h);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, w, h);

    // 左右壁柱浮雕与腰线
    ctx.fillStyle = '#cbb896';
    ctx.fillRect(0, 0, 28, h);
    ctx.fillRect(w - 28, 0, 28, h);
    ctx.fillRect(w * 0.5 - 14, 0, 28, h);
    ctx.fillStyle = '#eee3cc';
    ctx.fillRect(0, 18, w, 16);
    ctx.fillRect(0, h * 0.5 - 10, w, 18);
    ctx.fillRect(0, h - 24, w, 24);

    // 二、三层南洋拱形木百叶窗（每层两扇）
    var winCentersX = [w * 0.25, w * 0.75];
    var winCentersY = [h * 0.26, h * 0.73];

    for (var ry = 0; ry < winCentersY.length; ry++) {
      for (var rx = 0; rx < winCentersX.length; rx++) {
        var cx = winCentersX[rx];
        var cy = winCentersY[ry];
        var ww = 112;
        var wh = 136;

        // 拱形窗套
        ctx.fillStyle = '#f2ead8';
        ctx.fillRect(cx - ww * 0.5 - 8, cy - wh * 0.5 - 8, ww + 16, wh + 16);
        ctx.beginPath();
        ctx.arc(cx, cy - wh * 0.5, ww * 0.5 + 8, Math.PI, 0);
        ctx.fill();

        // 深绿百叶窗扇 + 满洲彩玻亮子
        ctx.fillStyle = '#254a3a';
        ctx.fillRect(cx - ww * 0.5, cy - wh * 0.5, ww, wh);
        ctx.fillStyle = '#33677a';
        ctx.beginPath();
        ctx.arc(cx, cy - wh * 0.5, ww * 0.5, Math.PI, 0);
        ctx.fill();

        // 窗格线与百叶纹理
        ctx.fillStyle = '#1b352a';
        for (var sy = cy - wh * 0.44; sy < cy + wh * 0.48; sy += 9) {
          ctx.fillRect(cx - ww * 0.46, sy, ww * 0.92, 3);
        }
        ctx.fillStyle = '#dfd0b4';
        ctx.fillRect(cx - 3, cy - wh * 0.5, 6, wh);

        // 夜间部分亮灯窗户
        if (rand() > 0.35) {
          ectx.fillStyle = rand() > 0.4 ? '#ffcf70' : '#ffe4a8';
          ectx.fillRect(cx - ww * 0.42, cy - wh * 0.38, ww * 0.38, wh * 0.78);
          ectx.fillRect(cx + ww * 0.04, cy - wh * 0.38, ww * 0.38, wh * 0.78);
        }
      }
    }
    return { color: cColor, emissive: cEmissive };
  }

  function buildModernFacadePair(variant) {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cEmissive = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(variant === 'warm' ? 501 : 502);

    // 暖米/浅灰外墙面砖
    var baseColor = variant === 'warm' ? '#dfd2be' : '#cfd5dc';
    var bandColor = variant === 'warm' ? '#c8b498' : '#b2bcc6';
    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, w, h);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, w, h);

    var floors = 4;
    var cols = 4;
    var fh = h / floors;
    var cw = w / cols;

    for (var f = 0; f < floors; f++) {
      var fy = f * fh;
      // 层间线条
      ctx.fillStyle = bandColor;
      ctx.fillRect(0, fy, w, 10);

      for (var c = 0; c < cols; c++) {
        var cx = c * cw;
        var wx = cx + 18;
        var wy = fy + 24;
        var ww = cw - 36;
        var wh = fh - 44;

        // 窗框
        ctx.fillStyle = '#5f6873';
        ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
        // 玻璃窗面
        var grad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, '#3a556a');
        grad.addColorStop(1, '#263a49');
        ctx.fillStyle = grad;
        ctx.fillRect(wx, wy, ww, wh);
        // 窗框中挺
        ctx.fillStyle = '#8b95a1';
        ctx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);

        // 夜间亮灯概率 ~58%
        if (rand() < 0.58) {
          ectx.fillStyle = rand() < 0.72 ? '#ffd27a' : '#dceeff';
          ectx.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);
        }
      }
    }
    return { color: cColor, emissive: cEmissive };
  }

  function buildGlassCurtainPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cEmissive = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(601);

    var grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#305a78');
    grad.addColorStop(0.5, '#24455d');
    grad.addColorStop(1, '#1b3549');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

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

    // 铝合金龙骨
    ctx.fillStyle = '#9aa8b4';
    for (var c2 = 0; c2 <= cols; c2++) {
      ctx.fillRect(c2 * rw - 2, 0, 4, h);
    }
    ctx.fillStyle = '#7e8c99';
    for (var r2 = 0; r2 <= rows; r2++) {
      ctx.fillRect(0, r2 * rh - 3, w, 6);
    }
    return { color: cColor, emissive: cEmissive };
  }

  function buildAsphaltPair(withLanes) {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rand = mulberry32(701);

    ctx.fillStyle = '#3d434c';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, w, h);

    // 沥青颗粒
    for (var i = 0; i < 6500; i++) {
      var x = rand() * w;
      var y = rand() * h;
      var v = Math.floor(46 + rand() * 28);
      ctx.fillStyle = 'rgb(' + v + ',' + (v + 3) + ',' + (v + 7) + ')';
      ctx.fillRect(x, y, 2, 2);
      var bv = Math.floor(95 + rand() * 70);
      bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
      bctx.fillRect(x, y, 2, 2);
    }

    if (withLanes) {
      // 道路边缘白实线
      ctx.fillStyle = 'rgba(235, 238, 240, 0.85)';
      ctx.fillRect(14, 0, 8, h);
      ctx.fillRect(w - 22, 0, 8, h);
      // 中央虚线
      ctx.fillStyle = 'rgba(240, 195, 70, 0.9)';
      for (var y2 = 16; y2 < h; y2 += 96) {
        ctx.fillRect(w * 0.5 - 4, y2, 8, 52);
      }
    }
    return { color: cColor, bump: cBump };
  }

  function buildStonePavingPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rand = mulberry32(801);

    ctx.fillStyle = '#756e63';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#303030';
    bctx.fillRect(0, 0, w, h);

    var rows = 8, cols = 4;
    var rw = w / cols, rh = h / rows;
    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * (rw * 0.5);
      for (var c = -1; c <= cols; c++) {
        var x = c * rw + off;
        var y = r * rh;
        var base = Math.floor(143 + (rand() - 0.5) * 22);
        ctx.fillStyle = 'rgb(' + base + ',' + (base - 9) + ',' + (base - 22) + ')';
        ctx.fillRect(x + 3, y + 3, rw - 6, rh - 6);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(x + 3, y + 3, rw - 6, 3);

        var bv = Math.floor(175 + rand() * 40);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(x + 3, y + 3, rw - 6, rh - 6);
      }
    }
    return { color: cColor, bump: cBump };
  }

  function buildTrackRed() {
    var w = 512, h = 512;
    var canvas = makeCanvas(w, h);
    var ctx = canvas.getContext('2d');
    var rand = mulberry32(901);

    ctx.fillStyle = '#b5493a';
    ctx.fillRect(0, 0, w, h);
    for (var i = 0; i < 4000; i++) {
      var x = rand() * w;
      var y = rand() * h;
      var d = Math.floor((rand() - 0.5) * 22);
      ctx.fillStyle = 'rgb(' + (181 + d) + ',' + (73 + d) + ',' + (58 + d) + ')';
      ctx.fillRect(x, y, 2, 2);
    }
    // 6 条白色跑道分道线
    ctx.fillStyle = 'rgba(248, 248, 248, 0.92)';
    var lanes = 6;
    for (var l = 0; l <= lanes; l++) {
      var lx = Math.round((l / lanes) * (w - 8)) + 2;
      ctx.fillRect(lx, 0, 5, h);
    }
    return canvas;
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
        // 田埂
        ctx.strokeStyle = '#7b7454';
        ctx.lineWidth = 5;
        ctx.strokeRect(x + 2, y + 2, cell - 4, cell - 4);
        // 耕作垄线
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

  function buildEmbankmentStonePair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rand = mulberry32(1101);

    ctx.fillStyle = '#7d7a72';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#383838';
    bctx.fillRect(0, 0, w, h);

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
      }
    }
    return { color: cColor, bump: cBump };
  }

  function buildGranite() {
    var w = 256, h = 256;
    var canvas = makeCanvas(w, h);
    var ctx = canvas.getContext('2d');
    var rand = mulberry32(1201);

    ctx.fillStyle = '#a8a092';
    ctx.fillRect(0, 0, w, h);
    for (var i = 0; i < 3200; i++) {
      var v = Math.floor(148 + rand() * 44);
      ctx.fillStyle = 'rgb(' + v + ',' + (v - 6) + ',' + (v - 16) + ')';
      ctx.fillRect(rand() * w, rand() * h, 2, 2);
    }
    return canvas;
  }

  function buildWoodDark() {
    var w = 256, h = 256;
    var canvas = makeCanvas(w, h);
    var ctx = canvas.getContext('2d');
    var rand = mulberry32(1301);

    ctx.fillStyle = '#4e2c1b';
    ctx.fillRect(0, 0, w, h);
    for (var y = 0; y < h; y += 3) {
      var d = Math.floor((rand() - 0.5) * 18);
      ctx.fillStyle = 'rgb(' + (78 + d) + ',' + (44 + Math.floor(d * 0.6)) + ',' + (27 + Math.floor(d * 0.4)) + ')';
      ctx.fillRect(0, y, w, 3);
    }
    return canvas;
  }

  // 惰性初始化纹理图集，确保在调用 getTexture 时 THREE 已就绪
  var baseCanvasStore = null;
  function ensureBaseCanvases() {
    if (baseCanvasStore) return baseCanvasStore;
    var greyTile = buildGreyTilePair();
    var whitePlaster = buildWhitePlasterPair();
    var greyBrick = buildBrickPair(false);
    var redBrick = buildBrickPair(true);
    var qilou = buildQilouFacadePair();
    var modWarm = buildModernFacadePair('warm');
    var modGrey = buildModernFacadePair('grey');
    var glass = buildGlassCurtainPair();
    var asphalt = buildAsphaltPair(false);
    var asphaltLaned = buildAsphaltPair(true);
    var stone = buildStonePavingPair();
    var emb = buildEmbankmentStonePair();

    baseCanvasStore = {
      grey_tile:               { canvas: greyTile.color, isColor: true },
      grey_tile_bump:          { canvas: greyTile.bump, isColor: false },
      white_plaster:           { canvas: whitePlaster.color, isColor: true },
      white_plaster_bump:      { canvas: whitePlaster.bump, isColor: false },
      grey_brick:              { canvas: greyBrick.color, isColor: true },
      grey_brick_bump:         { canvas: greyBrick.bump, isColor: false },
      red_brick:               { canvas: redBrick.color, isColor: true },
      red_brick_bump:          { canvas: redBrick.bump, isColor: false },
      qianci_trim:             { canvas: buildQianciTrim(), isColor: true },
      qilou_facade:            { canvas: qilou.color, isColor: true },
      qilou_emissive:          { canvas: qilou.emissive, isColor: true },
      modern_facade_warm:      { canvas: modWarm.color, isColor: true },
      modern_facade_warm_emissive: { canvas: modWarm.emissive, isColor: true },
      modern_facade_grey:      { canvas: modGrey.color, isColor: true },
      modern_facade_grey_emissive: { canvas: modGrey.emissive, isColor: true },
      glass_curtain:           { canvas: glass.color, isColor: true },
      glass_curtain_emissive:  { canvas: glass.emissive, isColor: true },
      asphalt:                 { canvas: asphalt.color, isColor: true },
      asphalt_bump:            { canvas: asphalt.bump, isColor: false },
      asphalt_laned:           { canvas: asphaltLaned.color, isColor: true },
      stone_paving:            { canvas: stone.color, isColor: true },
      stone_paving_bump:       { canvas: stone.bump, isColor: false },
      track_red:               { canvas: buildTrackRed(), isColor: true },
      farmland:                { canvas: buildFarmland(), isColor: true },
      embankment_stone:        { canvas: emb.color, isColor: true },
      embankment_stone_bump:   { canvas: emb.bump, isColor: false },
      granite:                 { canvas: buildGranite(), isColor: true },
      wood_dark:               { canvas: buildWoodDark(), isColor: true }
    };
    return baseCanvasStore;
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
   * 获取缓存的 MeshStandardMaterial（需夜光变体时支持返回带 emissiveMap 的材质）
   */
  function getMaterial(key, opts) {
    var THREE = global.THREE;
    var options = opts || {};
    var rx = options.repeatX || 1;
    var ry = options.repeatY || 1;
    var colorHex = options.color != null ? options.color : null;
    var cacheKey = key + '|' + rx + '|' + ry + '|' + (colorHex != null ? colorHex : '');

    if (!options.unique && materialCache.has(cacheKey)) {
      return materialCache.get(cacheKey);
    }

    var matOpts = {
      map: getTexture(key, { repeatX: rx, repeatY: ry, clamp: options.clamp }),
      roughness: options.roughness != null ? options.roughness : 0.85,
      metalness: options.metalness != null ? options.metalness : 0.04
    };

    if (colorHex != null) {
      matOpts.color = colorHex;
    }

    // 自动关联同名 bumpMap / emissiveMap
    var store = ensureBaseCanvases();
    if (store[key + '_bump']) {
      matOpts.bumpMap = getTexture(key + '_bump', { repeatX: rx, repeatY: ry, clamp: options.clamp });
      matOpts.bumpScale = options.bumpScale != null ? options.bumpScale : 0.14;
    }
    if (store[key + '_emissive']) {
      matOpts.emissiveMap = getTexture(key + '_emissive', { repeatX: rx, repeatY: ry, clamp: options.clamp });
      matOpts.emissive = new THREE.Color(0xffdfa0);
      matOpts.emissiveIntensity = options.emissiveIntensity != null ? options.emissiveIntensity : 0.0;
    }

    if (options.side != null) matOpts.side = options.side;
    if (options.polygonOffset) {
      matOpts.polygonOffset = true;
      matOpts.polygonOffsetFactor = options.polygonOffsetFactor != null ? options.polygonOffsetFactor : -1;
      matOpts.polygonOffsetUnits = options.polygonOffsetUnits != null ? options.polygonOffsetUnits : -1;
    }

    var mat = new THREE.MeshStandardMaterial(matOpts);
    if (!options.unique) {
      materialCache.set(cacheKey, mat);
    }
    return mat;
  }

  // ---------------------------------------------------------------------------
  // 牌匾与街巷店招生成器 (sRGBEncoding)
  // ---------------------------------------------------------------------------
  function createPlaqueTexture(text, bg, fg, opts) {
    var options = opts || {};
    var width = options.width || 512;
    var height = options.height || 160;
    var borderColor = options.borderColor || fg || '#f4cc58';
    var vertical = !!options.vertical;
    var fontScale = options.fontScale || 1.0;

    var key = [text, bg, fg, width, height, borderColor, vertical ? 1 : 0, fontScale].join('|');
    if (signCache.has(key)) {
      return signCache.get(key);
    }

    var canvas = makeCanvas(width, height);
    var ctx = canvas.getContext('2d');

    ctx.fillStyle = bg || '#1d1916';
    ctx.fillRect(0, 0, width, height);

    // 边框装饰
    if (borderColor) {
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = Math.max(4, Math.round(Math.min(width, height) * 0.045));
      ctx.strokeRect(8, 8, width - 16, height - 16);
      ctx.lineWidth = 2;
      ctx.strokeRect(16, 16, width - 32, height - 32);
    }

    ctx.fillStyle = fg || '#f4cc58';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    var fontFamily = '"STKaiti", "KaiTi", "Songti SC", "PingFang SC", "Microsoft YaHei", serif';

    if (vertical) {
      var chars = Array.from(text);
      var fSize = Math.floor(Math.min(width * 0.62, (height - 40) / Math.max(chars.length, 1) * 0.88) * fontScale);
      ctx.font = 'bold ' + fSize + 'px ' + fontFamily;
      var step = (height - 44) / Math.max(chars.length, 1);
      for (var i = 0; i < chars.length; i++) {
        ctx.fillText(chars[i], width * 0.5, 22 + step * (i + 0.5));
      }
    } else {
      var len = Math.max(Array.from(text).length, 1);
      var size = Math.floor(Math.min(height * 0.54, (width - 56) / len * 0.94) * fontScale);
      ctx.font = 'bold ' + size + 'px ' + fontFamily;
      ctx.fillText(text, width * 0.5, height * 0.52);
    }

    var tex = makeCanvasTexture(canvas, true, 1, 1, true);
    signCache.set(key, tex);
    return tex;
  }

  function createSignTexture(text, style) {
    var s = style || 'gold_black';
    if (s === 'gold_black') {
      return createPlaqueTexture(text, '#1c1814', '#f2ca52', { borderColor: '#d9a432', width: 512, height: 160 });
    }
    if (s === 'red_gold') {
      return createPlaqueTexture(text, '#8e1c18', '#f8d86b', { borderColor: '#f2c84b', width: 512, height: 160 });
    }
    if (s === 'stone_carved') {
      return createPlaqueTexture(text, '#b6b0a4', '#2a2622', { borderColor: '#787268', width: 512, height: 160 });
    }
    if (s === 'qilou_shop') {
      return createPlaqueTexture(text, '#1b3e33', '#f7e5a8', { borderColor: '#d8a648', width: 512, height: 144 });
    }
    if (s === 'qilou_red') {
      return createPlaqueTexture(text, '#942820', '#fff1c9', { borderColor: '#f0c45d', width: 512, height: 144 });
    }
    if (s === 'civic_blue') {
      return createPlaqueTexture(text, '#1b4776', '#ffffff', { borderColor: '#8ec0f2', width: 512, height: 144 });
    }
    return createPlaqueTexture(text, '#22262c', '#f5f5f5', { borderColor: '#b0b8c2', width: 512, height: 160 });
  }

  function createSignMaterial(text, style, opts) {
    var THREE = global.THREE;
    var options = opts || {};
    var tex = typeof style === 'object'
      ? createPlaqueTexture(text, style.bg, style.fg, style)
      : createSignTexture(text, style);

    return new THREE.MeshStandardMaterial({
      map: tex,
      roughness: options.roughness != null ? options.roughness : 0.6,
      metalness: options.metalness != null ? options.metalness : 0.1,
      emissive: options.emissive ? new THREE.Color(options.emissive) : new THREE.Color(0x000000),
      emissiveMap: options.emissive ? tex : null,
      emissiveIntensity: options.emissiveIntensity != null ? options.emissiveIntensity : 0
    });
  }

  MianhuApp.Textures = {
    getTexture: getTexture,
    getMaterial: getMaterial,
    createPlaqueTexture: createPlaqueTexture,
    createSignTexture: createSignTexture,
    createSignMaterial: createSignMaterial
  };
})(typeof window !== 'undefined' ? window : globalThis);
