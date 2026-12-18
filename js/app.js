(function (global) {
  'use strict';

  var MianhuApp = (global.MianhuApp = global.MianhuApp || {});

  function bootstrap() {
    var THREE = global.THREE;
    var Geo = MianhuApp.Geo;
    var Textures = MianhuApp.Textures;
    var canvas = document.getElementById('town-canvas');
    if (!THREE || !Geo || !Textures || !canvas) return;

    var width = canvas.clientWidth || window.innerWidth || 1280;
    var height = canvas.clientHeight || window.innerHeight || 720;

    var renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);

    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(48, width / height, 1.5, 16000);

    var state = {
      timeOfDay: 'afternoon',
      renderer: renderer,
      shadowFocus: [320, 8, 120]
    };

    var context = {
      geo: Geo,
      textures: Textures,
      landmarkers: {},
      timeOfDay: state.timeOfDay,
      renderer: renderer
    };

    var allColliders = [];
    var allLights = [];
    var allEmissives = [];
    var updaters = [];

    function registerModuleResult(res) {
      if (!res) return;
      if (res.colliders && res.colliders.length) {
        for (var i = 0; i < res.colliders.length; i++) {
          allColliders.push(res.colliders[i]);
        }
      }
      if (res.nightEmitters) {
        if (res.nightEmitters.lights) {
          for (var li = 0; li < res.nightEmitters.lights.length; li++) {
            allLights.push(res.nightEmitters.lights[li]);
          }
        }
        if (res.nightEmitters.emissiveMaterials) {
          for (var ei = 0; ei < res.nightEmitters.emissiveMaterials.length; ei++) {
            allEmissives.push(res.nightEmitters.emissiveMaterials[ei]);
          }
        }
      }
      if (typeof res.update === 'function') {
        updaters.push(res.update);
      }
    }

    // 依序装配五大建筑与环境模块
    registerModuleResult(MianhuApp.TerrainWater && MianhuApp.TerrainWater.build(scene, context));
    registerModuleResult(MianhuApp.RoadsBridges && MianhuApp.RoadsBridges.build(scene, context));
    registerModuleResult(MianhuApp.Landmarks && MianhuApp.Landmarks.build(scene, context));
    registerModuleResult(MianhuApp.Districts && MianhuApp.Districts.build(scene, context));
    var envRes = MianhuApp.Environment && MianhuApp.Environment.build(scene, context);
    registerModuleResult(envRes);

    var cameraUI = MianhuApp.CameraUI.init({
      geo: Geo,
      scene: scene,
      camera: camera,
      renderer: renderer,
      canvas: canvas,
      context: context,
      colliders: allColliders,
      getTimeOfDay: function () {
        return state.timeOfDay;
      },
      setTimeOfDay: setTimeOfDay
    });

    function applyNightEmitters(tod) {
      var isDusk = tod === 'dusk';
      for (var i = 0; i < allLights.length; i++) {
        var lt = allLights[i];
        var targetInt = lt.userData && lt.userData.duskIntensity != null ? lt.userData.duskIntensity : 2.5;
        lt.intensity = isDusk ? targetInt : 0;
        lt.visible = isDusk;
      }
      for (var j = 0; j < allEmissives.length; j++) {
        var em = allEmissives[j];
        if (em && em.material) {
          em.material.emissiveIntensity = isDusk ? em.duskIntensity : em.dayIntensity;
        }
      }
    }

    function setTimeOfDay(mode) {
      if (mode !== 'afternoon' && mode !== 'daylight' && mode !== 'dusk') {
        return false;
      }
      state.timeOfDay = mode;
      context.timeOfDay = mode;
      applyNightEmitters(mode);
      if (envRes && typeof envRes.applyTimeOfDay === 'function') {
        envRes.applyTimeOfDay(mode, renderer);
      }
      for (var i = 0; i < updaters.length; i++) {
        updaters[i](elapsedTime, 0, state);
      }
      if (cameraUI && cameraUI.syncTimeOfDayUI) {
        cameraUI.syncTimeOfDayUI(mode);
      }
      renderer.render(scene, camera);
      return true;
    }

    // 统计静态场景网格数与三角面数
    var cachedSceneCounts = null;
    function computeSceneCounts() {
      if (cachedSceneCounts) return cachedSceneCounts;
      var meshes = 0;
      var triangles = 0;
      scene.traverse(function (obj) {
        if (!obj.isMesh) return;
        meshes++;
        var geo = obj.geometry;
        if (!geo) return;
        var triPerInst = 0;
        if (geo.index) {
          triPerInst = geo.index.count / 3;
        } else if (geo.attributes && geo.attributes.position) {
          triPerInst = geo.attributes.position.count / 3;
        }
        var count = obj.isInstancedMesh ? obj.count : 1;
        triangles += Math.round(triPerInst * count);
      });
      cachedSceneCounts = { meshCount: meshes, triangleCount: triangles };
      return cachedSceneCounts;
    }

    function handleResize() {
      var w = canvas.clientWidth || window.innerWidth || 1280;
      var h = canvas.clientHeight || window.innerHeight || 720;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
    }
    window.addEventListener('resize', handleResize);

    // 初始时段与首帧同步渲染
    var elapsedTime = 0;
    applyNightEmitters(state.timeOfDay);
    cameraUI.syncTimeOfDayUI(state.timeOfDay);
    state.shadowFocus = cameraUI.getShadowFocus();
    for (var ui = 0; ui < updaters.length; ui++) {
      updaters[ui](0, 0.016, state);
    }
    renderer.render(scene, camera);

    // 诊断接口所需复用对象
    var _projScreenMat = new THREE.Matrix4();
    var _frustum = new THREE.Frustum();
    var _tmpBox = new THREE.Box3();
    var _corner = new THREE.Vector3();

    var debugApi = {
      ready: true,
      getCameraState: function () {
        return cameraUI.getCameraState();
      },
      getSceneStats: function () {
        var counts = computeSceneCounts();
        if (!renderer.info || !renderer.info.render || renderer.info.render.calls === 0) {
          renderer.render(scene, camera);
        }
        var lmIds = [];
        for (var i = 0; i < Geo.LANDMARKS.length; i++) {
          lmIds.push(Geo.LANDMARKS[i].id);
        }
        return {
          meshCount: counts.meshCount,
          triangleCount: counts.triangleCount,
          triangles: counts.triangleCount,
          drawCalls: renderer.info.render.calls,
          landmarkCount: Geo.LANDMARKS.length,
          colliderCount: allColliders.length,
          landmarkIds: lmIds,
          presetIds: Object.keys(Geo.PRESETS),
          timeOfDay: state.timeOfDay
        };
      },
      getGeoOrigin: function () {
        return {
          lat: Geo.ORIGIN.lat,
          lon: Geo.ORIGIN.lon,
          mPerLat: Geo.ORIGIN.mPerLat,
          mPerLon: Geo.ORIGIN.mPerLon
        };
      },
      flyToPreset: function (presetId) {
        return cameraUI.flyToPreset(presetId);
      },
      setPresetImmediate: function (presetId) {
        var ok = cameraUI.setPresetImmediate(presetId);
        if (ok) {
          state.shadowFocus = cameraUI.getShadowFocus();
          for (var i = 0; i < updaters.length; i++) {
            updaters[i](elapsedTime, 0, state);
          }
          renderer.render(scene, camera);
        }
        return ok;
      },
      setTimeOfDay: function (mode) {
        return setTimeOfDay(mode);
      },
      getLandmarkScreenBounds: function (id) {
        var obj = context.landmarkers[id];
        if (!obj) return null;

        obj.updateWorldMatrix(true, true);
        _tmpBox.setFromObject(obj);
        if (_tmpBox.isEmpty()) return null;

        camera.updateMatrixWorld();
        camera.updateProjectionMatrix();
        _projScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        _frustum.setFromProjectionMatrix(_projScreenMat);

        if (!_frustum.intersectsBox(_tmpBox)) {
          return {
            visible: false,
            x: 0,
            y: 0,
            left: 0,
            top: 0,
            width: 0,
            height: 0
          };
        }

        var cw = canvas.clientWidth || window.innerWidth;
        var ch = canvas.clientHeight || window.innerHeight;
        var xs = [_tmpBox.min.x, _tmpBox.max.x];
        var ys = [_tmpBox.min.y, _tmpBox.max.y];
        var zs = [_tmpBox.min.z, _tmpBox.max.z];

        var minPx = Infinity;
        var maxPx = -Infinity;
        var minPy = Infinity;
        var maxPy = -Infinity;

        for (var ix = 0; ix < 2; ix++) {
          for (var iy = 0; iy < 2; iy++) {
            for (var iz = 0; iz < 2; iz++) {
              _corner.set(xs[ix], ys[iy], zs[iz]);
              _corner.applyMatrix4(camera.matrixWorldInverse);
              if (_corner.z > -camera.near) {
                _corner.z = -camera.near;
              }
              _corner.applyMatrix4(camera.projectionMatrix);
              var px = (_corner.x * 0.5 + 0.5) * cw;
              var py = (-_corner.y * 0.5 + 0.5) * ch;
              if (px < minPx) minPx = px;
              if (px > maxPx) maxPx = px;
              if (py < minPy) minPy = py;
              if (py > maxPy) maxPy = py;
            }
          }
        }

        var left = Geo.clamp(minPx, 0, cw);
        var right = Geo.clamp(maxPx, 0, cw);
        var top = Geo.clamp(minPy, 0, ch);
        var bottom = Geo.clamp(maxPy, 0, ch);
        var bw = Math.max(0, right - left);
        var bh = Math.max(0, bottom - top);

        return {
          visible: bw > 0 && bh > 0,
          x: left + bw * 0.5,
          y: top + bh * 0.5,
          left: left,
          top: top,
          width: bw,
          height: bh
        };
      }
    };

    global.__MIANHU_DEBUG__ = debugApi;

    // -------------------------------------------------------------------------
    // 主渲染循环
    // -------------------------------------------------------------------------
    var lastTime = performance.now();
    function frame(now) {
      var dt = Math.min((now - lastTime) * 0.001, 0.08);
      lastTime = now;
      elapsedTime += dt;

      cameraUI.update(dt);
      state.shadowFocus = cameraUI.getShadowFocus();

      for (var i = 0; i < updaters.length; i++) {
        updaters[i](elapsedTime, dt, state);
      }

      renderer.render(scene, camera);
      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(typeof window !== 'undefined' ? window : globalThis);
