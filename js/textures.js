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

        var grad = ctx.createLinearGradient(x, 0, x + cw, 0);
        grad.addColorStop(0, 'rgb(' + (shade - 18) + ',' + (shade - 16) + ',' + (shade - 12) + ')');
        grad.addColorStop(0.5, 'rgb(' + (shade + 12) + ',' + (shade + 14 + moss) + ',' + (shade + 18) + ')');
        grad.addColorStop(1, 'rgb(' + (shade - 20) + ',' + (shade - 18) + ',' + (shade - 14) + ')');
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, cw, rh);

        ctx.fillStyle = 'rgba(18, 20, 24, 0.42)';
        ctx.fillRect(x, y + rh - 3, cw, 3);
        ctx.fillStyle = 'rgba(165, 172, 180, 0.16)';
        ctx.fillRect(x, y, cw, 2);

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

    var baseGrad = ctx.createLinearGradient(0, h * 0.72, 0, h);
    baseGrad.addColorStop(0, 'rgba(130, 124, 112, 0)');
    baseGrad.addColorStop(1, 'rgba(120, 114, 102, 0.16)');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, h * 0.72, w, h * 0.28);

    return { color: cColor, bump: cBump };
  }

  // 贝灰三合土老墙（微暖米白、灰泥微斑驳与脚线青苔潮痕）
  function buildSanhetuWallPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rand = mulberry32(255);

    ctx.fillStyle = '#e5dccb';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, w, h);

    // 贝灰细颗粒与夯筑层理
    for (var row = 0; row < 16; row++) {
      var ry = row * (h / 16);
      ctx.fillStyle = 'rgba(182, 168, 144, 0.08)';
      ctx.fillRect(0, ry, w, 4);
      bctx.fillStyle = 'rgba(105, 105, 105, 0.22)';
      bctx.fillRect(0, ry, w, 3);
    }

    for (var i = 0; i < 2200; i++) {
      var x = rand() * w;
      var y = rand() * h;
      var rad = 2 + rand() * 14;
      var warm = rand() > 0.45;
      var vr = Math.floor(warm ? 222 + rand() * 22 : 196 + rand() * 20);
      var vg = Math.floor(vr - 8 - rand() * 6);
      var vb = Math.floor(vg - 14 - rand() * 8);
      ctx.fillStyle = 'rgba(' + vr + ',' + vg + ',' + vb + ', 0.16)';
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();

      var bv = Math.floor(112 + rand() * 34);
      bctx.fillStyle = 'rgba(' + bv + ',' + bv + ',' + bv + ', 0.24)';
      bctx.fillRect(x, y, rad * 0.7, rad * 0.7);
    }

    // 细微岁月风化裂纹
    ctx.strokeStyle = 'rgba(130, 118, 98, 0.18)';
    ctx.lineWidth = 1.2;
    for (var k = 0; k < 14; k++) {
      var cx = rand() * w;
      var cy = rand() * h * 0.85;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (var seg = 0; seg < 4; seg++) {
        cx += (rand() - 0.5) * 26;
        cy += 10 + rand() * 24;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }

    // 底部岭南潮气青苔脚线
    var footGrad = ctx.createLinearGradient(0, h * 0.74, 0, h);
    footGrad.addColorStop(0, 'rgba(95, 98, 82, 0)');
    footGrad.addColorStop(0.65, 'rgba(96, 100, 82, 0.16)');
    footGrad.addColorStop(1, 'rgba(78, 84, 66, 0.34)');
    ctx.fillStyle = footGrad;
    ctx.fillRect(0, h * 0.74, w, h * 0.26);

    return { color: cColor, bump: cBump };
  }

  function buildBrickPair(isRed) {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rand = mulberry32(isRed ? 303 : 304);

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

    ctx.fillStyle = '#d4a33b';
    ctx.fillRect(0, 6, w, 6);
    ctx.fillRect(0, h - 12, w, 6);
    ctx.fillStyle = '#b4352c';
    ctx.fillRect(0, 14, w, 6);
    ctx.fillRect(0, h - 20, w, 6);

    var colors = ['#1f78b4', '#2ca25f', '#e34a33', '#f4c430', '#f7f7f7'];
    var unit = 64;
    for (var x = 0; x < w; x += unit) {
      var cx = x + unit * 0.5;
      var cy = h * 0.5;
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

    ctx.fillStyle = '#dfd0b4';
    ctx.fillRect(0, 0, w, h);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#cbb896';
    ctx.fillRect(0, 0, 28, h);
    ctx.fillRect(w - 28, 0, 28, h);
    ctx.fillRect(w * 0.5 - 14, 0, 28, h);
    ctx.fillStyle = '#eee3cc';
    ctx.fillRect(0, 18, w, 16);
    ctx.fillRect(0, h * 0.5 - 10, w, 18);
    ctx.fillRect(0, h - 24, w, 24);

    var winCentersX = [w * 0.25, w * 0.75];
    var winCentersY = [h * 0.26, h * 0.73];

    for (var ry = 0; ry < winCentersY.length; ry++) {
      for (var rx = 0; rx < winCentersX.length; rx++) {
        var cx = winCentersX[rx];
        var cy = winCentersY[ry];
        var ww = 112;
        var wh = 136;

        ctx.fillStyle = '#f2ead8';
        ctx.fillRect(cx - ww * 0.5 - 8, cy - wh * 0.5 - 8, ww + 16, wh + 16);
        ctx.beginPath();
        ctx.arc(cx, cy - wh * 0.5, ww * 0.5 + 8, Math.PI, 0);
        ctx.fill();

        ctx.fillStyle = '#254a3a';
        ctx.fillRect(cx - ww * 0.5, cy - wh * 0.5, ww, wh);
        ctx.fillStyle = '#33677a';
        ctx.beginPath();
        ctx.arc(cx, cy - wh * 0.5, ww * 0.5, Math.PI, 0);
        ctx.fill();

        ctx.fillStyle = '#1b352a';
        for (var sy = cy - wh * 0.44; sy < cy + wh * 0.48; sy += 9) {
          ctx.fillRect(cx - ww * 0.46, sy, ww * 0.92, 3);
        }
        ctx.fillStyle = '#dfd0b4';
        ctx.fillRect(cx - 3, cy - wh * 0.5, 6, wh);

        if (rand() > 0.35) {
          ectx.fillStyle = rand() > 0.4 ? '#ffcf70' : '#ffe4a8';
          ectx.fillRect(cx - ww * 0.42, cy - wh * 0.38, ww * 0.38, wh * 0.78);
          ectx.fillRect(cx + ww * 0.04, cy - wh * 0.38, ww * 0.38, wh * 0.78);
        }
      }
    }
    return { color: cColor, emissive: cEmissive };
  }

  // 解放路两层南洋骑楼券廊立面（底层灰塑拱券柱廊 + 二层百叶花窗 + 夜间暖灯）
  function buildQilouArchFacadePair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cEmissive = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(419);

    ctx.fillStyle = '#dfd1b6';
    ctx.fillRect(0, 0, w, h);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, w, h);

    // 灰塑壁柱、檐口线脚与腰线
    ctx.fillStyle = '#cbb998';
    ctx.fillRect(0, 0, 34, h);
    ctx.fillRect(w - 34, 0, 34, h);
    ctx.fillRect(w * 0.5 - 16, 0, 32, h);

    ctx.fillStyle = '#f2e8d4';
    ctx.fillRect(0, 12, w, 20);
    ctx.fillRect(0, h * 0.46, w, 22);
    ctx.fillRect(0, h - 18, w, 18);

    // 二层（上半）：双券拱木百叶窗 + 满洲彩玻亮子
    var winCentersX = [w * 0.25, w * 0.75];
    var upperY = h * 0.25;
    for (var i = 0; i < winCentersX.length; i++) {
      var cx = winCentersX[i];
      var ww = 114;
      var wh = 132;
      ctx.fillStyle = '#f4ecdb';
      ctx.fillRect(cx - ww * 0.5 - 10, upperY - wh * 0.5 - 6, ww + 20, wh + 14);
      ctx.beginPath();
      ctx.arc(cx, upperY - wh * 0.5, ww * 0.5 + 10, Math.PI, 0);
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
      ctx.fillStyle = '#173126';
      for (var sy = upperY - wh * 0.45; sy < upperY + wh * 0.48; sy += 8) {
        ctx.fillRect(cx - ww * 0.46, sy, ww * 0.92, 3);
      }
      ctx.fillStyle = '#dfd1b6';
      ctx.fillRect(cx - 3, upperY - wh * 0.5, 6, wh);

      if (rand() > 0.30) {
        ectx.fillStyle = rand() > 0.4 ? '#ffd074' : '#ffe6ad';
        ectx.fillRect(cx - ww * 0.42, upperY - wh * 0.40, ww * 0.38, wh * 0.80);
        ectx.fillRect(cx + ww * 0.04, upperY - wh * 0.40, ww * 0.38, wh * 0.80);
      }
    }

    // 底层（下半）：连续半圆券拱廊洞与商铺木格门
    for (var j = 0; j < winCentersX.length; j++) {
      var ax = winCentersX[j];
      var aw = 142;
      var archTop = h * 0.54;
      var archRad = aw * 0.5;

      // 拱券灰塑外框
      ctx.fillStyle = '#efe5d0';
      ctx.fillRect(ax - archRad - 10, archTop + archRad, aw + 20, h - (archTop + archRad));
      ctx.beginPath();
      ctx.arc(ax, archTop + archRad, archRad + 10, Math.PI, 0);
      ctx.fill();

      // 骑楼阴影深廊与铺面
      ctx.fillStyle = '#3b2b20';
      ctx.fillRect(ax - archRad, archTop + archRad, aw, h - (archTop + archRad) - 18);
      ctx.beginPath();
      ctx.arc(ax, archTop + archRad, archRad, Math.PI, 0);
      ctx.fill();

      // 木门格栅细节
      ctx.fillStyle = '#5c3c28';
      for (var dx = ax - archRad + 10; dx < ax + archRad - 6; dx += 22) {
        ctx.fillRect(dx, archTop + archRad + 18, 16, h - (archTop + archRad) - 38);
      }

      // 底层商铺暖光
      if (rand() > 0.20) {
        ectx.fillStyle = '#ffbe5e';
        ectx.fillRect(ax - archRad + 14, archTop + archRad + 22, aw - 28, h - (archTop + archRad) - 44);
      }
    }

    return { color: cColor, emissive: cEmissive };
  }

  // 粤东潮汕 3-6 层自建房小瓷砖外墙（含铝合金窗 + 不锈钢防盗网剪影 + 夜间亮灯）
  function buildChaoshanTileWallPair(variant) {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cEmissive = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var bctx = cBump.getContext('2d');
    var isWarm = variant !== 'cool';
    var rand = mulberry32(isWarm ? 551 : 552);

    // 灰泥底缝
    ctx.fillStyle = isWarm ? '#c5b8a4' : '#aeb6be';
    ctx.fillRect(0, 0, w, h);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#404040';
    bctx.fillRect(0, 0, w, h);

    // 外墙小条形瓷砖网格
    var tRows = 32;
    var tCols = 16;
    var th = h / tRows;
    var tw = w / tCols;
    for (var r = 0; r < tRows; r++) {
      var off = (r % 2) * (tw * 0.5);
      for (var c = -1; c <= tCols; c++) {
        var tx = c * tw + off;
        var ty = r * th;
        var v = (rand() - 0.5) * 18;
        if (isWarm) {
          ctx.fillStyle = 'rgb(' + Math.floor(220 + v) + ',' + Math.floor(204 + v) + ',' + Math.floor(178 + v) + ')';
        } else {
          ctx.fillStyle = 'rgb(' + Math.floor(204 + v) + ',' + Math.floor(210 + v) + ',' + Math.floor(216 + v) + ')';
        }
        ctx.fillRect(tx + 1, ty + 1, tw - 2, th - 2);
        var bv = Math.floor(175 + rand() * 35);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(tx + 1, ty + 1, tw - 2, th - 2);
      }
    }

    // 4 层住宅立面、凸阳台腰线、铝合金窗 + 不锈钢防盗网
    var floors = 4;
    var cols = 3;
    var fh = h / floors;
    var cw = w / cols;
    for (var f = 0; f < floors; f++) {
      var fy = f * fh;
      ctx.fillStyle = isWarm ? '#dfd4c2' : '#d2d9e0';
      ctx.fillRect(0, fy, w, 10);

      for (var col = 0; col < cols; col++) {
        var cx = col * cw;
        var wx = cx + 24;
        var wy = fy + 24;
        var ww = cw - 48;
        var wh = fh - 44;

        // 窗洞深色玻璃与铝合金框
        ctx.fillStyle = '#4e5862';
        ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
        ctx.fillStyle = '#243644';
        ctx.fillRect(wx, wy, ww, wh);
        ctx.fillStyle = '#8b95a0';
        ctx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);

        // 粤东特色不锈钢防盗网细格栅
        ctx.fillStyle = 'rgba(205, 214, 224, 0.72)';
        for (var gx = wx + 10; gx < wx + ww - 4; gx += 12) {
          ctx.fillRect(gx, wy - 2, 2, wh + 4);
        }
        ctx.fillRect(wx - 2, wy + wh * 0.34, ww + 4, 2);
        ctx.fillRect(wx - 2, wy + wh * 0.68, ww + 4, 2);

        // 夜间亮灯 (~52%)
        if (rand() < 0.52) {
          ectx.fillStyle = rand() < 0.68 ? '#ffd37c' : '#d8eeff';
          ectx.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);
        }
      }
    }

    return { color: cColor, emissive: cEmissive, bump: cBump };
  }

  // 校园橙白教学楼外墙
  function buildCampusFacadePair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cEmissive = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var ectx = cEmissive.getContext('2d');
    var rand = mulberry32(588);

    ctx.fillStyle = '#f2ede4';
    ctx.fillRect(0, 0, w, h);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, w, h);

    var floors = 4;
    var cols = 4;
    var fh = h / floors;
    var cw = w / cols;
    for (var f = 0; f < floors; f++) {
      var fy = f * fh;
      // 橙砖红水平腰带
      ctx.fillStyle = '#cf6d44';
      ctx.fillRect(0, fy, w, 24);
      ctx.fillStyle = '#e5ded2';
      ctx.fillRect(0, fy + 24, w, 6);

      for (var c = 0; c < cols; c++) {
        var cx = c * cw;
        var wx = cx + 12;
        var wy = fy + 36;
        var ww = cw - 24;
        var wh = fh - 50;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
        ctx.fillStyle = '#2d4b61';
        ctx.fillRect(wx, wy, ww, wh);
        ctx.fillStyle = '#c8d2dc';
        ctx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);

        if (rand() < 0.45) {
          ectx.fillStyle = '#e4f2ff';
          ectx.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);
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
      ctx.fillStyle = bandColor;
      ctx.fillRect(0, fy, w, 10);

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
      ctx.fillStyle = 'rgba(235, 238, 240, 0.85)';
      ctx.fillRect(14, 0, 8, h);
      ctx.fillRect(w - 22, 0, 8, h);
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

  // 老城窄巷青石板/麻石条铺地
  function buildOldAlleyStonePair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rand = mulberry32(833);

    ctx.fillStyle = '#4e504d';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#282828';
    bctx.fillRect(0, 0, w, h);

    var rows = 12, cols = 3;
    var rw = w / cols, rh = h / rows;
    for (var r = 0; r < rows; r++) {
      var off = (r % 2) * (rw * 0.5);
      for (var c = -1; c <= cols; c++) {
        var x = c * rw + off;
        var y = r * rh;
        var base = Math.floor(110 + (rand() - 0.5) * 24);
        var moss = rand() > 0.78 ? 10 : 0;
        ctx.fillStyle = 'rgb(' + (base - 4) + ',' + (base + moss) + ',' + (base + 4) + ')';
        ctx.fillRect(x + 4, y + 3, rw - 8, rh - 6);
        ctx.fillStyle = 'rgba(215, 220, 224, 0.14)';
        ctx.fillRect(x + 4, y + 3, rw - 8, 2);

        var bv = Math.floor(165 + rand() * 48);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(x + 4, y + 3, rw - 8, rh - 6);
      }
    }
    return { color: cColor, bump: cBump };
  }

  // 公园广场透水砖地面
  function buildParkPavingPair() {
    var w = 512, h = 512;
    var cColor = makeCanvas(w, h);
    var cBump = makeCanvas(w, h);
    var ctx = cColor.getContext('2d');
    var bctx = cBump.getContext('2d');
    var rand = mulberry32(877);

    ctx.fillStyle = '#927f6c';
    ctx.fillRect(0, 0, w, h);
    bctx.fillStyle = '#3a3a3a';
    bctx.fillRect(0, 0, w, h);

    var n = 8;
    var s = w / n;
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        var x = c * s;
        var y = r * s;
        var isAccent = ((r + c) % 4 === 0);
        var v = Math.floor((rand() - 0.5) * 16);
        if (isAccent) {
          ctx.fillStyle = 'rgb(' + (168 + v) + ',' + (116 + v) + ',' + (94 + v) + ')';
        } else {
          ctx.fillStyle = 'rgb(' + (188 + v) + ',' + (174 + v) + ',' + (152 + v) + ')';
        }
        ctx.fillRect(x + 3, y + 3, s - 6, s - 6);
        var bv = Math.floor(175 + rand() * 32);
        bctx.fillStyle = 'rgb(' + bv + ',' + bv + ',' + bv + ')';
        bctx.fillRect(x + 3, y + 3, s - 6, s - 6);
      }
    }
    return { color: cColor, bump: cBump };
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
    var sanhetuWall = buildSanhetuWallPair();
    var greyBrick = buildBrickPair(false);
    var redBrick = buildBrickPair(true);
    var qilou = buildQilouFacadePair();
    var qilouArch = buildQilouArchFacadePair();
    var chaoshanWarm = buildChaoshanTileWallPair('warm');
    var chaoshanCool = buildChaoshanTileWallPair('cool');
    var campus = buildCampusFacadePair();
    var modWarm = buildModernFacadePair('warm');
    var modGrey = buildModernFacadePair('grey');
    var glass = buildGlassCurtainPair();
    var asphalt = buildAsphaltPair(false);
    var asphaltLaned = buildAsphaltPair(true);
    var stone = buildStonePavingPair();
    var oldAlley = buildOldAlleyStonePair();
    var parkPaving = buildParkPavingPair();
    var emb = buildEmbankmentStonePair();

    baseCanvasStore = {
      grey_tile:               { canvas: greyTile.color, isColor: true },
      grey_tile_bump:          { canvas: greyTile.bump, isColor: false },
      white_plaster:           { canvas: whitePlaster.color, isColor: true },
      white_plaster_bump:      { canvas: whitePlaster.bump, isColor: false },
      sanhetu_wall:            { canvas: sanhetuWall.color, isColor: true },
      sanhetu_wall_bump:       { canvas: sanhetuWall.bump, isColor: false },
      grey_brick:              { canvas: greyBrick.color, isColor: true },
      grey_brick_bump:         { canvas: greyBrick.bump, isColor: false },
      red_brick:               { canvas: redBrick.color, isColor: true },
      red_brick_bump:          { canvas: redBrick.bump, isColor: false },
      qianci_trim:             { canvas: buildQianciTrim(), isColor: true },
      qilou_facade:            { canvas: qilou.color, isColor: true },
      qilou_emissive:          { canvas: qilou.emissive, isColor: true },
      qilou_arch_facade:       { canvas: qilouArch.color, isColor: true },
      qilou_arch_facade_emissive: { canvas: qilouArch.emissive, isColor: true },
      chaoshan_tile_wall:      { canvas: chaoshanWarm.color, isColor: true },
      chaoshan_tile_wall_emissive: { canvas: chaoshanWarm.emissive, isColor: true },
      chaoshan_tile_wall_bump: { canvas: chaoshanWarm.bump, isColor: false },
      chaoshan_tile_wall_warm: { canvas: chaoshanWarm.color, isColor: true },
      chaoshan_tile_wall_warm_emissive: { canvas: chaoshanWarm.emissive, isColor: true },
      chaoshan_tile_wall_warm_bump: { canvas: chaoshanWarm.bump, isColor: false },
      chaoshan_tile_wall_cool: { canvas: chaoshanCool.color, isColor: true },
      chaoshan_tile_wall_cool_emissive: { canvas: chaoshanCool.emissive, isColor: true },
      chaoshan_tile_wall_cool_bump: { canvas: chaoshanCool.bump, isColor: false },
      campus_facade:           { canvas: campus.color, isColor: true },
      campus_facade_emissive:  { canvas: campus.emissive, isColor: true },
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
      old_alley_stone:         { canvas: oldAlley.color, isColor: true },
      old_alley_stone_bump:    { canvas: oldAlley.bump, isColor: false },
      paving_old_alley:        { canvas: oldAlley.color, isColor: true },
      paving_old_alley_bump:   { canvas: oldAlley.bump, isColor: false },
      park_paving:             { canvas: parkPaving.color, isColor: true },
      park_paving_bump:        { canvas: parkPaving.bump, isColor: false },
      water_normal:            { canvas: buildWaterNormal(), isColor: false },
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
   * 获取缓存的 MeshStandardMaterial（强制 vertexColors: false 兼容 InstancedMesh.setColorAt）
   */
  function getMaterial(key, opts) {
    var THREE = global.THREE;
    var options = opts || {};
    var rx = options.repeatX || 1;
    var ry = options.repeatY || 1;
    var colorHex = options.color != null ? options.color : null;
    var vc = options.vertexColors === true;
    var cacheKey = key + '|' + rx + '|' + ry + '|' + (colorHex != null ? colorHex : '') + '|' + (vc ? 1 : 0);

    if (!options.unique && materialCache.has(cacheKey)) {
      return materialCache.get(cacheKey);
    }

    var matOpts = {
      map: getTexture(key, { repeatX: rx, repeatY: ry, clamp: options.clamp }),
      roughness: options.roughness != null ? options.roughness : 0.85,
      metalness: options.metalness != null ? options.metalness : 0.04,
      vertexColors: vc
    };

    if (colorHex != null) {
      matOpts.color = colorHex;
    }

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
      vertexColors: false,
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
