import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const SCENARIO_LABELS = {
  'S1': '現況',
  'S2': '＋408 地號與幼兒園',
  'S3-1_ur30': '假設：北側街廓全部改建',
  'S3-4_ur30': '假設：三個街廓全部改建',
};

const INITIAL_CAM_AZ_DEG = 24;
const CAM_DIST = 260;
const CAM_HEIGHT = 185;

function fmtOccluder(name) {
  if (!name) return '無';
  return /^OSM#\d+$/.test(name) ? '鄰近建物（無名稱）' : name;
}

function makePolygonMesh(ring, yBase, yTop, colorHex, opacity = 1.0) {
  if (!ring || ring.length < 3) return null;
  const shape = new THREE.Shape();
  shape.moveTo(ring[0][0], ring[0][1]);
  for (let i = 1; i < ring.length; i++) shape.lineTo(ring[i][0], ring[i][1]);
  const h = Math.max(0.4, yTop - yBase);
  const geom = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  geom.rotateX(-Math.PI / 2);
  geom.translate(0, yBase, 0);
  const mat = new THREE.MeshLambertMaterial({
    color: colorHex,
    transparent: opacity < 1.0,
    opacity,
  });
  return new THREE.Mesh(geom, mat);
}

function buildMergedGroup(items, colorHex, defaultYb = 0, excludeIds = new Set()) {
  const posArr = [];
  const normArr = [];
  for (const it of items) {
    if (it.id && excludeIds.has(it.id)) continue;
    const ring = it.p;
    if (!ring || ring.length < 3) continue;
    const yb = it.zb != null ? it.zb : defaultYb;
    const yt = it.zt != null ? it.zt : yb + (it.h || 6);
    const h = Math.max(0.4, yt - yb);
    const shape = new THREE.Shape();
    shape.moveTo(ring[0][0], ring[0][1]);
    for (let i = 1; i < ring.length; i++) shape.lineTo(ring[i][0], ring[i][1]);
    const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    g.translate(0, yb, 0);
    const ni = g.index ? g.toNonIndexed() : g;
    const p = ni.attributes.position.array;
    const n = ni.attributes.normal.array;
    for (let i = 0; i < p.length; i++) {
      posArr.push(p[i]);
      normArr.push(n[i]);
    }
    g.dispose();
    if (ni !== g) ni.dispose();
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normArr, 3));
  return new THREE.Mesh(geom, new THREE.MeshLambertMaterial({ color: colorHex }));
}

function openValueForScenario(unit, sc) {
  if (sc === 'S1') return unit.union_open_s1_deg;
  if (sc === 'S2') return unit.union_open_s2_deg;
  return unit.s3[sc];
}

function isMobile() {
  return window.innerWidth <= 600;
}

async function init() {
  const [results, azData, ctx, obsPts] = await Promise.all([
    fetch('./data/results_units.json').then((r) => r.json()),
    fetch('./data/unit_azimuths.json').then((r) => r.json()),
    fetch('./data/context_3d.json').then((r) => r.json()),
    fetch('./data/unit_obs_pts.json').then((r) => r.json()),
  ]);

  const umap = new Map(results.units.map((u) => [u.unit_id, u]));
  // Single source of truth for default scenario: ＋408 地號 (S2)
  let activeScenario = 'S2';
  let activeFloor = 8;
  let activeUnitId = 'A01-8F';
  // Unit type the user last chose; kept while switching floors and scenarios
  let preferredCode = 'A01';

  // Scene
  const wrap = document.getElementById('canvas-wrap');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  wrap.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1220');
  scene.fog = new THREE.Fog('#0b1220', 480, 1200);

  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 1, 5000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  function resetCamera() {
    const camBackAz = ((INITIAL_CAM_AZ_DEG + 180) * Math.PI) / 180;
    camera.position.set(Math.sin(camBackAz) * CAM_DIST, CAM_HEIGHT, -Math.cos(camBackAz) * CAM_DIST);
    controls.target.set(0, 20, 0);
    controls.update();
    updateCompass();
  }

  // Live compass synced to horizontal camera heading
  const compassArrow = document.getElementById('compass-arrow');
  const compassHeading = document.getElementById('compass-heading');
  const forwardVec = new THREE.Vector3();
  let lastNorthRotDeg = 0;

  function updateCompass() {
    camera.getWorldDirection(forwardVec);
    // World horizontal: +X is East, -Z is North
    const camAzRad = Math.atan2(forwardVec.x, -forwardVec.z);
    const camAzDeg = ((camAzRad * 180) / Math.PI + 360) % 360;
    const northRotDeg = -camAzDeg;
    lastNorthRotDeg = northRotDeg;
    compassArrow.style.transform = `rotate(${northRotDeg.toFixed(1)}deg)`;
    const diffFromInit = Math.abs(((camAzDeg - INITIAL_CAM_AZ_DEG + 540) % 360) - 180);
    if (diffFromInit <= 1.5) {
      compassHeading.textContent = '上=N24°E';
    } else {
      compassHeading.textContent = `上=${Math.round(camAzDeg)}°`;
    }
  }

  resetCamera();
  document.getElementById('reset-view-btn').onclick = () => resetCamera();

  // Ground plane
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1600, 1600),
    new THREE.MeshLambertMaterial({ color: '#141e30' })
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  scene.add(new THREE.AmbientLight(0xffffff, 0.72));
  const dir = new THREE.DirectionalLight(0xffffff, 0.8);
  dir.position.set(220, 420, 180);
  scene.add(dir);

  // Scenario groups
  const rem28 = new Set(ctx.removed_28_ids);
  const rem3 = new Set([...ctx.removed_28_ids, ...ctx.removed_104_ids, ...ctx.removed_109_ids]);

  const gExistS1 = buildMergedGroup(ctx.existing, '#475569');
  const gExistMinus28 = buildMergedGroup(ctx.existing, '#475569', 0, rem28);
  const gExistMinus3 = buildMergedGroup(ctx.existing, '#475569', 0, rem3);
  const g408 = buildMergedGroup(ctx.p408, '#38bdf8');
  const gKg = buildMergedGroup(ctx.pkg, '#f59e0b');
  const gR28 = buildMergedGroup(ctx.redev_28, '#a855f7');
  const gR104_109 = buildMergedGroup([...ctx.redev_104, ...ctx.redev_109], '#c084fc');

  scene.add(gExistS1, gExistMinus28, gExistMinus3, g408, gKg, gR28, gR104_109);

  function syncScenarioButtons() {
    document.querySelectorAll('.sc-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.sc === activeScenario);
    });
  }

  function updateScenarioMeshes() {
    gExistS1.visible = activeScenario === 'S1' || activeScenario === 'S2';
    gExistMinus28.visible = activeScenario === 'S3-1_ur30';
    gExistMinus3.visible = activeScenario === 'S3-4_ur30';
    g408.visible = activeScenario !== 'S1';
    gKg.visible = activeScenario !== 'S1';
    gR28.visible = activeScenario === 'S3-1_ur30' || activeScenario === 'S3-4_ur30';
    gR104_109.visible = activeScenario === 'S3-4_ur30';
  }

  // 匯升宝蒔 1F–11F floor slabs (using exact building_outlines.json)
  const floorMeshes = [];
  for (let fl = 1; fl <= 11; fl++) {
    const yb = fl === 1 ? 0.65 : 4.85 + 3.4 * (fl - 2);
    const yt = fl === 1 ? 4.85 : yb + 3.4;
    const ring = fl <= 9 ? ctx.outlines['1_9'] : (fl === 10 ? ctx.outlines['10'] : ctx.outlines['11']);
    const mesh = makePolygonMesh(ring, yb, yt - 0.15, '#e2e8f0', 0.94);
    mesh.userData = { floor: fl };
    scene.add(mesh);
    floorMeshes.push(mesh);
  }

  // Find closest unit on a floor using ALL actual observer points (NOT average point)
  function findClosestUnitOnFloor(fl, hitX, hitZ) {
    const enuX = hitX;
    const enuY = -hitZ;
    let bestUid = null;
    let bestDist = Infinity;
    for (const u of results.units) {
      if (u.floor !== fl) continue;
      const pts = obsPts[u.unit_id] || [];
      for (const [px, py] of pts) {
        const d = Math.hypot(enuX - px, enuY - py);
        if (d < bestDist) {
          bestDist = d;
          bestUid = u.unit_id;
        }
      }
    }
    return bestUid || results.units.find((u) => u.floor === fl)?.unit_id;
  }

  // Unit clickable markers
  const unitMarkers = [];
  function rebuildUnitMarkers() {
    while (unitMarkers.length) {
      const m = unitMarkers.pop();
      scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    for (const u of results.units) {
      const ad = azData[u.unit_id];
      if (!ad) continue;
      const isSel = u.unit_id === activeUnitId;
      const isFl = u.floor === activeFloor;
      if (!isFl && !isSel) continue;
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(isSel ? 1.9 : 1.2, 10, 10),
        new THREE.MeshBasicMaterial({ color: isSel ? 0x38bdf8 : 0xfacc15 })
      );
      m.position.set(ad.cx, ad.eye_gl, -ad.cy);
      m.userData = { unitId: u.unit_id };
      scene.add(m);
      unitMarkers.push(m);
    }
  }

  // 3D Azimuth Sector group
  const sectorGroup = new THREE.Group();
  scene.add(sectorGroup);

  function drawUnitSector(uid) {
    while (sectorGroup.children.length) {
      const ch = sectorGroup.children.pop();
      ch.geometry?.dispose();
      ch.material?.dispose();
    }
    const ad = azData[uid];
    if (!ad) return;
    const scan = new Set(ad.scan);
    const open = new Set(ad[activeScenario]);
    const selfB = new Set(ad.self);
    const R = 145;
    const y = ad.eye_gl;

    for (let az = 0; az < 360; az++) {
      if (!scan.has(az)) continue;
      let col = 0xef4444;
      if (open.has(az)) col = 0x22c55e;
      else if (selfB.has(az)) col = 0x64748b;

      const r0 = (az * Math.PI) / 180;
      const r1 = ((az + 1) * Math.PI) / 180;
      const geom = new THREE.BufferGeometry();
      const verts = new Float32Array([
        ad.cx, y, -ad.cy,
        ad.cx + Math.sin(r0) * R, y, -ad.cy - Math.cos(r0) * R,
        ad.cx + Math.sin(r1) * R, y, -ad.cy - Math.cos(r1) * R,
      ]);
      geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      const mat = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: open.has(az) ? 0.42 : 0.30,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      sectorGroup.add(new THREE.Mesh(geom, mat));
    }
  }

  // Collapsible mobile panel
  const hudLeft = document.getElementById('hud-left');
  const toggleHudBtn = document.getElementById('toggle-hud');
  function setHudCollapsed(collapsed) {
    hudLeft.classList.toggle('collapsed', collapsed);
    toggleHudBtn.textContent = collapsed ? '展開' : '收合';
  }
  toggleHudBtn.onclick = () => {
    setHudCollapsed(!hudLeft.classList.contains('collapsed'));
    revealActiveRow();
  };

  // Detail panel
  const detailPanel = document.getElementById('detail-panel');
  document.getElementById('close-detail').onclick = () => { detailPanel.style.display = 'none'; };

  function selectUnit(uid, opts = {}) {
    const u = umap.get(uid);
    if (!u) return;
    activeUnitId = uid;
    activeFloor = u.floor;
    if (!opts.keepPreferred) preferredCode = u.unit_code;

    detailPanel.style.display = 'block';
    document.getElementById('d-title').textContent = u.unit_id;
    const openVal = openValueForScenario(u, activeScenario);

    // Scenario-strict display rules:
    // - 主要面視野: ONLY for S1 and S2
    // - 主要遮擋物: ONLY for S2
    let mainText = '此情境未計算';
    if (activeScenario === 'S1') mainText = `${u.main_open_s1_deg}°`;
    else if (activeScenario === 'S2') mainText = `${u.main_open_s2_deg}°`;

    let occText = '此情境未計算';
    if (activeScenario === 'S2') {
      occText = `${fmtOccluder(u.main_occluder_s2)} (${u.main_occluder_az_deg}°)`;
    }

    const credHtml = u.credibility === '僅供參考'
      ? `<span class="badge-ref">僅供參考</span>`
      : `<span class="badge-ok">正式</span>`;

    let html = `
      <div class="kv"><span class="k">房型</span><span class="v">${u.room_type}</span></div>
      <div class="kv"><span class="k">銷售坪數</span><span class="v">${u.area_ping.toFixed(2)} 坪</span></div>
      <div class="kv"><span class="k">主要朝向</span><span class="v">${u.main_facing}</span></div>
      <div class="kv"><span class="k">全戶視野 (${SCENARIO_LABELS[activeScenario]})</span><span class="v" style="color:#4ade80" id="d-open-val">${openVal}°</span></div>
      <div class="kv"><span class="k">主要面視野</span><span class="v" id="d-main-val">${mainText}</span></div>
      <div class="kv"><span class="k">本棟遮擋角度</span><span class="v">${u.self_blocked_deg}°</span></div>
      <div class="kv"><span class="k">主要遮擋物</span><span class="v" id="d-occ-val">${occText}</span></div>
      <div class="kv"><span class="k">可信度</span><span class="v">${credHtml}</span></div>
    `;
    if (u.floor <= 4) {
      html += `<div class="ref-warn">⚠ 1F～4F 受樓層不明建物影響超過 10%，此結果僅供參考。</div>`;
    }
    html += `<div class="subtitle" style="margin-top:6px">陽台外緣視野，非室內窗邊；模擬結果，非銷售承諾</div>`;
    document.getElementById('d-body').innerHTML = html;

    floorMeshes.forEach((m) => {
      m.material.color.set(m.userData.floor === activeFloor ? '#38bdf8' : '#cbd5e1');
    });
    syncScenarioButtons();
    renderFloorBtns();
    renderUnitList();
    rebuildUnitMarkers();
    drawUnitSector(uid);

    if (opts.userInitiated && isMobile()) {
      setHudCollapsed(true);
    }
  }

  // Scenario buttons
  document.querySelectorAll('.sc-btn').forEach((btn) => {
    btn.onclick = () => {
      activeScenario = btn.dataset.sc;
      syncScenarioButtons();
      updateScenarioMeshes();
      selectUnit(activeUnitId, { userInitiated: false, keepPreferred: true });
    };
  });

  // Switch floor but keep the chosen unit type. If that type does not exist on
  // the floor, show the nearest unit there and remember the original choice.
  function selectFloor(fl) {
    const same = results.units.find((u) => u.floor === fl && u.unit_code === preferredCode);
    let uid = same?.unit_id;
    if (!uid) {
      const ref = results.units.find((u) => u.unit_code === preferredCode);
      const a = azData[ref.unit_id];
      uid = findClosestUnitOnFloor(fl, a.cx, -a.cy);
    }
    if (uid) selectUnit(uid, { keepPreferred: true });
  }

  // Floor buttons
  const floorEl = document.getElementById('floor-btns');
  function renderFloorBtns() {
    floorEl.innerHTML = '';
    for (let fl = 1; fl <= 11; fl++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fl-btn' + (fl === activeFloor ? ' active' : '');
      b.textContent = `${fl}F`;
      b.onclick = () => {
        selectFloor(fl);
      };
      floorEl.appendChild(b);
    }
  }

  // Unit list for active floor
  const unitListEl = document.getElementById('unit-list');
  // Keep the selected row visible inside the list
  function revealActiveRow() {
    const act = unitListEl.querySelector('.unit-item.active');
    if (act) {
      const lr = unitListEl.getBoundingClientRect();
      const ar = act.getBoundingClientRect();
      if (ar.top < lr.top) unitListEl.scrollTop -= lr.top - ar.top;
      else if (ar.bottom > lr.bottom) unitListEl.scrollTop += ar.bottom - lr.bottom;
    }
  }
  const floorNoteEl = document.getElementById('floor-note');
  function renderUnitList() {
    const shown = umap.get(activeUnitId);
    const missing = shown.unit_code !== preferredCode;
    floorNoteEl.hidden = !missing;
    floorNoteEl.textContent = missing
      ? `${activeFloor}F 沒有 ${preferredCode}，先顯示最近的 ${shown.unit_code}；換到有 ${preferredCode} 的樓層會自動切回。`
      : '';
    const flUnits = results.units.filter((u) => u.floor === activeFloor);
    unitListEl.innerHTML = flUnits.map((u) => {
      const ov = openValueForScenario(u, activeScenario);
      const cls = u.unit_id === activeUnitId ? 'unit-item active' : 'unit-item';
      const badge = u.credibility === '僅供參考'
        ? `<span class="badge-ref">僅供參考</span>`
        : `<span style="color:#4ade80;font-weight:700">${ov}°</span>`;
      return `<div class="${cls}" data-uid="${u.unit_id}"><span><b>${u.unit_code}</b> ${u.main_facing} ${u.area_ping.toFixed(1)}坪</span>${badge}</div>`;
    }).join('');
    unitListEl.querySelectorAll('.unit-item').forEach((el) => {
      el.onclick = () => selectUnit(el.dataset.uid, { userInitiated: true });
    });
    revealActiveRow();
  }

  // Raycast click on 3D unit markers or building walls (nearest actual observer point!)
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downPos = { x: 0, y: 0 };
  renderer.domElement.addEventListener('pointerdown', (e) => { downPos = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);

    const mHits = raycaster.intersectObjects(unitMarkers, false);
    if (mHits.length > 0) {
      selectUnit(mHits[0].object.userData.unitId, { userInitiated: true });
      return;
    }
    const fHits = raycaster.intersectObjects(floorMeshes, false);
    if (fHits.length > 0) {
      const hit = fHits[0];
      const fl = hit.object.userData.floor;
      const uid = findClosestUnitOnFloor(fl, hit.point.x, hit.point.z);
      if (uid) selectUnit(uid, { userInitiated: true });
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Expose debug/test helpers
  window.__BANQIAO_DATA__ = {
    results,
    azData,
    obsPts,
    getState: () => ({ activeScenario, activeFloor, activeUnitId, northRotDeg: lastNorthRotDeg }),
    selectUnit: (uid, userInitiated = false) => selectUnit(uid, { userInitiated }),
    setScenario: (sc) => {
      activeScenario = sc;
      syncScenarioButtons();
      updateScenarioMeshes();
      selectUnit(activeUnitId, { userInitiated: false, keepPreferred: true });
    },
    orbitAzimuth: (deltaDeg) => {
      const offset = camera.position.clone().sub(controls.target);
      const rad = (deltaDeg * Math.PI) / 180;
      const cosR = Math.cos(rad), sinR = Math.sin(rad);
      const nx = offset.x * cosR - offset.z * sinR;
      const nz = offset.x * sinR + offset.z * cosR;
      offset.x = nx;
      offset.z = nz;
      camera.position.copy(controls.target).add(offset);
      controls.update();
      updateCompass();
    },
    findClosestUnitOnFloor,
  };

  // Init cleanly from single activeScenario = 'S2'
  syncScenarioButtons();
  updateScenarioMeshes();
  selectUnit(activeUnitId, { userInitiated: false });
  if (isMobile()) {
    setHudCollapsed(false); // Initially open so user sees controls; clicking a unit collapses!
  }

  function animate() {
    requestAnimationFrame(animate);
    controls.update();
    updateCompass();
    renderer.render(scene, camera);
  }
  animate();
}

init().catch((err) => {
  console.error(err);
  alert('載入失敗：' + err.message);
});
