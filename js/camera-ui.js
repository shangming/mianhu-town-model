(function (global) {
  'use strict';

  var MianhuApp = (global.MianhuApp = global.MianhuApp || {});

  var CATEGORY_LABELS = {
    historic: '历史古建',
    park: '公园水景',
    civic: '政务公共',
    education: '教育文教',
    transport: '交通枢纽',
    mountain: '自然山体'
  };

  var ROAD_LABEL_SPOTS = [
    { id: 'yanjiang', name: '沿江路', x: 21, z: -151 },
    { id: 'mianhu_bridge', name: '棉湖大桥', x: -263, z: -49, yOff: 18 },
    { id: 'jiefang', name: '解放路（骑楼老街）', x: 298, z: -374 },
    { id: 'datie', name: '打铁街', x: 372, z: -315 },
    { id: 'nanmen', name: '南门大街', x: 254, z: -45 },
    { id: 'hubin_w', name: '湖滨西路', x: 318, z: 235 },
    { id: 'daojiang_w', name: '道江西路', x: 555, z: 480 },
    { id: 'daojiang_e', name: '道江东路', x: 1320, z: -195 },
    { id: 'xinghua', name: '兴华路', x: 878, z: 750 },
    { id: 'yingbin', name: '迎宾路', x: 0, z: 775 },
    { id: 'mianhu_ave', name: '棉湖大道', x: 414, z: 1372 },
    { id: 'jingmian', name: '京棉公路', x: 1605, z: 494 },
    { id: 'fengjiang', name: '凤江大道', x: -362, z: -480 }
  ];

  function init(deps) {
    var THREE = global.THREE;
    var Geo = deps.geo || MianhuApp.Geo;
    var camera = deps.camera;
    var canvas = deps.canvas;
    var context = deps.context;
    var rawColliders = deps.colliders || [];

    // 预编译 OBB / Box3 碰撞体以实现零 GC 滑移碰撞检测
    var compiledColliders = [];
    for (var i = 0; i < rawColliders.length; i++) {
      var c = rawColliders[i];
      if (!c) continue;
      if (c.isBox3) {
        compiledColliders.push({
          cx: (c.min.x + c.max.x) * 0.5,
          cz: (c.min.z + c.max.z) * 0.5,
          halfW: (c.max.x - c.min.x) * 0.5,
          halfD: (c.max.z - c.min.z) * 0.5,
          cosY: 1,
          sinY: 0,
          minY: c.min.y,
          maxY: c.max.y
        });
      } else {
        var rot = c.rotY || 0;
        compiledColliders.push({
          cx: c.cx,
          cz: c.cz,
          halfW: c.halfW,
          halfD: c.halfD,
          cosY: Math.cos(rot),
          sinY: Math.sin(rot),
          minY: c.minY != null ? c.minY : -20,
          maxY: c.maxY != null ? c.maxY : 200
        });
      }
    }

    // -------------------------------------------------------------------------
    // 1. HUD DOM 引用与相机控制状态（Orbit 默认 + Roam 自由漫游 + FlyTo 动画）
    // -------------------------------------------------------------------------
    var elCoords = document.getElementById('hud-coords');
    var elModeBadge = document.getElementById('hud-mode-badge');
    var elCompassDial = document.getElementById('compass-dial');
    var elMinimap = document.getElementById('minimap-canvas');
    var elMarkersLayer = document.getElementById('hud-markers-layer');
    var elLandmarkCard = document.getElementById('landmark-card');
    var elBtnRoam = document.getElementById('btn-roam-toggle');
    var elBtnTogglePins = document.getElementById('btn-toggle-pins');
    var elBtnToggleRoads = document.getElementById('btn-toggle-roads');

    var todButtons = document.querySelectorAll('[data-tod]');
    var presetButtons = document.querySelectorAll('[data-preset]');
    var btnZoomIn = document.getElementById('btn-zoom-in');
    var btnZoomOut = document.getElementById('btn-zoom-out');
    var btnReset = document.getElementById('btn-reset-view');

    var elCardCode = document.getElementById('lm-card-code');
    var elCardCat = document.getElementById('lm-card-cat');
    var elCardTitle = document.getElementById('lm-card-title');
    var elCardSummary = document.getElementById('lm-card-summary');
    var elCardCoords = document.getElementById('lm-card-coords');
    var elCardClose = document.getElementById('lm-card-close');
    var elCardFocus = document.getElementById('lm-card-focus');

    var showLandmarkPins = true;
    var showRoadLabels = true;
    var selectedLandmarkId = null;

    var mode = 'orbit';
    var activePresetId = 'overview';
    var roamPoseLocked = false;

    var orbitTarget = new THREE.Vector3();
    var desiredTarget = new THREE.Vector3();
    var distance = 1600;
    var desiredDistance = 1600;
    var theta = -0.5;
    var desiredTheta = -0.5;
    var phi = 0.98;
    var desiredPhi = 0.98;

    var roamPos = new THREE.Vector3(150.0, 3.2, -328.0);
    var roamYaw = Math.atan2(-(260.0 - 150.0), -(-363.5 - (-328.0)));
    var desiredYaw = roamYaw;
    var roamPitch = Math.atan2(3.8 - 3.2, Math.hypot(260.0 - 150.0, -363.5 - (-328.0)));
    var desiredPitch = roamPitch;

    var flyAnim = null;
    var landmarkPins = [];
    var roadBadges = [];
    var _projVec = new THREE.Vector3();
    var _fwdVec = new THREE.Vector3();
    var mapSize = 188;
    var mapCenterX = 200;
    var mapCenterZ = 250;
    var mapHalfSpan = 2100; // 覆盖 X∈[-1900, 2300], Z∈[-1850, 2350]
    var staticMapCanvas = null;

    function syncOrbitSphericalFromCamera(pos, tgt) {
      orbitTarget.copy(tgt);
      desiredTarget.copy(tgt);
      var dx = pos.x - tgt.x;
      var dy = pos.y - tgt.y;
      var dz = pos.z - tgt.z;
      var d = Math.max(6, Math.min(3600, Math.hypot(dx, dy, dz)));
      distance = d;
      desiredDistance = d;
      theta = Math.atan2(dx, dz);
      desiredTheta = theta;
      phi = Geo.clamp(Math.acos(Geo.clamp(dy / d, -1, 1)), 0.08, 1.42);
      desiredPhi = phi;
    }

    function buildFootbridgePoly(pts, pad) {
      if (!pts || pts.length < 2) return null;
      var minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      var cumDist = [0];
      var total = 0;
      for (var i = 0; i < pts.length; i++) {
        var px = pts[i][0], pz = pts[i][1];
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
        if (i > 0) {
          total += Math.hypot(px - pts[i - 1][0], pz - pts[i - 1][1]);
          cumDist.push(total);
        }
      }
      return {
        pts: pts,
        aabb: [minX - pad, minZ - pad, maxX + pad, maxZ + pad],
        cumDist: cumDist,
        totalDist: total
      };
    }

    function closestOnFootbridge(x, z, fb) {
      if (!fb) return null;
      var ab = fb.aabb;
      if (x < ab[0] || x > ab[2] || z < ab[1] || z > ab[3]) return null;
      var pts = fb.pts;
      var bestDist = Infinity;
      var bestSegIdx = 0;
      var bestT = 0;
      for (var i = 0; i < pts.length - 1; i++) {
        var r = Geo.pointToSegment(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
        if (r.dist < bestDist) {
          bestDist = r.dist;
          bestSegIdx = i;
          bestT = r.t;
        }
      }
      var segStart = fb.cumDist[bestSegIdx];
      var segEnd = fb.cumDist[bestSegIdx + 1];
      var u = fb.totalDist > 0 ? (segStart + bestT * (segEnd - segStart)) / fb.totalDist : 0;
      return { dist: bestDist, u: u };
    }

    var bridgeRoads = [];
    for (var bri = 0; bri < Geo.ROADS.length; bri++) {
      var brItem = Geo.ROADS[bri];
      if (brItem && brItem.isBridge && !brItem.isFootbridge) {
        bridgeRoads.push(brItem);
      }
    }
    var northFootbridge = Geo.YUNHU ? buildFootbridgePoly(Geo.YUNHU.northBridge, 5) : null;
    var nineTurnFootbridge = Geo.YUNHU ? buildFootbridgePoly(Geo.YUNHU.nineTurnBridge, 5) : null;

    function getFloorSurfaceY(x, z, refY) {
      var baseGroundY = Geo.getGroundHeight(x, z);
      var y = baseGroundY;
      var riverInfo = Geo.getRiverInfo(x, z);
      if (riverInfo.inside || riverInfo.dist <= 6) {
        y = Math.max(y, Geo.RIVER_WATER_Y);
      }
      if (Geo.isInYunhu(x, z, 2)) {
        y = Math.max(y, Geo.YUNHU.waterY);
      }
      if (Geo.getCanalDistance(x, z) <= Geo.CANAL_HALF_WIDTH + 2) {
        y = Math.max(y, Geo.CANAL_WATER_Y);
      }

      var curY = refY != null ? refY : roamPos.y;
      for (var bi = 0; bi < bridgeRoads.length; bi++) {
        var r = bridgeRoads[bi];
        if (r._aabb && (x < r._aabb[0] || x > r._aabb[2] || z < r._aabb[1] || z > r._aabb[3])) continue;
        var res = Geo.closestOnPolyline(x, z, r.points);
        if (res.dist <= r.width * 0.5 + 0.8) {
          var deckY = Geo.getBridgeDeckY(r, res.segIdx, res.t);
          if ((!r.portalAtStart && !r.portalAtEnd) || curY >= deckY - 3.6 || (deckY - baseGroundY) < 3.6) {
            y = Math.max(y, deckY);
          }
        }
      }

      var nbRes = closestOnFootbridge(x, z, northFootbridge);
      if (nbRes && nbRes.dist <= 2.2) {
        y = Math.max(y, 1.08 + 0.72 * Math.sin(nbRes.u * Math.PI) + 0.14 * Math.abs(Math.sin(nbRes.u * Math.PI * 5)));
      }

      var ntRes = closestOnFootbridge(x, z, nineTurnFootbridge);
      if (ntRes && ntRes.dist <= 2.0) {
        y = Math.max(y, 1.12 + 0.28 * Math.sin(ntRes.u * Math.PI));
      }

      return y;
    }

    function applyOrbitTransform() {
      var sinPhi = Math.sin(phi);
      var x = orbitTarget.x + distance * sinPhi * Math.sin(theta);
      var y = orbitTarget.y + distance * Math.cos(phi);
      var z = orbitTarget.z + distance * sinPhi * Math.cos(theta);
      var minGroundY = getFloorSurfaceY(x, z, y) + 1.4;
      if (y < minGroundY) y = minGroundY;
      camera.position.set(x, y, z);
      camera.lookAt(orbitTarget);
      camera.updateMatrixWorld();
    }

    function syncRoamFromLook(pos, tgt) {
      roamPos.copy(pos);
      var dx = tgt.x - pos.x;
      var dy = tgt.y - pos.y;
      var dz = tgt.z - pos.z;
      var horiz = Math.max(1e-4, Math.hypot(dx, dz));
      roamYaw = Math.atan2(-dx, -dz);
      desiredYaw = roamYaw;
      roamPitch = Geo.clamp(Math.atan2(dy, horiz), -1.35, 1.35);
      desiredPitch = roamPitch;
    }

    function applyRoamTransform() {
      var cosP = Math.cos(roamPitch);
      var dirX = -Math.sin(roamYaw) * cosP;
      var dirY = Math.sin(roamPitch);
      var dirZ = -Math.cos(roamYaw) * cosP;
      camera.position.copy(roamPos);
      camera.lookAt(roamPos.x + dirX * 30, roamPos.y + dirY * 30, roamPos.z + dirZ * 30);
      camera.updateMatrixWorld();
    }

    function resolveRoamCollisions(pos) {
      var radius = 1.15;
      for (var pass = 0; pass < 3; pass++) {
        for (var i = 0; i < compiledColliders.length; i++) {
          var col = compiledColliders[i];
          if (pos.y + 0.45 <= col.minY || pos.y - 1.65 >= col.maxY) continue;

          var dx = pos.x - col.cx;
          var dz = pos.z - col.cz;
          var lx = dx * col.cosY - dz * col.sinY;
          var lz = dx * col.sinY + dz * col.cosY;

          if (Math.abs(lx) >= col.halfW + radius || Math.abs(lz) >= col.halfD + radius) {
            continue;
          }

          var clampedX = Geo.clamp(lx, -col.halfW, col.halfW);
          var clampedZ = Geo.clamp(lz, -col.halfD, col.halfD);
          var qx = lx - clampedX;
          var qz = lz - clampedZ;
          var distSq = qx * qx + qz * qz;

          var pushLx = 0;
          var pushLz = 0;
          if (distSq > 1e-8) {
            var d = Math.sqrt(distSq);
            if (d < radius) {
              var pen = radius - d;
              pushLx = (qx / d) * pen;
              pushLz = (qz / d) * pen;
            }
          } else {
            var penX = col.halfW - Math.abs(lx);
            var penZ = col.halfD - Math.abs(lz);
            if (penX < penZ) {
              pushLx = (lx >= 0 ? 1 : -1) * (penX + radius);
            } else {
              pushLz = (lz >= 0 ? 1 : -1) * (penZ + radius);
            }
          }

          if (pushLx !== 0 || pushLz !== 0) {
            pos.x += pushLx * col.cosY + pushLz * col.sinY;
            pos.z += -pushLx * col.sinY + pushLz * col.cosY;
          }
        }
      }

      pos.x = Geo.clamp(pos.x, -2800, 2800);
      pos.z = Geo.clamp(pos.z, -2800, 2800);
      var minY = getFloorSurfaceY(pos.x, pos.z, pos.y) + 2.0;
      if (pos.y < minY) pos.y = minY;
      if (pos.y > 160) pos.y = 160;
    }

    function setPresetImmediate(presetId) {
      var preset = Geo.PRESETS[presetId];
      if (!preset) return false;
      flyAnim = null;
      roamPoseLocked = false;
      activePresetId = preset.id;
      mode = preset.mode === 'roam' ? 'roam' : 'orbit';

      var pos = new THREE.Vector3(preset.position[0], preset.position[1], preset.position[2]);
      var tgt = new THREE.Vector3(preset.target[0], preset.target[1], preset.target[2]);

      if (mode === 'roam') {
        resolveRoamCollisions(pos);
        syncRoamFromLook(pos, tgt);
        applyRoamTransform();
      } else {
        syncOrbitSphericalFromCamera(pos, tgt);
        applyOrbitTransform();
      }
      syncModeAndPresetUI();
      updateProjectedOverlays();
      return true;
    }

    function flyToPose(posArr, tgtArr, targetMode, presetId) {
      var startPos = camera.position.clone();
      var startTgt = new THREE.Vector3();
      if (mode === 'roam') {
        var cosP = Math.cos(roamPitch);
        startTgt.set(
          roamPos.x - Math.sin(roamYaw) * cosP * 40,
          roamPos.y + Math.sin(roamPitch) * 40,
          roamPos.z - Math.cos(roamYaw) * cosP * 40
        );
      } else {
        startTgt.copy(orbitTarget);
      }

      var endPos = new THREE.Vector3(posArr[0], posArr[1], posArr[2]);
      var endTgt = new THREE.Vector3(tgtArr[0], tgtArr[1], tgtArr[2]);
      if (targetMode === 'roam') {
        resolveRoamCollisions(endPos);
      }

      activePresetId = presetId || '';
      roamPoseLocked = false;
      mode = targetMode;
      flyAnim = {
        elapsed: 0,
        duration: 1.05,
        startPos: startPos,
        startTgt: startTgt,
        endPos: endPos,
        endTgt: endTgt,
        targetMode: targetMode
      };
      syncModeAndPresetUI();
    }

    function flyToPreset(presetId) {
      var preset = Geo.PRESETS[presetId];
      if (!preset) return false;
      flyToPose(preset.position, preset.target, preset.mode === 'roam' ? 'roam' : 'orbit', preset.id);
      return true;
    }

    function toggleRoamMode() {
      flyAnim = null;
      roamPoseLocked = false;
      if (mode === 'orbit') {
        var startPos = camera.position.clone();
        if (startPos.y > 140) {
          // 从高空鸟瞰切换至漫游时平滑落在目标点南侧低空
          var tx = Geo.clamp(orbitTarget.x, -2600, 2600);
          var tz = Geo.clamp(orbitTarget.z + 45, -2600, 2600);
          var gy = getFloorSurfaceY(tx, tz) + 8.5;
          startPos.set(tx, gy, tz);
        }
        resolveRoamCollisions(startPos);
        mode = 'roam';
        activePresetId = 'roam';
        syncRoamFromLook(startPos, orbitTarget);
        applyRoamTransform();
      } else {
        mode = 'orbit';
        activePresetId = '';
        var cosP = Math.cos(roamPitch);
        var fwdX = -Math.sin(roamYaw) * cosP;
        var fwdZ = -Math.cos(roamYaw) * cosP;
        var tX = Geo.clamp(roamPos.x + fwdX * 55, -2600, 2600);
        var tZ = Geo.clamp(roamPos.z + fwdZ * 55, -2600, 2600);
        var tY = Geo.getGroundHeight(tX, tZ) + 2;
        var tgt = new THREE.Vector3(tX, tY, tZ);
        var pos = roamPos.clone();
        if (pos.distanceTo(tgt) < 26) {
          pos.set(tX - fwdX * 65, Math.max(pos.y + 20, tY + 28), tZ - fwdZ * 65);
        }
        syncOrbitSphericalFromCamera(pos, tgt);
        applyOrbitTransform();
      }
      syncModeAndPresetUI();
    }

    // -------------------------------------------------------------------------
    // 2. 输入事件（鼠标拖拽旋转/平移、滚轮缩放、WASD/方向键/QE漫游、F键切换）
    // -------------------------------------------------------------------------
    var dragState = { active: false, action: null, lastX: 0, lastY: 0 };
    var keysPressed = Object.create(null);

    canvas.addEventListener('contextmenu', function (e) {
      e.preventDefault();
    });

    canvas.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 && e.button !== 2) return;
      flyAnim = null;
      dragState.active = true;
      dragState.lastX = e.clientX;
      dragState.lastY = e.clientY;
      if (mode === 'roam') {
        dragState.action = 'look';
      } else if (e.button === 2 || e.shiftKey) {
        dragState.action = 'pan';
      } else {
        dragState.action = 'rotate';
      }
      if (canvas.setPointerCapture) {
        try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      }
    });

    window.addEventListener('pointermove', function (e) {
      if (!dragState.active) return;
      var dx = e.clientX - dragState.lastX;
      var dy = e.clientY - dragState.lastY;
      dragState.lastX = e.clientX;
      dragState.lastY = e.clientY;

      if (mode === 'roam') {
        desiredYaw -= dx * 0.0042;
        desiredPitch = Geo.clamp(desiredPitch - dy * 0.0042, -1.35, 1.35);
        return;
      }

      if (dragState.action === 'rotate') {
        desiredTheta -= dx * 0.0055;
        desiredPhi = Geo.clamp(desiredPhi - dy * 0.0055, 0.08, 1.42);
      } else if (dragState.action === 'pan') {
        var panScale = desiredDistance * 0.00145;
        var rightX = Math.cos(desiredTheta);
        var rightZ = -Math.sin(desiredTheta);
        var fwdX = -Math.sin(desiredTheta);
        var fwdZ = -Math.cos(desiredTheta);
        desiredTarget.x = Geo.clamp(
          desiredTarget.x - rightX * dx * panScale + fwdX * dy * panScale,
          -2600,
          2600
        );
        desiredTarget.z = Geo.clamp(
          desiredTarget.z - rightZ * dx * panScale + fwdZ * dy * panScale,
          -2600,
          2600
        );
        desiredTarget.y = Geo.getGroundHeight(desiredTarget.x, desiredTarget.z);
      }
    });

    function endDrag(e) {
      if (!dragState.active) return;
      dragState.active = false;
      dragState.action = null;
      if (canvas.releasePointerCapture && e && e.pointerId != null) {
        try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
      }
    }
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    canvas.addEventListener(
      'wheel',
      function (e) {
        e.preventDefault();
        flyAnim = null;
        var delta = e.deltaY;
        if (e.deltaMode === 1) delta *= 24;
        else if (e.deltaMode === 2) delta *= 240;

        if (mode === 'orbit') {
          desiredDistance = Geo.clamp(desiredDistance * Math.exp(delta * 0.0011), 6, 3600);
        } else {
          // 漫游模式下滚轮沿视线微移前后
          roamPoseLocked = false;
          var cosP = Math.cos(roamPitch);
          var step = -delta * 0.04;
          roamPos.x += -Math.sin(roamYaw) * cosP * step;
          roamPos.y += Math.sin(roamPitch) * step;
          roamPos.z += -Math.cos(roamYaw) * cosP * step;
          resolveRoamCollisions(roamPos);
        }
      },
      { passive: false }
    );

    window.addEventListener('keydown', function (e) {
      var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      keysPressed[e.code] = true;
      if (e.code === 'KeyF' && !e.repeat) {
        e.preventDefault();
        toggleRoamMode();
      } else if (e.code === 'Escape') {
        closeLandmarkCard();
      }
    });

    window.addEventListener('keyup', function (e) {
      keysPressed[e.code] = false;
    });

    window.addEventListener('blur', function () {
      for (var k in keysPressed) {
        keysPressed[k] = false;
      }
    });

    // -------------------------------------------------------------------------
    // 3. HUD 事件绑定、时段切换、地标卡片、指南针与 2D 迷你地图
    // -------------------------------------------------------------------------
    for (var tb = 0; tb < todButtons.length; tb++) {
      todButtons[tb].addEventListener('click', function () {
        var tod = this.getAttribute('data-tod');
        if (deps.setTimeOfDay) deps.setTimeOfDay(tod);
      });
    }

    function syncTimeOfDayUI(tod) {
      if (!todButtons) return;
      for (var i = 0; i < todButtons.length; i++) {
        var btn = todButtons[i];
        btn.classList.toggle('is-active', btn.getAttribute('data-tod') === tod);
      }
    }

    for (var pb = 0; pb < presetButtons.length; pb++) {
      presetButtons[pb].addEventListener('click', function () {
        var pid = this.getAttribute('data-preset');
        flyToPreset(pid);
      });
    }

    function syncModeAndPresetUI() {
      if (presetButtons) {
        for (var i = 0; i < presetButtons.length; i++) {
          var btn = presetButtons[i];
          btn.classList.toggle('is-active', btn.getAttribute('data-preset') === activePresetId);
        }
      }
      if (elBtnRoam) {
        elBtnRoam.classList.toggle('is-active', mode === 'roam');
        elBtnRoam.textContent = mode === 'roam' ? '退出漫游 [F]' : '自由漫游 [F]';
      }
      if (elModeBadge) {
        elModeBadge.textContent = mode === 'roam' ? '漫游模式 · WASD' : '鸟瞰轨道';
        elModeBadge.classList.toggle('is-roam', mode === 'roam');
      }
    }

    if (btnZoomIn) {
      btnZoomIn.addEventListener('click', function () {
        flyAnim = null;
        if (mode === 'orbit') desiredDistance = Geo.clamp(desiredDistance * 0.76, 6, 3600);
      });
    }
    if (btnZoomOut) {
      btnZoomOut.addEventListener('click', function () {
        flyAnim = null;
        if (mode === 'orbit') desiredDistance = Geo.clamp(desiredDistance * 1.32, 6, 3600);
      });
    }
    if (btnReset) {
      btnReset.addEventListener('click', function () {
        flyToPreset('overview');
      });
    }
    if (elBtnRoam) {
      elBtnRoam.addEventListener('click', toggleRoamMode);
    }

    if (elBtnTogglePins) {
      elBtnTogglePins.classList.add('is-active');
      elBtnTogglePins.addEventListener('click', function () {
        showLandmarkPins = !showLandmarkPins;
        this.classList.toggle('is-active', showLandmarkPins);
      });
    }
    if (elBtnToggleRoads) {
      elBtnToggleRoads.classList.add('is-active');
      elBtnToggleRoads.addEventListener('click', function () {
        showRoadLabels = !showRoadLabels;
        this.classList.toggle('is-active', showRoadLabels);
      });
    }

    // 地标详情卡
    function closeLandmarkCard() {
      selectedLandmarkId = null;
      if (elLandmarkCard) elLandmarkCard.classList.add('is-hidden');
      updatePinSelectionState();
    }

    if (elCardClose) {
      elCardClose.addEventListener('click', closeLandmarkCard);
    }
    if (elCardFocus) {
      elCardFocus.addEventListener('click', function () {
        if (selectedLandmarkId) focusLandmark(selectedLandmarkId, true);
      });
    }

    function openLandmarkCard(lm) {
      selectedLandmarkId = lm.id;
      if (!elLandmarkCard) return;
      if (elCardCode) elCardCode.textContent = lm.code;
      if (elCardCat) elCardCat.textContent = CATEGORY_LABELS[lm.category] || '地标';
      if (elCardTitle) elCardTitle.textContent = lm.name;
      if (elCardSummary) elCardSummary.textContent = lm.summary;
      if (elCardCoords) {
        elCardCoords.textContent = '坐标 X ' + Math.round(lm.x) + 'm · Z ' + Math.round(lm.z) + 'm';
      }
      elLandmarkCard.classList.remove('is-hidden');
      updatePinSelectionState();
    }

    function focusLandmark(lmId, fly) {
      var lm = Geo.getLandmarkById(lmId);
      if (!lm) return;
      openLandmarkCard(lm);
      if (!fly) return;
      if (lm.id === 'tieshan_peak') {
        flyToPreset('guoshi');
        return;
      }
      var gy = Geo.getGroundHeight(lm.x, lm.z);
      var span = Math.max(lm.halfW || 20, lm.halfD || 20);
      var dist = span >= 45
        ? Geo.clamp(span * 1.35, 65, 110)
        : Math.max(28, span * 1.45);
      var viewYaw = lm.rotationY != null ? lm.rotationY : 0;
      var azimOff = -0.38;
      var camY = gy + Math.max(14, lm.heightHint * 1.25, dist * 0.36);
      var tgtY = gy + Math.min(lm.heightHint * 0.42, 10);

      // 针对周围高密合围的洪氏爱祖祠 (L5) 与礼拜堂花果寺 (L6)，抬高机位并沿开阔来向街巷取景，防止穿入邻近屋面/骑楼
      if (lm.id === 'hong_ancestral') {
        azimOff = -0.14;
        dist = Math.max(30, span * 1.45);
        camY = gy + Math.max(18, lm.heightHint * 1.85);
        tgtY = gy + lm.heightHint * 0.45;
      } else if (lm.id === 'chapel_huaguo') {
        azimOff = 0.04;
        dist = Math.max(30, span * 1.55);
        camY = gy + Math.max(15, lm.heightHint * 1.40);
        tgtY = gy + lm.heightHint * 0.45;
      }

      var camX = lm.x + Math.sin(viewYaw + azimOff) * dist * 0.88;
      var camZ = lm.z + Math.cos(viewYaw + azimOff) * dist * 0.88;
      flyToPose([camX, camY, camZ], [lm.x, tgtY, lm.z], 'orbit', lm.preset || '');
    }

    // -------------------------------------------------------------------------
    // 4. 3D 投影地标浮标 & 路网标注 DOM 池
    // -------------------------------------------------------------------------
    function updatePinSelectionState() {
      for (var i = 0; i < landmarkPins.length; i++) {
        landmarkPins[i].el.classList.toggle('is-selected', landmarkPins[i].lm.id === selectedLandmarkId);
      }
    }

    if (elMarkersLayer) {
      for (var li = 0; li < Geo.LANDMARKS.length; li++) {
        (function (lm) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'landmark-pin cat-' + lm.category;
          btn.setAttribute('data-landmark-id', lm.id);
          btn.innerHTML =
            '<span class="pin-code">' + lm.code + '</span>' +
            '<span class="pin-name">' + lm.name.split('（')[0] + '</span>';
          btn.addEventListener('click', function (e) {
            e.stopPropagation();
            focusLandmark(lm.id, true);
          });
          elMarkersLayer.appendChild(btn);

          var gy = Geo.getGroundHeight(lm.x, lm.z);
          landmarkPins.push({
            lm: lm,
            el: btn,
            anchor: new THREE.Vector3(lm.x, gy + lm.heightHint + 5.5, lm.z)
          });
        })(Geo.LANDMARKS[li]);
      }

      for (var ri = 0; ri < ROAD_LABEL_SPOTS.length; ri++) {
        var rSpot = ROAD_LABEL_SPOTS[ri];
        var badge = document.createElement('div');
        badge.className = 'road-badge';
        badge.textContent = rSpot.name;
        elMarkersLayer.appendChild(badge);
        var rgy = Geo.getGroundHeight(rSpot.x, rSpot.z) + (rSpot.yOff || 4.0);
        roadBadges.push({
          spot: rSpot,
          el: badge,
          anchor: new THREE.Vector3(rSpot.x, rgy, rSpot.z)
        });
      }
    }

    function updateProjectedOverlays() {
      if (!elMarkersLayer) return;
      if (!landmarkPins || !roadBadges) return;
      var w = canvas.clientWidth || window.innerWidth;
      var h = canvas.clientHeight || window.innerHeight;
      var camPos = camera.position;

      // 地标浮标（低空/漫游模式过滤远距地标，并按视距升序做屏幕防重叠裁切）
      var isStreetLevel = mode === 'roam' || camPos.y < 30;
      var visiblePins = [];
      for (var i = 0; i < landmarkPins.length; i++) {
        var item = landmarkPins[i];
        if (!showLandmarkPins) {
          item.el.style.display = 'none';
          continue;
        }
        // 若地标对象已注册且可采样其顶部中心，精确对齐真实模型顶点
        var lmObj = context && context.landmarkers ? context.landmarkers[item.lm.id] : null;
        if (lmObj && !item.boundAnchored) {
          var box = new THREE.Box3().setFromObject(lmObj);
          if (!box.isEmpty()) {
            var ctr = box.getCenter(new THREE.Vector3());
            item.anchor.set(ctr.x, box.max.y + 4.5, ctr.z);
            item.boundAnchored = true;
          }
        }

        var pinDist = camPos.distanceTo(item.anchor);
        var isSelected = item.lm.id === selectedLandmarkId;
        if (isStreetLevel && !isSelected && pinDist > 950) {
          item.el.style.display = 'none';
          continue;
        }

        _projVec.copy(item.anchor).project(camera);
        if (_projVec.z > 1.0 || _projVec.z < -1.0) {
          item.el.style.display = 'none';
          continue;
        }
        var sx = (_projVec.x * 0.5 + 0.5) * w;
        var sy = (-_projVec.y * 0.5 + 0.5) * h;
        if (sx < -60 || sx > w + 60 || sy < 48 || sy > h - 68) {
          item.el.style.display = 'none';
          continue;
        }

        visiblePins.push({
          item: item,
          dist: pinDist,
          sx: sx,
          sy: sy,
          isSelected: isSelected
        });
      }

      visiblePins.sort(function (a, b) {
        if (a.isSelected !== b.isSelected) return a.isSelected ? -1 : 1;
        return a.dist - b.dist;
      });

      var placedPinRects = [];
      for (var vi = 0; vi < visiblePins.length; vi++) {
        var vp = visiblePins[vi];
        var shortTitle = vp.item.lm.name.split('（')[0];
        var estPinW = Math.max(124, Math.min(240, 48 + shortTitle.length * 12));
        var pinOverlap = false;
        if (!vp.isSelected) {
          for (var pi = 0; pi < placedPinRects.length; pi++) {
            var minSepX = (estPinW + placedPinRects[pi][2]) * 0.5 + 8;
            if (Math.abs(vp.sx - placedPinRects[pi][0]) < minSepX && Math.abs(vp.sy - placedPinRects[pi][1]) < 30) {
              pinOverlap = true;
              break;
            }
          }
        }
        if (pinOverlap) {
          vp.item.el.style.display = 'none';
          continue;
        }
        placedPinRects.push([vp.sx, vp.sy - 14, estPinW]);
        vp.item.el.style.display = 'inline-flex';
        vp.item.el.style.transform = 'translate3d(' + vp.sx.toFixed(1) + 'px,' + vp.sy.toFixed(1) + 'px,0) translate(-50%,-100%)';
      }

      // 路网标签（同时避让已放置的地标浮标与路网标签）
      var placedRects = [];
      for (var j = 0; j < roadBadges.length; j++) {
        var rb = roadBadges[j];
        if (!showRoadLabels) {
          rb.el.style.display = 'none';
          continue;
        }
        var distToCam = camPos.distanceTo(rb.anchor);
        if (distToCam > 2400 || distToCam < 22) {
          rb.el.style.display = 'none';
          continue;
        }
        _projVec.copy(rb.anchor).project(camera);
        if (_projVec.z > 1.0 || _projVec.z < -1.0) {
          rb.el.style.display = 'none';
          continue;
        }
        var rx = (_projVec.x * 0.5 + 0.5) * w;
        var ry = (-_projVec.y * 0.5 + 0.5) * h;
        if (rx < 60 || rx > w - 60 || ry < 70 || ry > h - 90) {
          rb.el.style.display = 'none';
          continue;
        }
        var estBadgeW = Math.max(76, 20 + rb.spot.name.length * 11);
        var overlap = false;
        for (var pi2 = 0; pi2 < placedPinRects.length; pi2++) {
          var pinSepX = (estBadgeW + placedPinRects[pi2][2]) * 0.5 + 6;
          if (Math.abs(rx - placedPinRects[pi2][0]) < pinSepX && Math.abs(ry - placedPinRects[pi2][1]) < 28) {
            overlap = true;
            break;
          }
        }
        if (!overlap) {
          for (var p = 0; p < placedRects.length; p++) {
            if (Math.abs(rx - placedRects[p][0]) < 96 && Math.abs(ry - placedRects[p][1]) < 32) {
              overlap = true;
              break;
            }
          }
        }
        if (overlap) {
          rb.el.style.display = 'none';
          continue;
        }
        placedRects.push([rx, ry]);
        rb.el.style.display = 'block';
        rb.el.style.opacity = distToCam > 1900 ? '0.55' : '0.92';
        rb.el.style.transform = 'translate3d(' + rx.toFixed(1) + 'px,' + ry.toFixed(1) + 'px,0) translate(-50%,-50%)';
      }
    }

    // -------------------------------------------------------------------------
    // 5. 2D 迷你地图静态底图缓存 + 动态相机视锥绘制
    // -------------------------------------------------------------------------
    function worldToMap(wx, wz) {
      return [
        ((wx - mapCenterX) / (mapHalfSpan * 2) + 0.5) * mapSize,
        ((wz - mapCenterZ) / (mapHalfSpan * 2) + 0.5) * mapSize
      ];
    }

    function drawMapPolygon(ctx, pts) {
      if (!pts || pts.length < 3) return;
      ctx.beginPath();
      for (var i = 0; i < pts.length; i++) {
        var mp = worldToMap(pts[i][0], pts[i][1]);
        if (i === 0) ctx.moveTo(mp[0], mp[1]);
        else ctx.lineTo(mp[0], mp[1]);
      }
      ctx.closePath();
    }

    function drawMapPolyline(ctx, pts) {
      if (!pts || pts.length < 2) return;
      ctx.beginPath();
      for (var i = 0; i < pts.length; i++) {
        var mp = worldToMap(pts[i][0], pts[i][1]);
        if (i === 0) ctx.moveTo(mp[0], mp[1]);
        else ctx.lineTo(mp[0], mp[1]);
      }
      ctx.stroke();
    }

    function ensureStaticMinimap() {
      if (staticMapCanvas) return staticMapCanvas;
      staticMapCanvas = document.createElement('canvas');
      staticMapCanvas.width = mapSize * 2;
      staticMapCanvas.height = mapSize * 2;
      var ctx = staticMapCanvas.getContext('2d');
      ctx.scale(2, 2);

      // 背景底色
      ctx.fillStyle = '#0e1722';
      ctx.fillRect(0, 0, mapSize, mapSize);

      // 统一世界坐标网格（与 worldToMap 同中心与跨度）
      var minX = mapCenterX - mapHalfSpan;
      var maxX = mapCenterX + mapHalfSpan;
      var minZ = mapCenterZ - mapHalfSpan;
      var maxZ = mapCenterZ + mapHalfSpan;
      ctx.strokeStyle = 'rgba(130, 170, 210, 0.09)';
      ctx.lineWidth = 0.7;
      for (var gx = -1500; gx <= 2000; gx += 500) {
        var p0 = worldToMap(gx, minZ);
        var p1 = worldToMap(gx, maxZ);
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        ctx.lineTo(p1[0], p1[1]);
        ctx.stroke();
      }
      for (var gz = -1500; gz <= 2000; gz += 500) {
        var q0 = worldToMap(minX, gz);
        var q1 = worldToMap(maxX, gz);
        ctx.beginPath();
        ctx.moveTo(q0[0], q0[1]);
        ctx.lineTo(q1[0], q1[1]);
        ctx.stroke();
      }

      // OSM 土地利用区块（住宅区 / 学校 / 医院商业 / 公园绿地）
      var landuses = Geo.LANDUSES || [];
      var luStyles = {
        residential: { fill: 'rgba(196, 172, 134, 0.14)', stroke: 'rgba(196, 172, 134, 0.24)' },
        school: { fill: 'rgba(226, 120, 72, 0.22)', stroke: 'rgba(226, 120, 72, 0.42)' },
        hospital: { fill: 'rgba(72, 160, 220, 0.22)', stroke: 'rgba(72, 160, 220, 0.42)' },
        commercial: { fill: 'rgba(72, 160, 220, 0.20)', stroke: 'rgba(72, 160, 220, 0.36)' },
        park: { fill: 'rgba(46, 146, 98, 0.34)', stroke: 'rgba(66, 182, 124, 0.46)' }
      };
      for (var lui = 0; lui < landuses.length; lui++) {
        var lu = landuses[lui];
        var lpts = lu.pts || lu.points;
        if (!lpts || lpts.length < 3) continue;
        var st = luStyles[lu.type] || luStyles.residential;
        drawMapPolygon(ctx, lpts);
        ctx.fillStyle = st.fill;
        ctx.fill();
        ctx.strokeStyle = st.stroke;
        ctx.lineWidth = 0.6;
        ctx.stroke();
      }

      // 榕江南河真实变宽水体多边形 (RIVER_POLY)
      if (Geo.RIVER_POLY && Geo.RIVER_POLY.length >= 3) {
        drawMapPolygon(ctx, Geo.RIVER_POLY);
        ctx.fillStyle = '#1e5f78';
        ctx.fill();
        ctx.strokeStyle = '#2d7e9c';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      // 双水夹城湖东溪流（南北分段，不穿云湖）
      ctx.strokeStyle = '#256e87';
      ctx.lineWidth = Math.max(1.3, ((Geo.CANAL_HALF_WIDTH * 2) / (mapHalfSpan * 2)) * mapSize);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (Geo.CANAL_SEGMENTS) {
        if (Geo.CANAL_SEGMENTS.south) drawMapPolyline(ctx, Geo.CANAL_SEGMENTS.south);
        if (Geo.CANAL_SEGMENTS.north) drawMapPolyline(ctx, Geo.CANAL_SEGMENTS.north);
      }

      // 云湖外轮廓 + 湖心岛 + 双古桥
      if (Geo.YUNHU && Geo.YUNHU.outerPoly) {
        drawMapPolygon(ctx, Geo.YUNHU.outerPoly);
        ctx.fillStyle = '#2a89a3';
        ctx.fill();
        ctx.strokeStyle = '#3ea9c4';
        ctx.lineWidth = 0.75;
        ctx.stroke();

        if (Geo.YUNHU.islandPoly) {
          drawMapPolygon(ctx, Geo.YUNHU.islandPoly);
          ctx.fillStyle = '#3b8259';
          ctx.fill();
        }
        if (Geo.YUNHU.northBridge) {
          ctx.strokeStyle = '#f0c070';
          ctx.lineWidth = 1.3;
          drawMapPolyline(ctx, Geo.YUNHU.northBridge);
        }
        if (Geo.YUNHU.nineTurnBridge) {
          ctx.strokeStyle = '#e66b52';
          ctx.lineWidth = 1.2;
          drawMapPolyline(ctx, Geo.YUNHU.nineTurnBridge);
        }
      }

      // OSM 次级街巷网
      var minorRoads = Geo.OSM_MINOR_ROADS || [];
      ctx.strokeStyle = 'rgba(160, 180, 200, 0.22)';
      ctx.lineWidth = 0.65;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (var mi = 0; mi < minorRoads.length; mi++) {
        var mpts = minorRoads[mi].pts || minorRoads[mi].points;
        if (mpts && mpts.length >= 2) {
          drawMapPolyline(ctx, mpts);
        }
      }

      // 分级主干路网与跨江/跨溪桥（先画普通道路，后画桥梁）
      for (var pass = 0; pass < 2; pass++) {
        for (var ri = 0; ri < Geo.ROADS.length; ri++) {
          var rd = Geo.ROADS[ri];
          if ((pass === 0 && rd.isBridge) || (pass === 1 && !rd.isBridge)) continue;
          ctx.strokeStyle = rd.isBridge
            ? '#f0b85b'
            : (rd.tier === 1 ? '#c2d1e2' : (rd.tier === 2 ? '#8098ae' : '#c69862'));
          ctx.lineWidth = Math.max(0.95, (rd.width / (mapHalfSpan * 2)) * mapSize * 1.55);
          drawMapPolyline(ctx, rd.points);
        }
      }

      // 地标点 (L1–L12) + 东南远景铁山方位标记 (P1)
      for (var li = 0; li < Geo.LANDMARKS.length; li++) {
        var lm = Geo.LANDMARKS[li];
        if (lm.category === 'mountain') continue;
        var lmp = worldToMap(lm.x, lm.z);
        ctx.fillStyle = '#f6c453';
        ctx.beginPath();
        ctx.arc(lmp[0], lmp[1], 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(10, 16, 24, 0.85)';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(145, 205, 125, 0.88)';
      ctx.font = '600 9px sans-serif';
      ctx.fillText('▲铁山↘', mapSize - 38, mapSize - 6);

      return staticMapCanvas;
    }

    if (elMinimap) {
      elMinimap.width = mapSize * 2;
      elMinimap.height = mapSize * 2;
      elMinimap.addEventListener('click', function (e) {
        var rect = elMinimap.getBoundingClientRect();
        var u = (e.clientX - rect.left) / rect.width;
        var v = (e.clientY - rect.top) / rect.height;
        var wx = Geo.clamp(mapCenterX + (u * 2 - 1) * mapHalfSpan, -2400, 2400);
        var wz = Geo.clamp(mapCenterZ + (v * 2 - 1) * mapHalfSpan, -2400, 2400);
        flyAnim = null;
        if (mode === 'orbit') {
          desiredTarget.set(wx, Geo.getGroundHeight(wx, wz), wz);
        } else {
          roamPos.set(wx, getFloorSurfaceY(wx, wz, roamPos.y) + 12, wz);
          resolveRoamCollisions(roamPos);
        }
      });
    }

    function updateHudWidgets() {
      camera.getWorldDirection(_fwdVec);
      var headingRad = Math.atan2(_fwdVec.x, -_fwdVec.z);

      if (elCompassDial) {
        elCompassDial.style.transform = 'rotate(' + (-headingRad).toFixed(4) + 'rad)';
      }

      if (elCoords) {
        var p = camera.position;
        if (mode === 'roam') {
          elCoords.textContent =
            'X ' + Math.round(p.x) + 'm · Z ' + Math.round(p.z) + 'm · 高度 ' + p.y.toFixed(1) + 'm';
        } else {
          elCoords.textContent =
            '目标 (' + Math.round(orbitTarget.x) + ', ' + Math.round(orbitTarget.z) + ') · 视距 ' + Math.round(distance) + 'm';
        }
      }

      if (elMinimap) {
        var ctx = elMinimap.getContext('2d');
        var bg = ensureStaticMinimap();
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, elMinimap.width, elMinimap.height);
        ctx.drawImage(bg, 0, 0);
        ctx.scale(2, 2);

        var camM = worldToMap(camera.position.x, camera.position.z);
        var cx = Geo.clamp(camM[0], 4, mapSize - 4);
        var cy = Geo.clamp(camM[1], 4, mapSize - 4);

        // 视锥扇形
        var mapAngle = headingRad - Math.PI * 0.5;
        ctx.fillStyle = 'rgba(72, 206, 255, 0.24)';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, 24, mapAngle - 0.44, mapAngle + 0.44);
        ctx.closePath();
        ctx.fill();

        // Orbit 目标连线与光标
        if (mode === 'orbit') {
          var tgtM = worldToMap(orbitTarget.x, orbitTarget.z);
          var tx = Geo.clamp(tgtM[0], 3, mapSize - 3);
          var ty = Geo.clamp(tgtM[1], 3, mapSize - 3);
          ctx.strokeStyle = 'rgba(255, 210, 110, 0.55)';
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.strokeStyle = '#ffd46b';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(tx, ty, 3.2, 0, Math.PI * 2);
          ctx.stroke();
        }

        // 相机点
        ctx.fillStyle = '#48ceff';
        ctx.beginPath();
        ctx.arc(cx, cy, 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.restore();
      }
    }

    // -------------------------------------------------------------------------
    // 6. 帧更新与对外状态接口
    // -------------------------------------------------------------------------
    function update(dt) {
      var safeDt = Math.min(Math.max(dt || 0.016, 0.001), 0.1);

      if (flyAnim) {
        flyAnim.elapsed += safeDt;
        var u = Math.min(1, flyAnim.elapsed / flyAnim.duration);
        var ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;

        var curPos = new THREE.Vector3().lerpVectors(flyAnim.startPos, flyAnim.endPos, ease);
        var curTgt = new THREE.Vector3().lerpVectors(flyAnim.startTgt, flyAnim.endTgt, ease);

        if (flyAnim.targetMode === 'roam') {
          resolveRoamCollisions(curPos);
          syncRoamFromLook(curPos, curTgt);
          applyRoamTransform();
        } else {
          syncOrbitSphericalFromCamera(curPos, curTgt);
          applyOrbitTransform();
        }

        if (u >= 1) {
          flyAnim = null;
        }
      } else if (mode === 'orbit') {
        var damp = 1 - Math.exp(-11 * safeDt);
        var rotDamp = 1 - Math.exp(-13 * safeDt);
        orbitTarget.lerp(desiredTarget, damp);
        distance += (desiredDistance - distance) * damp;
        theta += (desiredTheta - theta) * rotDamp;
        phi += (desiredPhi - phi) * rotDamp;
        applyOrbitTransform();
      } else {
        var lookDamp = 1 - Math.exp(-16 * safeDt);
        roamYaw += (desiredYaw - roamYaw) * lookDamp;
        roamPitch += (desiredPitch - roamPitch) * lookDamp;

        var moveF = 0;
        var moveR = 0;
        var moveU = 0;
        if (keysPressed.KeyW || keysPressed.ArrowUp) moveF += 1;
        if (keysPressed.KeyS || keysPressed.ArrowDown) moveF -= 1;
        if (keysPressed.KeyD || keysPressed.ArrowRight) moveR += 1;
        if (keysPressed.KeyA || keysPressed.ArrowLeft) moveR -= 1;
        if (keysPressed.KeyE || keysPressed.Space) moveU += 1;
        if (keysPressed.KeyQ || keysPressed.KeyC) moveU -= 1;

        if (moveF !== 0 || moveR !== 0 || moveU !== 0) {
          roamPoseLocked = false;
          var hLen = Math.hypot(moveF, moveR);
          if (hLen > 0) {
            moveF /= hLen;
            moveR /= hLen;
          }
          var sprint = keysPressed.ShiftLeft || keysPressed.ShiftRight ? 2.2 : 1.0;
          var hSpeed = 28 * sprint * safeDt;
          var vSpeed = 18 * sprint * safeDt;

          var fwdX = -Math.sin(roamYaw);
          var fwdZ = -Math.cos(roamYaw);
          var rightX = Math.cos(roamYaw);
          var rightZ = -Math.sin(roamYaw);

          var dx = (fwdX * moveF + rightX * moveR) * hSpeed;
          var dz = (fwdZ * moveF + rightZ * moveR) * hSpeed;
          var dy = moveU * vSpeed;

          var steps = Math.min(32, Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.4)));
          var stepX = dx / steps;
          var stepZ = dz / steps;
          var stepY = dy / steps;

          for (var s = 0; s < steps; s++) {
            roamPos.x += stepX;
            roamPos.z += stepZ;
            roamPos.y += stepY;
            var minFloorY = getFloorSurfaceY(roamPos.x, roamPos.z, roamPos.y) + 2.0;
            if (roamPos.y < minFloorY) roamPos.y = minFloorY;
            if (roamPos.y > 160) roamPos.y = 160;
            resolveRoamCollisions(roamPos);
          }
        } else if (!roamPoseLocked) {
          resolveRoamCollisions(roamPos);
        }
        applyRoamTransform();
      }

      updateHudWidgets();
      updateProjectedOverlays();
    }

    function getCameraState() {
      var p = camera.position;
      var tgt;
      var dist;
      if (mode === 'roam') {
        var cosP = Math.cos(roamPitch);
        tgt = [
          p.x - Math.sin(roamYaw) * cosP * 30,
          p.y + Math.sin(roamPitch) * 30,
          p.z - Math.cos(roamYaw) * cosP * 30
        ];
        dist = 30;
      } else {
        tgt = [orbitTarget.x, orbitTarget.y, orbitTarget.z];
        dist = Math.hypot(p.x - orbitTarget.x, p.y - orbitTarget.y, p.z - orbitTarget.z);
      }
      return {
        mode: mode,
        position: [p.x, p.y, p.z],
        target: tgt,
        distance: dist,
        fov: camera.fov
      };
    }

    function getShadowFocus() {
      if (mode === 'orbit') {
        return [orbitTarget.x, orbitTarget.y, orbitTarget.z];
      }
      return [
        roamPos.x - Math.sin(roamYaw) * 150,
        roamPos.y,
        roamPos.z - Math.cos(roamYaw) * 150
      ];
    }

    function isValidVec3Array(arr) {
      return (
        arr &&
        typeof arr.length === 'number' &&
        arr.length >= 3 &&
        Number.isFinite(arr[0]) &&
        Number.isFinite(arr[1]) &&
        Number.isFinite(arr[2])
      );
    }

    function setCameraPose(posArr, tgtArr, modeOpt) {
      if (!isValidVec3Array(posArr) || !isValidVec3Array(tgtArr)) {
        return { ok: false };
      }
      if (modeOpt != null && modeOpt !== 'orbit' && modeOpt !== 'roam') {
        return { ok: false };
      }
      flyAnim = null;
      activePresetId = '';
      mode = modeOpt === 'roam' ? 'roam' : 'orbit';

      var pos = new THREE.Vector3(posArr[0], posArr[1], posArr[2]);
      var tgt = new THREE.Vector3(tgtArr[0], tgtArr[1], tgtArr[2]);
      if (pos.distanceToSquared(tgt) < 1e-4) {
        tgt.z -= 1.0;
      }

      if (mode === 'roam') {
        roamPoseLocked = true;
        syncRoamFromLook(pos, tgt);
        applyRoamTransform();
      } else {
        roamPoseLocked = false;
        syncOrbitSphericalFromCamera(pos, tgt);
        applyOrbitTransform();
      }
      syncModeAndPresetUI();
      updateHudWidgets();
      updateProjectedOverlays();
      return {
        ok: true,
        cameraState: getCameraState()
      };
    }

    // 初始化默认视角（在所有 DOM 池、投影向量与迷你地图初始化完成后执行）
    setPresetImmediate('overview');
    updateHudWidgets();

    return {
      update: update,
      getCameraState: getCameraState,
      getShadowFocus: getShadowFocus,
      flyToPreset: flyToPreset,
      setPresetImmediate: setPresetImmediate,
      setCameraPose: setCameraPose,
      syncTimeOfDayUI: syncTimeOfDayUI
    };
  }

  MianhuApp.CameraUI = {
    init: init
  };
})(typeof window !== 'undefined' ? window : globalThis);
