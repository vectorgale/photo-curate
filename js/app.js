/* PhotoCurate Main Application Controller */
(function () {
  'use strict';

  const IMAGE_EXTS = /\.(jpe?g|png|webp|bmp|gif)$/i;
  const PAGE_SIZE = 120;

  const state = {
    items: [],             // Analyzed photo objects
    skippedNonImages: 0,
    sensitivity: 'balanced',
    groups: [],            // Output of clusterSimilarPhotos
    itemToGroupIdx: new Map(),
    useTargetCap: false,
    targetCount: null,     // User-chosen count (null = all unique moments)
    preScanTarget: null,   // Optional count entered on landing screen before scan
    keptGroupIndices: [],  // Output of pruneToTargetCount
    prunedSteps: [],
    // Manual overrides:
    // groupWinnerOverride: Map<groupKey, itemIdx>
    // manualPinGroups: Set<groupIdx> (force kept even if trimmed)
    // manualDropGroups: Set<groupIdx> (force excluded)
    manualPinGroups: new Set(),
    manualDropGroups: new Set(),
    activeTab: 'selected',
    monthFilter: null,
    searchQuery: '',
    renderLimit: PAGE_SIZE,
    showTimeline: false,
    scanCancelled: false,
    lightboxList: [],      // array of item indices currently navigable
    lightboxPos: 0,
    lightboxFullUrl: null
  };

  // DOM refs
  const $ = id => document.getElementById(id);
  const els = {
    landingView: $('landingView'),
    scanView: $('scanView'),
    workspaceView: $('workspaceView'),
    dropZone: $('dropZone'),
    preTargetBar: $('preTargetBar'),
    preModeControl: $('preModeControl'),
    preTargetCustom: $('preTargetCustom'),
    preNumTarget: $('preNumTarget'),
    btnPickFolder: $('btnPickFolder'),
    btnPickFiles: $('btnPickFiles'),
    inputFolder: $('inputFolder'),
    inputFiles: $('inputFiles'),
    btnNewScan: $('btnNewScan'),
    brandHome: $('brandHome'),
    btnShareInfo: $('btnShareInfo'),
    btnTheme: $('btnTheme'),
    iconSun: $('iconSun'),
    iconMoon: $('iconMoon'),

    scanTitle: $('scanTitle'),
    scanSub: $('scanSub'),
    scanProgressBar: $('scanProgressBar'),
    scanCounter: $('scanCounter'),
    scanSpeed: $('scanSpeed'),
    scanPreviewStrip: $('scanPreviewStrip'),
    btnCancelScan: $('btnCancelScan'),

    statScanned: $('statScanned'),
    statUnique: $('statUnique'),
    statSelected: $('statSelected'),
    statMeta: $('statMeta'),
    btnExportFolder: $('btnExportFolder'),
    btnExportZip: $('btnExportZip'),
    btnExportCsv: $('btnExportCsv'),

    sensitivityControl: $('sensitivityControl'),
    chkTargetCap: $('chkTargetCap'),
    targetPresets: $('targetPresets'),
    targetInputs: $('targetInputs'),
    rangeTarget: $('rangeTarget'),
    numTarget: $('numTarget'),
    targetMaxLabel: $('targetMaxLabel'),
    btnToggleTimeline: $('btnToggleTimeline'),
    btnResetOverrides: $('btnResetOverrides'),
    timelineCard: $('timelineCard'),
    timelineBars: $('timelineBars'),
    btnClearMonthFilter: $('btnClearMonthFilter'),

    tabCountSelected: $('tabCountSelected'),
    tabCountGroups: $('tabCountGroups'),
    tabCountTrimmed: $('tabCountTrimmed'),
    tabCountAll: $('tabCountAll'),
    tabBtnTrimmed: $('tabBtnTrimmed'),
    activeFilterPill: $('activeFilterPill'),
    searchInput: $('searchInput'),
    contentContainer: $('contentContainer'),
    loadMoreWrap: $('loadMoreWrap'),
    btnLoadMore: $('btnLoadMore'),

    lightbox: $('lightbox'),
    lightboxBackdrop: $('lightboxBackdrop'),
    lbFilename: $('lbFilename'),
    lbMeta: $('lbMeta'),
    lbToggleKeep: $('lbToggleKeep'),
    lbClose: $('lbClose'),
    lbPrev: $('lbPrev'),
    lbNext: $('lbNext'),
    lbImage: $('lbImage'),
    lbSiblingsWrap: $('lbSiblingsWrap'),
    lbSiblings: $('lbSiblings'),

    exportModal: $('exportModal'),
    exportModalTitle: $('exportModalTitle'),
    exportModalSub: $('exportModalSub'),
    exportProgressBar: $('exportProgressBar'),
    exportCounter: $('exportCounter'),
    exportPercent: $('exportPercent'),

    shareModal: $('shareModal'),
    shareBackdrop: $('shareBackdrop'),
    btnCloseShare: $('btnCloseShare'),
    toast: $('toast')
  };

  let toastTimer = null;
  function showToast(msg, ms = 3200) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), ms);
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)} KB`;
    if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
    return `${(bytes / 1073741824).toFixed(2)} GB`;
  }

  function formatDateTime(tsSec) {
    if (!tsSec) return 'Unknown date';
    const d = new Date(tsSec * 1000);
    return d.toISOString().replace('T', ' ').slice(0, 16);
  }

  function formatDuration(sec) {
    if (!isFinite(sec) || sec > 1e11) return 'Different dates';
    if (sec < 60) return `${Math.round(sec)}s apart`;
    if (sec < 3600) return `${(sec / 60).toFixed(1)}m apart`;
    if (sec < 86400) return `${(sec / 3600).toFixed(1)}h apart`;
    return `${Math.round(sec / 86400)}d apart`;
  }

  function formatMonthLabel(mk) {
    if (!mk || mk === 'unknown') return 'Unknown Date';
    const [y, m] = mk.split('-');
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${names[+m - 1] || m} ${y}`;
  }

  function cleanupThumbs() {
    for (const it of state.items) {
      if (it.thumbUrl) URL.revokeObjectURL(it.thumbUrl);
    }
    state.items = [];
    state.groups = [];
    state.prunedSteps = [];
    state.manualPinGroups.clear();
    state.manualDropGroups.clear();
    state.monthFilter = null;
    state.searchQuery = '';
    els.searchInput.value = '';
  }

  function resetToLanding() {
    state.scanCancelled = true;
    closeLightbox();
    cleanupThumbs();
    els.scanView.classList.add('hidden');
    els.workspaceView.classList.add('hidden');
    els.landingView.classList.remove('hidden');
    els.btnNewScan.classList.add('hidden');
  }

  /* ---------- FILE INGESTION (FOLDER, FILES, DRAG & DROP) ---------- */
  async function collectFilesFromDataTransfer(dt) {
    const entries = [];
    if (dt.items) {
      for (const item of dt.items) {
        if (item.kind === 'file') {
          const entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
          if (entry) entries.push(entry);
          else {
            const f = item.getAsFile();
            if (f) entries.push({ isDirectFile: true, file: f });
          }
        }
      }
    }
    const collected = [];
    async function walk(entry) {
      if (entry.isDirectFile) {
        collected.push(entry.file);
      } else if (entry.isFile) {
        const f = await new Promise((res, rej) => entry.file(res, rej));
        collected.push(f);
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        while (true) {
          const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
          if (!batch || batch.length === 0) break;
          for (const child of batch) await walk(child);
        }
      }
    }
    for (const e of entries) await walk(e);
    return collected;
  }

  async function pickFolderWithFSAPI() {
    if (typeof window.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
        const files = [];
        async function walkHandle(handle) {
          for await (const [, entry] of handle.entries()) {
            if (entry.kind === 'file') {
              files.push(await entry.getFile());
            } else if (entry.kind === 'directory') {
              await walkHandle(entry);
            }
          }
        }
        await walkHandle(dirHandle);
        if (files.length) startScan(files);
        else showToast('No files found in that folder.');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    els.inputFolder.value = '';
    els.inputFolder.click();
  }

  /* ---------- PARALLEL SCAN PIPELINE ---------- */
  async function startScan(rawFiles) {
    const imageFiles = [];
    let skipped = 0;
    for (const f of rawFiles) {
      if (!f || !f.name) continue;
      if (f.name.startsWith('.')) continue;
      if ((f.type && f.type.startsWith('image/')) || IMAGE_EXTS.test(f.name)) {
        imageFiles.push(f);
      } else {
        skipped++;
      }
    }

    if (imageFiles.length === 0) {
      showToast('No supported image files (JPG, PNG, WebP) found.');
      return;
    }

    cleanupThumbs();
    state.skippedNonImages = skipped;
    state.scanCancelled = false;

    els.landingView.classList.add('hidden');
    els.workspaceView.classList.add('hidden');
    els.scanView.classList.remove('hidden');
    els.btnNewScan.classList.remove('hidden');
    els.scanPreviewStrip.innerHTML = '';
    els.scanTitle.textContent = `Scanning ${imageFiles.length.toLocaleString()} photos…`;
    els.scanSub.textContent = skipped > 0
      ? `Analyzing visual features & EXIF timestamps (${skipped} non-photo file${skipped === 1 ? '' : 's'} skipped)`
      : 'Analyzing visual features, EXIF timestamps, sharpness & exposure';
    els.scanProgressBar.style.width = '0%';
    els.scanCounter.textContent = `0 / ${imageFiles.length}`;
    els.scanSpeed.textContent = 'Starting workers…';

    const t0 = performance.now();
    const total = imageFiles.length;
    const analyzed = new Array(total);
    let doneCount = 0;
    let nextIdx = 0;

    // Step A: Read EXIF metadata in fast batches on main thread (only 128 KB slice per file)
    const metas = new Array(total);
    const metaPool = 12;
    let mCursor = 0;
    async function metaWorker() {
      while (mCursor < total && !state.scanCancelled) {
        const i = mCursor++;
        metas[i] = await window.PhotoExif.extractMetadata(imageFiles[i]);
      }
    }
    await Promise.all(Array.from({ length: Math.min(metaPool, total) }, metaWorker));
    if (state.scanCancelled) return;

    // Step B: Parallel visual analysis via Web Worker Pool (or main-thread fallback)
    const poolSize = Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2));
    const pool = window.PhotoWorkers.createWorkerPool(poolSize);

    function finishItem(i, res) {
      const file = imageFiles[i];
      const meta = metas[i] || { timestampSec: 0, hasExifTime: false, isWhatsApp: false };
      if (res && res.ok) {
        const thumbUrl = res.thumbBlob ? URL.createObjectURL(res.thumbBlob) : URL.createObjectURL(file);
        analyzed[i] = {
          id: i,
          file,
          fileName: file.name,
          fileSize: file.size,
          width: res.width,
          height: res.height,
          timestampSec: meta.timestampSec,
          hasExifTime: meta.hasExifTime,
          hasReliableTime: meta.timeSource === 'exif' || meta.timeSource === 'filename',
          isWhatsApp: meta.isWhatsApp,
          dayKey: window.PhotoCluster.dateKeyUTC(meta.timestampSec),
          monthKey: window.PhotoCluster.monthKeyUTC(meta.timestampSec),
          pHashLo: res.pHashLo,
          pHashHi: res.pHashHi,
          spatialVec: res.spatialVec,
          colorHist: res.colorHist,
          sharpness: res.sharpness,
          exposureScore: res.exposureScore,
          contrast: res.contrast,
          thumbUrl
        };
        // Flash thumbnail into preview strip
        if (doneCount % Math.max(1, Math.floor(total / 24)) === 0 || doneCount < 10) {
          const img = document.createElement('img');
          img.src = thumbUrl;
          els.scanPreviewStrip.prepend(img);
          if (els.scanPreviewStrip.children.length > 14) {
            els.scanPreviewStrip.lastElementChild.remove();
          }
        }
      }
      doneCount++;
      const pct = Math.round((doneCount / total) * 100);
      els.scanProgressBar.style.width = `${pct}%`;
      els.scanCounter.textContent = `${doneCount.toLocaleString()} / ${total.toLocaleString()} photos (${pct}%)`;
      const elapsedSec = Math.max(0.1, (performance.now() - t0) / 1000);
      els.scanSpeed.textContent = `${(doneCount / elapsedSec).toFixed(1)} photos/sec`;
    }

    if (pool) {
      await new Promise(resolve => {
        let activeWorkers = 0;
        function dispatch(worker) {
          if (state.scanCancelled || nextIdx >= total) {
            if (activeWorkers === 0) resolve();
            return;
          }
          const idx = nextIdx++;
          activeWorkers++;
          worker.onmessage = e => {
            activeWorkers--;
            finishItem(e.data.id, e.data);
            dispatch(worker);
          };
          worker.onerror = () => {
            activeWorkers--;
            finishItem(idx, { ok: false });
            dispatch(worker);
          };
          worker.postMessage({ id: idx, file: imageFiles[idx] });
        }
        for (const w of pool.workers) dispatch(w);
        if (total === 0) resolve();
      });
      pool.terminate();
    } else {
      for (let i = 0; i < total; i++) {
        if (state.scanCancelled) break;
        const res = await window.PhotoWorkers.analyzeOnMainThread(imageFiles[i]).catch(() => ({ ok: false }));
        finishItem(i, res);
      }
    }

    if (state.scanCancelled) return;

    state.items = analyzed.filter(Boolean);
    if (state.items.length === 0) {
      showToast('Could not decode any images from that selection.');
      resetToLanding();
      return;
    }

    // Re-index items chronologically
    state.items.sort((a, b) => (a.timestampSec - b.timestampSec) || a.fileName.localeCompare(b.fileName));
    state.items.forEach((it, idx) => { it.id = idx; });

    runClustering(true);

    els.scanView.classList.add('hidden');
    els.workspaceView.classList.remove('hidden');
    showToast(`Scanned ${state.items.length.toLocaleString()} photos in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
  }

  /* ---------- CLUSTERING + TARGET PRUNING ---------- */
  function runClustering(resetTargetDefaults = false) {
    state.groups = window.PhotoCluster.clusterSimilarPhotos(state.items, state.sensitivity);
    state.itemToGroupIdx = new Map();
    state.groups.forEach((g, gi) => {
      for (const itemIdx of g.memberIndices) state.itemToGroupIdx.set(itemIdx, gi);
    });
    state.manualPinGroups.clear();
    state.manualDropGroups.clear();

    const maxG = state.groups.length;
    els.rangeTarget.min = 1;
    els.rangeTarget.max = Math.max(1, maxG);
    els.numTarget.max = Math.max(1, maxG);
    els.targetMaxLabel.textContent = `of ${maxG.toLocaleString()} unique`;

    if (resetTargetDefaults) {
      if (state.preScanTarget && state.preScanTarget >= 1 && state.preScanTarget < maxG) {
        state.useTargetCap = true;
        state.targetCount = state.preScanTarget;
      } else {
        state.useTargetCap = false;
        // Suggest a sensible dynamic starting slider position (60% of unique moments) if user later enables the cap
        state.targetCount = Math.max(1, Math.round(maxG * 0.6));
      }
      els.chkTargetCap.checked = state.useTargetCap;
      els.rangeTarget.value = state.targetCount;
      els.numTarget.value = state.targetCount;
    } else if (!state.targetCount || state.targetCount > maxG) {
      state.targetCount = maxG;
      els.rangeTarget.value = maxG;
      els.numTarget.value = maxG;
    }

    renderDynamicPresets(maxG);
    recomputeSelection();
  }

  function renderDynamicPresets(maxG) {
    els.targetPresets.innerHTML = '';
    if (maxG <= 2) return;

    const pcts = [0.25, 0.5, 0.75];
    const seen = new Set();
    for (const pct of pcts) {
      const val = Math.max(1, Math.round(maxG * pct));
      if (val >= maxG || seen.has(val)) continue;
      seen.add(val);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.dataset.target = String(val);
      btn.textContent = `${val} (${Math.round(pct * 100)}%)`;
      els.targetPresets.appendChild(btn);
    }
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'chip';
    allBtn.dataset.target = 'all';
    allBtn.textContent = `All (${maxG})`;
    els.targetPresets.appendChild(allBtn);
  }

  function recomputeSelection() {
    const cap = state.useTargetCap ? Math.min(state.targetCount, state.groups.length) : state.groups.length;
    const res = window.PhotoCluster.pruneToTargetCount(state.items, state.groups, cap);
    state.keptGroupIndices = res.keptGroupIndices;
    state.prunedSteps = res.prunedSteps;
    state.renderLimit = PAGE_SIZE;

    updateControlsUI();
    updateStatsAndTabs();
    if (state.showTimeline) renderTimeline();
    renderContent();
  }

  function getFinalSelectedGroupSet() {
    const set = new Set(state.keptGroupIndices);
    for (const gi of state.manualPinGroups) set.add(gi);
    for (const gi of state.manualDropGroups) set.delete(gi);
    return set;
  }

  function getFinalSelectedItems() {
    const gSet = getFinalSelectedGroupSet();
    const list = [];
    for (let gi = 0; gi < state.groups.length; gi++) {
      if (gSet.has(gi)) list.push(state.items[state.groups[gi].selectedIdx]);
    }
    return list;
  }

  /* ---------- UI UPDATES ---------- */
  function updateControlsUI() {
    els.targetInputs.classList.toggle('disabled', !state.useTargetCap);
    els.tabBtnTrimmed.classList.toggle('hidden', !state.useTargetCap || state.prunedSteps.length === 0);
    if (state.activeTab === 'trimmed' && (!state.useTargetCap || state.prunedSteps.length === 0)) {
      switchTab('selected');
    }

    const hasManual = state.manualPinGroups.size > 0 || state.manualDropGroups.size > 0;
    els.btnResetOverrides.classList.toggle('hidden', !hasManual);

    for (const chip of els.targetPresets.querySelectorAll('.chip')) {
      if (chip.dataset.target === 'all') {
        chip.classList.toggle('active', !state.useTargetCap);
      } else {
        const val = +chip.dataset.target;
        chip.classList.toggle('active', state.useTargetCap && state.targetCount === val);
      }
    }
  }

  function updateStatsAndTabs() {
    const finalItems = getFinalSelectedItems();
    const multiGroups = state.groups.filter(g => g.memberIndices.length > 1);
    const totalBytes = finalItems.reduce((s, it) => s + it.fileSize, 0);
    const origBytes = state.items.reduce((s, it) => s + it.fileSize, 0);

    els.statScanned.textContent = state.items.length.toLocaleString();
    els.statUnique.textContent = state.groups.length.toLocaleString();
    els.statSelected.textContent = finalItems.length.toLocaleString();

    const skipTxt = state.skippedNonImages > 0 ? ` · ${state.skippedNonImages} videos skipped` : '';
    els.statMeta.textContent = `${formatBytes(totalBytes)} (down from ${formatBytes(origBytes)})${skipTxt}`;

    els.tabCountSelected.textContent = finalItems.length;
    els.tabCountGroups.textContent = multiGroups.length;
    els.tabCountTrimmed.textContent = state.prunedSteps.length;
    els.tabCountAll.textContent = state.items.length;

    if (state.monthFilter) {
      els.activeFilterPill.textContent = `${formatMonthLabel(state.monthFilter)} ✕`;
      els.activeFilterPill.classList.remove('hidden');
      els.btnClearMonthFilter.classList.remove('hidden');
    } else {
      els.activeFilterPill.classList.add('hidden');
      els.btnClearMonthFilter.classList.add('hidden');
    }
  }

  function renderTimeline() {
    const gSet = getFinalSelectedGroupSet();
    const byMonth = new Map();
    for (let gi = 0; gi < state.groups.length; gi++) {
      const it = state.items[state.groups[gi].selectedIdx];
      const mk = it.monthKey;
      if (!byMonth.has(mk)) byMonth.set(mk, { unique: 0, kept: 0 });
      const rec = byMonth.get(mk);
      rec.unique++;
      if (gSet.has(gi)) rec.kept++;
    }
    const keys = Array.from(byMonth.keys()).sort();
    const maxVal = Math.max(1, ...Array.from(byMonth.values()).map(v => v.unique));

    els.timelineBars.innerHTML = '';
    for (const mk of keys) {
      const rec = byMonth.get(mk);
      const bgPct = Math.max(6, Math.round((rec.unique / maxVal) * 100));
      const fgPct = rec.unique > 0 ? Math.round((rec.kept / rec.unique) * 100) : 0;

      const col = document.createElement('div');
      col.className = 'tbar-col' + (state.monthFilter === mk ? ' active' : '');
      col.title = `${formatMonthLabel(mk)}: ${rec.kept} selected / ${rec.unique} unique moments`;
      col.innerHTML = `
        <div class="tbar-num">${rec.kept}</div>
        <div class="tbar-stack">
          <div class="tbar-bg" style="height:${bgPct}%">
            <div class="tbar-fg" style="height:${fgPct}%"></div>
          </div>
        </div>
        <div class="tbar-label">${mk === 'unknown' ? 'N/A' : mk.slice(2)}</div>
      `;
      col.onclick = () => {
        state.monthFilter = state.monthFilter === mk ? null : mk;
        state.renderLimit = PAGE_SIZE;
        updateStatsAndTabs();
        renderTimeline();
        renderContent();
      };
      els.timelineBars.appendChild(col);
    }
  }

  function matchesFilter(it) {
    if (state.monthFilter && it.monthKey !== state.monthFilter) return false;
    if (state.searchQuery) {
      const q = state.searchQuery.toLowerCase();
      if (!it.fileName.toLowerCase().includes(q) && !it.dayKey.includes(q)) return false;
    }
    return true;
  }

  function switchTab(tab) {
    state.activeTab = tab;
    state.renderLimit = PAGE_SIZE;
    for (const btn of document.querySelectorAll('.tab')) {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    }
    renderContent();
  }

  /* ---------- MAIN CONTENT RENDERERS ---------- */
  function renderContent() {
    const container = els.contentContainer;
    container.innerHTML = '';
    els.loadMoreWrap.classList.add('hidden');

    if (state.activeTab === 'selected') renderSelectedTab(container);
    else if (state.activeTab === 'groups') renderGroupsTab(container);
    else if (state.activeTab === 'trimmed') renderTrimmedTab(container);
    else renderAllTab(container);
  }

  function createPhotoCard(it, opts = {}) {
    const card = document.createElement('div');
    card.className = 'photo-card' + (opts.dropped ? ' is-dropped' : '');

    let badgesHtml = '';
    if (opts.badgeText) {
      badgesHtml += `<span class="badge ${opts.badgeClass || 'badge-kept'}">${opts.badgeText}</span>`;
    }
    if (opts.burstSize > 1) {
      badgesHtml += `<span class="badge badge-burst">1 of ${opts.burstSize}</span>`;
    }

    card.innerHTML = `
      <div class="photo-thumb-wrap">
        <img src="${it.thumbUrl}" loading="lazy" alt="${it.fileName}" />
        ${badgesHtml}
        ${opts.quickBtnText ? `<button class="btn btn-xs ${opts.quickBtnClass || 'btn-secondary'} quick-act" type="button">${opts.quickBtnText}</button>` : ''}
      </div>
      <div class="photo-card-foot">
        <span class="photo-name" title="${it.fileName}">${it.fileName}</span>
        <span class="photo-sub">${it.dayKey !== 'unknown' ? it.dayKey.slice(5) : ''}</span>
      </div>
    `;

    card.onclick = e => {
      if (e.target.closest('.quick-act')) return;
      if (opts.onClick) opts.onClick();
    };
    const qBtn = card.querySelector('.quick-act');
    if (qBtn && opts.onQuickAction) {
      qBtn.onclick = e => {
        e.stopPropagation();
        opts.onQuickAction();
      };
    }
    return card;
  }

  function renderSelectedTab(container) {
    const gSet = getFinalSelectedGroupSet();
    const list = [];
    for (let gi = 0; gi < state.groups.length; gi++) {
      if (!gSet.has(gi)) continue;
      const g = state.groups[gi];
      const it = state.items[g.selectedIdx];
      if (matchesFilter(it)) list.push({ gi, g, it });
    }

    if (list.length === 0) {
      container.innerHTML = '<div class="empty-state">No selected photos match the current filter.</div>';
      return;
    }

    const slice = list.slice(0, state.renderLimit);
    const navIndices = list.map(x => x.it.id);

    // Group visually by month
    let curMonth = null;
    let curGrid = null;
    for (let pos = 0; pos < slice.length; pos++) {
      const { gi, g, it } = slice[pos];
      if (it.monthKey !== curMonth) {
        curMonth = it.monthKey;
        const monthTotal = list.filter(x => x.it.monthKey === curMonth).length;
        const h = document.createElement('div');
        h.className = 'month-heading';
        h.innerHTML = `${formatMonthLabel(curMonth)} <span>${monthTotal} photo${monthTotal === 1 ? '' : 's'}</span>`;
        container.appendChild(h);

        curGrid = document.createElement('div');
        curGrid.className = 'photo-grid';
        container.appendChild(curGrid);
      }

      const card = createPhotoCard(it, {
        burstSize: g.memberIndices.length,
        quickBtnText: 'Exclude',
        quickBtnClass: 'btn-drop',
        onClick: () => openLightbox(navIndices, pos),
        onQuickAction: () => {
          state.manualPinGroups.delete(gi);
          state.manualDropGroups.add(gi);
          updateControlsUI();
          updateStatsAndTabs();
          if (state.showTimeline) renderTimeline();
          renderContent();
          showToast(`Excluded ${it.fileName}`);
        }
      });
      curGrid.appendChild(card);
    }

    if (list.length > state.renderLimit) {
      els.loadMoreWrap.classList.remove('hidden');
      els.btnLoadMore.textContent = `Load more (${list.length - state.renderLimit} remaining)`;
    }
  }

  function renderGroupsTab(container) {
    const gSet = getFinalSelectedGroupSet();
    const multi = [];
    for (let gi = 0; gi < state.groups.length; gi++) {
      const g = state.groups[gi];
      if (g.memberIndices.length < 2) continue;
      if (!g.memberIndices.some(idx => matchesFilter(state.items[idx]))) continue;
      multi.push({ gi, g });
    }
    // Largest bursts first
    multi.sort((a, b) => b.g.memberIndices.length - a.g.memberIndices.length);

    if (multi.length === 0) {
      container.innerHTML = '<div class="empty-state">No similar photo groups found with current sensitivity/filter.</div>';
      return;
    }

    const wrap = document.createElement('div');
    wrap.className = 'groups-list';
    const slice = multi.slice(0, Math.ceil(state.renderLimit / 3));

    for (const { gi, g } of slice) {
      const isKeptGroup = gSet.has(gi);
      const card = document.createElement('div');
      card.className = 'group-card';

      const winner = state.items[g.selectedIdx];
      const statusBadge = isKeptGroup
        ? '<span class="badge badge-kept" style="position:static">Included</span>'
        : '<span class="badge badge-drop" style="position:static">Trimmed by target cap</span>';

      card.innerHTML = `
        <div class="group-head">
          <div class="group-head-left">
            <strong>Group #${g.groupId}</strong>
            <span class="muted small">${g.memberIndices.length} similar photos · ${formatDateTime(winner.timestampSec)}${g.timeSpanSec > 0 ? ` · ${g.timeSpanSec}s span` : ''}</span>
            ${statusBadge}
          </div>
          <span class="muted small">Click any photo to pick as best · Double-click to zoom</span>
        </div>
        <div class="group-strip"></div>
      `;

      const strip = card.querySelector('.group-strip');
      // Show winner first, then rest in chronological order
      const ordered = [g.selectedIdx, ...g.memberIndices.filter(idx => idx !== g.selectedIdx)];
      for (const idx of ordered) {
        const it = state.items[idx];
        const isWin = idx === g.selectedIdx;
        const itemEl = document.createElement('div');
        itemEl.className = 'group-item' + (isWin ? ' is-winner' : '');
        itemEl.innerHTML = `
          <div class="photo-thumb-wrap">
            <img src="${it.thumbUrl}" loading="lazy" alt="${it.fileName}" />
            ${isWin ? '<span class="badge badge-best">BEST</span>' : ''}
          </div>
          <div class="photo-card-foot">
            <span class="photo-name" title="${it.fileName}">${it.fileName}</span>
            <span class="photo-sub">${it.width}×${it.height}</span>
          </div>
        `;
        itemEl.onclick = () => {
          if (g.selectedIdx !== idx) {
            g.selectedIdx = idx;
            updateStatsAndTabs();
            renderContent();
            showToast(`Switched Group #${g.groupId} pick to ${it.fileName}`);
          } else {
            openLightbox(ordered, ordered.indexOf(idx));
          }
        };
        itemEl.ondblclick = () => openLightbox(ordered, ordered.indexOf(idx));
        strip.appendChild(itemEl);
      }

      wrap.appendChild(card);
    }

    container.appendChild(wrap);
    if (multi.length > slice.length) {
      els.loadMoreWrap.classList.remove('hidden');
      els.btnLoadMore.textContent = `Load more groups (${multi.length - slice.length} remaining)`;
    }
  }

  function renderTrimmedTab(container) {
    const gSet = getFinalSelectedGroupSet();
    // Show hardest/closest cutoffs first (reverse order of pruning) so user sees borderline cuts at top
    const steps = [...state.prunedSteps].reverse().filter(st => {
      const keptIt = state.items[state.groups[st.keptGroupIdx].selectedIdx];
      const dropIt = state.items[state.groups[st.droppedGroupIdx].selectedIdx];
      return matchesFilter(keptIt) || matchesFilter(dropIt);
    });

    if (steps.length === 0) {
      container.innerHTML = '<div class="empty-state">No trimmed photos match the current filter.</div>';
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'trimmed-grid';
    const slice = steps.slice(0, Math.ceil(state.renderLimit / 2));

    for (const st of slice) {
      const kIdx = st.keptGroupIdx;
      const dIdx = st.droppedGroupIdx;
      const keptIt = state.items[state.groups[kIdx].selectedIdx];
      const dropIt = state.items[state.groups[dIdx].selectedIdx];
      const dropRestored = gSet.has(dIdx);
      const keptDropped = !gSet.has(kIdx);

      const card = document.createElement('div');
      card.className = 'pair-card';
      card.innerHTML = `
        <div class="pair-head">
          <span class="muted small"><strong>Cut #${st.step}</strong> · ${formatDuration(st.dtSec)} · ${Math.round(st.visualSim * 100)}% visual match</span>
          <div class="pair-actions">
            <button type="button" class="btn btn-xs btn-secondary btn-swap" title="Keep the trimmed photo instead of its partner">Swap</button>
            <button type="button" class="btn btn-xs ${dropRestored ? 'btn-drop' : 'btn-keep'} btn-restore">${dropRestored ? 'Re-trim' : 'Restore Both'}</button>
          </div>
        </div>
        <div class="pair-photos"></div>
      `;

      const photosWrap = card.querySelector('.pair-photos');
      photosWrap.appendChild(createPhotoCard(keptIt, {
        dropped: keptDropped,
        badgeText: keptDropped ? 'SWAPPED OUT' : 'KEPT',
        badgeClass: keptDropped ? 'badge-drop' : 'badge-kept',
        onClick: () => openLightbox([keptIt.id, dropIt.id], 0)
      }));
      photosWrap.appendChild(createPhotoCard(dropIt, {
        dropped: !dropRestored,
        badgeText: dropRestored ? 'RESTORED' : 'TRIMMED',
        badgeClass: dropRestored ? 'badge-kept' : 'badge-drop',
        onClick: () => openLightbox([keptIt.id, dropIt.id], 1)
      }));

      card.querySelector('.btn-swap').onclick = () => {
        if (!dropRestored) {
          state.manualPinGroups.add(dIdx);
          state.manualDropGroups.delete(dIdx);
          state.manualDropGroups.add(kIdx);
          state.manualPinGroups.delete(kIdx);
        } else {
          state.manualPinGroups.delete(dIdx);
          state.manualDropGroups.delete(kIdx);
        }
        updateControlsUI();
        updateStatsAndTabs();
        if (state.showTimeline) renderTimeline();
        renderContent();
      };

      card.querySelector('.btn-restore').onclick = () => {
        if (dropRestored) {
          state.manualPinGroups.delete(dIdx);
          state.manualDropGroups.add(dIdx);
        } else {
          state.manualDropGroups.delete(dIdx);
          state.manualPinGroups.add(dIdx);
        }
        updateControlsUI();
        updateStatsAndTabs();
        if (state.showTimeline) renderTimeline();
        renderContent();
      };

      grid.appendChild(card);
    }

    container.appendChild(grid);
    if (steps.length > slice.length) {
      els.loadMoreWrap.classList.remove('hidden');
      els.btnLoadMore.textContent = `Load more pairs (${steps.length - slice.length} remaining)`;
    }
  }

  function renderAllTab(container) {
    const gSet = getFinalSelectedGroupSet();
    const list = state.items.filter(matchesFilter);
    if (list.length === 0) {
      container.innerHTML = '<div class="empty-state">No photos match the current filter.</div>';
      return;
    }

    const slice = list.slice(0, state.renderLimit);
    const navIndices = list.map(it => it.id);
    const grid = document.createElement('div');
    grid.className = 'photo-grid';

    for (let pos = 0; pos < slice.length; pos++) {
      const it = slice[pos];
      const gi = state.itemToGroupIdx.get(it.id);
      const g = state.groups[gi];
      const isWinner = g.selectedIdx === it.id;
      const isKept = isWinner && gSet.has(gi);

      grid.appendChild(createPhotoCard(it, {
        dropped: !isKept,
        badgeText: isKept ? 'SELECTED' : (isWinner ? 'TRIMMED' : 'DUPLICATE'),
        badgeClass: isKept ? 'badge-kept' : 'badge-drop',
        burstSize: g.memberIndices.length,
        onClick: () => openLightbox(navIndices, pos)
      }));
    }
    container.appendChild(grid);

    if (list.length > state.renderLimit) {
      els.loadMoreWrap.classList.remove('hidden');
      els.btnLoadMore.textContent = `Load more (${list.length - state.renderLimit} remaining)`;
    }
  }

  /* ---------- LIGHTBOX ---------- */
  function openLightbox(itemIndices, pos) {
    state.lightboxList = itemIndices;
    state.lightboxPos = Math.max(0, Math.min(pos, itemIndices.length - 1));
    els.lightbox.classList.remove('hidden');
    renderLightbox();
  }

  function closeLightbox() {
    els.lightbox.classList.add('hidden');
    if (state.lightboxFullUrl) {
      URL.revokeObjectURL(state.lightboxFullUrl);
      state.lightboxFullUrl = null;
    }
    els.lbImage.src = '';
  }

  function renderLightbox() {
    const idx = state.lightboxList[state.lightboxPos];
    const it = state.items[idx];
    if (!it) return;

    if (state.lightboxFullUrl) URL.revokeObjectURL(state.lightboxFullUrl);
    state.lightboxFullUrl = URL.createObjectURL(it.file);
    els.lbImage.src = state.lightboxFullUrl;

    const gi = state.itemToGroupIdx.get(idx);
    const g = state.groups[gi];
    const gSet = getFinalSelectedGroupSet();
    const isKept = g.selectedIdx === idx && gSet.has(gi);

    els.lbFilename.textContent = it.fileName;
    els.lbMeta.textContent = `${formatDateTime(it.timestampSec)} · ${it.width}×${it.height} · ${formatBytes(it.fileSize)} · Sharpness ${Math.round(it.sharpness)} · ${state.lightboxPos + 1} / ${state.lightboxList.length}`;

    els.lbToggleKeep.textContent = isKept ? '✓ Selected (click to exclude)' : '+ Select this photo';
    els.lbToggleKeep.className = 'btn btn-sm ' + (isKept ? 'btn-keep' : 'btn-secondary');
    els.lbToggleKeep.onclick = () => {
      if (isKept) {
        state.manualPinGroups.delete(gi);
        state.manualDropGroups.add(gi);
      } else {
        g.selectedIdx = idx;
        state.manualDropGroups.delete(gi);
        state.manualPinGroups.add(gi);
      }
      updateControlsUI();
      updateStatsAndTabs();
      if (state.showTimeline) renderTimeline();
      renderContent();
      renderLightbox();
    };

    els.lbPrev.style.visibility = state.lightboxPos > 0 ? 'visible' : 'hidden';
    els.lbNext.style.visibility = state.lightboxPos < state.lightboxList.length - 1 ? 'visible' : 'hidden';

    if (g.memberIndices.length > 1) {
      els.lbSiblingsWrap.classList.remove('hidden');
      els.lbSiblings.innerHTML = '';
      for (const sIdx of g.memberIndices) {
        const sit = state.items[sIdx];
        const th = document.createElement('div');
        th.className = 'lb-sib-thumb' + (sIdx === idx ? ' active' : '');
        th.innerHTML = `<img src="${sit.thumbUrl}" alt="${sit.fileName}" />${sIdx === g.selectedIdx ? '<span class="badge badge-best" style="top:3px;left:3px;font-size:0.62rem;padding:1px 4px">BEST</span>' : ''}`;
        th.onclick = () => {
          g.selectedIdx = sIdx;
          const newPos = state.lightboxList.indexOf(sIdx);
          if (newPos >= 0) state.lightboxPos = newPos;
          else state.lightboxList[state.lightboxPos] = sIdx;
          updateStatsAndTabs();
          renderContent();
          renderLightbox();
        };
        els.lbSiblings.appendChild(th);
      }
    } else {
      els.lbSiblingsWrap.classList.add('hidden');
    }
  }

  /* ---------- EXPORTS ---------- */
  function showExportModal(title, sub) {
    els.exportModalTitle.textContent = title;
    els.exportModalSub.textContent = sub;
    els.exportProgressBar.style.width = '0%';
    els.exportCounter.textContent = '0 / 0';
    els.exportPercent.textContent = '0%';
    els.exportModal.classList.remove('hidden');
  }

  function updateExportProgress(done, total) {
    const pct = Math.round((done / Math.max(1, total)) * 100);
    els.exportProgressBar.style.width = `${pct}%`;
    els.exportCounter.textContent = `${done} / ${total} files`;
    els.exportPercent.textContent = `${pct}%`;
  }

  async function handleExportFolder() {
    const selected = getFinalSelectedItems();
    if (!selected.length) { showToast('No photos selected to export.'); return; }
    const folderName = `selected-photos-${selected.length}`;
    try {
      showExportModal('Copying original photos to folder…', `Saving into subfolder "${folderName}"`);
      const name = await window.PhotoExport.saveFilesToDirectory(
        selected.map(it => it.file),
        folderName,
        updateExportProgress
      );
      els.exportModal.classList.add('hidden');
      showToast(`Saved ${selected.length} original photos to "${name}"!`, 4500);
    } catch (err) {
      els.exportModal.classList.add('hidden');
      if (err && err.name === 'AbortError') return;
      showToast(err && err.message ? err.message : 'Folder export failed.', 4500);
    }
  }

  async function handleExportZip() {
    const selected = getFinalSelectedItems();
    if (!selected.length) { showToast('No photos selected to export.'); return; }
    const totalBytes = selected.reduce((s, it) => s + it.fileSize, 0);
    if (totalBytes > 750 * 1048576 && typeof window.showDirectoryPicker === 'function') {
      const ok = confirm(
        `These ${selected.length} photos total ${formatBytes(totalBytes)}. Creating a single large ZIP in browser memory may be slow.\n\nTip: "Save to Folder" copies directly to disk with zero memory limit.\n\nContinue building ZIP anyway?`
      );
      if (!ok) return;
    }

    try {
      showExportModal('Building lossless ZIP archive…', `Packaging ${selected.length} original photos (${formatBytes(totalBytes)})`);
      const blob = await window.PhotoExport.buildZipBlob(selected.map(it => it.file), updateExportProgress);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `curated-photos-${selected.length}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      els.exportModal.classList.add('hidden');
      showToast(`Downloaded curated-photos-${selected.length}.zip!`);
    } catch (err) {
      els.exportModal.classList.add('hidden');
      showToast('ZIP export failed: ' + (err && err.message ? err.message : String(err)), 4500);
    }
  }

  function handleExportCsv() {
    const gSet = getFinalSelectedGroupSet();
    const rows = [['GroupId', 'Status', 'GroupSize', 'SelectedFile', 'DateTime', 'Resolution', 'SkippedSimilarFiles']];
    for (let gi = 0; gi < state.groups.length; gi++) {
      const g = state.groups[gi];
      const win = state.items[g.selectedIdx];
      const skipped = g.memberIndices.filter(idx => idx !== g.selectedIdx).map(idx => state.items[idx].fileName).join('; ');
      rows.push([
        g.groupId,
        gSet.has(gi) ? 'SELECTED' : 'TRIMMED',
        g.memberIndices.length,
        win.fileName,
        formatDateTime(win.timestampSec),
        `${win.width}x${win.height}`,
        skipped
      ]);
    }
    const csv = '\uFEFF' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `photocurate-report-${getFinalSelectedItems().length}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast('Exported CSV report');
  }

  /* ---------- EVENT LISTENERS ---------- */
  els.btnPickFolder.onclick = e => { e.stopPropagation(); pickFolderWithFSAPI(); };
  els.btnPickFiles.onclick = e => { e.stopPropagation(); els.inputFiles.value = ''; els.inputFiles.click(); };
  els.preTargetBar.onclick = e => e.stopPropagation();
  els.preModeControl.onclick = e => {
    e.stopPropagation();
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    const mode = btn.dataset.mode;
    for (const b of els.preModeControl.querySelectorAll('.seg-btn')) {
      b.classList.toggle('active', b.dataset.mode === mode);
    }
    if (mode === 'custom') {
      els.preTargetCustom.classList.remove('hidden');
      els.preNumTarget.focus();
      const v = parseInt(els.preNumTarget.value, 10);
      state.preScanTarget = (v > 0) ? v : null;
    } else {
      els.preTargetCustom.classList.add('hidden');
      state.preScanTarget = null;
    }
  };
  els.preNumTarget.oninput = () => {
    const v = parseInt(els.preNumTarget.value, 10);
    state.preScanTarget = (v > 0) ? v : null;
  };
  els.dropZone.onclick = () => pickFolderWithFSAPI();
  els.dropZone.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickFolderWithFSAPI(); } };

  els.inputFolder.onchange = e => { if (e.target.files.length) startScan(Array.from(e.target.files)); };
  els.inputFiles.onchange = e => { if (e.target.files.length) startScan(Array.from(e.target.files)); };

  ['dragenter', 'dragover'].forEach(ev => {
    els.dropZone.addEventListener(ev, e => { e.preventDefault(); els.dropZone.classList.add('drag-over'); });
  });
  ['dragleave', 'drop'].forEach(ev => {
    els.dropZone.addEventListener(ev, e => { e.preventDefault(); els.dropZone.classList.remove('drag-over'); });
  });
  els.dropZone.addEventListener('drop', async e => {
    const files = await collectFilesFromDataTransfer(e.dataTransfer);
    if (files.length) startScan(files);
  });

  els.btnCancelScan.onclick = () => resetToLanding();
  els.btnNewScan.onclick = () => resetToLanding();
  els.brandHome.onclick = () => { if (state.items.length) resetToLanding(); };

  // Sensitivity segmented toggle
  els.sensitivityControl.onclick = e => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    const val = btn.dataset.val;
    if (val === state.sensitivity) return;
    state.sensitivity = val;
    for (const b of els.sensitivityControl.querySelectorAll('.seg-btn')) {
      b.classList.toggle('active', b.dataset.val === val);
    }
    runClustering(false);
    showToast(`Sensitivity set to ${val}`);
  };

  // Target count controls
  els.chkTargetCap.onchange = () => {
    state.useTargetCap = els.chkTargetCap.checked;
    state.manualPinGroups.clear();
    state.manualDropGroups.clear();
    recomputeSelection();
  };

  let targetDebounce = null;
  function setTargetCount(val) {
    const clamped = Math.max(1, Math.min(state.groups.length, Math.round(val) || 1));
    state.targetCount = clamped;
    els.rangeTarget.value = clamped;
    els.numTarget.value = clamped;
    if (!state.useTargetCap) {
      state.useTargetCap = true;
      els.chkTargetCap.checked = true;
    }
    clearTimeout(targetDebounce);
    targetDebounce = setTimeout(() => {
      state.manualPinGroups.clear();
      state.manualDropGroups.clear();
      recomputeSelection();
    }, 60);
  }

  els.rangeTarget.oninput = () => setTargetCount(+els.rangeTarget.value);
  els.numTarget.oninput = () => {
    const raw = parseInt(els.numTarget.value, 10);
    if (!isNaN(raw) && raw >= 1) {
      const clamped = Math.min(state.groups.length, raw);
      state.targetCount = clamped;
      els.rangeTarget.value = clamped;
      if (!state.useTargetCap) {
        state.useTargetCap = true;
        els.chkTargetCap.checked = true;
      }
      clearTimeout(targetDebounce);
      targetDebounce = setTimeout(() => {
        state.manualPinGroups.clear();
        state.manualDropGroups.clear();
        recomputeSelection();
      }, 150);
    }
  };
  els.numTarget.onchange = () => setTargetCount(+els.numTarget.value);
  els.targetPresets.onclick = e => {
    const chip = e.target.closest('.chip');
    if (!chip || chip.disabled) return;
    if (chip.dataset.target === 'all') {
      state.useTargetCap = false;
      els.chkTargetCap.checked = false;
      state.manualPinGroups.clear();
      state.manualDropGroups.clear();
      recomputeSelection();
      return;
    }
    setTargetCount(+chip.dataset.target);
  };

  // Timeline toggle
  els.btnToggleTimeline.onclick = () => {
    state.showTimeline = !state.showTimeline;
    els.timelineCard.classList.toggle('hidden', !state.showTimeline);
    if (state.showTimeline) renderTimeline();
  };
  els.btnClearMonthFilter.onclick = () => {
    state.monthFilter = null;
    updateStatsAndTabs();
    renderTimeline();
    renderContent();
  };
  els.activeFilterPill.onclick = () => {
    state.monthFilter = null;
    updateStatsAndTabs();
    if (state.showTimeline) renderTimeline();
    renderContent();
  };
  els.btnResetOverrides.onclick = () => {
    state.manualPinGroups.clear();
    state.manualDropGroups.clear();
    updateControlsUI();
    updateStatsAndTabs();
    if (state.showTimeline) renderTimeline();
    renderContent();
    showToast('Manual overrides cleared');
  };

  // Tabs & Search
  for (const btn of document.querySelectorAll('.tab')) {
    btn.onclick = () => switchTab(btn.dataset.tab);
  }
  els.searchInput.oninput = () => {
    state.searchQuery = els.searchInput.value.trim();
    state.renderLimit = PAGE_SIZE;
    renderContent();
  };
  els.btnLoadMore.onclick = () => {
    state.renderLimit += PAGE_SIZE;
    renderContent();
  };

  // Exports
  if (typeof window.showDirectoryPicker !== 'function') {
    els.btnExportFolder.title = 'Direct folder saving works in Chrome & Edge. Use Download ZIP in this browser.';
  }
  els.btnExportFolder.onclick = handleExportFolder;
  els.btnExportZip.onclick = handleExportZip;
  els.btnExportCsv.onclick = handleExportCsv;

  // Lightbox events
  els.lbClose.onclick = closeLightbox;
  els.lightboxBackdrop.onclick = closeLightbox;
  els.lbPrev.onclick = () => { if (state.lightboxPos > 0) { state.lightboxPos--; renderLightbox(); } };
  els.lbNext.onclick = () => { if (state.lightboxPos < state.lightboxList.length - 1) { state.lightboxPos++; renderLightbox(); } };

  document.addEventListener('keydown', e => {
    if (!els.lightbox.classList.contains('hidden')) {
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft' && state.lightboxPos > 0) { state.lightboxPos--; renderLightbox(); }
      else if (e.key === 'ArrowRight' && state.lightboxPos < state.lightboxList.length - 1) { state.lightboxPos++; renderLightbox(); }
    } else if (!els.shareModal.classList.contains('hidden') && e.key === 'Escape') {
      els.shareModal.classList.add('hidden');
    }
  });

  // Share modal
  els.btnShareInfo.onclick = () => els.shareModal.classList.remove('hidden');
  els.btnCloseShare.onclick = () => els.shareModal.classList.add('hidden');
  els.shareBackdrop.onclick = () => els.shareModal.classList.add('hidden');

  // Theme toggle
  els.btnTheme.onclick = () => {
    const html = document.documentElement;
    const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    html.setAttribute('data-theme', next);
    els.iconSun.classList.toggle('hidden', next === 'dark');
    els.iconMoon.classList.toggle('hidden', next === 'light');
  };
})();
