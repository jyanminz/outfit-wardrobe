/* Open-Meteo daily weather and city search. Weather data: CC BY 4.0. */
const Weather = (() => {
  const DEFAULT_CITY = { name:"上海", latitude:31.2304, longitude:121.4737, timezone:"Asia/Shanghai", region:"中国" };
  const CITIES = [
    DEFAULT_CITY,
    {name:"北京",latitude:39.9042,longitude:116.4074},
    {name:"杭州",latitude:30.2741,longitude:120.1551},
    {name:"苏州",latitude:31.2989,longitude:120.5853},
    {name:"南京",latitude:32.0603,longitude:118.7969},
    {name:"广州",latitude:23.1291,longitude:113.2644},
    {name:"深圳",latitude:22.5431,longitude:114.0579},
    {name:"成都",latitude:30.5728,longitude:104.0668},
    {name:"重庆",latitude:29.563,longitude:106.5516},
    {name:"武汉",latitude:30.5928,longitude:114.3055},
    {name:"西安",latitude:34.3416,longitude:108.9398},
    {name:"香港",latitude:22.3193,longitude:114.1694,timezone:"Asia/Hong_Kong"},
  ].map(city=>({timezone:"Asia/Shanghai",region:"中国",...city}));
  const CITY_KEY = "wardrobe-weather-city-v1";
  const CACHE_KEY = "wardrobe-weather-days-v1";
  const inflight = new Map();
  const cityValid = city => !!city?.name && Number.isFinite(city.latitude) && Number.isFinite(city.longitude)
    && Math.abs(city.latitude)<=90 && Math.abs(city.longitude)<=180;
  const cityKey = city => city.latitude.toFixed(3)+","+city.longitude.toFixed(3)+","+(city.timezone||"auto");
  const key = (city,date) => cityKey(city)+"|"+date;
  const shift = (date,days) => {
    const value = new Date(date+"T12:00:00Z");
    value.setUTCDate(value.getUTCDate()+days);
    return value.toISOString().slice(0,10);
  };
  function cityToday(city) {
    try {
      return new Intl.DateTimeFormat("sv-SE",{timeZone:city.timezone||"UTC",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
    } catch { return todayKey(); }
  }
  function loadStored(name,fallback) {
    try { return JSON.parse(localStorage.getItem(name)) ?? fallback; } catch { return fallback; }
  }
  function store(name,value) {
    try { localStorage.setItem(name,JSON.stringify(value)); } catch {}
  }
  function loadCity() {
    const city = loadStored(CITY_KEY,DEFAULT_CITY);
    return cityValid(city)?city:DEFAULT_CITY;
  }
  function saveCity(city) { store(CITY_KEY,city); }
  function loadCache() {
    const cache=loadStored(CACHE_KEY,{});
    return cache && typeof cache==="object" && !Array.isArray(cache)?cache:{};
  }
  function saveCache(cache) {
    const rows=Object.entries(cache).sort((a,b)=>(b[1]?.fetchedAt||0)-(a[1]?.fetchedAt||0)).slice(0,600);
    store(CACHE_KEY,Object.fromEntries(rows));
  }
  function condition(code) {
    if(code===0) return {label:"晴",icon:"☀"};
    if(code===1 || code===2) return {label:"多云",icon:"⛅"};
    if(code===3) return {label:"阴",icon:"☁"};
    if(code===45 || code===48) return {label:"雾",icon:"≋"};
    if([51,53,55,56,57].includes(code)) return {label:"毛毛雨",icon:"☂"};
    if([61,66,80].includes(code)) return {label:"小雨",icon:"☂"};
    if([63,81].includes(code)) return {label:"中雨",icon:"☂"};
    if([65,67,82].includes(code)) return {label:"大雨",icon:"☂"};
    if([71,73,75,77,85,86].includes(code)) return {label:"雪",icon:"❄"};
    if([95,96,99].includes(code)) return {label:"雷雨",icon:"ϟ"};
    return {label:"天气未知",icon:"·"};
  }
  function temperature(weather) {
    if(!weather || !Number.isFinite(weather.min) || !Number.isFinite(weather.max)) return "—";
    return Math.round(weather.min)+"°～"+Math.round(weather.max)+"°";
  }
  function isFresh(record,date,today) {
    if(!record || !Number.isFinite(record.fetchedAt)) return false;
    const duration=date<shift(today,-3)?7*86400000:30*60000;
    return Date.now()-record.fetchedAt<duration;
  }
  async function jsonRequest(url) {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    try {
      const response=await fetch(url,{signal:controller.signal,cache:"no-store"});
      if(!response.ok) throw new Error("天气接口返回 "+response.status);
      return response.json();
    } finally { clearTimeout(timer); }
  }
  async function searchCity(query) {
    const text=query.trim();
    if(!text) return CITIES;
    const local=CITIES.filter(city=>city.name.includes(text));
    if(local.length) return local;
    const url=new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.search=new URLSearchParams({name:text,count:"8",language:"zh",format:"json"});
    const data=await jsonRequest(url);
    return (data.results||[]).map(place=>({
      name:place.name,latitude:place.latitude,longitude:place.longitude,
      timezone:place.timezone||"auto",region:[place.admin1,place.country].filter(Boolean).join(" · "),
    })).filter(cityValid);
  }
  async function fetchRange(city,start,end,archive) {
    const url=new URL(archive?"https://archive-api.open-meteo.com/v1/archive":"https://api.open-meteo.com/v1/forecast");
    url.search=new URLSearchParams({
      latitude:String(city.latitude),longitude:String(city.longitude),timezone:city.timezone||"auto",
      daily:"weather_code,temperature_2m_max,temperature_2m_min",start_date:start,end_date:end,
    });
    const id=url.toString();
    if(inflight.has(id)) return inflight.get(id);
    const request=(async()=>{
      const data=await jsonRequest(url);
      const daily=data.daily;
      if(!daily?.time) throw new Error("天气接口未返回日期数据");
      const result={};
      const today=cityToday(city);
      for(const [index,date] of daily.time.entries()) {
        const code=daily.weather_code?.[index], min=daily.temperature_2m_min?.[index], max=daily.temperature_2m_max?.[index];
        if(![code,min,max].every(Number.isFinite)) continue;
        result[key(city,date)]={code,min,max,source:date>=today?"预报":archive?"历史天气":"近期天气",fetchedAt:Date.now()};
      }
      return result;
    })();
    inflight.set(id,request);
    try { return await request; } finally { inflight.delete(id); }
  }
  async function range(city,start,end,cache) {
    if(!cityValid(city)) return {records:{},failed:false};
    const today=cityToday(city);
    const recentStart=shift(today,-89);
    const latest=shift(today,15);
    const minDate=start<"1940-01-01"?"1940-01-01":start;
    const maxDate=end>latest?latest:end;
    if(minDate>maxDate) return {records:{},failed:false};
    const missing=[];
    for(let date=minDate;date<=maxDate;date=shift(date,1)) {
      if(!isFresh(cache[key(city,date)],date,today)) missing.push(date);
    }
    const older=missing.filter(date=>date<recentStart);
    const recent=missing.filter(date=>date>=recentStart);
    const results=await Promise.allSettled([
      ...(older.length?[fetchRange(city,older[0],older.at(-1),true)]:[]),
      ...(recent.length?[fetchRange(city,recent[0],recent.at(-1),false)]:[]),
    ]);
    return {
      records:Object.assign({},...results.filter(result=>result.status==="fulfilled").map(result=>result.value)),
      failed:results.some(result=>result.status==="rejected"),
    };
  }
  return { DEFAULT_CITY,CITIES,cityValid,cityKey,key,loadCity,saveCity,loadCache,saveCache,condition,temperature,range,searchCity,cityToday,shift };
})();

const CityPicker = {
  props:{ modelValue:Object, label:{type:String,default:"城市"} },
  emits:["update:modelValue"],
  data:()=>({expanded:false,query:"",results:[],busy:false,error:"",sequence:0}),
  methods:{
    open() {
      this.expanded=!this.expanded;
      if(this.expanded) { this.query=""; this.error=""; this.results=Weather.CITIES; }
      else { this.sequence++; this.busy=false; }
    },
    async search() {
      const request=++this.sequence;
      this.busy=true;this.error="";
      try {
        const results=await Weather.searchCity(this.query);
        if(request===this.sequence) { this.results=results; if(!results.length)this.error="未找到城市，请尝试其他名称。"; }
      } catch { if(request===this.sequence) this.error="城市搜索失败，请重试或选择常用城市。"; }
      finally { if(request===this.sequence)this.busy=false; }
    },
    choose(city) {
      this.$emit("update:modelValue",{...city});
      this.expanded=false;this.sequence++;this.busy=false;
    },
  },
  template:`<div class="city-picker"><button type="button" class="city-value" :aria-label="label" :aria-expanded="expanded" @click="open"><span>{{ modelValue?.name || '选择城市' }}</span><span aria-hidden="true">⌄</span></button><div v-if="expanded" class="city-options"><div class="city-search"><input v-model="query" placeholder="输入城市名称" aria-label="城市名称" @keydown.enter.prevent="search"><button type="button" class="btn small" :disabled="busy" @click="search">{{ busy?'搜索中':'搜索' }}</button></div><p v-if="error" class="city-error">{{ error }}</p><div class="city-results"><button v-for="city in results" :key="city.latitude+','+city.longitude" type="button" @click="choose(city)"><span>{{ city.name }}</span><small>{{ city.region }}</small></button></div></div></div>`,
};
