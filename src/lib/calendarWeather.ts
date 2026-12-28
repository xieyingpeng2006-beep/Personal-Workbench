import { useEffect, useState } from "react";

export interface WeatherCity {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

export const WEATHER_CITIES: WeatherCity[] = [
  { id: "beijing", name: "北京", lat: 39.9042, lon: 116.4074 },
  { id: "shanghai", name: "上海", lat: 31.2304, lon: 121.4737 },
  { id: "guangzhou", name: "广州", lat: 23.1291, lon: 113.2644 },
  { id: "shenzhen", name: "深圳", lat: 22.5431, lon: 114.0579 },
  { id: "hangzhou", name: "杭州", lat: 30.2741, lon: 120.1551 },
  { id: "chengdu", name: "成都", lat: 30.5728, lon: 104.0668 },
  { id: "wuhan", name: "武汉", lat: 30.5928, lon: 114.3055 },
  { id: "nanjing", name: "南京", lat: 32.0603, lon: 118.7969 },
  { id: "xian", name: "西安", lat: 34.3416, lon: 108.9398 },
  { id: "chongqing", name: "重庆", lat: 29.4316, lon: 106.9123 },
  { id: "changsha", name: "长沙", lat: 28.2282, lon: 112.9388 },
  { id: "xiamen", name: "厦门", lat: 24.4798, lon: 118.0894 },
];

export interface DayWeatherForecast {
  date: string;
  code: number;
  label: string;
  tempMin: number;
  tempMax: number;
  precipProb?: number;
}

interface WeatherCache {
  cityId: string;
  fetchedAt: number;
  days: Record<string, DayWeatherForecast>;
}

const PREF_KEY = "wb_calendar_weather_pref_v1";
const CACHE_KEY = "wb_calendar_weather_cache_v1";
const CACHE_TTL_MS = 3 * 60 * 60 * 1000;
export const WEATHER_PREF_EVENT = "wb-calendar-weather-pref-changed";

export interface WeatherPref {
  enabled: boolean;
  cityId: string;
}

export function loadWeatherPref(): WeatherPref {
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) || "null");
    if (raw && typeof raw === "object") {
      const cityId = WEATHER_CITIES.some(c => c.id === raw.cityId) ? raw.cityId : WEATHER_CITIES[0].id;
      return { enabled: raw.enabled !== false, cityId };
    }
  } catch { /* ignore */ }
  return { enabled: true, cityId: WEATHER_CITIES[0].id };
}

export function saveWeatherPref(pref: WeatherPref): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(pref));
    if (typeof window !== "undefined") window.dispatchEvent(new Event(WEATHER_PREF_EVENT));
  } catch { /* ignore */ }
}

export function wmoWeatherLabel(code: number): string {
  if (code === 0) return "晴";
  if (code === 1) return "大部晴朗";
  if (code === 2) return "多云";
  if (code === 3) return "阴";
  if (code === 45 || code === 48) return "雾";
  if ([51, 53, 55, 56, 57].includes(code)) return "毛毛雨";
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return code >= 65 || code === 82 ? "大雨" : "阵雨/雨";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "雪";
  if ([95, 96, 99].includes(code)) return "雷阵雨";
  return "多云";
}

function readCache(cityId: string): Record<string, DayWeatherForecast> | null {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || "null") as WeatherCache | null;
    if (raw && raw.cityId === cityId && Date.now() - raw.fetchedAt < CACHE_TTL_MS && raw.days) {
      return raw.days;
    }
  } catch { /* ignore */ }
  return null;
}

function writeCache(cityId: string, days: Record<string, DayWeatherForecast>): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ cityId, fetchedAt: Date.now(), days }));
  } catch { /* ignore */ }
}

export function useCalendarWeather() {
  const [pref, setPref] = useState<WeatherPref>(() => loadWeatherPref());
  const [days, setDays] = useState<Record<string, DayWeatherForecast>>(() => readCache(loadWeatherPref().cityId) ?? {});
  const [loading, setLoading] = useState(false);

  /* 天气面板与月历天气条共用同一份城市/显示设置；一侧修改，另一侧立即同步。 */
  useEffect(() => {
    const sync = () => setPref(loadWeatherPref());
    window.addEventListener(WEATHER_PREF_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(WEATHER_PREF_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const updatePref = (patch: Partial<WeatherPref>) => {
    const next = { ...loadWeatherPref(), ...patch };
    setPref(next);
    saveWeatherPref(next);
  };

  useEffect(() => {
    if (!pref.enabled) return;
    const cached = readCache(pref.cityId);
    if (cached) {
      setDays(cached);
      return;
    }
    // 切换城市且未命中缓存时先清空旧预报，避免离线/加载中误显示“新城市名 + 旧城市温度”。
    setDays({});
    const city = WEATHER_CITIES.find(c => c.id === pref.cityId) ?? WEATHER_CITIES[0];
    if (typeof fetch !== "function" || import.meta.env.MODE === "test") return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    setLoading(true);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=16&timezone=auto`;
    void fetch(url, { signal: controller.signal })
      .then(res => (res.ok ? res.json() : null))
      .then((json: { daily?: { time?: string[]; weather_code?: number[]; temperature_2m_max?: number[]; temperature_2m_min?: number[]; precipitation_probability_max?: number[] } } | null) => {
        const d = json?.daily;
        if (!d?.time?.length) return;
        const map: Record<string, DayWeatherForecast> = {};
        d.time.forEach((date, idx) => {
          const code = Number(d.weather_code?.[idx] ?? 2);
          map[date] = {
            date,
            code,
            label: wmoWeatherLabel(code),
            tempMin: Math.round(Number(d.temperature_2m_min?.[idx] ?? 0)),
            tempMax: Math.round(Number(d.temperature_2m_max?.[idx] ?? 0)),
            precipProb: d.precipitation_probability_max?.[idx] != null ? Math.round(Number(d.precipitation_probability_max[idx])) : undefined,
          };
        });
        writeCache(city.id, map);
        setDays(map);
      })
      .catch(() => { /* 离线或超时静默保留为空 */ })
      .finally(() => {
        window.clearTimeout(timeout);
        setLoading(false);
      });
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [pref.enabled, pref.cityId]);

  const city = WEATHER_CITIES.find(c => c.id === pref.cityId) ?? WEATHER_CITIES[0];
  return { pref, city, days, loading, updatePref };
}
