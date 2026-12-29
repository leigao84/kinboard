"use client";

import { useEffect } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import { useSetting } from "./use-queries";
import { SETTINGS_KEYS } from "@/lib/settings-keys";
import {
  DEFAULT_UNIT_SYSTEM,
  unitLabels,
  type UnitSystem,
  type UnitLabels,
} from "@/lib/weather-units";
import { weatherPollMs } from "@/lib/weather-age";

export interface WeatherData {
  temp: number;
  feelsLike: number;
  condition: string;
  conditionMain?: string;
  conditionIcon: string;
  humidity: number;
  windSpeed: number;
  /** Where the wind comes from, degrees clockwise from north; absent in calm air. */
  windDeg?: number;
  location: string;
  high: number;
  low: number;
  visibility: number;
  sunrise: string;
  sunset: string;
  /** Seconds east of UTC at the weather location. */
  timezoneOffset?: number;
  units?: UnitSystem;
  /** OpenWeatherMap's Air Quality Index, 1 (Good) to 5 (Very Poor); absent when the provider gave none. */
  airQuality?: number;
  /** When the provider gave the reading, epoch milliseconds on this screen's own clock (lib/weather-age.ts). */
  updatedAt?: number;
}

export interface DailyForecast {
  date: string;
  dayName: string;
  tempMax: number;
  tempMin: number;
  condition: string;
  conditionMain?: string;
  conditionIcon: string;
  humidity: number;
  windSpeed: number;
  precipProbability: number;
  rainAmount: number;
  snowAmount: number;
}

export interface HourlyForecast {
  time: string;
  temp: number;
  condition: string;
  conditionMain?: string;
  conditionIcon: string;
  precipProbability: number;
  windSpeed: number;
  /** The slot's start, epoch milliseconds (OpenWeatherMap's 3-hour slots). */
  at?: number;
}

export interface ForecastData {
  location: string;
  coords: { lat: number; lon: number };
  timezone: number;
  daily: DailyForecast[];
  hourly: HourlyForecast[];
  units?: UnitSystem;
}

export interface WeatherMapConfig {
  center: { lat: number; lon: number };
  zoom: number;
  layers: {
    precipitation: string;
    clouds: string;
    temperature: string;
    wind: string;
    pressure: string;
  };
  baseLayer: string;
  attribution: string;
}

export interface WeatherLocation {
  type: "city" | "coordinates";
  city?: string;
  lat?: number;
  lon?: number;
}

/**
 * The message of the error useWeather and the forecast fail with while the
 * family has not chosen a location. There is no stand-in city: its weather
 * read as the family's own.
 */
export const NO_WEATHER_LOCATION = "No weather location configured";

/** Asking again does not choose a location. */
const retryWeather = (failures: number, error: Error) => error.message !== NO_WEATHER_LOCATION && failures < 2;

/**
 * The household's unit system, plus the labels to render it with.
 *
 * Stored per family rather than per device: a household picks one system
 * and every screen in the house should agree, the same way the locale
 * and holiday country already work.
 */
export function useWeatherUnits(): {
  system: UnitSystem;
  labels: UnitLabels;
  isLoading: boolean;
  /** The read itself, for the page that sets it (SettingsLoadGate). */
  query: ReturnType<typeof useSetting<UnitSystem>>;
} {
  const query = useSetting<UnitSystem>(
    SETTINGS_KEYS.weatherUnits,
    DEFAULT_UNIT_SYSTEM,
  );
  const system = query.data ?? DEFAULT_UNIT_SYSTEM;
  return { system, labels: unitLabels(system), isLoading: query.isLoading, query };
}

const LOCATION_RETRY_MS = 60_000;

/** Null until the family has chosen one. */
export function useWeatherLocation() {
  const query = useSetting<WeatherLocation | null>(SETTINGS_KEYS.weatherLocation, null);
  const { isError, refetch } = query;
  // Without the location no weather is asked for, so nothing else would try
  // again on a wall screen nobody touches.
  useEffect(() => {
    if (!isError) return;
    const timer = setInterval(() => void refetch({ cancelRefetch: false }), LOCATION_RETRY_MS);
    return () => clearInterval(timer);
  }, [isError, refetch]);
  return query;
}

export function useWeather() {
  const locale = useLocale();
  const { data: location, isLoading: locationLoading, error: locationError, errorUpdateCount } = useWeatherLocation();
  const { system: units, isLoading: unitsLoading } = useWeatherUnits();

  const query = useQuery({
    // `units` is part of the key: switching systems must refetch rather
    // than relabel cached Celsius numbers as Fahrenheit.
    queryKey: ["weather", location, locale, units],
    queryFn: async (): Promise<WeatherData | null> => {
      let url = "/api/weather?";

      if (location?.type === "coordinates" && location.lat != null && location.lon != null) {
        url += `lat=${location.lat}&lon=${location.lon}`;
      } else if (location?.city) {
        url += `city=${encodeURIComponent(location.city)}`;
      }
      // With no location the server still says whether it has a key: the two
      // are set up separately, and each has its own words.

      url += `&lang=${locale}&units=${units}`;

      const response = await fetch(url);

      if (!response.ok) {
        if (response.status === 400 && !/[?&](city|lat)=/.test(url)) throw new Error(NO_WEATHER_LOCATION);
        const error = await response.json();
        throw new Error(error.error || "Failed to fetch weather");
      }

      const data = await response.json();
      // Server returns { configured: false } when OPENWEATHERMAP_API_KEY is unset.
      // Treat as "no data" so the widget can render its empty state instead of an error.
      if (data && data.configured === false) return null;
      // Put on this screen's clock, which every later reading of the age uses:
      // on a tablet running hours fast, fresh weather would count as expired.
      const { ageMs, ...weather } = data;
      return typeof ageMs === "number" ? { ...weather, updatedAt: Date.now() - ageMs } : weather;
    },
    // Undefined is a location that could not be read, not one that is unset.
    enabled: location !== undefined && !locationLoading && !unitsLoading,
    staleTime: 10 * 60 * 1000, // 10 minutes
    // As often as the server's copy changes (lib/weather-provider.ts, 10 min):
    // a wall display follows the weather without being touched, and asking
    // sooner would only get the same copy. Sooner all the same while the
    // reading is old, to be back as soon as the provider is.
    refetchInterval: (query) => weatherPollMs(query.state.data, Date.now()),
    retry: retryWeather,
  });

  // The location could not be read: the weather waits for it, and a card that
  // only saw "pending" kept its placeholder for good. Still so while it is
  // read again, or the card would swap back and forth every minute.
  if (location === undefined && errorUpdateCount > 0) {
    const error = locationError ?? new Error("The weather location could not be read");
    return { ...query, status: "error", error, isPending: false, isError: true } as UseQueryResult<WeatherData | null>;
  }
  return query;
}

/** `enabled: false` holds the request back, for a caller that may not need it (the weather effects). */
export function useWeatherForecast(options: { enabled?: boolean } = {}) {
  const locale = useLocale();
  const { data: location, isLoading: locationLoading } = useWeatherLocation();
  const { system: units, isLoading: unitsLoading } = useWeatherUnits();

  return useQuery({
    queryKey: ["weather", "forecast", location, locale, units],
    queryFn: async (): Promise<ForecastData | null> => {
      let url = "/api/weather/forecast?";

      if (location?.type === "coordinates" && location.lat != null && location.lon != null) {
        url += `lat=${location.lat}&lon=${location.lon}`;
      } else if (location?.city) {
        url += `city=${encodeURIComponent(location.city)}`;
      } else {
        throw new Error(NO_WEATHER_LOCATION);
      }

      url += `&lang=${locale}&units=${units}`;

      const response = await fetch(url);

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to fetch forecast");
      }

      const data = await response.json();
      if (data && data.configured === false) return null;
      return data;
    },
    enabled: !!location && !locationLoading && !unitsLoading && options.enabled !== false,
    staleTime: 30 * 60 * 1000, // 30 minutes
    // As often as the server's copy changes (30 min), for the same reason.
    refetchInterval: 30 * 60 * 1000,
    retry: 2,
  });
}

/** `enabled: false` holds the request back: the weather dialog asks only while it is open. */
export function useWeatherMapConfig(options: { enabled?: boolean } = {}) {
  const { data: location, isLoading: locationLoading } = useWeatherLocation();

  return useQuery({
    queryKey: ["weather", "map", location],
    queryFn: async (): Promise<WeatherMapConfig> => {
      // First we need coordinates
      let lat: number, lon: number;

      if (location?.type === "coordinates" && location.lat != null && location.lon != null) {
        lat = location.lat;
        lon = location.lon;
      } else if (location?.city) {
        // Get coordinates from city using the geocoding API
        const geoResponse = await fetch(`/api/cities?q=${encodeURIComponent(location.city)}&limit=1`);
        if (!geoResponse.ok) {
          throw new Error("Failed to get coordinates for city");
        }
        const cities = await geoResponse.json();
        if (!Array.isArray(cities) || !cities.length) {
          throw new Error("City not found");
        }
        lat = cities[0].lat;
        lon = cities[0].lon;
      } else {
        throw new Error(NO_WEATHER_LOCATION);
      }

      const response = await fetch(`/api/weather/map?lat=${lat}&lon=${lon}`);

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to fetch map config");
      }

      return response.json();
    },
    enabled: !!location && !locationLoading && options.enabled !== false,
    staleTime: 60 * 60 * 1000, // 1 hour
    retry: 2,
  });
}
