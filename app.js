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
const OCCASIONS = ["日常", "工作", "正式", "运动", "居家", "实验"];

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
  return `${SUPABASE_URL}/storage/v1/object/public/photos/${encodeURIComponent(id)}`;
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
  const res = await api(`/storage/v1/object/photos/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "Content-Type": blob.type || "image/jpeg", "x-upsert": "true" },
    body: blob,
  });
  if (!res.ok) throw new Error(`照片上传失败: ${res.status}`);
}
async function photoRemove(id) {
  await api(`/storage/v1/object/photos/${encodeURIComponent(id)}`, { method: "DELETE" });
}

const { createApp } = Vue;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const todayKey = (date = new Date()) => [
  date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0"),
].join("-");
const monthKey = (date = new Date()) => todayKey(date).slice(0, 7);
const currency = (amount) => "¥" + amount.toLocaleString("zh-CN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const hasPrice = (item) => item.price != null && item.price !== "" && Number.isFinite(Number(item.price));

function normalizeComments(item) {
  const source = item?.comments ?? item?.comment ?? [];
  return (Array.isArray(source) ? source : [source]).filter(Boolean).map((comment, index) => {
    if (typeof comment === "string") return { id: "legacy-" + index, text: comment, createdAt: null };
    return {
      ...comment, id: comment.id || "legacy-" + index,
      text: comment.text ?? comment.content ?? comment.comment ?? "",
      createdAt: comment.createdAt ?? comment.date ?? null,
    };
  }).filter((comment) => comment.text);
}

function defaults(item = {}) {
  const temp = item.temperature;
  return {
    name: item.name || "", category: item.category || CATEGORIES[0],
    colors: [...(item.colors || [])], seasons: [...(item.seasons || [])],
    occasions: [...(item.occasions || [])], price: item.price ?? "",
    purchaseDate: item.purchaseDate || "", note: item.note || "",
    hasTemperature: temp?.min != null && temp?.max != null,
    temperatureMin: temp?.min ?? 10, temperatureMax: temp?.max ?? 25,
  };
}

function imageBlob(image, maxDimension, quality) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.round(image.naturalWidth * scale);
  canvas.height = Math.round(image.naturalHeight * scale);
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) =>
    blob ? resolve(blob) : reject(new Error("图片压缩失败")), "image/jpeg", quality));
}

async function decodePhoto(file, resize) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await resize(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function preparePhoto(file) {
  try {
    return await decodePhoto(file, async (image) => {
      const [full, thumbnail] = await Promise.all([imageBlob(image, 1600, .86), imageBlob(image, 420, .77)]);
      return { full, thumbnail };
    });
  } catch {
    // Retain the original when the browser cannot decode a selected image.
    return { full: file, thumbnail: null };
  }
}

const GarmentPhoto = {
  props: { item: Object, full: Boolean, eager: Boolean },
  data: () => ({ fallback: false, failed: false }),
  computed: {
    source() {
      const id = (!this.full && !this.fallback && this.item?.thumbnailId) || this.item?.photoId;
      return id ? photoUrl(id) : "";
    },
  },
  watch: { item: { handler() { this.fallback = false; this.failed = false; } }, full() { this.fallback = false; this.failed = false; } },
  methods: {
    photoError() {
      if (!this.full && this.item?.thumbnailId && !this.fallback) this.fallback = true;
      else this.failed = true;
    },
  },
  template: `<div class="garment-photo"><img v-if="source && !failed" :key="source" :src="source" :alt="item?.name || '衣物照片'" :loading="eager ? 'eager' : 'lazy'" decoding="async" @error="photoError"><span v-else>{{ item?.category || item?.name || '暂无照片' }}</span></div>`,
};

const app = createApp({
  components: { GarmentPhoto, CityPicker },
  data() {
    return {
      CATEGORIES, COLORS, COLOR_HEX, SEASONS, OCCASIONS,
      clothes: [], outfits: [], logs: [], loading: true, loadError: "",
      tab: "wardrobe", category: "", season: "", occasion: "", query: "", searchOpen: false,
      viewMode: "grid", outfitOccasion: "", outfitSeason: "",
      detailId: null, lightbox: false, zoomed: false, commentText: "", commentBusy: false,
      editing: false, editingId: null, form: defaults(), photoFile: null, photoPreview: "",
      saveBusy: false, photoBusy: false, photoRequest: 0,
      month: monthKey(), selectedDay: "", journalMode: "outfit", journalOutfit: "",
      journalItems: [], journalNote: "", journalQuery: "", journalBusy: false,
      calendarCity: Weather.loadCity(), journalCity: Weather.loadCity(), journalFelt: "",
      weatherRecords: Weather.loadCache(), weatherRequests: 0, weatherError: false, calendarWeatherRequest: 0,
      editingLogWeather: null, editedCity: Weather.loadCity(), editedFelt: "",
      notice: "", noticeTimer: null, backupBusy: false, outfitBusy: false,
      optimizingPhotos: false, optimizationProgress: "",
    };
  },
  computed: {
    legacyPhotos() { return this.clothes.filter(item => item.photoId && !item.thumbnailId); },
    filteredClothes() {
      const query = this.query.trim().toLowerCase();
      return this.clothes.filter((c) => (!this.category || c.category === this.category)
        && (!this.season || (c.seasons || []).includes(this.season))
        && (!this.occasion || (c.occasions || []).includes(this.occasion))
        && (!query || [c.name,c.category,c.note,...(c.colors || [])].some((v) => String(v || "").toLowerCase().includes(query))));
    },
    archiveNumbers() { return new Map(this.clothes.map((item, index) => [item.id, index + 1])); },
    byId() { return new Map(this.clothes.map((item) => [item.id, item])); },
    wearCounts() {
      const counts = new Map();
      this.logs.forEach((log) => new Set(log.clothingIds || []).forEach((id) => counts.set(id, (counts.get(id) || 0) + 1)));
      return counts;
    },
    categoryCounts() { return ["", ...CATEGORIES].map((category) => ({ category, count: category ? this.clothes.filter(c => c.category === category).length : this.clothes.length })); },
    tags() {
      return [...SEASONS.map(value => ({value, field:"season", label:value+"季", property:"seasons"})),
        ...OCCASIONS.map(value => ({value, field:"occasion", label:value, property:"occasions"}))]
        .map(tag => ({...tag, count:this.clothes.filter(c => (c[tag.property] || []).includes(tag.value)).length}));
    },
    detail() { return this.byId.get(this.detailId); },
    detailComments() { return normalizeComments(this.detail); },
    today() { return todayKey(); },
    latestLog() { return [...this.logs].filter(l => l.date <= this.today && this.itemsFor(l).length).sort((a,b) => b.date.localeCompare(a.date))[0]; },
    latestItems() { return this.latestLog ? this.itemsFor(this.latestLog) : []; },
    currentSeason() { return ["冬","冬","春","春","春","夏","夏","夏","秋","秋","秋","冬"][new Date().getMonth()] + "季"; },
    monthlyCounts() {
      const now = new Date();
      return Array.from({length:6}, (_,i) => {
        const dt = new Date(now.getFullYear(),now.getMonth()-5+i,1);
        return { label:dt.getMonth()+1+"月", count:this.logs.filter(l => l.date?.startsWith(monthKey(dt))).length };
      });
    },
    monthlyMax() { return Math.max(1,...this.monthlyCounts.map(m => m.count)); },
    assets() { return this.clothes.reduce((sum,c) => sum + (hasPrice(c) ? Number(c.price) : 0), 0); },
    averageWearCost() {
      const items = this.clothes.filter(c => hasPrice(c) && this.wearCounts.get(c.id));
      const wears = items.reduce((sum,c) => sum + this.wearCounts.get(c.id),0);
      return wears ? currency(items.reduce((sum,c) => sum + Number(c.price),0)/wears) : "—";
    },
    unworn() { return this.clothes.filter(c => !this.wearCounts.get(c.id)); },
    rank() { return this.clothes.filter(c => this.wearCounts.get(c.id)).sort((a,b) => this.wearCounts.get(b.id)-this.wearCounts.get(a.id)).slice(0,10); },
    calendarDays() {
      const [year, month] = (this.month || monthKey()).split("-").map(Number);
      const first = new Date(year,month-1,1);
      const offset = (first.getDay()+6)%7;
      const count = new Date(year,month,0).getDate();
      const size = Math.ceil((offset+count)/7)*7;
      const logsByDate = new Map();
      for(const log of this.logs) {
        const group = logsByDate.get(log.date) || [];
        group.push(log);
        logsByDate.set(log.date,group);
      }
      return Array.from({length:size},(_,index) => {
        const day = new Date(year,month-1,index-offset+1);
        const key = todayKey(day);
        const logs = logsByDate.get(key)||[];
        const ids = [...new Set(logs.flatMap(l => l.clothingIds || []))];
        const firstCityLog=logs.find(log=>Weather.cityValid(log.weatherCity));
        const city=firstCityLog?.weatherCity||this.calendarCity;
        const weather=this.weatherFor(city,key) || firstCityLog?.weatherSnapshot;
        const cities=new Set(logs.map(log=>Weather.cityKey(this.logCity(log))));
        const felt=[...new Set(logs.map(log=>log.feltTemperature).filter(value=>value!=null&&value!==""&&Number.isFinite(Number(value))).map(Number))];
        return { key, date:day.getDate(), inMonth:day.getMonth()===month-1, logs, city, weather, felt,
          extraCities:Math.max(0,cities.size-1), items:ids.map(id => this.byId.get(id)).filter(Boolean) };
      });
    },
    selectedLogs() { return this.logs.filter(log => log.date === this.selectedDay); },
    journalChoices() {
      const q = this.journalQuery.trim().toLowerCase();
      return this.clothes.filter(c => !q || String(c.name).toLowerCase().includes(q));
    },
    saveJournalEnabled() { return this.journalMode === "outfit" ? !!this.journalOutfit : this.journalItems.length > 0; },
    journalWeather() { return this.selectedDay ? this.weatherFor(this.journalCity,this.selectedDay) : null; },
    editedWeather() { return this.editingLogWeather ? this.weatherFor(this.editedCity,this.selectedDay) : null; },
  },
  watch: {
    month() { if(this.tab==="log") this.refreshCalendarWeather(); },
    calendarCity(city) {
      Weather.saveCity(city);
      if(this.tab==="log") this.refreshCalendarWeather();
    },
    journalCity(city) { if(this.selectedDay) this.loadWeather(city,this.selectedDay,this.selectedDay); },
    editedCity(city) { if(this.editingLogWeather) this.loadWeather(city,this.selectedDay,this.selectedDay); },
  },
  methods: {
    currency, photoUrl, hasPrice, todayKey,
    weatherCondition:Weather.condition, weatherTemperature:Weather.temperature,
    weatherFor(city,date) {
      return Weather.cityValid(city)?this.weatherRecords[Weather.key(city,date)]||null:null;
    },
    logCity(log) { return Weather.cityValid(log.weatherCity)?log.weatherCity:this.calendarCity; },
    logWeather(log) { return this.weatherFor(this.logCity(log),log.date)||log.weatherSnapshot||null; },
    feltText(value) { return value != null && value!=="" && Number.isFinite(Number(value)) ? Number(value)+" ℃" : "未填写"; },
    validFelt(value) { return value === "" || value == null || (Number.isFinite(Number(value)) && Number(value)>=-80 && Number(value)<=80); },
    weatherFields(city,date,felt,previous=null) {
      const sameCity=Weather.cityValid(previous?.weatherCity)&&Weather.cityKey(previous.weatherCity)===Weather.cityKey(city);
      const snapshot=this.weatherFor(city,date)||(sameCity?previous.weatherSnapshot:null);
      return {weatherCity:{...city},feltTemperature:felt===""||felt==null?null:Number(felt),weatherSnapshot:snapshot?{...snapshot}:null};
    },
    async loadWeather(city,start,end) {
      if(!Weather.cityValid(city)||!start||!end) return false;
      this.weatherRequests++;
      try {
        const {records,failed}=await Weather.range(city,start,end,this.weatherRecords);
        if(Object.keys(records).length) {
          Object.assign(this.weatherRecords,records);
          Weather.saveCache(this.weatherRecords);
        }
        return failed;
      } catch { return true; }
      finally { this.weatherRequests--; }
    },
    async refreshCalendarWeather() {
      const days=this.calendarDays;
      if(!days.length) return;
      const request=++this.calendarWeatherRequest;
      this.weatherError=false;
      const groups=new Map();
      const start=days[0].key,end=days.at(-1).key;
      groups.set(Weather.cityKey(this.calendarCity),{city:this.calendarCity,start,end});
      for(const day of days) for(const log of day.logs) {
        const city=this.logCity(log),id=Weather.cityKey(city);
        if(id===Weather.cityKey(this.calendarCity)) continue;
        const group=groups.get(id);
        if(group) group.end=day.key;
        else groups.set(id,{city,start:day.key,end:day.key});
      }
      const results=await Promise.all([...groups.values()].map(group=>this.loadWeather(group.city,group.start,group.end)));
      if(request===this.calendarWeatherRequest) this.weatherError=results.some(Boolean);
    },
    refreshDayWeather() {
      if(!this.selectedDay) return;
      const cities=new Map([this.calendarCity,this.journalCity,...this.selectedLogs.map(log=>this.logCity(log))].map(city=>[Weather.cityKey(city),city]));
      for(const city of cities.values()) this.loadWeather(city,this.selectedDay,this.selectedDay);
    },
    beginWeatherEdit(log) {
      this.editingLogWeather=log.id;
      this.editedCity={...this.logCity(log)};
      this.editedFelt=log.feltTemperature??"";
      this.loadWeather(this.editedCity,log.date,log.date);
    },
    async saveLogWeather(log) {
      if(this.journalBusy||!this.validFelt(this.editedFelt)) { this.notify("体感温度请输入 -80 至 80 ℃"); return; }
      this.journalBusy=true;
      try {
        const updated={...log,...this.weatherFields(this.editedCity,log.date,this.editedFelt,log)};
        await dbUpsert("logs",log.id,updated);
        this.logs[this.logs.findIndex(item=>item.id===log.id)]=updated;
        this.editingLogWeather=null;
        this.refreshCalendarWeather();
        this.notify("穿搭天气信息已保存");
      } catch(err) { this.notify("保存失败："+err.message); }
      finally { this.journalBusy=false; }
    },
    notify(message) {
      this.notice = message;
      clearTimeout(this.noticeTimer);
      this.noticeTimer = setTimeout(() => { this.notice = ""; }, 3500);
    },
    async loadAll() {
      this.loading = true;
      this.loadError = "";
      try {
        [this.clothes,this.outfits,this.logs] = await Promise.all(["clothes","outfits","logs"].map(loadTable));
      } catch(err) { this.loadError = err.message; }
      finally { this.loading = false; if(this.tab==="log") this.refreshCalendarWeather(); }
    },
    openTab(tab) {
      this.tab = tab;
      if(tab === "log") { const current=monthKey(); if(this.month===current) this.refreshCalendarWeather(); else this.month=current; }
      window.scrollTo(0,0);
    },
    async searchClothes() {
      this.openTab("wardrobe");
      this.searchOpen = true;
      await this.$nextTick();
      this.$refs.search?.focus();
    },
    selectTag(tag) { this[tag.field] = this[tag.field] === tag.value ? "" : tag.value; },
    number(item) { return String(this.archiveNumbers.get(item.id) || 0).padStart(3,"0"); },
    itemsFor(outfit) { return (outfit?.clothingIds || []).map(id => this.byId.get(id)).filter(Boolean); },
    outfitName(log) { return this.outfits.find(o => o.id === log.outfitId)?.name || "穿搭记录"; },
    openDetail(item) {
      this.detailId = item.id;
      this.commentText = "";
      this.lightbox = false;
      this.zoomed = false;
    },
    closeDetail() { if(!this.commentBusy) { this.detailId = null; this.lightbox = false; } },
    openLightbox() { this.lightbox = true; this.zoomed = false; },
    formatCommentDate(value) {
      if(!value) return "早期评论";
      const date = new Date(value);
      return Number.isNaN(date.valueOf()) ? String(value) : date.toLocaleString("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
    },
    async latestClothing(id) {
      const res = await api("/rest/v1/clothes?id=eq." + encodeURIComponent(id) + "&select=data,updated_at");
      if(!res.ok) throw new Error("读取衣物最新数据失败");
      const row = (await res.json())[0];
      if(!row) throw new Error("衣物已被删除");
      return row;
    },
    async updateClothing(id, edit) {
      // Use the existing JSON record and a conditional update to preserve edits from other devices.
      for(let attempt = 0; attempt < 3; attempt++) {
        const row = await this.latestClothing(id);
        const item = edit(row.data);
        if(!row.updated_at) { await dbUpsert("clothes",id,item); return item; }
        const res = await api("/rest/v1/clothes?id=eq." + encodeURIComponent(id) + "&updated_at=eq." + encodeURIComponent(row.updated_at), {
          method:"PATCH", headers:{"Content-Type":"application/json",Prefer:"return=representation"},
          body:JSON.stringify({data:item,updated_at:new Date().toISOString()}),
        });
        if(!res.ok) throw new Error("保存失败："+res.status);
        if((await res.json()).length) return item;
      }
      throw new Error("衣物刚在其他设备更新，请再试一次");
    },
    replaceClothing(item) {
      const index = this.clothes.findIndex(c => c.id === item.id);
      if(index < 0) this.clothes.push(item);
      else this.clothes[index] = item;
    },
    async addComment() {
      const text = this.commentText.trim();
      if(!text || !this.detail || this.commentBusy) return;
      this.commentBusy = true;
      const id = this.detail.id;
      const comment = { id:uid(), text, createdAt:new Date().toISOString() };
      try {
        const item = await this.updateClothing(id,current => ({...current,comments:[...normalizeComments(current),comment]}));
        this.replaceClothing(item);
        this.commentText = "";
        this.notify("评论已保存");
      } catch(err) { this.notify(err.message); }
      finally { this.commentBusy = false; }
    },
    openEditor(item = null) {
      this.editingId = item?.id || null;
      this.form = defaults(item || {});
      this.clearPhoto();
      this.editing = true;
    },
    clearPhoto() {
      this.photoRequest++;
      if(this.photoPreview) URL.revokeObjectURL(this.photoPreview);
      this.photoPreview = "";
      this.photoFile = null;
      this.photoBusy = false;
    },
    closeEditor() { if(!this.saveBusy) { this.editing = false; this.clearPhoto(); } },
    toggleField(field,value) {
      const list = this.form[field];
      const index = list.indexOf(value);
      if(index >= 0) list.splice(index,1); else list.push(value);
    },
    async choosePhoto(file) {
      if(!file) return;
      this.clearPhoto();
      this.photoPreview = URL.createObjectURL(file);
      const request = this.photoRequest;
      this.photoBusy = true;
      const prepared = await preparePhoto(file);
      if(request === this.photoRequest && this.editing) {
        this.photoFile = prepared;
        this.photoBusy = false;
      }
    },
    async saveClothing() {
      if(this.saveBusy || this.photoBusy) return;
      const form = this.form;
      if(!form.name.trim()) { this.notify("请填写衣物名称"); return; }
      if(form.price !== "" && (!Number.isFinite(Number(form.price)) || Number(form.price)<0)) { this.notify("请输入有效价格"); return; }
      this.saveBusy = true;
      const id = this.editingId || uid();
      const newPhoto = this.photoFile ? uid() : null;
      const newThumb = newPhoto && this.photoFile.thumbnail ? newPhoto+"-thumb" : null;
      let obsolete = [];
      try {
        if(newPhoto) {
          await photoUpload(newPhoto,this.photoFile.full);
          if(newThumb) await photoUpload(newThumb,this.photoFile.thumbnail);
        }
        const fields = {
          name:form.name.trim(), category:form.category,colors:[...form.colors],seasons:[...form.seasons],occasions:[...form.occasions],
          price:form.price === "" ? null : Number(form.price), purchaseDate:form.purchaseDate || null,note:form.note.trim(),
          temperature:form.hasTemperature ? {min:Number(form.temperatureMin),max:Number(form.temperatureMax)} : null,
        };
        let item;
        if(this.editingId) {
          item = await this.updateClothing(id,current => {
            if(newPhoto) obsolete = [current.photoId,current.thumbnailId].filter(Boolean);
            return {...current,...fields,...(newPhoto ? {photoId:newPhoto,thumbnailId:newThumb} : {})};
          });
        } else {
          item = {id,...fields,photoId:newPhoto,thumbnailId:newThumb,createdAt:Date.now(),comments:[]};
          await dbUpsert("clothes",id,item);
        }
        this.replaceClothing(item);
        this.editing = false;
        this.clearPhoto();
        this.notify("衣物已保存");
        for(const old of obsolete) await photoRemove(old).catch(()=>{});
      } catch(err) {
        this.notify("保存失败："+err.message);
        for(const photo of [newPhoto,newThumb].filter(Boolean)) await photoRemove(photo).catch(()=>{});
      } finally { this.saveBusy = false; }
    },
    async deleteClothing() {
      if(this.saveBusy || !this.editingId || !confirm("确定删除这件衣服？")) return;
      this.saveBusy = true;
      const item = this.byId.get(this.editingId);
      try {
        await dbDelete("clothes",item.id);
        this.clothes = this.clothes.filter(c => c.id !== item.id);
        this.detailId = null;
        this.editing = false;
        this.clearPhoto();
        for(const photo of [item.photoId,item.thumbnailId].filter(Boolean)) await photoRemove(photo).catch(()=>{});
        this.notify("已删除衣物");
      } catch(err) { this.notify(err.message); }
      finally { this.saveBusy = false; }
    },
    async generateOutfits() {
      if(this.outfitBusy) return;
      const pool = this.clothes.filter(c => (!this.outfitOccasion || (c.occasions||[]).includes(this.outfitOccasion)) &&
        (!this.outfitSeason || (c.seasons||[]).includes(this.outfitSeason)));
      const category = name => pool.filter(c => c.category === name);
      const combos = [];
      for(const shoe of category("鞋")) {
        for(const dress of category("连衣裙")) combos.push([dress,shoe]);
        for(const top of category("上装")) for(const bottom of category("下装")) combos.push([top,bottom,shoe]);
      }
      if(!combos.length) { this.notify("需要至少上装、下装、鞋，或连衣裙、鞋。"); return; }
      const neutral = ["黑色","白色","灰色","米色","卡其","藏青"];
      const score = items => items.flatMap(c => c.colors||[]).filter(c => neutral.includes(c)).length;
      combos.sort((a,b) => score(b)-score(a));
      this.outfitBusy = true;
      try {
        for(const items of combos.slice(0,4)) {
          const outfit = {id:uid(),name:"自动搭配 "+todayKey()+" #"+(this.outfits.length+1),clothingIds:items.map(c=>c.id),createdAt:Date.now(),timesWorn:0,note:""};
          await dbUpsert("outfits",outfit.id,outfit);
          this.outfits.unshift(outfit);
        }
        this.notify("搭配已生成");
      } catch(err) { this.notify(err.message); }
      finally { this.outfitBusy = false; }
    },
    async deleteOutfit(outfit) {
      if(!confirm("删除这套搭配？")) return;
      try { await dbDelete("outfits",outfit.id); this.outfits=this.outfits.filter(o=>o.id!==outfit.id); }
      catch(err) { this.notify(err.message); }
    },
    shiftMonth(amount) {
      const [year,month]=(this.month || monthKey()).split("-").map(Number);
      this.month=monthKey(new Date(year,month-1+amount,1));
    },
    openDay(date) {
      this.selectedDay=date;
      this.journalMode=this.outfits.length?"outfit":"items";
      this.journalOutfit="";
      this.journalItems=[];
      this.journalNote="";
      this.journalQuery="";
      this.journalCity={...this.calendarCity};
      this.journalFelt="";
      this.editingLogWeather=null;
      this.refreshDayWeather();
    },
    closeDay() { if(!this.journalBusy) { this.selectedDay=""; this.editingLogWeather=null; } },
    async saveJournal() {
      if(!this.saveJournalEnabled || this.journalBusy) return;
      if(!this.validFelt(this.journalFelt)) { this.notify("体感温度请输入 -80 至 80 ℃"); return; }
      const outfit = this.journalMode === "outfit" ? this.outfits.find(o=>o.id===this.journalOutfit) : null;
      const ids = outfit ? outfit.clothingIds : this.journalItems;
      if(!ids?.length) return;
      this.journalBusy = true;
      try {
        const saved=await this.recordLog(this.selectedDay,ids,outfit,this.journalNote.trim(),this.journalCity,this.journalFelt);
        if(saved) {
          this.journalNote=""; this.journalItems=[]; this.journalOutfit=""; this.journalFelt="";
          this.refreshCalendarWeather();
        }
      } finally { this.journalBusy=false; }
    },
    async recordLog(date,ids,outfit,note="",city=this.calendarCity,felt="") {
      const log = {id:uid(),date,outfitId:outfit?.id||null,clothingIds:[...new Set(ids)],note,...this.weatherFields(city,date,felt)};
      try {
        await dbUpsert("logs",log.id,log);
        this.logs.push(log);
        if(outfit) await this.syncOutfitWearCount(outfit, 1);
        this.notify("穿搭已记录");
        return true;
      } catch(err) { this.notify("记录失败："+err.message); return false; }
    },
    async syncOutfitWearCount(outfit, delta) {
      const count = Number(outfit.timesWorn ?? this.logs.filter(l=>l.outfitId===outfit.id).length - delta);
      const current = {...outfit,timesWorn:Math.max(0,count+delta)};
      try {
        await dbUpsert("outfits",outfit.id,current);
        const i=this.outfits.findIndex(o=>o.id===outfit.id);
        if(i>=0) this.outfits[i]=current;
      } catch { this.notify("穿搭记录已保存，搭配次数暂未同步"); }
    },
    async deleteLog(log) {
      if(this.journalBusy || !confirm("删除这条穿搭记录？")) return;
      this.journalBusy=true;
      try {
        await dbDelete("logs",log.id);
        this.logs=this.logs.filter(l=>l.id!==log.id);
        const outfit=this.outfits.find(o=>o.id===log.outfitId);
        if(outfit) await this.syncOutfitWearCount(outfit,-1);
      } catch(err) { this.notify(err.message); }
      finally { this.journalBusy=false; }
    },
    wearToday(outfit) {
      if(this.journalBusy) return;
      this.openTab("log");
      this.openDay(todayKey());
      this.journalMode="outfit";
      this.journalOutfit=outfit.id;
    },
    async optimizeExistingPhotos() {
      if(this.optimizingPhotos || !this.legacyPhotos.length) return;
      this.optimizingPhotos=true;
      const items=[...this.legacyPhotos];
      let completed=0;
      let failed=0;
      for(const [index,item] of items.entries()) {
        this.optimizationProgress=(index+1)+"/"+items.length;
        const thumbId=uid()+"-thumb";
        let uploaded=false;
        try {
          const response=await fetch(photoUrl(item.photoId));
          if(!response.ok) throw new Error("读取照片失败");
          const thumbnail=await decodePhoto(await response.blob(),image=>imageBlob(image,420,.77));
          await photoUpload(thumbId,thumbnail);
          uploaded=true;
          const updated=await this.updateClothing(item.id,current=>{
            if(current.photoId!==item.photoId || current.thumbnailId) throw new Error("照片已更新");
            return {...current,thumbnailId:thumbId};
          });
          this.replaceClothing(updated);
          completed++;
        } catch {
          failed++;
          if(uploaded) await photoRemove(thumbId).catch(()=>{});
        }
      }
      this.optimizingPhotos=false;
      this.optimizationProgress="";
      this.notify("已优化 "+completed+" 张照片"+(failed?"，"+failed+" 张暂未完成":""));
    },
    async exportBackup() {
      if(this.backupBusy) return;
      this.backupBusy=true;
      try {
        const photos={};
        const ids=new Set(this.clothes.flatMap(c=>[c.photoId,c.thumbnailId]).filter(Boolean));
        for(const id of ids) {
          try {
            const res=await fetch(photoUrl(id));
            if(!res.ok) continue;
            photos[id]=await new Promise((resolve,reject)=>{
              const reader=new FileReader();
              reader.onload=()=>resolve(reader.result); reader.onerror=reject;
              res.blob().then(blob=>reader.readAsDataURL(blob)).catch(reject);
            });
          } catch {}
        }
        const url=URL.createObjectURL(new Blob([JSON.stringify({clothes:this.clothes,outfits:this.outfits,logs:this.logs,photos})],{type:"application/json"}));
        const a=document.createElement("a"); a.href=url; a.download="衣橱备份-"+todayKey()+".json"; a.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      } finally { this.backupBusy=false; }
    },
    async importBackup(file) {
      if(!file || this.backupBusy) return;
      this.backupBusy=true;
      try {
        const data=JSON.parse(await file.text());
        if(!Array.isArray(data.clothes)) throw new Error("备份文件无效");
        for(const c of data.clothes) {
          for(const id of [c.photoId,c.thumbnailId].filter(Boolean)) if(data.photos?.[id]) {
            const blob=await fetch(data.photos[id]).then(r=>r.blob());
            await photoUpload(id,blob);
            navigator.serviceWorker?.controller?.postMessage({type:"invalidate-photo",url:photoUrl(id)});
          }
          await dbUpsert("clothes",c.id,c);
        }
        for(const o of data.outfits||[]) await dbUpsert("outfits",o.id,o);
        for(const l of data.logs||[]) await dbUpsert("logs",l.id,l);
        await this.loadAll(); this.notify("导入成功");
      } catch(err) { this.notify("导入失败："+err.message); }
      finally { this.backupBusy=false; }
    },
    onEscape(event) {
      if(event.key!=="Escape") return;
      if(this.editing) this.closeEditor();
      else if(this.lightbox) this.lightbox=false;
      else if(this.detail) this.closeDetail();
      else if(this.selectedDay) this.closeDay();
    },
  },
  mounted() {
    this.loadAll();
    window.addEventListener("keydown",this.onEscape);
  },
  beforeUnmount() { window.removeEventListener("keydown",this.onEscape); this.clearPhoto(); },
});
app.mount("#app");
if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(()=>{}));
