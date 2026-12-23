// ===== 我的衣橱 app.js（云同步版）=====
// 数据存 Supabase（Postgres 表 + Storage 照片桶），Mac/iPad 访问同一云端，自动同步

/* ================= 常量 ================= */
const SUPABASE_URL = "https://kjeqrtpnpxkebbqepmzc.supabase.co";
const SUPABASE_ANON = "sb_publishable_Odx1NULhDHSM4qFSGKVRww_2iuV9KIM";

const CATEGORIES = ["上装", "下装", "外套", "连衣裙", "鞋", "包", "配饰"];
const COLORS = [
  "黑色", "白色", "灰色", "米色", "棕色", "卡其", "藏青",
  "蓝色", "红色", "粉色", "橙色", "黄色", "绿色", "紫色",
];
const COLOR_HEX = {
  "黑色": "#2b2b2b", "白色": "#f2f0ec", "灰色": "#9a9a9a", "米色": "#e8dcc8",
  "棕色": "#7a5230", "卡其": "#b8a67e", "藏青": "#2c3e5c", "蓝色": "#4a7fb5",
  "红色": "#c0392b", "粉色": "#e8a0b8", "橙色": "#e08a3c", "黄色": "#e6c34a",
  "绿色": "#6a9a5b", "紫色": "#8a6bb0",
};
const SEASONS = ["春", "夏", "秋", "冬"];
const OCCASIONS = ["日常", "工作", "正式", "运动", "居家"];

/* ================= Supabase API ================= */
function api(path, opts = {}) {
  return fetch(SUPABASE_URL + path, {
    ...opts,
    headers: {
      "apikey": SUPABASE_ANON,
      "Authorization": "Bearer " + SUPABASE_ANON,
      ...(opts.headers || {}),
    },
  });
}
function photoUrl(id) {
  return `${SUPABASE_URL}/storage/v1/object/public/photos/${id}`;
}
async function loadTable(table) {
  const res = await api(`/rest/v1/${table}?select=id,data&order=updated_at.asc`);
  if (!res.ok) throw new Error(`${table} 加载失败: ${res.status}`);
  const rows = await res.json();
  return rows.map((r) => r.data);
}
async function dbUpsert(table, id, data) {
  const res = await api(`/rest/v1/${table}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Prefer": "resolution=merge-duplicates" },
    body: JSON.stringify({ id, data, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new Error(`保存失败: ${res.status}`);
}
async function dbDelete(table, id) {
  const res = await api(`/rest/v1/${table}?id=eq.${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`删除失败: ${res.status}`);
}
async function photoUpload(id, blob) {
  const res = await api(`/storage/v1/object/photos/${id}`, {
    method: "POST",
    headers: { "Content-Type": blob.type || "image/jpeg", "x-upsert": "true" },
    body: blob,
  });
  if (!res.ok) throw new Error(`照片上传失败: ${res.status}`);
}
async function photoRemove(id) {
  await api(`/storage/v1/object/photos/${id}`, { method: "DELETE" });
}

/* ================= 状态 ================= */
let state = {
  clothes: [],
  outfits: [],
  logs: [],
  editingId: null,
  photoBlob: null,   // 表单待保存的新照片 blob（尚未上传）
};
let loaded = false;

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

/* ================= 工具 ================= */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function renderThumb(el, photoId, fallbackText) {
  if (photoId) {
    const img = document.createElement("img");
    img.src = photoUrl(photoId);
    img.onerror = () => { el.textContent = fallbackText || ""; };
    el.innerHTML = "";
    el.appendChild(img);
  } else {
    el.textContent = fallbackText || "";
  }
}

/* ================= 导航 ================= */
function initTabs() {
  $$(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$(".tab").forEach((b) => b.classList.remove("active"));
      $$(".panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      $("#" + btn.dataset.tab).classList.add("active");
      renderCurrent();
    });
  });
}
function renderCurrent() {
  const id = $(".panel.active")?.id;
  if (id === "wardrobe") renderWardrobe();
  else if (id === "outfits") renderOutfits();
  else if (id === "log") renderLog();
  else if (id === "stats") renderStats();
}

/* ================= 衣橱 ================= */
function initFilters() {
  $("#filter-category").innerHTML = '<option value="">全部分类</option>' +
    CATEGORIES.map((c) => `<option>${c}</option>`).join("");
  $("#filter-season").innerHTML = '<option value="">全部季节</option>' +
    SEASONS.map((s) => `<option>${s}</option>`).join("");
  [$("#filter-category"), $("#filter-season"), $("#filter-search")].forEach((el) =>
    el.addEventListener("input", renderWardrobe));
}
function filteredClothes() {
  const cat = $("#filter-category").value;
  const sea = $("#filter-season").value;
  const q = $("#filter-search").value.trim().toLowerCase();
  return state.clothes.filter((c) => {
    if (cat && c.category !== cat) return false;
    if (sea && !(c.seasons || []).includes(sea)) return false;
    if (q && !c.name.toLowerCase().includes(q)) return false;
    return true;
  });
}
function renderWardrobe() {
  const list = filteredClothes();
  $("#clothes-grid").innerHTML = "";
  $("#clothes-count").textContent = `${list.length} / ${state.clothes.length} 件`;
  $("#empty-wardrobe").hidden = state.clothes.length > 0;
  list.forEach((c) => $("#clothes-grid").appendChild(clothesCard(c)));
}
function clothesCard(c) {
  const div = document.createElement("div");
  div.className = "clothes-card";
  div.innerHTML = `
    <div class="thumb"></div>
    <div class="info">
      <div class="name">${esc(c.name)}</div>
      <div class="meta">${esc(c.category)} · ${(c.seasons || []).join("/") || "—"}</div>
      <div class="dots"></div>
    </div>`;
  const thumb = div.querySelector(".thumb");
  renderThumb(thumb, c.photoId, c.category);
  const dots = div.querySelector(".dots");
  (c.colors || []).forEach((col) => {
    const d = document.createElement("span");
    d.className = "dot";
    d.style.background = COLOR_HEX[col] || "#ccc";
    d.title = col;
    dots.appendChild(d);
  });
  div.addEventListener("click", () => openModal(c.id));
  return div;
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (m) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

/* ================= 表单弹窗 ================= */
function initModal() {
  $("#f-category").innerHTML = CATEGORIES.map((c) => `<option>${c}</option>`).join("");
  $("#f-colors").innerHTML = COLORS.map((c) =>
    `<span class="chip" data-val="${c}"><span class="swatch" style="background:${COLOR_HEX[c]}"></span>${c}</span>`).join("");
  $("#f-seasons").innerHTML = SEASONS.map((s) => `<span class="chip" data-val="${s}">${s}</span>`).join("");
  $("#f-occasions").innerHTML = OCCASIONS.map((o) => `<span class="chip" data-val="${o}">${o}</span>`).join("");

  $$("#f-colors .chip, #f-seasons .chip, #f-occasions .chip").forEach((chip) => {
    chip.addEventListener("click", () => chip.classList.toggle("on"));
  });

  // 照片上传（点击：label 默认行为触发透明覆盖的 input；拖入：桌面端用）
  const drop = $("#photo-drop");
  const input = $("#photo-input");
  input.addEventListener("change", () => {
    if (input.files && input.files[0]) setPhotoPreview(input.files[0]);
  });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.style.borderColor = "var(--accent)"; });
  drop.addEventListener("dragleave", () => { drop.style.borderColor = ""; });
  drop.addEventListener("drop", (e) => {
    e.preventDefault(); drop.style.borderColor = "";
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) setPhotoPreview(f);
  });

  $("#add-clothes-btn").addEventListener("click", () => openModal(null));
  $("#modal-close").addEventListener("click", closeModal);
  $("#modal-cancel").addEventListener("click", closeModal);
  $("#modal-save").addEventListener("click", saveClothes);
  $("#modal-delete").addEventListener("click", deleteClothes);
  $("#modal").addEventListener("click", (e) => { if (e.target === $("#modal")) closeModal(); });
}

function setPhotoPreview(file) {
  // Image + canvas 统一转 JPEG，兼容 iPad HEIC 并压缩
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    try {
      const canvas = document.createElement("canvas");
      const maxDim = 1200;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (w > h && w > maxDim) { h = Math.round(h * maxDim / w); w = maxDim; }
      else if (h > maxDim) { w = Math.round(w * maxDim / h); h = maxDim; }
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      canvas.toBlob((blob) => {
        if (blob) state.photoBlob = blob;
        $("#photo-preview").hidden = false;
        $("#photo-preview").src = canvas.toDataURL("image/jpeg", 0.85);
        $("#photo-placeholder").style.display = "none";
        URL.revokeObjectURL(url);
      }, "image/jpeg", 0.85);
    } catch (err) { fallback(); }
  };
  img.onerror = () => fallback();
  img.src = url;

  function fallback() {
    state.photoBlob = file;
    const reader = new FileReader();
    reader.onload = (e) => {
      $("#photo-preview").hidden = false;
      $("#photo-preview").src = e.target.result;
      $("#photo-placeholder").style.display = "none";
    };
    reader.readAsDataURL(file);
    URL.revokeObjectURL(url);
  }
}

function getChips(sel) { return $$(sel + " .chip.on").map((c) => c.dataset.val); }
function setChip(id, val, on) {
  const chip = $(`#${id} .chip[data-val="${val}"]`);
  if (chip) chip.classList.toggle("on", on);
}

function openModal(clothesId) {
  state.editingId = clothesId;
  state.photoBlob = null;
  $("#modal-title").textContent = clothesId ? "编辑衣服" : "添加衣服";
  $("#modal-delete").style.display = clothesId ? "" : "none";
  $("#f-name").value = "";
  $("#f-price").value = "";
  $("#f-purchase").value = "";
  $("#f-note").value = "";
  $("#photo-preview").hidden = true;
  $("#photo-preview").src = "";
  $("#photo-placeholder").style.display = "";
  $("#photo-input").value = "";
  $$(".modal .chip").forEach((c) => c.classList.remove("on"));

  if (clothesId) {
    const c = state.clothes.find((x) => x.id === clothesId);
    if (c) {
      $("#f-name").value = c.name;
      $("#f-category").value = c.category;
      $("#f-price").value = c.price ?? "";
      $("#f-purchase").value = c.purchaseDate ?? "";
      $("#f-note").value = c.note ?? "";
      (c.colors || []).forEach((v) => setChip("f-colors", v, true));
      (c.seasons || []).forEach((v) => setChip("f-seasons", v, true));
      (c.occasions || []).forEach((v) => setChip("f-occasions", v, true));
      if (c.photoId) {
        $("#photo-preview").hidden = false;
        $("#photo-preview").src = photoUrl(c.photoId);
        $("#photo-placeholder").style.display = "none";
      }
    }
  }
  $("#modal").hidden = false;
  $("#f-name").focus();
}
function closeModal() {
  $("#modal").hidden = true;
  state.editingId = null;
  state.photoBlob = null;
}

async function saveClothes() {
  const name = $("#f-name").value.trim();
  if (!name) { alert("请填写名称"); return; }
  const category = $("#f-category").value;
  const colors = getChips("#f-colors");
  const seasons = getChips("#f-seasons");
  const occasions = getChips("#f-occasions");
  const price = $("#f-price").value ? parseFloat($("#f-price").value) : null;
  const purchaseDate = $("#f-purchase").value || null;
  const note = $("#f-note").value.trim();

  let photoId = null;
  if (state.editingId) {
    const old = state.clothes.find((x) => x.id === state.editingId);
    photoId = old ? old.photoId : null;
  }

  try {
    if (state.photoBlob) {
      const newPhotoId = uid();
      await photoUpload(newPhotoId, state.photoBlob);
      if (photoId && photoId !== newPhotoId) await photoRemove(photoId).catch(() => {});
      photoId = newPhotoId;
    }
    let item;
    if (state.editingId) {
      const i = state.clothes.findIndex((x) => x.id === state.editingId);
      const prev = state.clothes[i];
      item = { ...prev, name, category, colors, seasons, occasions, price, purchaseDate, note, photoId };
      state.clothes[i] = item;
    } else {
      item = { id: uid(), name, category, colors, seasons, occasions, price, purchaseDate, note, photoId, createdAt: Date.now() };
      state.clothes.push(item);
    }
    await dbUpsert("clothes", item.id, item);
    closeModal();
    renderWardrobe();
  } catch (err) {
    alert("保存失败：" + err.message);
  }
}

async function deleteClothes() {
  const id = state.editingId;
  if (!id) return;
  if (!confirm("确定删除这件衣服？")) return;
  const c = state.clothes.find((x) => x.id === id);
  try {
    await dbDelete("clothes", id);
    if (c && c.photoId) await photoRemove(c.photoId).catch(() => {});
    state.clothes = state.clothes.filter((x) => x.id !== id);
    closeModal();
    renderWardrobe();
  } catch (err) {
    alert("删除失败：" + err.message);
  }
}

/* ================= 搭配 ================= */
function initOutfits() {
  $("#outfit-occasion").innerHTML = '<option value="">全部场合</option>' +
    OCCASIONS.map((o) => `<option>${o}</option>`).join("");
  $("#outfit-season").innerHTML = '<option value="">全部季节</option>' +
    SEASONS.map((s) => `<option>${s}</option>`).join("");
  $("#generate-btn").addEventListener("click", generateOutfit);
}
function renderOutfits() {
  $("#outfits-list").innerHTML = "";
  $("#empty-outfits").hidden = state.outfits.length > 0;
  state.outfits.forEach((o) => $("#outfits-list").appendChild(outfitCard(o)));
}
function generateOutfit() {
  const occ = $("#outfit-occasion").value;
  const sea = $("#outfit-season").value;
  const pool = state.clothes.filter((c) => {
    if (occ && !(c.occasions || []).includes(occ)) return false;
    if (sea && !(c.seasons || []).includes(sea)) return false;
    return true;
  });
  if (pool.length === 0) { alert("没有符合条件的衣服，先录入或放宽筛选"); return; }
  const byCat = {};
  pool.forEach((c) => { (byCat[c.category] = byCat[c.category] || []).push(c); });
  const tops = byCat["上装"] || [];
  const bottoms = byCat["下装"] || [];
  const dresses = byCat["连衣裙"] || [];
  const shoes = byCat["鞋"] || [];
  const combos = [];
  if (dresses.length && shoes.length) dresses.forEach((d) => shoes.forEach((s) => combos.push([d, s])));
  if (tops.length && bottoms.length && shoes.length) tops.forEach((t) => bottoms.forEach((b) => shoes.forEach((s) => combos.push([t, b, s]))));
  if (combos.length === 0) { alert("需要至少「上装+下装+鞋」或「连衣裙+鞋」才能自动搭配"); return; }

  const neutral = ["黑色", "白色", "灰色", "米色", "卡其", "藏青"];
  const scored = combos.map((items) => ({
    items,
    score: items.flatMap((c) => c.colors || []).filter((c) => neutral.includes(c)).length,
  }));
  scored.sort((a, b) => b.score - a.score);
  const picked = [];
  const seen = new Set();
  for (const s of scored) {
    const key = s.items.map((x) => x.id).join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(s.items);
    if (picked.length >= 4) break;
  }
  if (picked.length === 0) { alert("没有可生成的搭配"); return; }

  (async () => {
    try {
      for (const items of picked) {
        const o = {
          id: uid(), name: `自动搭配 ${new Date().toLocaleDateString()} #${state.outfits.length + 1}`,
          clothingIds: items.map((x) => x.id), createdAt: Date.now(), timesWorn: 0, note: "",
        };
        state.outfits.unshift(o);
        await dbUpsert("outfits", o.id, o);
      }
      renderOutfits();
    } catch (err) { alert("生成失败：" + err.message); }
  })();
}
function outfitCard(o) {
  const div = document.createElement("div");
  div.className = "outfit-card";
  const items = o.clothingIds.map((id) => state.clothes.find((c) => c.id === id)).filter(Boolean);
  const cats = [...new Set(items.map((c) => c.category))].join(" / ");
  div.innerHTML = `
    <div class="head"><span class="nm">${esc(o.name)}</span><span class="tag">${cats} · 穿过 ${o.timesWorn} 次</span></div>
    <div class="outfit-thumbs"></div>
    <div class="foot">
      <button class="btn small" data-act="wear">记录今天穿了这套</button>
      <button class="btn small danger" data-act="del">删除</button>
    </div>`;
  const thumbs = div.querySelector(".outfit-thumbs");
  items.forEach((c) => {
    const t = document.createElement("div");
    t.className = "outfit-thumb";
    renderThumb(t, c.photoId, c.name.slice(0, 4));
    thumbs.appendChild(t);
  });
  div.querySelector('[data-act="wear"]').addEventListener("click", () => logOutfit(o.id));
  div.querySelector('[data-act="del"]').addEventListener("click", async () => {
    if (confirm("删除这套搭配？")) {
      try {
        await dbDelete("outfits", o.id);
        state.outfits = state.outfits.filter((x) => x.id !== o.id);
        renderOutfits();
      } catch (err) { alert("删除失败：" + err.message); }
    }
  });
  return div;
}

/* ================= 记录 ================= */
function initLog() {
  $("#log-date").value = new Date().toISOString().slice(0, 10);
  $("#log-add-btn").addEventListener("click", () => {
    const date = $("#log-date").value;
    if (!date) { alert("请选日期"); return; }
    const picked = prompt("输入要记录的搭配（衣橱衣服名，用 / 分隔），如：白T恤/牛仔裤/运动鞋");
    if (picked === null) return;
    const names = picked.split(/[\/,，、]/).map((s) => s.trim()).filter(Boolean);
    const items = names.map((n) => state.clothes.find((c) => c.name.includes(n))).filter(Boolean);
    if (items.length === 0) { alert("没匹配到衣服，请先在衣橱录入或用搭配页"); return; }
    const log = { id: uid(), date, outfitId: null, clothingIds: items.map((x) => x.id), note: "" };
    (async () => {
      try {
        state.logs.push(log);
        await dbUpsert("logs", log.id, log);
        renderLog();
      } catch (err) { alert("记录失败：" + err.message); }
    })();
  });
}
function renderLog() {
  $("#log-list").innerHTML = "";
  $("#empty-log").hidden = state.logs.length > 0;
  [...state.logs].sort((a, b) => (a.date < b.date ? 1 : -1)).forEach((l) => $("#log-list").appendChild(logItem(l)));
}
function logItem(l) {
  const div = document.createElement("div");
  div.className = "log-item";
  const items = (l.clothingIds || []).map((id) => state.clothes.find((c) => c.id === id)).filter(Boolean);
  div.innerHTML = `<div class="date">${l.date}</div><div class="thumbs"></div>
    <button class="btn small danger" data-act="del" style="margin-left:auto">删除</button>`;
  const thumbs = div.querySelector(".thumbs");
  items.forEach((c) => {
    const t = document.createElement("div");
    t.className = "mini";
    renderThumb(t, c.photoId, c.name.slice(0, 3));
    thumbs.appendChild(t);
  });
  div.querySelector('[data-act="del"]').addEventListener("click", async () => {
    try {
      await dbDelete("logs", l.id);
      state.logs = state.logs.filter((x) => x.id !== l.id);
      renderLog();
    } catch (err) { alert("删除失败：" + err.message); }
  });
  return div;
}
function logOutfit(outfitId) {
  const o = state.outfits.find((x) => x.id === outfitId);
  if (!o) return;
  o.timesWorn = (o.timesWorn || 0) + 1;
  const log = { id: uid(), date: new Date().toISOString().slice(0, 10), outfitId, clothingIds: o.clothingIds, note: "" };
  (async () => {
    try {
      await dbUpsert("outfits", o.id, o);
      state.logs.push(log);
      await dbUpsert("logs", log.id, log);
      renderOutfits();
    } catch (err) { alert("记录失败：" + err.message); }
  })();
}

/* ================= 统计 ================= */
function renderStats() {
  const box = $("#stats-content");
  const clothes = state.clothes;
  $("#empty-stats").hidden = clothes.length > 0;
  if (clothes.length === 0) { box.innerHTML = ""; return; }
  const wearCount = {};
  state.logs.forEach((l) => (l.clothingIds || []).forEach((id) => { wearCount[id] = (wearCount[id] || 0) + 1; }));
  const byCat = {};
  clothes.forEach((c) => { byCat[c.category] = (byCat[c.category] || 0) + 1; });
  const neverWorn = clothes.filter((c) => !wearCount[c.id]);
  const totalSpend = clothes.reduce((s, c) => s + (Number(c.price) || 0), 0);
  box.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card"><h3>总览</h3>
        <div class="stat-row"><span>衣物总数</span><b>${clothes.length} 件</b></div>
        <div class="stat-row"><span>搭配套数</span><b>${state.outfits.length} 套</b></div>
        <div class="stat-row"><span>穿搭记录</span><b>${state.logs.length} 次</b></div>
        <div class="stat-row"><span>累计花费</span><b>¥${totalSpend.toFixed(0)}</b></div>
      </div>
      <div class="stat-card"><h3>分类分布</h3>
        ${CATEGORIES.map((cat) => {
          const n = byCat[cat] || 0;
          const pct = clothes.length ? (n / clothes.length * 100) : 0;
          return `<div class="stat-row"><span>${cat}</span><span class="bar"><i style="width:${pct}%"></i></span><b>${n}</b></div>`;
        }).join("")}
      </div>
      <div class="stat-card"><h3>闲置（从未穿过）</h3><div class="idle-list">
        ${neverWorn.length === 0 ? "<p style='color:var(--muted);font-size:13px'>没有闲置，全部穿过 👍</p>" :
          neverWorn.slice(0, 12).map((c) => `<div class="item"><span>${esc(c.name)}</span><span style="color:var(--muted)">${c.category}</span></div>`).join("") +
          (neverWorn.length > 12 ? `<div class="item" style="color:var(--muted)">…还有 ${neverWorn.length - 12} 件</div>` : "")}
      </div></div>
      <div class="stat-card"><h3>穿着次数 Top</h3><div class="idle-list">
        ${clothes.filter((c) => wearCount[c.id]).sort((a, b) => wearCount[b.id] - wearCount[a.id]).slice(0, 10)
          .map((c) => `<div class="item"><span>${esc(c.name)}</span><b>${wearCount[c.id]} 次</b></div>`).join("") ||
          "<p style='color:var(--muted);font-size:13px'>还没有穿搭记录</p>"}
      </div></div>
    </div>`;
}

/* ================= 备份（云端数据已不丢，备份作额外保险）================= */
function blobToBase64(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}
async function exportBackup() {
  const photos = {};
  const ids = new Set(state.clothes.map((c) => c.photoId).filter(Boolean));
  for (const id of ids) {
    try {
      const blob = await fetch(photoUrl(id)).then((r) => r.blob());
      photos[id] = await blobToBase64(blob);
    } catch {}
  }
  const data = { clothes: state.clothes, outfits: state.outfits, logs: state.logs, photos };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = `衣橱备份-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  URL.revokeObjectURL(url);
}
async function importBackup(file) {
  const text = await file.text();
  try {
    const data = JSON.parse(text);
    if (!Array.isArray(data.clothes)) throw new Error("备份文件无效");
    for (const c of data.clothes) {
      await dbUpsert("clothes", c.id, c);
      if (c.photoId && data.photos && data.photos[c.photoId]) {
        const blob = await fetch(data.photos[c.photoId]).then((r) => r.blob());
        await photoUpload(c.photoId, blob);
      }
    }
    for (const o of data.outfits || []) await dbUpsert("outfits", o.id, o);
    for (const l of data.logs || []) await dbUpsert("logs", l.id, l);
    await loadAll();
    renderCurrent();
    alert("导入成功");
  } catch (err) { alert("导入失败：" + err.message); }
}
function initBackup() {
  $("#export-btn").addEventListener("click", exportBackup);
  $("#import-btn").addEventListener("click", () => $("#import-input").click());
  $("#import-input").addEventListener("change", (e) => {
    if (e.target.files && e.target.files[0]) importBackup(e.target.files[0]);
  });
}

/* ================= 启动 ================= */
async function loadAll() {
  try {
    const [c, o, l] = await Promise.all([
      loadTable("clothes"), loadTable("outfits"), loadTable("logs"),
    ]);
    state.clothes = c; state.outfits = o; state.logs = l;
    loaded = true;
  } catch (err) {
    alert("加载失败：" + err.message + "。请检查网络后刷新。");
  }
}
async function boot() {
  initTabs();
  initFilters();
  initModal();
  initOutfits();
  initLog();
  initBackup();
  await loadAll();
  renderWardrobe();
}
document.addEventListener("DOMContentLoaded", boot);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("./sw.js").catch(() => {}); });
}
