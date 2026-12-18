(function (global) {
  'use strict';

  var MianhuApp = (global.MianhuApp = global.MianhuApp || {});

  // ---------------------------------------------------------------------------
  // 1. 共享拓扑交叉口节点 (NODES) —— 全部道路必须直接引用此真值表
  // ---------------------------------------------------------------------------
  var NODES = {
    // 沿江路 & 跨江通道节点 (全部位于榕江南河 SE 岸 85m + 32m = 117m 之外)
    YANJIANG_SW:        [-1240,  160],
    YANJIANG_W:         [ -930, -180],
    YANJIANG_JIEFANG:   [ -680, -400],
    YANJIANG_RAMP_LINK: [ -655, -490],
    YANJIANG_BRIDGE:    [ -630, -580],
    YANJIANG_NW:        [ -340, -830],
    YANJIANG_N:         [ -120, -960],
    YANJIANG_NE:        [  560, -1160],
    YANJIANG_E:         [ 1320, -1380],

    BRIDGE_S_RAMP:      [ -540, -485],
    BRIDGE_S_ABUT:      [ -630, -580],
    BRIDGE_N_ABUT:      [ -850, -805],
    BRIDGE_N_RAMP:      [ -965, -920],

    S237_NE_RAMP_S:     [ 1460, -1280],
    S237_NE_ABUT_S:     [ 1430, -1400],
    S237_NE_ABUT_N:     [ 1360, -1660],
    S237_NE_RAMP_N:     [ 1330, -1780],

    // 老城核心街巷节点
    DATIE_N:            [ -165, -475],
    DATIE_JIEFANG:      [ -140, -315],
    NANMEN_JIEFANG:     [  -55, -302],
    JIEFANG_E:          [  255, -255],

    // 道江路东西向主轴（严格位于云湖及古建群北侧）
    HUANCHENG_DAOJIANG: [ -580,   10],
    NANMEN_DAOJIANG:    [   10,   30],
    HUXI_DAOJIANG:      [  255,   40],
    HUDONG_DAOJIANG:    [  615,   55],
    XINGHUA_DAOJIANG:   [  960,   70],
    DAOJIANG_E_OUT:     [ 1550,   95],

    // 兴道街 & 云湖周边节点
    NANMEN_XINGDAO:     [   30,  285],
    XINGDAO_HUXI:       [  255,  285],

    // 迎宾路 & 棉湖大道 & 兴华路节点
    YINGBIN_W_OUT:      [-2200,  650],
    YINGBIN_SW:         [-1240,  480],
    YINGBIN_RING:       [ -580,  420],
    YINGBIN_MIANHU:     [ -240,  480],
    HUXI_MIANHU:        [  255,  530],
    HUDONG_MIANHU:      [  615,  580],
    XINGHUA_MIANHU:     [  960,  625],
    MIANHU_E_OUT:       [ 1550,  690],
    S237_E_OUT:         [ 2500,  820],
    XINGHUA_S:          [  960, 1080]
  };

  // ---------------------------------------------------------------------------
  // 2. 水系真值定义 (榕江南河、云湖、鲤鱼沟)
  // ---------------------------------------------------------------------------
  var RIVER_POINTS = [
    [-2600,  1100],
    [-1500,   200],
    [-1050,  -280],
    [ -740,  -680],
    [ -280, -1040],
    [  450, -1260],
    [ 1400, -1530],
    [ 2600, -1920]
  ];
  var RIVER_HALF_WIDTH = 85;
  var RIVER_WATER_Y = -1.2;
  var RIVER_BED_Y = -4.0;
  var EMBANKMENT_CREST_Y = 2.6;
  var EMBANKMENT_SLOPE_WIDTH = 28;
  var URBAN_BASE_Y = 1.0;

  // 对河道折线拐角作平滑圆角采样，确保河岸曲线自然顺滑同时严格保持沿江节点 > 122m 净距
  function buildFilletedPolyline(pts, radius, steps) {
    var out = [pts[0].slice()];
    for (var i = 1; i < pts.length - 1; i++) {
      var a = pts[i - 1], b = pts[i], c = pts[i + 1];
      var d1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
      var d2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      var r1 = Math.min(radius, d1 * 0.25);
      var r2 = Math.min(radius, d2 * 0.25);
      var p1x = b[0] + ((a[0] - b[0]) / d1) * r1;
      var p1z = b[1] + ((a[1] - b[1]) / d1) * r1;
      var p2x = b[0] + ((c[0] - b[0]) / d2) * r2;
      var p2z = b[1] + ((c[1] - b[1]) / d2) * r2;
      for (var s = 0; s <= steps; s++) {
        var t = s / steps;
        var it = 1 - t;
        out.push([
          it * it * p1x + 2 * it * t * b[0] + t * t * p2x,
          it * it * p1z + 2 * it * t * b[1] + t * t * p2z
        ]);
      }
    }
    out.push(pts[pts.length - 1].slice());
    return out;
  }

  var RIVER_CURVE_POINTS = buildFilletedPolyline(RIVER_POINTS, 100, 10);

  // 云湖参数及有机岸线扰动（地形、水面与空间排斥共用同一公式）
  var YUNHU = {
    center: [430, 280],
    rx: 145,
    rz: 88,
    waterY: 0.35,
    bedY: -1.4,
    islands: [
      { id: 'sun_island',  name: '日岛', x: 380, z: 270, rx: 24, rz: 18, peakY: 1.85 },
      { id: 'moon_island', name: '月岛', x: 485, z: 290, rx: 20, rz: 15, peakY: 1.70 }
    ]
  };

  function getYunhuRadiusScale(theta) {
    return (
      1.0 +
      0.030 * Math.sin(3 * theta + 0.6) +
      0.018 * Math.cos(5 * theta - 0.5) +
      0.008 * Math.sin(7 * theta + 1.1)
    );
  }

  function getYunhuNormalizedRadius(x, z) {
    var dx = x - YUNHU.center[0];
    var dz = z - YUNHU.center[1];
    var theta = Math.atan2(dz, dx);
    var scale = getYunhuRadiusScale(theta);
    return Math.hypot(dx / (YUNHU.rx * scale), dz / (YUNHU.rz * scale));
  }

  // 预生成云湖多边形点集供水体网格与小地图使用
  var YUNHU_POLY = (function () {
    var pts = [];
    var count = 72;
    for (var i = 0; i < count; i++) {
      var theta = (i / count) * Math.PI * 2;
      var s = getYunhuRadiusScale(theta);
      pts.push([
        YUNHU.center[0] + Math.cos(theta) * YUNHU.rx * s,
        YUNHU.center[1] + Math.sin(theta) * YUNHU.rz * s
      ]);
    }
    return pts;
  })();

  // 鲤鱼沟北部截洪渠水系
  var LIYUGOU_POINTS = [
    [ 780, -1040],
    [1320,  -960],
    [1880,  -860]
  ];
  var LIYUGOU_HALF_WIDTH = 10;
  var LIYUGOU_WATER_Y = -0.15;

  // ---------------------------------------------------------------------------
  // 3. 道路拓扑 (ROADS) —— 引用 NODES，标注层级、宽度与桥梁引桥配置
  // ---------------------------------------------------------------------------
  var ROADS = [
    {
      id: 'yanjiang',
      name: '沿江路',
      width: 14,
      tier: 2,
      isBridge: false,
      points: [
        NODES.YANJIANG_SW,
        NODES.YANJIANG_W,
        NODES.YANJIANG_JIEFANG,
        NODES.YANJIANG_RAMP_LINK,
        NODES.YANJIANG_BRIDGE,
        NODES.YANJIANG_NW,
        NODES.YANJIANG_N,
        NODES.YANJIANG_NE,
        NODES.YANJIANG_E,
        NODES.S237_NE_ABUT_S
      ]
    },
    {
      id: 'yanjiang_yingbin_link',
      name: '沿江西南联络段',
      width: 14,
      tier: 2,
      isBridge: false,
      points: [
        NODES.YANJIANG_SW,
        NODES.YINGBIN_SW
      ]
    },
    {
      id: 'mianhu_bridge',
      name: '棉湖大桥',
      width: 18,
      tier: 1,
      isBridge: true,
      deckY: 12.2,
      spanStartIdx: 1, // BRIDGE_S_ABUT
      spanEndIdx: 2,   // BRIDGE_N_ABUT
      rampEndIdx: 3,   // BRIDGE_N_RAMP
      points: [
        NODES.BRIDGE_S_RAMP,
        NODES.BRIDGE_S_ABUT,
        NODES.BRIDGE_N_ABUT,
        NODES.BRIDGE_N_RAMP,
        [-1450, -1400]
      ]
    },
    {
      id: 's237_ne_bridge',
      name: 'S237东北跨江通道',
      width: 16,
      tier: 1,
      isBridge: true,
      deckY: 11.5,
      spanStartIdx: 1, // S237_NE_ABUT_S
      spanEndIdx: 2,   // S237_NE_ABUT_N
      rampEndIdx: 3,   // S237_NE_RAMP_N
      points: [
        NODES.S237_NE_RAMP_S,
        NODES.S237_NE_ABUT_S,
        NODES.S237_NE_ABUT_N,
        NODES.S237_NE_RAMP_N,
        [1200, -2300]
      ]
    },
    {
      id: 's237_e_out',
      name: 'S237东向省道',
      width: 16,
      tier: 1,
      isBridge: false,
      points: [
        NODES.MIANHU_E_OUT,
        NODES.S237_E_OUT
      ]
    },
    {
      id: 's238_w_out',
      name: 'S238西向省道',
      width: 16,
      tier: 1,
      isBridge: false,
      points: [
        NODES.YINGBIN_W_OUT,
        NODES.YINGBIN_SW
      ]
    },
    {
      id: 'yingbin',
      name: '迎宾路',
      width: 18,
      tier: 2,
      isBridge: false,
      points: [
        NODES.YINGBIN_SW,
        NODES.YINGBIN_RING,
        NODES.YINGBIN_MIANHU
      ]
    },
    {
      id: 'mianhu_ave',
      name: '棉湖大道',
      width: 26,
      tier: 1,
      isBridge: false,
      hasMedian: true,
      points: [
        NODES.YINGBIN_MIANHU,
        NODES.HUXI_MIANHU,
        NODES.HUDONG_MIANHU,
        NODES.XINGHUA_MIANHU,
        NODES.MIANHU_E_OUT
      ]
    },
    {
      id: 'daojiang',
      name: '道江路',
      width: 14,
      tier: 2,
      isBridge: false,
      points: [
        NODES.HUANCHENG_DAOJIANG,
        NODES.NANMEN_DAOJIANG,
        NODES.HUXI_DAOJIANG,
        NODES.HUDONG_DAOJIANG,
        NODES.XINGHUA_DAOJIANG,
        NODES.DAOJIANG_E_OUT
      ]
    },
    {
      id: 'bridge_yanjiang_link',
      name: '大桥南引道联络线',
      width: 14,
      tier: 2,
      isBridge: false,
      points: [
        NODES.YANJIANG_RAMP_LINK,
        NODES.BRIDGE_S_RAMP
      ]
    },
    {
      id: 'huancheng_w',
      name: '环城西段',
      width: 16,
      tier: 2,
      isBridge: false,
      points: [
        NODES.BRIDGE_S_RAMP,
        NODES.HUANCHENG_DAOJIANG,
        NODES.YINGBIN_RING
      ]
    },
    {
      id: 'huxi',
      name: '湖西路',
      width: 12,
      tier: 2,
      isBridge: false,
      points: [
        NODES.JIEFANG_E,
        NODES.HUXI_DAOJIANG,
        NODES.XINGDAO_HUXI,
        NODES.HUXI_MIANHU
      ]
    },
    {
      id: 'hudong',
      name: '湖东路',
      width: 12,
      tier: 2,
      isBridge: false,
      points: [
        NODES.HUDONG_DAOJIANG,
        NODES.HUDONG_MIANHU
      ]
    },
    {
      id: 'xinghua',
      name: '兴华路',
      width: 16,
      tier: 2,
      isBridge: false,
      points: [
        NODES.XINGHUA_DAOJIANG,
        NODES.XINGHUA_MIANHU,
        NODES.XINGHUA_S
      ]
    },
    {
      id: 'jiefang',
      name: '解放路',
      width: 10,
      tier: 3,
      isBridge: false,
      isHistoric: true,
      points: [
        NODES.YANJIANG_JIEFANG,
        [-410, -357],
        NODES.DATIE_JIEFANG,
        NODES.NANMEN_JIEFANG,
        NODES.JIEFANG_E
      ]
    },
    {
      id: 'datie',
      name: '打铁街',
      width: 3.5,
      tier: 3,
      isBridge: false,
      isHistoric: true,
      points: [
        NODES.DATIE_N,
        [-155, -395],
        NODES.DATIE_JIEFANG
      ]
    },
    {
      id: 'nanmen',
      name: '南门大街',
      width: 8,
      tier: 3,
      isBridge: false,
      isHistoric: true,
      points: [
        NODES.NANMEN_JIEFANG,
        NODES.NANMEN_DAOJIANG,
        NODES.NANMEN_XINGDAO
      ]
    },
    {
      id: 'xingdao',
      name: '兴道街',
      width: 8,
      tier: 3,
      isBridge: false,
      isHistoric: true,
      points: [
        NODES.NANMEN_XINGDAO,
        NODES.XINGDAO_HUXI
      ]
    }
  ];

  // ---------------------------------------------------------------------------
  // 4. 核心地标清单 (LANDMARKS) 与相机预设 (PRESETS)
  // ---------------------------------------------------------------------------
  var LANDMARKS = [
    {
      id: 'guo_mansion',
      code: 'L1',
      name: '郭氏大楼（郭氏大夫第）',
      category: 'historic',
      x: 120,
      z: 195,
      halfW: 24,
      halfD: 46,
      rotationY: Math.PI / 4,
      heightHint: 14.5,
      preset: 'guoshi',
      summary: '“百鸟朝凰”五落院堂、四条花巷、两侧从厝及“去天尺五”后琼楼，坐西北向东南望云湖与铁山笔架峰。'
    },
    {
      id: 'yongchang_temple',
      code: 'L2',
      name: '永昌古庙',
      category: 'historic',
      x: 195,
      z: 340,
      halfW: 16,
      halfD: 20,
      rotationY: Math.PI / 4,
      heightHint: 10.5,
      preset: 'guoshi',
      summary: '潮式嵌瓷飞檐古庙，石雕壁面与前埕香炉，位于兴道街南侧、湖西路西缘。'
    },
    {
      id: 'xingdao_academy',
      code: 'L3',
      name: '兴道书院（三乐堂）',
      category: 'historic',
      x: 205,
      z: 135,
      halfW: 18,
      halfD: 21,
      rotationY: 0,
      heightHint: 9.5,
      preset: 'guoshi',
      summary: '郭氏大楼东北侧书院，中西合璧砖拱正门楼内藏潮汕三合院三乐堂。'
    },
    {
      id: 'yunhu_bridge',
      code: 'L4',
      name: '云湖古桥与常月亭',
      category: 'park',
      x: 380,
      z: 270,
      halfW: 65,
      halfD: 38,
      rotationY: 0,
      heightHint: 9.0,
      preset: 'yunhu',
      summary: 'S型九曲古石桥跨云湖接日月双岛，湖心八角重檐常月亭掩映垂柳木棉。'
    },
    {
      id: 'hong_ancestral',
      code: 'L5',
      name: '洪氏爱祖祠',
      category: 'historic',
      x: -310,
      z: -90,
      halfW: 16,
      halfD: 22,
      rotationY: Math.PI / 2,
      heightHint: 9.0,
      preset: 'jiefang',
      summary: '方围老街区五开间硬山顶潮汕宗祠，坐西向东，凹形门楼与花砖壁饰精美。'
    },
    {
      id: 'chapel_huaguo',
      code: 'L6',
      name: '棉湖基督教会礼拜堂 & 花果寺',
      category: 'historic',
      x: -410,
      z: -382,
      halfW: 18,
      halfD: 11,
      rotationY: 0,
      heightHint: 11.0,
      preset: 'jiefang',
      summary: '解放路51号北侧并立的灰砖白墙双坡礼拜堂与明末潮式两进花果寺，东西相映。'
    },
    {
      id: 'town_gov',
      code: 'L7',
      name: '棉湖镇人民政府',
      category: 'civic',
      x: -430,
      z: 365,
      halfW: 45,
      halfD: 34,
      rotationY: 0,
      heightHint: 22.0,
      preset: 'avenue',
      summary: '迎宾路5号镇政府大院，现代石材政务主楼、国旗广场与对称绿篱。'
    },
    {
      id: 'mianhu_school',
      code: 'L8',
      name: '棉湖中学新校区',
      category: 'education',
      x: 440,
      z: 725,
      halfW: 95,
      halfD: 75,
      rotationY: 0,
      heightHint: 20.0,
      preset: 'avenue',
      summary: '棉湖大道中段南侧重点中学新校区，含橙白教学楼群与标准400米红色塑胶田径场。'
    },
    {
      id: 'people_plaza',
      code: 'L9',
      name: '棉湖人民广场',
      category: 'civic',
      x: 825,
      z: 480,
      halfW: 65,
      halfD: 55,
      rotationY: 0,
      heightHint: 16.0,
      preset: 'avenue',
      summary: '棉湖大道与兴华路交汇西北侧市民广场，中轴雕塑喷泉、升旗台与商业裙楼。'
    },
    {
      id: 'bus_station',
      code: 'L10',
      name: '棉湖客运站',
      category: 'transport',
      x: 785,
      z: 140,
      halfW: 45,
      halfD: 35,
      rotationY: 0,
      heightHint: 12.0,
      preset: 'avenue',
      summary: '道江路中东段南侧客运枢纽，弧形雨棚候车厅、发车位与站前广场。'
    },
    {
      id: 'tieshan_peak',
      code: 'P1',
      name: '铁山（笔架峰）',
      category: 'mountain',
      x: 2350,
      z: 2150,
      halfW: 320,
      halfD: 260,
      rotationY: Math.PI / 4,
      heightHint: 245.0,
      preset: 'guoshi',
      summary: '棉湖东南天然屏风，主峰与左右双峰呈“笔架”三峰形态，正对郭氏大楼望云湖中轴线。'
    }
  ];

  var PRESETS = {
    overview: {
      id: 'overview',
      label: '全景鸟瞰',
      mode: 'orbit',
      position: [-520, 920, 1280],
      target: [120, 10, 40],
      description: '俯瞰榕江南河环抱下的棉湖镇全貌：北古南新，云湖居中，铁山在望。'
    },
    yunhu: {
      id: 'yunhu',
      label: '云湖古桥',
      mode: 'orbit',
      position: [635, 95, 455],
      target: [410, 6, 275],
      description: '近赏云湖公园S型九曲古桥、日月双岛与常月亭风光。'
    },
    guoshi: {
      id: 'guoshi',
      label: '郭氏古建群',
      mode: 'orbit',
      position: [-45, 92, 55],
      target: [210, 12, 240],
      description: '从郭氏大楼西北侧望向“去天尺五”百鸟朝凰院落、东北兴道书院与东南云湖、铁山笔架峰。'
    },
    jiefang: {
      id: 'jiefang',
      label: '解放路骑楼',
      mode: 'orbit',
      position: [-560, 56, -240],
      target: [-320, 8, -345],
      description: '漫步解放路南洋骑楼老街，探访打铁街巷口与北侧基督教礼拜堂、花果寺。'
    },
    river: {
      id: 'river',
      label: '榕江棉湖桥',
      mode: 'orbit',
      position: [-250, 165, -340],
      target: [-740, 10, -680],
      description: '榕江南河防洪堤、沿江路老码头与跨江棉湖大桥全景。'
    },
    avenue: {
      id: 'avenue',
      label: '棉湖大道新城',
      mode: 'orbit',
      position: [280, 260, 1120],
      target: [560, 12, 540],
      description: '横贯中南部的棉湖大道景观轴、棉湖中学新校区、人民广场与道江路客运站。'
    },
    roam: {
      id: 'roam',
      label: '街头漫游',
      mode: 'roam',
      position: [-430, 4.2, -360.2],
      target: [-180, 4.5, -321.5],
      description: '第一人称/低空街头漫游（WASD 移动，Q/E 升降，鼠标拖拽环顾）。'
    }
  };

  // ---------------------------------------------------------------------------
  // 5. 几何距离与插值辅助函数
  // ---------------------------------------------------------------------------
  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function smoothstep(edge0, edge1, x) {
    var t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function pointToSegment(px, pz, ax, az, bx, bz) {
    var dx = bx - ax;
    var dz = bz - az;
    var lenSq = dx * dx + dz * dz;
    var t = lenSq === 0 ? 0 : ((px - ax) * dx + (pz - az) * dz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    var cx = ax + t * dx;
    var cz = az + t * dz;
    var dist = Math.hypot(px - cx, pz - cz);
    // cross > 0 表示位于前进方向右侧（对 SW->NE 河道即为东南城镇岸）
    var cross = dx * (pz - az) - dz * (px - ax);
    return { dist: dist, cross: cross, cx: cx, cz: cz, t: t };
  }

  function closestOnPolyline(px, pz, poly) {
    var bestDist = Infinity;
    var bestCross = 0;
    var bestSegIdx = 0;
    var bestT = 0;
    for (var i = 0; i < poly.length - 1; i++) {
      var res = pointToSegment(px, pz, poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1]);
      if (res.dist < bestDist) {
        bestDist = res.dist;
        bestCross = res.cross;
        bestSegIdx = i;
        bestT = res.t;
      }
    }
    return { dist: bestDist, cross: bestCross, segIdx: bestSegIdx, t: bestT };
  }

  function getRiverInfo(x, z) {
    var info = closestOnPolyline(x, z, RIVER_CURVE_POINTS);
    return {
      dist: info.dist,
      side: info.cross >= 0 ? 1 : -1
    };
  }

  function getRiverDistance(x, z) {
    return getRiverInfo(x, z).dist;
  }

  function getLiyugouDistance(x, z) {
    return closestOnPolyline(x, z, LIYUGOU_POINTS).dist;
  }

  // 检查是否位于云湖水域内（含外扩 margin，单位：米）
  function isInYunhu(x, z, margin) {
    var m = margin || 0;
    var dx = x - YUNHU.center[0];
    var dz = z - YUNHU.center[1];
    // 快速外包盒过滤
    if (Math.abs(dx) > YUNHU.rx * 1.15 + m || Math.abs(dz) > YUNHU.rz * 1.15 + m) {
      return false;
    }
    var theta = Math.atan2(dz, dx);
    var scale = getYunhuRadiusScale(theta);
    var rx = YUNHU.rx * scale + m;
    var rz = YUNHU.rz * scale + m;
    return (dx * dx) / (rx * rx) + (dz * dz) / (rz * rz) <= 1.0;
  }

  // ---------------------------------------------------------------------------
  // 6. 唯一地形高程真值函数 getGroundHeight(x, z)
  // ---------------------------------------------------------------------------
  function getUrbanMicroRelief(x, z) {
    return (
      0.09 * Math.sin(x * 0.0073 + 0.4) * Math.cos(z * 0.0081 - 0.3) +
      0.05 * Math.sin((x + z) * 0.013)
    );
  }

  function getMountainHeight(x, z) {
    // 铁山（笔架峰）三峰主群，沿 SW-NE 山脊展开，正对郭氏大楼 SE 135° 视线走廊
    var peaks = [
      { x: 2350, z: 2150, h: 245, rx: 380, rz: 310 }, // 中主峰
      { x: 2630, z: 1870, h: 192, rx: 300, rz: 260 }, // 东北副峰
      { x: 2070, z: 2430, h: 184, rx: 300, rz: 260 }  // 西南副峰
    ];
    var tieshan = 0;
    for (var i = 0; i < peaks.length; i++) {
      var p = peaks[i];
      // 顺时针转 45° 对齐山脉走向
      var dx = x - p.x;
      var dz = z - p.z;
      var u = (dx + dz) * 0.70710678;
      var v = (-dx + dz) * 0.70710678;
      var d2 = (u * u) / (p.rx * p.rx) + (v * v) / (p.rz * p.rz);
      if (d2 < 9.0) {
        var ridgeNoise = 1.0 + 0.14 * Math.sin(x * 0.012) * Math.cos(z * 0.011) + 0.07 * Math.sin((x - z) * 0.021);
        tieshan = Math.max(tieshan, p.h * Math.exp(-d2 * 0.85) * ridgeNoise);
      }
    }
    // 平滑屏蔽主城区（距市区东缘 x<1550, z<1350 平滑归零）
    var maskX = smoothstep(1450, 1780, x);
    var maskZ = smoothstep(1250, 1620, z);
    var tieshanMask = Math.max(maskX * 0.35, maskX * maskZ + smoothstep(1680, 2000, Math.hypot(x - 800, z - 700)) * 0.65);
    tieshan *= clamp(tieshanMask, 0, 1);

    // 远景外围低丘（西北对岸凤江/东园远丘、东北远山、西南角丘陵）
    var outerHills = 0;
    var rCenter = Math.hypot(x, z);
    if (rCenter > 1750) {
      var edgeFactor = smoothstep(1750, 2650, rCenter);
      var undulate =
        0.55 +
        0.25 * Math.sin(x * 0.0028 + 0.7) * Math.cos(z * 0.0026 - 0.5) +
        0.20 * Math.sin((x - z) * 0.0039);
      outerHills += edgeFactor * clamp(undulate, 0, 1) * 48;
    }

    return Math.max(tieshan, outerHills);
  }

  function getGroundHeight(x, z) {
    var river = getRiverInfo(x, z);
    var dRiver = river.dist;
    var side = river.side; // +1 = SE 城镇侧, -1 = NW 对岸凤江侧

    // 1. 城镇平原基准及微起伏
    var urbanY = URBAN_BASE_Y + getUrbanMicroRelief(x, z);

    // NW 对岸凤江/东园低丘缓缓抬升（近岸 2m..14m，远岸叠加外围丘陵）
    if (side < 0) {
      var nwRise = smoothstep(130, 680, dRiver) * (5.5 + 3.5 * Math.sin(x * 0.0035) * Math.cos(z * 0.0035));
      urbanY += Math.max(0, nwRise);
    }

    // 叠加铁山与外围远丘（仅外围生效，主城内为 0）
    urbanY += getMountainHeight(x, z);

    // 2. 榕江南河河槽与 28m 平滑防洪堤坡
    var h = urbanY;
    var crestOuter = RIVER_HALF_WIDTH + EMBANKMENT_SLOPE_WIDTH; // 113m
    if (dRiver <= 58) {
      h = RIVER_BED_Y;
    } else if (dRiver <= RIVER_HALF_WIDTH) {
      // 河床 -4.0 平滑过渡至水面基准 -1.2 (正好在 dRiver = 85m 处)
      h = RIVER_BED_Y + (RIVER_WATER_Y - RIVER_BED_Y) * smoothstep(58, RIVER_HALF_WIDTH, dRiver);
    } else if (dRiver <= crestOuter) {
      // 85m .. 113m 之间 28m 宽平滑护坡至堤顶 y = 2.6（北岸 2.2）
      var crestTarget = side >= 0 ? EMBANKMENT_CREST_Y : 2.2;
      h = RIVER_WATER_Y + (crestTarget - RIVER_WATER_Y) * smoothstep(RIVER_HALF_WIDTH, crestOuter, dRiver);
    } else if (dRiver <= crestOuter + 55) {
      // 堤顶平台(113..132m) 后平滑降回城区平原高度
      var crestH = side >= 0 ? EMBANKMENT_CREST_Y : Math.max(2.2, urbanY);
      var tInner = smoothstep(crestOuter + 18, crestOuter + 55, dRiver);
      h = crestH + (urbanY - crestH) * tInner;
    }

    // 3. 云湖盆地及日月双岛（严格在东南平原型区域）
    var uYunhu = getYunhuNormalizedRadius(x, z);
    if (uYunhu < 1.22) {
      var lakeY;
      if (uYunhu <= 0.78) {
        lakeY = YUNHU.bedY;
      } else if (uYunhu <= 1.0) {
        lakeY = YUNHU.bedY + (YUNHU.waterY - YUNHU.bedY) * smoothstep(0.78, 1.0, uYunhu);
      } else {
        lakeY = YUNHU.waterY + (h - YUNHU.waterY) * smoothstep(1.0, 1.22, uYunhu);
      }

      // 日月双岛由湖底平滑隆起
      for (var i = 0; i < YUNHU.islands.length; i++) {
        var isl = YUNHU.islands[i];
        var dIsl = Math.hypot((x - isl.x) / isl.rx, (z - isl.z) / isl.rz);
        if (dIsl < 1.35) {
          var islH = YUNHU.bedY + (isl.peakY - YUNHU.bedY) * (1 - smoothstep(0.15, 1.35, dIsl));
          if (islH > lakeY) lakeY = islH;
        }
      }
      h = lakeY;
    }

    // 4. 鲤鱼沟北部截洪渠槽
    if (x > 740 && x < 1920 && z > -1080 && z < -820) {
      var dCanal = getLiyugouDistance(x, z);
      if (dCanal < 18) {
        var canalY = -1.2;
        if (dCanal > 5 && dCanal <= LIYUGOU_HALF_WIDTH) {
          canalY = -1.2 + (LIYUGOU_WATER_Y - (-1.2)) * smoothstep(5, LIYUGOU_HALF_WIDTH, dCanal);
        } else if (dCanal > LIYUGOU_HALF_WIDTH) {
          canalY = LIYUGOU_WATER_Y + (h - LIYUGOU_WATER_Y) * smoothstep(LIYUGOU_HALF_WIDTH, 18, dCanal);
        }
        h = Math.min(h, canalY);
      }
    }

    return h;
  }

  // ---------------------------------------------------------------------------
  // 7. 道路距离与桥梁连续引桥高程辅助函数
  // ---------------------------------------------------------------------------
  function getRoadDistance(x, z, includeBridges) {
    var withBridges = includeBridges !== false;
    var minDist = Infinity;
    var nearestRoad = null;
    for (var i = 0; i < ROADS.length; i++) {
      var road = ROADS[i];
      if (!withBridges && road.isBridge) continue;
      var info = closestOnPolyline(x, z, road.points);
      if (info.dist < minDist) {
        minDist = info.dist;
        nearestRoad = road;
      }
    }
    return { dist: minDist, road: nearestRoad };
  }

  /**
   * 计算桥梁任意线段与插值比例处桥面/引桥顶面高程（确保 roads-bridges.js 与碰撞/环境高度完全一致）
   * @param {Object} road - ROADS 中 isBridge=true 的道路对象
   * @param {number} segIdx - 线段索引 (0 .. road.points.length - 2)
   * @param {number} t - 线段局部参数 [0, 1]
   * @returns {number} 路面顶高程 Y
   */
  function getBridgeDeckY(road, segIdx, t) {
    var pts = road.points;
    var deckY = road.deckY || 12.0;
    var sStart = road.spanStartIdx != null ? road.spanStartIdx : 1;
    var sEnd = road.spanEndIdx != null ? road.spanEndIdx : 2;
    var rEnd = road.rampEndIdx != null ? road.rampEndIdx : 3;

    if (segIdx < sStart) {
      // 南侧引桥：从接地端点地面高程平滑爬升至桥台 deckY
      var startPt = pts[0];
      var baseY = Math.max(getGroundHeight(startPt[0], startPt[1]), URBAN_BASE_Y) + 0.14;
      var u = (segIdx + t) / sStart;
      return baseY + (deckY - baseY) * smoothstep(0, 1, u);
    }
    if (segIdx >= sStart && segIdx < sEnd) {
      // 主桥跨：略带 0.35m 柔和弧拱
      var arch = 0.35 * Math.sin(clamp(t, 0, 1) * Math.PI);
      return deckY + arch;
    }
    if (segIdx >= sEnd && segIdx < rEnd) {
      // 北侧引桥：从北桥台 deckY 平滑降至北引桥落地点地面高程
      var endPt = pts[rEnd];
      var endGroundY = getGroundHeight(endPt[0], endPt[1]) + 0.14;
      var uDown = (segIdx - sEnd + t) / (rEnd - sEnd);
      return deckY + (endGroundY - deckY) * smoothstep(0, 1, uDown);
    }
    // 桥外延伸接线贴地
    var a = pts[segIdx];
    var b = pts[segIdx + 1];
    var px = a[0] + (b[0] - a[0]) * t;
    var pz = a[1] + (b[1] - a[1]) * t;
    return getGroundHeight(px, pz) + 0.12;
  }

  // ---------------------------------------------------------------------------
  // 8. 空间排斥校验 API: isOccupied(x, z, radius, options)
  // ---------------------------------------------------------------------------
  function isOccupied(x, z, radius, options) {
    var r = radius || 0;
    var opts = options || {};
    var allowShoulder = !!opts.allowShoulder;
    var skipLandmarkId = opts.skipLandmarkId || null;
    var landmarkMargin = opts.landmarkMargin != null ? opts.landmarkMargin : 6.0;

    // 1. 水体排斥
    if (getRiverDistance(x, z) < RIVER_HALF_WIDTH + 12 + r) {
      return true;
    }
    if (isInYunhu(x, z, 8 + r)) {
      return true;
    }
    if (x > 730 && x < 1930 && z > -1090 && z < -810) {
      if (getLiyugouDistance(x, z) < 14 + r) {
        return true;
      }
    }

    // 2. 路网与引桥排斥
    var roadSideBuffer = allowShoulder ? 0.8 : 4.5;
    for (var i = 0; i < ROADS.length; i++) {
      var road = ROADS[i];
      var dRoad = closestOnPolyline(x, z, road.points).dist;
      if (dRoad < road.width * 0.5 + roadSideBuffer + r) {
        return true;
      }
    }

    // 3. 有向地标包围盒 (OBB) 排斥
    for (var j = 0; j < LANDMARKS.length; j++) {
      var lm = LANDMARKS[j];
      if (skipLandmarkId && lm.id === skipLandmarkId) continue;
      if (lm.category === 'mountain') continue; // 铁山由坐标与地形高程界定，不参与城内平地 OBB 排斥
      var dx = x - lm.x;
      var dz = z - lm.z;
      var c = Math.cos(-lm.rotationY);
      var s = Math.sin(-lm.rotationY);
      // 旋入地标局部坐标系（正面 +Z，横宽 X）
      var localX = dx * c - dz * s;
      var localZ = dx * s + dz * c;
      if (
        Math.abs(localX) < lm.halfW + landmarkMargin + r &&
        Math.abs(localZ) < lm.halfD + landmarkMargin + r
      ) {
        return true;
      }
    }

    return false;
  }

  // 辅助：根据 id 查询地标或道路
  function getLandmarkById(id) {
    for (var i = 0; i < LANDMARKS.length; i++) {
      if (LANDMARKS[i].id === id) return LANDMARKS[i];
    }
    return null;
  }

  function getRoadById(id) {
    for (var i = 0; i < ROADS.length; i++) {
      if (ROADS[i].id === id) return ROADS[i];
    }
    return null;
  }

  MianhuApp.Geo = {
    NODES: NODES,
    RIVER_POINTS: RIVER_POINTS,
    RIVER_CURVE_POINTS: RIVER_CURVE_POINTS,
    RIVER_HALF_WIDTH: RIVER_HALF_WIDTH,
    RIVER_WATER_Y: RIVER_WATER_Y,
    RIVER_BED_Y: RIVER_BED_Y,
    EMBANKMENT_CREST_Y: EMBANKMENT_CREST_Y,
    URBAN_BASE_Y: URBAN_BASE_Y,
    YUNHU: YUNHU,
    YUNHU_POLY: YUNHU_POLY,
    LIYUGOU_POINTS: LIYUGOU_POINTS,
    LIYUGOU_HALF_WIDTH: LIYUGOU_HALF_WIDTH,
    LIYUGOU_WATER_Y: LIYUGOU_WATER_Y,
    ROADS: ROADS,
    LANDMARKS: LANDMARKS,
    PRESETS: PRESETS,
    clamp: clamp,
    smoothstep: smoothstep,
    pointToSegment: pointToSegment,
    closestOnPolyline: closestOnPolyline,
    getRiverInfo: getRiverInfo,
    getRiverDistance: getRiverDistance,
    getLiyugouDistance: getLiyugouDistance,
    getYunhuNormalizedRadius: getYunhuNormalizedRadius,
    isInYunhu: isInYunhu,
    getGroundHeight: getGroundHeight,
    getRoadDistance: getRoadDistance,
    getBridgeDeckY: getBridgeDeckY,
    isOccupied: isOccupied,
    getLandmarkById: getLandmarkById,
    getRoadById: getRoadById
  };
})(typeof window !== 'undefined' ? window : globalThis);
